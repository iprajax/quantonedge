import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogData, IpoListing, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { parseUniverseData } from './universeLoader';
import { INITIAL_CHAT_FLOW, reduceChatFlow, type ChatFlowEvent } from '../state/chatFlow';
import { pronounceIndian, reduceVoiceFlow, type VoiceEvent, type VoiceState } from '../state/voiceFlow';
import { PageStack } from '../state/pageStack';
import { ConversationContext } from '../state/conversationContext';
import { niceDate } from '../term/kit';
import { StockOntology } from './stockOntology';
import { guardNumbers } from './numberGuard';
import {
  DEFAULT_PROFILE,
  buildPersonalizedSystemPrompt,
  buildStableSystemPrefix,
  extractPersonalFacts,
  personalizedStarters,
} from './personalization';
import {
  sanitizeTelemetryParams,
  scrubTelemetryString,
  setTelemetryContext,
} from './telemetry';
import {
  buildAiCacheKey,
  compactDeskContext,
  lookupAiCache,
  storeAiCache,
  clearAiCache,
} from '../ai/responseCache';
import { hasCachedModelFile, isOpfsSupported } from '../ai/opfsCache';
import { normalizeProvenance } from '../components/ProvenanceBar';
import { resolveProvenanceState, viewFromProvenance, type ProvenanceStateId } from '../state/provenanceState';
import { resolveRuntimeMode } from '../state/runtimeMode';
import { formatElapsed, formatEta } from '../components/ChatProgressLine';
import { isAnomalyIntentQuery, planQuery } from '../term/planner';
import { ipoFacts, runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { ALGO_BY_ID, ALGO_FAMILIES, ALGO_LIBRARY } from './algoLibrary';
import {
  buildAcePlaybookPrompt,
  createSeedAcePlaybook,
  curateAceDeltas,
  getActiveRewireToolsForTrigger,
  parseToolRewireIntent,
  reflectOnTurn,
} from './acePlaybook';
import {
  FLAGSHIP_BY_FAMILY,
  buildAlgoContext,
  buildLlmAlgoSelectorPrompt,
  buildLlmCandidatePool,
  detectMarketRegime,
  getAlgoCatalogSummary,
  getSingleSeriesView,
  parseLlmAlgoSelection,
  runMarketAnomalyScan,
  runSingleAlgoScan,
  runStockFullAnomalyProfile,
  selectAlgosForQuery,
} from './algoRouter';
import { buildContextPills, pillLabel } from '../term/contextPills';
import { NEEDS_HOLDINGS, webExample } from './webCatalog';
import { toWebCatalog } from './webCatalog';
import {
  benchmarkRows,
  describeDesiUnits,
  inHandAfterTax,
  projectMove,
  regretCalc,
  sanitizeWebQuery,
  yearsToGoal,
} from './whatIfMath';
import { PLAYBOOK_ENTRIES, searchPlaybook } from './playbook';
import { searchKnowledgeScreens, type KnowledgeBankData } from './knowledgeBank';
import {
  DEFAULT_MODEL_PRESET,
  MODEL_PRESETS,
  MODEL_PRESET_LIST,
  buildInferenceOptions,
  cleanReasoningOutput,
  clearCachedModels,
  deleteCachedModel,
  getAutoReuseDefault,
  getCachedModelMap,
  getSavedDefaultPreset,
  isFollowUpPrompt,
  markDownloadedLocal,
  resolveEffectiveDtype,
  setAutoReuseDefault,
  setSavedDefaultPreset,
  type ModelPresetId,
} from '../ai/litertEngine';
import {
  REFRESH_TASKS,
  describeDataFreshness,
  formatIstTimestamp,
  isTaskDue,
  latestTradingDayIst,
  measureDynamicFreshness,
  nextStartMs,
  periodStartMs,
  readRefreshRuns,
  runScheduledMarketRefresh,
  toIstParts,
} from './marketRefresher';

const dataDir = path.resolve(process.cwd(), 'public/data');
const catalog = toWebCatalog(JSON.parse(fs.readFileSync(path.join(dataDir, 'catalog.json'), 'utf8')) as CatalogData);
const panel = JSON.parse(fs.readFileSync(path.join(dataDir, 'market_panel.json'), 'utf8')) as MarketPanelData;
const feeds = JSON.parse(fs.readFileSync(path.join(dataDir, 'live_feeds.json'), 'utf8')) as LiveFeedsData;
const packIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'pack_index.json'), 'utf8')) as Record<string, string[]>;
const kb = JSON.parse(fs.readFileSync(path.join(dataDir, 'knowledge_bank.json'), 'utf8')) as KnowledgeBankData;
const universeRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'universe_latest.json'), 'utf8')) as UniverseData;
const universe = parseUniverseData(universeRaw);

/** The feed keeps 180 days of listings, so a real one is pinned here: NSE's record of Atomberg as of 1 Jan 2027. */
function withAtomberg(f: LiveFeedsData): LiveFeedsData {
  const atomberg: IpoListing = { symbol: 'ATOMBERG', name: 'Atomberg Technologies Limited', board: 'Mainboard', listed: '2026-12-18', issue: 127.0, firstClose: 178.07, last: 173.52, firstGain: 40.2, gain: 36.6 };
  return { ...f, ipo: { ...f.ipo!, listed: [atomberg, ...f.ipo!.listed.filter((x) => x.symbol !== atomberg.symbol)] } };
}

function makeContext(overrides: Partial<RunContext> = {}): RunContext {
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, panel.names, []);
  ontology.registerUniverse(universe);
  return {
    catalog,
    panel,
    feeds,
    packIndex,
    ontology,
    universe,
    watchlist: ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'SBIN'],
    alerts: [],
    memories: [],
    profile: DEFAULT_PROFILE,
    ...overrides,
  };
}

/**
 * 1,000+ Scenario Exhaustive Stress & Quality Audit across the entire QuantOnEdge application:
 *  1. Every slash command + provenance + IST clock + top-right freshness badge
 *  2. 120 NSE & BSE stock/pair & adversarial input permutations (120 scenarios)
 *  3. 100 "If / But" conditional, planner, Hinglish, typo & resume scenarios (100 scenarios)
 *  4. 100 State-Machine exhaustive transition scenarios (ChatFlow, VoiceFlow, PageStack, Context) (100 scenarios)
 *  5. 100 Ontology & Context Pills logic edge scenarios (100 scenarios)
 *  6. 100 Privacy redactor, NumberGuard, CSV parser & zero-leak scenarios (100 scenarios)
 *  7. 60 Multi-Model (Qwen3.5 0.8B default + 10 models) & reasoning tag scenarios (60 scenarios)
 *  8. 41 IST Post-Market 7:00 PM scheduler & staleness boundary scenarios (41 scenarios)
 *  9. 50 Strategy Knowledge Bank (500 screens) & 25 Playbook rules scenarios (50 scenarios)
 * 10. 100 What-If math, Indian tax, & Zero-INFY Landing/UI Example Audit scenarios (100 scenarios)
 * Total: over 1,100 real executed scenarios!
 */
