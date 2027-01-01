import type { CardPayload, OntologySeed } from '../types';
import type { StockOntology } from '../core/stockOntology';
import { stocksIn } from '../core/stockLookup';

export interface PlanStep {
  title: string;
  command: string;
  optional?: boolean;
}

export interface Plan {
  goal: string;
  steps: PlanStep[];
  caution?: string;
}

export interface PlanDone {
  step: PlanStep;
  command: string;
  summary?: string;
  error?: string;
  card?: CardPayload;
}

const NO_CALLS = "Educational desk analysis — not a buy or sell recommendation.";

const DAY_RE = /^(?:please |can you )?(?:what should i (?:do|look at|focus on)(?: today| now)?|plan my (?:day|week)|give me (?:a |my )?(?:daily |morning )?(?:plan|brief|briefing)|daily plan)\s*[?.!]*$/i;
const MARKET_RE = /(?:why (?:is|did|has) the (?:market|nifty|sensex) (?:fall|fell|drop|down|rise|rose|up|move|moving)|what(?:'s| is) happening (?:in|with) the (?:market|nifty|sensex|nse)|market (?:update|today|pulse)|morning (?:desk )?(?:note|brief))/i;
const COMPARE_RE = /^(?:(?:please\s+|can you\s+)?(?:compare|contrast|which is better(?: between)?|difference between|head[- ]to[- ]head)\s+)?@?([A-Za-z][A-Za-z0-9&-]{1,18}(?:\s+[A-Za-z0-9&-]+)?)\s+(?:vs\.?|versus|and|or)\s+@?([A-Za-z][A-Za-z0-9&-]{1,18}(?:\s+[A-Za-z0-9&-]+)?)(?:\s+(?:stock|stocks|shares?|briefly|in detail|for\b.*|over\b.*|valuation\b.*|long[- ]?term\b.*|short[- ]?term\b.*|investment\b.*|but\b.*|if\b.*))?\s*[?.!]*$/i;
const TEARSHEET_RE = /^(?:DES|tearsheet|tear[- ]sheet|desk note(?: on| for)?|full (?:analysis|report|research)(?: on| of| for)?|deep dive(?: into| on)?|analy[sz]e|tell me about)\s+@?([A-Za-z][A-Za-z0-9&-]{1,22}(?:\s+[A-Za-z0-9&-]+){0,2})(?:\s+(?:if\b.*|but\b.*|for\b.*))?\s*[?.!]*$/i;
const TECH_RE = /^(?:technical (?:setup|desk|check|analysis)|technicals|chart setup)(?: (?:on|for|of))?\s+@?([A-Za-z][A-Za-z0-9&-]+)\s*[?.!]*$/i;
const DERIV_RE = /^(?:derivatives (?:check|setup|desk)|f&o (?:setup|check|desk)|options (?:setup|desk|check))(?:\s+(?:on|for|of))?(?:\s+@?([A-Za-z0-9&-]+))?\s*[?.!]*$/i;
export const ANOMALY_INTENT_RE =
  /\b(?:anomal(?:y|ies)|algo(?:s|rithms?)?|cusum|changepoints?|structural\s+breaks?|hurst|entropy|amihud|illiquidity|stealth\s+(?:accum\w*|absorp\w*|buying)|regime\s+(?:shift|flip|break)|z-?scores?|mad\s+outlier|tukey\s+iqr|capm\s+residual|idiosyncratic|ornstein|half-?life|stat[- ]?arb|time[- ]?series\s+(?:pattern|anomal|detect)|variance\s+ratio|vol(?:atility)?\s+squeeze|tail\s+shock|var\s+breach|unusual\s+(?:volume|delivery|activity|moves?))\b/i;

export function isAnomalyIntentQuery(text: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith('/')) return false;
  return ANOMALY_INTENT_RE.test(t);
}

export function planQuery(text: string, ontology: StockOntology): Plan | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.startsWith('/') || t.split(' ').length > 18) return null;

  if (DAY_RE.test(t)) {
    return {
      goal: 'Your Morning Market Desk Plan',
      steps: [
        { title: 'Take the market pulse & mood', command: '/pulse' },
        { title: 'Institutional FII / DII / Pro F&O OI', command: '/partoi' },
        { title: 'Live market anomaly & deals tape', command: '/tape' },
        { title: 'Today’s Minervini Stage-2 leaders', command: '/minervini', optional: true },
      ],
    };
  }

  if (MARKET_RE.test(t)) {
    return {
      goal: "What's Moving the Indian Market",
      steps: [
        { title: 'Market pulse, mood & breadth', command: '/pulse' },
        { title: 'All NSE sectors ranked', command: '/sectorboard' },
        { title: 'FII / DII / Pro F&O positioning', command: '/partoi' },
        { title: 'Top Indian market headlines', command: '/news' },
      ],
    };
  }

  const cm = COMPARE_RE.exec(t);
  if (cm) {
    const a = ontology.resolve(cm[1].trim());
    const b = ontology.resolve(cm[2].trim());
    const sa = a?.symbol || cm[1].trim().toUpperCase().split(' ')[0];
    const sb = b?.symbol || cm[2].trim().toUpperCase().split(' ')[0];
    if (sa && sb && sa !== sb && (a?.type === 'STOCK' || b?.type === 'STOCK' || /^[A-Z&-]{2,12}$/.test(sa))) {
      const longTerm = /long|investor|5y|valuation/i.test(t);
      return {
        goal: `Head-to-Head Decision: ${a?.shortName || sa} (${sa}) vs ${b?.shortName || sb} (${sb})`,
        steps: [
          { title: 'Head-to-head dual radar, 3Y–5Y CAGR, risk & delivery', command: `/deepcompare ${sa} ${sb}` },
          { title: 'Statistical pairs ratio & Z-score spread', command: `/pairs ${sa} ${sb}`, optional: true },
          { title: `Quality 9-point F-Score · ${sa}`, command: `/fscore ${sa}`, optional: true },
          { title: `Latest market news · ${sa}`, command: `/news ${sa}`, optional: true },
        ],
        caution: longTerm ? NO_CALLS : undefined,
      };
    }
  }

  const dm = DERIV_RE.exec(t);
  if (dm) {
    const sym = (dm[1] || 'NIFTY').toUpperCase();
    return {
      goal: `Derivatives Desk · ${sym}`,
      steps: [
        { title: 'Option chain Call vs Put OI walls', command: `/optionchain ${sym}` },
        { title: 'Put-Call Ratio & Max Pain', command: `/pcr ${sym}` },
        { title: 'Participant FII/DII/Pro OI bias', command: '/partoi' },
        { title: 'NSE F&O Ban list (95% MWPL)', command: '/foban', optional: true },
      ],
    };
  }

  const tm = TECH_RE.exec(t);
  if (tm) {
    const e = ontology.resolve(tm[1]);
    const sym = e?.symbol || tm[1].toUpperCase();
    return {
      goal: `Technical Desk · ${sym}`,
      steps: [
        { title: 'Moving averages & Bollinger overlay', command: `/ta ${sym}` },
        { title: 'Multi-timeframe trend alignment', command: `/mtf ${sym}` },
        { title: '52-week Fibonacci & pivot zones', command: `/fib ${sym}` },
        { title: 'Historical VaR tail-risk histogram', command: `/var ${sym}`, optional: true },
      ],
    };
  }

  const ts = TEARSHEET_RE.exec(t);
  if (ts) {
    const raw = ts[1].trim();
    const ent: OntologySeed | undefined = ontology.resolve(raw);
    if (ent?.type === 'INDEX') {
      return {
        goal: `Index Desk · ${ent.name}`,
        steps: [
          { title: 'Market pulse & mood', command: '/pulse' },
          { title: 'All NSE sectors ranked', command: '/sectorboard' },
          { title: 'FII / DII / Pro F&O OI', command: '/partoi' },
        ],
      };
    }
    if (ent?.type === 'SECTOR') {
      return {
        goal: `Sector Desk · ${ent.name}`,
        steps: [
          { title: `${ent.name} sector overview`, command: `/sector ${ent.name}` },
          { title: 'Sector rotation RRG quadrant', command: '/niftyrot' },
          { title: `Latest ${ent.name} headlines`, command: `/news ${ent.name}`, optional: true },
        ],
      };
    }
    if (ent?.type === 'STOCK' && ent.symbol) {
      const sym = ent.symbol;
      return {
        goal: `Desk Tear-Sheet · ${ent.shortName} (${sym})`,
        steps: [
          { title: 'Live price, trend & technical setup', command: `/ta ${sym}` },
          { title: '9-point Quality F-Score scorecard', command: `/fscore ${sym}` },
          { title: '2-Stage DCF Valuation Football Field', command: `/dcf ${sym}`, optional: true },
          { title: 'Latest news & exchange filings', command: `/news ${sym}`, optional: true },
        ],
        caution: NO_CALLS,
      };
    }
  }

  // Natural conditional & domain workflows (What-If, Option Chain, FII/DII OI, BSE Filings, Bulk Deals, FIRE, Screeners)
  if (/\b(?:option chain|pcr|max pain)\b/i.test(t)) {
    const sym = /\bbank\s*nifty\b/i.test(t) ? 'BANKNIFTY' : 'NIFTY';
    return {
      goal: `Derivatives & Option Chain · ${sym}`,
      steps: [
        { title: 'Option chain Call vs Put OI walls', command: `/optionchain ${sym}` },
        { title: 'Put-Call Ratio & Max Pain', command: `/pcr ${sym}` },
        { title: 'FII / DII / Pro F&O positioning', command: '/partoi' },
      ],
    };
  }

  if (/\b(?:fii|dii).*(?:oi|participant|derivatives|positioning)\b|\bparticipant oi\b/i.test(t)) {
    return {
      goal: 'FII / DII / Pro Derivatives Positioning',
      steps: [
        { title: 'Participant F&O net OI', command: '/partoi' },
        { title: 'Market pulse & mood', command: '/pulse' },
        { title: 'Live institutional flow tape', command: '/tape' },
      ],
    };
  }

  if (/\b(?:bse.*filings?|corporate filings?|board meetings?|bulk.*deals?|block.*deals?)\b/i.test(t)) {
    return {
      goal: 'NSE & BSE Filings & Institutional Deals Wire',
      steps: [
        { title: 'Latest BSE corporate filings & notices', command: '/bse' },
        { title: 'NSE & BSE bulk and block deals tape', command: '/tape deals' },
        { title: 'High-delivery accumulation leaders', command: '/delivleaders', optional: true },
      ],
    };
  }

  if (/\bwhat\s+if\b/i.test(t)) {
    const ents = ontology.findInText(t).map((m) => m.entity).filter((e) => e.type === 'STOCK' && e.symbol);
    const sym = ents[0]?.symbol || (/\bBSE\b/.test(t) ? 'BSE' : 'RELIANCE');
    const pctM = /([+-]?\d+)\s*%/.exec(t);
    const movePct = /\bdoubles?\b/i.test(t) ? 100 : /\bhalves?\b/i.test(t) ? -50 : pctM ? Number(pctM[1]) : 25;
    return {
      goal: `What-If Scenario · ${sym} (${movePct >= 0 ? '+' : ''}${movePct}%)`,
      steps: [
        { title: `Projected move curve (${movePct >= 0 ? '+' : ''}${movePct}%)`, command: `/move ${movePct} ${sym}` },
        { title: `Current technical trend · ${sym}`, command: `/ta ${sym}` },
        { title: `Historical VaR tail-risk · ${sym}`, command: `/var ${sym}`, optional: true },
      ],
      caution: NO_CALLS,
    };
  }

  if (isAnomalyIntentQuery(t)) {
    const ents = ontology.findInText(t).map((m) => m.entity).filter((e) => e.type === 'STOCK' && e.symbol);
    let targetEnt = ents[0];
    if (!targetEnt) {
      const prepM = /\b(?:on|for|of|in)\s+@?([A-Za-z0-9&-]{2,20}(?:\s+[A-Za-z0-9&-]+){0,3})/i.exec(t);
      if (prepM) {
        const first = prepM[1].split(/\s/)[0].toUpperCase();
        if (!['NSE', 'TODAY', 'MARKET', 'STOCKS', 'INDIA', 'NIFTY', 'SENSEX'].includes(first)) {
          const r = ontology.resolveExact(stocksIn(prepM[1], { ontology }).symbols[0]);
          if (r?.type === 'STOCK' && r.symbol) targetEnt = r;
        }
      }
    }
    const targetSym = targetEnt?.symbol;
    if (targetSym && /\b(?:on|for|of|in|check|profile|scan)\b/i.test(t)) {
      return {
        goal: `652-Algo Anomaly Diagnostic · ${targetEnt.shortName} (${targetSym})`,
        steps: [
          { title: `Run all 652 time-series & valuation algos on ${targetSym}`, command: `/anomalies ${targetSym}` },
          { title: `Technical trend & Bollinger bands · ${targetSym}`, command: `/ta ${targetSym}` },
          { title: `Historical VaR tail-risk · ${targetSym}`, command: `/var ${targetSym}`, optional: true },
        ],
      };
    }
    return {
      goal: `652-Algo Live Anomaly Scan · ${t}`,
      steps: [
        { title: 'Run regime & query-matched non-static anomaly detectors', command: `/anomalies ${t}` },
        { title: 'Today’s NSE & BSE market pulse & breadth', command: '/pulse', optional: true },
      ],
    };
  }

  if (/\b(?:minervini|breakout stocks?|safe.*low\s*vol|low\s*volatility\s*stocks?)\b/i.test(t)) {
    const isLowVol = /\bsafe|low\s*vol|choppy\b/i.test(t);
    return {
      goal: isLowVol ? 'Defensive Low-Volatility NSE & BSE Screen' : 'Minervini Stage-2 Breakout Screen',
      steps: [
        { title: isLowVol ? 'Low-volatility defensive playbook' : 'Minervini Stage-2 trend leaders', command: isLowVol ? '/learn lowvol' : '/minervini' },
        { title: 'Top 1Y Sharpe compounders', command: '/sharpe1y' },
        { title: 'NSE & BSE market breadth & mood', command: '/pulse', optional: true },
      ],
    };
  }

  if (/\bplan\s+fire\b|\bfire\s+for\b/i.test(t)) {
    const lakhM = /(\d+(?:\.\d+)?)\s*(?:lakh|lac|l)\b/i.exec(t);
    const exp = lakhM ? Math.round(Number(lakhM[1]) * 100_000) : 100_000;
    return {
      goal: `India FIRE & Corpus Decision Plan (₹${(exp / 100_000).toFixed(1)}L/mo)`,
      steps: [
        { title: 'FIRE corpus & withdrawal math', command: `/fire ${exp}` },
        { title: 'Monte Carlo wealth fan', command: '/montecarlo' },
        { title: 'Post-tax cash parking check', command: '/cashpark 1000000', optional: true },
      ],
    };
  }

  return null;
}

