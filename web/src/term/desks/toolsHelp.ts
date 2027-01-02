/** Cards about the site itself: what can be typed, what is stored in this browser and how old it is, the playbook, and headlines on a topic. */
import { CPU_MODEL_PRESET, DEFAULT_MODEL_PRESET, DESKTOP_MODEL_PRESET, MODEL_PRESET_LIST, MODEL_PRESETS, type ModelPresetId } from '../../ai/litertEngine';
import { allDeals } from '../../core/deals';
import { formatIstTimestamp, formatNewsTime, latestTradingDayIst, measureDynamicFreshness, PRICES_ARRIVE } from '../../core/marketRefresher';
import { parseIsoMs } from '../../state/provenanceState';
import { PLAYBOOK_ENTRIES, searchPlaybook, type PlaybookEntry } from '../../core/playbook';
import { getLoadedShardCount, coreSymbols } from '../../core/universeLoader';
import type { CardBlock, CardPayload, CardRow, CommandMeta, FamilyMeta, TableRow } from '../../types';
import { commandChoice, commandList, suggestCommands } from '../commandList';
import { count, niceDate, plural } from '../kit';
import type { RunContext } from '../terminalEngine';
import { schemesOf } from './fundsNav';


// ─── Commands ───────────────────────────────────────────────────────────────

interface Group {
  title: string;
  commands: CommandMeta[];
}

function groupsOf(ctx: RunContext): Group[] {
  const by = new Map<string, CommandMeta[]>();
  for (const c of commandList(ctx.catalog)) by.set(c.groupTitle, [...(by.get(c.groupTitle) || []), c]);
  const groups = [...by.entries()].map(([title, commands]) => ({ title, commands })).sort((a, b) => b.commands.length - a.commands.length);
  const few = groups.filter((g) => g.commands.length < 3);
  return [...groups.filter((g) => !few.includes(g)), ...(few.length ? [{ title: 'Other', commands: few.flatMap((g) => g.commands) }] : [])];
}

/** One row per command: tapping runs its example, or explains it when it needs the person's own words. */
function commandRow(c: CommandMeta): TableRow {
  const pick = commandChoice(c);
  return { cells: [c.usage, c.help], tones: ['blue', ''], action: 'run' in pick ? pick.run : `/help ${c.id}` };
}
const commandTable = (title: string, commands: CommandMeta[]): CardBlock => ({ type: 'table', title, headers: ['Type this', 'It shows'], rows: commands.map(commandRow) });

const HELP_SOURCE = ['The list of commands on this site'];
const TAP = 'Tap a row to run its example. Put your own stock, amount or dates in place of the ones shown';

