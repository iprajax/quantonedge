import { MIN_CLOSES } from '../../core/stockHistory';
import { JOINER, splitIndex, stocksIn } from '../../core/stockLookup';
import type { CardPayload } from '../../types';
import { niceDate, shareChangesOf, subjectOf } from '../kit';
import { priceOnlyCard } from '../plainCards';
import type { RunContext } from '../terminalEngine';
import { RETURN_COMMANDS } from './stockReturns';
import { RISK_COMMANDS, cmvoltMarketCard } from './stockRisk';
import { TREND_COMMANDS } from './stockTrend';
import { DAY_COMMANDS } from './stockDays';
import { INDICATOR_COMMANDS } from './stockIndicators';
import { PRICE_COMMANDS } from './stockPrice';
import { VOLUME_COMMANDS, deliveryMarketCard } from './stockVolume';
import { datedIn, loadBars, readWords, tooShort, whichStock, type Ask, type StockCommand } from './stockShared';

/** Every card about the price of one stock or index, each worked out from daily prices and the value traded. */
const COMMANDS = new Map<string, StockCommand>(Object.entries({ ...PRICE_COMMANDS, ...RETURN_COMMANDS, ...RISK_COMMANDS, ...TREND_COMMANDS, ...INDICATOR_COMMANDS, ...DAY_COMMANDS, ...VOLUME_COMMANDS }));

/** Whether a command is answered here, from current prices. */
export const isStockDesk = (id: string): boolean => COMMANDS.has(id);

/** The words typed without those that named an index. */
function withoutIndex(words: string[], name: string, ctx: RunContext): string[] {
  for (let from = 0; from < words.length; from++) {
    for (let to = words.length; to > from; to--) {
      const hit = splitIndex(words.slice(from, to).join(' '), ctx.panel);
      if (hit?.name === name) return [...words.slice(0, from), ...hit.rest.split(' ').filter(Boolean), ...words.slice(to)];
    }
  }
  return words;
}

/** The stock or index a command is about, and the words typed beside it. */
function subjectIn(arg: string, ctx: RunContext): { code: string | null; words: string; other: string | null } {
  const index = splitIndex(arg, ctx.panel);
  if (index) {
    const rest = stocksIn(index.rest, ctx);
    return { code: index.name, words: rest.text.split(/\s+/).filter((w) => !rest.symbols.includes(w) && !JOINER.test(w)).join(' '), other: rest.subjects[0] ?? null };
  }
  const { subjects, symbols, indices, text } = stocksIn(arg, ctx);
  let words = text.split(/\s+/).filter((w) => !symbols.includes(w) && !JOINER.test(w));
  for (const name of indices) words = withoutIndex(words, name, ctx);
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
    actions: isIndex ? [] : ((await shareChangesOf(code, ctx)) || []).reverse(), bars: null, ...readWords(typed.words, cmd, s),
  };
  const enough = snap.sessions >= (cmd.needs ?? MIN_CLOSES);
  // A day or a month of the past, asked of /price too, is answered by the history card.
  const past = (cmd.bars || id === 'price') && cmd.dated && datedIn(a.words, snap.date);
  if (enough && (past || cmd.bars)) a.bars = await loadBars(a, past ? 'all' : cmd.bars!);
  const card = enough ? await cmd.card(a) : tooShort(a, cmd);
  const answers = (pill: string) => {
    const [next, about] = pill.slice(1).split(' ');
    return about !== code || snap.sessions >= (COMMANDS.get(next)?.needs ?? MIN_CLOSES);
  };
  return { ...card, pills: card.pills?.filter(answers) };
}
