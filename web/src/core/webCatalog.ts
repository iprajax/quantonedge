import type { CatalogData, CommandMeta, VisualSpec } from '../types';
import { ALGO_COUNT } from './algoCount';
import drawable from './drawableVisuals.json';

/**
 * The catalogue file comes from the Android app, which knows the user's holdings and can read every exchange file. This turns
 * it into the one the website can honour. It is applied once, where the file is loaded, so every list and count agrees.
 */

/** Commands about the user's own holdings. The website has none, so all of them answer with one market-only card. */
export const NEEDS_HOLDINGS: ReadonlySet<string> = new Set([
  'holdings', 'pnl', 'positions', 'margins', 'orders', 'mf', 'xray', 'stress', 'risk', 'healthscore', 'harvest', 'rebalplan', 'rebalance',
  'pnlflow', 'riskreturn', 'income', 'sectorcaps', 'foliomap', 'foliocontrib', 'foliovsnifty', 'foliodd', 'foliobeta', 'folioconc',
  'foliosector', 'foliofactor', 'folioage', 'folioacts', 'foliodiv',
]);

/** Short forms that the Android app points at a holdings command, and the public command that answers them here. */
const ALIASES: Record<string, string> = { score: 'scorecard', beta: 'stockbeta', mutual_funds: 'amfi', map: 'heatmap' };

/** An example command, or help text, with an allowed company in place of Infosys. For examples only: never for what a user typed. */
export function webExample(text: string): string {
  return text
    .replace(/^(\/\w+) INFY TCS\b/, '$1 RELIANCE HDFCBANK')
    .replace(/\bINFY\b/g, 'SBIN')
    .replace(/\bInfosys\b/g, 'State Bank of India');
}

/** For a question about company accounts, which the website does not ship. */
const elsewhere = (what: string) => `${what}: not on the website, so it says where to find them and what works here`;