function helpCard(arg: string, ctx: RunContext): CardPayload {
  const groups = groupsOf(ctx);
  const all = groups.flatMap((g) => g.commands);
  const q = arg.trim().replace(/^\//, '').toLowerCase();
  if (!q) {
    const start: CardRow[] = ['/pulse', '/quote SBIN', '/compare RELIANCE HDFCBANK', '/sip SBIN', '/learn'].flatMap((cmd) => {
      const c = all.find((x) => x.id === cmd.slice(1).split(' ')[0]);
      return c ? [{ title: cmd, sub: c.help, action: cmd }] : [];
    });
    return {
      card: {
        kicker: 'Help',
        accent: 'blue',
        headline: `${plural(all.length, 'command')} in ${groups.length} groups`,
        sub: 'Ask in plain words, or type / and a command. Tap a group to see everything in it',
        blocks: [
          { type: 'rows', title: 'Good ones to start with', rows: start },
          {
            type: 'table',
            title: 'All groups',
            headers: ['Group', 'Commands', 'For example'],
            rows: groups.map((g) => ({ cells: [g.title, `${g.commands.length}`, g.commands.slice(0, 3).map((c) => `/${c.id}`).join(', ')], action: `/help ${g.title.toLowerCase()}` })),
          },
          { type: 'note', text: 'Type a word after the command to search, as in /help dividend, or a command to have it explained, as in /help breakeven. /deskindex lists every command on one card.' },
        ],
      },
      summary: `${plural(all.length, 'command')} in ${groups.length} groups: ${groups.map((g) => `${g.title} (${g.commands.length})`).join(', ')}. Type /help and a group to see it.`,
      sources: HELP_SOURCE,
      pills: ['/help stock', '/help tools', '/help market', '/deskindex'],
    };
  }
  const group = groups.find((g) => g.title.toLowerCase() === q) || groups.find((g) => g.title.toLowerCase().split(/[^a-z0-9]+/).includes(q));
  const one = all.find((c) => c.id === (ctx.catalog.aliases[q] || q)) || (q.includes(' ') ? all.find((c) => c.id === q.split(' ')[0]) : undefined);
  if (one && (!group || q !== group.title.toLowerCase())) {
    const pick = commandChoice(one);
    const near = all.filter((c) => c.groupTitle === one.groupTitle && c.id !== one.id);
    const related = suggestCommands(ctx.catalog, one.id, 6).filter((c) => c.id !== one.id);
    const more = (related.length ? related : near).slice(0, 5);
    return {
      card: {
        kicker: `Help · ${one.groupTitle}`,
        accent: 'blue',
        headline: `/${one.id}`,
        sub: one.help,
        blocks: [
          { type: 'rows', title: 'Try it', rows: [{ title: one.usage, sub: 'run' in pick ? 'Tap to run this example' : 'Needs your own words after it, so type it yourself', ...('run' in pick ? { action: pick.run } : {}) }] },
          ...(more.length ? [commandTable('Others like it', more)] : []),
        ],
      },
      summary: `/${one.id}: ${one.help}. For example ${one.usage}.`,
      sources: HELP_SOURCE,
      pills: [...('run' in pick ? [pick.run] : []), `/help ${one.groupTitle.toLowerCase()}`, '/help'],
    };
  }
  if (group) {
    return {
      card: {
        kicker: 'Help',
        accent: 'blue',
        headline: `${group.title}: ${plural(group.commands.length, 'command')}`,
        sub: TAP,
        blocks: [commandTable(group.title, group.commands)],
      },
      summary: `${group.title} has ${plural(group.commands.length, 'command')}: ${group.commands.slice(0, 12).map((c) => c.usage).join(', ')}${group.commands.length > 12 ? ' and more' : ''}.`,
      sources: HELP_SOURCE,
      pills: groups.filter((g) => g !== group).slice(0, 4).map((g) => `/help ${g.title.toLowerCase()}`),
    };
  }
  // Only a command about every word typed: one that shares "loss" with "stop loss" is about something else.
  const words = q.split(/[^a-z0-9&]+/).filter((w) => w.length > 2 && !SMALL_WORDS.has(w)).map((w) => w.replace(/s$/, ''));
  const seen = new Map<string, { c: CommandMeta; n: number }>();
  for (const w of words) for (const c of suggestCommands(ctx.catalog, w, 200)) seen.set(c.id, { c, n: (seen.get(c.id)?.n ?? 0) + 1 });
  const hits = [...seen.values()].filter((x) => x.n === words.length).map((x) => x.c);
  return {
    card: {
      kicker: 'Help',
      accent: hits.length ? 'blue' : 'saffron',
      headline: hits.length ? `${plural(hits.length, 'command')} for "${arg.trim()}"` : `No command matches "${arg.trim()}"`,
      sub: hits.length ? TAP : 'Try another word, or open a group below',
      blocks: hits.length
        ? [commandTable('Closest first', hits)]
        : [{ type: 'table', title: 'All groups', headers: ['Group', 'Commands'], rows: groups.map((g) => ({ cells: [g.title, `${g.commands.length}`], action: `/help ${g.title.toLowerCase()}` })) }],
    },
    summary: hits.length ? `${plural(hits.length, 'command')} for "${arg.trim()}": ${hits.slice(0, 8).map((c) => c.usage).join(', ')}.` : `No command matches "${arg.trim()}". /help lists the groups.`,
    sources: HELP_SOURCE,
    pills: ['/help', '/deskindex', '/learn'],
  };
}

function directoryCard(ctx: RunContext): CardPayload {
  const groups = groupsOf(ctx);
  const total = groups.reduce((n, g) => n + g.commands.length, 0);
  return {
    card: {
      kicker: 'Every command',
      accent: 'blue',
      headline: `All ${count(total)} commands, by group`,
      sub: TAP,
      blocks: groups.map((g) => commandTable(`${g.title} · ${g.commands.length}`, g.commands)),
    },
    summary: `All ${count(total)} commands in ${groups.length} groups: ${groups.map((g) => `${g.title} (${g.commands.length})`).join(', ')}.`,
    sources: HELP_SOURCE,
    pills: ['/help', '/artifacts', '/learn', '/pulse'],
  };
}

// ─── Playbook ───────────────────────────────────────────────────────────────

/** The screen on this site whose rule is closest to a strategy's. Its own help text says what it really looks for. */
const SCREEN_OF: Record<string, string> = {
  momentum: 'mom121', highs: 'newhighs', lowvol: 'lowvol', trend: 'golden', reversal: 'meanrev', breakout: 'volbreak', mom6: 'mom6m',
  sharpe: 'sharpe1y', accumulation: 'quietacc', rsi: 'oversold', largecap: 'active', dividend: 'divyield',
};
/** Words in a question that say nothing about its topic. */
const SMALL_WORDS = new Set('a an and any are as at buy by can command commands do does find for from get give how i in invest investing is it me my of on or please screen see share shares should show stock stocks strategy strategies teach tell that the there this to use want what when where which who why with work works you about explain learn'.split(' '));
const wordsOf = (s: string) => (s.toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

/** Playbook entries about what was typed: every word typed is in the name or the topics, not just somewhere in the text. */
function strategiesFor(typed: string): PlaybookEntry[] {
  const close = searchPlaybook(typed, PLAYBOOK_ENTRIES.length);
  if (close.length === 1 && wordsOf(typed).length <= 2) return close;
  const asked = wordsOf(typed).filter((w) => !SMALL_WORDS.has(w));
  if (!asked.length) return [];
  return close.filter((e) => {
    const own = new Set(wordsOf([e.id, e.name, ...e.tags].join(' ')));
    return asked.every((w) => own.has(w));
  });
}

const badgeOf = (e: PlaybookEntry) => (e.needs ? 'Company accounts' : 'Prices only');
const learnRow = (e: PlaybookEntry): CardRow => ({ title: e.name, sub: e.idea, badge: badgeOf(e), badgeTone: e.needs ? 'violet' : 'blue', action: `/learn ${e.id}` });
const LEARN_SOURCE = ['The playbook on this site'];

function learnCard(arg: string, ctx: RunContext): CardPayload {
  const typed = arg.trim();
  const total = PLAYBOOK_ENTRIES.length;
  const everything = (): CardBlock[] => [
    { type: 'rows', title: 'Worked out from prices alone', rows: PLAYBOOK_ENTRIES.filter((e) => !e.needs).map(learnRow) },
    { type: 'rows', title: 'Need years of company accounts or filings', rows: PLAYBOOK_ENTRIES.filter((e) => e.needs).map(learnRow) },
  ];
  if (!typed) {
    return {
      card: {
        kicker: 'Playbook',
        accent: 'violet',
        headline: `${total} ways of choosing stocks, explained`,
        sub: 'For each: the idea, why it has worked, when it fails and how to read it',
        blocks: everything(),
      },
      summary: `The playbook explains ${total} strategies: ${PLAYBOOK_ENTRIES.map((e) => e.name).join(', ')}.`,
      sources: LEARN_SOURCE,
      pills: ['/learn momentum', '/learn quality', '/learn dividend', '/learn coffee can'],
    };
  }
  const [top, ...others] = strategiesFor(typed);
  if (!top) {
    const asked = wordsOf(typed).filter((w) => !SMALL_WORDS.has(w));
    const found = asked.length ? searchPlaybook(asked.join(' '), 3) : [];
    // A misspelt name, such as "momentun", still begins like the right one.
    const starts = asked.filter((w) => w.length > 4).map((w) => w.slice(0, 4));
    const near = found.length ? found : PLAYBOOK_ENTRIES.filter((e) => wordsOf([e.name, ...e.tags].join(' ')).some((w) => starts.some((p) => w.startsWith(p)))).slice(0, 3);
    return {
      card: {
        kicker: 'Playbook',
        accent: 'saffron',
        headline: `No strategy called "${typed}" in the playbook`,
        sub: near.length ? 'These mention it or come closest. The full list is below' : `It has ${total} strategies, all listed below`,
        blocks: [...(near.length ? [{ type: 'rows' as const, title: 'Closest', rows: near.map(learnRow) }] : []), ...everything()],
      },
      summary: `The playbook has no strategy called "${typed}".${near.length ? ` Closest: ${near.map((e) => e.name).join(', ')}.` : ''} It explains ${total} ways of choosing stocks.`,
      sources: LEARN_SOURCE,
      pills: [...near.map((e) => `/learn ${e.id}`), '/learn', `/help ${typed}`, '/web ' + typed],
    };
  }
  const live = ctx.catalog.commands.find((c) => c.id === SCREEN_OF[top.id]);
  const pick = live && commandChoice(live);
  const run = pick && 'run' in pick ? pick.run : null;
  const related = others.length ? others.slice(0, 4) : PLAYBOOK_ENTRIES.filter((e) => e !== top && e.tags.some((t) => top.tags.includes(t))).slice(0, 4);
  return {
    card: {
      kicker: 'Playbook',
      accent: 'violet',
      headline: top.name,
      sub: top.idea,
      tone: 'blue',
      blocks: [
        {
          type: 'table',
          title: 'What to know',
          headers: ['Question', 'Answer'],
          rows: [
            { cells: ['Why it has worked', top.why] },
            { cells: ['When it fails', top.struggles] },
            { cells: ['How to read it', top.read] },
            ...(top.rules ? [{ cells: ['Usual limits', top.rules], highlight: true }] : []),
            { cells: ['What it needs', top.needs ? `${top.needs[0].toUpperCase()}${top.needs.slice(1)}` : 'Closing prices and volumes, which this site holds'] },
          ],
        },
        ...(live && run ? [{ type: 'rows' as const, title: 'Closest screen here, on the latest close', rows: [{ title: run, sub: live.help, action: run }] }] : []),
        ...(top.needs ? [{ type: 'rows' as const, title: 'Rules others use for it', rows: [{ title: `/screens ${top.name.replace(/\s*\(.*\)/, '').toLowerCase()}`, sub: 'Public stock screens with this idea, and where they come from', action: `/screens ${top.name.replace(/\s*\(.*\)/, '').toLowerCase()}` }] }] : []),
        ...(related.length ? [{ type: 'rows' as const, title: others.length ? `Also about "${typed}"` : 'Related', rows: related.map(learnRow) }] : []),
        { type: 'note', text: 'How strategies like this behaved in the past, explained in general. It is not advice to buy or sell anything.' },
      ],
    },
    summary: `${top.name}: ${top.idea} Why it has worked: ${top.why} When it fails: ${top.struggles}`,
    sources: LEARN_SOURCE,
    pills: [...(run ? [run] : []), ...related.slice(0, 2).map((e) => `/learn ${e.id}`), '/learn'],
  };
}

// ─── Charts and tables ──────────────────────────────────────────────────────

const MAX_LISTED = 150;

function artifactsCard(arg: string, ctx: RunContext): CardPayload {
  const q = arg.trim().toLowerCase();
  const { visuals, families, counts } = ctx.catalog;
  const sources = ['The list of charts on this site'];
  if (!q) {
    const largest = [...families].sort((a, b) => b.total - a.total).slice(0, 12);
    const most = largest[0]?.total || 1;
    return {
      card: {
        kicker: 'Charts and tables',
        accent: 'blue',
        headline: `${count(counts.visuals)} charts and tables, from ${new Set(visuals.map((v) => v.cmd)).size} commands`,
        sub: `${counts.chartTypes} types of chart, in ${counts.families} groups by kind of question`,
        blocks: [
          {
            type: 'viz',
            viz: 'bullet',
            height: 290,
            data: { max: most, items: largest.map((f) => ({ label: f.short, value: f.total, max: most, status: 'up', text: `${f.total}`, note: `${f.d3} charts · ${f.whenSummary}` })) },
            caption: `The ${largest.length} largest of ${families.length} groups, by number of charts and tables.`,
          },
          {
            type: 'table',
            title: 'All groups. Tap one to open it',
            headers: ['Group', 'Use it for', 'In all'],
            rows: families.map((f) => ({ cells: [f.short, f.whenSummary, `${f.total}`], action: `/artifacts ${f.short.toLowerCase()}` })),
          },
        ],
      },
      summary: `${count(counts.visuals)} charts and tables in ${counts.families} groups, with ${counts.chartTypes} types of chart.`,
      sources,
      pills: ['/artifacts compare', '/artifacts valuation', '/artifacts derivatives', '/artifacts flows', '/artifacts screeners'],
    };
  }
  const named = (f: FamilyMeta) => [f.short, f.id, f.label].some((n) => n.toLowerCase() === q);
  const family = families.find(named) || families.find((f) => f.label.toLowerCase().includes(q));
  const score = (v: (typeof visuals)[number]) =>
    (v.name.toLowerCase().includes(q) || v.cmd.includes(q) ? 20 : 0) +
    (v.renderer.toLowerCase().includes(q) ? 16 : 0) +
    v.keywords.filter((k) => k.length > 2 && (q.includes(k.toLowerCase()) || k.toLowerCase().includes(q))).length * 8 +
    (v.whenToUse.toLowerCase().includes(q) || v.decision.toLowerCase().includes(q) ? 5 : 0);
  const matches = family
    ? visuals.filter((v) => v.family === family.id)
    : visuals.map((v) => ({ v, s: score(v) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.v);
  if (!matches.length) {
    return { error: `No chart or table matches "${arg.trim()}".`, fix: `Groups include ${families.slice(0, 5).map((f) => `/artifacts ${f.short.toLowerCase()}`).join(', ')}. /help ${q} searches the commands instead.` };
  }
  const shown = matches.slice(0, MAX_LISTED);
  const headline = family ? `${family.label}: ${count(matches.length)} charts and tables` : `${count(matches.length)} charts and tables match "${arg.trim()}"`;
  return {
    card: {
      kicker: 'Charts and tables',
      accent: 'blue',
      headline,
      sub: `${family ? `${family.whenSummary}. ` : ''}${matches.length > shown.length ? `The first ${shown.length} are listed. ` : ''}Tap one to draw it`,
      blocks: [
        {
          type: 'table',
          title: family ? family.short : 'Closest first',
          headers: ['Name', 'Use it to', 'Command'],
          rows: shown.map((m) => ({ cells: [m.name, m.whenToUse, m.command], action: m.command })),
        },
      ],
    },
    summary: `${headline}. First: ${shown[0].name}, ${shown[0].command}.`,
    sources,
    pills: [...new Set(shown.map((m) => m.command))].slice(0, 4).concat('/artifacts'),
  };
}

// ─── Headlines on a topic ───────────────────────────────────────────────────

const ASKING = new Set('a an and are as at by can did do does for from how in is it latest me news of on or please search show tell that the there this to today was web what when where which who why will with about'.split(' '));

function webCard(arg: string, ctx: RunContext): CardPayload {
  const typed = arg.trim();
  const words = [...new Set((typed.toLowerCase().match(/[a-z0-9&]+/g) || []).filter((w) => w.length > 1 && !ASKING.has(w)))];
  const all = [...ctx.feeds.news, ...(ctx.feeds.official || []), ...ctx.feeds.filings];
  const how = 'Type a question after /web to search the web for it, as in /web new labour codes';
  if (!words.length) {
    return {
      card: {
        kicker: 'Web search',
        accent: 'blue',
        headline: 'Nothing to search for yet',
        sub: how,
        blocks: [{ type: 'note', text: `Only your search words are sent, without amounts, phone numbers or PAN. The ${count(all.length)} headlines and notices already on this site are under /news and /bse.` }],
      },
      summary: `${how}.`,
      sources: ['Headlines and exchange notices on this site'],
      pills: ['/news', '/bse', '/tape'],
      nothingToday: true,
    };
  }
  const starts = words.map((w) => new RegExp(`(?<![a-z0-9])${w.replace(/&/g, '\\&')}`, 'i'));
  const hits = all
    .map((n) => ({ n, hit: starts.filter((re) => re.test(`${n.title} ${n.summary}`)).length }))
    .filter((x) => x.hit > 0)
    .sort((a, b) => b.hit - a.hit || (parseIsoMs(b.n.pubDate) ?? 0) - (parseIsoMs(a.n.pubDate) ?? 0));
  const full = hits.filter((x) => x.hit === words.length);
  // With no story about all of it, the word found least often says most about the topic.
  const counts = words.map((w, i) => ({ w, n: all.filter((n) => starts[i].test(`${n.title} ${n.summary}`)).length })).filter((x) => x.n > 0).sort((a, b) => a.n - b.n);
  const rare = full.length ? null : counts[0];
  const use = rare ? hits.filter((x) => starts[words.indexOf(rare.w)].test(`${x.n.title} ${x.n.summary}`)) : full;
  const shown = use.slice(0, 12);
  const mention = (what: string) => `${use.length === 1 ? '1 story here mentions' : `${use.length} stories here mention`} "${what}"`;
  const headline = rare ? `${mention(rare.w)}, none all of "${typed}"` : use.length ? mention(typed) : `Nothing on this site mentions "${typed}"`;
  const newest = formatNewsTime(ctx.feeds.news[0]?.pubDate || '');
  return {
    card: {
      kicker: 'Headlines and notices on this site',
      accent: use.length ? 'blue' : 'saffron',
      headline,
      sub: `${count(all.length)} headlines and exchange notices checked${newest ? `, newest ${newest}` : ''}`,
      blocks: [
        ...(shown.length
          ? [
              {
                type: 'rows' as const,
                title: use.length > shown.length ? `The ${shown.length} closest` : 'Newest first',
                rows: shown.map(({ n }) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, action: n.link || '/news' })),
              },
            ]
          : []),
        { type: 'note', text: `This looks only at stories already downloaded. In the chat, /web and a question searches the web itself.` },
      ],
    },
    summary: `${headline}${shown.length ? `: ${shown.slice(0, 3).map(({ n }) => n.title).join('; ')}` : ''}.`,
    sources: ['Headlines and exchange notices on this site'],
    pills: ['/news', '/bse', '/tape'],
    ...(use.length ? {} : { nothingToday: true }),
  };
}

// ─── What is stored here, and how old it is ─────────────────────────────────

const SHARDS = 27;
const isoOfNav = (d: string) => {
  const m = /^(\d{2})-(\w{3})-(\d{4})$/.exec(d);
  const month = m && 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3 + 1;
  return m && month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1]}` : d.slice(0, 10);
};
const daysText = (iso: string) => (iso ? niceDate(iso) : 'not loaded');

interface Layer {
  what: string;
  holds: string;
  /** As shown: a date, or a time for things that change within the day. */
  when: string;
  state: [string, 'up' | 'warn' | 'blue' | ''];
}

/** Every kind of data this browser holds, each with its own date, measured against the last trading day whose figures should be out. */
function layersOf(ctx: RunContext): { layers: Layer[]; expected: string; behind: boolean } {
  const { panel, feeds, universe } = ctx;
  const age = measureDynamicFreshness(panel, feeds).newsAgeMin;
  const expected = latestTradingDayIst(Date.now());
  const state = (iso: string): Layer['state'] => (!iso ? ['Not loaded', 'warn'] : iso >= expected ? ['Latest', 'up'] : ['Older', 'warn']);
  // Most funds share one day. Some liquid funds are already dated the Sunday ahead.
  const navDays = new Map<string, number>();
  for (const a of feeds.amfiTop) navDays.set(isoOfNav(a.date), (navDays.get(isoOfNav(a.date)) || 0) + 1);
  const nav = [...navDays.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const ageText = age == null ? 'no dated story' : age < 90 ? `newest ${age} minutes old` : age < 2880 ? `newest ${Math.round(age / 60)} hours old` : `newest ${Math.round(age / 1440)} days old`;
  const deals = allDeals(feeds).length;
  const fx = feeds.fx;
  const fxMs = fx ? Date.parse(fx.updatedAt) : NaN;
  return {
    expected,
    behind: panel.asOf < expected,
    layers: [
      { what: 'Daily prices', holds: `${count(coreSymbols(panel).length)} leading stocks and ${Object.keys(panel.indices).length} indices, ${panel.days} sessions from ${daysText(panel.dates[0])}`, when: daysText(panel.asOf), state: state(panel.asOf) },
      { what: 'All listed stocks', holds: universe ? `${count(universe.total)} on NSE and BSE, latest price only` : 'the directory has not loaded', when: daysText(universe?.asOf || ''), state: state(universe?.asOf || '') },
      { what: 'Price history of other NSE stocks', holds: `loaded when you ask for one. ${getLoadedShardCount(panel)} of ${SHARDS} files open now`, when: daysText(panel.asOf), state: ['When asked', 'blue'] },
      { what: 'Delivery and big deals', holds: `${count(feeds.delivery.length)} delivery figures, ${plural(deals, 'bulk or block deal')}`, when: daysText(feeds.deliveryDate), state: state(feeds.deliveryDate) },
      { what: 'FII and DII positions in futures and options', holds: plural(feeds.participantOi.length, 'kind of trader').replace('kind of traders', 'kinds of trader'), when: daysText(feeds.participantDate), state: state(feeds.participantDate) },
      { what: 'Headlines and notices', holds: `${feeds.news.length} headlines, ${feeds.filings.length} exchange notices`, when: ageText, state: age != null && age < 1440 ? ['Recent', 'up'] : ['Older', 'warn'] },
      { what: 'Mutual fund prices', holds: `${count(schemesOf(feeds).length)} direct growth plans`, when: daysText(nav), state: state(nav) },
      { what: 'Exchange rates', holds: fx ? `1 US dollar is ₹${fx.usdInr.toFixed(2)}` : 'not loaded', when: Number.isFinite(fxMs) ? formatIstTimestamp(fxMs).split(',')[0] : '–', state: Number.isFinite(fxMs) ? (Date.now() - fxMs < 2 * 86_400_000 ? ['Recent', 'up'] : ['Older', 'warn']) : ['Not loaded', 'warn'] },
    ],
  };
}

const layerTable = (layers: Layer[], title: string): CardBlock => ({
  type: 'table',
  title,
  headers: ['What is held', 'Date', 'State'],
  rows: layers.map((l) => ({ cells: [`${l.what}: ${l.holds}`, l.when, l.state[0]], tones: ['', '', l.state[1]] })),
});

const builtAt = (ctx: RunContext) => {
  const ms = parseIsoMs(ctx.feeds.builtAt || ctx.feeds.generatedAt);
  return ms ? `${formatIstTimestamp(ms)} IST` : '';
};

const sizeOf = (id: ModelPresetId) => `${MODEL_PRESETS[id].name} (${count(MODEL_PRESETS[id].sizeMB)} MB)`;
/** Which model the site suggests, as defaultPresetFor picks it. */
const MODEL_ADVICE = `${sizeOf(DESKTOP_MODEL_PRESET)} on a computer with 8 GB of memory or more, ${sizeOf(DEFAULT_MODEL_PRESET)} on phones and smaller computers, and ${sizeOf(CPU_MODEL_PRESET)} where the browser cannot use the graphics chip`;

function syncCard(ctx: RunContext): CardPayload {
  const { layers, expected, behind } = layersOf(ctx);
  const lr = ctx.liveRefresh;
  const older = layers.filter((l) => l.state[0] === 'Older' || l.state[0] === 'Not loaded');
  const unreachable = lr?.reachedHost === false;
  const got = lr
    ? [
        lr.liveNewsAdded ? plural(lr.liveNewsAdded, 'headline') : '',
        lr.liveFilingsAdded ? plural(lr.liveFilingsAdded, 'exchange notice') : '',
        lr.liveFx ? `the dollar at ₹${lr.liveFx.usdInr.toFixed(2)}` : '',
        lr.liveMfNav ? `${lr.liveMfNav.scheme} at ₹${lr.liveMfNav.nav} on ${niceDate(isoOfNav(lr.liveMfNav.date))}` : '',
      ].filter(Boolean)
    : [];
  const headline = behind ? `Prices go up to ${niceDate(ctx.panel.asOf)}. ${niceDate(expected)} is not here yet` : `You have the latest prices: ${niceDate(ctx.panel.asOf)}`;
  const checked = lr?.checkedAt ? `Checked ${formatIstTimestamp(lr.checkedAt)} IST` : '';
  const sub = unreachable
    ? 'This site did not answer just now, so nothing new could be fetched. What was saved before is still used'
    : lr
      ? `${checked}. ${got.length ? `Fetched ${got.join(', ')}` : 'Nothing newer was found'}`
      : `${ctx.panel.days} sessions of prices, prepared ${builtAt(ctx) || niceDate(ctx.panel.asOf)}`;
  return {
    _liveSync: Boolean(got.length),
    card: {
      kicker: lr ? 'Checked for newer data' : 'How new the data is',
      accent: behind || unreachable ? 'saffron' : 'green',
      headline,
      sub,
      tone: behind || unreachable ? 'warn' : 'up',
      blocks: [
        layerTable(layers, older.length ? `${layers.length - older.length} of ${layers.length} are up to date` : 'Everything is up to date'),
        ...(ctx.feeds.missing?.length ? [{ type: 'note' as const, text: `Sent nothing in the last update: ${ctx.feeds.missing.join(', ')}. What they sent before is still shown, with its own dates.` }] : []),
        { type: 'note', text: `${PRICES_ARRIVE} "Older" means a newer day should exist but is not here. While the site is open it looks again by itself.` },
      ],
    },
    summary: `${headline}. ${sub}.${older.length ? ` Older than expected: ${older.map((l) => l.what.toLowerCase()).join(', ')}.` : ''}`,
    sources: got.length ? ['Live: MFAPI, ExchangeRate API and news feeds', 'NSE, BSE and AMFI files on this site'] : ['NSE, BSE and AMFI files on this site'],
    pills: ['/data', '/pulse', '/news', '/fx'],
  };
}

function dataCard(ctx: RunContext): CardPayload {
  const { layers, behind } = layersOf(ctx);
  const total = ctx.universe?.total || ctx.panel.universeCount;
  const headline = `Prices to ${niceDate(ctx.panel.asOf)} for ${total ? count(total) : 'all'} NSE and BSE stocks`;
  return {
    card: {
      kicker: 'Data and AI models in this browser',
      accent: behind ? 'saffron' : 'blue',
      headline,
      sub: `Three years of closing prices for NSE stocks, and the latest price for those only on BSE. Opening, high and low prices are not held`,
      blocks: [
        layerTable(layers, 'What is here'),
        {
          type: 'rows',
          title: 'Change what is kept',
          rows: [
            { title: 'Market data', sub: 'Save every price history in this browser, or check for newer prices', action: '@@open-data-setup' },
            { title: 'AI models', sub: `Optional, ${MODEL_PRESET_LIST.length} to choose from. Suggested: ${MODEL_ADVICE}`, action: '@@open-models' },
            { title: 'Check for newer data now', sub: 'Runs /sync', action: '/sync' },
          ],
        },
        { type: 'note', text: 'Market data comes from this site, and AI models from Hugging Face. Both are kept in this browser. Clearing the browser\'s data for this site removes them: market data is fetched again on the next visit, a model only if you ask for it.' },
      ],
    },
    summary: `${headline}. ${layers.map((l) => `${l.what}: ${l.when}`).join('. ')}.`,
    sources: ['NSE, BSE and AMFI files on this site'],
    pills: ['/sync', '/setup', '/pulse', '/help tools'],
  };
}

function setupCard(ctx: RunContext): CardPayload {
  const { layers, behind } = layersOf(ctx);
  const ready = (ok: boolean): Layer['state'] => (ok ? ['Ready', 'up'] : ['Not loaded', 'warn']);
  const ok = ctx.panel.days > 0 && Boolean(ctx.universe);
  const headline = ok ? 'Nothing to set up: everything needed is loaded' : 'Market data is still loading';
  return {
    card: {
      kicker: 'Setup',
      accent: ok ? 'green' : 'saffron',
      headline,
      sub: `Prices go up to ${niceDate(ctx.panel.asOf)}. An AI model is optional and is not needed for any chart or command`,
      tone: ok ? 'up' : 'warn',
      blocks: [
        {
          type: 'table',
          title: 'What is in place',
          headers: ['Part', 'What it is for', 'State'],
          rows: [
            { cells: ['Prices', layers[0].holds, ready(ctx.panel.days > 0)[0]], tones: ['', '', ready(ctx.panel.days > 0)[1]] },
            { cells: ['All listed stocks', layers[1].holds, ready(Boolean(ctx.universe))[0]], tones: ['', '', ready(Boolean(ctx.universe))[1]] },
            { cells: ['Other price histories', 'Each loads when you first ask for a stock with that letter', 'When asked'], tones: ['', '', 'blue'] },
            { cells: ['News, deals and funds', `${ctx.feeds.news.length} headlines, ${plural(allDeals(ctx.feeds).length, 'deal')}, ${count(schemesOf(ctx.feeds).length)} fund prices`, ready(ctx.feeds.news.length > 0)[0]], tones: ['', '', ready(ctx.feeds.news.length > 0)[1]] },
            { cells: ['AI model', 'Puts answers into fuller sentences, on your own device', 'Optional'], tones: ['', '', 'violet'], action: '@@open-models' },
          ],
        },
        {
          type: 'rows',
          title: 'If you want more',
          rows: [
            { title: 'Choose an AI model', sub: `Suggested: ${MODEL_ADVICE}. Downloaded once`, action: '@@open-models' },
            { title: 'Save every price history', sub: 'So any NSE stock opens at once', action: '@@open-data-setup' },
            { title: 'Your profile and notes', sub: 'Your age, tax slab and monthly amounts, so calculators start from your figures', action: '@@open-profile' },
          ],
        },
      ],
    },
    summary: `${headline}. Prices go up to ${niceDate(ctx.panel.asOf)}${behind ? ', and a newer day is expected' : ''}. An AI model is optional: ${MODEL_ADVICE}.`,
    sources: ['NSE, BSE and AMFI files on this site'],
    pills: ['@@open-models', '/sync', '/help', '/pulse'],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const SITE: Record<string, (arg: string, ctx: RunContext) => CardPayload> = {
  help: helpCard,
  deskindex: (_arg, ctx) => directoryCard(ctx),
  learn: learnCard,
  artifacts: artifactsCard,
  web: webCard,
  sync: (_arg, ctx) => syncCard(ctx),
  data: (_arg, ctx) => dataCard(ctx),
  setup: (_arg, ctx) => setupCard(ctx),
};
