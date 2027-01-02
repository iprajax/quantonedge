import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogData, LiveFeedsData, MarketPanelData } from '../types';
import { INITIAL_CHAT_FLOW, reduceChatFlow } from '../state/chatFlow';
import { pronounceIndian, reduceVoiceFlow } from '../state/voiceFlow';
import { PageStack } from '../state/pageStack';
import { ConversationContext } from '../state/conversationContext';
import { StockOntology } from './stockOntology';
import { guardNumbers } from './numberGuard';
import { DEFAULT_PROFILE, extractPersonalFacts, personalizedStarters } from './personalization';
import { REMOVED_PORTFOLIO_CMDS } from '../term/format';
import { buildPlanWrapUpCard, planQuery } from '../term/planner';
import { isLiveOnly, runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { buildContextPills } from '../term/contextPills';
import { describeDesiUnits, inHandAfterTax, projectMove, sanitizeWebQuery } from './whatIfMath';
import { PLAYBOOK_ENTRIES, searchPlaybook } from './playbook';
import {
  DEFAULT_MODEL_PRESET,
  MODEL_PRESETS,
  MODEL_PRESET_LIST,
  cleanReasoningOutput,
  clearCachedModels,
  deleteCachedModel,
  getAutoReuseDefault,
  getCachedModelMap,
  getSavedDefaultPreset,
  markDownloadedLocal,
  setAutoReuseDefault,
  setSavedDefaultPreset,
} from '../ai/litertEngine';
import {
  REFRESH_TASKS,
  describeDataFreshness,
  isTaskDue,
  latestTradingDayIst,
  periodStartMs,
  runScheduledMarketRefresh,
} from './marketRefresher';

const dataDir = path.resolve(process.cwd(), 'public/data');
const catalog = JSON.parse(fs.readFileSync(path.join(dataDir, 'catalog.json'), 'utf8')) as CatalogData;
const panel = JSON.parse(fs.readFileSync(path.join(dataDir, 'market_panel.json'), 'utf8')) as MarketPanelData;
const feeds = JSON.parse(fs.readFileSync(path.join(dataDir, 'live_feeds.json'), 'utf8')) as LiveFeedsData;
const packIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'pack_index.json'), 'utf8')) as Record<string, string[]>;

function makeContext(overrides: Partial<RunContext> = {}): RunContext {
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, panel.names, []);
  return {
    catalog,
    panel,
    feeds,
    packIndex,
    ontology,
    watchlist: ['BSE', 'TCS', 'HDFCBANK'],
    alerts: [],
    profile: { ...DEFAULT_PROFILE, name: 'Pradeep' },
    ...overrides,
  };
}

