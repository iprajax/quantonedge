/** Calculators that start from real closing prices: a move, a fixed deposit beside shares, a fall to recover from, and borrowed money. */
import { lumpSumSince, type PastResult } from '../../core/pastReturns';
import { indexIn, stocksIn } from '../../core/stockLookup';
import { ASSUMED, ASSUMED_WHY, benchmarkRows, CESS, fdRate, projectMove } from '../../core/whatIfMath';
import type { CardBlock, CardPayload } from '../../types';
import { level, num, pct, r2, shortInr, toneOf } from '../format';
import { needsAmount, niceDate, olderPrice, quoteOf, readNumbers, shortHistory, subjectOf } from '../kit';
import { priceOnlyCard } from '../plainCards';
import { cagr, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { lentNote } from './marketBorrowed';
import { MATHS, noHistory, noStock, outOfRange, pick, rate, rs, spanText, strayNote, subject, typedWithName, usedBlocks, type From, type Used } from './toolsInputs';

// ─── What a move would do ───────────────────────────────────────────────────

async function moveCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  // A code such as 5PAISA is not a number, and a BSE number such as 500325 is the stock when another number is there.
  const words = arg.trim().split(/\s+/).filter(Boolean);
  const isNumber = (w: string) => /^[-−+]?\d+(?:\.\d+)?%?$/.test(w);
  const numbers = words.filter(isNumber);
  const moveWord = numbers.find((w) => numbers.length === 1 || /%$/.test(w)) ?? numbers.find((w) => !ctx.universe?.byBseCode.has(w)) ?? numbers[0];
  const falls = /\b(?:falls?|fell|drops?|down|crash(?:es)?|loses?|girta|gire)\b/i.test(arg) && !/^[-−+]/.test(moveWord || '');
  const typedMove = moveWord == null ? 10 : Number(moveWord.replace('−', '-').replace('%', '')) * (falls ? -1 : 1);
  const movePct = Math.max(-100, typedMove);
  const moveAt = words.indexOf(moveWord ?? '');
  const rawSym = words.filter((w, i) => i !== moveAt && !/^(?:%|percent|if|by|up|moves?|falls?|fell|drops?|down|crash|crashes|rises?|loses?|gains?|goes|girta|gire)$/i.test(w)).join(' ');
  const sym = rawSym ? stocksIn(rawSym, ctx).symbols[0] || null : null;
  const index = sym ? null : rawSym ? indexIn(rawSym, ctx.panel) : 'Nifty 50';
  if (rawSym && !sym && !index) return noStock(stocksIn(rawSym, ctx).unknown[0] || rawSym, '/move 10 SBIN', ctx);
  const s = await subject((sym || index)!, ctx);
  const quote = sym ? quoteOf(sym, ctx) : null;
  const newer = quote && (!s || (quote.traded && quote.date > s.snap.date));
  // Some indices have a level here and no past closes.
  const level = index && !s ? ctx.panel.indices[index] : null;
  const now = newer ? quote.close : (s?.snap.last ?? level?.close);
  if (!now) return { error: `There is no price for ${sym || index} in this data.`, fix: 'Use another NSE code, for example /move 10 SBIN.' };
  const on = newer ? quote.date : (s?.snap.date ?? level!.date);
  const day = niceDate(on);
  const at = newer && !quote.traded ? `at its last price (it did not trade on ${day})` : `at the close on ${day}`;
  const then = now * (1 + movePct / 100);
  const name = sym || index!;
  const price = (v: number) => (index ? num(v) : `₹${num(v)}`);
  const goes = (m: number) => `${m >= 0 ? 'rises' : 'falls'} ${rate(Math.abs(m))}`;
  const notSet: string[] = moveWord == null ? ['No move was typed, so 10% is used as an example.'] : [];

  // Whether it has been there before, and when last.
  const seen = ((): string | null => {
    if (!s || movePct === 0) return null;
    const { dates, close } = s.series;
    for (let i = close.length - 1; i >= 0; i--) if (movePct > 0 ? close[i] >= then : close[i] <= then) return `${name} last closed ${movePct > 0 ? 'at or above' : 'at or below'} ${price(then)} on ${niceDate(dates[i])}.`;
    const edge = movePct > 0 ? Math.max(...close) : Math.min(...close);
    return `${name} has never closed ${movePct > 0 ? 'that high' : 'that low'} in the prices held here, which begin on ${niceDate(dates[0])}. Its ${movePct > 0 ? 'highest' : 'lowest'} close was ${price(edge)} on ${niceDate(dates[close.indexOf(edge)])}.`;
  })();
  const before: CardBlock[] = seen ? [{ type: 'note', text: seen }] : [];
  const data = { sources: [`NSE and BSE closing prices, ${day}`, MATHS], _dataDate: on };

  if (index) {
    const fund = index === 'Nifty 50' ? 'NIFTYBEES' : index === 'Nifty Bank' ? 'BANKBEES' : 'SBIN';
    const points = `${then >= now ? '+' : '−'}${num(Math.abs((now * movePct) / 100))} points`;
    return {
      card: {
        kicker: `If ${index} ${goes(movePct)}`,
        accent: then >= now ? 'green' : 'red',
        headline: `${num(now)} would become ${num(then)}`,
        sub: `${points} from the close on ${day}`,
        tone: toneOf(movePct),
        blocks: [
          ...before,
          {
            type: 'table',
            title: 'Other moves',
            headers: ['Move', `${index} at`, 'Points'],
            rows: [-20, -10, -5, 5, 10, 20].map((m) => ({ cells: [pct(m), num(now * (1 + m / 100)), `${m > 0 ? '+' : '−'}${num(Math.abs((now * m) / 100))}`], tones: [toneOf(m), '', toneOf(m)] })),
          },
          { type: 'note', text: `${[...notSet, rawSym ? '' : 'No stock was typed, so this is the Nifty 50.'].filter(Boolean).join(' ')} An index has no shares to buy. For money in rupees, name a stock or an index fund, as in /move ${movePct} ${fund}.`.trim() },
        ],
      },
      summary: `If ${index} ${goes(movePct)}, it goes from ${num(now)} to ${num(then)} (${points}). ${seen || ''}`.trim(),
      ...data,
      pills: [`/move ${movePct} ${fund}`, ...(s ? [`/returns ${index}`, `/drawdown ${index}`, `/chart ${index}`] : [`/quote ${index}`, `/constituents ${index}`])],
      _index: index,
    };
  }
  // The What-If window adds its own share count and average price: /move 25 BSE 150 2628
  const own = /^[-−+]?\d+(?:\.\d+)?%?\s.*[a-z]\S*\s+(\d+)\s+(\d+(?:\.\d+)?)$/i.exec(arg.trim());
  const qty = own ? Number(own[1]) : 100;
  const avg = own ? Number(own[2]) : now;
  const proj = projectMove({ qty, avgPrice: avg, ltp: now, movePct });
  const change = `${proj.vsNow >= 0 ? '+' : '−'}${shortInr(Math.abs(proj.vsNow))}`;
  const overall = `${proj.profit >= 0 ? '+' : '−'}${shortInr(Math.abs(proj.profit))}`;
  // No move: the question is what the shares are worth against what was paid.
  const held = own && movePct === 0 ? `${qty} shares of ${name} bought at ₹${num(avg)} are ${proj.profit ? `${shortInr(Math.abs(proj.profit))} ${proj.profit > 0 ? 'up' : 'down'}` : 'worth what was paid'}` : '';
  const paid = held && `They cost ${shortInr(proj.cost)} and are worth ${shortInr(proj.now)} ${at} (${pct((now / avg - 1) * 100)}), before tax and charges`;
  return {
    card: {
      kicker: held ? `${name} against your price` : `If ${name} ${goes(movePct)}`,
      accent: (held ? proj.profit : movePct) >= 0 ? 'green' : 'red',
      headline: held || `₹${num(now)} would become ${proj.price ? `₹${num(proj.price)}` : 'nothing'}`,
      sub: paid || `${typedMove < -100 ? 'A share price cannot fall by more than 100%. ' : ''}${qty} shares${own ? ` bought at ₹${num(avg)}` : ''}: ${shortInr(proj.now)} ${at} would become ${shortInr(proj.value)} (${change}${own ? `, and ${overall} on what was paid` : ''})`,
      tone: toneOf(held ? proj.profit : movePct),
      blocks: [
        { type: 'viz', viz: 'scenario', height: 215, data: { today: proj.now, cost: proj.cost, move: movePct, value: proj.value, from_avg: false }, caption: `What ${qty} shares would be worth after any move. ${own ? `"Invested" is ${qty} shares at ₹${num(avg)}.` : `"Invested" is what ${qty} shares cost ${at}.`} Drag across it to read a value.` },
        ...before,
        {
          type: 'table',
          title: `Other moves, ${qty} shares`,
          headers: ['Move', 'Price', 'Worth', 'Change'],
          rows: [-20, -10, -5, 5, 10, 20].map((m) => ({ cells: [pct(m), `₹${num(now * (1 + m / 100))}`, shortInr((qty * now * (100 + m)) / 100), `${m > 0 ? '+' : '−'}${shortInr((qty * now * Math.abs(m)) / 100)}`], tones: [toneOf(m), '', '', toneOf(m)] })),
        },
        ...(own && !notSet.length ? [] : [{ type: 'note' as const, text: [...notSet, own ? '' : `100 shares is an example. Type your own count and price paid: /move ${movePct} ${name} 50 ${Math.round(now)}.`].filter(Boolean).join(' ') }]),
      ],
    },
    summary: held ? `${held}. ${paid}.` : `If ${name} ${goes(movePct)}, from ₹${num(now)} ${at} to ₹${num(proj.price)}, ${qty} shares go from ${shortInr(proj.now)} to ${shortInr(proj.value)} (${change}). ${seen || ''}`.trim(),
    symbols: [name],
    ...data,
    pills: [`/move ${Math.abs(movePct) <= 50 && movePct ? -movePct : -10} ${name}`, `/breakeven ${name}`, `/var ${name}`, `/quote ${name}`],
  };
}

