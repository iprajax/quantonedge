import { findScreens, loadKnowledgeBank, type KnowledgeScreen } from '../../core/knowledgeBank';
import { PLAYBOOK_ENTRIES, strategyNamed, type PlaybookEntry } from '../../core/playbook';
import { stocksIn } from '../../core/stockLookup';
import { breathe } from '../../core/signalRecord';
import { PRICE_RULES, RULE_BY_ID, YEAR_LIMITS, matchesOn, ruleData, ruleYear, yearSpan, type PriceRule, type RuleData, type RuleMatch, type RuleYear } from '../../core/strategyRules';
import type { CardBlock, CardPayload } from '../../types';
import { pct, r2, r4, toneOf } from '../format';
import { niceDate, plural, sectorSpread, snapOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { alsoNote, LISTED, monthRow } from './anomalyParts';

const entryOf = (id: string) => PLAYBOOK_ENTRIES.find((e) => e.id === id)!;
const dataFor = (ctx: RunContext) => ruleData(ctx.panel, ctx.feeds, ctx.universe);
const gain = (path: number[]) => path[path.length - 1] - 100;
const fullMonths = (y: RuleYear) => y.months.slice(0, -1);
const monthName = (iso: string) => niceDate(iso).split(' ').slice(1).join(' ');

/** The names to type, for a card that could not place what was typed. */
const RULE_IDS = PRICE_RULES.map((r) => r.id).join(', ');

// ─── /screen ────────────────────────────────────────────────────────────────

export function screenCard(arg: string, ctx: RunContext): CardPayload {
  const typed = arg.trim();
  const named = strategyNamed(typed || PRICE_RULES[0].id);
  if (named) {
    const rule = RULE_BY_ID.get(named.entry.id);
    return rule ? ruleCard(rule, named.entry, named.rest, !typed, ctx) : needsAccountsCard(named.entry);
  }
  const { symbols } = stocksIn(typed, ctx);
  if (symbols.length) return stockInRulesCard(symbols[0], ctx);
  return { error: `No strategy goes by "${typed}".`, fix: `These run here: ${RULE_IDS}. For conditions of your own, use /find, for example /find above 200 day rsi below 40.` };
}

/** A strategy that is about years of a company's accounts or its owners, which the site does not hold. */
function needsAccountsCard(e: PlaybookEntry): CardPayload {
  const headline = `${e.name} cannot be run here: it needs ${e.needs}`;
  return {
    card: {
      kicker: `Strategy · ${e.name}`,
      accent: 'saffron',
      headline,
      sub: 'Results here go back a few quarters only, and who owns a company is not held',
      tone: 'warn',
      blocks: [
        { type: 'verdict', title: 'What it looks for', badge: 'Not run here', tone: 'warn', summary: `${e.idea} Usual rule: ${e.rules}.` },
        {
          type: 'rows',
          title: 'What you can do instead',
          rows: [
            { title: `Read how ${e.name} works`, sub: 'Why it has worked, and when it struggles', action: `/learn ${e.id}` },
            { title: 'Find ready-made screens for it', sub: 'They run on Screener.in, which has years of accounts', action: `/screens ${e.tags[0]}` },
            { title: 'Pick stocks by P/E, market value or dividends', sub: 'In plain words, with price conditions beside them', action: '/find p/e below 15 dividend yield above 3%' },
            { title: `See the ${PRICE_RULES.length} strategies that run here`, sub: 'They use prices and volume only', action: '/strategies' },
          ],
        },
      ],
    },
    summary: `${headline}. Usual rule: ${e.rules}.`,
    sources: ['Strategy playbook'],
    pills: [`/learn ${e.id}`, `/screens ${e.tags[0]}`, '/strategies', '/find above 200 day near 52 week high'],
  };
}

function yearBlocks(rule: PriceRule, name: string, y: RuleYear | null): CardBlock[] {
  if (!y) return [{ type: 'note', text: 'The prices held do not go back far enough to test this rule over a year.' }];
  const months = fullMonths(y);
  const best = months.reduce((a, m) => (m.change > a.change ? m : a));
  const worst = months.reduce((a, m) => (m.change < a.change ? m : a));
  return [
    {
      type: 'viz',
      viz: 'multiline',
      height: 230,
      data: {
        t: y.dates,
        base: 100,
        yLabel: '₹100 became',
        xLabel: '',
        series: [
          { name, v: y.rule.map(r2), color: 'blue' },
          { name: 'All leading stocks', v: y.all.map(r2), color: 'saffron' },
          ...(y.nifty ? [{ name: 'Nifty 50', v: y.nifty.map(r2), color: 'green' }] : []),
        ],
      },
      caption: `₹100 in the rule, chosen again at each month end, ${yearSpan(y)}.`,
    },
    {
      type: 'kpis',
      items: [
        { label: 'This rule', value: pct(gain(y.rule)), sub: 'over the year' },
        { label: 'All leading stocks', value: pct(gain(y.all)), sub: 'in equal parts' },
        ...(y.nifty ? [{ label: 'Nifty 50', value: pct(gain(y.nifty)), sub: 'without dividends' }] : []),
        { label: 'Best month', value: pct(best.change), sub: monthName(best.to) },
        { label: 'Worst month', value: pct(worst.change), sub: monthName(worst.to) },
        { label: 'Replaced a month', value: `${y.replaced.toFixed(0)} of ${y.held.toFixed(0)}`, sub: 'each change has a cost' },
      ],
    },
    { type: 'note', text: `${y.held < rule.hold - 0.5 ? `Some months had fewer than ${rule.hold} stocks to choose, or none; with none the money waited. ` : ''}${YEAR_LIMITS}` },
  ];
}

/** Where the stock typed after a strategy's name stands in it. */
function placeOf(typed: string, rule: PriceRule, fits: RuleMatch[], ctx: RunContext): string | null {
  const { symbols, unknown } = stocksIn(typed, ctx);
  if (!symbols.length || unknown.length) return null;
  return symbols
    .map((sym) => {
      const at = fits.findIndex((m) => m.sv.sym === sym);
      if (at < 0) return `${sym} does not meet this rule.`;
      return `${sym} is number ${at + 1} of the ${fits.length} that qualify (${rule.show(fits[at].score)}), so it is ${at < rule.hold ? '' : 'not '}on the list.`;
    })
    .join(' ');
}

function ruleCard(rule: PriceRule, e: PlaybookEntry, rest: string, fallback: boolean, ctx: RunContext): CardPayload {
  const data = dataFor(ctx);
  const fits = matchesOn(rule, data);
  const picks = fits.slice(0, rule.hold);
  const year = ruleYear(rule, data);
  const day = niceDate(ctx.panel.asOf);
  const symbols = picks.map((m) => m.sv.sym);
  const limited = fits.length > picks.length;
  const headline = picks.length ? `${plural(picks.length, 'stock')} on ${day}: ${e.name}` : `No stock fits ${e.name} on ${day}`;
  const notes = [
    fallback && `No strategy was named, so this is ${e.name}. The others: ${PRICE_RULES.filter((r) => r !== rule).map((r) => r.id).join(', ')}.`,
    rest && (placeOf(rest, rule, fits, ctx) || (/^\d+ ?(?:y|yr|m|mo|d|w|year|month|week|day)s?$/i.test(rest) && year
      ? `"${rest}" was not used: the result below covers one year, ${yearSpan(year)}, as the rule also needs the prices before it.`
      : `"${rest}" was not used: this runs one strategy by name over all leading stocks. For conditions of your own, use /find.`)),
  ].filter((t): t is string => Boolean(t));
  return {
    card: {
      kicker: `Strategy · ${rule.id}`,
      accent: 'blue',
      headline,
      sub: year ? `Over the past year the rule made ${pct(gain(year.rule))}, all leading stocks ${pct(gain(year.all))}${year.nifty ? ` and the Nifty 50 ${pct(gain(year.nifty))}` : ''}` : undefined,
      blocks: [
        ...notes.map((text) => ({ type: 'note' as const, text })),
        { type: 'verdict', title: 'The rule', badge: `${data.views.length} stocks checked`, tone: 'blue', summary: rule.rule },
        ...(picks.length
          ? [{
              type: 'movers' as const,
              title: `${picks.length > LISTED ? `The first ${LISTED} of ${picks.length}` : 'The stocks'}, with the change over a month`,
              rows: picks.slice(0, LISTED).map((m) => {
                const s = snapOf(m.sv.sym, ctx)!;
                return monthRow(s, `${rule.show(m.score)} · 1 year ${pct(s.r1y)}`, ctx);
              }),
            }]
          : []),
        ...(picks.length ? [{ type: 'note' as const, text: `${alsoNote(symbols)} ${limited ? `They come first out of ${fits.length} that qualify.` : ''} The first figure under each name: ${rule.figure.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}.`.trim() }] : []),
        ...sectorSpread(symbols, ctx),
        ...yearBlocks(rule, e.name, year),
        { type: 'note', text: `When it struggles: ${e.struggles}` },
      ],
    },
    summary: `${headline}.${picks.length ? ` First: ${picks.slice(0, 5).map((m) => `${m.sv.sym} (${rule.show(m.score)})`).join(', ')}.` : ''} ${rule.rule}${year ? ` From ${yearSpan(year)} the rule made ${pct(gain(year.rule))}, all leading stocks ${pct(gain(year.all))}${year.nifty ? ` and the Nifty 50 ${pct(gain(year.nifty))}` : ''}, costs left out.` : ''}`,
    sources: [`NSE closes and volume (${ctx.panel.asOf})`, 'Strategy playbook'],
    pills: ['/strategies', `/learn ${e.id}`, ...(symbols[0] ? [`/ta ${symbols[0]}`] : []), '/find above 200 day near 52 week high', '/anomalies'],
    nothingToday: !picks.length,
  };
}

/** For a stock typed after /screen: which of the strategies pick it today. */
function stockInRulesCard(sym: string, ctx: RunContext): CardPayload {
  const data = dataFor(ctx);
  const places = PRICE_RULES.map((rule) => {
    const fits = matchesOn(rule, data);
    return { rule, place: fits.findIndex((m) => m.sv.sym === sym) + 1, of: fits.length, fits };
  });
  const inIt = places.filter((p) => p.place && p.place <= p.rule.hold);
  const day = niceDate(ctx.panel.asOf);
  if (!data.views.some((sv) => sv.sym === sym)) {
    return { error: `The strategies run over the ${data.views.length} leading NSE stocks, and ${sym} is not one of them.`, fix: `Try /anomalies ${sym} or /ta ${sym} for this stock, or /strategies for the list.` };
  }
  const headline = `${sym} is picked by ${inIt.length || 'none'} of the ${PRICE_RULES.length} strategies on ${day}`;
  return {
    card: {
      kicker: `${data.views.find((sv) => sv.sym === sym)!.name} · strategies`,
      accent: 'blue',
      headline,
      sub: '/screen runs a strategy over all leading stocks. For one stock, here is its place in each',
      blocks: [
        {
          type: 'table',
          headers: ['Strategy', 'Place', 'Figure', 'Picked'],
          rows: [...places].sort((a, b) => Number(inIt.includes(b)) - Number(inIt.includes(a))).map(({ rule, place, of, fits }) => {
            const picked = place > 0 && place <= rule.hold;
            return {
              cells: [entryOf(rule.id).name, place ? `${place} of ${of}` : 'does not fit', place ? rule.show(fits[place - 1].score) : '—', picked ? 'Yes' : 'No'],
              tones: ['', '', '', picked ? 'up' : 'muted'],
              action: `/screen ${rule.id}`,
            };
          }),
        },
        { type: 'note', text: 'A strategy picks the first 15 to 30 stocks that fit it. Being picked describes the price so far. It is not a forecast.' },
      ],
    },
    summary: `${headline}${inIt.length ? `: ${inIt.map((p) => entryOf(p.rule.id).name).join(', ')}` : ''}.`,
    sources: [`NSE closes and volume (${ctx.panel.asOf})`],
    pills: [`/ta ${sym}`, `/anomalies ${sym}`, '/strategies', '/screen momentum'],
    symbols: [sym],
  };
}

// ─── /strategies ────────────────────────────────────────────────────────────

const COLOURS = ['blue', 'green', 'pink'];

export async function strategiesCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  if (arg.trim()) return screenCard(arg, ctx);
  const data: RuleData = dataFor(ctx);
  const all: { rule: PriceRule; name: string; today: number; year: RuleYear | null }[] = [];
  for (const rule of PRICE_RULES) {
    all.push({ rule, name: entryOf(rule.id).name, today: Math.min(rule.hold, matchesOn(rule, data).length), year: ruleYear(rule, data) });
    await breathe();
  }
  const tested = all.flatMap((r) => (r.year ? [{ ...r, year: r.year, total: gain(r.year.rule) }] : [])).sort((a, b) => b.total - a.total);
  const day = niceDate(ctx.panel.asOf);
  const others = PLAYBOOK_ENTRIES.filter((e) => !RULE_BY_ID.has(e.id));
  const first = tested[0]?.year;
  const market = first ? gain(first.all) : 0;
  const ahead = tested.filter((r) => r.total > market).length;
  const headline = first
    ? `${ahead} of ${tested.length} price strategies did better than the leading stocks together over the past year`
    : `${PRICE_RULES.length} strategies run on prices here`;
  const blocks: CardBlock[] = [];
  if (first) {
    blocks.push(
      {
        type: 'viz',
        viz: 'divbars',
        height: 34 + tested.length * 24,
        data: { unit: '%', digits: 1, xLabel: 'Percentage points ahead of all leading stocks', legend: ['Ahead', 'Behind', ''], items: tested.map((r) => ({ label: r.rule.short || r.name, value: r4(r.total - market) })) },
        caption: `Return of each rule less the ${pct(market)} of all ${data.views.length} leading stocks in equal parts, ${yearSpan(first)}.`,
      },
      {
        type: 'viz',
        viz: 'multiline',
        height: 230,
        data: {
          t: first.dates,
          base: 100,
          yLabel: '₹100 became',
          xLabel: '',
          series: [...tested.slice(0, 3).map((r, i) => ({ name: r.name, v: r.year.rule.map(r2), color: COLOURS[i] })), { name: 'All leading stocks', v: first.all.map(r2), color: 'saffron' }],
        },
        caption: 'The path of the three that did best. They could not have been known a year ago.',
      },
    );
  }
  blocks.push(
    {
      type: 'table',
      title: 'How many stocks each picks now, its year and its worst month. Tap one to open it',
      headers: ['Strategy', 'Now', 'Year', 'Worst'],
      rows: (tested.length ? tested : all).map((r) => ({
        cells: [r.name, `${r.today}`, r.year ? pct(gain(r.year.rule)) : '—', r.year ? pct(Math.min(...fullMonths(r.year).map((m) => m.change))) : '—'],
        tones: ['', '', r.year ? toneOf(gain(r.year.rule)) : '', ''],
        action: `/screen ${r.rule.id}`,
      })),
    },
    { type: 'note', text: YEAR_LIMITS },
    {
      type: 'rows',
      title: `${others.length} more need years of company accounts or owners’ filings, which this site does not have`,
      rows: others.map((e) => ({ title: e.name, sub: e.rules, action: `/learn ${e.id}` })),
    },
  );
  return {
    card: {
      kicker: `${PLAYBOOK_ENTRIES.length} strategies · ${PRICE_RULES.length} run here`,
      accent: 'blue',
      headline,
      sub: first ? `${yearSpan(first)}. Best: ${tested[0].name} ${pct(tested[0].total)}. All leading stocks ${pct(market)}${first.nifty ? `, Nifty 50 ${pct(gain(first.nifty))}` : ''}` : `Stocks that fit each one on ${day} are below`,
      blocks,
    },
    summary: `${headline}.${first ? ` ${yearSpan(first)}: ${tested.slice(0, 3).map((r) => `${r.name} ${pct(r.total)}`).join(', ')}; all leading stocks ${pct(market)}. Costs are left out.` : ''} ${others.length} more need years of company accounts.`,
    sources: [`NSE closes and volume (${ctx.panel.asOf})`, 'Strategy playbook'],
    pills: [`/screen ${tested[0]?.rule.id || PRICE_RULES[0].id}`, '/screen lowvol', '/screen breakout', '/screens quality', '/find above 200 day near 52 week high'],
  };
}