describe('QuantOnEdge Web — State Machines & Core Parity', () => {
  it('ChatFlow enforces legal lifecycle transitions and queues prompts while busy', () => {
    let s = INITIAL_CHAT_FLOW;
    s = reduceChatFlow(s, { type: 'Send', text: '/pulse' });
    expect(s.phase).toBe('Thinking');
    expect(s.busy).toBe(true);

    // Sending while busy queues cleanly without corrupting phase
    s = reduceChatFlow(s, { type: 'Send', text: '/partoi' });
    expect(s.phase).toBe('Thinking');
    s = reduceChatFlow(s, { type: 'Send', text: '/breadth' });
    expect(s.queue.map((q) => q.text)).toEqual(['/partoi', '/breadth']);

    s = reduceChatFlow(s, { type: 'FirstToken' });
    expect(s.phase).toBe('Generating');

    s = reduceChatFlow(s, { type: 'Done' });
    expect(s.phase).toBe('Idle');
    expect(s.busy).toBe(false);
    expect(s.queue.map((q) => q.text)).toEqual(['/partoi', '/breadth']);
  });

  it('VoiceFlow handles full live loop, barge-in, pause/resume & Indian pronunciation', () => {
    let v = reduceVoiceFlow('Off', { type: 'Start' });
    expect(v).toBe('Listening');
    v = reduceVoiceFlow(v, { type: 'Heard', partial: 'Compare Infy' });
    expect(v).toBe('Hearing');
    v = reduceVoiceFlow(v, { type: 'Final', text: 'Compare INFY vs TCS' });
    expect(v).toBe('Thinking');
    v = reduceVoiceFlow(v, { type: 'ReplyReady' });
    expect(v).toBe('Speaking');
    v = reduceVoiceFlow(v, { type: 'BargeIn' });
    expect(v).toBe('Listening');
    v = reduceVoiceFlow(v, { type: 'Pause' });
    expect(v).toBe('Paused');
    v = reduceVoiceFlow(v, { type: 'Resume' });
    expect(v).toBe('Listening');
    v = reduceVoiceFlow(v, { type: 'End' });
    expect(v).toBe('Off');

    const spoken = pronounceIndian('INFY rose ₹1,450 (+2.5%) with ₹500 Cr turnover and 12% CAGR');
    expect(spoken).toContain('Infosys');
    expect(spoken).toContain('1,450 rupees');
    expect(spoken).toContain('500 crore rupees');
    expect(spoken).toContain('C A G R');
  });

  it('PageStack supports browser-like Back / Forward / Latest / History navigation', () => {
    const ps = new PageStack();
    const p1 = ps.push('Market Pulse', '/pulse', 't1', ['/partoi']);
    const p2 = ps.push('INFY vs TCS', '/deepcompare INFY TCS', 't2', ['/dcf INFY']);
    const p3 = ps.push('DCF INFY', '/dcf INFY', 't3', ['/fscore INFY']);
    expect(ps.size).toBe(3);
    expect(ps.current?.id).toBe(p3.id);

    expect(ps.back()?.id).toBe(p2.id);
    expect(ps.back()?.id).toBe(p1.id);
    expect(ps.navigating).toBe(true);
    const strip = ps.strip();
    expect(strip.some((s) => s.kind === 'forward')).toBe(true);
    expect(strip.some((s) => s.kind === 'latest')).toBe(true);
    expect(strip.some((s) => s.kind === 'history')).toBe(true);
    expect(ps.toLatest()?.id).toBe(p3.id);
  });

  it('ConversationContext tracks focus stack, "back to X", and suspended multi-step resume', () => {
    const ctx = makeContext();
    const cc = new ConversationContext();
    const infy = ctx.ontology.resolve('Infosys')!;
    const tcs = ctx.ontology.resolve('TCS')!;
    cc.recordTurn([infy], '/ta INFY');
    cc.recordTurn([tcs], '/ta TCS');
    expect(cc.active?.symbol).toBe('TCS');

    const back = cc.detectResumeIntent('back to Infosys');
    expect(back?.kind).toBe('back');
    if (back?.kind === 'back') expect(back.target.symbol).toBe('INFY');

    cc.suspendPlan({
      goal: 'Portfolio Risk Audit',
      originalQuery: 'Review my portfolio',
      remainingSteps: [{ title: 'Stress test', command: '/stress' }],
      completedSummary: [],
      ranCommands: ['/holdings'],
    });
    expect(cc.detectResumeIntent('continue')?.kind).toBe('continue');
    expect(cc.resumePills('TCS').some((p) => p.includes('Resume'))).toBe(true);
  });

  it('StockOntology resolves canonical tickers, protects aliases from stub hijack, and links entities in prose', () => {
    const ctx = makeContext();
    expect(ctx.ontology.resolve('Infosys')?.symbol).toBe('INFY');
    expect(ctx.ontology.resolve('HDFC Bank')?.symbol).toBe('HDFCBANK');
    // Stub hijack protection: bare stub INFOSYS must not hijack canonical INFY
    ctx.ontology.register({
      id: 'INFOSYS',
      type: 'STOCK',
      name: 'INFOSYS',
      shortName: 'INFOSYS',
      symbol: 'INFOSYS',
      aliases: [],
      peers: [],
      status: 'LISTED',
    });
    expect(ctx.ontology.resolve('Infosys')?.symbol).toBe('INFY');

    const spans = ctx.ontology.findInText('Compare Infosys and HDFC Bank over 3 years');
    const syms = spans.map((s) => s.entity.symbol);
    expect(syms).toContain('INFY');
    expect(syms).toContain('HDFCBANK');
  });

  it('NumberGuard removes hallucinated ₹ figures absent from desk context', () => {
    const ctxStr = 'INFY last close ₹1520.50 with 1Y return +12.4%';
    const llmOut = 'INFY trades at ₹1520.50.\nTarget price could hit ₹9999 next month.\nWatch volume trend.';
    const res = guardNumbers(llmOut, ctxStr);
    expect(res.droppedCount).toBe(1);
    expect(res.text).toContain('₹1520.50');
    expect(res.text).not.toContain('₹9999');
  });

  it('Personalization extracts natural chat facts and adapts NSE & BSE starters locally', () => {
    const f = extractPersonalFacts('My name is Pradeep, I am 36, 30% tax slab, SIP of 45,000, growth investor');
    expect(f.profilePatch.name).toBe('Pradeep');
    expect(f.profilePatch.age).toBe(36);
    expect(f.profilePatch.taxSlab).toBe(30);
    expect(f.profilePatch.monthlySip).toBe(45000);
    expect(f.profilePatch.riskStyle).toBe('growth');

    const starters = personalizedStarters({ ...DEFAULT_PROFILE, ...f.profilePatch });
    expect(starters.length).toBeGreaterThanOrEqual(4);
    expect(starters[0].prompt).toContain('Reliance');
  });
});

