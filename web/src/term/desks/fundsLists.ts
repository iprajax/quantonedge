/** Many mutual funds at once: the NAV list, kinds of fund, fund houses, and one kind ranked by return or by risk. */
import { outsideCallsAllowed } from '../../core/marketRefresher';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, pct, r2, r4, toneOf } from '../format';
import { count, niceDate, note, plural } from '../kit';
import { annualizedVol, dailyReturns, maxDrawdown } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { daysEarlier, findSchemes, houseOf, inTurns, kindOf, kindTyped, loadNavs, monthsEarlier, onOrBefore, schemesOf, usualDay, type FundGroup, type Navs, type Scheme } from './fundsNav';
import { schemeTable } from './fundsSchemes';
import { chart, unread } from './fundsShared';

const SOURCE = 'AMFI daily NAV list';
const GROUP_COLOUR: Record<FundGroup, string> = { Equity: 'blue', Debt: 'green', Hybrid: 'violet', 'Index and ETF': 'saffron', Other: 'muted' };
const WHAT_IS_COUNTED = 'Counted: direct growth plans in AMFI\'s daily list, one per scheme. The list does not give the kind, so it is read from the name. Most ETFs are missing because they have no direct plan.';

/** Past NAVs are fetched fund by fund, so a list longer than this is narrowed first. */
const MOST = 60;

/** A kind with too many funds to rank opens as a list. */
const openKind = (kind: string, n: number) => `/${n <= MOST ? 'mfrank' : 'mfcat'} ${kind.toLowerCase()}`;

/** A kind as the words of a sentence: "small cap funds". */
const FUNDS_OF: Record<string, string> = {
  'Fund of funds, overseas': 'overseas funds and funds of funds',
  'Fixed term, closed series': 'fixed-term and closed series funds',
  'Retirement, children, life cycle': "retirement, children's and life cycle funds",
  'Value, contra': 'value and contra funds',
  ETF: 'ETFs',
};
const fundsOf = (kind: string) => FUNDS_OF[kind] ?? `${kind.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} funds`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