// ─── /screens ───────────────────────────────────────────────────────────────

const SCREENS_SHOWN = 15;
const screenRow = (s: KnowledgeScreen) => ({ title: s.name, sub: s.query, badge: s.themes[0], badgeTone: 'violet', action: s.url });

export async function screensCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { screens, count: inAll } = await loadKnowledgeBank();
  if (!screens.length) return { error: 'The list of community screens did not load.', fix: 'Check the connection and try again.' };
  const query = arg.trim();
  const source = ['Public screens on Screener.in'];
  const limits = 'Most of these rules use years of company accounts, which this site does not hold, so they are for reading here. Tap one to open it on Screener.in.';
  if (!query) {
    const themes = [...new Set(screens.flatMap((s) => s.themes))].map((t) => ({ theme: t, n: screens.filter((s) => s.themes.includes(t)).length })).sort((a, b) => b.n - a.n);
    const headline = `${screens.length} different public stock screens, most often about ${themes[0].theme.toLowerCase()}`;
    return {
      card: {
        kicker: 'Community screens',
        accent: 'violet',
        headline,
        sub: `Out of ${inAll} saved on Screener.in: ${inAll - screens.length} repeat the rule of another. Type an idea to search them, such as /screens low debt dividend`,
        blocks: [
          {
            type: 'viz',
            viz: 'divbars',
            height: 34 + themes.length * 26,
            data: { unit: '', digits: 0, xLabel: 'Screens with this theme', legend: ['', '', ''], items: themes.map((t) => ({ label: t.theme, value: t.n, tone: 'blue' })) },
            caption: 'How many screens look for each idea. A screen can have several.',
          },
          { type: 'rows', title: 'Tap a theme', rows: themes.map((t) => ({ title: t.theme, value: `${t.n}`, action: `/screens ${t.theme.split('/')[0]}` })) },
          { type: 'note', text: limits },
        ],
      },
      summary: `${headline}. ${themes.map((t) => `${t.theme} ${t.n}`).join(', ')}.`,
      sources: source,
      pills: ['/screens low debt', '/screens dividend', '/screens piotroski', '/strategies'],
    };
  }
  const { hits, all, unknown } = findScreens(screens, query);
  const [sym] = hits.length ? [] : stocksIn(query, ctx).symbols;
  if (sym) return { error: `${sym} is a stock, and these are screens that other people saved on Screener.in.`, fix: `Type /screen ${sym} for the strategies that pick it, or /anomalies ${sym} for what stands out in it.` };
  if (!hits.length) return { error: `No community screen mentions "${query}".`, fix: 'Try an idea such as /screens low debt, /screens dividend, /screens roce or /screens promoter.' };
  const about = query.split(/\s+/).filter((w) => !unknown.includes(w.toLowerCase())).join(' ');
  const headline = all ? `${plural(hits.length, 'community screen')} about ${about}` : `No screen has all of those words. ${hits.length} ${hits.length === 1 ? 'has' : 'have'} the most of them`;
  return {
    card: {
      kicker: `Community screens · ${hits.length} of ${screens.length}`,
      accent: 'violet',
      headline,
      sub: hits.length > SCREENS_SHOWN ? `The closest ${SCREENS_SHOWN} are below` : undefined,
      blocks: [
        ...(unknown.length ? [{ type: 'note' as const, text: `No screen mentions ${unknown.map((w) => `"${w}"`).join(', ')}, so that was left out.` }] : []),
        { type: 'rows', title: 'Their rules', rows: hits.slice(0, SCREENS_SHOWN).map(screenRow) },
        { type: 'note', text: limits },
      ],
    },
    summary: `${headline}. First: ${hits.slice(0, 3).map((s) => `${s.name} (${s.query})`).join('; ')}.`,
    sources: source,
    pills: ['/screens', '/screens low debt', '/screens dividend', '/strategies', '/find above 200 day near 52 week high'],
  };
}