/** Help that promised holdings, a broker link or a grey-market premium, in terms of what the website really shows. */
const WORDING: Record<string, Partial<Pick<CommandMeta, 'usage' | 'help'>>> = {
  setup: { help: 'Set up in one tap: AI model, market history, knowledge bank and web search' },
  sync: { help: 'Check and refresh the price history, exchange feeds and reference lists saved in this browser' },
  brief: { help: 'The market in brief: trend, the week, sectors and unusual moves' },
  ipo: { help: 'Open and upcoming IPOs, how many times each is subscribed, and recent listings' },
  gmp: { usage: '/gmp', help: 'Why no grey-market figure is shown here, and the official IPO demand instead' },
  fd: { help: 'What a fixed deposit grows to over some years, next to other ways to keep the same money' },
  move: { usage: '/move 15 SBIN', help: 'What a share would be worth after a rise or fall of any percent' },
  tax: { help: 'Capital-gains tax and charges on a profit you type' },
  correlation: { help: 'How stocks move together: a grid of daily-return correlations over the past year' },
  montecarlo: { help: 'A range of possible outcomes for monthly investing over some years (years, then the monthly amount)' },
  health: { help: "One stock's health: its trend against its averages, distance from its high and volatility" },
  watch: { help: "Your watchlist, or any symbols you type: the day's move, trend and distance from the high" },
  fscore: { help: 'Nine checks on one stock: price trend, risk and how much is bought for delivery' },
  why: { help: "How much of a stock's last move came from the market, its sector and itself, with the deals, news and filings around it" },
  profile: { help: 'Who a company is: its exchanges, codes, industry, size group and how much it trades' },
  snapshot: { help: "One stock on one screen: its place in the year's range, averages, and returns against its sector and the market" },
  memberships: { help: "The NSE indices a stock is in, out of the 23 lists held here, with each index's return" },
  mindmap: { help: 'A map of one stock: price, risk, trend, sector peers, and the news and filings that name it' },
  scorecard: { help: "Scores from 0 to 100 for one stock's year: return, steadiness, deepest fall, trend and delivery" },
  peers: { help: "Every stock of a sector, or of a stock's own sector, with the day's move, the year and the traded value" },
  peersmap: { help: 'A stock among its sector peers: 1-year return against volatility' },
  corpdna: { help: 'Six traits of a stock ranked among its sector peers, now and a year ago: return, steadiness, falls, trend and money traded' },
  storyline: { help: "A stock's year in price, with its three best and three worst days marked" },
  vintage: { help: 'What a stock has returned since its IPO, or since its first price here, beside its sector peers' },
  compare: { usage: '/compare RELIANCE HDFCBANK 1y', help: 'Two to four stocks or indices from the same start, with returns (1w 1m 3m 6m ytd 1y 2y 3y max)' },
  deepcompare: { help: 'Two stocks on eight measures: returns, distance from the high, volatility, deepest fall, return for the risk and delivery' },
  pairs: { help: 'The price ratio of two stocks against its own 60-session average, and how far it has strayed' },
  dcf: { usage: '/dcf SBIN 12 11', help: 'What a share is worth for the growth, the yearly return and the earnings per share you type' },
  wacc: { help: 'How much a stock moves with the Nifty 50 (its beta), and the yearly return shareholders might ask for' },
  ddm: { usage: '/ddm SBIN ₹16 6%', help: 'The yearly return a share gives if the dividend you type keeps growing at the rate you type' },
  peband: { usage: '/peband SBIN ₹80', help: "A stock's P/E from the earnings per share you type, beside its sector index and the Nifty 50" },
  eyield: { usage: '/eyield SBIN ₹80', help: 'Earnings as a share of price, from the earnings per share you type, beside its sector index and the Nifty 50' },
  announcements: { help: 'Filings in the latest exchange feed that name the company' },
  filings: { help: 'Filings and headlines in the latest feeds that name the company, its large deals, and its splits and bonuses' },
  companyacts: { help: 'What names a company in the latest feeds, sorted by kind: deals, results, people, law and tax' },
  actlanes: { help: 'The latest filings and headlines naming a company. A full year on a timeline is recorded for RELIANCE only' },
  actcal: { help: 'The latest filings and headlines naming a company. A full-year calendar is recorded for RELIANCE only' },
  whatdoes: { help: 'What a company is doing, from the headlines and filings that name it, with its industry' },
  flow: { usage: '/flow HDFCBANK', help: "A quarter's income, costs and profit as a money flow. Recorded for HDFCBANK; for others, where to find it" },
  profitbridge: { usage: '/profitbridge HDFCBANK', help: "The steps from a quarter's income to its profit. Recorded for HDFCBANK; for others, where to find it" },
  holdmix: { usage: '/holdmix HDFCBANK', help: 'Who owns a company, as 100 squares. Recorded for HDFCBANK; for others, where to find it' },
  insider: { usage: '/insider RELIANCE', help: 'What insiders bought and sold. Recorded for RELIANCE; for others, any disclosure in the latest feed' },
  qoq: { help: elsewhere('Revenue and profit against the quarter before') },
  yoy: { help: elsewhere('Revenue and profit against the same quarter last year') },
  salesgrowth: { help: elsewhere('Sales growth by quarter') },
  margintrend: { help: elsewhere('Profit margins by quarter') },
  epstrend: { help: elsewhere('Earnings per share by quarter') },
  costmix: { help: elsewhere('Where each ₹100 of revenue goes') },
  earnvs: { help: elsewhere("Two companies' results side by side") },
  shareholding: { help: elsewhere('Who owns a company') },
  holdtrend: { help: elsewhere('Who owns a company, by quarter') },
  fiishift: { help: elsewhere('What foreign and Indian institutions hold') },
  promotershift: { help: elsewhere('How the promoter stake has changed') },
  publicfloat: { help: elsewhere('Shares held by the public') },
  holdvs: { help: elsewhere("Two companies' owners side by side") },
  divhistory: { help: elsewhere('The dividends a company paid') },
  divgrowth: { help: elsewhere('How a dividend has grown') },
  concall: { help: elsewhere("A company's earnings calls") },
  insiderlanes: { help: elsewhere('Insider disclosures by who filed') },
  regime: { help: "The market's state today: how many stocks are in an uptrend, new highs and lows, and volatility" },
  strategies: { help: 'The rules in the playbook and how each did in a backtest' },
  data: { help: 'AI models and market data kept in this browser: download, refresh or delete' },
  alert: { help: 'A list of prices to watch for, kept in this browser and shown next to the latest close' },
  artifacts: { help: 'Browse every chart and table here by topic, and when to use each' },
  redflags: { help: 'Warning signs in the stocks you watch or type: F&O ban, steep falls and high volatility' },
};

/**
 * Charts that show something else here than in the Android app, which has the user's holdings, company accounts and five years of prices.
 * By command, or by the chart's own id.
 */
