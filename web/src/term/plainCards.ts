import type { CardPayload } from '../types';
import { missingDataFor } from './notOnWeb';
import { inr, num, pct, toneOf } from './format';
import { niceDate, quoteOf, seriesOf, type DataCtx } from './kit';

/** Cards that say plainly why there is no fuller answer, and give what does exist. */

/** Commands about a company itself. An index has no accounts, filings or owners. */
const COMPANY_ONLY =
  /^(dcf|fscore|events|results|wacc|ddm|flow|announcements|filings|companyacts|actlanes|actcal|insider|insiderlanes|concall|storyline|whatdoes|corpdna|profile|snapshot|memberships|vintage|delivery|delivtrend|liquidity|breakeven)$/;
const COMPANY_DATA = /^(quarterly results|shareholding filings|insider-trading disclosures by company|earnings-call filings|P\/E history by company|dividend records)$/;

export function companyOnly(id: string): boolean {
  return COMPANY_ONLY.test(id) || COMPANY_DATA.test(missingDataFor(id) || '');
}

export function companyOnlyCard(id: string, index: string, help: string, ctx: DataCtx): CardPayload {
  const idx = ctx.panel.indices[index];
  return {
    card: {
      kicker: `${index} · /${id}`,
      accent: 'saffron',
      headline: `/${id} is about a company, and ${index} is an index`,
      sub: `${index} closed at ${num(idx.close)} (${pct(idx.chg)}) on ${niceDate(idx.date || ctx.panel.asOf)}`,
      tone: 'warn',
      blocks: [
        {
          type: 'verdict',
          title: 'Ask about one company instead',
          badge: 'Companies only',
          tone: 'warn',
          summary: `${help ? `This shows: ${help.replace(/\.$/, '')}. ` : ''}An index has no accounts, filings or owners of its own. For ${index} you can see its chart, returns, trend and risk.`,
        },
      ],
    },
    summary: `/${id} needs a company, and ${index} is an index. ${index} closed at ${num(idx.close)} (${pct(idx.chg)}).`,
    sources: [`NSE index closes (${ctx.panel.asOf})`],
    pills: [`/${id} SBIN`, `/chart ${index}`, `/returns ${index}`, `/ta ${index}`],
    _index: index,
    _dataDate: idx.date || ctx.panel.asOf,
  };
}

/** For a stock with no price history here, or only a few days of it: its latest price, and why there is nothing more. `asked` names what was. */
export function priceOnlyCard(sym: string, ctx: DataCtx, asked = ''): CardPayload {
  const q = quoteOf(sym, ctx);
  const held = seriesOf(ctx.panel, sym);
  const close = q?.close ?? held?.close[held.close.length - 1];
  if (close == null) return { error: `There is no price for ${sym} in this data.`, fix: 'Check the code, or type its company name.' };
  const date = q?.date ?? held!.dates[held!.dates.length - 1];
  const name = q?.name || held?.name || sym;
  const why = held
    ? `Only ${held.close.length} closing prices are held, from ${niceDate(held.dates[0])}.`
    : q?.exchange === 'BSE'
      ? `${sym} trades on the BSE only, and price history is held for NSE stocks.`
      : `No price history is held for ${sym} yet.`;
  const untraded = q?.traded === false;
  const limit = held ? `Only ${held.close.length} closes are held` : 'Latest price only, no history';
  const move = untraded ? 'not traded that day' : pct(q?.chg);
  return {
    card: {
      kicker: q?.bseCode ? `${name} · ${q.exchange === 'BSE' ? '' : 'NSE · '}BSE ${q.bseCode}` : `${name} · NSE`,
      accent: (q?.chg ?? 0) < 0 ? 'red' : 'green',
      headline: untraded ? `${sym} ${inr(close)}` : `${sym} ${inr(close)} (${move})`,
      sub: untraded ? `Did not trade on ${niceDate(date)}: this is the last price it had. ${held ? limit : 'No history'}` : `Close on ${niceDate(date)}. ${limit}`,
      tone: toneOf(q?.chg),
      blocks: [
        {
          type: 'verdict',
          title: held ? 'Too new to measure' : 'Only the latest price is available',
          badge: held ? 'Short history' : 'No price history',
          tone: 'warn',
          summary: asked ? `${why} Without more, ${asked} cannot be shown.` : `${why} Returns, averages, RSI, volatility and charts need more, so none are shown.`,
        },
        {
          type: 'stats',
          items: [
            { label: untraded ? 'Last price' : 'Close', value: inr(close) },
            { label: 'Change on the day', value: move },
            ...(q ? [{ label: 'Value traded', value: `₹${num(q.turnoverCr)} Cr` }] : []),
            ...(q?.deliveryPct ? [{ label: 'Delivered', value: `${q.deliveryPct.toFixed(1)}%` }] : []),
          ],
        },
      ],
    },
    symbols: [sym],
    summary: untraded ? `${name} (${sym}) did not trade on ${niceDate(date)}. Its last price is ${inr(close)}. ${why}` : `${name} (${sym}) closed at ${inr(close)} (${move}) on ${niceDate(date)}. ${why}`,
    sources: [q?.exchange === 'BSE' ? 'BSE daily price list' : 'NSE daily price list'],
    pills: [...(held ? [`/returns ${sym}`, `/history ${sym}`] : []), `/news ${sym}`, `/move 10 ${sym}`, '/movers', '/breadth'],
    _dataDate: date,
  };
}

/** For every command about the user's own holdings. */
export function noHoldingsCard(id: string): CardPayload {
  return {
    card: {
      kicker: 'Market research only',
      accent: 'blue',
      headline: `/${id} needs your holdings, which this website does not have`,
      sub: 'There is no broker login and no file import here. These do similar jobs for any stock',
      blocks: [
        {
          type: 'rows',
          title: 'What you can use instead',
          rows: [
            { title: 'Compare two stocks', sub: 'Returns, risk and delivery side by side', badge: 'Compare', badgeTone: 'blue', action: '/deepcompare RELIANCE HDFCBANK' },
            { title: 'How stocks move together', sub: 'Correlation of daily returns over a year', badge: 'Spread', badgeTone: 'blue', action: '/correlation' },
            { title: 'Risk of one stock', sub: 'How much it lost on its worst days', badge: 'Risk', badgeTone: 'warn', action: '/var SBIN' },
            { title: 'A rise or fall of any percent', sub: 'The price it leads to, and the gain or loss on an amount', badge: 'What if', badgeTone: 'warn', action: '/move 15 SBIN' },
          ],
        },
      ],
    },
    summary: `/${id} needs your holdings, and this website has none: it covers the market, not your account.`,
    sources: ['QuantOnEdge'],
    pills: ['/breadth', '/deepcompare RELIANCE HDFCBANK', '/correlation', '/var SBIN', '/move 15 SBIN'],
  };
}
