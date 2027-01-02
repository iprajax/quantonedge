import type { CatalogData, CommandMeta, VisualSpec } from '../types';
import { ALGO_COUNT } from './algoCount';
import { EVENTS_CHARTS, EVENTS_WORDING } from './eventsWording';
import drawable from './drawableVisuals.json';
import { MARKET_CHARTS, MARKET_WORDING } from './marketWording';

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
  ipo: { help: 'IPOs open, upcoming and waiting to list, what one application costs, demand and recent listings. Type a name for one' },
  gmp: { usage: '/gmp', help: 'IPO demand and listing record (no grey-market prices: nobody can check them)' },
  fd: { help: 'What a fixed deposit grows to over some years, next to other ways to keep the same money' },
  move: { usage: '/move 15 SBIN', help: 'What a share would be worth after a rise or fall of any percent' },
  tax: { help: 'Capital-gains tax and charges on a profit you type' },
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
  strategies: { help: 'The rules in the playbook and how each did in a backtest' },
  data: { help: 'AI models and market data kept in this browser: download, refresh or delete' },
  alert: { help: 'A list of prices to watch for, kept in this browser and shown next to the latest close' },
  artifacts: { help: 'Browse every chart and table here by topic, and when to use each' },
  ...MARKET_WORDING,
  ...EVENTS_WORDING,

  sector: { help: 'One sector, industry or index: its change over each period, its P/E, its line against the Nifty 50, and its best and worst members' },
  sectors: { usage: '/sectors 1y', help: 'NSE sector indices ranked by the last day, or by 1w, 1m, 3m, 6m or 1y, with P/E and how many members rose' },
  sectorboard: { help: 'Every sector over every period from 1 day to 3 years, with P/E, P/B and dividend yield. Type a period to rank by it' },
  sectormovers: { usage: '/sectormovers 1w', help: 'The two best and two worst stocks of each sector, for the last day or the period you type' },
  sectorheat: { help: "Every sector's change from 1 day to 1 year in one grid, or its gap to the Nifty 50" },
  sectorbump: { help: "How each sector's rank moved month by month over the past year, by its change over 1, 3 or 6 months" },
  sectorcorr: { help: 'Which sectors move together from day to day and which do not, and how much each swings with the Nifty 50' },
  sectorwidth: { usage: '/sectorwidth [sector]', help: 'How many stocks rose and fell on all of NSE and in each sector, and how many are above their 50 and 200-day averages' },
  sectorvalue: { help: 'Sectors ranked by P/E, cheapest first, next to the Nifty 50, with dated charts of their P/E over 3 years' },
  sectorlead: { help: 'How far each sector is ahead of or behind the Nifty 50, how that changed from the period before, and how steady it is' },
  sectorpath: { help: 'One sector against the Nifty 50: its line, the gap month by month, and how it moved between leading and lagging' },
  sectormix: { help: "Each industry's share of the money traded on NSE, and how that shifted in 3 months (or type 1m, 6m, 1y)" },
  rrg: { help: 'Sector rotation: which sectors are leading, weakening, lagging or improving against the Nifty 50, and which changed in 4 weeks' },
  niftyrot: { help: 'Large, mid, small and micro companies compared over each period, and the sectors that lead, weaken, lag or improve' },
  indices: { help: 'NSE indices ranked by the last day, with P/E and place in the 1-year range. Type sectoral, broad, theme, strategy or bond for one group' },
  indexlist: { help: 'The companies in an NSE index, by industry: Nifty 50, Next 50, Midcap 150, Smallcap 250, Dividend 50 and the sector indices' },
  constituents: { help: "An index's members, best first for the last day or the period you type, and where the money traded went" },
  indexmix: { help: 'The industries in an index: their share of its companies, their share of the money traded, and how each moved' },
  indexpe: { help: "An index's P/E next to other indices of its kind, with dated charts of its last 3 years where they were recorded" },
  indexval: { help: 'NSE indices ranked by P/E, lowest to highest. Type sector, broad, theme or strategy for one group' },
  indexmap: { help: 'Indices placed by their 1-year change and their P/E: which did better and cost less than the middle one' },
  indexyield: { help: 'NSE indices ranked by dividend yield, with the share of profit paid out' },
  indexladder: { help: 'Indices ranked by their change over 1M, 3M, 6M or 1Y, with the other periods next to it' },
  indexrange: { help: "Where each index closed between its lowest and highest close of the past year, or one index's place in its 3-year range" },
  indexrisk: { help: "How far indices fell from their highest close and how much they swing, or one index's falls since December 2023" },
  ipopipe: { help: 'IPOs upcoming, open, waiting to list and just listed, and how many listed each month' },
  ipodemand: { help: 'How many times each IPO in play is subscribed: institutions, large bidders and retail' },
  iposize: { help: "Why issue sizes in rupees are not in the daily data, the last sizes recorded with their date, and today's price bands" },
  ipocal: { help: 'Dates of the IPOs in play: when bids open and close, and when shares are due to be allotted and to list' },
  listings: { usage: '/listings [sme]', help: "The newest IPO listings: issue price, the first day's close and the latest close" },
  ipogains: { help: 'IPOs of the last 180 days against issue price: how many are above it, by board and by month listed' },
  ipoyear: { help: 'How many IPOs listed in each month of the last 180 days, and a dated count by year since 2022' },
  ipovintage: { usage: '/ipovintage', help: "How a year's IPOs did on day one and since, for listings of the last 180 days" },
  smeipo: { help: 'SME IPOs: issues in play and the least you can apply for, how listings have done, and how little some trade' },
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
  foban_table: { name: 'Stocks in the F&O ban', whenToUse: 'Read the full list of stocks in the ban period' },
  expmove_table: { name: 'Straddle and heaviest strikes by expiry', whenToUse: "Read each expiry's straddle cost, put-call ratio and the strikes with the most open contracts" },
  oiwall_table: { name: 'Heaviest strikes and the biggest changes', whenToUse: "Read the strikes where open contracts changed most today, and the heaviest strikes of each expiry" },
  ...EVENTS_CHARTS,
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
  ...MARKET_CHARTS,

  constituents_table: { name: 'Members, best first', whenToUse: 'Read every member of an index with its industry, close, change and money traded', decision: 'Which stock to open next' },
  indexladder_rankdots: { name: 'Index ladder by period', whenToUse: 'Rank indices by one period and see the other periods at a glance' },
  indexmap_table: { name: '1-year change, P/E and P/B', whenToUse: "Read each index's 1-year change next to what it costs", decision: 'Which index to open for its P/E' },
  indexmap_quadrant: { whenToUse: 'See which indices had risen and cost more than usual, and which had fallen and cost less, on the day it was recorded' },
  indexmap_scatter: { name: 'P/E against 1-year change', whenToUse: 'See which indices did better than the middle one and cost less than it', decision: 'Whether a good year also made an index dear' },
  indexval_table: { name: 'Index P/E table', whenToUse: 'Look up the P/E, P/B and dividend yield of the indices with the lowest and highest P/E', decision: 'Which index to open next' },
  indexyield_table: { name: 'Dividend yield and share of profit paid', whenToUse: 'Compare the yield of each index with how much of its profit is paid out', decision: 'Which high yield rests on paying out most of the profit' },
  indices_divbars: { name: "NSE indices ranked by the last day's move" },
  ipocal_table: { whenToUse: "Read each issue's bidding dates and when its shares are due to be allotted and to list" },
  ipodemand_table: { name: 'Times subscribed by kind of bidder', whenToUse: 'Read how many times each kind of bidder subscribed for every issue in play', decision: 'Whether retail or institutions want an issue more' },
  ipopipe_table: { whenToUse: 'Read each issue with its bidding dates, price band, least amount to apply for and demand' },
  ipopipe_groupbars: { name: 'IPOs listed each month', whenToUse: 'Compare how many IPOs listed on NSE in each of the last months, main board against SME', decision: 'Whether new listings are speeding up or drying up' },
  iposize_table: { name: 'Issues in play: price band and least to apply for', whenToUse: 'Read the price band, lot cost and demand of each issue in play', decision: 'How much money one application needs' },
  ipovintage: { command: '/ipovintage' },
  ipovintage_dotplot: { name: "Each of a year's IPOs against issue price", whenToUse: 'See each IPO as a dot by its change from issue price, main board and SME apart', decision: 'Which board did better', command: '/ipovintage' },
  ipoyear_table: { name: 'Listings by month', whenToUse: 'Read how many IPOs listed in each month, by board, and how many are above issue price now', decision: 'Which months were busy' },
  ipoyear_groupbars: { name: 'IPOs by month and by year' },
  listings_table: { whenToUse: "Read issue price, the first day's close and the latest close of each new listing" },
  listings_dotplot: { name: 'First close and latest close against issue price', whenToUse: 'See where each new listing closed on day one and where it closed last' },
  rrg_divbars: { name: '3-month gap to the Nifty 50 by sector', whenToUse: "Read the plain 3-month gap behind each sector's place on the rotation graph" },
  sectorboard_bars: { whenToUse: 'Rank all NSE sector indices over one period, from 1 day to 3 years' },
  sectorbump_table: { whenToUse: 'Read the rank of every sector now and at earlier month ends' },
  sectormix_table: { name: 'Share of trading by industry', whenToUse: "Read each industry's share of the money traded now and then, with ₹ crore a day" },
  sectormovers_movers: { name: 'Biggest movers in any sector', whenToUse: 'Read the sector stocks that rose and fell most', decision: 'Which stocks to open next' },
  sectorvalue_table: { name: 'What each sector costs', whenToUse: "Read each sector's P/E next to the Nifty 50's, with its P/B and dividend yield", decision: 'Which sectors cost least for their profit' },
  sectorwidth_table: { whenToUse: 'Read how many members rose, and how many are above their 50 and 200-day averages' },
  sectorwidth_sparkgrid: { name: 'Sector breadth over three months', whenToUse: "Follow the share of a sector's stocks above their 50-day average over three months" },
  smeipo_dotplot: { whenToUse: "See the last session's traded value of each SME share listed in the last 180 days" },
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