const CHART_WORDING: Record<string, Partial<Pick<VisualSpec, 'name' | 'whenToUse' | 'decision' | 'command'>>> = {
  correlation: { name: 'How stocks move together', whenToUse: 'See which large stocks moved together day to day over the past year', decision: 'Which stocks would rise and fall at the same time' },
  move: { name: 'What a rise or fall would do', whenToUse: 'See what a share would be worth after a rise or fall of any percent', decision: 'How much a fall or a rise would matter', command: '/move 15 SBIN' },
  fd: { name: 'Fixed deposit vs other ways to keep money', whenToUse: 'Compare what a fixed deposit pays with the other choices over the same years', decision: 'Whether the risk taken has paid more than a deposit' },
  deepcompare_duel: { name: 'Two stocks on six measures', whenToUse: 'Put two stocks side by side on growth, the past year, steadiness, deepest fall, trend and delivery', decision: 'Where each of the two is stronger' },
  deepcompare_table: { name: 'Two stocks, measure by measure', whenToUse: 'Check every figure behind a comparison of two stocks' },
  deepcompare_verdict: { name: 'Do two stocks move together?', whenToUse: 'See how alike the daily moves of two stocks were over the past year', decision: 'Whether holding both spreads the risk' },
  why_netbars: { name: 'Why it moved: market, sector, stock' },
  dcf_table: { name: 'Worth at three growth rates', whenToUse: 'Compare what a share is worth under three growth rates' },
  dcf_verdict: { name: 'What the worth rests on', whenToUse: 'See which figures you typed, which are assumed and how to change them', decision: 'Whether the assumptions are fair' },
  dcf_curve: { name: 'Worth at each growth rate', whenToUse: 'See how the worth of a share changes with the growth you assume, and the growth a price counts on' },
  dcf_football: { name: 'How far the worth shifts', whenToUse: 'See how much a little more or less growth or return changes the worth', decision: 'Which assumption matters most' },
  scorecard_radar: { whenToUse: "See a stock's past year at a glance: return, steadiness, deepest fall, trend and delivery" },
  pairs_overlay: { name: 'Price ratio of two stocks and its usual range', whenToUse: 'See whether one stock has run ahead of another compared with the past 60 sessions', decision: 'Whether the gap between the two is unusual' },
  corpdna_table: { name: 'Traits and the share of peers behind', whenToUse: "Read each trait's figure and how many of its peers it is ahead of, now and a year ago" },
  memberships_table: { name: 'The indices a stock is in', whenToUse: 'Read which NSE indices hold a stock, and how each did in a day and a year' },
  mindmap_mindmap: { name: 'Mind map of one stock', whenToUse: "See one stock's price, risk, trend, sector peers and news on one page" },
  profile_table: { name: 'Who the company is', whenToUse: 'Read its exchanges, codes, industry, size group and what it trades', decision: 'Whether this is the company you meant' },
  snapshot_kpis: { name: 'Averages, money traded and delivery', whenToUse: 'Read the averages, the value traded and how much was bought to keep' },
  storyline_annotline: { name: 'A year of price with its biggest days', whenToUse: 'See where the three best and three worst days of the year fell', decision: 'Which days to look into' },
  storyline_table: { name: 'The days that mattered', whenToUse: 'Read each big day with the move of the stock and of the Nifty 50', decision: 'Whether a big day was its own or the market’s' },
  vintage_table: { name: 'Return of each sector peer since its first price', whenToUse: 'Read how long prices are held for each peer and what it returned since', decision: 'Which peer has done best over the longest time' },
  vintage_multiline: { name: 'Stock, sector and market from the first price', whenToUse: 'Follow a stock against its sector index and the Nifty 50 over all the history held' },
  flow: { command: '/flow HDFCBANK' },
  profitbridge: { command: '/profitbridge HDFCBANK' },
  deepcompare_multiline: { name: 'Growth of ₹100 in each stock', whenToUse: 'See how the same money grew in each of two stocks over the price history held, or over the period typed' },
  ta_overlay: { whenToUse: 'See a year of price against its 20, 50 and 200-day averages' },
  drawdown_underwater: { whenToUse: 'See how far below its highest close so far a stock has been, day by day, over the price history held' },
  fscore_verdict: { name: 'Nine checks, counted', whenToUse: 'See how many of nine checks on price trend, risk and delivery the stock passes', decision: 'Whether the trend and the risk look sound' },
  mood_bars: { name: 'Sector moves behind the mood', whenToUse: "See which NSE sectors rose and fell in the last session", decision: 'Which sectors carried the market' },
  foban_table: { name: 'Stocks in the F&O ban', whenToUse: 'Read the full list of stocks in the ban period' },
  expmove_table: { name: 'Straddle and heaviest strikes by expiry', whenToUse: "Read each expiry's straddle cost, put-call ratio and the strikes with the most open contracts" },
  oiwall_table: { name: 'Heaviest strikes and the biggest changes', whenToUse: "Read the strikes where open contracts changed most today, and the heaviest strikes of each expiry" },
  goal: { name: 'Goal progress and time', whenToUse: 'See how far a starting sum is from a target and the years it needs', decision: 'Whether the goal can be reached at a realistic return' },
};

