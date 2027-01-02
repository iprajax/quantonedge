/**
 * ACE — Agentic Context Engineering (Generator -> Reflector -> Curator)
 * Browser-local implementation of the ACE Playbook architecture (Zhang et al., 2025):
 *   1. Structured Evolving Playbook Bullets with section tags, helpful/harmful counters,
 *      and executable Tool-Rewiring rules (prevents brevity bias & context collapse).
 *   2. Generator: ranks & injects relevant bullets into local LLM prompts + applies learned
 *      tool-rewiring rules before routing commands.
 *   3. Reflector: inspects 👍 Like / 👎 Dislike feedback, stale-data misses, and user tool
 *      overrides to produce atomic delta updates + instant Rewired Tool suggestions.
 *   4. Curator: merges delta updates incrementally with Jaccard token deduplication and
 *      controlled pruning — 100% browser-local (zero server uploads).
 */
import type { ChatTurn } from '../types';
import { ALGO_COUNT } from './algoCount';
import { stocksInSentence } from './sentenceStocks';
import type { StockOntology } from './stockOntology';

export type AceSection =
  | 'TOOL_ROUTING'
  | 'STRATEGY_HEURISTIC'
  | 'VALUATION_RULE'
  | 'RISK_GUARD'
  | 'USER_PREFERENCE'
  | 'AVOID_PITFALL';

export interface AceBullet {
  id: string;
  section: AceSection;
  content: string;
  helpful: number;
  harmful: number;
  /** Optional trigger keyword/command prefix (e.g. "stock", "/ta", "ipo") for executable tool rewiring */
  rewireTrigger?: string;
  /** Commands to chain or substitute when trigger matches (e.g. ["/dcf", "/var"]) */
  rewireTools?: string[];
  source: 'seed' | 'reflector' | 'curator' | 'user_feedback' | 'user_rewire';
  createdAt: number;
  updatedAt: number;
}

export interface AceDeltaOp {
  op: 'ADD' | 'INCREMENT_HELPFUL' | 'INCREMENT_HARMFUL' | 'PRUNE';
  bulletId?: string;
  section?: AceSection;
  content?: string;
  rewireTrigger?: string;
  rewireTools?: string[];
  source?: AceBullet['source'];
  reason: string;
}

export interface AceReflectionResult {
  sentiment: 'up' | 'down';
  diagnosis: string;
  deltas: AceDeltaOp[];
  rewireSuggestions: { label: string; command: string; why: string }[];
}

export interface AcePlaybookState {
  version: number;
  bullets: AceBullet[];
  reflectionsCount: number;
  curationsCount: number;
  lastUpdated: number;
}

export interface ParsedToolRewire {
  kind: 'chain_now' | 'persist_rule';
  /** What to run now, each with its stock. Left out: a command that needs a stock when none is known. */
  commands: string[];
  /** Every command named, without arguments. */
  tools: string[];
  /** The commands left out for want of a stock. */
  needStock: string[];
  trigger?: string;
  ruleSummary: string;
}

export const LS_ACE_KEY = 'kp_web_v1_ace_playbook';
const MAX_BULLETS = 60;

export const ACE_SECTION_LABELS: Record<AceSection, string> = {
  TOOL_ROUTING: 'Which tools to use',
  STRATEGY_HEURISTIC: 'Reading price moves',
  VALUATION_RULE: 'Value and IPOs',
  RISK_GUARD: 'Risk and dates',
  USER_PREFERENCE: 'How you like answers',
  AVOID_PITFALL: 'What to avoid',
};

function makeId(prefix = 'ace'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9/]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}

