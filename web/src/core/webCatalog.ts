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
  ipo: { help: 'IPOs open, upcoming and waiting to list, what one application costs, demand and recent listings. Type a name for one' },
  gmp: { usage: '/gmp', help: 'IPO demand and listing record (no grey-market prices: nobody can check them)' },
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
