import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogData, ChatThread, ChatTurn, LiveFeedsData, MarketPanelData, MemoryBullet, PriceAlert } from '../types';
import { INITIAL_CHAT_FLOW, reduceChatFlow } from '../state/chatFlow';
import { contextOf, pagesOf } from '../state/chatDesk';
import { ConversationContext } from '../state/conversationContext';
import { resolveRuntimeMode } from '../state/runtimeMode';
import { commandChoice, commandList, isCommand, suggestCommands } from '../term/commandList';
import { buildContextPills } from '../term/contextPills';
import { ALERT_PROMISE, alertStatus } from '../term/savedCards';
import { spanStart } from '../term/quantMath';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { DEFAULT_PROFILE } from './personalization';
import { checkAlert } from './priceAlerts';
import { stockGlance, sinceThen } from './stockGlance';
import { MIN_CLOSES, hasHistory, niceDate, seriesOf } from './stockHistory';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';

const dataDir = path.resolve(process.cwd(), 'public/data');
const read = <T>(file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;
const catalog = read<CatalogData>('catalog.json');
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read('universe_latest.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);

const store = new Map<string, string>();
let quota = Infinity;
const mapStorage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (v.length > quota) throw new DOMException('full', 'QuotaExceededError');
    m.set(k, v);
  },
  removeItem: (k: string) => m.delete(k),
});
const saved = <T>(key: string) => JSON.parse(store.get(`kp_web_v1_${key}`) ?? 'null') as T;

/** A browser tab: its own copy of the storage code over the shared storage. */
async function openTab() {
  vi.resetModules();
  return import('./storage');
}

beforeEach(() => {
  store.clear();
  quota = Infinity;
  vi.stubGlobal('localStorage', mapStorage(store));
  vi.stubGlobal('sessionStorage', mapStorage(new Map()));
});

let clock = 1000;
const ask = (text: string, over: Partial<ChatTurn> = {}): ChatTurn[] => [
  { id: `q${++clock}`, role: 'user', text, ts: clock },
  { id: `a${++clock}`, role: 'assistant', text: `answer to ${text}`, pills: ['/pulse'], ts: clock, ...over },
];
const chat = (id: string, turns: ChatTurn[], over: Partial<ChatThread> = {}): ChatThread => ({ id, title: id, pinned: false, updatedAt: ++clock, turns, ...over });
const questions = (t?: ChatThread) => t?.turns.filter((m) => m.role === 'user').map((m) => m.text);

