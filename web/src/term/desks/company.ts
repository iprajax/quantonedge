/** Company facts, comparisons, valuation and filings of one stock. Each command is answered here or says plainly which data is missing. */
import { indexIn, stocksIn } from '../../core/stockLookup';
import { pct } from '../format';
import { crore, daySplit, listed, loadHistory, niceDate, note, seriesOf, signed } from '../kit';
import type { CardBlock, CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { dealRow, dealsOf } from './askDesk';
import { fundCard, type Asked } from './companyBase';
import { corpdnaCard, fscoreCard, membershipsCard, mindmapCard, profileCard, scorecardCard, snapshotCard } from './companyFacts';
import { accountsCard, filingsCard } from './companyFilings';
import { compareCard, deepcompareCard, pairsCard, peersCard, peersmapCard } from './companyPeers';
import { growthCard, historyCard } from './companyPayouts';
import { quartersCard, versusCard } from './companyQuarters';
import { storylineCard, vintageCard } from './companyStory';
import { dcfCard, ddmCard, multipleCard, waccCard } from './companyValue';

type Answer = (q: Asked) => CardPayload | Promise<CardPayload>;

const ABOUT_ONE: Record<string, Answer> = {
  profile: profileCard, snapshot: snapshotCard, memberships: membershipsCard, mindmap: mindmapCard, scorecard: scorecardCard, fscore: fscoreCard,
  corpdna: corpdnaCard, storyline: storylineCard, vintage: vintageCard, peersmap: ({ sym, ctx }) => peersmapCard(sym, ctx),
  dcf: dcfCard, wacc: waccCard, ddm: ddmCard, peband: multipleCard, eyield: multipleCard,
  flow: quartersCard, qoq: quartersCard, yoy: quartersCard, salesgrowth: quartersCard, margintrend: quartersCard, costmix: quartersCard, profitbridge: quartersCard, epstrend: quartersCard,
  divhistory: historyCard, divgrowth: growthCard,
  announcements: filingsCard, filings: filingsCard, companyacts: filingsCard, actlanes: filingsCard, actcal: filingsCard, whatdoes: filingsCard,
};
const RESULTS = /^(flow|qoq|yoy|salesgrowth|margintrend|epstrend|profitbridge|costmix|earnvs)$/;
/** Cards worked out from today's files, beside which an old recording would only contradict. */
export const FROM_ACCOUNTS: ReadonlySet<string> = new Set(['flow', 'qoq', 'yoy', 'salesgrowth', 'margintrend', 'epstrend', 'profitbridge', 'costmix', 'earnvs', 'divhistory', 'divgrowth', 'dcf', 'wacc', 'ddm', 'peband', 'eyield']);
/** Questions about owners, insiders and earnings calls, which need filings the website does not have. */
const ACCOUNTS = /^(shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs|concall|insider|insiderlanes)$/;
/** What a fund has none of, by command, for the card that says so. */
const NOT_FOR_FUNDS: [RegExp, string][] = [
  [/^(dcf|wacc|peband|eyield)$/, 'A valuation starts from a company’s profits, and a fund has none of its own'],
  [/^fscore$/, 'The nine checks are set for company shares, and a fund moves differently'],
  [/^ddm$/, 'A dividend forecast needs a company that shares its profits'],
  [/^(corpdna|peersmap)$/, 'Sector peers are companies, and a fund only holds other assets'],
  [RESULTS, 'Results are figures of a company, and a fund only holds other assets'],
  [/^(divhistory|divgrowth)$/, 'The dividends here are those of companies'],
  [ACCOUNTS, 'Owners and earnings calls belong to a company, and a fund only holds other assets'],
];
const TAKES_NUMBERS = /^(dcf|wacc|ddm|peband|eyield)$/;
const FILLER = /^(?:shares?|stocks?|price|ltd|limited|company|please|of|the|for|in|on|about|a|an|is|what|who|since|from|to|and|vs|versus|growth|wacc|discount|rate|return|eps|earnings|dividend|dps|div|fcf|risk-?free|premium|debt|at|per|year)$/i;

/** The words and figures typed that the card did not use, so none is dropped in silence. */
function unusedWords(id: string, arg: string, ctx: RunContext, most: number): string[] {
  const typed = stocksIn(arg, ctx);
  const numbers = TAKES_NUMBERS.test(id) ? [] : typed.text.split(/\s+/).filter((w) => /^[+-]?\d/.test(w) && !typed.symbols.includes(w) && !indexIn(arg, ctx.panel));
  return [...typed.subjects.slice(most), ...typed.unknown.flatMap((u) => u.split(/\s+/)).filter((w) => w && !FILLER.test(w) && !(TAKES_NUMBERS.test(id) && /^(?:₹|rs\.?)?\d/i.test(w))), ...numbers];
}

function withUnused(card: CardPayload, words: string[], id: string): CardPayload {
  if (!card.card || !words.length) return card;
  const text = `Not used: ${listed(words.map((w) => `"${w}"`))}. /${id} takes ${/^(earnvs|holdvs)$/.test(id) ? 'two stocks' : TAKES_NUMBERS.test(id) ? 'one stock and your figures' : 'one stock'}.`;
  return { ...card, card: { ...card.card, blocks: [...card.card.blocks, note(text)] } };
}

export async function companyDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (id === 'peers') return peersCard(arg, ctx);
  const several = { compare: compareCard, deepcompare: deepcompareCard, pairs: pairsCard }[id];
  if (several) {
    const card = await several(arg, ctx);
    const unknown = stocksIn(arg, ctx).unknown.flatMap((u) => u.split(/\s+/)).filter((w) => !FILLER.test(w) && !/^(?:long|short|term|investors?|with|between)$/i.test(w));
    return card.card && unknown.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, note(`No stock or index is called ${listed(unknown.map((w) => `"${w}"`))}, so it is left out.`)] } } : card;
  }
  const answer = ABOUT_ONE[id];
  if (!answer && !ACCOUNTS.test(id) && id !== 'earnvs') return null;

  const { symbols, subjects } = stocksIn(arg, ctx);
  const index = id === 'scorecard' ? subjects.find((s) => !symbols.includes(s)) || indexIn(arg, ctx.panel) : null;
  const sym = subjects.length && subjects[0] === symbols[0] ? symbols[0] : index || symbols[0];
  if (!sym) {
    const named = indexIn(arg, ctx.panel);
    if (named) return { error: `/${id} is about a company, and ${named} is an index.`, fix: `Name one stock, for example /${id} SBIN.` };
    return /^(earnvs|holdvs)$/.test(id) ? { error: 'Name two companies.', fix: `For example /${id} RELIANCE HDFCBANK.` } : { error: 'Name one stock.', fix: `For example /${id} SBIN.` };
  }
  const notFund = NOT_FOR_FUNDS.find(([ids]) => ids.test(id));
  const fund = notFund && fundCard(sym, notFund[1], ctx);
  if (fund) return fund;
  if (!ctx.panel.indices[sym]) await loadHistory(sym, ctx);
  const both = /^(earnvs|holdvs)$/.test(id) ? symbols.slice(0, 2) : [sym];
  const asked: Asked = { id, sym, arg, ctx };
  const card = answer ? await answer(asked) : id === 'earnvs' ? await versusCard(asked, both) : await accountsCard(asked, both);
  return withUnused(card, unusedWords(id, arg, ctx, both.length), id);
}

