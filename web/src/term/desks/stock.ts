import { MIN_CLOSES } from '../../core/stockHistory';
import { splitIndex, stocksIn } from '../../core/stockLookup';
import type { CardPayload } from '../../types';
import { niceDate, subjectOf } from '../kit';
import { priceOnlyCard } from '../plainCards';
import type { RunContext } from '../terminalEngine';
import { RETURN_COMMANDS } from './stockReturns';
import { RISK_COMMANDS, cmvoltMarketCard } from './stockRisk';
import { TREND_COMMANDS } from './stockTrend';
import { PRICE_COMMANDS, deliveryMarketCard } from './stockPrice';
import { actionsOf, readWords, tooShort, whichStock, type Ask, type StockCommand } from './stockShared';

/** Every card about the price of one stock or index, each worked out from daily closes and the value traded. */
const COMMANDS = new Map<string, StockCommand>(Object.entries({ ...PRICE_COMMANDS, ...RETURN_COMMANDS, ...RISK_COMMANDS, ...TREND_COMMANDS }));

const JOINER = /^(?:vs\.?|versus|and|with|or|,|&)$/i;

/** Whether a command is answered here, from current prices. */
export const isStockDesk = (id: string): boolean => COMMANDS.has(id);

/** The stock or index a command is about, and the words typed beside it. */
function subjectIn(arg: string, ctx: RunContext): { code: string | null; words: string; other: string | null } {
  const index = splitIndex(arg, ctx.panel);
  if (index) {
    const rest = stocksIn(index.rest, ctx);
    return { code: index.name, words: rest.text.split(/\s+/).filter((w) => !rest.symbols.includes(w) && !JOINER.test(w)).join(' '), other: rest.subjects[0] ?? null };
  }
  const { subjects, symbols, indices, text } = stocksIn(arg, ctx);
  let words = text.split(/\s+/).filter((w) => !symbols.includes(w) && !JOINER.test(w));
  for (const name of indices) {
    const from = words.findIndex((_, i) => splitIndex(words.slice(i).join(' '), ctx.panel)?.name === name);
    if (from >= 0) words = [...words.slice(0, from), splitIndex(words.slice(from).join(' '), ctx.panel)!.rest];
  }
  return { code: subjects[0] ?? null, words: words.join(' ').trim(), other: subjects[1] ?? null };
}

export async function stockDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  const cmd = COMMANDS.get(id);
  if (!cmd) return null;
  const typed = subjectIn(arg, ctx);
  if (!typed.code && id === 'delivtrend') return deliveryMarketCard(ctx);
  if (!typed.code && id === 'cmvolt') return cmvoltMarketCard(ctx);
  const code = typed.code ?? cmd.bare;
  if (!code) return whichStock(id, cmd, ctx, typed.words);

  const subject = subjectOf(code, ctx);
  if (!subject || subject.snap.sessions < Math.min(MIN_CLOSES, cmd.needs ?? MIN_CLOSES)) return priceOnlyCard(code, ctx, cmd.what);
  if (!subject.isIndex) ctx.onTrackWatch?.(code);
  const { series: s, snap, name, isIndex, price } = subject;
  const a: Ask = {
    id, ctx, sym: code, name, isIndex, s, snap, price, on: niceDate(snap.date), other: typed.other, assumed: !typed.code,
    actions: isIndex ? [] : await actionsOf(code, ctx), ...readWords(typed.words, cmd, s),
  };
  return snap.sessions < (cmd.needs ?? MIN_CLOSES) ? tooShort(a, cmd) : cmd.card(a);
}