describe('saved lists in the browser', () => {
  it('reads what the version before this one saved, and keeps all of it', async () => {
    const old = {
      chats: [
        { id: 'c1', title: 'quote SBIN', pinned: true, updatedAt: 5, turns: [{ id: 'u1', role: 'user', text: '/quote SBIN', ts: 1 }, { id: 'a1', role: 'assistant', text: 'x', pills: [], ts: 2 }] },
        { id: 'c2', title: 'pulse', pinned: false, updatedAt: 9, turns: [{ id: 'u2', role: 'user', text: '/pulse', ts: 3 }] },
      ],
      watchlist: ['tcs', 'BSE', 'ITC'],
      alerts: [{ id: '1', symbol: 'SBIN', op: 'above', value: 1200, createdAt: 7 }],
      memory: [{ id: 'm1', text: 'I like index funds', source: 'chat', createdAt: 8 }],
      pinned_artifacts: [{ id: 'p1', title: 'SBIN', command: '/quote SBIN', pinnedAt: 6, card: { card: { kicker: 'SBIN', headline: 'x', blocks: [] } } }],
    };
    for (const [k, v] of Object.entries(old)) store.set(`kp_web_v1_${k}`, JSON.stringify(v));
    const { LocalStore } = await openTab();
    expect(LocalStore.chats.load()).toEqual(old.chats);
    expect(LocalStore.watchlist.load()).toEqual(['TCS', 'BSE', 'ITC']);
    expect(LocalStore.alerts.load()).toEqual(old.alerts);
    expect(LocalStore.memory.load()).toEqual(old.memory);
    expect(LocalStore.pinned.load()).toEqual(old.pinned_artifacts);

    LocalStore.chats.save([...LocalStore.chats.load(), chat('c3', ask('/breadth'))]);
    expect(saved<ChatThread[]>('chats').map((t) => t.id)).toEqual(['c1', 'c2', 'c3']);
    expect(saved<ChatThread[]>('chats')[0].turns).toEqual(old.chats[0].turns);
  });

  it('starts empty when what is stored cannot be read, with no stocks nobody chose', async () => {
    store.set('kp_web_v1_chats', '{broken');
    store.set('kp_web_v1_watchlist', '5');
    const { LocalStore } = await openTab();
    expect(LocalStore.chats.load()).toEqual([]);
    expect(LocalStore.watchlist.load()).toEqual([]);
    store.clear();
    expect((await openTab()).LocalStore.watchlist.load()).toEqual([]);
  });

  it('keeps the work of two open tabs', async () => {
    const one = (await openTab()).LocalStore;
    one.chats.save([chat('shared', ask('/pulse'))]);
    one.alerts.save([{ id: '1', symbol: 'SBIN', op: 'above', value: 1, createdAt: 1 }]);
    const two = (await openTab()).LocalStore;
    let mineOne = one.chats.load();
    let mineTwo = two.chats.load();
    one.alerts.load();
    const alertsTwo = two.alerts.load();

    mineTwo = [chat('second', ask('/quote TCS')), { ...mineTwo[0], turns: [...mineTwo[0].turns, ...ask('from tab two')] }];
    two.chats.save(mineTwo);
    two.alerts.save([...alertsTwo, { id: '2', symbol: 'TCS', op: 'below', value: 2, createdAt: 2 }]);

    mineOne = [chat('first', ask('/quote SBIN')), { ...mineOne[0], turns: [...mineOne[0].turns, ...ask('from tab one')] }];
    mineOne = one.chats.pull()!(mineOne);
    one.chats.save(mineOne);
    one.alerts.save(one.alerts.pull()!([]));

    const all = saved<ChatThread[]>('chats');
    expect(all.map((t) => t.id).sort()).toEqual(['first', 'second', 'shared']);
    expect(questions(all.find((t) => t.id === 'shared'))).toEqual(['/pulse', 'from tab two', 'from tab one']);
    expect(saved<PriceAlert[]>('alerts').map((a) => a.id)).toEqual(['2']);
  });

  it('does not bring back a chat deleted in one tab, unless the other tab went on with it', async () => {
    const one = (await openTab()).LocalStore;
    const [a, b] = [chat('a', ask('/pulse')), chat('b', ask('/breadth'))];
    one.chats.save([a, b]);
    const two = (await openTab()).LocalStore;
    const mineTwo = two.chats.load();
    two.chats.save(mineTwo.map((t) => (t.id === 'b' ? { ...t, turns: [...t.turns, ...ask('more')] } : t)));
    const merged = one.chats.pull()!([]);
    expect(merged.map((t) => t.id)).toEqual(['b']);
  });

  it('loses nothing to a tab that still runs the version before this one', async () => {
    const mine = (await openTab()).LocalStore;
    const [a, b] = [chat('a', ask('/pulse')), chat('b', ask('/breadth'))];
    mine.chats.save([a, b]);
    mine.watchlist.save(['TCS']);
    // That version wrote its whole list over whatever was there.
    store.set('kp_web_v1_chats', JSON.stringify([chat('old', ask('/quote ITC')), { ...a, turns: [...a.turns, ...ask('from the old tab')] }]));
    store.set('kp_web_v1_watchlist', JSON.stringify(['ITC']));

    const chats = mine.chats.pull()!([a, b]);
    expect(chats.map((t) => t.id).sort()).toEqual(['a', 'b', 'old']);
    expect(questions(chats.find((t) => t.id === 'a'))).toEqual(['/pulse', 'from the old tab']);
    expect([...mine.watchlist.pull()!(['TCS'])].sort()).toEqual(['ITC', 'TCS']);
    mine.chats.save(chats);
    expect(saved<ChatThread[]>('chats')).toHaveLength(3);
    // Two new tabs still see each other's deletions.
    const two = (await openTab()).LocalStore;
    two.chats.save(two.chats.load().filter((t) => t.id !== 'old'));
    expect(mine.chats.pull()!(chats).map((t) => t.id).sort()).toEqual(['a', 'b']);
  });

  it('keeps every chat and question while there is room', async () => {
    const { LocalStore } = await openTab();
    const many = Array.from({ length: 40 }, (_, i) => chat(`c${i}`, Array.from({ length: 30 }, (_, q) => ask(`question ${q}`)).flat()));
    expect(LocalStore.chats.save(many)).toBe('saved');
    const back = (await openTab()).LocalStore.chats.load();
    expect(back).toHaveLength(40);
    expect(back.every((t) => t.turns.length === 60)).toBe(true);
  });

  it('says so when storage is full, and gives up the oldest chats before the open one', async () => {
    const { LocalStore } = await openTab();
    const big = 'x'.repeat(4000);
    const old = chat('old', Array.from({ length: 30 }, () => ask('old question', { text: big })).flat());
    const open = chat('open', Array.from({ length: 30 }, () => ask('open question', { text: big })).flat());
    LocalStore.setOpenChat('open');
    quota = 180_000;
    expect(LocalStore.chats.save([open, old])).toBe('trimmed');
    const back = saved<ChatThread[]>('chats');
    expect(back.find((t) => t.id === 'open')!.turns).toHaveLength(60);
    const cut = back.find((t) => t.id === 'old');
    expect(cut ? cut.cut === true && cut.turns.length < 60 && cut.turns[0].role === 'user' : true).toBe(true);
  });

  it('opens the same chat after a reload, and the last used one in a new tab', async () => {
    (await openTab()).LocalStore.setOpenChat('c7');
    expect((await openTab()).LocalStore.getOpenChat()).toBe('c7');
    vi.stubGlobal('sessionStorage', mapStorage(new Map()));
    expect((await openTab()).LocalStore.getOpenChat()).toBe('c7');
  });
});