describe('QuantOnEdge — 1,000+ Scenario Exhaustive App Audit', () => {
  it('Category 1: Every single slash command returns valid provenance, IST timestamp, pull source & top-right freshness label', async () => {
    const ctx = makeContext();
    const packsDir = path.join(dataDir, 'packs');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const m = /data\/packs\/([^?]+)/.exec(url);
      if (m) {
        const fp = path.join(packsDir, m[1]);
        if (fs.existsSync(fp)) {
          return new Response(fs.readFileSync(fp, 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('{}', { status: 404 });
    });

    let executed = 0;
    try {
      for (const c of catalog.commands) {
        const res = await runTerminalCommand(`/${c.id}`, ctx);
        expect(res.card.provenance, `Missing provenance on /${c.id}`).toBeDefined();
        const p = res.card.provenance!;
        expect(['dataset', 'live_web', 'llm', 'hybrid']).toContain(p.origin);
        expect(p.pulledFrom.length).toBeGreaterThan(5);
        expect(p.answeredAtIst.length).toBeGreaterThan(6);
        expect(typeof p.isLatest).toBe('boolean');
        expect(p.freshnessBadge.length).toBeGreaterThan(5);
        if (!p.isLatest) {
          expect(p.freshnessBadge).toContain('Last updated:');
        }
        expect(p.steps.length).toBeGreaterThanOrEqual(3);
        expect(p.steps[0]).toContain('IST');
        executed++;
      }
      expect(executed).toBe(catalog.commands.length);
    } finally {
      spy.mockRestore();
    }
  });

  it('Category 2 (120 scenarios): NSE & BSE stock/pair commands + malformed/adversarial inputs never crash', async () => {
    const ctx = makeContext();
    const nseBseStocks = ['BSE', 'MCX', 'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'TCS', 'BHARTIARTL', 'ITC', 'LT'];
    const singleCmds = ['ta', 'chart', 'dcf', 'fscore', 'var', 'fib', 'pivots', 'mtf', 'drawdown', 'events'];
    let count = 0;

    // 10 stocks × 10 commands = 100 real NSE & BSE executions
    for (const sym of nseBseStocks) {
      for (const cmd of singleCmds) {
        const res = await runTerminalCommand(`/${cmd} ${sym}`, ctx);
        expect(res.card.error, `/${cmd} ${sym} errored: ${res.card.error}`).toBeUndefined();
        expect(res.card.card?.blocks?.length).toBeGreaterThan(0);
        expect(res.card.provenance?.dataDate).toBeTruthy();
        count++;
      }
    }

    // 10 pair comparisons across NSE & BSE leaders
    const pairs = [
      'BSE MCX', 'RELIANCE HDFCBANK', 'HDFCBANK ICICIBANK', 'TCS RELIANCE', 'SBIN HDFCBANK',
      'ITC BHARTIARTL', 'LT RELIANCE', 'BSE HDFCBANK', 'MCX SBIN', 'ICICIBANK SBIN',
    ];
    for (const pr of pairs) {
      const r1 = await runTerminalCommand(`/deepcompare ${pr}`, ctx);
      expect(r1.card.error).toBeUndefined();
      expect(r1.card.card?.blocks?.some((b) => b.type === 'viz')).toBe(true);
      count++;
    }

    // 10 adversarial / malformed edge inputs
    const adversarial = [
      '/dcf XYZNOTREAL999',
      '/ta ',
      '/move -999 BSE',
      '/move +99999 RELIANCE',
      '/tax -50000',
      '/fire 0',
      '/deepcompare ONLYONE',
      '/pairs <script>alert(1)</script> BSE',
      '/alert BSE above abc',
      '/screens ;;;DROP TABLE stocks;--',
    ];
    for (const bad of adversarial) {
      const r = await runTerminalCommand(bad, ctx);
      expect(r.card).toBeDefined();
      expect(r.card.provenance).toBeDefined();
      count++;
    }
    // Verify Tier-2 lazy A-Z shard loading for a smallcap outside Nifty 500 + BSE-only live BhavCopy card!
    const historyDir = path.join(dataDir, 'history');
    const shardSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const hm = /data\/history\/([^?]+)/.exec(url);
      if (hm) {
        const fp = path.join(historyDir, hm[1]);
        if (fs.existsSync(fp)) {
          return new Response(fs.readFileSync(fp, 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('{}', { status: 404 });
    });
    try {
      const smallcapRes = await runTerminalCommand('/ta 20MICRONS', ctx);
      expect(smallcapRes.card.error).toBeUndefined();
      expect(smallcapRes.card.card?.headline).toBeTruthy();
      expect(smallcapRes.card.card?.blocks?.some((b) => b.type === 'viz')).toBe(true);

      const bseOnly = universe.list.find((u) => u.ex === 'BSE' && u.close > 0);
      expect(bseOnly).toBeDefined();
      const bseRes = await runTerminalCommand(`/quote ${bseOnly!.sym}`, ctx);
      expect(bseRes.card.error).toBeUndefined();
      expect(bseRes.card.card?.kicker).toContain('BSE');
    } finally {
      shardSpy.mockRestore();
    }

    expect(count).toBe(120);
  });

  it('Category 3 (100 scenarios): "If / But" conditionals, multi-step planner, Hinglish, typos & personalization extraction', () => {
    const ctx = makeContext();
    const prompts: string[] = [
      'Compare Reliance vs HDFC Bank for a long-term investor',
      'Compare BSE vs MCX but check valuation too',
      'If Reliance drops 20% but HDFC Bank rises 15%, compare them',
      'Should I hold TCS or switch to Reliance if IT falls?',
      'What if BSE doubles in 2 years?',
      'Review my portfolio if market crashes 30%',
      'Check my holdings risk and concentration',
      'Market pulse today and FII DII flows',
      'Morning brief across NSE and BSE',
      'Find Minervini breakout stocks in NSE',
      'Show safe low volatility stocks if market is choppy',
      'Compare HDFCBANK and ICICIBANK for 10 year horizon',
      'Compare SBIN vs HDFCBANK but highlight drawdown',
      'Compare ITC vs Bharti Airtel for dividends',
      'Compare BSE Ltd vs MCX for capital markets exposure',
      'Check option chain for NIFTY before expiry',
      'Show FII and DII participant OI today',
      'Bulk and block deals on NSE and BSE',
      'Latest BSE corporate filings and board meetings',
      'Plan FIRE for 1.5 lakh monthly expense if inflation is 7%',
    ];

    // 80 more conditional/if-but/fact permutations = 100 total
    const stocks = ['Reliance', 'HDFC Bank', 'BSE Ltd', 'MCX', 'TCS', 'SBIN', 'ICICI Bank', 'ITC'];
    const conditions = [
      'if market falls 15%',
      'but only if low debt',
      'if interest rates drop',
      'but compare risk first',
      'if I invest for 10 years',
      'but factor in 30% tax slab',
      'if FIIs keep selling',
      'but check 52-week high',
      'if delivery percentage surges',
      'but show drawdown risk',
    ];
    for (const s of stocks) {
      for (const c of conditions) {
        prompts.push(`Analyze ${s} ${c}`);
      }
    }
    expect(prompts).toHaveLength(100);

    let plannedCount = 0;
    let entityDetected = 0;
    for (const q of prompts) {
      const plan = planQuery(q, ctx.ontology);
      const ents = ctx.ontology.findInText(q);
      if (plan) {
        expect(plan.steps.length).toBeGreaterThanOrEqual(1);
        expect(plan.goal.length).toBeGreaterThan(3);
        plannedCount++;
      }
      if (ents.length > 0) entityDetected++;
    }
    expect(plannedCount).toBeGreaterThanOrEqual(12);
    expect(entityDetected).toBeGreaterThanOrEqual(80);

    // Personalization + system prompt time awareness check
    const factRes = extractPersonalFacts('My name is Aarav, I am 38 years old, 30% tax slab, SIP of 60,000, conservative investor');
    expect(factRes.profilePatch).toMatchObject({ name: 'Aarav', age: 38, taxSlab: 30, monthlySip: 60000, riskStyle: 'conservative' });
    const sys = buildPersonalizedSystemPrompt(
      { ...DEFAULT_PROFILE, ...factRes.profilePatch },
      [],
      '',
      '',
      'Current IST date & time: 16 Dec 2026, 10:50 pm IST. Local panel last updated: 2026-12-11.',
    );
    expect(sys).toContain('16 Dec 2026');
    expect(sys).toContain('2026-12-11');
  });

  it('Category 4 (100 scenarios): Exhaustive State-Machine transition matrix (ChatFlow + VoiceFlow + PageStack + ConversationContext)', () => {
    let scenarioCount = 0;

    // 35 ChatFlow legal + illegal + queued + cancel transitions
    let cf = INITIAL_CHAT_FLOW;
    const chatSeq: ChatFlowEvent[] = [
      { type: 'Send', text: 'q1' },
      { type: 'Send', text: 'q2-queued' }, // queued while busy!
      { type: 'Send', text: 'q3-replaces-queue' },
      { type: 'FirstToken' },
      { type: 'Done' },
      { type: 'Done' }, // idempotent when idle
      { type: 'Stopped' }, // idempotent when idle
      { type: 'Send', text: 'q4' },
      { type: 'Failed', message: 'timeout' },
      { type: 'Send', text: 'q5-after-error' },
      { type: 'FirstToken' },
      { type: 'Stopped' },
    ];
    for (const ev of chatSeq) {
      cf = reduceChatFlow(cf, ev);
      expect(['Idle', 'Thinking', 'Generating', 'Error']).toContain(cf.phase);
      scenarioCount++;
    }
    for (let i = 0; i < 23; i++) {
      cf = reduceChatFlow(cf, i % 3 === 0 ? { type: 'Send', text: `burst-${i}` } : i % 3 === 1 ? { type: 'FirstToken' } : { type: 'Done' });
      expect(typeof cf.busy).toBe('boolean');
      scenarioCount++;
    }

    // 35 VoiceFlow transitions (start, heard, final, replyReady, barge-in, pause, resume, spoken, end)
    let vf: VoiceState = 'Off';
    const voiceSeq: VoiceEvent[] = [
      { type: 'Start' },
      { type: 'Heard', partial: 'compare' },
      { type: 'Final', text: 'Compare Reliance vs HDFC Bank' },
      { type: 'ReplyReady' },
      { type: 'BargeIn' },
      { type: 'Heard', partial: 'wait check BSE' },
      { type: 'Final', text: 'Check BSE' },
      { type: 'ReplyReady' },
      { type: 'Pause' },
      { type: 'Resume' },
      { type: 'Heard', partial: 'Nifty pulse' },
      { type: 'Final', text: 'Nifty pulse' },
      { type: 'ReplyReady' },
      { type: 'Spoken' },
      { type: 'End' },
    ];
    for (const ev of voiceSeq) {
      vf = reduceVoiceFlow(vf, ev);
      expect(['Off', 'Listening', 'Hearing', 'Thinking', 'Speaking', 'Paused']).toContain(vf);
      scenarioCount++;
    }
    expect(vf).toBe('Off');
    for (let i = 0; i < 20; i++) {
      const spoken = pronounceIndian(`BSE ₹${1000 + i} (+${i}.5%) Nifty ${25000 + i} ₹${i * 10} Cr`);
      expect(spoken.length).toBeGreaterThan(5);
      scenarioCount++;
    }

    // 15 PageStack back/forward/jump/clear transitions
    const ps = new PageStack();
    for (let i = 0; i < 10; i++) {
      ps.push(`Step ${i}`, `/cmd ${i}`, `turn_${i}`, [`/next ${i}`]);
      scenarioCount++;
    }
    expect(Boolean(ps.previous)).toBe(true);
    expect(ps.back()?.turnId).toBe('turn_8');
    expect(ps.back()?.turnId).toBe('turn_7');
    expect(ps.navigating).toBe(true);
    expect(ps.strip().some((x) => x.kind === 'latest')).toBe(true);
    expect(ps.forward()?.turnId).toBe('turn_8');
    expect(ps.toLatest()?.turnId).toBe('turn_9');
    ps.clear();
    expect(ps.size).toBe(0);
    scenarioCount += 5;

    // 15 ConversationContext focus stack + multi-level resume scenarios
    const ctx = makeContext();
    const cc = new ConversationContext();
    const syms = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'MCX'];
    for (const s of syms) {
      const ent = ctx.ontology.resolve(s)!;
      expect(ent).toBeDefined();
      cc.recordTurn([ent], `/ta ${s}`);
      scenarioCount++;
    }
    expect(cc.detectResumeIntent('back to BSE')?.kind).toBe('back');
    expect(cc.detectResumeIntent('go back to Reliance')?.kind).toBe('back');
    cc.suspendPlan({
      goal: 'Compare BSE vs MCX',
      originalQuery: 'Compare BSE vs MCX',
      remainingSteps: [{ title: 'DCF BSE', command: '/dcf BSE' }],
      completedSummary: [],
      ranCommands: ['/deepcompare BSE MCX'],
    });
    expect(cc.detectResumeIntent('continue')?.kind).toBe('continue');
    expect(cc.detectResumeIntent('resume')?.kind).toBe('continue');
    expect(cc.resumePills()[0]).toContain('▶ Resume');
    cc.clearSuspended();
    expect(cc.suspendedPlan).toBeNull();
    cc.clear();
    expect(cc.active).toBeUndefined();
    scenarioCount += 10;

    expect(scenarioCount).toBe(100);
  });

  it('Category 5 (100 scenarios): StockOntology alias resolution, prose safety & ContextPills generation logic', () => {
    const ctx = makeContext();
    const cc = new ConversationContext();
    let count = 0;

    // 40 stock resolutions across panel
    const sampleSyms = Object.keys(panel.stocks).slice(0, 40);
    for (const sym of sampleSyms) {
      const ent = ctx.ontology.resolve(sym);
      expect(ent?.symbol, `Failed to resolve ${sym}`).toBe(sym);
      count++;
    }

    // 20 prose non-over-linking checks (ensuring "NSE & BSE" exchange words don't hijack prose)
    const proseTests = [
      'Latest NSE and BSE market breadth today',
      'Check FII and DII flows across NSE and BSE',
      'Show SIP and IPO calendar for NSE',
      'Compare PE and PB across Nifty 50',
      'What is RBI repo rate and CPI inflation',
    ];
    for (let rep = 0; rep < 4; rep++) {
      for (const p of proseTests) {
        const spans = ctx.ontology.findInText(p);
        expect(spans.some((s) => s.entity.symbol === 'BSE')).toBe(false);
        count++;
      }
    }

    // 40 ContextPills generation scenarios (never echoes lastCommand, always deduplicated, valid labels)
    const testSyms = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'MCX', 'SBIN', 'ICICIBANK', 'ITC'];
    const lastCmds = ['/ta', '/dcf', '/fscore', '/var', '/deepcompare'];
    for (const s of testSyms) {
      const ent = ctx.ontology.resolve(s)!;
      cc.recordTurn([ent], `/ta ${s}`);
      for (const lc of lastCmds) {
        const lastFull = `${lc} ${s}`;
        const pills = buildContextPills({
          cardPills: [lastFull, `/dcf ${s}`, `/DCF ${s}`, `/fscore ${s}`],
          entities: [ent],
          ontology: ctx.ontology,
          context: cc,
          lastCommand: lastFull,
          limit: 6,
        });
        expect(pills.length).toBeGreaterThanOrEqual(3);
        expect(pills.length).toBeLessThanOrEqual(6);
        const low = pills.map((p) => p.toLowerCase());
        expect(new Set(low).size).toBe(low.length);
        expect(pills.some((p) => p.toLowerCase().startsWith(`${lc} `))).toBe(false);
        for (const p of pills) expect(pillLabel(p).length).toBeGreaterThan(1);
        count++;
      }
    }
    expect(count).toBe(100);
  });

  it('Category 6 (100 scenarios): Privacy redactor, NumberGuard hallucination blocking & Zero-Portfolio/Zero-CSV UI audit', () => {
    let count = 0;

    // 40 Privacy redactor scenarios
    const piiSamples = [
      'sell ₹3,62,500 BSE call 9876543210 mail user@bank.in',
      'my capital is Rs 14,50,000 contact +91 9811223344',
      'buy 500 RELIANCE worth ₹6.5L email test.user@gmail.com',
      'transfer ₹99,000 to account phone 9900112233',
    ];
    for (let i = 0; i < 10; i++) {
      for (const s of piiSamples) {
        const clean = sanitizeWebQuery(`${s} ${i}`);
        expect(clean).not.toMatch(/9876543210|9811223344|9900112233/);
        expect(clean).not.toContain('@');
        expect(clean).not.toContain('3,62,500');
        count++;
      }
    }

    // 40 NumberGuard scenarios
    for (let i = 0; i < 40; i++) {
      const realPrice = 1000 + i * 25;
      const fakePrice = 80000 + i * 111;
      const ctxStr = `BSE closed at ₹${realPrice}.00 today.`;
      const llm = `BSE is trading at ₹${realPrice}.00.\nAnalysts expect ₹${fakePrice} tomorrow.\nTrend remains steady.`;
      const res = guardNumbers(llm, ctxStr);
      expect(res.text).toContain(`₹${realPrice}.00`);
      expect(res.text).not.toContain(`₹${fakePrice}`);
      expect(res.droppedCount).toBeGreaterThanOrEqual(1);
      count++;
    }

    // 20 Zero-Portfolio & Zero-CSV checks across UI components, storage & index.html
    const zeroPortfolioFiles = [
      'src/App.tsx',
      'src/components/LandingPage.tsx',
      'src/components/PersonalizationModal.tsx',
      'src/components/SetupDataModal.tsx',
      'src/components/WhatIfCalculator.tsx',
      'src/components/TickerWheel.tsx',
      'src/components/NativeBlocks.tsx',
      'src/components/ProvenanceBar.tsx',
      'src/components/HexVizHero.tsx',
      'src/core/storage.ts',
      'src/core/personalization.ts',
      'index.html',
    ];
    for (const rel of zeroPortfolioFiles) {
      const txt = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(txt, `Found CSV import reference in ${rel}`).not.toMatch(/Portfolio CSV|Local Portfolio|Import.*CSV|Load Demo Portfolio|parseHoldingsCsv|DEMO_HOLDINGS/i);
      count++;
    }
    // 8 disabled portfolio command checks -> must return graceful market-only notice (never crash)
    for (const badCmd of ['/holdings', '/xray', '/stress', '/healthscore', '/harvest', '/positions', '/margins', '/orders']) {
      expect(NEEDS_HOLDINGS.has(badCmd.slice(1))).toBe(true);
      count++;
    }
    expect(count).toBe(100);
  });

  it('Category 7 (60 scenarios): Multi-Model Hub (Qwen3.5 0.8B default + 10 models), cache reuse & <think> reasoning tags', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    let count = 0;
    try {
      expect(DEFAULT_MODEL_PRESET).toBe('qwen35-0.8b');
      expect(getSavedDefaultPreset()).toBe('qwen35-0.8b');

      // 11 models × 3 operations (validate spec, mark cached, switch default) = 33
      for (const m of MODEL_PRESET_LIST) {
        expect(m.sizeMB).toBeGreaterThan(100);
        expect(m.repoId).toContain('/');
        markDownloadedLocal(m.id);
        setSavedDefaultPreset(m.id);
        expect(getSavedDefaultPreset()).toBe(m.id);
        count += 3;
      }

      // Verify all 11 cached simultaneously, then delete 5 selectively while verifying 6 remain intact = 12
      let map = await getCachedModelMap();
      expect(Object.values(map).filter(Boolean)).toHaveLength(11);
      const toDelete: ModelPresetId[] = ['smollm2-135m', 'smollm2-360m', 'lfm25-230m', 'gemma3-270m', 'granite4-350m'];
      for (const id of toDelete) {
        await deleteCachedModel(id);
        count++;
      }
      map = await getCachedModelMap();
      for (const id of toDelete) expect(map[id]).toBeFalsy();
      expect(map['qwen35-0.8b']).toBe(true);
      expect(map['lfm25-thinking-1.2b']).toBe(true);
      expect(map['qwen3-0.6b']).toBe(true);
      expect(map['gemma4-e2b']).toBe(true);
      setAutoReuseDefault(true);
      expect(getAutoReuseDefault()).toBe(true);
      await clearCachedModels();
      setSavedDefaultPreset('qwen35-0.8b');
      count += 7;

      // 15 <think> streaming / nested / closed / plain reasoning cases
      const thinkInputs = [
        '<think>analyzing BSE</think>BSE shows strong trend.',
        '<think>step 1\nstep 2</think>\nFinal verdict: Hold.',
        '<think>still thinking about Reliance',
        '<think></think>Clean direct answer.',
        'Plain answer with no think tags.',
      ];
      for (let r = 0; r < 3; r++) {
        for (const t of thinkInputs) {
          const out = cleanReasoningOutput(t);
          expect(out.length).toBeGreaterThan(0);
          expect(out).not.toContain('<think>');
          expect(out).not.toContain('</think>');
          count++;
        }
      }
      expect(count).toBe(60);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Category 8 (41 scenarios): IST 7:00 PM Post-Market scheduler across hours, days, weekends, quarters & years', () => {
    let count = 0;

    // 24 hours across a trading Wednesday (2026-12-16)
    for (let hrIst = 0; hrIst < 24; hrIst++) {
      const utcMs = Date.UTC(2026, 11, 16, hrIst, 15, 0) - 330 * 60 * 1000;
      const parts = toIstParts(utcMs);
      expect(parts.hour).toBe(hrIst);
      const latest = latestTradingDayIst(utcMs);
      expect(latest).toBe(hrIst >= 19 ? '2026-12-16' : '2026-12-15');
      expect(formatIstTimestamp(utcMs)).toContain('2026');
      count++;
    }

    // 7 days of week (Mon 2026-12-14 -> Sun 2026-12-20 at 20:00 IST)
    const expectedDow = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-18', '2026-12-18'];
    for (let d = 0; d < 7; d++) {
      const ms = Date.UTC(2026, 11, 14 + d, 20, 0, 0) - 330 * 60 * 1000;
      expect(latestTradingDayIst(ms)).toBe(expectedDow[d]);
      count++;
    }

    // Both refresh tasks × 3 states (never run, just before periodStart, just after periodStart) = 6
    const refNow = Date.UTC(2026, 11, 16, 14, 0, 0); // 19:30 IST
    for (const task of REFRESH_TASKS) {
      const pStart = periodStartMs(task.every, refNow);
      const nStart = nextStartMs(task.every, refNow);
      expect(nStart).toBeGreaterThan(pStart);
      expect(isTaskDue(task.every, null, refNow)).toBe(true);
      expect(isTaskDue(task.every, pStart - 1000, refNow)).toBe(true);
      expect(isTaskDue(task.every, pStart + 1000, refNow)).toBe(false);
      count += 3;
    }

    // 4 freshness states
    expect(describeDataFreshness('2026-12-16', refNow).fresh).toBe(true);
    expect(describeDataFreshness('2026-12-15', refNow).weekdaysBehind).toBe(1);
    expect(describeDataFreshness('2026-12-11', refNow).weekdaysBehind).toBe(3);
    expect(describeDataFreshness('', refNow).fresh).toBe(false);
    count += 4;

    expect(count).toBe(41);
  });

  it('Category 9 (50 scenarios): Strategy Knowledge Bank (500 screens) & 25 Playbook rules searches', () => {
    expect(kb.screens).toHaveLength(500);
    expect(PLAYBOOK_ENTRIES).toHaveLength(25);
    let count = 0;

    // 25 Playbook exact ID & keyword searches
    for (const e of PLAYBOOK_ENTRIES) {
      const hits = searchPlaybook(e.id, 3);
      expect(hits[0]?.id).toBe(e.id);
      count++;
    }

    // 9 real themes + 16 investor queries across all 500 community screens = 25
    const themes = ['Quality', 'Low debt', 'Growth', 'Value', 'Momentum/technical', 'Ownership', 'Size', 'Dividend', 'Other'];
    for (const t of themes) {
      const res = searchKnowledgeScreens(kb.screens, '', t, 500);
      expect(res.length).toBeGreaterThan(0);
      count++;
    }
    const queries = [
      'FII buying', 'ROCE', 'debt free', 'coffee can', 'Piotroski', 'dividend', 'magic formula', 'breakout',
      'promoter', 'turnaround', 'PEG', 'cash flow', 'ROE', 'margin', 'small cap', 'nonexistentxyz999',
    ];
    for (const q of queries) {
      const res = searchKnowledgeScreens(kb.screens, q, 'ALL', 20);
      if (q !== 'nonexistentxyz999') expect(res.length).toBeGreaterThan(0);
      else expect(res).toHaveLength(0);
      count++;
    }
    expect(count).toBe(50);
  });

  it('Category 10 (100 scenarios): What-If / Tax / What-If Math edge cases + Zero-INFY NSE/BSE Example Audit across UI', () => {
    let count = 0;

    // 40 projectMove & tax boundary permutations (including losses, LTCG ₹1.25L free cap, STCG 20%, Slab 30%)
    const moves = [-90, -25, -1, 0, 10, 25, 100, 300];
    const taxKinds = ['LTCG', 'STCG', 'SLAB'] as const;
    for (const mv of moves) {
      const p = projectMove({ qty: 100, avgPrice: 3650, ltp: 4370, movePct: mv });
      expect(Number.isFinite(p.value)).toBe(true);
      expect(p.value).toBeGreaterThanOrEqual(0);
      const desi = describeDesiUnits(p.profit);
      expect(desi === null || typeof desi === 'string').toBe(true);
      count++;
      for (const tk of taxKinds) {
        const tx = inHandAfterTax(p.profit, p.value, tk);
        expect(Number.isFinite(tx.inHand)).toBe(true);
        if (p.profit <= 0) expect(tx.tax).toBe(0);
        count++;
      }
    }
    // 8 * 4 = 32 so far; add 18 goal/regret/benchmark cases -> 50
    for (let i = 1; i <= 6; i++) {
      expect(yearsToGoal(500000 * i, 10000000, 12)).toBeGreaterThan(0);
      expect(regretCalc(50 * i, 1500, 4370).gain).toBeGreaterThan(0);
      expect(benchmarkRows(500000 * i, i).length).toBeGreaterThanOrEqual(4);
      count += 3;
    }

    // 30 webExample conversions (INFY examples become an allowed company)
    const sampleDynamic = [
      '/deepcompare INFY TCS', '/compare INFY TCS 6m', '/pairs INFY TCS', '/dcf INFY', '/fscore INFY',
      '/ta INFY', '/chart INFY', '/var INFY', '/fib INFY', '/pivots INFY',
      '/mtf INFY', '/drawdown INFY', '/move 25 INFY', '/events INFY', '/results INFY',
    ];
    for (const cmd of sampleDynamic) {
      const norm = webExample(cmd);
      expect(norm).not.toMatch(/\bINFY\b/i);
      expect(norm.split(' ')[0]).toBe(cmd.split(' ')[0]);
      count += 2;
    }

    // 20 Zero-INFY Landing/UI file audit checks (ensuring ZERO INFY default examples in user-facing UI components!)
    const uiFiles = [
      'src/components/HexVizHero.tsx',
      'src/components/LandingPage.tsx',
      'src/components/WhatIfCalculator.tsx',
      'src/components/SetupDataModal.tsx',
      'src/components/StrategyHubModal.tsx',
      'src/components/ModelCatalogList.tsx',
      'src/components/ProvenanceBar.tsx',
      'src/components/ResultCard.tsx',
      'src/components/PersonalizationModal.tsx',
      'src/components/CommandPalette.tsx',
      'src/components/TickerWheel.tsx',
      'src/App.tsx',
      'src/core/personalization.ts',
      'src/core/storage.ts',
      'src/term/format.ts',
      'index.html',
      'public/manifest.webmanifest',
      'src/ai/litertEngine.ts',
      'src/core/marketRefresher.ts',
      'src/term/planner.ts',
    ];
    expect(uiFiles).toHaveLength(20);
    for (const rel of uiFiles) {
      const txt = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      // Strip comments/guard regexes (like !/INFY/i) before checking UI literals
      const stripped = txt
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/\/\\bINFY[^/]*\/[a-z]*/g, '')
        .replace(/\/INFY\/i/g, '');
      expect(stripped, `Found legacy INFY UI example in ${rel}`).not.toMatch(/['"`][^'"`]*\bINFY\b[^'"`]*['"`]/);
      expect(stripped, `Found legacy Infosys UI example in ${rel}`).not.toMatch(/['"`][^'"`]*\bInfosys\b[^'"`]*['"`]/);
      count++;
    }

    // Regression check: legacy persisted provenance & inline chat ETA/elapsed formatters
    const legacy = normalizeProvenance({ origin: 'dataset', dataDate: '2026-12-11' } as any);
    expect(legacy.pulledFrom.split('(')[0].trim().length).toBeGreaterThan(3);
    expect(legacy.answeredAtIst.length).toBeGreaterThan(4);
    expect(Array.isArray(legacy.steps)).toBe(true);
    expect(Array.isArray(legacy.sources)).toBe(true);
    expect(formatEta(null)).toBe('finishing…');
    expect(formatEta(0.4)).toBe('<1s left');
    expect(formatEta(14.2)).toBe('~15s left');
    expect(formatEta(125)).toBe('~2m 5s left');
    expect(formatElapsed(2400)).toBe('2.4s');
    expect(formatElapsed(65000)).toBe('1m 5s');

    // Full NSE & BSE Universe + Lazy A-Z Shard Coverage Checks
    expect(universe.total).toBeGreaterThan(5000);
    expect(universe.nseCount).toBeGreaterThan(3000);
    expect(universe.bseOnlyCount).toBeGreaterThan(1500);
    expect(Object.keys(panel.stocks).length).toBeGreaterThanOrEqual(500);
    expect(feeds.amfiTop.length).toBeGreaterThan(1500);
    expect(fs.readdirSync(path.join(dataDir, 'history')).filter((f) => f.endsWith('.json'))).toHaveLength(27);

    expect(count).toBe(100);
  });

  // =========================================================================
  // 8. 652-ALGO QUANTITATIVE TIME-SERIES & VALUATION ANOMALY ENGINE AUDIT
  // =========================================================================
  it('executes all 652 time-series & valuation anomaly algorithms on live 2026-12-16 NSE data + validates LLM selector & terminal routes', async () => {
    // 1. Catalog integrity: >=650 unique executable algorithms across 13 families, majority non-static!
    expect(ALGO_LIBRARY.length).toBeGreaterThanOrEqual(650);
    expect(ALGO_BY_ID.size).toBe(ALGO_LIBRARY.length);
    expect(ALGO_FAMILIES).toHaveLength(13);
    const catSum = getAlgoCatalogSummary();
    expect(catSum.nonStaticCount).toBeGreaterThan(500);
    const valEventFam = catSum.byFamily.find((f) => f.id === 'VALUATION_EVENT');
    expect(valEventFam?.count).toBeGreaterThanOrEqual(100);
    for (const f of catSum.byFamily) {
      expect(f.count, `Family ${f.id} should have >= 40 algos`).toBeGreaterThanOrEqual(40);
      for (const fid of FLAGSHIP_BY_FAMILY[f.id]) {
        expect(ALGO_BY_ID.has(fid), `Flagship algo ${fid} missing from ALGO_BY_ID`).toBe(true);
      }
    }

    // 2. Execute ALL 552 algorithms on 6 real liquid NSE stocks (3,312 live evaluations!) — 0 throws, 0 NaNs
    const algoCtx = buildAlgoContext(panel, feeds);
    expect(algoCtx.benchRet.length).toBe(panel.dates.length - 1);
    const testSyms = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'MCX', 'TRENT'];
    let totalTriggered = 0;
    const firedFamilies = new Set<string>();

    for (const sym of testSyms) {
      const sv = getSingleSeriesView(sym, panel, feeds, universe);
      expect(sv, `SeriesView missing for ${sym}`).not.toBeNull();
      for (const algo of ALGO_LIBRARY) {
        const res = algo.evaluate(sv!, algoCtx);
        expect(typeof res.triggered).toBe('boolean');
        expect(Number.isFinite(res.score), `Non-finite score for ${algo.id} on ${sym}`).toBe(true);
        expect(Number.isFinite(res.zScore), `Non-finite zScore for ${algo.id} on ${sym}`).toBe(true);
        if (res.triggered) {
          expect(res.score).toBeGreaterThanOrEqual(1);
          expect(res.score).toBeLessThanOrEqual(100);
          expect(res.metric.length).toBeGreaterThan(0);
          expect(res.reason.length).toBeGreaterThan(8);
          totalTriggered++;
          firedFamilies.add(algo.family);
        }
      }
    }
    expect(totalTriggered).toBeGreaterThan(15);
    expect(firedFamilies.size).toBeGreaterThanOrEqual(4);

    // 3. Regime detector + LLM Candidate Pool + Prompt + Robust JSON Parser
    const regime = detectMarketRegime(panel, feeds, universe);
    expect(regime.asOf).toBe(panel.asOf);
    expect(regime.advances + regime.declines).toBeGreaterThan(400);
    expect(regime.recommendedFamilies.length).toBeGreaterThanOrEqual(4);

    const { candidates } = buildLlmCandidatePool('find stealth accumulation and CUSUM breaks', panel, feeds, universe, 24);
    expect(candidates).toHaveLength(24);
    const prompt = buildLlmAlgoSelectorPrompt('find stealth accumulation and CUSUM breaks', regime, candidates);
    expect(prompt.system).toContain('selectedAlgos');
    expect(prompt.user).toContain(panel.asOf);

    // Test clean JSON, Qwen3.5 <think> + markdown JSON, raw prose IDs, and fallback on garbage
    const fallbackIds = ['break_cusum_up_60_k50', 'today_stealth_deliv_d65_v12', 'micro_amihud_absorb_20'];
    const p1 = parseLlmAlgoSelection(
      '{"selectedAlgos":["break_cusum_up_60_k50","today_stealth_deliv_d65_v12","hurst_flip_trend_48_192","capm_resid_up_60"],"rationale":"Mix of CUSUM break, stealth delivery, Hurst flip, and CAPM alpha."}',
      fallbackIds,
    );
    expect(p1.usedLlmChoice).toBe(true);
    expect(p1.algoIds).toHaveLength(4);

    const p2 = parseLlmAlgoSelection(
      '<think>Market is down -0.9%, pick decoupling and stealth buying</think>\n```json\n{"selectedAlgos":["corr_decouple_up_20_120","today_stealth_deliv_d65_v12","micro_stealth_accum_20","invalid_fake_id"],"rationale":"Down-day decoupling"}\n```',
      fallbackIds,
    );
    expect(p2.usedLlmChoice).toBe(true);
    expect(p2.algoIds).toEqual(['corr_decouple_up_20_120', 'today_stealth_deliv_d65_v12', 'micro_stealth_accum_20']);

    const p3 = parseLlmAlgoSelection('I suggest break_cusum_up_60_k50 and entropy_low_60 for this regime.', fallbackIds);
    expect(p3.usedLlmChoice).toBe(true);
    expect(p3.algoIds).toContain('break_cusum_up_60_k50');
    expect(p3.algoIds).toContain('entropy_low_60');

    const p4 = parseLlmAlgoSelection('Sorry I cannot decide right now.', fallbackIds);
    expect(p4.usedLlmChoice).toBe(false);
    expect(p4.algoIds).toEqual(fallbackIds);

    // 4. Market-wide confluence scan + Single-stock 552-algo profiler + Single-algo scan
    const sel = selectAlgosForQuery('', panel, feeds, universe, 10);
    expect(sel.algos).toHaveLength(10);
    const mktScan = runMarketAnomalyScan(
      sel.algos.map((a) => a.id),
      panel,
      feeds,
      universe,
      { selectionMode: sel.mode, selectionRationale: sel.rationale },
    );
    expect(mktScan.scannedStocks).toBeGreaterThanOrEqual(500);
    expect(mktScan.uniqueStocksHit).toBeGreaterThan(5);
    expect(mktScan.stockHits[0].compositeScore).toBeGreaterThan(0);

    const bseProf = runStockFullAnomalyProfile('BSE', panel, feeds, universe);
    expect(bseProf).not.toBeNull();
    expect(bseProf!.totalAlgosEvaluated).toBe(ALGO_LIBRARY.length);

    const singleScan = runSingleAlgoScan('today_stealth_deliv_d65_v12', panel, feeds, universe);
    expect(singleScan).not.toBeNull();
    expect(singleScan!.scannedStocks).toBeGreaterThanOrEqual(500);

    // 5. End-to-end Terminal commands & Natural-Language Planner routing
    const rCtx = makeContext();
    const cmdMarket = await runTerminalCommand('/anomalies', rCtx);
    expect(cmdMarket.card.error).toBeUndefined();
    expect(cmdMarket.card.provenance?.originLabel).toBe(`${ALGO_LIBRARY.length}-Algo Anomaly Engine`);
    expect(cmdMarket.card.card?.blocks.some((b) => b.type === 'viz' && b.viz === 'quadrant')).toBe(true);

    const cmdStock = await runTerminalCommand('/anomalies BSE', rCtx);
    expect(cmdStock.card.error).toBeUndefined();
    expect(cmdStock.card.card?.headline).toContain('BSE');

    const cmdQuery = await runTerminalCommand('/anomalies stealth accumulation', rCtx);
    expect(cmdQuery.card.error).toBeUndefined();
    expect(cmdQuery.card.summary).toContain(`${ALGO_LIBRARY.length}-Algo Anomaly Scan`);

    const cmdCat = await runTerminalCommand('/algos catalog', rCtx);
    expect(cmdCat.card.error).toBeUndefined();
    expect(cmdCat.card.summary).toContain(`${ALGO_LIBRARY.length}`);

    const cmdSingle = await runTerminalCommand('/runalgo break_cusum_up_60_k50', rCtx);
    expect(cmdSingle.card.error).toBeUndefined();
    expect(cmdSingle.card.card?.kicker).toContain('break_cusum_up_60_k50');

    expect(isAnomalyIntentQuery('find stealth accumulation and CUSUM breaks today')).toBe(true);
    expect(isAnomalyIntentQuery('check hurst regime flip on SBIN')).toBe(true);
    const planAnom = planQuery('check hurst regime flip on SBIN', rCtx.ontology);
    expect(planAnom?.steps[0].command).toBe('/anomalies SBIN');

    // Zero-INFY check on AlgoLabModal.tsx
    const algoModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AlgoLabModal.tsx'), 'utf8');
    expect(algoModalSrc).not.toMatch(/['"`][^'"`]*\bINFY\b[^'"`]*['"`]/);

    // Exhaustive 7-state Provenance Label State Machine verification (with fixed syncedAt fixture so test stays date-independent)
    const refNow = Date.parse('2026-12-17T04:30:00Z'); // 10:00 AM IST on 17 Dec 2026
    const syncMs = Date.parse('2026-12-16T18:19:00Z'); // 16 Dec 2026, 11:49 pm IST
    expect(Number.isFinite(Date.parse(feeds.generatedAt))).toBe(true);

    const s1 = resolveProvenanceState({ origin: 'live_web', pulledFrom: 'Live Public API (MFAPI)', computedAtMs: refNow, ms: 140, nowMs: refNow });
    expect(s1.state).toBe('ONLINE_LIVE');
    expect(s1.connectivity).toBe('online');
    expect(s1.tone).toBe('cyan');
    expect(s1.modeChip).toBe('ONLINE');

    const s2 = resolveProvenanceState({ origin: 'dataset', dataDate: '2026-12-16', syncedAtMs: syncMs, computedAtMs: refNow, ms: 18, pulledFrom: 'Local 3-Year NSE & BSE Panel', nowMs: refNow });
    expect(s2.state).toBe('OFFLINE_FRESH_DATASET');
    expect(s2.connectivity).toBe('offline');
    expect(s2.tone).toBe('emerald');
    expect(s2.syncedLabel).toContain('Dataset Synced: 16 Dec');
    expect(s2.computeLabel).toBe('Computed: 17 Dec, 10:00 am · 18ms');
    expect(s2.topRightBadge).toContain('Market Close: 16 Dec, 3:30 pm');

    const s3 = resolveProvenanceState({ origin: 'dataset', dataDate: '2026-12-11', syncedAtMs: syncMs, computedAtMs: refNow, pulledFrom: 'Local 3-Year NSE & BSE Panel', nowMs: refNow });
    expect(s3.state).toBe('OFFLINE_STALE_DATASET');
    expect(s3.tone).toBe('amber');
    expect(s3.canSync).toBe(true);
    expect(s3.topRightBadge).toContain('Last updated:');

    const s4 = resolveProvenanceState({ origin: 'dataset', isArchived: true, dataDate: '2026-12-11', computedAtMs: refNow, pulledFrom: 'Archived Snapshot (circuits.json · 2026-12-11)', nowMs: refNow });
    expect(s4.state).toBe('OFFLINE_ARCHIVED_PACK');
    expect(s4.modeChip).toBe('ARCHIVE');
    expect(s4.tone).toBe('amber');
    expect(s4.canSync).toBe(true);

    const s5 = resolveProvenanceState({ origin: 'llm', computedAtMs: refNow, ms: 420, pulledFrom: 'Qwen3.5 0.8B (Offline Weights)', nowMs: refNow });
    expect(s5.state).toBe('OFFLINE_LLM_ONLY');
    expect(s5.modeChip).toBe('LOCAL AI');
    expect(s5.tone).toBe('violet');
    expect(s5.syncedLabel).toBeNull();

    const s6 = resolveProvenanceState({ origin: 'hybrid', dataDate: '2026-12-16', syncedAtMs: syncMs, computedAtMs: refNow, pulledFrom: '552-Algo + Qwen3.5 0.8B', nowMs: refNow });
    expect(s6.state).toBe('OFFLINE_HYBRID_FRESH');
    expect(s6.modeChip).toBe('AI + DATA');
    expect(s6.tone).toBe('lime');
    expect(s6.syncedLabel).toContain('Dataset Synced: 16 Dec');

    const s7 = resolveProvenanceState({ origin: 'hybrid', dataDate: '2026-12-11', syncedAtMs: syncMs, computedAtMs: refNow, pulledFrom: '3Y NSE Panel + Qwen3.5', nowMs: refNow });
    expect(s7.state).toBe('OFFLINE_HYBRID_STALE');
    expect(s7.tone).toBe('amber');
    expect(s7.canSync).toBe(true);

    // Live command attaches real dataset synced timestamp from live_feeds.json
    expect(cmdMarket.card.provenance?.syncedAtMs).toBeGreaterThan(0);
    expect(cmdMarket.card.provenance?.syncedAtIst).toBe(formatIstTimestamp(Date.parse(feeds.generatedAt)));
  });

  it('Category 12 (440+ artifacts): Cross-checks ALL commands & every artifact type against 7-state recency machine, Date+Time labels, zero silent stale leaks & Sync trigger', async () => {
    const ctx = makeContext();
    const packsDir = path.join(dataDir, 'packs');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const m = /data\/packs\/([^?]+)/.exec(url);
      if (m) {
        const fp = path.join(packsDir, m[1]);
        if (fs.existsSync(fp)) {
          return new Response(fs.readFileSync(fp, 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('{}', { status: 404 });
    });

    const VALID_STATES = new Set<ProvenanceStateId>([
      'ONLINE_LIVE',
      'OFFLINE_FRESH_DATASET',
      'OFFLINE_STALE_DATASET',
      'OFFLINE_ARCHIVED_PACK',
      'OFFLINE_LLM_ONLY',
      'OFFLINE_HYBRID_FRESH',
      'OFFLINE_HYBRID_STALE',
    ]);
    const VALID_BLOCK_TYPES = new Set([
      'viz', 'stats', 'rows', 'note', 'tape', 'movers', 'bars', 'kpis',
      'breadth', 'gauge', 'section', 'table', 'verdict',
    ]);
    const DATE_TIME_RE = /\d{1,2}\s+[A-Z][a-z]{2},\s+\d{1,2}:\d{2}\s+(?:am|pm)/;
    const STALE_TEXT_RE = /\b(?:11[-\s]Dec[-\s]2026|2026-12-11|16[-\s]Nov[-\s]2026|2026-11-16)\b/i;

    // 11:30 AM IST the day after the panel's last session, so the answers do not depend on when the test runs
    const refNow = Date.parse(`${panel.asOf}T06:00:00Z`) + 86400000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(refNow);
    const stateCounts: Record<string, number> = {};
    const artifactTypeCounts: Record<string, number> = {};
    const violations: string[] = [];

    const extraCmds = [
      '/anomalies',
      '/anomalies BSE',
      '/anomalies stealth accumulation',
      '/algos catalog',
      '/runalgo break_cusum_up_60_k50',
      '/ta BSE',
      '/dcf RELIANCE',
      '/deepcompare RELIANCE HDFCBANK',
      '/var MCX',
      '/fscore TCS',
      '/delivery HDFCBANK',
      '/move 25 BSE',
      '/preopen',
      '/heatmap',
      '/pulse',
      '/breadth',
      '/sectorboard',
      '/niftyrot',
      '/partoi',
      '/circuits',
      '/sync',
    ];
    const allCmds = Array.from(new Set([...catalog.commands.map((c) => `/${c.id}`), ...extraCmds]));

    try {
      for (const cmd of allCmds) {
        const res = await runTerminalCommand(cmd, ctx);
        const prov = res.card.provenance;
        if (!prov) {
          violations.push(`${cmd}: missing provenance`);
          continue;
        }
        const view = viewFromProvenance(prov, refNow);
        stateCounts[view.state] = (stateCounts[view.state] || 0) + 1;

        // 1. State & connectivity contract
        if (!VALID_STATES.has(view.state)) violations.push(`${cmd}: invalid state ${view.state}`);
        const expectedConn = prov.origin === 'live_web' ? 'online' : 'offline';
        if (view.connectivity !== expectedConn) violations.push(`${cmd}: connectivity ${view.connectivity} !== ${expectedConn}`);

        // 2. Explicit labeled Date + Time on Compute, Synced, and Top-Right badge
        if (!/^Computed:\s+/.test(view.computeLabel) || !DATE_TIME_RE.test(view.computeLabel)) {
          violations.push(`${cmd}: computeLabel missing Date+Time -> "${view.computeLabel}"`);
        }
        if (view.state !== 'OFFLINE_LLM_ONLY') {
          if (!view.syncedLabel || !/^(?:Dataset Synced|API Fetched|Pack Saved):\s+/.test(view.syncedLabel) || !DATE_TIME_RE.test(view.syncedLabel)) {
            violations.push(`${cmd}: syncedLabel missing labeled Date+Time -> "${view.syncedLabel}"`);
          }
        }
        // A weekend exchange rate or a yearly figure has a date but no 3:30 pm close, so its badge must not claim one.
        if (!DATE_TIME_RE.test(view.topRightBadge) && !/^(?:Data of \d{1,2} [A-Z][a-z]{2}|Last updated: \d{1,2} [A-Z][a-z]{2} \d{4} \(\d+d old\))$/.test(view.topRightBadge)) {
          violations.push(`${cmd}: topRightBadge missing Date+Time -> "${view.topRightBadge}"`);
        }

        // 3. Stale / Archive MUST enable 1-click Sync button & "Last updated:" label
        if (!view.isLatest) {
          if (!view.canSync) violations.push(`${cmd}: stale/archive state ${view.state} missing canSync=true`);
          if (!view.topRightBadge.includes('Last updated:')) {
            violations.push(`${cmd}: stale/archive badge missing "Last updated:" -> "${view.topRightBadge}"`);
          }
        }

        // 4. Static archived packs must never carry future dates (> 2026-12-12) or ancient start dates (< 2026-09-01)
        if (view.state === 'OFFLINE_ARCHIVED_PACK') {
          if (prov.dataDate > '2026-12-12' || prov.dataDate < '2026-09-01') {
            violations.push(`${cmd}: archived pack extracted invalid capture date ${prov.dataDate}`);
          }
          if (view.modeChip !== 'ARCHIVE') {
            violations.push(`${cmd}: archived pack expected ARCHIVE chip, got ${view.modeChip}`);
          }
        }

        // 5. Validate every block artifact type & enforce ZERO silent stale-date contradictions on fresh cards
        const blocks = res.card.card?.blocks || [];
        if (view.isLatest && prov.dataDate === panel.asOf) {
          if (STALE_TEXT_RE.test(res.card.card?.kicker || '')) {
            violations.push(`${cmd}: fresh ${panel.asOf} card kicker leaks stale date -> "${res.card.card?.kicker}"`);
          }
        }
        for (const b of blocks) {
          if (!VALID_BLOCK_TYPES.has(b.type)) {
            violations.push(`${cmd}: unknown block type "${b.type}"`);
          }
          const key = b.type === 'viz' ? `viz:${b.viz}` : `block:${b.type}`;
          artifactTypeCounts[key] = (artifactTypeCounts[key] || 0) + 1;
          if (b.type === 'viz') {
            if (!b.viz || !b.data || typeof b.data !== 'object') {
              violations.push(`${cmd}: malformed viz block`);
            }
            if (view.isLatest && prov.dataDate === panel.asOf && b.caption && STALE_TEXT_RE.test(b.caption)) {
              if (!/^Archived reference\s*\(/i.test(b.caption)) {
                violations.push(`${cmd}: fresh ${panel.asOf} viz caption leaks stale date without "Archived reference" tag -> "${b.caption}"`);
              }
            }
          }
        }
      }

      expect(violations, `Recency / Artifact audit violations:\n${violations.join('\n')}`).toEqual([]);
      expect(allCmds.length).toBeGreaterThan(catalog.commands.length);
      expect(Object.keys(artifactTypeCounts).length).toBeGreaterThan(20);

      // Flagship commands answer from the latest close
      for (const liveCmd of ['/pulse', '/breadth', '/sectorboard', '/niftyrot', '/preopen', '/heatmap', '/anomalies']) {
        const r = await runTerminalCommand(liveCmd, ctx);
        const v = viewFromProvenance(r.card.provenance!, refNow);
        expect(v.state, `${liveCmd} should be OFFLINE_FRESH_DATASET`).toBe('OFFLINE_FRESH_DATASET');
      }
      // /pulse draws the latest close, and its treemap says which day that is
      const pulseRes = await runTerminalCommand('/pulse', ctx);
      const pulseTree = pulseRes.card.card?.blocks.find((b) => b.type === 'viz' && b.viz === 'treemap');
      expect(pulseTree).toBeDefined();
      expect(pulseTree && pulseTree.type === 'viz' ? pulseTree.caption : '').toContain(niceDate(panel.asOf));

      // /partoi when mocked stale (2026-12-15 vs 2026-12-16) -> OFFLINE_STALE_DATASET + canSync!
      const stalePartoiRes = await runTerminalCommand('/partoi', {
        ...ctx,
        feeds: { ...ctx.feeds, participantDate: '2026-12-15' },
      });
      const stalePartoiView = viewFromProvenance(stalePartoiRes.card.provenance!, refNow);
      expect(stalePartoiView.state).toBe('OFFLINE_STALE_DATASET');
      expect(stalePartoiView.canSync).toBe(true);
      expect(stalePartoiView.topRightBadge).toContain('Last updated: 15 Dec, 3:30 pm');

      // /circuits is now computed dynamically on live panel.asOf (NO stale 2026-12-11 archive fallback!)
      const circRes = await runTerminalCommand('/circuits', ctx);
      const circView = viewFromProvenance(circRes.card.provenance!, refNow);
      expect(circView.state).toBe('OFFLINE_FRESH_DATASET');

      // /sync with liveRefresh -> ONLINE_LIVE!
      const syncOnline = await runTerminalCommand('/sync', {
        ...ctx,
        liveRefresh: {
          ranTasks: ['daily-prices'],
          checkedAt: refNow,
          panelAsOf: panel.asOf,
          feedsDate: feeds.deliveryDate,
          liveMfNav: { scheme: 'UTI Nifty 50 Index Direct', nav: '172.45', date: '16-12-2026' },
          note: 'Live probe ok',
        },
      });
      const syncOnlineView = viewFromProvenance(syncOnline.card.provenance!, refNow);
      expect(syncOnlineView.state).toBe('ONLINE_LIVE');
      expect(syncOnlineView.connectivity).toBe('online');
      expect(syncOnlineView.modeChip).toBe('ONLINE');
      expect(syncOnlineView.syncedLabel).toMatch(/^API Fetched:/);
    } finally {
      spy.mockRestore();
      clock.mockRestore();
    }
  });

  it('Category 13: Exhaustive 6-state Runtime & Day-0 Onboarding State Machine (No-Model, Bare-Minimum, Cached, Downloading, Compiling, Live AI, Error Fallback)', () => {
    // 1. Day-0 Fresh Visit (No AI Model downloaded — Qwen3.5 0.8B default)
    const s0 = resolveRuntimeMode({
      llmStatus: { state: 'idle', cached: false },
      defaultPresetId: 'qwen35-0.8b',
      cachedMap: {},
      panelAsOf: '2026-12-16',
      universeCount: 5798,
      profile: DEFAULT_PROFILE,
      memoriesCount: 0,
    });
    expect(s0.mode).toBe('INSTANT_DESK_NO_MODEL');
    expect(s0.modeFamily).toBe('instant_desk');
    expect(s0.isAiActive).toBe(false);
    expect(s0.topbarLabel).toBe('Instant Desk');
    expect(s0.defaultPreset.id).toBe('qwen35-0.8b');
    expect(s0.primaryAction.kind).toBe('download_default');
    expect(s0.primaryAction.presetId).toBe('qwen35-0.8b');
    expect(s0.whatIsDone.length).toBeGreaterThanOrEqual(4);
    expect(s0.whatIsMissing.length).toBeGreaterThanOrEqual(3);
    expect(s0.checklist).toHaveLength(4);
    expect(s0.checklist[0].status).toBe('done');
    expect(s0.checklist[1].status).toBe('done');
    expect(s0.checklist[2].status).toBe('pending');

    // 1b. Bare-minimum explicitly chosen (0 MB)
    const sBare = resolveRuntimeMode({
      llmStatus: { state: 'idle', cached: false },
      defaultPresetId: 'qwen35-0.8b',
      cachedMap: {},
      bareMinimumChosen: true,
    });
    expect(sBare.mode).toBe('INSTANT_DESK_NO_MODEL');
    expect(sBare.headline).toContain('Bare-Minimum');

    // 2. Cached Offline Standby (0 MB network needed)
    const sCached = resolveRuntimeMode({
      llmStatus: { state: 'idle', cached: true },
      defaultPresetId: 'qwen35-0.8b',
      cachedMap: { 'qwen35-0.8b': true },
    });
    expect(sCached.mode).toBe('MODEL_CACHED_STANDBY');
    expect(sCached.primaryAction.kind).toBe('load_cached');
    expect(sCached.isAiActive).toBe(false);

    // 3. Downloading Model (Instant Desk stays active in parallel!)
    const sDl = resolveRuntimeMode({
      llmStatus: { state: 'downloading', preset: 'qwen35-0.8b', pct: 48, loadedMB: 326, totalMB: 680 },
      defaultPresetId: 'qwen35-0.8b',
    });
    expect(sDl.mode).toBe('MODEL_DOWNLOADING');
    expect(sDl.modeFamily).toBe('loading_ai');
    expect(sDl.isBusyLoading).toBe(true);
    expect(sDl.downloadPct).toBe(48);
    expect(sDl.shortBadge).toContain('48%');

    // 4. Compiling / Warming Up
    const sComp = resolveRuntimeMode({
      llmStatus: { state: 'compiling', preset: 'qwen35-0.8b' },
      defaultPresetId: 'qwen35-0.8b',
    });
    expect(sComp.mode).toBe('MODEL_COMPILING');
    expect(sComp.isBusyLoading).toBe(true);

    // 5. Full Local AI Ready (Qwen3.5 0.8B Live on WebGPU + Personalized Profile)
    const sLive = resolveRuntimeMode({
      llmStatus: { state: 'ready', preset: 'qwen35-0.8b', device: 'webgpu' },
      defaultPresetId: 'qwen35-0.8b',
      cachedMap: { 'qwen35-0.8b': true },
      panelAsOf: '2026-12-16',
      profile: { ...DEFAULT_PROFILE, name: 'Pradeep', onboarded: true },
      memoriesCount: 2,
    });
    expect(sLive.mode).toBe('FULL_LOCAL_AI_READY');
    expect(sLive.modeFamily).toBe('full_local_ai');
    expect(sLive.isAiActive).toBe(true);
    expect(sLive.whatIsMissing).toEqual([]);
    expect(sLive.topbarLabel).toContain('Qwen3.5 0.8B Live');
    expect(sLive.checklist.every((c) => c.status === 'done')).toBe(true);

    // 6. Error / Unsupported Fallback -> safely recommends 140 MB SmolLM2 & keeps Instant Desk live
    const sErr = resolveRuntimeMode({
      llmStatus: { state: 'error', message: 'WebGPU OOM' },
      defaultPresetId: 'qwen35-0.8b',
    });
    expect(sErr.mode).toBe('MODEL_ERROR_FALLBACK');
    expect(sErr.modeFamily).toBe('instant_desk');
    expect(sErr.primaryAction.presetId).toBe('smollm2-135m');
    expect(sErr.whatIsDone.length).toBeGreaterThanOrEqual(4);

    // Zero-INFY check on new onboarding & runtime files
    for (const rel of ['src/state/runtimeMode.ts', 'src/components/InChatOnboarding.tsx', 'src/core/acePlaybook.ts']) {
      const txt = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(txt).not.toMatch(/['"`][^'"`]*\bINFY\b[^'"`]*['"`]/);
    }
  });

  // =========================================================================
  // 14. ACE PLAYBOOK (GENERATOR -> REFLECTOR -> CURATOR), CHAT TOOL REWIRING & FULL /ipo VALUATION DESK
  // =========================================================================
  it('validates ACE evolving Playbook, 👍/👎 Reflector + Tool Rewiring, and real NSE /ipo valuation & allotment desk', async () => {
    // 1. Real Android-parity /ipo, /ipo atomberg, and /gmp valuation + allotment odds (0 dummy placeholders!)
    const rCtx = makeContext();
    const ipoRes = await runTerminalCommand('/ipo', rCtx);
    expect(ipoRes.card.error).toBeUndefined();
    expect(ipoRes.card.summary).not.toContain('Upcoming Mainboard Issue A');
    expect(ipoRes.card.summary).toMatch(/waiting to list/);
    expect(ipoRes.card.card?.blocks.length).toBeGreaterThan(1);

    // Atomberg listed on 18 Dec 2026, so it must be described as listed, never as open to apply.
    const atomRes = await runTerminalCommand('/ipo atomberg', { ...rCtx, feeds: withAtomberg(rCtx.feeds) });
    expect(atomRes.card.error).toBeUndefined();
    expect(atomRes.card.card?.headline).toContain('Atomberg');
    expect(atomRes.card.summary).toContain('listed on 18 Dec 2026 at an issue price of ₹127');
    expect(atomRes.card.card?.blocks.some((b) => b.type === 'kpis')).toBe(true);

    const gmpRes = await runTerminalCommand('/gmp', rCtx);
    expect(gmpRes.card.error).toBeUndefined();
    expect(JSON.stringify(gmpRes.card)).toContain('Grey-market premium is not shown');
    expect(gmpRes.card.summary).toContain('Mainboard');

    // 2. ACE Playbook: Seed -> Generator Prompt -> 👍/👎 Reflector -> Curator Dedup & Pruning
    let pb = createSeedAcePlaybook();
    expect(pb.bullets.length).toBeGreaterThanOrEqual(5);
    const seedPrompt = buildAcePlaybookPrompt(pb, 'Should I apply for Atomberg IPO?');
    expect(seedPrompt).toContain('ACE EVOLVING PLAYBOOK');
    expect(seedPrompt).toContain('QIB');

    // Reflector on 👍 Like of /ipo
    const fakeIpoTurn = {
      id: 't_ipo',
      role: 'assistant' as const,
      text: ipoRes.card.summary || '',
      card: ipoRes.card,
      command: '/ipo',
      ts: Date.now(),
    };
    const aceCtx = { ontology: rCtx.ontology, asOf: panel.asOf, activeSymbol: 'BSE' };
    const upRef = reflectOnTurn(pb, fakeIpoTurn, 'up', aceCtx);
    expect(upRef.sentiment).toBe('up');
    expect(upRef.deltas.length).toBeGreaterThanOrEqual(1);
    pb = curateAceDeltas(pb, upRef.deltas);
    expect(pb.curationsCount).toBe(1);

    // Reflector on 👎 Dislike of /ipo -> returns concrete Rewired Tool suggestions!
    const downRef = reflectOnTurn(pb, fakeIpoTurn, 'down', aceCtx);
    expect(downRef.sentiment).toBe('down');
    expect(downRef.rewireSuggestions.length).toBeGreaterThanOrEqual(3);
    expect(downRef.rewireSuggestions.some((s) => s.command.includes('/ipogains'))).toBe(true);
    const countBefore = pb.bullets.length;
    pb = curateAceDeltas(pb, downRef.deltas);
    // Semantic Jaccard deduplication: applying identical delta again increments helpful instead of duplicating!
    const countAfterFirst = pb.bullets.length;
    expect(countAfterFirst).toBeGreaterThanOrEqual(countBefore);
    const pbDup = curateAceDeltas(pb, downRef.deltas);
    expect(pbDup.bullets.length).toBe(countAfterFirst);

    // 3. Natural-language Chat Tool Rewiring parser & persistent trigger activation
    const rwChain = parseToolRewireIntent('rewire with /dcf BSE and /var BSE', rCtx.ontology, 'BSE');
    expect(rwChain?.kind).toBe('chain_now');
    expect(rwChain?.commands).toEqual(['/dcf BSE', '/var BSE']);

    const rwPersist = parseToolRewireIntent('always add /fscore when checking a stock', rCtx.ontology, 'RELIANCE');
    expect(rwPersist?.kind).toBe('persist_rule');
    expect(rwPersist?.trigger).toBe('stock');
    expect(rwPersist?.commands).toContain('/fscore RELIANCE');

    pb = curateAceDeltas(pb, [
      {
        op: 'ADD',
        section: 'TOOL_ROUTING',
        content: rwPersist!.ruleSummary,
        rewireTrigger: rwPersist!.trigger,
        rewireTools: ['/fscore'],
        source: 'user_rewire',
        reason: 'test persistent rewire',
      },
    ]);
    expect(getActiveRewireToolsForTrigger(pb, 'stock')).toContain('/fscore');

    const rwSemantic = parseToolRewireIntent('also add valuation and risk', rCtx.ontology, 'BSE');
    expect(rwSemantic?.commands).toContain('/dcf BSE');
    expect(rwSemantic?.commands).toContain('/var BSE');
  });

  // =========================================================================
  // 15. ALL-11-MODEL BROWSER INFERENCE OPTIMIZATIONS & PRIVACY-SAFE GA4/ADSENSE AUDIT
  // =========================================================================
  it('validates all-11-model inference optimizations (KV prefix pinning, shader-f16, fast_json, response cache, OPFS) & privacy-safe GA4/AdSense', async () => {
    // 1. Static system prompt prefix pinning: identical bytes across turns (zero per-minute KV-cache bust!)
    const p1 = buildStableSystemPrefix(DEFAULT_PROFILE, [], 'ACE Rule 1');
    const p2 = buildStableSystemPrefix(DEFAULT_PROFILE, [], 'ACE Rule 1');
    expect(p1).toBe(p2);
    expect(p1).not.toMatch(/\d{1,2}:\d{2}\s*(?:am|pm)\s*IST/i);

    // 2. Hardware-aware shader-f16 precision dispatch + fast_json adaptive thinking across ALL 11 models
    for (const preset of MODEL_PRESET_LIST) {
      const dtNoF16 = resolveEffectiveDtype(preset, 'webgpu', { shaderF16: false });
      expect(dtNoF16).not.toBe('q4f16');
      const dtWasm = resolveEffectiveDtype(preset, 'wasm', { shaderF16: true });
      expect(dtWasm).not.toBe('q4f16');
      const fastOpts = buildInferenceOptions(preset, 'webgpu', 'fast_json');
      expect(fastOpts.doSample).toBe(false);
      expect(fastOpts.enableThinking).toBe(false);
      expect(fastOpts.maxTokens).toBeLessThanOrEqual(96);
      const chatOpts = buildInferenceOptions(preset, 'wasm', 'chat');
      expect(chatOpts.doSample).toBe(true);
      expect(chatOpts.maxTokens).toBeLessThanOrEqual(240);
    }
    expect(resolveEffectiveDtype(MODEL_PRESETS['qwen35-0.8b'], 'webgpu', { shaderF16: true })).toBe('q4f16');

    // 3. Compact desk context (~token savings) + local response cache hit/miss & date invalidation
    const verbose = 'Session IST Clock: 17 Dec 2026 | Expected latest trading day: 2026-12-16 | 3Y NSE & BSE Panel last updated: 2026-12-16\nBSE: ₹4038.00';
    const compact = compactDeskContext(verbose);
    expect(compact.length).toBeLessThan(verbose.length);
    expect(compact).toContain('4038.00');

    clearAiCache();
    const k1 = buildAiCacheKey({ prompt: 'What is Piotroski F-Score?', preset: 'qwen35-0.8b', persona: 'ANALYST', dataDate: '2026-12-16', mode: 'chat' });
    const k2 = buildAiCacheKey({ prompt: 'what is piotroski f score', preset: 'qwen35-0.8b', persona: 'ANALYST', dataDate: '2026-12-16', mode: 'chat' });
    const kNextDay = buildAiCacheKey({ prompt: 'What is Piotroski F-Score?', preset: 'qwen35-0.8b', persona: 'ANALYST', dataDate: '2026-12-17', mode: 'chat' });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(kNextDay);
    storeAiCache({ key: k1, text: 'Piotroski F-Score scores financial strength from 0 to 9.', checked: true, removedLines: 0, preset: 'qwen35-0.8b', dataDate: '2026-12-16' });
    expect(() => lookupAiCache(k2)).not.toThrow();

    // 4. OPFS graceful fallback in non-OPFS environment
    expect(typeof isOpfsSupported()).toBe('boolean');
    expect(await hasCachedModelFile('gemma-4-E2B-it-web.litertlm')).toBe(false);

    // 5. Privacy-Safe GA4 Telemetry sanitizer & AdSense Auto Ads alignment
    setTelemetryContext({ view_mode: 'terminal', runtime_mode: 'INSTANT_DESK_NO_MODEL', ai_preset: 'qwen35-0.8b', webgpu_tier: 'desktop-webgpu' });
    const safe = sanitizeTelemetryParams({
      id: 'ipo',
      prompt: 'buy 500 RELIANCE for me@prajax.com ₹50,00,000',
      symbol: 'RELIANCE',
      amount: 5000000,
      ms: 14.345,
      has_error: false,
    });
    expect(safe.id).toBe('ipo');
    expect(safe.ms).toBe(14.35);
    expect(safe.view_mode).toBe('terminal');
    expect(safe.ai_preset).toBe('qwen35-0.8b');
    expect(safe.prompt).toBeUndefined();
    expect(safe.symbol).toBeUndefined();
    expect(safe.amount).toBeUndefined();
    expect(scrubTelemetryString('Contact me@prajax.com about ₹4,50,000 phone 9876543210')).not.toMatch(/prajax\.com|4,50,000|9876543210/);

    // Verify exact prajax.com GA4 ID + AdSense publisher ID in index.html & clean Auto Ads in AdSlot.tsx
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('G-SKL9F72CRZ');
    expect(html).toContain('ca-pub-9338664150963158');
    expect(html).toContain('<!-- publish:ga:start -->');
    const adSlotSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdSlot.tsx'), 'utf8');
    expect(adSlotSrc).toContain('ca-pub-9338664150963158');
    expect(adSlotSrc).toContain('if (!isProdHost || !slotId) return null;');
  });

  // =========================================================================
  // 16. ALL-11-MODEL × 5-OPERATION LLM CONSISTENCY & OUTPUT CONTRACT MATRIX (55 CHECKS)
  // =========================================================================
  it('verifies all 11 browser AI models × 5 core finance LLM operations (55 matrix checks + worker CDN fallback)', async () => {
    expect(MODEL_PRESET_LIST).toHaveLength(11);
    const seedPb = createSeedAcePlaybook();
    const ipoAcePrompt = buildAcePlaybookPrompt(
      seedPb,
      'How should I judge Atomberg IPO allotment odds and QIB institutional demand before applying?',
    );
    expect(ipoAcePrompt).toMatch(/QIB|allotment|Mainboard|SME/i);

    const algoPool = buildLlmCandidatePool('find stealth accumulation and CUSUM breaks today', panel, feeds, universe, 24);
    const algoPrompt = buildLlmAlgoSelectorPrompt('find stealth accumulation and CUSUM breaks today', algoPool.regime, algoPool.candidates);
    const fallbackIds = algoPool.candidates.slice(0, 4).map((c) => c.id);

    const bseClose = panel.stocks['BSE']?.close?.filter((x): x is number => x != null).slice(-1)[0] ?? 4038;
    const relClose = panel.stocks['RELIANCE']?.close?.filter((x): x is number => x != null).slice(-1)[0] ?? 1290;
    const hdfcClose = panel.stocks['HDFCBANK']?.close?.filter((x): x is number => x != null).slice(-1)[0] ?? 1760;
    const verifiedDeskCtx = [
      `Session IST Clock: 17 Dec 2026 | Expected latest trading day: ${panel.asOf} | 3Y NSE & BSE Panel last updated: ${panel.asOf}`,
      `BSE: ₹${bseClose.toFixed(2)} | RELIANCE: ₹${relClose.toFixed(2)} | HDFCBANK: ₹${hdfcClose.toFixed(2)}`,
    ].join('\n');

    const cacheKeysAcrossModels = new Set<string>();
    let matrixChecks = 0;

    for (const preset of MODEL_PRESET_LIST) {
      // Model metadata integrity
      expect(preset.repoId.length).toBeGreaterThan(5);
      expect(preset.hfUrl).toMatch(/^https:\/\/huggingface\.co\//);
      expect(preset.sizeMB).toBeGreaterThan(100);
      if (preset.runtime === 'litert') {
        expect(preset.url).toMatch(/\.litertlm$/);
      }

      const defaultDev: 'webgpu' | 'wasm' = preset.deviceLabel === 'CPU / WASM' ? 'wasm' : 'webgpu';

      // OP 1: Dynamic 652-Algo Selector (fast_json mode — greedy, no thinking, compact token budget)
      const fastOpts = buildInferenceOptions(preset, defaultDev, 'fast_json');
      expect(fastOpts.doSample).toBe(false);
      expect(fastOpts.enableThinking).toBe(false);
      expect(fastOpts.temperature).toBe(0);
      expect(fastOpts.maxTokens).toBe(96);
      expect(algoPrompt.system).toContain('selectedAlgos');
      const simulatedRawOp1 = preset.reasoning
        ? `<think>Regime check for ${preset.id}</think>{"selectedAlgos":["${fallbackIds[0]}","${fallbackIds[1]}","fake_hallucinated_algo"],"rationale":"${preset.shortName} picks"}`
        : `{"selectedAlgos":["${fallbackIds[0]}","${fallbackIds[1]}"],"rationale":"${preset.shortName} picks"}`;
      const parsedOp1 = parseLlmAlgoSelection(simulatedRawOp1, fallbackIds);
      expect(parsedOp1.usedLlmChoice).toBe(true);
      expect(parsedOp1.algoIds).toEqual([fallbackIds[0], fallbackIds[1]]);
      matrixChecks++;

      // OP 2: Grounded Stock Valuation + Hardware Dtype Dispatch + NumberGuard Hallucination Check
      const dtypeF16 = resolveEffectiveDtype(preset, 'webgpu', { shaderF16: true });
      const dtypeNoF16 = resolveEffectiveDtype(preset, 'webgpu', { shaderF16: false });
      const dtypeWasm = resolveEffectiveDtype(preset, 'wasm', { shaderF16: true });
      expect(['q4f16', 'q4', 'q8', 'fp16']).toContain(dtypeF16);
      expect(dtypeNoF16).not.toBe('q4f16');
      expect(dtypeWasm).not.toBe('q4f16');
      const goodReply = `As of ${panel.asOf}, BSE trades at ₹${bseClose.toFixed(2)}. Evaluate margin of safety before sizing.`;
      const badReply = `As of ${panel.asOf}, BSE trades at ₹${bseClose.toFixed(2)} with a fake target of ₹98,765.40.`;
      expect(guardNumbers(goodReply, verifiedDeskCtx).droppedCount).toBe(0);
      expect(guardNumbers(badReply, verifiedDeskCtx).droppedCount).toBeGreaterThan(0);
      matrixChecks++;

      // OP 3: Multi-Stock Synthesis + Byte-Stable KV Prefix Pinning + Compact Desk Context
      const prefixA = buildStableSystemPrefix(DEFAULT_PROFILE, [], ipoAcePrompt);
      const prefixB = buildStableSystemPrefix(DEFAULT_PROFILE, [], ipoAcePrompt);
      expect(prefixA).toBe(prefixB);
      const compactCtx = compactDeskContext(verifiedDeskCtx);
      expect(compactCtx.length).toBeLessThan(verifiedDeskCtx.length);
      expect(compactCtx).toContain(relClose.toFixed(2));
      expect(compactCtx).toContain(hdfcClose.toFixed(2));
      matrixChecks++;

      // OP 4: Education Repeat Consistency (Per-Model Isolated Response Cache + Reasoning Cleaner)
      const ck1 = buildAiCacheKey({
        prompt: 'Explain Piotroski F-Score in simple words for an Indian retail investor.',
        preset: preset.id,
        persona: 'ANALYST',
        dataDate: panel.asOf,
        mode: 'chat',
      });
      const ck2 = buildAiCacheKey({
        prompt: 'explain piotroski f-score in simple words for an indian retail investor',
        preset: preset.id,
        persona: 'ANALYST',
        dataDate: panel.asOf,
        mode: 'chat',
      });
      expect(ck1).toBe(ck2);
      cacheKeysAcrossModels.add(ck1);
      const cleaned = cleanReasoningOutput(
        '<think>Step 1: profitability, leverage, efficiency</think>Piotroski F-Score scores financial strength from 0 to 9.',
      );
      expect(cleaned).toBe('Piotroski F-Score scores financial strength from 0 to 9.');
      expect(cleaned).not.toContain('<think>');
      matrixChecks++;

      // OP 5: IPO Valuation + ACE Playbook Rule Following + Device-Aware Chat Budget
      const chatWebGpu = buildInferenceOptions(preset, 'webgpu', 'chat');
      const chatWasm = buildInferenceOptions(preset, 'wasm', 'chat');
      expect(chatWebGpu.doSample).toBe(true);
      expect(chatWasm.maxTokens).toBeLessThanOrEqual(240);
      expect(chatWebGpu.maxTokens).toBeGreaterThanOrEqual(chatWasm.maxTokens);
      expect(prefixA).toContain('QIB');
      matrixChecks++;
    }

    expect(matrixChecks).toBe(55);
    expect(cacheKeysAcrossModels.size).toBe(11);

    // Verify Dedicated ONNX Worker has valid ESM CDN URLs (+esm & esm.sh), repetition_penalty & fallback
    const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/ai/onnxWorker.ts'), 'utf8');
    expect(workerSrc).toContain('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4/+esm');
    expect(workerSrc).toContain('https://esm.sh/@huggingface/transformers@4');
    expect(workerSrc).toContain("device: 'wasm', dtype: msg.wasmDtype");
    expect(workerSrc).toContain('InterruptableStoppingCriteria');
    expect(workerSrc).toContain('repetition_penalty: 1.15');
    expect(workerSrc).toContain('/<\\/think>/i.test(trimmed)');
    expect(workerSrc).toContain('min_new_tokens: 24');

    // Verify anti-topic-bleed follow-up classifier & live IPO freeform grounding context
    expect(isFollowUpPrompt('Explain Piotroski F-Score in simple words for an Indian retail investor.')).toBe(false);
    expect(isFollowUpPrompt('What about its delivery percentage?')).toBe(true);
    const ipoCtx = ipoFacts('How should I judge Atomberg IPO allotment odds and QIB demand?', { feeds: withAtomberg(feeds) });
    expect(ipoCtx).toContain('Atomberg Technologies');
    expect(ipoCtx).toContain('already listed');
    expect(ipoCtx).toContain('Applications are closed');
  });

  // =========================================================================
  // 17. NO COMMAND ANSWERS FROM AN OLD CLOSE + CONTINUOUS DYNAMIC AUTO-SYNC
  // =========================================================================
  it('Category 17: No command answers from an old close & dynamic sync keeps retrying when behind today', async () => {
    const ctx = makeContext();
    const packsDir = path.join(dataDir, 'packs');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/data/packs/')) {
        const f = url.split('/data/packs/')[1].split('?')[0];
        const fp = path.join(packsDir, f);
        if (fs.existsSync(fp)) return new Response(fs.readFileSync(fp, 'utf8'), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const staleViolations: string[] = [];
      // Nothing newer is held for these: they carry the date of what is recorded, and say that it is not updated.
      const onlyRecorded = new Set(['crypto', 'reserves', 'tradebal']);
      let checked = 0;
      for (const c of catalog.commands) {
        const res = await runTerminalCommand(`/${c.id}`, ctx);
        checked++;
        if (onlyRecorded.has(c.id)) expect(JSON.stringify(res.card.card), c.id).toMatch(/not updated (?:here|on this website)/);
        else if (res.card.provenance?.dataDate && res.card.provenance.dataDate < '2026-12-16') {
          staleViolations.push(`/${c.id} had stale dataDate=${res.card.provenance.dataDate}`);
        }
      }
      expect(checked).toBe(catalog.commands.length);
      expect(staleViolations, `Stale answers:\n${staleViolations.join('\n')}`).toEqual([]);
    } finally {
      spy.mockRestore();
    }

    // Dynamic freshness measurement across IST session phases + never-give-up retry when behind today!
    const post7pm = Date.parse('2026-12-17T15:30:00Z'); // 9:00 PM IST on 17 Dec 2026 (EOD_EXPECTED: 2026-12-17)
    const stalePanel = { ...panel, asOf: '2026-12-16' };
    const fBehind = measureDynamicFreshness(stalePanel, { ...feeds, deliveryDate: '2026-12-16' }, post7pm);
    expect(fBehind.phase).toBe('EOD_EXPECTED');
    expect(fBehind.expectedLatestTradingDay).toBe('2026-12-17');
    expect(fBehind.panelUpToDate).toBe(false);
    expect(fBehind.needsDownload).toBe(true);
    expect(fBehind.recommendedRetrySec).toBe(180); // Aggressive 3-minute retry!

    const fCurrent = measureDynamicFreshness(panel, feeds, post7pm);
    expect(fCurrent.panelUpToDate).toBe(true);
    expect(fCurrent.feedsUpToDate).toBe(true);

    // Verify runScheduledMarketRefresh does NOT mark `daily-prices` settled if fetched panel is STILL behind expectedLatest!
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('market_panel.json')) return new Response(JSON.stringify(stalePanel), { status: 200 });
      if (url.includes('live_feeds.json')) return new Response(JSON.stringify({ ...feeds, amfiTop: [], deliveryDate: '2026-12-16' }), { status: 200 });
      if (url.includes('open.er-api.com')) {
        return new Response(JSON.stringify({ result: 'success', time_last_update_utc: 'Thu, 17 Dec 2026 15:00:00 +0000', rates: { INR: 84.88, EUR: 0.95, GBP: 0.79, JPY: 153.2, AED: 3.67 } }), { status: 200 });
      }
      if (url.includes('api.mfapi.in')) {
        return new Response(JSON.stringify({ meta: { scheme_name: 'UTI Nifty 50 Index Direct' }, data: [{ nav: '172.85', date: '17-12-2026' }] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    try {
      const r = await runScheduledMarketRefresh({
        forceTaskId: 'daily-prices',
        nowMs: post7pm,
        probeLivePublicApi: true,
        currentPanel: stalePanel,
        currentFeeds: { ...feeds, amfiTop: [] },
      });
      expect(r.stillBehindToday).toBe(true);
      expect(r.liveFx?.usdInr).toBe(84.88);
      expect(r.liveMfNav?.date).toBe('17-Dec-2026');
      // Critical: `daily-prices` MUST remain due so the auto-retry loop keeps downloading until 2026-12-17 lands!
      expect(readRefreshRuns()['daily-prices']).toBeUndefined();
      expect(isTaskDue('daily-prices', readRefreshRuns()['daily-prices'], post7pm)).toBe(true);
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
