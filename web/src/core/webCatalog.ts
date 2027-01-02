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
const ALIASES: Record<string, string> = { playbook: 'ace', score: 'scorecard', beta: 'stockbeta', mutual_funds: 'amfi', map: 'heatmap' };

/** An example command, or help text, with an allowed company in place of Infosys. For examples only: never for what a user typed. */
export function webExample(text: string): string {
  return text
    .replace(/^(\/\w+) INFY TCS\b/, '$1 RELIANCE HDFCBANK')
    .replace(/\bINFY\b/g, 'SBIN')
    .replace(/\bInfosys\b/g, 'State Bank of India');
}

/** Help that promised holdings, a broker link or a grey-market premium, in terms of what the website really shows. */
const WORDING: Record<string, Partial<Pick<CommandMeta, 'usage' | 'help' | 'method'>>> = {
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
  regime: { help: "The market's state today: how many stocks are in an uptrend, new highs and lows, and volatility" },
  anomalies: {
    help: 'Leading NSE stocks that did something unusual for themselves in the last session. Name one stock, an index or sector, or a kind of signal to narrow it',
    method: `Ten detectors run over the leading NSE stocks: unusual moves, a change of pace, heavy volume, high delivery and moves the Nifty 50 does not explain, each for rises and for falls. Words such as "volatility squeeze" run the detectors that fit them instead, and a stock's name runs all ${ALGO_COUNT} on it. The name of an index or sector keeps to its stocks. Only closes, volume and delivery are used.`,
  },
  strategies: {
    help: 'The strategies in the playbook: how the ones that use prices did over the past year, and the stocks each picks now',
    method: 'Each rule picks stocks at every month end from the closes up to that day and holds them in equal parts for the month. Its year is set beside all the leading stocks in equal parts and the Nifty 50. Brokerage, taxes and dividends are left out, and the test uses the list of leading stocks as it is today.',
  },
  screen: {
    help: 'Run one strategy by name: its rule, the stocks it picks now and what it made over the past year',
    method: 'The rule is applied to the last close of the leading NSE stocks. For the past year it picks again at every month end from the closes up to that day. Brokerage, taxes and dividends are left out, and the test uses the list of leading stocks as it is today.',
  },
  screens: {
    help: 'Search public stock screens from Screener.in by idea, such as low debt: what each one asks for, and a link to run it there',
    method: 'Whole words are looked for in the name, themes and rule of each screen. Those with all the words come first. Screens that repeat the rule of another are left out.',
  },
  find: {
    help: 'Leading NSE stocks that meet conditions in plain words, such as above 200 day, near 52 week high, oversold, up 20% in a year',
    method: 'Each condition is read from your words and shown with the number of stocks that meet it alone. A stock has to meet all of them. Words that cannot be checked are named. It uses closing prices, volume and delivery; there are no company accounts here.',
  },
  data: { help: 'AI models and market data kept in this browser: download, refresh or delete' },
  alert: { help: 'A list of prices to watch for, kept in this browser and shown next to the latest close' },
  artifacts: { help: 'Browse every chart and table here by topic, and when to use each' },
  peersmap: { help: "A stock among its sector peers: 1-year return against volatility" },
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
  deepcompare_duel: { name: 'Two stocks on six measures', whenToUse: 'Put two stocks side by side on growth, steadiness, deepest fall, return for the risk and delivery' },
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
  { id: 'algos', usage: '/algos catalog', help: `The ${ALGO_COUNT} anomaly detectors by family, or those that fit a word such as rsi`, ...ANOMALY_LAB },
  { id: 'ace', usage: '/ace', help: 'The rules the chat follows and those it learned from your likes and dislikes, kept in this browser', ...ANOMALY_LAB, groupTitle: 'ACE Memory' },
  { id: 'runalgo', usage: '/runalgo cusum SBIN', help: 'Run one detector over the leading stocks, with how often it was right before, or on one stock, index or sector', ...ANOMALY_LAB },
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