describe('questions and their chats', () => {
  it('keeps every question typed while another is being answered, in order and with its chat', () => {
    let s = reduceChatFlow(INITIAL_CHAT_FLOW, { type: 'Send', text: 'one', threadId: 'a' });
    s = reduceChatFlow(s, { type: 'Send', text: 'two', threadId: 'a' });
    s = reduceChatFlow(s, { type: 'Send', text: 'three', threadId: 'b' });
    expect(s.queue).toEqual([{ text: 'two', threadId: 'a' }, { text: 'three', threadId: 'b' }]);
    s = reduceChatFlow(s, { type: 'Stopped' });
    expect(s.busy).toBe(false);
    s = reduceChatFlow(s, { type: 'Dequeue' });
    expect(s.queue.map((q) => q.text)).toEqual(['three']);
  });

  it('builds the pages of a chat from its own messages only', () => {
    const turns = [...ask('/quote SBIN', { card: { card: { kicker: 'k', headline: '₹1', blocks: [] } } }), ...ask('What is an ETF?'), ...ask('/pulse', { card: { card: { kicker: 'k', headline: 'Nifty 50 rose', blocks: [] } } })];
    const pages = pagesOf(turns);
    expect(pages.pages.map((p) => p.title)).toEqual(['quote SBIN', 'What is an ETF?', 'Nifty 50 rose']);
    expect(pages.pages.map((p) => p.turnId)).toEqual(turns.filter((t) => t.role === 'user').map((t) => t.id));
    expect(pagesOf([]).pages).toEqual([]);
  });

  it('remembers the stock of a reopened chat, and nothing in an empty one', () => {
    expect(contextOf(ask('/quote SBIN'), ontology).active?.symbol).toBe('SBIN');
    expect(contextOf([], ontology).active).toBeFalsy();
  });

  it('offers to go back only to what the person asked about', () => {
    const back = (turns: ChatTurn[], now: string) =>
      buildContextPills({ cardPills: [], entities: [ontology.resolveExact(now)!], ontology, context: contextOf(turns, ontology), lastCommand: 'why', limit: 8 }).filter((p) => p.includes('Back to'));
    // The answer about TCS also names its sector and the Nifty.
    const why = ask('/why TCS', { provenance: { entities: ['TCS', 'IT', 'NIFTY'] } as never });
    expect(back(why, 'TCS')).toEqual([]);
    expect(back([...why, ...ask('/quote SBIN')], 'SBIN').join()).toMatch(/TCS|Tata Consultancy/);
    expect(back(ask('/anomalies'), 'SBIN')).toEqual([]);
  });
});