function jaccardSim(a: string, b: string): number {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

const ORIGIN: Record<AceBullet['source'], string> = {
  seed: 'Built in',
  user_rewire: 'Written by you',
  user_feedback: 'From an answer you liked',
  reflector: 'From an answer you disliked',
  curator: 'Learned from you',
};
/** Where a rule came from. Its `helpful` figure starts above zero, so it is a weight and not a number of likes. */
export const ruleOrigin = (b: AceBullet): string => ORIGIN[b.source];

export function createSeedAcePlaybook(): AcePlaybookState {
  const now = Date.now();
  const seeds: AceBullet[] = [
    {
      id: 'ace_seed_val',
      section: 'VALUATION_RULE',
      content: 'When a stock has moved, also show how far it is below its 52-week high and how many of the nine price and risk checks it passes (/fscore).',
      helpful: 3,
      harmful: 0,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ace_seed_ipo',
      section: 'VALUATION_RULE',
      content: 'For Indian IPOs (/ipo), weigh the demand from large institutions (QIB) against that from small investors, the odds of getting a lot, and how the last 180 days of Mainboard and SME listings have done (/ipogains).',
      helpful: 3,
      harmful: 0,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ace_seed_recency',
      section: 'RISK_GUARD',
      content: 'Say the date of the close with every ₹ figure, and never show an older figure as the latest one.',
      helpful: 4,
      harmful: 0,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ace_seed_anom',
      section: 'STRATEGY_HEURISTIC',
      content: 'Look at whether the pace of a stock has changed and how much of its volume was delivered, not at an average crossover alone.',
      helpful: 3,
      harmful: 0,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ace_seed_visual',
      section: 'AVOID_PITFALL',
      content: 'Avoid long blocks of text when a chart or a short table answers the question faster.',
      helpful: 2,
      harmful: 0,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    },
  ];
  return {
    version: 1,
    bullets: seeds,
    reflectionsCount: 0,
    curationsCount: 0,
    lastUpdated: now,
  };
}

export function loadAcePlaybook(): AcePlaybookState {
  try {
    const raw = localStorage.getItem(LS_ACE_KEY);
    if (!raw) return createSeedAcePlaybook();
    const parsed = JSON.parse(raw) as Partial<AcePlaybookState>;
    if (!Array.isArray(parsed.bullets) || parsed.bullets.length === 0) {
      return createSeedAcePlaybook();
    }
    // A built-in rule follows the website's own wording and keeps the votes; one that was removed stays removed.
    const builtIn = new Map(createSeedAcePlaybook().bullets.map((b) => [b.id, b]));
    return {
      version: parsed.version || 1,
      bullets: parsed.bullets.map((b) => {
        const seed = b.source === 'seed' && builtIn.get(b.id);
        return seed ? { ...b, section: seed.section, content: seed.content } : b;
      }),
      reflectionsCount: parsed.reflectionsCount || 0,
      curationsCount: parsed.curationsCount || 0,
      lastUpdated: parsed.lastUpdated || Date.now(),
    };
  } catch {
    return createSeedAcePlaybook();
  }
}

export function saveAcePlaybook(state: AcePlaybookState): void {
  try {
    localStorage.setItem(LS_ACE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

/**
 * ACE CURATOR: Incrementally merges delta operations into the evolving Playbook
 * with semantic deduplication (never rewrites/collapses the whole context!).
 */
export function curateAceDeltas(state: AcePlaybookState, deltas: AceDeltaOp[]): AcePlaybookState {
  const now = Date.now();
  let bullets = state.bullets.map((b) => ({ ...b }));

  for (const d of deltas) {
    if (d.op === 'INCREMENT_HELPFUL' && d.bulletId) {
      const hit = bullets.find((b) => b.id === d.bulletId);
      if (hit) {
        hit.helpful += 1;
        hit.updatedAt = now;
      }
    } else if (d.op === 'INCREMENT_HARMFUL' && d.bulletId) {
      const hit = bullets.find((b) => b.id === d.bulletId);
      if (hit) {
        hit.harmful += 1;
        hit.updatedAt = now;
      }
    } else if (d.op === 'PRUNE' && d.bulletId) {
      bullets = bullets.filter((b) => b.id !== d.bulletId);
    } else if (d.op === 'ADD' && d.content && d.section) {
      const cleanContent = d.content.trim();
      if (!cleanContent) continue;
      // Semantic deduplication across same section
      const existing = bullets.find(
        (b) =>
          b.section === d.section &&
          // Rules that offer commands read alike ("Offer /var after …"), so only the same commands make them the same rule.
          (d.rewireTools?.length
            ? b.rewireTrigger === d.rewireTrigger && JSON.stringify(b.rewireTools) === JSON.stringify(d.rewireTools)
            : !b.rewireTools?.length && jaccardSim(b.content, cleanContent) >= 0.62),
      );
      if (existing) {
        existing.helpful += 1;
        existing.updatedAt = now;
      } else {
        bullets.unshift({
          id: makeId('ace'),
          section: d.section,
          content: cleanContent,
          helpful: d.source === 'user_rewire' ? 2 : 1,
          harmful: 0,
          rewireTrigger: d.rewireTrigger,
          rewireTools: d.rewireTools,
          source: d.source || 'curator',
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }

  // Soft-prune consistently harmful bullets (harmful >= 3 and helpful === 0) & respect MAX_BULLETS cap
  bullets = bullets.filter((b) => !(b.harmful >= 3 && b.helpful === 0 && b.source !== 'seed'));
  if (bullets.length > MAX_BULLETS) {
    bullets.sort((a, b) => b.helpful - b.harmful * 2 - (a.helpful - a.harmful * 2) || b.updatedAt - a.updatedAt);
    bullets = bullets.slice(0, MAX_BULLETS);
  }

  return {
    ...state,
    bullets,
    curationsCount: state.curationsCount + (deltas.length > 0 ? 1 : 0),
    lastUpdated: now,
  };
}

/**
 * ACE GENERATOR CONTEXT: Ranks top Playbook bullets for the current user query
 * and formats a compact, structured context block for the local LLM prompt.
 */
export function selectAceBulletsForQuery(state: AcePlaybookState, query: string, limit = 6): AceBullet[] {
  const qToks = tokenize(query);
  return [...state.bullets]
    .map((b) => {
      const bToks = tokenize(`${b.content} ${b.rewireTrigger || ''} ${(b.rewireTools || []).join(' ')}`);
      let overlap = 0;
      for (const t of qToks) if (bToks.has(t)) overlap++;
      const net = b.helpful - b.harmful * 1.8;
      const rewireBonus = b.rewireTools?.length ? 2.5 : 0;
      return { b, score: overlap * 4 + net * 0.7 + rewireBonus };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.b);
}

export function buildAcePlaybookPrompt(state: AcePlaybookState, query: string): string {
  const top = selectAceBulletsForQuery(state, query, 6);
  if (!top.length) return '';
  const lines = top.map(
    (b) => `[${b.section} · +${b.helpful}/-${b.harmful}] ${b.content}`,
  );
  return `ACE EVOLVING PLAYBOOK (Learned Context Rules — Follow Strictly):\n${lines.join('\n')}`;
}

/**
 * ACE REFLECTOR: Runs on 👍 Like or 👎 Dislike of any chat turn.
 * Diagnoses what succeeded or missed, emits incremental Curator deltas, and
 * generates concrete Rewired Tool alternatives on 👎 Dislike!
 */
export function reflectOnTurn(
  state: AcePlaybookState,
  turn: ChatTurn,
  sentiment: 'up' | 'down',
  ctx: { ontology: StockOntology; asOf: string; activeSymbol?: string | null },
): AceReflectionResult {
  const cmd = (turn.command || turn.card?.provenance?.command || '').trim();
  const cmdId = cmd.startsWith('/') ? cmd.slice(1).split(/\s+/)[0].toLowerCase() : '';
  // The stock the answer was about. A command run for the whole market has none, whatever was talked about before it.
  const sym = turn.card?.symbols?.[0] || stocksInSentence(cmd.replace(/^\/\S+/, ''), ctx.ontology).stocks[0]?.sym || (cmd ? '' : ctx.activeSymbol || '');
  const isArchived = Boolean(turn.provenance && /archived/i.test(`${turn.provenance.originLabel} ${turn.provenance.pulledFrom}`));
  const isProseOnly = !turn.card?.card?.blocks?.length;

  // Find already-related bullets to credit or penalize
  const related = selectAceBulletsForQuery(state, `${cmd} ${turn.text.slice(0, 120)}`, 2);
  const deltas: AceDeltaOp[] = [];

  if (sentiment === 'up') {
    for (const b of related.slice(0, 1)) {
      deltas.push({ op: 'INCREMENT_HELPFUL', bulletId: b.id, reason: 'User liked turn using this heuristic' });
    }
    const content = cmd
      ? `You liked the answer of /${cmdId}: use it again for similar questions.`
      : 'You liked a short written answer with exact ₹ figures and their dates.';
    deltas.push({
      op: 'ADD',
      section: cmd ? 'TOOL_ROUTING' : 'USER_PREFERENCE',
      content,
      rewireTrigger: cmdId || undefined,
      rewireTools: cmd ? [cmd.split(/\s+/)[0]] : undefined,
      source: 'user_feedback',
      reason: 'Captured positive signal from 👍 Like',
    });

    return {
      sentiment: 'up',
      diagnosis: cmd
        ? `Saved: /${cmdId} will be used more for questions like this.`
        : 'Saved: more answers will be written like this one.',
      deltas,
      rewireSuggestions: [],
    };
  }

  // 👎 Dislike: diagnose root gap & offer instant Rewired Tools!
  for (const b of related.slice(0, 1)) {
    deltas.push({ op: 'INCREMENT_HARMFUL', bulletId: b.id, reason: 'User disliked turn' });
  }

  let diagnosis = 'Saved as an answer that was not complete.';
  const rewireSuggestions: { label: string; command: string; why: string }[] = [];
  const wholeMarket = [
    { label: '↻ Market pulse', command: '/pulse', why: `Breadth and sector map for ${ctx.asOf}` },
    { label: '↻ Sectors', command: '/sectorboard', why: 'Every sector index over several periods' },
    { label: '↻ Anomaly scan', command: '/anomalies', why: 'Unusual moves across the leading stocks' },
  ];

  if (isArchived) {
    diagnosis = `This answer used older data (${turn.provenance?.dataDate}). These use the data of ${ctx.asOf}.`;
    deltas.push({
      op: 'ADD',
      section: 'AVOID_PITFALL',
      content: `When ${cmdId ? `/${cmdId}` : 'an answer'} uses older data, also offer what uses the latest NSE data (/anomalies, /pulse, /sync).`,
      source: 'reflector',
      reason: 'Disliked stale archive snapshot',
    });
    rewireSuggestions.push(
      { label: '↻ Refresh the data', command: '/sync', why: 'Check for newer prices' },
      { label: '↻ Anomaly scan', command: '/anomalies', why: `Worked out from the ${ctx.asOf} NSE data` },
      { label: '↻ Market pulse', command: '/pulse', why: `Breadth and sector map for ${ctx.asOf}` },
    );
  } else if (isProseOnly) {
    diagnosis = 'This answer was text only. These show a chart or a table.';
    deltas.push({
      op: 'ADD',
      section: 'AVOID_PITFALL',
      content: 'Answer questions about money with a chart or a table as well as text (/ta, /anomalies, /ipo).',
      source: 'reflector',
      reason: 'Disliked prose-only output',
    });
    rewireSuggestions.push(
      ...(sym
        ? [
            { label: `↻ Chart · ${sym}`, command: `/ta ${sym}`, why: 'Price chart with its averages' },
            { label: `↻ Value · ${sym}`, command: `/dcf ${sym}`, why: 'The growth its price already assumes' },
            { label: `↻ ${ALGO_COUNT} detectors · ${sym}`, command: `/anomalies ${sym}`, why: 'Every anomaly detector on this stock' },
          ]
        : wholeMarket),
    );
  } else if (cmdId === 'ipo' || cmdId === 'gmp') {
    diagnosis = 'Saved: after an IPO, its demand by investor group and how recent listings have done come next.';
    deltas.push({
      op: 'ADD',
      section: 'VALUATION_RULE',
      content: 'After /ipo, show the demand by investor group (/ipodemand) and how recent listings have done (/ipogains).',
      rewireTrigger: 'ipo',
      rewireTools: ['/ipo', '/ipogains'],
      source: 'reflector',
      reason: 'Follow an IPO from demand to how listings did',
    });
    rewireSuggestions.push(
      { label: '↻ IPO demand', command: '/ipodemand', why: 'Large institutions against small investors' },
      { label: '↻ Recent listings', command: '/ipogains', why: 'Every listing of the last 180 days against issue price' },
      { label: '↻ SME IPOs', command: '/smeipo', why: 'SME listings separately from Mainboard' },
    );
  } else {
    diagnosis = `Saved: ${cmd || 'this answer'} was not what you wanted. These look at it from another side.`;
    deltas.push({
      op: 'ADD',
      section: 'TOOL_ROUTING',
      content: `After ${cmdId ? `/${cmdId}` : 'an answer'}, offer ${(cmdId === 'dcf' ? ['/fscore', '/var'] : ['/dcf', '/anomalies']).join(' and ')}.`,
      rewireTrigger: cmdId || undefined,
      rewireTools: cmdId === 'dcf' ? ['/fscore', '/var'] : ['/dcf', '/anomalies'],
      source: 'reflector',
      reason: 'Expand tool routing after dislike',
    });
    rewireSuggestions.push(
      ...(sym
        ? [
            { label: `↻ Value · ${sym}`, command: `/dcf ${sym}`, why: 'The growth its price already assumes' },
            { label: `↻ ${ALGO_COUNT} detectors · ${sym}`, command: `/anomalies ${sym}`, why: `Run all ${ALGO_COUNT} anomaly detectors` },
            { label: `↻ Worst days · ${sym}`, command: `/var ${sym}`, why: 'How much it lost on its worst days' },
          ]
        : wholeMarket),
    );
  }

  return {
    sentiment: 'down',
    diagnosis,
    deltas,
    rewireSuggestions: rewireSuggestions.filter((x) => x.command.split(' ')[0] !== `/${cmdId}`),
  };
}

/** The commands that are about one stock. */
export const STOCK_TOOLS = new Set([
  'ta', 'chart', 'quote', 'rsi', 'macd', 'pivots', 'mtf', 'dcf', 'fscore', 'var', 'fib', 'drawdown', 'delivery', 'anomalies', 'why', 'news', 'returns', 'peers', 'optionchain', 'pcr',
  'deals', 'events', 'results', 'shareholding', 'insider', 'wk52',
]);
/** Words that follow a command in a sentence without being its argument. */
const NOT_AN_ARGUMENT = /^(?:and|with|then|or|on|for|when|whenever|if|before|after|to|too|also|while|plus|please|now|again|it|this|that|as|in|by|at|next|first|instead|together)$/i;

/** The sentence of a rule that offers commands after an answer about a stock, an IPO or a sector. */
export const offerAfter = (tools: string[], trigger: string): string => `Offer ${tools.join(' and ')} after an answer about ${trigger === 'ipo' ? 'an IPO' : `a ${trigger}`}.`;

/** What was typed for a command that needs no stock: "5000 12% 15y" in "/sip 5000 12% 15y and /pulse". */
function argumentIn(span: string): string {
  const words: string[] = [];
  for (const w of span.trim().split(/\s+/)) {
    if (!w || (NOT_AN_ARGUMENT.test(w) && w !== 'IT')) break;
    words.push(w.replace(/[,;.!?]+$/, ''));
    if (/[,;.!?]$/.test(w)) break;
  }
  return words.join(' ');
}

/**
 * Reads instructions that name tools, and gives each tool its stock:
 *   - "rewire with /dcf BSE and /var BSE"
 *   - "chain /ipo with /anomalies"
 *   - "also run /fscore and /delivery for sbi"
 *   - "always add /dcf when I check a stock"
 */
export function parseToolRewireIntent(text: string, ontology: StockOntology, activeSymbol?: string): ParsedToolRewire | null {
  const t = text.trim();
  if (!t || t.startsWith('/')) return null;
  if (!/\b(?:rewire|chain|combine|pipe|swap|switch\s+to|also\s+(?:run|add|check)|always\s+(?:run|add|check|include|use))\b/i.test(t)) return null;

  const typed = Array.from(t.matchAll(/(?:^|\s)\/([a-z][a-z0-9]*)\b/gi), (m) => ({ id: m[1].toLowerCase(), end: m.index + m[0].length, from: m.index })).slice(0, 4);
  const spans = typed.map((c, i) => t.slice(c.end, typed[i + 1]?.from ?? t.length));
  const own = spans.map((span) => stocksInSentence(span, ontology).stocks[0]?.sym);
  const named = stocksInSentence(typed.length ? t.slice(0, typed[0].from) : t, ontology).stocks[0]?.sym;
  // "/fscore and /var for sbi" means both for SBI; "/dcf hdfcbank and /var" both for HDFC Bank.
  const stockFor = (i: number) => own.slice(i).find(Boolean) || own.slice(0, i).reverse().find(Boolean) || named || activeSymbol || '';

  const tools: string[] = [];
  const commands: string[] = [];
  const needStock: string[] = [];
  const add = (id: string, sym: string, arg = '') => {
    tools.push(`/${id}`);
    if (!STOCK_TOOLS.has(id)) commands.push(arg ? `/${id} ${arg}` : `/${id}`);
    else if (sym) commands.push(`/${id} ${sym}`);
    else if (id === 'anomalies' || id === 'news' || id === 'deals') commands.push(`/${id}`);
    else needStock.push(`/${id}`);
  };
  typed.forEach((c, i) => add(c.id, stockFor(i), argumentIn(spans[i])));

  if (/\balways\s+(?:run|add|check|include|use)\b/i.test(t)) {
    if (!typed.length) {
      const id = /\b(?:dcf|valuation)\b/i.test(t) ? 'dcf' : /\b(?:var|risk)\b/i.test(t) ? 'var' : /\bdelivery\b/i.test(t) ? 'delivery' : /\banomal/i.test(t) ? 'anomalies' : /\bipo\b/i.test(t) ? 'ipo' : '';
      if (!id) return null;
      add(id, stockFor(0));
    }
    const trigger = /\bipo\b/i.test(t) ? 'ipo' : /\bsector\b/i.test(t) ? 'sector' : 'stock';
    return { kind: 'persist_rule', commands, tools, needStock, trigger, ruleSummary: offerAfter(tools, trigger) };
  }

  // Tools meant but not typed as commands ("also add valuation and risk").
  if (!typed.length) {
    const meant: [RegExp, string][] = [
      [/\b(?:dcf|valuation|intrinsic)\b/i, 'dcf'],
      [/\b(?:f-?score|(?:price|quality|nine)\s+checks?)\b/i, 'fscore'],
      [/\b(?:var|(?:tail\s*)?risk|downside)\b/i, 'var'],
      [/\b(?:anomal\w*|algo)\b/i, 'anomalies'],
      [/\bdelivery\b/i, 'delivery'],
      [/\b(?:ipo|gmp)\b/i, 'ipo'],
      [/\b(?:partoi|fii|dii)\b/i, 'partoi'],
    ];
    for (const [re, id] of meant) if (re.test(t) && tools.length < 4) add(id, stockFor(0));
    if (!tools.length) return null;
  }
  return { kind: 'chain_now', commands, tools, needStock, ruleSummary: offerAfter(tools, 'stock') };
}

/** Looks up any user-persisted ACE TOOL_ROUTING bullets that want to append extra tool(s) to a query. */
export function getActiveRewireToolsForTrigger(state: AcePlaybookState, trigger: string): string[] {
  const out: string[] = [];
  for (const b of state.bullets) {
    if (b.section === 'TOOL_ROUTING' && b.rewireTrigger === trigger && b.rewireTools?.length && b.helpful >= b.harmful) {
      for (const cmd of b.rewireTools) {
        if (!out.includes(cmd)) out.push(cmd);
      }
    }
  }
  return out.slice(0, 2);
}