const tally = <K extends string>(list: Scheme[], key: (s: Scheme) => K): [K, number][] => {
  const n = new Map<K, number>();
  for (const s of list) n.set(key(s), (n.get(key(s)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
};

const payload = (card: NonNullable<CardPayload['card']>, pills: string[], date: string): CardPayload => ({
  card,
  summary: [card.headline, card.sub].filter(Boolean).join('. ').replace(/([.?])\. /, '$1 '),
  sources: [SOURCE],
  pills,
  _dataDate: date,
});

/** "equity", "debt", "hybrid", "index", "etf" as a group, a kind such as "small cap", or nothing. */
function readKind(arg: string): { group: FundGroup | null; kind: string | null; unknown: string } {
  const word = arg.trim().toLowerCase().replace(/\b(?:funds?|schemes?|all)\b/g, '').trim();
  const group = ({ equity: 'Equity', debt: 'Debt', bond: 'Debt', hybrid: 'Hybrid', index: 'Index and ETF', etf: 'Index and ETF', etfs: 'Index and ETF' } as Record<string, FundGroup>)[word] ?? null;
  const kind = group ? null : kindTyped(word);
  return { group, kind, unknown: word && !group && !kind ? word : '' };
}

// ─── NAV list ───────────────────────────────────────────────────────────────

function navList(arg: string, ctx: RunContext): CardPayload {
  const all = schemesOf(ctx.feeds);
  const day = usualDay(all);
  const byCode = /\b\d{5,6}\b/.exec(arg)?.[0];
  const found = findSchemes(arg, ctx.feeds);
  const hits = byCode ? all.filter((s) => s.code === byCode) : found.hits;
  const only = byCode ? hits[0] ?? null : found.only;
  const open = (s: Scheme) => `/fund ${s.name}`;
  if (!hits.length) {
    const typed = arg.trim();
    const near = byCode ? [] : found.near.slice(0, 10);
    const kinds = tally(all, (s) => kindOf(s).kind).slice(0, 10);
    return payload(
      {
        kicker: 'Mutual fund NAVs · AMFI',
        accent: 'blue',
        headline: typed ? `No direct growth plan matches "${typed}"` : `NAVs of ${count(all.length)} direct growth plans, most for ${niceDate(day)}`,
        sub: typed ? 'Regular plans, payout plans and most ETFs are not in this list.' : 'Type part of a fund\'s name after /amfi, such as /amfi parag parikh flexi cap.',
        tone: typed ? 'warn' : '',
        blocks: near.length
          ? [schemeTable('Funds with most of these words', near, open)]
          : typed
            ? []
            : [{ type: 'table', title: `${kinds.length} largest kinds of fund`, headers: ['Kind', 'Funds'], rows: kinds.map(([k, n]) => ({ cells: [k, count(n)], action: openKind(k, n) })) }],
      },
      /\betfs?\b/i.test(typed) ? [`/etfs ${typed.replace(/\betfs?\b/i, '').trim()}`.trim(), '/etfs', '/mfcat'] : ['/amfi parag parikh', '/amfi hdfc mid cap', '/mfcat'],
      day,
    );
  }
  const shown = hits.slice(0, 15);
  return payload(
    {
      kicker: 'Mutual fund NAVs · AMFI · direct growth plans',
      accent: 'blue',
      headline: only ? `${only.name}: NAV ${inr(only.nav)} on ${niceDate(only.date)}` : `${plural(hits.length, 'fund')} ${hits.length === 1 ? 'matches' : 'match'} "${arg.trim()}"`,
      sub: only ? `Scheme ${only.code}${hits.length > 1 ? `. ${plural(hits.length - 1, 'other fund')} also ${hits.length === 2 ? 'has' : 'have'} these words` : ''}.` : `NAVs of ${niceDate(usualDay(hits))}. Tap a fund for its returns.`,
      tone: '',
      blocks: [
        schemeTable(hits.length > shown.length ? `${shown.length} of ${count(hits.length)}, closest names first` : 'From AMFI\'s list', shown, open, only?.code),
        note('NAV is the price of one unit. A higher NAV does not mean a dearer or a better fund: compare returns instead.'),
        ...unread(found.strange.filter((w) => w !== 'regular')),
        ...(found.strange.includes('regular') ? [note('Only direct plans are in this list. A regular plan of the same fund charges more, so its NAV is lower.')] : []),
      ],
    },
    only ? [open(only), `/mfroll ${only.name}`, `/sipreal ${only.name} 10000 5y`] : hits.slice(0, 3).map(open),
    day,
  );
}

// ─── Kinds and houses ───────────────────────────────────────────────────────

function kindsCard(arg: string, ctx: RunContext): CardPayload {
  const { group, kind, unknown } = readKind(arg);
  const all = schemesOf(ctx.feeds);
  const list = group ? all.filter((s) => kindOf(s).group === group) : all;
  const kinds = tally(list, (s) => kindOf(s).kind);
  const groups = tally(all, (s) => kindOf(s).group);
  const day = usualDay(all);
  const of = (k: string) => kindOf(list.find((s) => kindOf(s).kind === k)!).group;
  if (kind) {
    const own = all.filter((s) => kindOf(s).kind === kind).sort((a, b) => a.name.localeCompare(b.name));
    return payload(
      {
        kicker: `${capital(fundsOf(kind))} · AMFI list of ${niceDate(day)}`,
        accent: 'blue',
        headline: `${count(own.length)} ${fundsOf(kind)}, of ${count(all.length)} mutual funds in all`,
        sub: `${own.length <= MOST ? `Use /mfrank ${kind.toLowerCase()} to rank them by return. ` : ''}Tap a fund for its own returns.`,
        tone: '',
        blocks: [schemeTable(own.length > 20 ? `20 of ${count(own.length)}, in alphabetical order` : 'All of them', own.slice(0, 20), (s) => `/fund ${s.name}`), note(WHAT_IS_COUNTED)],
      },
      [`/mfrank ${kind.toLowerCase()}`, `/mfrisk ${kind.toLowerCase()}`, `/amcmap ${kind.toLowerCase()}`, '/mfcat'],
      day,
    );
  }
  return payload(
    {
      kicker: `Mutual funds by kind · AMFI list of ${niceDate(day)}`,
      accent: 'blue',
      headline: `${count(list.length)} ${group ? `${group.toLowerCase().replace('etf', 'ETF')} funds` : 'mutual funds'} in ${plural(kinds.length, 'kind')}; the largest kind is ${fundsOf(kinds[0][0])} with ${count(kinds[0][1])}`,
      sub: 'Tap a kind to rank its funds by one-year return.',
      tone: '',
      blocks: [
        ...(group ? [] : [chart('donut', 208, { centre: count(all.length), centreLabel: 'funds', nameLabel: 'Group', valueLabel: 'Funds', items: groups.map(([label, value]) => ({ label, value, color: GROUP_COLOUR[label] })) }, 'Direct growth plans by broad group.')]),
        chart('rankbars', 60 + 22 * Math.min(12, kinds.length), { unit: '', digits: 0, yLabel: 'Kind', xLabel: 'Funds', items: kinds.slice(0, 12).map(([label, value], i) => ({ rank: i + 1, label: label.split(',')[0], value, color: GROUP_COLOUR[of(label)] })) }, kinds.length > 12 ? `The 12 largest of ${kinds.length} kinds.` : 'Every kind in this group.'),
        { type: 'table', title: 'Every kind', headers: ['Kind', 'Group', 'Funds'], rows: kinds.map(([k, n]) => ({ cells: [k, of(k), count(n)], action: openKind(k, n) })) },
        note(`${WHAT_IS_COUNTED} Typical returns of a whole kind are not held here.`),
        ...unread(unknown ? [unknown] : []),
      ],
    },
    ['/mfrank flexi cap', '/mfcat equity', '/mfcat debt', '/amcmap'],
    day,
  );
}

const houseKey = (s: Scheme) => houseOf(s).toLowerCase().replace(/\s/g, '').replace('templeton', 'franklin');

/** The fund house typed first, such as "aditya birla equity", and the words after it. */
function houseTyped(arg: string, all: Scheme[]): { house: string | null; rest: string } {
  const keys = [...new Set(all.map(houseKey))];
  const words = arg.toLowerCase().replace(/\b(?:mutual|funds?|amc|houses?)\b/g, ' ').split(/\s+/).filter(Boolean);
  for (let n = words.length; n > 0; n--) {
    const typed = words.slice(0, n).join('');
    const house = typed.length > 2 && keys.find((k) => k.startsWith(typed));
    if (house) return { house, rest: words.slice(n).join(' ') };
  }
  return { house: null, rest: arg };
}

function housesCard(arg: string, ctx: RunContext): CardPayload {
  const all = schemesOf(ctx.feeds);
  const { house, rest } = houseTyped(arg, all);
  const { group, kind, unknown } = readKind(rest);
  const list = all.filter((s) => (group ? kindOf(s).group === group : kind ? kindOf(s).kind === kind : true));
  const day = usualDay(all);
  const labels = new Map<string, string>();
  for (const s of all) labels.set(houseKey(s), labels.get(houseKey(s)) ?? houseOf(s));
  const houses = tally(list, houseKey).map(([k, n]) => {
    const own = list.filter((s) => houseKey(s) === k);
    return { key: k, label: labels.get(k)!, n, split: tally(own, (s): string => (group ? kindOf(s).kind : kindOf(s).group)), kinds: new Set(own.map((s) => kindOf(s).kind)).size };
  });
  const only = kind && house ? list.filter((s) => houseKey(s) === house) : [];
  if (only.length)
    return payload(
      {
        kicker: `Fund houses · AMFI list of ${niceDate(day)}`,
        accent: 'blue',
        headline: `${labels.get(house!)} runs ${only.length === 1 ? `one of the ${fundsOf(kind!)}: ${only[0].name}` : `${count(only.length)} ${fundsOf(kind!)}`}`,
        sub: `${plural(houses.length, 'fund house')} run${houses.length === 1 ? 's' : ''} this kind, ${count(list.length)} funds in all.`,
        tone: '',
        blocks: [schemeTable(only.length > 20 ? `20 of ${count(only.length)}, in alphabetical order` : 'NAV now', [...only].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20), (s) => `/fund ${s.name}`), note(WHAT_IS_COUNTED), ...unread(unknown ? [unknown] : [])],
      },
      [`/fund ${only[0].name}`, `/amcmap ${kind!.toLowerCase()}`, `/amcmap ${labels.get(house!)}`, '/mfcat'],
      day,
    );
  const none = house && !list.some((s) => houseKey(s) === house) ? [note(`${labels.get(house)} has none of these.`)] : [];
  if (kind && houses[0].n === 1)
    return payload(
      {
        kicker: `Fund houses · AMFI list of ${niceDate(day)}`,
        accent: 'blue',
        headline: `${count(houses.length)} fund houses run ${fundsOf(kind)}, one each`,
        sub: `Use /mfrank ${kind.toLowerCase()} to rank them by return.`,
        tone: '',
        blocks: [schemeTable(list.length > 20 ? `20 of ${count(list.length)}, in alphabetical order` : 'All of them', [...list].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20), (s) => `/fund ${s.name}`), ...none, note(WHAT_IS_COUNTED)],
      },
      [`/mfrank ${kind.toLowerCase()}`, '/amcmap equity', '/mfcat'],
      day,
    );
  const top5 = houses.slice(0, 5).reduce((a, h) => a + h.n, 0);
  const what = group ? `${group.toLowerCase().replace('etf', 'ETF')} funds` : kind ? fundsOf(kind) : 'funds';
  const rank = houses.findIndex((h) => h.key === house);
  const own = houses[rank];
  const rows = own && rank >= 20 ? [...houses.slice(0, 19), own] : houses.slice(0, 20);
  return payload(
    {
      kicker: `Fund houses · AMFI list of ${niceDate(day)}`,
      accent: 'blue',
      headline: own ? `${own.label} runs ${count(own.n)} of ${count(list.length)} ${what}, number ${rank + 1} of ${houses.length} fund houses` : `${houses[0].label} runs the most ${what}: ${count(houses[0].n)} of ${count(list.length)}`,
      sub: own ? `By kind: ${own.split.map(([g, n]) => `${g} ${n}`).join(', ')}. ${rank ? `${houses[0].label} runs the most, ${count(houses[0].n)}` : `Next is ${houses[1]?.label ?? 'no other'}${houses[1] ? `, ${count(houses[1].n)}` : ''}`}.` : `${plural(houses.length, 'fund house')} in all. The largest five run ${level((top5 / list.length) * 100, 0)} of them.`,
      tone: '',
      blocks: [
        chart('rankbars', 60 + 22 * Math.min(14, houses.length), { unit: '', digits: 0, yLabel: 'Fund house', xLabel: 'Funds', items: houses.slice(0, 14).map((h, i) => ({ rank: i + 1, label: h.label.replace('Aditya Birla Sun Life', 'Aditya Birla'), value: h.n, note: h.split.slice(0, 5).map(([g, n]) => `${g} ${n}`).join(' · ') })) }, houses.length > 14 ? `The 14 largest of ${houses.length}. Tap a bar for the split.` : 'Tap a bar for the split.'),
        { type: 'table', title: houses.length > 20 ? `20 of ${houses.length} fund houses` : 'Fund houses', headers: ['House', 'Funds', 'Mostly', 'Kinds'], rows: rows.map((h) => ({ cells: [h.label, count(h.n), `${h.split[0][0]} ${h.split[0][1]}`, String(h.kinds)], action: `/amfi ${h.label}`, highlight: h === own })) },
        note(`${WHAT_IS_COUNTED} This counts funds, not money managed or how well they did.`),
        ...none,
        ...unread(unknown ? [unknown] : []),
      ],
    },
    ['/amcmap equity', '/amcmap debt', '/mfcat', '/mfrank flexi cap'],
    day,
  );
}

// ─── Ranking one kind ───────────────────────────────────────────────────────

interface Chosen {
  title: string;
  list: Scheme[];
  strange: string[];
  /** How many funds match, when only the closest of them are compared. */
  matched: number;
}

/** "liquid" is in the names of 90 funds and only the 14 with the least else in their names are compared: the card says so. */
const closestOf = ({ list, matched }: Chosen, words: string): CardBlock[] =>
  matched > list.length ? [note(`${count(matched)} funds have "${words}" in their names. Up to ${MOST} can be compared at once, so these are the ${count(list.length)} whose names are closest to it. Add a word, such as a fund house, to compare others.`)] : [];
/** The whole years typed, and the text without them. */
const YEARS = /\b(\d{1,2})\s*(?:y|yrs?|years?)\b/i;

function chooseKind(id: string, words: string, ctx: RunContext): Chosen | { none: CardPayload } {
  const all = schemesOf(ctx.feeds);
  const kind = kindTyped(words);
  const found = findSchemes(words, ctx.feeds);
  const list = kind ? all.filter((s) => kindOf(s).kind === kind) : found.hits.length > MOST ? found.exact : found.hits;
  const title = kind ? fundsOf(kind) : `funds named "${words.trim()}"`;
  if (words.trim() && list.length > 1 && list.length <= MOST) return { title, list, strange: kind ? [] : found.strange, matched: kind ? list.length : found.hits.length };
  const equity = new Set(all.filter((s) => kindOf(s).group === 'Equity').map((s) => kindOf(s).kind));
  const kinds = tally(all, (s) => kindOf(s).kind).filter(([, n]) => n <= MOST).sort(([a], [b]) => Number(equity.has(b)) - Number(equity.has(a)));
  const headline = !words.trim() ? 'Which kind of fund?' : list.length > MOST ? `${count(list.length)} ${kind ? `${title}:` : `funds match "${words.trim()}":`} too many to compare at once` : list.length ? `Only one fund matches "${words.trim()}"` : `No kind of fund matches "${words.trim()}"`;
  const sub = list.length > MOST ? `The past NAVs of up to ${MOST} funds can be fetched. Add a word, such as /${id} nifty 50 index or /${id} healthcare.` : `Type a kind, such as /${id} small cap, or words from the funds' names, such as /${id} healthcare.`;
  return {
    none: payload(
      { kicker: 'Mutual funds by kind', accent: 'blue', headline, sub, tone: words.trim() ? 'warn' : '', blocks: [{ type: 'table', title: '12 kinds of fund (tap one)', headers: ['Kind', 'Funds'], rows: kinds.slice(0, 12).map(([k, n]) => ({ cells: [k, count(n)], action: `/${id} ${k.toLowerCase()}` })) }] },
      [`/${id} flexi cap`, `/${id} small cap`, `/${id} elss`, ...(list.length === 1 ? [`/fund ${list[0].name}`] : []), '/mfcat'],
      usualDay(all),
    ),
  };
}

/** The list itself, when the past NAVs that a ranking needs cannot be had. */
function unranked(id: string, arg: string, chosen: Chosen, needs: string, ctx: RunContext): CardPayload {
  const { title, list } = chosen;
  const off = !outsideCallsAllowed();
  const day = usualDay(list);
  return payload(
    {
      kicker: capital(title),
      accent: 'saffron',
      headline: `${needs} of ${count(list.length)} ${title} ${off ? 'are switched off' : 'did not load'}`,
      sub: `They come from past NAVs at mfapi.in, ${off ? 'and outside services are off. Type /web on to allow them' : 'which did not answer. Try again in a moment'}. The site itself holds only the latest NAV.`,
      tone: 'warn',
      blocks: [schemeTable(list.length > 15 ? `15 of ${count(list.length)} funds, NAVs of ${niceDate(day)}` : `NAVs of ${niceDate(day)}`, list.slice(0, 15), (s) => `/fund ${s.name}`), ...closestOf(chosen, arg.replace(YEARS, ' ').trim())],
    },
    [`/${id} ${arg}`.trim(), ...(off ? ['/web on'] : []), '/mfcat'],
    day,
  );
}

/** "ITI" from "ITI Flexi Cap Fund" when every fund in the list is a flexi cap one. */
function shorter(list: Scheme[]): (s: Scheme) => string {
  const words = list.map((s) => s.name.split(/\s+/));
  const shared = new Set(words[0].map((w) => w.toLowerCase()).filter((w) => words.filter((ws) => ws.some((x) => x.toLowerCase() === w)).length > list.length * 0.8));
  return (s) => s.name.split(/\s+/).filter((w) => !shared.has(w.toLowerCase()) && !/^(?:-|plan)$/i.test(w)).join(' ').replace(/\s*(?:&|\band)$/i, '') || s.name;
}

const live = (p: CardPayload): CardPayload => ({ ...p, sources: ['mfapi.in (AMFI NAV history)', SOURCE], _liveSync: true });

/** What was left out of a comparison, in one sentence. */
function leftOut(list: Scheme[], young: number, failed: number, years: number, split = 0): CardBlock[] {
  const parts = [young ? `${plural(young, 'fund')} ${young === 1 ? 'is' : 'are'} younger than ${plural(years, 'year')}` : '', split ? `the units of ${split} were split or merged in that time` : '', failed ? `the NAVs of ${failed} did not load` : ''].filter(Boolean);
  return parts.length ? [note(`Left out of ${count(list.length)}: ${parts.join(', and ')}.`)] : [];
}

async function rankCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const years = Number(YEARS.exec(arg)?.[1] ?? 1) || 1;
  const words = arg.replace(YEARS, ' ').trim();
  const chosen = chooseKind('mfrank', words, ctx);
  if ('none' in chosen) return chosen.none;
  const { list, title } = chosen;
  const then = (s: Scheme) => monthsEarlier(s.date, 12 * years);
  const old = await inTurns(list, 8, (s) => loadNavs(s.code, null, daysEarlier(then(s), 9), daysEarlier(then(s), 0)));
  const failed = old.filter((h) => !h).length;
  const all = list.flatMap((s, i) => {
    const h = old[i];
    const at = h && onOrBefore(h.dates, then(s));
    if (!h || at == null) return [];
    const was = h.nav[at];
    return [{ s, was, day: h.dates[at], yearly: ((s.nav / was) ** (1 / years) - 1) * 100 }];
  }).sort((a, b) => b.yearly - a.yearly);
  // A unit that was split in between looks like a crash or a leap. The whole history shows it, and then the two NAVs cannot be compared.
  const odd = all.filter((r) => r.s.nav / r.was < 0.6 || r.s.nav / r.was > 2.5);
  const whole = await inTurns(odd, 8, (r) => loadNavs(r.s.code, r.s));
  const split = odd.filter((r, i) => whole[i]?.dates.length && whole[i]!.dates[0] > then(r.s));
  const rows = all.filter((r) => !split.includes(r));
  if (rows.length < 2) return unranked('mfrank', arg, chosen, failed ? 'The returns' : `The ${plural(years, 'year')} returns`, ctx);
  const mid = [...rows].map((r) => r.yearly).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const name = shorter(list);
  const day = usualDay(list);
  const span = years === 1 ? 'over one year' : `a year over ${years} years`;
  const marked = rows.map((r, i) => ({ ...r, rank: i + 1 }));
  const shown = marked.length > 14 ? [...marked.slice(0, 9), ...marked.slice(-5)] : marked;
  return live(
    payload(
      {
        kicker: `${capital(title)} · return ${years === 1 ? 'over one year' : `over ${years} years`} to ${niceDate(day)}`,
        accent: 'green',
        headline: `${rows[0].s.name} leads ${count(rows.length)} ${title}: ${pct(rows[0].yearly)} ${span}`,
        sub: `The middle fund made ${pct(mid)} and the last, ${rows[rows.length - 1].s.name}, ${pct(rows[rows.length - 1].yearly)}.`,
        tone: '',
        blocks: [
          chart('rankbars', 64 + 20 * shown.length, { unit: '%', digits: 1, yLabel: 'Fund', xLabel: years === 1 ? 'Change over one year (%)' : `Change a year over ${years} years (%)`, ref: { value: r4(mid), label: `Middle ${pct(mid)}` }, items: shown.map((r) => ({ rank: r.rank, label: name(r.s), value: r4(r.yearly), hl: r.rank === 1, note: `${r.s.name}: ${inr(r.was)} on ${niceDate(r.day)}, ${inr(r.s.nav)} on ${niceDate(r.s.date)}` })) }, marked.length > 14 ? `The first 9 and last 5 of ${rows.length}. Tap a bar for the NAVs.` : 'Tap a bar for the NAVs.'),
          { type: 'table', title: rows.length > 15 ? `First 15 of ${rows.length}` : 'All of them', headers: ['Fund', 'NAV then', 'NAV now', years === 1 ? '1 year' : 'A year'], rows: marked.slice(0, 15).map((r) => ({ cells: [`${r.rank}. ${name(r.s)}`, inr(r.was), inr(r.s.nav), pct(r.yearly)], tones: ['', '', '', toneOf(r.yearly)], action: `/fund ${r.s.name}` })) },
          ...closestOf(chosen, words),
          ...leftOut(list, list.length - all.length - failed, failed, years, split.length),
          note('A rank over one period often changes in the next. See how steady a fund was with /mfroll and its name.'),
          ...unread(chosen.strange),
        ],
      },
      [`/mfrank ${words} ${years === 1 ? '3y' : '1y'}`, `/mfrisk ${words}`, `/mfroll ${rows[0].s.name}`, '/mfcat'],
      day,
    ),
  );
}