// ─── The day, on other cards ────────────────────────────────────────────────


/** One line that splits the last day's move into market, sector and the stock's own part. Empty when there is nothing to split. */
export function splitLine(sym: string, ctx: RunContext): string {
  const s = seriesOf(ctx.panel, sym);
  const n = s?.close.length ?? 0;
  if (!s || n < 2) return '';
  const move = (s.close[n - 1] / s.close[n - 2] - 1) * 100;
  const parts = Math.abs(move) < 0.05 ? null : daySplit(sym, move, s.dates[n - 1], ctx);
  if (!parts) return '';
  return `Of the ${pct(move, 2)} on ${niceDate(parts.date)}, about ${signed(parts.marketPart)} came with the market${parts.sector ? `, ${signed(parts.sectorPart)} with its sector (${parts.sector.name})` : ''} and ${signed(parts.ownPart)} was its own. /why ${sym} has the details.`;
}

/** The split of the day and the day's large deals, for cards of one stock that do not work them out themselves. */
export function withDayOf(id: string, arg: string, card: CardPayload, ctx: RunContext): CardPayload {
  // "/chart metal" is the Nifty Metal index, and METAL is also the code of a fund that follows it.
  if (!card.card || !/^(ta|quote|price|chart)$/.test(id) || card._index || indexIn(arg, ctx.panel)) return card;
  const { symbols, subjects } = stocksIn(arg, ctx);
  if (subjects.length !== 1 || !symbols.length) return card;
  const line = splitLine(symbols[0], ctx);
  const deals = id === 'chart' ? [] : dealsOf(symbols[0], ctx);
  const sum = (buy: boolean) => deals.filter((d) => d.buy === buy).reduce((t, d) => t + d.valueCr, 0);
  const extra: CardBlock[] = [
    ...(line ? [note(line)] : []),
    ...(deals.length ? [{ type: 'rows' as const, title: `Large deals: ${crore(sum(true))} bought, ${crore(sum(false))} sold${deals.length > 4 ? `, the largest 4 of ${deals.length}` : ''}`, rows: deals.slice(0, 4).map(dealRow) }] : []),
  ];
  return extra.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, ...extra] } } : card;
}

