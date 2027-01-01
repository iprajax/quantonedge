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
  redflags: { help: 'Warning signs in the stocks you watch or type: F&O ban, steep falls and high volatility' },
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

/** The charts each command really draws here, written by scripts/drawable-visuals.mjs (npm run visuals). */
const DRAWS = drawable as Record<string, string[]>;

/** `draws` is for the script that writes the list: it has to try every chart, so it passes null. */
export function toWebCatalog(raw: CatalogData, draws: Record<string, string[]> | null = DRAWS): CatalogData {
  const shortName = new Map(raw.families.map((f) => [f.id, f.short]));
  const visuals = raw.visuals
    .filter((v) => !NEEDS_HOLDINGS.has(v.cmd) && (!draws || draws[v.cmd]?.includes(v.renderer)))
    .map((v): VisualSpec => {
      const family = v.family === 'PORTFOLIO' ? FAMILY_OF[v.cmd] || 'QUANT_RISK' : v.family;
      return { ...v, family, familyShort: shortName.get(family) || v.familyShort, command: webExample(v.command) };
    });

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