describe('commands typed and chosen', () => {
  it('runs an exact command or short form as typed, except those of the removed portfolio', () => {
    for (const w of ['mode', 'status', 'welcome', 'stock', 'quote', 'oc', 'top', 'feed', 'nav']) expect(isCommand(w, catalog), w).toBe(true);
    for (const w of ['pul', 'nosuch', 'holdings']) expect(isCommand(w, catalog), w).toBe(false);
  });

  it('gives each command in the palette a clean sample', () => {
    for (const c of commandList(catalog)) {
      const choice = commandChoice(c);
      if ('run' in choice) expect(choice.run, c.id).toMatch(/^\/[a-z0-9_]+( [^[\]<>|]+)?$/i);
    }
    const of = (id: string) => commandChoice(catalog.commands.find((c) => c.id === id)!);
    expect(of('mfcat')).toEqual({ run: '/mfcat' });
    expect(of('remember')).toEqual({ fill: '/remember ' });
    expect(of('alert')).toEqual({ fill: '/alert ' });
  });

  it('suggests the command that was typed first', () => {
    for (const q of ['pulse', 'quote', 'ipo', 'alert', 'mode']) expect(suggestCommands(catalog, q)[0].id).toBe(q);
  });

  it('counts what the catalogue holds, and does not call the data ready before it has a date', () => {
    const at = (over: object) => resolveRuntimeMode({ llmStatus: { state: 'idle', cached: false }, defaultPresetId: 'qwen35-0.8b', commandCount: 12, visualCount: 34, ...over });
    expect(JSON.stringify(at({}))).toContain('12 commands');
    expect(JSON.stringify(at({}))).toContain('34 charts');
    expect(JSON.stringify(at({ screenCount: 56 }))).toContain('56');
    const done = (s: ReturnType<typeof at>) => s.checklist.filter((c) => c.status === 'done').length;
    expect(done(at({ panelAsOf: panel.asOf }))).toBeGreaterThan(done(at({})));
  });
});

describe('stocks without a price history', () => {
  const bseOnly = universe.list.find((u) => u.ex === 'BSE' && !panel.stocks[u.sym])!.sym;

  it('knows them from the shipped files', () => {
    expect(hasHistory(bseOnly, panel, universe)).toBe(false);
    expect(hasHistory('SBIN', panel, universe)).toBe(true);
    expect(seriesOf(panel, 'SBIN')!.close.length).toBeGreaterThanOrEqual(MIN_CLOSES);
    const later = universe.list.find((u) => u.ex !== 'BSE' && !panel.stocks[u.sym])!.sym;
    expect(hasHistory(later, panel, universe)).toBeNull();
  });

  it('offers only what can be answered', () => {
    const entity = { id: bseOnly, type: 'STOCK', name: bseOnly, symbol: bseOnly, aliases: [] } as never;
    const pills = buildContextPills({ cardPills: [`/ta ${bseOnly}`], entities: [entity], ontology, context: new ConversationContext(), lastCommand: 'quote', hasHistory: (s) => hasHistory(s, panel, universe), limit: 8 });
    expect(pills.join(' ')).toContain(`/move 10 ${bseOnly}`);
    expect(pills.join(' ')).not.toMatch(/\/(ta|dcf|fscore|var|anomalies|deepcompare) /);
  });
});

