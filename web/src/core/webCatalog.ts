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
  positioning: { help: "Who holds index futures and options now: FIIs, DIIs, brokers and clients, long and short, and each group's net" },
  partoi: { help: "FIIs, DIIs, brokers and clients in futures: what share of each group's open contracts gains from a rise, and the net" },
  partvol: { help: 'Share of F&O trading by group is not updated here: the last day recorded, and who has contracts open now' },
  oispurts: { help: 'Stocks and indices whose open options grew or shrank the most in the day' },
  optionchain: { help: 'Open calls and puts at the strikes around the price, with closing prices, for the nearest expiry' },
  pcr: { help: 'Put-call ratio of each expiry, counted from open contracts, and how to read it' },
  maxpain: { help: 'The level at which option buyers would be paid the least at expiry, and the pay-out at every other level' },
  ivsmile: { help: 'The yearly volatility that option prices assume at each strike, worked out from closing prices' },
  straddle: { help: 'Cost of one call and one put at the strike nearest the price, and the move it pays for, by expiry' },
  oichange: { help: 'Strikes where the most option contracts were opened and closed in the day' },
  expiries: { help: 'Every expiry date NSE lists for an index or stock, the days left and the move options allow for' },
  oiwall: { help: 'The strikes with the most open puts below the price and the most open calls above it, and what changed in the day' },
  oiladder: { help: 'Strike by strike: how many calls and puts were opened or closed in the day, with closing prices' },
  oishift: { help: 'Where open options moved in a day: the heaviest strikes, the average strike and the put-call ratio, before and now' },
  strikeheat: { help: 'Open puts and calls by strike and expiry on one board, and the change in the day' },
  ivsmirk: { help: 'How much more volatility puts below the price assume than calls equally far above it, by expiry' },
  ivterm: { help: "Volatility assumed by each expiry's options, against India VIX and what the price really did" },
  expmove: { help: "The range each expiry's option prices allow for, and how often the price stayed inside such a range before" },
  gex: { help: 'Option gamma by strike, by the usual model: where it is largest and where its sign would change' },
  lotvalue: { help: 'What one F&O lot of a stock or index is worth, and how much it usually moves in a day' },
  expiryweek: { help: 'Monthly expiry weeks against other weeks: average change, size of the move and how often it rose' },
  foban: { help: "Stocks in NSE's F&O ban for the next session, and what the ban means" },
  banstreak: { help: 'Stocks in the F&O ban now. Past lists are not updated here; the last ones recorded are shown with their date' },
  vix: { help: 'India VIX at the last close: its place in the past year, the usual Nifty day it implies, and what options and the Nifty itself say' },
  voldays: { help: 'Calm and stormy spells of India VIX since December 2023, the Nifty through them, and what it did in the month after' },
  etfs: { help: 'The most traded ETFs, with price and day change. Add a word such as gold, bank or nasdaq to filter' },
  etfmap: { usage: '/etfmap [equity|commodity]', help: "Where ETF money traded in the last session, by what the ETFs follow, with the day's and the year's change" },
  etfpremium: { help: 'How far ETF prices closed from their NAV, for the ETFs whose NAV of the day is held here' },
  etftrack: { help: "One ETF's closing price against its NAV over the past year: how far apart, and on which days" },
  sgb: { help: 'Sovereign gold bonds that traded in the last session: price, day change, units and when each matures' },
  sgbmap: { help: 'Sovereign gold bonds compared: the price of the same gram of gold, by years left to maturity' },
  gold: { help: 'Gold through the funds and bonds that hold it, at the last close. The price per 10 grams is shown as last recorded' },
  goldinr: { help: "Gold in rupees year by year, by a gold fund's price, with the last recorded split into the dollar price and the rupee" },
  goldsilver: { help: 'Gold against silver over a year, by the funds that hold them, and the gold-silver ratio as last recorded' },
  fund: { help: 'A mutual fund by name: latest NAV, returns over 1 month to 5 years, its falls and the NAV chart' },
  amfi: { help: "The latest NAV of any direct growth plan in AMFI's daily list, by name or scheme code" },
  mfcat: { usage: '/mfcat [equity|debt|index]', help: "How many mutual funds there are of each kind, counted from AMFI's daily list" },
  amcmap: { usage: '/amcmap [equity|debt]', help: 'Fund houses by the number of funds they run, in all or of one kind' },
  mfrank: { help: 'All direct plans of one kind of fund ranked by 1-year or 3-year return, from their past NAVs' },
  mfrisk: { help: 'The best 3-year funds of one kind: return against how much the NAV swung, and the deepest fall' },
  tergap: { help: 'What the extra yearly cost of a regular plan takes out of a SIP: monthly sum, years, then return and cost gap if you like' },
  cashpark: { help: 'What a year in an arbitrage fund, a liquid fund and a bank deposit leaves after tax: amount, then yield and tax slab if you like' },
  rupeecost: { help: 'Average price paid by a monthly SIP in the real Nifty 50, against the index now: sum a month, then months' },
  global: { help: 'World indices as last recorded, with their date, and the funds on NSE that follow overseas shares at the last close' },
  globalheat: { help: 'Nine world indices over 1 week to 2 years as last recorded, with their date, and overseas funds on NSE now' },
  fx: { help: 'The rupee against the US dollar, euro, pound, yen and dirham today, and the dollar a year ago. Type an amount to convert it' },
  fxboard: { help: "The rupee against six currencies: today's rates, and its change over 3 months and a year as last recorded" },
  commodities: { help: 'Gold and silver in rupees at the last close, and world prices of metals, crude and gas as last recorded' },
  metals: { help: 'Gold and silver in rupees at the last close, and platinum and copper as last recorded' },
  crypto: { help: 'Bitcoin and ether as last recorded, with the date. Crypto prices are not updated here' },
  inflation: { help: "India's consumer price inflation by year, the latest figure and the 10-year average, from the World Bank" },
  gdp: { help: "India's growth after inflation by year, the latest figure and the 10-year average, from the World Bank" },
  yields: { help: 'How Indian government bonds moved in the last session, and US yields and the dollar index as last recorded' },
  yieldcurve: { help: 'US yields from 3 months to 30 years as last recorded, and how Indian government bonds moved in the last session' },
  crudeinr: { help: 'Brent crude in rupees a barrel as last recorded, split into oil and the rupee, and Indian oil shares now' },
  dollarpulse: { help: 'The dollar in rupees today, and whether its last recorded year came from a strong dollar or a weak rupee' },
  riskon: { help: 'Are investors taking risk? Four signs over the past month: Nifty 50, US tech, gold and India VIX' },
  riskmeter: { help: 'India VIX and gold against Nifty, each within its range of the past year, and four foreign gauges as last recorded' },
  globalcorr: { help: 'Which overseas and metal funds on NSE moved most like Nifty 50 over the year, and foreign indices as last recorded' },
  usindia: { help: 'Nifty 50 against the S&P 500 as last recorded, and the US funds on NSE at the last close' },
  emvsindia: { help: 'Nifty 50 against the emerging-markets fund EEM as last recorded, and Nifty 50 now' },
  bankniftyratio: { help: 'Bank Nifty divided by Nifty 50 over a year: are banks doing better than the market?' },
  sectorcycles: { help: 'Bank Nifty divided by Nifty FMCG over a year: do investors prefer growth or safety?' },
  itfx: { help: "Nifty IT against the dollar's rise or fall in rupees over a year" },
  assetquilt: { help: 'Seven assets ranked best to worst in each calendar year held: shares, gold, silver, US tech and cash, in rupees' },
  crossasset: { help: 'Seven assets over one year in rupees: path, return against how much the price swung, and the deepest fall' },
  assetcorr: { help: 'Which assets rise and fall together: Nifty 50, mid and small caps, gold, silver and US tech' },
  indiaworld: { help: "India's growth and inflation against other large economies, World Bank yearly figures" },
  macroboard: { help: "India's growth, inflation, balance with the world and reserves over the years, against their ten-year averages" },
  macroclock: { help: "Each year of India's growth and inflation against its own usual year" },
  reserves: { help: "India's foreign reserves at each year-end, and the months of imports they would pay for" },
  tradebal: { help: 'What India earns and spends abroad each year, as a share of GDP' },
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
  expmove_table: { name: 'Move priced in against the past', whenToUse: "Read each expiry's expected move, the usual move and how often the price stayed inside" },
  oiwall_table: { name: 'Strikes with the most open contracts', whenToUse: 'Read the heaviest strikes, what changed there in the day and how far they are from the price' },
  positioning_kpis: { name: 'Who is long in index futures', whenToUse: "Read each group's share of index futures that gain from a rise, and its net" },
  expiries_netbars: { name: 'Days to each coming expiry', whenToUse: 'See how far away the next option expiries are' },
  expmove_curve: { name: 'Move priced in against the usual move', whenToUse: 'Compare the move options allow for with the average move of the past over as many sessions' },
  expmove_termcurve: { name: 'Range priced in, by expiry', whenToUse: "See the price range that each expiry's options pay for" },
  ivsmile_netbars: { name: 'Volatility nearest the price, by expiry', whenToUse: "Compare the volatility each expiry's options assume" },
  ivsmirk_table: { name: 'Puts against calls at the same distance', whenToUse: 'Read the volatility a put and a call equally far from the price assume' },
  ivsmirk_curve: { name: 'Volatility by distance from the price', whenToUse: 'Compare how much more volatility options far below the price assume, by expiry' },
  ivsmirk_netbars: { name: 'Puts minus calls, by distance', whenToUse: 'See how much more volatility a put assumes than the call equally far away' },
  ivterm_table: { name: 'Volatility nearest the price, by expiry', whenToUse: 'Read the strike and the volatility assumed for each expiry' },
  ivterm_netbars: { name: 'Volatility between two expiries', whenToUse: 'Find the stretch of days for which options assume the most volatility' },
  ivterm_termcurve: { name: 'Volatility by expiry against India VIX', whenToUse: 'See whether near or far expiries assume more volatility, next to India VIX and the last 20 sessions' },
  gex_verdict: { name: 'What the gamma model says', whenToUse: 'Read which side is larger and why this is a model and not data' },
  lotvalue_table: { name: 'Lots of the stocks with the most open options', whenToUse: 'Read lot size, value and usual daily move for the 14 leading F&O stocks' },
  lotvalue_scatter: { name: 'Lot value against the usual daily move', whenToUse: 'Compare leading F&O stocks by what a lot is worth and how much the share moves in a day' },
  oichange_scatter: { name: 'Largest changes by strike', whenToUse: 'See at which strikes the 12 largest changes were, and how many contracts are open there' },
  oiladder_table: { name: 'Strike by strike', whenToUse: 'Read the calls and puts opened or closed in the day at each strike, with closing prices' },
  oishift_table: { name: 'A day earlier and now', whenToUse: 'Read the heaviest strikes, average strikes and put-call ratio before and after the day' },
  oishift_netbars: { name: 'How far the heaviest and average strikes moved', whenToUse: 'See whether the heaviest strikes and the average strike moved up or down in the day' },
  oispurts_netbars: { name: 'Largest changes in open options', whenToUse: 'Find the stocks and indices whose open options grew or shrank the most' },
  oispurts_scatter: { name: 'Change against how much is open', whenToUse: 'Check whether a jump came in a name with many open options or few' },
  oiwall_termcurve: { name: 'Heaviest strikes by expiry', whenToUse: 'Compare the range between the most open puts below and the most open calls above, expiry by expiry' },
  optionchain_table: { name: 'Prices and open contracts by strike', whenToUse: 'Read the closing price and open contracts of each call and put near the price' },
  pcr_netbars: { name: 'Put-call ratio by expiry', whenToUse: 'Compare the put-call ratio of each expiry' },
  strikeheat_table: { name: 'Open contracts by expiry', whenToUse: "Read each expiry's open contracts, share, put-call ratio and max pain" },
  vix_sparkgrid: { name: 'India VIX over one year', whenToUse: 'See a year of India VIX closes, with its highest and lowest' },
  partoi_flowbars: { name: 'Index futures by group', whenToUse: 'See which groups hold more contracts that gain from a rise and which from a fall' },
  partvol_table: { name: 'Share of open contracts by group', whenToUse: "Read each group's share of all open contracts now" },
  etfs_netbars: { name: 'Most traded ETFs by value', whenToUse: 'See which ETFs traded the most in the last session, in all or for a theme such as gold' },
  etfmap_table: { name: 'What ETFs follow, by value traded', whenToUse: 'Read how many ETFs follow each index or metal, the value traded and the change' },
  etfmap_rankbars: { name: 'One-year change of what ETFs follow', whenToUse: 'Compare the past year of the indices and metals that ETFs follow' },
  etfpremium_table: { name: 'Prices of these ETFs', whenToUse: "Read each ETF's close, what it follows and the value traded" },
  sgb_netbars: { name: 'Most traded gold bonds', whenToUse: 'See which gold bonds traded the most units in the last session' },
  sgbmap_table: { name: 'Gold bonds by maturity', whenToUse: "Read each series' price, how it compares with the middle one, and when it matures" },
  sgbmap_scatter: { name: 'Gold bond prices by years to maturity', whenToUse: 'See which series cost more or less for the same gram of gold' },
  amfi_table: { name: 'Matching funds and their NAVs', whenToUse: 'Read the latest NAV of every direct growth plan that matches the words typed' },
  amcmap_table: { name: 'Fund houses and what they run', whenToUse: 'Read how many funds each house runs, and of which kind' },
  amcmap_rankbars: { name: 'Fund houses by number of funds', whenToUse: 'See which fund houses run the most funds, in all or of one kind' },
  mfcat_table: { name: 'Every kind of fund', whenToUse: 'Read how many funds there are of each kind' },
  mfcat_donut: { name: 'Funds by broad group', whenToUse: 'See how mutual funds split into equity, debt, hybrid, index funds and the rest' },
  globalcorr_divbars: { name: 'How closely funds and markets follow Nifty 50', whenToUse: 'See which overseas and metal funds moved most like Nifty 50 over the year' },
  riskon_divbars: { name: 'The signs over one month', whenToUse: 'See which of Nifty 50, US tech, gold and India VIX rose or fell in the month' },
  riskmeter_bullet: { name: 'Gauges within their one-year range', whenToUse: 'See where India VIX and gold against Nifty sit between their lowest and highest of the year' },
  assetcorr_table: { name: 'Every pair, strongest link first', whenToUse: 'Read how closely each pair of assets moved together over the year' },
  assetcorr_heatgrid: { name: 'How assets move together', whenToUse: 'See which assets rise and fall on the same days, in rupees' },
  assetquilt_table: { name: 'Change in each calendar year', whenToUse: "Read each asset's change in every full year held, and its yearly growth" },
  crossasset_table: { name: 'Changes and deepest falls', whenToUse: "Read each asset's change over 1 month, 3 months and a year, and its deepest fall" },
  crossasset_scatter: { name: 'Return against swing over one year', whenToUse: 'See which assets paid for the swings in their price' },
  crossasset_smallmult: { name: 'One-year paths of seven assets in rupees', whenToUse: 'Compare how shares, gold, silver, US tech and cash moved over the year, on one scale' },
  bankniftyratio_overlay: { name: 'Bank Nifty divided by Nifty 50', whenToUse: 'See whether banks are doing better or worse than the market over a year' },
  bankniftyratio_multiline: { name: 'Bank Nifty and Nifty 50 from 100', whenToUse: 'See which of the two moved the ratio' },
  sectorcycles_overlay: { name: 'Bank Nifty divided by Nifty FMCG', whenToUse: 'See whether growth shares are doing better or worse than daily goods over a year' },
  sectorcycles_multiline: { name: 'Bank Nifty and Nifty FMCG from 100', whenToUse: 'See which of the two moved the ratio' },
  goldsilver_multiline: { name: 'Gold and silver funds from 100', whenToUse: 'Compare a year of the two metals in rupees, by the funds that hold them' },
  goldinr_table: { name: 'Gold by calendar year', whenToUse: "Read each full year's change in the price of a gold fund, in rupees" },
  macroboard_table: { name: "India's figures against their ten-year averages", whenToUse: 'Read the latest year of each figure next to its ten-year average' },
  macroclock_table: { name: 'Recent years: growth, inflation and how they compare', whenToUse: "Read the last eight years' figures and whether each was above or below its usual level" },
  expiryweek_slope: { name: 'Expiry weeks against other weeks', whenToUse: 'Compare the average change and the size of the move in expiry weeks with other weeks' },
  cashpark_bars: { name: 'Kept after tax, by where the cash is', whenToUse: 'Compare what a year at the same yield leaves after tax in each choice' },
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