// ─── Against a fixed deposit ────────────────────────────────────────────────

/** The fund in the data that follows the price of gold, for what gold really did. */
const GOLD_FUND = 'GOLDBEES';

async function fdCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const how = '/fd 3 5 lakh';
  const { figures, subjects, stray, lost } = typedWithName(arg, ctx, '/fd SBIN 3');
  if (lost) return lost;
  const typed = readNumbers(figures);
  const time = typed.find((n) => n.kind === 'years') ?? typed.find((n) => n.kind === 'plain' && n.value <= 40);
  const typedRate = typed.find((n) => n.kind === 'percent');
  const amounts = typed.filter((n) => n !== time && n !== typedRate).map((n) => n.value);
  const years = pick(time?.value, 3);
  const invested = pick(amounts[0], 300000);
  const current = amounts[1];
  if (invested.v <= 0 || (current != null && current < 0)) return needsAmount(how);
  const bad = outOfRange({ rates: typedRate ? [typedRate.value] : [], years: [years.v], maxYears: 40 }, how);
  if (bad) return bad;

  const named = subjects.slice(0, 3);
  const wanted = [...new Set([...named, 'Nifty 50', GOLD_FUND])];
  const past = (await Promise.all(wanted.map(async (name) => ({ name, s: await subject(name, ctx) })))).map(({ name, s }) => ({ name, past: s && lumpSumSince(s.series.dates, s.series.close, invested.v, years.v) }));
  const lead = past.find((p) => p.past && named.includes(p.name)) as { name: string; past: PastResult } | undefined;
  const noPrices = past.filter((p) => !p.past && named.includes(p.name)).map((p) => p.name);
  // A stock younger than the years asked for is compared over the time it has; without one, the years typed stand and shares are left out.
  const cut = lead?.past.cut ? lead.past : null;
  const held = cut ? (Date.parse(cut.to) - Date.parse(cut.from)) / (365.25 * 86_400_000) : years.v;
  const real = past.flatMap((p) => {
    if (!p.past) return [];
    if (cut) {
      const s = subjectOf(p.name, ctx)!.series;
      const same = lumpSumSince(s.dates, s.close, invested.v, held);
      return same && !same.cut ? [{ name: p.name, past: same }] : p.name === lead!.name ? [{ name: p.name, past: cut }] : [];
    }
    return p.past.cut ? [] : [{ name: p.name, past: p.past }];
  });
  const fdPct = typedRate?.value ?? fdRate(held);
  const rows = benchmarkRows(invested.v, held, fdPct);
  const fd = rows[0].value;
  // In a few months a deposit earns less than the two decimals of "₹3.01 L" can show.
  const sum = held < 1 ? rs : shortInr;
  const title = (name: string) => (name === GOLD_FUND ? 'Gold fund' : name);
  const dates = real[0] ? `${niceDate(real[0].past.from)} to ${niceDate(real[0].past.to)}` : '';
  const mine = current != null ? [{ label: 'Your money', value: current }] : [];
  const leadRow = lead && real.find((r) => r.name === lead.name);
  const order = leadRow ? [leadRow, ...real.filter((r) => r !== leadRow)] : real;
  const bars = [
    ...mine,
    ...(leadRow ? [{ label: leadRow.name, value: leadRow.past.value }] : []),
    { label: 'Fixed deposit', value: fd },
    { label: 'PPF', value: rows[1].value },
    { label: 'Savings', value: rows[2].value },
    ...order.filter((r) => r !== leadRow).map((r) => ({ label: title(r.name), value: r.past.value })),
    { label: 'Price rise', value: rows[3].value },
  ];
  const yearly = current != null && held >= 1 ? cagr(invested.v, current, held) : null;
  const gap = current != null ? current - fd : leadRow ? leadRow.past.value - fd : null;
  const nifty = real.find((r) => r.name === 'Nifty 50');
  const headline =
    current != null
      ? yearly == null
        ? `${pct((current / invested.v - 1) * 100)} in ${spanText(held)}, against ${pct((fd / invested.v - 1) * 100)} from a fixed deposit`
        : `${pct(yearly)} a year, against ${rate(fdPct)} from a fixed deposit`
      : leadRow
        ? `${shortInr(invested.v)} in ${leadRow.name} became ${sum(leadRow.past.value)}. In a deposit: ${sum(fd)}`
        : `${noPrices.length ? `${noHistory(noPrices)}. ` : ''}${shortInr(invested.v)} in a fixed deposit becomes ${sum(fd)} in ${spanText(years.v)}`;
  const sub =
    current != null
      ? `${shortInr(invested.v)} became ${sum(current)} in ${spanText(held)}. A deposit would be ${sum(fd)}, so yours is ${sum(Math.abs(gap!))} ${gap! >= 0 ? 'ahead' : 'behind'}`
      : leadRow
        ? `${niceDate(leadRow.past.from)} to ${niceDate(leadRow.past.to)}, prices only${leadRow.past.yearly == null ? '' : `: ${pct(leadRow.past.yearly)} a year against ${rate(fdPct)}`}`
        : `At ${rate(fdPct)} a year${nifty ? `. The Nifty 50 turned the same money into ${sum(nifty.past.value)} from ${dates}` : ''}`;
  const better = gap == null ? null : gap >= 0;
  const notes = [
    cut ? `The prices of ${lead!.name} here begin on ${niceDate(cut.from)}, so every row covers ${spanText(held)}, not ${spanText(years.v)}.` : '',
    !real.length ? `Share and gold prices here begin on ${niceDate(ctx.panel.dates[0])}, so they cannot be compared over ${spanText(years.v)}.` : 'Shares and gold are real closing prices, without dividends or costs.',
    `The deposit, PPF and savings rows use the rates listed under Figures used for the whole time. A deposit opened earlier had the rate of its own day.`,
    `Deposit interest is taxed every year at your slab: in the 30% slab ${rate(fdPct)} leaves about ${level(fdPct * (1 - 0.3 * (1 + CESS / 100)))}. PPF is tax-free but locks money for 15 years.`,
  ];
  return {
    card: {
      kicker: current != null ? 'Your money against a fixed deposit' : leadRow ? `${leadRow.name} against a fixed deposit` : 'Fixed deposit, and other ways to keep money',
      accent: better == null ? 'blue' : better ? 'green' : 'saffron',
      headline,
      sub,
      tone: better == null ? 'blue' : better ? 'up' : 'warn',
      blocks: [
        ...strayNote(stray),
        { type: 'viz', viz: 'versus', height: Math.max(190, 30 * bars.length + 20), data: { items: bars.map((b) => ({ label: b.label, value: Math.round(b.value) })) }, caption: `${shortInr(invested.v)} after ${spanText(held)}.` },
        {
          type: 'table',
          title: `The same ${shortInr(invested.v)}, ${spanText(held)} on`,
          headers: ['Kept in', 'A year', 'Becomes'],
          rows: [
            ...(current != null ? [{ cells: ['Your money', yearly == null ? '—' : pct(yearly), sum(current)], tones: ['', toneOf(yearly), ''], highlight: true }] : []),
            ...order.map((r) => ({ cells: [`${title(r.name)}, real prices`, r.past.yearly == null ? '—' : pct(r.past.yearly), sum(r.past.value)], tones: ['', toneOf(r.past.yearly), ''], highlight: r === leadRow, action: `/chart ${r.name}` })),
            ...rows.slice(0, 3).map((r, i) => ({ cells: [i === 0 ? 'Fixed deposit' : r.name === 'Savings' ? 'Savings account' : r.name, rate(r.rate), sum(r.value)], highlight: i === 0 && !mine.length && !leadRow })),
            { cells: ['Needed just to keep up with prices', rate(rows[3].rate), sum(rows[3].value)] },
          ],
        },
        { type: 'note', text: notes.filter(Boolean).join(' ') },
        ...usedBlocks(
          [
            { what: 'Money put in', value: shortInr(invested.v), from: invested.from },
            ...(current != null ? [{ what: 'Worth now', value: sum(current), from: 'typed' as From }] : []),
            cut ? { what: 'Time', value: spanText(held), from: 'data', why: 'All the prices held' } : { what: 'Time', value: spanText(years.v), from: years.from },
            { what: 'Fixed deposit a year', value: rate(fdPct), from: typedRate ? 'typed' : 'assumed', why: typedRate ? undefined : ASSUMED_WHY.fd },
            { what: 'PPF a year', value: rate(ASSUMED.ppf), from: 'assumed', why: ASSUMED_WHY.ppf },
            { what: 'Savings account a year', value: rate(ASSUMED.savings), from: 'assumed', why: ASSUMED_WHY.savings },
            { what: 'Price rise a year', value: rate(ASSUMED.inflation), from: 'assumed', why: ASSUMED_WHY.inflation },
          ],
          `${how} 7%, or with a stock, as in /fd SBIN 3.`,
        ),
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [...(real.length ? [`NSE closing prices, ${dates}`] : []), 'SBI and government deposit rates', MATHS],
    symbols: named.filter((n) => !ctx.panel.indices[n]),
    pills: [named.length ? '/fd 3' : '/fd SBIN', '/sip SBIN', '/cashpark 10 lakh', '/grow 1 lakh 12% 10y'],
    ...(leadRow ? { _dataDate: leadRow.past.to } : {}),
  };
}

// ─── Getting back to where it was ───────────────────────────────────────────

const gainToRecover = (fall: number) => (fall * 100) / (100 - fall);

async function breakevenCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  // A fall is under 100, so a BSE number such as 500325 can only be the stock.
  const byNumber = arg.replace(/\b\d{6}\b/g, (n) => ctx.universe?.byBseCode.get(n)?.sym ?? n);
  const { figures, subjects, stray, lost } = typedWithName(byNumber, ctx, '/breakeven SBIN');
  if (lost) return lost;
  const typed = readNumbers(figures);
  const name = subjects[0];
  const s = name ? await subject(name, ctx) : null;
  if (name && !s) return priceOnlyCard(name, ctx);
  const paid = name ? typed.find((n) => n.kind !== 'percent')?.value : undefined;
  const typedFall = typed.find((n) => n.kind === 'percent' || !name)?.value;
  if (typedFall != null && (Math.abs(typedFall) >= 100 || typedFall === 0)) return { error: 'The fall has to be between 0% and 100%.', fix: 'For example /breakeven 35, or /breakeven SBIN.' };
  if (paid != null && paid <= 0) return needsAmount('/breakeven SBIN 1200');

  const snap = s?.snap;
  const year = s ? s.series.close.slice(spanStart(s.series.dates, '1Y') ?? 0) : [];
  const high = snap ? Math.max(...year) : 0;
  const highDay = s ? niceDate(s.series.dates[s.series.dates.length - year.length + year.lastIndexOf(high)]) : '';
  const fall = typedFall != null ? Math.abs(typedFall) : snap ? (1 - snap.last / high) * 100 : 50;
  const fromPaid = paid && snap ? (paid / snap.last - 1) * 100 : null;
  const need = gainToRecover(fall);
  const limit = Math.min(95, Math.max(60, Math.ceil(fall / 10) * 10 + 5));
  const curve: CardBlock = {
    type: 'viz',
    viz: 'curve',
    height: 220,
    data: {
      xLabel: 'Fall from the high (%)',
      yLabel: 'Gain needed (%)',
      yFmt: 'pct',
      zero: true,
      series: [{ name: 'Gain needed', color: 'saffron', points: Array.from({ length: limit / 2.5 + 1 }, (_, i) => [i * 2.5, r2(gainToRecover(i * 2.5))]) }],
      markers: fall > 0 ? [{ x: Number(fall.toFixed(1)), label: `${name ?? ''} fall`.trim(), color: 'blue' }] : [],
    },
    caption: 'The deeper the fall, the faster the gain needed to undo it grows.',
  };
  const table: CardBlock = {
    type: 'table',
    title: 'After a fall of',
    headers: ['Fall', '₹100 becomes', 'Gain needed'],
    rows: [...new Set([10, 20, 30, 40, 50, 60, 75, r2(fall)])]
      .filter((d) => d > 0)
      .sort((a, b) => a - b)
      .map((d) => ({ cells: [`−${num(d, d % 1 ? 1 : 0)}%`, `₹${num(100 - d, d % 1 ? 1 : 0)}`, `+${gainToRecover(d).toFixed(1)}%`], tones: ['down', '', 'warn'], highlight: d === r2(fall) })),
  };
  if (!s || !snap) {
    const shown = num(fall, fall % 1 ? 1 : 0);
    return {
      card: {
        kicker: 'Getting back after a fall',
        accent: 'blue',
        headline: `A ${shown}% fall needs a ${need.toFixed(1)}% gain to recover`,
        sub: `₹100 becomes ₹${num(100 - fall, fall % 1 ? 1 : 0)}, and ₹${shown} has to be earned on that smaller amount`,
        tone: 'blue',
        blocks: [...strayNote(stray), curve, table, { type: 'note', text: `${typedFall == null ? 'No fall was typed, so 50% is an example. ' : ''}Type a fall, as in /breakeven 35, a stock for its own fall, as in /breakeven SBIN, or a stock and the price you paid, as in /breakeven SBIN 1200.` }],
      },
      summary: `After a fall of ${shown}% it takes a gain of ${need.toFixed(1)}% to get back.`,
      sources: [MATHS],
      pills: ['/breakeven SBIN', '/drawdown SBIN', '/margincheck 2', '/move -20 SBIN'],
    };
  }
  const since = snap.r1y == null ? `since ${niceDate(snap.since)}` : 'of the past year';
  const day = niceDate(snap.date);
  const atHigh = fall < 0.005;
  const headline =
    fromPaid != null
      ? fromPaid > 0
        ? `${name} has to rise ${fromPaid.toFixed(1)}% to reach your ${s.price(paid)}`
        : `${name} is ${Math.abs(fromPaid) < 0.005 ? 'at' : `${((snap.last / paid! - 1) * 100).toFixed(1)}% above`} your ${s.price(paid)}`
      : typedFall != null
        ? `A ${num(fall, fall % 1 ? 1 : 0)}% fall needs a ${need.toFixed(1)}% gain to recover`
        : atHigh
          ? `${name} is at its highest close ${since}`
          : `${name} is ${fall.toFixed(1)}% below its high and needs ${need.toFixed(1)}% to get back`;
  const own = (1 - snap.last / high) * 100;
  const sub = `${s.price(snap.last)} at the close on ${day}. Highest close ${since}: ${s.price(high)} on ${highDay}`;
  return {
    card: {
      kicker: `Getting back · ${name}`,
      accent: atHigh && fromPaid == null ? 'green' : 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...strayNote(stray),
        {
          type: 'kpis',
          items: [
            { label: 'Last close', value: s.price(snap.last), change: snap.r1d, sub: day },
            { label: snap.r1y == null ? 'Highest close' : 'One-year high close', value: s.price(high), sub: highDay },
            { label: 'Down from it', value: own < 0.005 ? '0%' : `−${own.toFixed(1)}%` },
            { label: 'Gain needed', value: `+${gainToRecover(own).toFixed(1)}%`, sub: 'to reach it again' },
            ...(paid ? [{ label: 'Price you paid', value: s.price(paid), sub: fromPaid! > 0 ? `+${fromPaid!.toFixed(1)}% needed` : 'already reached' }] : []),
          ],
        },
        curve,
        table,
        { type: 'note', text: `${snap.stale ? `${olderPrice(snap, ctx).note} ` : ''}${shortHistory(snap) ? `Its ${shortHistory(snap)}. ` : ''}Highs are closing prices${s.isIndex ? '' : ', adjusted for splits and bonuses'}. A price that fell does not have to come back.` },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [`NSE closing prices to ${day}`, MATHS],
    ...(s.isIndex ? { _index: name } : { symbols: [name] }),
    _dataDate: snap.date,
    pills: [`/drawdown ${name}`, `/health ${name}`, `/move ${r2(need)} ${name}`, `/chart ${name}`],
  };
}

// ─── Borrowed money ─────────────────────────────────────────────────────────

async function margincheckCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const how = '/margincheck 2 25%';
  const { figures, subjects, stray, lost } = typedWithName(arg.replace(/(\d)\s*x\b/gi, '$1 '), ctx, '/margincheck 2 SBIN');
  if (lost) return lost;
  const typed = readNumbers(figures);
  const times = pick(typed.find((n) => n.kind !== 'percent')?.value, 2);
  const floor = typed.find((n) => n.kind === 'percent')?.value ?? typed.filter((n) => n.kind !== 'percent')[1]?.value;
  const L = times.v;
  if (L < 1 || L > 20) return { error: 'The position has to be between 1 and 20 times your own money.', fix: `For example ${how}: ₹2 of shares for every ₹1 of your own, with a 25% margin to keep.` };
  if (floor != null && (floor <= 0 || floor >= 100)) return { error: 'The margin to keep has to be between 0% and 100%.', fix: `For example ${how}.` };
  const s = subjects[0] ? await subject(subjects[0], ctx) : null;
  const lent = s?.isIndex ? [] : await lentNote(s?.code ?? null, ctx);
  const wipe = 100 / L;
  const call = floor == null || L === 1 ? null : (1 - (1 - 1 / L) / (1 - floor / 100)) * 100;
  const atOnce = call != null && call <= 0.005;
  const left = (fall: number) => Math.max(0, 100 - L * fall);
  const mult = L === 1 ? '1 time' : `${num(L, L % 1 ? 1 : 0)} times`;
  const end = Math.min(100, Math.max(40, Math.ceil(wipe / 10) * 10));
  const falls = [...[5, 10, 15, 20, 30, 40, 50].filter((f) => f < wipe && r2(f) !== r2(call ?? 0)), ...(call != null && !atOnce ? [call] : []), wipe].sort((a, b) => a - b);
  const used: Used[] = [
    { what: 'Position, as a multiple of your money', value: mult, from: times.from },
    ...(floor != null ? [{ what: "Broker's margin to keep", value: rate(floor), from: 'typed' as From }] : []),
  ];
  const headline =
    L === 1
      ? 'Nothing is borrowed, so there is no margin call'
      : atOnce
        ? `At ${mult}, a margin of ${rate(floor!)} is broken from the start`
        : call != null
          ? `Margin call after a fall of ${call.toFixed(1)}%. All gone after ${wipe.toFixed(1)}%`
          : `A fall of ${wipe.toFixed(1)}% takes all your own money`;
  const sub =
    L === 1
      ? 'With only your own money a fall of 10% loses 10%, and only a fall to zero loses all of it'
      : `${shortInr(100000 * L)} of shares on ${shortInr(100000)} of your own money. A fall of 10% takes ${num(Math.min(100, 10 * L), (10 * L) % 1 ? 1 : 0)}% of it`;
  const dd = s?.snap.maxDd ?? null;
  const stockLine: CardBlock[] = s
    ? [
        {
          type: 'note',
          text:
            dd == null
              ? `${s.code}: less than a year of prices is held, so its deepest fall in a year is not known.`
              : `In the year to ${niceDate(s.snap.date)}, ${s.code} fell as much as ${Math.abs(dd).toFixed(1)}% from a high. At ${mult}, that would have taken ${left(Math.abs(dd)) === 0 ? 'all of your own money' : `${(100 - left(Math.abs(dd))).toFixed(0)}% of your own money`}.`,
        },
      ]
    : [];
  return {
    card: {
      kicker: `${L === 1 ? 'Buying with' : 'With'} borrowed money${L === 1 ? '' : ` · ${mult} your own`}`,
      accent: L === 1 ? 'green' : 'red',
      headline,
      sub,
      tone: L === 1 ? 'up' : 'down',
      blocks: [
        ...strayNote(stray),
        ...stockLine,
        {
          type: 'viz',
          viz: 'curve',
          height: 225,
          data: {
            xLabel: 'Fall in the share price (%)',
            yLabel: 'Your money left (%)',
            yFmt: 'pct',
            zero: true,
            series: [
              ...(L > 1 ? [{ name: `At ${mult}`, color: 'red', points: [...Array.from({ length: end + 1 }, (_, i) => i).filter((f) => f < wipe).map((f) => [f, r2(left(f))]), [r2(wipe), 0], [end, 0]] }] : []),
              { name: 'Nothing borrowed', color: 'blue', points: [[0, 100], [end, 100 - end]] },
            ],
            markers: L === 1 ? [] : [...(call != null && !atOnce ? [{ x: Number(call.toFixed(1)), label: 'Margin call', color: 'saffron' }] : []), { x: Number(wipe.toFixed(1)), label: 'All gone', color: 'red' }],
          },
          caption: L === 1 ? 'You lose what the shares lose, and no more.' : 'The whole loss falls on your own part, because the borrowed part has to be paid back in full.',
        },
        {
          type: 'table',
          title: `On ${shortInr(100000)} of your own money`,
          headers: ['Shares fall', 'You lose', 'Left'],
          rows: falls.map((f) => ({
            cells: [`−${num(f, f % 1 ? 1 : 0)}%${f === wipe ? ', all gone' : f === call ? ', margin call' : ''}`, `${(L * f).toFixed(0)}%`, f === wipe ? 'Nothing' : rs(1000 * left(f))],
            tones: ['', 'down', f === wipe ? 'down' : 'warn'],
            highlight: f === wipe || f === call,
          })),
        },
        ...lent,
        ...usedBlocks(used, `${how} (times your money, margin to keep), or add a stock, as in /margincheck 2 SBIN.`),
        {
          type: 'note',
          text: `${floor == null && L > 1 ? 'A broker asks for more money, or sells your shares, well before all of it is gone. At what fall depends on the margin it makes you keep: look it up in your broker\'s rules and add it, as in /margincheck 2 25%. ' : ''}${atOnce ? 'Your own share of the position is already at or below that margin, so the broker would ask for money at once, or not allow it. ' : ''}${L > 1 ? 'Interest on the borrowed part and charges are left out, and both make it worse.' : 'Charges are left out.'}`,
        },
      ],
    },
    summary: L === 1 ? `${headline}. ${sub}.` : `With shares worth ${mult} your own money: ${headline[0].toLowerCase()}${headline.slice(1)}. ${sub}.`,
    sources: [MATHS, ...(s ? [`NSE closing prices to ${niceDate(s.snap.date)}`] : []), ...(lent.length ? ['NSE margin trading list'] : [])],
    ...(s && !s.isIndex ? { symbols: [s.code] } : {}),
    pills: [s && !s.isIndex ? `/borrowed ${s.code}` : '/borrowed', '/breakeven 50', `/var ${s && !s.isIndex ? s.code : 'SBIN'}`, `/margincheck ${L === 3 ? 2 : 3} 25%`, '/foban'],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const PRICES: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  move: moveCard,
  fd: fdCard,
  breakeven: breakevenCard,
  margincheck: margincheckCard,
};
