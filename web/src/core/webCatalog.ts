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
  setup: { help: 'What is loaded and ready here, and how to add an AI model or save every price history' },
  web: { help: 'Search the web for what you type, with the sources' },
  sync: { help: 'Look for newer prices, news, fund prices and exchange rates, and show the date of each' },
  brief: { help: 'The market in brief: trend, the week, sectors and unusual moves' },
  ipo: { help: 'Open and upcoming IPOs, how many times each is subscribed, and recent listings' },
  gmp: { usage: '/gmp', help: 'Why no grey-market figure is shown here, and the official IPO demand instead' },
  fd: { help: 'A fixed deposit over some years, next to PPF, a savings account, the Nifty 50, gold or a stock you name' },
  move: { usage: '/move 15 SBIN', help: 'What shares would be worth after a rise or fall, and when the price was last there' },
  tax: { usage: '/tax 4 lakh', help: 'Tax and charges on a profit from selling shares, by how long they were held' },
  goal: { help: 'Years to reach an amount, and the monthly saving that gets there sooner' },
  grow: { help: 'What one amount grows to, and what that will buy after prices rise' },
  sip: { help: 'A monthly SIP at a return you choose or, with a stock or index, what it really became' },
  stepup: { help: 'A SIP raised by some percent every year, next to one kept flat' },
  swp: { help: 'How long savings last when a fixed amount is taken out every month' },
  emi: { help: 'Loan instalment, total interest, and how much of each year goes to interest' },
  retire: { help: 'Savings needed to retire, and the monthly saving that gets there' },
  lumpsum: { help: 'One amount invested at once or spread monthly, at a return you choose or, with a stock, in real prices' },
  fire: { help: "Savings needed to live without a salary: 25, 30 and 40 times a year's spending (spending a month)" },
  regime80c: { help: 'Income tax on a salary in the old and new regime, and the deductions at which the old one wins' },
  debtladder: { help: 'Emergency money in three parts: at once, in a day and in a few days (spending a month)' },
  glidepath: { help: 'Shares, debt and gold by age, under a rule of thumb (your age)' },
  xirr: { help: 'The yearly return you got, before and after price rises (put in, worth now, years)' },
  margincheck: { help: 'How far shares can fall before borrowed money takes all of yours (times your money, margin to keep)' },
  breakeven: { usage: '/breakeven SBIN', help: 'How far a stock is below its high and the rise it needs to get back, or the same for a fall you type' },
  divladder: { help: 'Savings needed for a monthly income from dividends, at the yields NSE publishes (income a month)' },
  help: { help: 'Every command by group, or the ones for a word you type' },
  deskindex: { help: 'Every command on one card, by group' },
  learn: { help: 'A way of choosing stocks explained: the idea, why it has worked, when it fails and how to read it' },
  correlation: { help: 'How stocks move together: a grid of daily-return correlations over the past year' },
  montecarlo: { help: 'A thousand possible results of saving monthly, from how the Nifty 50 has moved (years, monthly amount)' },
  health: { help: "One stock's price against its 50 and 200-day averages and its high, with the weak signs counted" },
  watch: { help: 'Your watchlist, or the stocks you type: the close, the day, the year and how far below the high' },
  fscore: { help: 'Nine checks on one stock: price trend, risk and how much is bought for delivery' },
  regime: { help: "The market's state today: how many stocks are in an uptrend, new highs and lows, and volatility" },
  strategies: { help: 'The rules in the playbook and how each did in a backtest' },
  data: { help: 'What market data is kept in this browser, the date of each part, and where to change it' },
  alert: { help: 'Price alerts on closing prices: above, below, or a big move in a day. Checked while this site is open' },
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
  tax: { name: 'From profit to what is left', whenToUse: 'See how charges and tax shrink a profit on shares' },
  watch_quadrant: { name: 'A year of each stock, and how near its high', whenToUse: 'Place several stocks by their change in a year and by how far they are below their one-year high' },
  watch_tickerwall: { name: 'Several stocks at a glance', whenToUse: 'Put several stocks side by side: the latest close, the change on the day and the past month' },
  health_kpis: { name: 'How one stock has moved', whenToUse: 'Read a stock\'s change over one month, three months and a year, and how much its price swings' },
  health_overlay: { whenToUse: 'See a year of closes with the 50- and 200-day averages and the one-year high' },
  breakeven_table: { name: 'Gain needed after each fall', whenToUse: 'Look up what is left after a fall, and the gain needed to get back' },
  margincheck_table: { name: 'What a fall does to borrowed money' },
  margincheck_curve: { name: 'Your money as shares fall, with and without borrowing', whenToUse: 'See how borrowing makes a fall larger, and where your own money runs out' },
  montecarlo_table: { name: 'Poor, middle and good results', whenToUse: 'Compare a poor, a middle and a good result with the money paid in' },
  montecarlo_verdict: { name: 'How often it beats a fixed deposit', whenToUse: 'Read how many of a thousand possible results end above a fixed deposit, and how many end in a loss' },
  montecarlo_fan: { name: 'Possible results, year by year', whenToUse: 'See how far apart the results of saving monthly could be, from a poor one to a good one' },
  glidepath_glide: { name: 'Shares, debt and gold from age 20 to 75', whenToUse: 'See how a rule of thumb moves savings from shares to deposits and bonds with age' },
  divladder_bars: { name: "Money needed at each index's dividend yield", whenToUse: 'See how much money a monthly income from dividends needs at the yields NSE publishes' },
  divladder_table: { name: 'Index yields and the money each would need', whenToUse: 'Rank indices by dividend yield, with the money each would need' },
  debtladder: { name: 'Emergency money by how fast it can be had', whenToUse: 'See how much to keep at once, within a day and within a few days' },
  fire_balance: { name: 'Savings needed to stop working, by year', whenToUse: 'See how the amount needed rises each year you wait, at 25, 30 and 40 times a year\'s spending' },
  fire_table: { name: "25, 30 and 40 times a year's spending", whenToUse: 'Compare the three amounts today and in the years ahead' },
  grow: { name: 'Growth of one amount', whenToUse: 'See what an amount grows to over the years, and what that will buy after prices rise' },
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
    sameSubject: [...raw.sameSubject.map(offered), ['drawdown', 'breakeven']],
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