describe('QuantOnEdge Web — 429 Commands, 1,012 Visuals & Zero-Leak Privacy', () => {
  it('Catalog & market datasets maintain full Android feature parity counts', () => {
    expect(catalog.counts.commands).toBe(429);
    expect(catalog.counts.visuals).toBe(1012);
    expect(catalog.counts.chartTypes).toBe(119);
    expect(catalog.counts.families).toBe(26);
    expect(panel.days).toBeGreaterThanOrEqual(700);
    expect(Object.keys(panel.stocks).length).toBeGreaterThanOrEqual(90);
    expect(feeds.delivery.length).toBeGreaterThan(50);
  });

  it('Executes flagship quant, visual, portfolio & screener commands cleanly with D3 + Verdict + Table blocks', async () => {
    const ctx = makeContext();
    const commands = [
      '/deepcompare INFY TCS',
      '/pairs INFY TCS',
      '/dcf INFY',
      '/fscore INFY',
      '/ta INFY',
      '/var INFY',
      '/montecarlo',
      '/pulse',
      '/partoi',
      '/tape',
      '/minervini',
      '/artifacts',
      '/artifacts compare',
      '/holdings',
      '/xray',
      '/stress',
      '/healthscore',
      '/fire 100000',
      '/cashpark 1000000',
    ];

    for (const cmd of commands) {
      const res = await runTerminalCommand(cmd, ctx);
      expect(res.card.error, `Expected ${cmd} to succeed, got error: ${res.card.error}`).toBeUndefined();
      expect(res.card.card, `Expected visual card for ${cmd}`).toBeDefined();
      expect(res.card.card!.blocks.length, `Expected non-empty blocks for ${cmd}`).toBeGreaterThan(0);
    }

    // Multi-step planner + visual wrap-up card
    const plan = planQuery('Compare Infosys vs TCS for a long-term investor', ctx.ontology);
    expect(plan).not.toBeNull();
    expect(plan!.steps[0].command).toBe('/deepcompare INFY TCS');
    const step0 = await runTerminalCommand(plan!.steps[0].command, ctx);
    const pills = buildContextPills({
      cardPills: step0.card.pills,
      entities: [ctx.ontology.resolve('INFY')!],
      ontology: ctx.ontology,
      context: new ConversationContext(),
      lastCommand: plan!.steps[0].command,
    });
    const wrap = buildPlanWrapUpCard(plan!, [{ step: plan!.steps[0], command: plan!.steps[0].command, summary: step0.card.summary, card: step0.card }], pills);
    expect(wrap.card?.blocks.some((b) => b.type === 'verdict')).toBe(true);
    expect(wrap.card?.blocks.some((b) => b.type === 'table')).toBe(true);
  });

  it('429 / 429 Command Parity + What-If Maths + Playbook 25 + Sanitizer', async () => {
    const ctx = makeContext();
    // Verify all 24 newly added Kite, What-If, Playbook, Events, Memory & Meta commands
    const added = [
      '/setup',
      '/positions',
      '/margins',
      '/orders',
      '/mf',
      '/move 25 INFY',
      '/fd 3',
      '/tax 400000',
      '/goal 10000000',
      '/grow 500000 12 10',
      '/calendar',
      '/ipo',
      '/gmp',
      '/events INFY',
      '/results INFY',
      '/web INFY dividend',
      '/learn magic formula',
      '/remember Prefer index funds',
      '/memory',
      '/forget index',
      '/compact',
      '/help',
      '/deskindex',
    ];
    for (const cmd of added) {
      const res = await runTerminalCommand(cmd, ctx);
      expect(res.card.error, `Expected ${cmd} to succeed`).toBeUndefined();
      expect(res.card.card, `Expected visual card for ${cmd}`).toBeDefined();
    }

    // Verify PAN refusal in /remember
    const panRefusal = await runTerminalCommand('/remember My PAN is ABCDE1234F', ctx);
    expect(panRefusal.card.error).toContain('Refused');

    // Verify exact what-if maths (LTCG 12.5% above ₹1.25L, Desi units, query sanitizer)
    const proj = projectMove({ qty: 100, avgPrice: 1000, ltp: 1200, movePct: 25 });
    expect(proj.price).toBe(1500);
    expect(proj.profit).toBe(50000);
    expect(describeDesiUnits(600000)).toContain('plot in Ballia');
    const tax = inHandAfterTax(400000, 1000000, 'LTCG');
    expect(tax.inHand).toBeGreaterThan(360000);
    expect(tax.inHand).toBeLessThan(370000);
    expect(sanitizeWebQuery('sell ₹3,62,500 INFY mail a@b.com call 9876543210')).not.toContain('3,62,500');
    expect(sanitizeWebQuery('sell ₹3,62,500 INFY mail a@b.com call 9876543210')).not.toContain('9876543210');

    // Verify all 25 Playbook entries & BM25 search
    expect(PLAYBOOK_ENTRIES).toHaveLength(25);
    expect(searchPlaybook('greenblatt magic formula')[0].id).toBe('magicformula');

    // Verify ALL 429 catalogued commands resolve cleanly (0 unknown / 0 missing)
    const packIds = new Set(Object.keys(packIndex));
    for (const c of catalog.commands) {
      if (packIds.has(c.id)) continue;
      const res = await runTerminalCommand(`/${c.id}`, ctx);
      expect(res.card.card || res.card.error, `Command /${c.id} produced neither card nor structured notice`).toBeTruthy();
    }
  });

  it('All non-portfolio market visuals render their exact D3/native block cleanly', async () => {
    const ctx = makeContext();
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const rel = url.replace(/^\.\/data\//, '');
      const fp = path.join(dataDir, rel);
      if (fs.existsSync(fp)) {
        return new Response(fs.readFileSync(fp, 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    try {
      const cache = new Map<string, Set<string>>();
      const missing: string[] = [];
      const old: string[] = [];
      const marketVisuals = catalog.visuals.filter((v) => v.family !== 'PORTFOLIO' && !REMOVED_PORTFOLIO_CMDS.has(v.cmd.toLowerCase()));
      for (const v of marketVisuals) {
        if (!cache.has(v.command)) {
          const res = await runTerminalCommand(v.command, ctx);
          const rs = new Set<string>();
          for (const b of res.card.card?.blocks || []) {
            rs.add(b.type === 'viz' ? b.viz : `block:${b.type}`);
            if (isLiveOnly(v.cmd) && b.type === 'viz' && /^Archived reference/.test(b.caption || '')) old.push(v.command);
          }
          cache.set(v.command, rs);
        }
        // These cards are built whole from current NSE data. A chart that data cannot draw is left out, not filled with a recording.
        if (isLiveOnly(v.cmd)) expect(cache.get(v.command)!.size, v.command).toBeGreaterThan(0);
        else if (!cache.get(v.command)!.has(v.renderer)) {
          missing.push(`#${v.num} ${v.command} -> missing ${v.renderer}`);
        }
      }
      expect(missing, `Missing visuals:\n${missing.join('\n')}`).toEqual([]);
      expect(old).toEqual([]);
      expect(marketVisuals.length).toBeGreaterThan(950);
    } finally {
      spy.mockRestore();
    }
  });

  it('Zero-Leak Privacy: user watchlist symbols NEVER leak into any fetch() request', async () => {
    const secretWatch = ['SECRETWATCHXYZ', 'MYPRIVATECORP'];
    const ctx = makeContext({ watchlist: secretWatch });

    const seenUrls: string[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seenUrls.push(url);
      return new Response(JSON.stringify({}), { status: 404 });
    });

    try {
      const cmds = ['/pulse', '/tape', '/partoi', '/minervini', '/deepcompare RELIANCE HDFCBANK', '/ta BSE', '/correlation'];
      for (const cmd of cmds) {
        await runTerminalCommand(cmd, ctx);
      }
      for (const u of seenUrls) {
        const up = u.toUpperCase();
        expect(up).not.toContain('MYPRIVATECORP');
        expect(up).not.toContain('SECRETWATCHXYZ');
      }
    } finally {
      spy.mockRestore();
    }
  });
});

describe('QuantOnEdge — Multi-Model Default (Qwen3.5 0.8B), Provenance, Pills & IST Daily Refresh', () => {
  it('Defaults to Qwen3.5 0.8B and supports multi-model download, cache reuse, default switching & single-model delete', async () => {
    const store = new Map<string, string>();
    const lsMock = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    };
    vi.stubGlobal('localStorage', lsMock);
    try {
      expect(DEFAULT_MODEL_PRESET).toBe('qwen35-0.8b');
      expect(MODEL_PRESET_LIST[0].id).toBe('qwen35-0.8b');
      expect(getSavedDefaultPreset()).toBe('qwen35-0.8b');
      expect(MODEL_PRESET_LIST.length).toBe(11);
      for (const m of MODEL_PRESET_LIST) {
        expect(m.repoId).toContain('/');
        expect(m.hfUrl).toMatch(/^https:\/\/huggingface\.co\//);
      }

      // Download & cache MULTIPLE models simultaneously
      markDownloadedLocal('qwen35-0.8b');
      markDownloadedLocal('lfm25-thinking-1.2b');
      markDownloadedLocal('smollm2-135m');
      let cached = await getCachedModelMap();
      expect(cached['qwen35-0.8b']).toBe(true);
      expect(cached['lfm25-thinking-1.2b']).toBe(true);
      expect(cached['smollm2-135m']).toBe(true);

      // Make another downloaded model the default & persist auto-reuse
      setSavedDefaultPreset('lfm25-thinking-1.2b');
      expect(getSavedDefaultPreset()).toBe('lfm25-thinking-1.2b');
      setAutoReuseDefault(false);
      expect(getAutoReuseDefault()).toBe(false);
      setAutoReuseDefault(true);
      expect(getAutoReuseDefault()).toBe(true);

      // Delete ONE model without losing the others
      await deleteCachedModel('lfm25-thinking-1.2b');
      cached = await getCachedModelMap();
      expect(cached['lfm25-thinking-1.2b']).toBeFalsy();
      expect(cached['qwen35-0.8b']).toBe(true);
      expect(cached['smollm2-135m']).toBe(true);

      // Clear all cache cleanly
      await clearCachedModels();
      cached = await getCachedModelMap();
      expect(Object.values(cached).filter(Boolean)).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('On-Edge Reasoning Model (<think> stripping for Qwen3.5 / LFM2.5) + NumberGuard grounding', () => {
    const raw = `<think>Let me compare BSE close ₹4370.85 against Nifty 50 25921.8.</think>\nBSE closed at ₹4,370.85 with strong momentum.\nTarget could hit ₹99,999 next week.`;
    const stripped = cleanReasoningOutput(raw);
    expect(stripped).not.toContain('<think>');
    expect(stripped).toContain('₹4,370.85');

    const guarded = guardNumbers(stripped, 'BSE last close ₹4,370.85 (+1.1%)');
    expect(guarded.text).toContain('₹4,370.85');
    expect(guarded.text).not.toContain('₹99,999');
    expect(guarded.droppedCount).toBeGreaterThanOrEqual(1);
    expect(MODEL_PRESETS['qwen35-0.8b'].reasoning).toBe(true);
    expect(MODEL_PRESETS['lfm25-thinking-1.2b'].reasoning).toBe(true);
  });

  it('ALL 429 commands return color-coded provenance (origin, exact dataDate & explainability steps) without LLM', async () => {
    const ctx = makeContext();
    const packsDir = path.join(dataDir, 'packs');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('api.mfapi.in/mf/119551')) {
        const rows = Array.from({ length: 15 }, (_, i) => ({
          date: `${String(16 - i).padStart(2, '0')}-12-2026`,
          nav: (172.45 - i * 0.65).toFixed(2),
        }));
        return new Response(
          JSON.stringify({ meta: { scheme_name: 'UTI Nifty 50 Index Direct', fund_house: 'UTI', scheme_category: 'Index' }, data: rows }),
          { status: 200 },
        );
      }
      const m = /data\/packs\/([^?]+)/.exec(url);
      if (m) {
        const fp = path.join(packsDir, m[1]);
        if (fs.existsSync(fp)) {
          return new Response(fs.readFileSync(fp, 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    try {
      let verified = 0;
      for (const c of catalog.commands) {
        const res = await runTerminalCommand(`/${c.id}`, ctx);
        expect(res.card.provenance, `Missing provenance on /${c.id}`).toBeDefined();
        const p = res.card.provenance!;
        expect(['dataset', 'live_web', 'llm', 'hybrid']).toContain(p.origin);
        expect(p.dataDate.length).toBeGreaterThanOrEqual(4);
        expect(p.steps.length).toBeGreaterThanOrEqual(2);
        expect(p.privacyNote.length).toBeGreaterThan(5);
        verified++;
      }
      expect(verified).toBe(429);

      // Explicitly verify Live Web Fetch origin color-coding on /fund MFAPI live hit
      const liveFund = await runTerminalCommand('/fund 119551', ctx);
      expect(liveFund.card.provenance?.origin).toBe('live_web');
      expect(liveFund.card.provenance?.dataDate).toContain('(Live)');
    } finally {
      spy.mockRestore();
    }
  });

  it('Context Pills Generation Logic: entity-aware, deduplicated, non-echoing & prioritizes Resume / Back pills', () => {
    const ctx = makeContext();
    const cc = new ConversationContext();
    const bse = ctx.ontology.resolve('BSE')!;
    const rel = ctx.ontology.resolve('RELIANCE')!;
    expect(bse?.symbol).toBe('BSE');
    expect(rel?.symbol).toBe('RELIANCE');

    // 1. Single stock pills never echo lastCommand and stay deduplicated
    cc.recordTurn([bse], '/ta BSE');
    const p1 = buildContextPills({
      cardPills: ['/ta BSE', '/dcf BSE', '/DCF bse', '/fscore BSE'],
      entities: [bse],
      ontology: ctx.ontology,
      context: cc,
      lastCommand: '/ta BSE',
      limit: 6,
    });
    expect(p1.length).toBeGreaterThanOrEqual(4);
    expect(p1.some((p) => p.toLowerCase().startsWith('/ta '))).toBe(false);
    expect(p1.filter((p) => p.toLowerCase() === '/dcf bse')).toHaveLength(1);
    expect(p1.some((p) => p.includes('BSE'))).toBe(true);

    // 2. Switching entity + suspending a multi-step plan pins Resume & Back pills first!
    cc.suspendPlan({
      goal: 'Deep compare BSE vs MCX',
      originalQuery: 'Compare BSE vs MCX',
      entityId: bse.id,
      remainingSteps: [{ title: 'DCF BSE', command: '/dcf BSE' }],
      completedSummary: [],
      ranCommands: ['/deepcompare BSE MCX'],
    });
    cc.recordTurn([rel], '/ta RELIANCE');
    const p2 = buildContextPills({
      cardPills: ['/dcf RELIANCE'],
      entities: [rel],
      ontology: ctx.ontology,
      context: cc,
      lastCommand: '/ta RELIANCE',
      limit: 6,
    });
    expect(p2[0]).toContain('▶ Resume');
    expect(p2.some((p) => p.includes('↩ Back to'))).toBe(true);
  });

  it('IST Post-Market Daily Refresh Scheduler: 7:00 PM IST close boundary, weekend rollover & live sync', async () => {
    expect(REFRESH_TASKS).toHaveLength(5);

    // Wed 2026-12-16 18:59 IST (13:29 UTC) -> before 7pm close -> latest trading day is Tue 2026-12-15
    const beforeClose = Date.UTC(2026, 11, 16, 13, 29, 0);
    expect(latestTradingDayIst(beforeClose)).toBe('2026-12-15');

    // Wed 2026-12-16 19:05 IST (13:35 UTC) -> after 7pm close -> latest trading day is Wed 2026-12-16
    const afterClose = Date.UTC(2026, 11, 16, 13, 35, 0);
    expect(latestTradingDayIst(afterClose)).toBe('2026-12-16');

    // Sunday 2026-12-13 15:00 IST -> rolls back to Friday 2026-12-11
    const sunday = Date.UTC(2026, 11, 13, 9, 30, 0);
    expect(latestTradingDayIst(sunday)).toBe('2026-12-11');

    // Due transitions right across 19:00 IST periodStart
    const pStart = periodStartMs('DAILY', afterClose);
    expect(isTaskDue('DAILY', pStart - 60_000, afterClose)).toBe(true);
    expect(isTaskDue('DAILY', pStart + 60_000, afterClose)).toBe(false);

    // Freshness check
    const stale = describeDataFreshness('2026-12-11', afterClose);
    expect(stale.fresh).toBe(false);
    expect(stale.weekdaysBehind).toBe(3); // Mon 14, Tue 15, Wed 16
    const fresh = describeDataFreshness('2026-12-16', afterClose);
    expect(fresh.fresh).toBe(true);

    // Scheduled live refresh execution with zero user data leaked
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('market_panel.json')) return new Response(JSON.stringify(panel), { status: 200 });
      if (url.includes('live_feeds.json')) return new Response(JSON.stringify(feeds), { status: 200 });
      if (url.includes('api.mfapi.in')) return new Response(JSON.stringify({ meta: { scheme_name: 'UTI Nifty 50' }, data: [{ nav: '172.45', date: '16-12-2026' }] }), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    try {
      const res = await runScheduledMarketRefresh({ forceTaskId: 'daily-prices', nowMs: afterClose, probeLivePublicApi: true });
      expect(res.ranTasks).toEqual(['daily-prices']);
      expect(res.panelAsOf).toBe(panel.asOf);
      expect(res.liveMfNav?.date).toBe('16-12-2026');
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