async function riskCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const words = arg.replace(YEARS, ' ').trim();
  const chosen = chooseKind('mfrisk', words, ctx);
  if ('none' in chosen) return chosen.none;
  const { list, title } = chosen;
  const histories = await inTurns(list, 8, (s) => loadNavs(s.code, s, daysEarlier(monthsEarlier(s.date, 12), 9)));
  const failed = histories.filter((h) => !h).length;
  const figures = (h: Navs, s: Scheme) => {
    const at = onOrBefore(h.dates, monthsEarlier(s.date, 12));
    const year = at == null ? [] : h.nav.slice(at);
    return year.length < 200 ? [] : [{ s, ret: (year[year.length - 1] / year[0] - 1) * 100, vol: annualizedVol(dailyReturns(year)), fall: maxDrawdown(year) }];
  };
  const rows = list.flatMap((s, i) => (histories[i] ? figures(histories[i]!, s) : []));
  if (rows.length < 2) return unranked('mfrisk', arg, chosen, 'The past NAVs', ctx);
  const byFall = [...rows].sort((a, b) => b.fall - a.fall);
  const calm = rows.reduce((a, b) => (b.vol < a.vol ? b : a));
  const best = rows.reduce((a, b) => (b.ret > a.ret ? b : a));
  const middle = (k: 'ret' | 'vol') => rows.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const [midRet, midVol] = [middle('ret'), middle('vol')];
  const both = rows.filter((r) => r.ret > midRet && r.vol < midVol).sort((a, b) => b.ret - a.ret);
  const name = shorter(list);
  const day = usualDay(list);
  const swing = (v: number) => level(v, v < 1 ? 2 : 1);
  const shown = byFall.length > 12 ? [...byFall.slice(0, 7), ...byFall.slice(-5)] : byFall;
  return live(
    payload(
      {
        kicker: `${capital(title)} · return and risk over one year to ${niceDate(day)}`,
        accent: 'blue',
        headline: `${calm.s.name} moved the least of ${count(rows.length)} ${title}: ${swing(calm.vol)} a year, for a return of ${pct(calm.ret)}`,
        sub: `The highest return was ${best.s.name}'s ${pct(best.ret)}, with swings of ${swing(best.vol)}. ${plural(both.length, 'fund')} made more than the middle fund with smaller swings.`,
        tone: '',
        blocks: [
          chart('scatter', 270, { xLabel: 'Swings of the NAV, % a year', yLabel: 'Return over one year (%)', xShort: 'Swings', yShort: 'Return', xUnit: '%', yUnit: '%', xZero: false, refs: [{ axis: 'x', value: r2(midVol), label: 'Middle' }, { axis: 'y', value: r2(midRet), label: 'Middle' }], points: rows.map((r) => ({ label: name(r.s), x: r2(r.vol), y: r2(r.ret), color: both.includes(r) ? 'green' : 'blue', note: `Deepest fall ${pct(r.fall)}` })) }, 'Each dot is a fund. Higher is more return, further left is smaller swings. Green: more return than the middle fund, with smaller swings.'),
          // An overnight fund never falls, so there is nothing to rank.
          ...(byFall[byFall.length - 1].fall > -0.05 ? [] : [chart('rankbars', 64 + 20 * shown.length, { unit: '%', digits: 1, yLabel: 'Fund', xLabel: 'Deepest fall from a high (%)', items: shown.map((r) => ({ rank: byFall.indexOf(r) + 1, label: name(r.s), value: r4(r.fall), hl: r === byFall[0], note: `Return ${pct(r.ret)}, swings ${swing(r.vol)}` })) }, `The deepest fall of each fund's NAV during the year, smallest first${byFall.length > 12 ? `: the first 7 and last 5 of ${byFall.length}` : ''}.`)]),
          { type: 'table', title: both.length ? 'More return than the middle fund, smaller swings' : 'Smallest swings', headers: ['Fund', 'Return', 'Swings', 'Deepest fall'], rows: (both.length ? both : [...rows].sort((a, b) => a.vol - b.vol)).slice(0, 10).map((r) => ({ cells: [name(r.s), pct(r.ret), swing(r.vol), pct(r.fall)], tones: ['', toneOf(r.ret), '', toneOf(r.fall)], action: `/mfdd ${r.s.name}` })) },
          ...closestOf(chosen, words),
          ...leftOut(list, list.length - rows.length - failed, failed, 1),
          note('"Swings" is volatility: how far the NAV usually strays in a year, from its daily changes. One year is short, and a calm year can hide risk.'),
          ...unread(chosen.strange),
        ],
      },
      [`/mfrank ${words}`, `/mfroll ${best.s.name}`, `/mfdd ${best.s.name}`, '/mfcat'],
      day,
    ),
  );
}

export async function fundListCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (!['amfi', 'mfcat', 'amcmap', 'mfrank', 'mfrisk'].includes(id)) return null;
  if (!ctx.feeds.amfiTop.length) return { error: 'The mutual fund list did not load.', fix: 'Try /sync, or come back in a minute.' };
  return id === 'amfi' ? navList(arg, ctx) : id === 'mfcat' ? kindsCard(arg, ctx) : id === 'amcmap' ? housesCard(arg, ctx) : id === 'mfrank' ? rankCard(arg, ctx) : riskCard(arg, ctx);
}
