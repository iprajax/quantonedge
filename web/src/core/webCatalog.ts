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
  regime: { help: "The market's state today: how many stocks are in an uptrend, new highs and lows, and volatility" },
  strategies: { help: 'The rules in the playbook and how each did in a backtest' },
  data: { help: 'AI models and market data kept in this browser: download, refresh or delete' },
  alert: { help: 'A list of prices to watch for, kept in this browser and shown next to the latest close' },
  artifacts: { help: 'Browse every chart and table here by topic, and when to use each' },
  peersmap: { help: "A stock among its sector peers: 1-year return against volatility" },
  redflags: { help: 'Warning signs in the stocks you watch or type: F&O ban, steep falls and high volatility' },
  // Price charts and statistics of one stock: desks/stock.ts. The price data holds closes and the value traded, no opens, highs or lows.
  chart: { usage: '/chart SBIN 6m', help: 'A line of daily closes with the average value traded each month (1w, 1m, 3m, 6m, ytd, 1y, 2y, 3y or max)' },
  price: { help: 'The latest close, the change on the day and where it stands in its past year' },
  quote: { help: 'Close, place in the past year, value traded, delivery, and the change over each period against the Nifty 50' },
  history: { help: 'Each close of the past month with the value traded; add a day, month or year, such as /history SBIN Mar 2026' },
  ta: { help: 'Close against its 20, 50 and 200-day averages and Bollinger band, with RSI, volatility and the value traded' },
  rsi: { help: 'RSI over 14 days, when it was last above 70 or below 30, and what the price did after' },
  macd: { help: 'MACD (12, 26, 9) with its signal line, the last crossings and what the price did until the next' },
  drawdown: { help: 'How far it fell from its highest close, its deepest falls with dates, and how long each took to make good' },
  returns: { help: 'Price change over 1 week to 3 years and in each calendar year, against the Nifty 50; add 3y or 2025 to pick one' },
  seasonality: { help: 'Price change in each month of each year held, with the average of each month; add a month to pick one' },
  levels: { help: 'Support and resistance: the prices where its close turned before, and how far away each is' },
  volatility: { help: 'How widely it swings: 30-day volatility over the past year and where it stands in its own range' },
  cmvolt: { help: "Daily and yearly volatility by NSE Clearing's formula, worked out here from closes, for one stock or all leading ones" },
  kelly: { help: 'What the Kelly formula gives for its past up and down days, and why not to rely on it' },
  var: { help: 'How much it lost on one day in 20 and one in 100 (value at risk), on ₹1 lakh or an amount you type' },
  sortino: { help: 'Sortino, Sharpe and Calmar ratios: the return for the risk taken, over 3 years, beside the Nifty 50' },
  ulcer: { help: 'Ulcer Index: one number for how deep and how long its falls were over 3 years, beside the Nifty 50' },
  rs: { help: 'Relative strength: whether it has lately been leading or lagging the Nifty 50, and since when' },
  squeeze: { help: 'Whether its Bollinger bands are unusually tight, and how far it moved after past squeezes' },
  breakout: { help: 'Whether it closed above or below its range of the last 20 and 55 sessions' },
  supertrend: { help: "Supertrend needs each day's high and low, which are not held here: see the nearest measures that work" },
  fib: { help: 'Fibonacci levels between its highest and lowest close of the past year, and which are nearest' },
  pivots: { help: "Pivot points need the day's high and low, which are not held here: see the nearest measures that work" },
  mtf: { help: 'Its trend over the short, medium and long term: the close against its 20, 50 and 200-day averages' },
  avwap: { help: 'The average price paid for it since a year ago, since its highest and since its lowest close' },
  gapcheck: { help: "Overnight against daytime moves need each day's opening price, which is not held here: see what closes do show" },
  stockbeta: { help: 'Beta against the Nifty 50: how far it moves when the index moves 1%, and how much the index explains' },
  skew: { help: 'The shape of its daily returns: whether the big surprises were falls or rises, and how often they came' },
  hurst: { help: 'Hurst exponent: whether its moves tend to carry on or turn back, tested against pure chance' },
  zscore: { help: 'How far the close is from its 20, 50 and 200-day averages, in standard deviations' },
  atr: { help: "Average daily move from close to close; a true ATR needs each day's high and low, which are not held here" },
  adx: { help: 'How strong its trend is, from closes alone (efficiency ratio); ADX itself needs highs and lows not held here' },
  stoch: { help: 'Where the close stands in its range of 14 sessions (stochastic %K and %D, worked out from closes)' },
  cci: { help: 'Commodity Channel Index over 20 days, worked out from closes: whether it is unusually far from its average' },
  obv: { help: 'On-balance volume against the price: whether more shares traded on rising or on falling days' },
  mfi: { help: 'Money Flow Index over 14 days, worked out from closes: the share of value traded on days it rose' },
  roc: { help: 'Rate of change: how much it rose or fell over the last 3 months, drawn over 2 years, and over other periods' },
  winrate: { help: 'How often it rose, by day and by month over 3 years, and how big the rises and falls were' },
  cagrbench: { help: 'Growth a year over 3 years against the Nifty 50 and gold, and what ₹100 became in each' },
  delivtrend: { usage: '/delivtrend SBIN', help: 'Share of its trades taken for delivery on the latest day against all NSE stocks; earlier days are not held' },
  liquidity: { help: 'How much of it is traded: the latest day against its own past year, and month by month' },
  volprofile: { help: 'At which prices most of its shares traded over 6 months, counting each day at its close' },
  heikin: { help: "Heikin-Ashi candles need each day's open, high and low, which are not held here: see what closes do show" },
  candlestats: { help: "Candle patterns need each day's open, high and low, which are not held here: see what closes do show" },
  rangeexp: { help: 'Whether its daily moves are growing or shrinking: the last 10 days against the last 100, from closes' },
  swingmap: { help: 'Its big swings up and down of 10% or more (5% for an index) with dates; add another size to change it' },
  trendage: { help: 'How old its long trend is: sessions since the 50-day average crossed the 200-day one, and past trends' },
  monthheat: { help: 'How each calendar month went in every year held, on a dial and in a table' },
  yearpath: { help: 'The path of one year against the average of the other years held' },
  dowstats: { help: 'Average change and share of up days for each weekday, and whether it is more than chance' },
  streaks: { help: 'How many closes in a row it has risen or fallen, its longest runs, and how often a run went on' },
  turnofmonth: { help: 'Returns on the last session of a month and the first three of the next, against any other four' },
  volcone: { help: 'Its volatility now against its own past, over look-backs of 10 to 250 sessions' },
  rangestats: { help: 'How far it moves in a day from close to close: a usual day, a big day, by year and by weekday' },
  gapstats: { help: "Opening gaps need each day's opening price, which is not held here: see the nearest measures that work" },
  volregime: { help: 'Its calm, normal and stormy spells drawn on the price, and what the price did in past storms' },
  volclusters: { help: 'Whether its big days come in bunches, and how long the unrest after one lasts' },
  tailrisk: { help: 'Its extreme days against what a bell curve expects, with the biggest falls and rises and their dates' },
  volvs: { help: 'Which of two stocks or indices swings more: now, over the past year and on their worst days' },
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
  // Price charts and statistics of one stock (desks/stock.ts), worked out from about three years of closes.
  quote_gauge: { name: 'Place in the past year', whenToUse: 'See where the latest close sits between the lowest and highest close of the past year' },
  cagrbench_multiline: { whenToUse: 'Compare what ₹100 in a stock, the Nifty 50 or gold became over three years' },
  returns_netbars: { name: 'Price return by period, one week to three years', whenToUse: 'See the price return over each period from one week to three years, with the Nifty 50 on tap' },
  volvs_table: { name: 'Two stocks side by side on risk', whenToUse: 'Compare volatility, big days, worst day and deepest fall of two stocks in one table', decision: 'Which of the two has been the rougher one' },
  volvs_multiline: { whenToUse: 'See which of two stocks has swung more over the past year and when that changed' },
  adx_oscillator: { name: 'Trend strength from closes', whenToUse: 'See how much of its daily moves went one way: a stand-in for ADX, which needs highs and lows', decision: 'Whether the move is a trend or only noise' },
  avwap_overlay: { name: 'Price with the average price paid', whenToUse: 'See the average price paid by everyone who bought since a year ago, since the high or since the low' },
  cci_oscillator: { name: 'CCI over 20 days, on closes', whenToUse: 'See how unusual the distance of the close from its 20-day average is' },
  fib_overlay: { name: 'Price with Fibonacci levels', whenToUse: 'See where a stock sits between its highest and lowest close of the past year and which Fibonacci level is nearest' },
  levels_overlay: { name: 'Price with support and resistance', whenToUse: 'See the prices where the close turned before, drawn on a year of closes', decision: 'Which earlier turning point is nearest' },
  mfi_oscillator: { name: 'Money Flow Index, on closes', whenToUse: 'See what share of the value traded came on days the price rose' },
  rangeexp_oscillator: { name: 'Size of daily moves, 10 days against 100', whenToUse: 'See whether its daily moves are growing or shrinking against their own usual size' },
  rangeexp_histogram: { name: 'How big its daily moves were', whenToUse: 'See how the latest move compares with every session of the past year', decision: 'Whether the latest day was unusually quiet or wild' },
  rangestats_violin: { name: 'Daily moves by year', whenToUse: 'See how far it moved from close to close on a usual day in each year' },
  rangestats_table: { name: 'How big a day gets, in % and rupees', whenToUse: 'Read how far it moves on a usual day, a big day and its biggest day', decision: 'What size of move is ordinary for this stock' },
  rangestats_netbars: { name: 'Usual move by weekday', decision: 'Whether the weekday matters' },
  rsi_oscillator: { whenToUse: 'Check whether recent gains or losses have dominated, over the past year' },
  stoch_oscillator: { name: 'Stochastic %K and %D, on closes', whenToUse: 'See where the close sits in the range of its last 14 closes and how that has swung' },
  swingmap_netbars: { whenToUse: 'See how big each recent swing of 10% or more was, next to the present one' },
  trendage_table: { name: 'Each trend with its dates', whenToUse: 'Read when each up or down trend began, how long it lasted and what the price did over it' },
  volprofile_table: { name: 'Where the shares changed hands', whenToUse: 'Read the busiest price and the edges of the zone that holds 70% of the shares traded' },
  volprofile_volprofile: { name: 'Shares traded at each closing price' },
  atr_oscillator: { name: 'Average daily move, 6 months', whenToUse: 'See how far a stock moves from close to close on average and whether that is widening', decision: 'What size of daily move is normal now' },
  cmvolt_table: { name: 'Calmest and wildest leading stocks', whenToUse: "Read the steadiest and the most volatile leading stocks by NSE Clearing's formula" },
  cmvolt_screenmap: { name: "One stock's volatility among the leading stocks", whenToUse: 'Place a stock among the leading NSE stocks by volatility' },
  cmvolt_screenmap2: { name: 'How volatile the leading stocks are', whenToUse: 'See the spread of yearly volatility across the leading NSE stocks and where the middle sits' },
  kelly_curve: { name: 'The Kelly curve of its past days', whenToUse: 'Learn how the Kelly formula works and how staking more than it says makes growth lower', decision: 'How little a past record proves' },
  skew_histogram: { name: 'Daily returns, with the extreme days marked' },
  tailrisk_verdict: { decision: 'Whether a bell curve understates its risk' },
  tailrisk_divbars: { whenToUse: 'See its five biggest one-day falls and rises and when they happened' },
  var_table: { name: 'Loss on a bad day, in rupees', whenToUse: 'See what its past bad days would have cost on ₹1 lakh' },
  var_histogram: { decision: 'How big a one-day loss has been usual' },
  seasonality_matrix: { whenToUse: "See every month's price change for the years held in one grid, with each month's average" },
  yearpath_table: { name: 'First and second half of each year', whenToUse: 'Read how each year held split into its two halves', decision: 'Whether gains came early or late' },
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