/** Where the commands and charts of the Portfolio group that need no holdings belong. */
const GROUP_OF: Record<string, [string, string]> = { health: ['STOCK', 'Stock'], montecarlo: ['TOOLS', 'Tools'], glidepath: ['TOOLS', 'Tools'] };
const FAMILY_OF: Record<string, string> = { glidepath: 'WEALTH', montecarlo: 'WEALTH' };

const ANOMALY_LAB = { group: 'ALGO_LAB', groupTitle: `${ALGO_COUNT}-Algo Lab`, needsWeb: false, method: '', visualCount: 0, renderers: [] };
const WEB_COMMANDS: CommandMeta[] = [
  { id: 'algos', usage: '/algos catalog', help: `Browse all ${ALGO_COUNT} anomaly detectors by family`, ...ANOMALY_LAB },
  { id: 'ace', usage: '/ace', help: 'See and edit the rules the chat has learned from your feedback, kept in this browser', ...ANOMALY_LAB, groupTitle: 'ACE Memory' },
  { id: 'runalgo', usage: '/runalgo cusum SBIN', help: 'Run one anomaly detector over the leading stocks, or on one stock', ...ANOMALY_LAB },
];

/** The charts each example command really draws here, written by scripts/drawable-visuals.mjs (npm run visuals). */
const DRAWS = drawable as Record<string, string[]>;

/** `draws` is for the script that writes the list: it has to try every chart, so it passes null. */
export function toWebCatalog(raw: CatalogData, draws: Record<string, string[]> | null = DRAWS): CatalogData {
  const shortName = new Map(raw.families.map((f) => [f.id, f.short]));
  const visuals = raw.visuals
    .filter((v) => !NEEDS_HOLDINGS.has(v.cmd))
    .map((v): VisualSpec => {
      const family = v.family === 'PORTFOLIO' ? FAMILY_OF[v.cmd] || 'QUANT_RISK' : v.family;
      return { ...v, family, familyShort: shortName.get(family) || v.familyShort, command: webExample(v.command), ...(CHART_WORDING[v.id] || CHART_WORDING[v.cmd]) };
    })
    .filter((v) => !draws || draws[v.command]?.includes(v.renderer))
    .map((v, i) => ({ ...v, num: i + 1 }));

  const listed = raw.commands
    .filter((c) => !NEEDS_HOLDINGS.has(c.id))
    .map((c): CommandMeta => {
      const renderers = visuals.filter((v) => v.cmd === c.id).map((v) => v.renderer);
      const [group, groupTitle] = c.group === 'PORTFOLIO' ? GROUP_OF[c.id] || ['MARKET', 'Market'] : [c.group, c.groupTitle];
      const text = { usage: webExample(c.usage), help: webExample(c.help), method: webExample(c.method) };
      return { ...c, ...text, group, groupTitle, renderers, visualCount: renderers.length, ...WORDING[c.id] };
    });
  const commands = [...listed, ...WEB_COMMANDS.filter((c) => !listed.some((x) => x.id === c.id))];
  const families = raw.families
    .map((f) => {
      const own = visuals.filter((v) => v.family === f.id);
      return { ...f, total: own.length, d3: own.filter((v) => v.d3).length };
    })
    .filter((f) => f.total > 0);
  const offered = (ids: string[]) => ids.filter((id) => !NEEDS_HOLDINGS.has(id));
  const charts = visuals.filter((v) => v.d3);

  return {
    ...raw,
    commands,
    visuals,
    families,
    sameSubject: raw.sameSubject.map(offered),
    sameMarket: raw.sameMarket.map(offered),
    aliases: { ...raw.aliases, ...ALIASES },
    counts: {
      commands: commands.length,
      terminalFeatures: commands.filter((c) => c.group !== 'CHAT').length,
      visuals: visuals.length,
      d3Visuals: charts.length,
      chartTypes: new Set(charts.map((v) => v.renderer)).size,
      families: families.length,
    },
  };
}