/** 300 weekdays of closes that end on 2026-12-31, for one stock. */
function fixture(tail: number[]): MarketPanelData {
  const dates: string[] = [];
  for (let d = new Date('2026-12-31T00:00:00Z'); dates.length < 300; d.setUTCDate(d.getUTCDate() - 1)) {
    if (d.getUTCDay() % 6) dates.unshift(d.toISOString().slice(0, 10));
  }
  const close = [...Array<number>(300 - tail.length).fill(100), ...tail];
  return { ...panel, asOf: dates.at(-1)!, dates, names: { ABC: 'ABC Ltd' }, stocks: { ABC: { ...panel.stocks.SBIN, close } } };
}

describe('price alerts', () => {
  const at = (iso: string) => Date.parse(`${iso}+05:30`);
  const alert = (over: Partial<PriceAlert> = {}): PriceAlert => ({ id: '1', symbol: 'ABC', op: 'above', value: 110, createdAt: at('2026-12-24T20:00:00'), saved: { date: '2026-12-24', close: 100 }, ...over });
  // 25, 28, 29, 30 and 31 December
  const p = fixture([105, 111, 115, 109, 112]);

  it('finds the first close after saving that passed the level', () => {
    const s = checkAlert(alert(), p);
    expect(s.first).toMatchObject({ date: '2026-12-28', close: 111 });
    expect(s.news.map((h) => h.date)).toEqual(['2026-12-28', '2026-12-31']);
    expect(s.metWhenSaved).toBe(false);
    expect(alertStatus(alert(), s).text).toContain(niceDate('2026-12-28'));
  });

  it('reports a close once, and a newer one again', () => {
    expect(checkAlert(alert({ seen: '2026-12-31' }), p).news).toEqual([]);
    expect(checkAlert(alert({ seen: '2026-12-28' }), p).news.map((h) => h.date)).toEqual(['2026-12-31']);
  });

  it('does not count closes from before the alert was saved', () => {
    const late = checkAlert(alert({ createdAt: at('2026-12-31T21:00:00'), saved: { date: '2026-12-31', close: 112 } }), p);
    expect(late.first).toBeNull();
    expect(late.metWhenSaved).toBe(true);
  });

  it('checks falls and big moves in a day', () => {
    expect(checkAlert(alert({ op: 'below', value: 110 }), p).metWhenSaved).toBe(true);
    const moves = checkAlert(alert({ op: 'moves', value: 5 }), p);
    expect(moves.news.map((h) => h.date)).toEqual(['2026-12-25', '2026-12-28', '2026-12-30']);
    expect(moves.distance).toBeNull();
  });

  it('follows a split that rescaled the past prices', () => {
    const half = fixture([105, 111, 115, 109, 112]);
    half.stocks.ABC.close = half.stocks.ABC.close.map((c) => c! / 2);
    const s = checkAlert(alert(), half);
    expect(s.level).toBe(55);
    expect(s.first?.date).toBe('2026-12-28');
  });

  it('works on alerts saved by the version before this one', () => {
    const old = alert();
    delete old.saved;
    expect(checkAlert(old, p).first?.date).toBe('2026-12-28');
  });

  it('gives the distance to the level and how often the past year met it', () => {
    const { dates, close: closes } = seriesOf(panel, 'SBIN')!;
    const level = Math.round(closes.at(-1)! * 1.05);
    const s = checkAlert(alert({ symbol: 'SBIN', value: level, createdAt: Date.now(), saved: { date: dates.at(-1)!, close: closes.at(-1)! } }), panel);
    const year = closes.slice(spanStart(dates, '1Y')!);
    expect(s.distance).toBeCloseTo((level / closes.at(-1)! - 1) * 100, 6);
    expect(s.year?.count).toBe(year.filter((c) => c > level).length);
  });
});