function firstSentence(s: string): string {
  const clean = s
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('---'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const idx = clean.search(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  const sent = idx > 0 ? clean.slice(0, idx) : clean;
  return sent.length > 180 ? sent.slice(0, 177).replace(/\s\S*$/, '') + '…' : sent;
}

function clipWords(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  const base = sp >= Math.floor(max * 0.55) ? cut.slice(0, sp) : cut;
  return base.replace(/[\s·,:;(\/-]+$/, '') + '…';
}

/**
 * 1:1 port of Android's Planner.wrapUpCard: closes EVERY multi-step plan with a sleek
 * visual Executive Decision Card (Verdict Banner + Findings Matrix Table), zero prose wall.
 */
export function buildPlanWrapUpCard(plan: Plan, done: PlanDone[], nextPills: string[]): CardPayload {
  const ran = done.filter((d) => !d.error && d.summary);
  const failed = done.filter((d) => d.error && !d.step.optional);
  const total = Math.max(ran.length, done.filter((d) => !d.step.optional || !d.error).length);
  const tally = ran.map((d) => d.card?.tally).find(Boolean);
  const badge = tally || `${ran.length} / ${total} live`;
  const tone = failed.length > 0 ? 'warn' : ran.length === 0 ? 'down' : 'up';
  const lead = ran[0]?.summary ? firstSentence(ran[0].summary) : `Completed ${ran.length} of ${total} desk steps.`;

  const chips = ran.slice(0, 4).map((d) => ({
    label: clipWords(d.step.title.split(':')[0], 30),
    detail: clipWords(firstSentence(d.summary || ''), 88),
    tone: 'up',
  }));

  const rows = [
    ...ran.map((d) => ({
      cells: [d.step.title.split(':')[0], clipWords(firstSentence(d.summary || ''), 120), 'Done'],
      tones: ['', '', 'up'],
      action: d.command,
    })),
    ...failed.map((d) => ({
      cells: [d.step.title.split(':')[0], clipWords(d.error || 'Unavailable', 88), 'Check'],
      tones: ['', '', 'warn'],
      action: d.command,
    })),
  ];

  return {
    card: {
      kicker: 'Executive Decision Summary · QuantOnEdge Desk',
      accent: failed.length === 0 ? 'blue' : 'saffron',
      headline: plan.goal,
      sub: plan.caution || `Synthesized from ${ran.length} live desk modules · tap any row to inspect`,
      tone,
      blocks: [
        {
          type: 'verdict',
          title: 'Decision Takeaway',
          badge,
          tone,
          summary: lead,
          items: chips,
        },
        ...(rows.length
          ? [
              {
                type: 'table' as const,
                title: 'Desk Findings Matrix',
                headers: ['Module', 'Key Finding', 'Status'],
                rows,
              },
            ]
          : []),
      ],
    },
    summary: `${plan.goal}: ${lead}`,
    sources: ['QuantOnEdge Desk'],
    pills: nextPills.slice(0, 5),
  };
}