describe('the watchlist line and the change since an old answer', () => {
  it('matches the data file', () => {
    const { dates, close: closes } = seriesOf(panel, 'SBIN')!;
    const g = stockGlance('SBIN', { panel, universe })!;
    expect(g.date).toBe(dates.at(-1));
    expect(g.close).toBe(closes.at(-1));
    expect(g.move).toBeCloseTo((closes.at(-1)! / closes.at(-2)! - 1) * 100, 6);
    expect(g.belowHigh).toBeCloseTo((1 - closes.at(-1)! / Math.max(...closes.slice(spanStart(dates, '1Y')!))) * 100, 6);
    expect(sinceThen('SBIN', dates.at(-11)!, panel)).toMatchObject({ from: closes.at(-11), to: closes.at(-1), toDate: dates.at(-1) });
    expect(sinceThen('SBIN', dates.at(-1)!, panel)).toBeNull();
  });

  it('leaves the year out for a stock without a year of closes', () => {
    const short = { ...fixture([]), dates: panel.dates.slice(-30) };
    short.stocks = { ABC: { ...short.stocks.ABC, close: Array<number>(30).fill(10) } };
    expect(stockGlance('ABC', { panel: short })?.belowHigh).toBeNull();
  });
});

describe('cards about what is saved here', () => {
  const ctx = (over: Partial<RunContext> = {}): RunContext => ({ catalog, panel, universe, ontology, feeds, packIndex: {}, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE, ...over } as RunContext);
  const run = async (q: string, over?: Partial<RunContext>) => (await runTerminalCommand(q, ctx(over))).card;
  const note = (id: string, text: string): MemoryBullet => ({ id, text, source: 'chat', createdAt: 1 });
  const notes = [note('1', 'I like index funds'), note('2', 'My goal is a house')];

  it('saves an alert with the promise it can keep, and refuses what it cannot check', async () => {
    const onAddAlert = vi.fn();
    const ok = await run('/alert SBIN above 10', { onAddAlert });
    expect(onAddAlert).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'SBIN', op: 'above', value: 10 }));
    expect(JSON.stringify(ok)).toContain(ALERT_PROMISE);
    for (const q of ['/alert SBIN rises 5', '/alert NIFTY above 100', '/alert zzqqxx above 5']) expect((await run(q, { onAddAlert })).error, q).toBeTruthy();
    expect(onAddAlert).toHaveBeenCalledTimes(1);
  });

  it('says how many notes were really forgotten', async () => {
    const onForgetNotes = vi.fn();
    const headline = async (q: string, memories = notes) => (await run(q, { memories, onForgetNotes })).card?.headline;
    expect(await headline('/forget index')).toBe('Forgot 1 note');
    expect(onForgetNotes).toHaveBeenLastCalledWith(['1']);
    expect(await headline('/forget all')).toBe('Forgot all 2 notes');
    onForgetNotes.mockClear();
    expect(await headline('/forget gold')).toBe('No note matches "gold"');
    expect(await headline('/forget all', [])).toBe('There were no notes to forget');
    expect(await headline('/forget')).toBe('Which note should be forgotten?');
    expect(onForgetNotes).not.toHaveBeenCalled();
  });

  it('does not claim a reset when no AI model is loaded', async () => {
    expect((await run('/compact', { onResetModelMemory: () => false })).card?.headline).toBe('Nothing needed resetting');
    expect((await run('/compact', { onResetModelMemory: () => true })).card?.headline).toContain('was reset');
  });
});
