export type ThemeMode = 'system' | 'dark' | 'light';
export type PersonaId = 'ANALYST' | 'PLANNER' | 'ADVISOR';
export type RiskStyle = 'conservative' | 'balanced' | 'growth' | 'trader';
export type AnswerOrigin = 'dataset' | 'live_web' | 'llm' | 'hybrid';

export interface AnswerProvenance {
  origin: AnswerOrigin;
  originLabel: string;
  connectivity?: 'online' | 'offline';
  dataAgeLabel?: string;
  syncedAtMs?: number | null;
  syncedAtIso?: string;
  syncedAtIst?: string;
  computedAtMs?: number;
  pulledFrom: string;
  dataDate: string;
  /** The latest close that was loaded when the card was made. */
  panelAsOf?: string;
  answeredAtIst: string;
  isLatest: boolean;
  freshnessBadge: string;
  dataFreshness?: string;
  modelUsed: string;
  command?: string;
  entities?: string[];
  steps: string[];
  sources: string[];
  pillsReason?: string;
  privacyNote: string;
  groundingNote?: string;
  ms?: number;
}

export interface CardRow {
  title: string;
  sub?: string;
  value?: string;
  tone?: 'up' | 'down' | 'warn' | 'blue' | 'violet' | '';
  action?: string;
  badge?: string;
  badgeTone?: string;
  pinned?: boolean;
  /** Command that removes what this row stands for, such as a price alert or a saved note. */
  remove?: string;
}

export interface TableRow {
  cells: string[];
  tones?: string[];
  action?: string;
  highlight?: boolean;
}

export interface VerdictItem {
  label: string;
  detail: string;
  tone?: string;
}

export interface MoverRow {
  symbol: string;
  sub?: string;
  price?: number | null;
  change?: number | null;
  spark?: number[];
  base?: number | null;
  mine?: boolean;
}

export interface BarRow {
  label: string;
  value: number;
  sub?: string;
  /** Printed instead of the value, for a bar that is a share of something: "29 of 44". */
  text?: string;
  /** Command a tap runs, for a label that is not a stock, such as a sector. */
  action?: string;
}

export interface KpiItem {
  label: string;
  value: string;
  change?: number | null;
  sub?: string;
}

export interface TickItem {
  label: string;
  value: string;
  change?: number | null;
  /** Command a tap runs, for a label that is not a stock, such as a sector. */
  action?: string;
}

export type CardBlock =
  | { type: 'viz'; viz: string; height?: number; data: Record<string, unknown>; caption?: string }
  | { type: 'stats'; items: { label: string; value: string }[] }
  | { type: 'rows'; title?: string | null; rows: CardRow[] }
  | { type: 'note'; text: string }
  | { type: 'tape'; items: TickItem[] }
  | { type: 'movers'; title?: string | null; tone?: string; rows: MoverRow[] }
  | { type: 'bars'; title?: string | null; unit?: string; rows: BarRow[] }
  | { type: 'kpis'; items: KpiItem[] }
  | { type: 'breadth'; title: string; up: number; down: number; flat: number }
  | { type: 'gauge'; title: string; value: number; label: string; sub?: string; left?: string; right?: string }
  | { type: 'section'; title: string; tone?: string }
  | { type: 'table'; title?: string | null; headers: string[]; rows: TableRow[] }
  | { type: 'verdict'; title: string; badge?: string; tone?: string; summary?: string; items?: VerdictItem[] };

export interface CardPayload {
  card?: {
    kicker: string;
    accent?: string;
    headline?: string;
    sub?: string;
    tone?: string;
    blocks: CardBlock[];
  };
  summary?: string;
  sources?: string[];
  pills?: string[];
  error?: string;
  fix?: string;
  tally?: string;
  symbols?: string[];
  /** Set when the card is right but has nothing to list today, such as an empty ban list, so some of its tables are missing. */
  nothingToday?: boolean;
  /** Set when no desk answers the exact question yet and the card shows the figures common to all commands of its kind. */
  general?: boolean;
  method?: string;
  links?: string[];
  provenance?: AnswerProvenance;
  [key: string]: unknown;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  op: 'above' | 'below' | 'moves';
  value: number;
  createdAt: number;
  /** The last close when it was saved, to notice later splits and to compare stocks without price history. */
  saved?: { date: string; close: number };
  /** Reached closes up to this date have been shown. */
  seen?: string;
}

export interface MemoryBullet {
  id: string;
  text: string;
  source: 'chat' | 'profile';
  createdAt: number;
}

export interface PersonalizationProfile {
  name: string;
  persona: PersonaId;
  riskStyle: RiskStyle;
  age: number;
  horizonYears: number;
  taxSlab: 10 | 20 | 30;
  taxRegime: 'new' | 'old';
  monthlySip: number;
  monthlyExpense: number;
  goals: string[];
  preferredSectors: string[];
  customInstructions: string;
  onboarded: boolean;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  displayLabel?: string;
  card?: CardPayload;
  command?: string;
  pills?: string[];
  sources?: string[];
  steps?: { label: string; ok: boolean; ms: number }[];
  why?: string;
  ms?: number;
  via?: 'app' | 'webgpu' | 'plan';
  provenance?: AnswerProvenance;
  feedback?: 'up' | 'down' | null;
  ts: number;
}

export interface ChatThread {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: number;
  /** Its oldest messages were dropped to fit the browser's storage. */
  cut?: boolean;
  turns: ChatTurn[];
}

export interface CommandMeta {
  id: string;
  usage: string;
  help: string;
  group: string;
  groupTitle: string;
  needsWeb: boolean;
  method: string;
  visualCount: number;
  renderers: string[];
}

export interface VisualSpec {
  num: number;
  id: string;
  name: string;
  family: string;
  familyShort: string;
  renderer: string;
  d3: boolean;
  whenToUse: string;
  decision: string;
  command: string;
  cmd: string;
  scope: 'MARKET' | 'STOCK' | 'PAIR' | 'INDEX' | 'OTHER';
  keywords: string[];
}

export interface FamilyMeta {
  id: string;
  label: string;
  short: string;
  whenSummary: string;
  total: number;
  d3: number;
}

export interface OntologySeed {
  id: string;
  type: 'STOCK' | 'IPO' | 'COMPANY' | 'SECTOR' | 'INDEX';
  name: string;
  shortName: string;
  symbol?: string | null;
  aliases: string[];
  sector?: string | null;
  peers: string[];
  status: string;
  holding?: boolean;
  note?: string;
  realized?: boolean;
  updatedAt?: number;
}

export interface CatalogData {
  version: string;
  counts: {
    commands: number;
    terminalFeatures: number;
    visuals: number;
    d3Visuals: number;
    chartTypes: number;
    families: number;
  };
  commands: CommandMeta[];
  families: FamilyMeta[];
  visuals: VisualSpec[];
  sameSubject: string[][];
  sameMarket: string[][];
  aliases: Record<string, string>;
  ontology: OntologySeed[];
}

export interface StockSeries {
  name: string;
  /** Loaded because someone asked for it. It is not one of the leading stocks that ship in the panel, so market-wide figures skip it. */
  lookedUp?: true;
  close: (number | null)[];
  vol: number[];
  valCr: number[];
}

export interface IndexEntry {
  date: string;
  close: number;
  chg: number;
  pe?: number | null;
  pb?: number | null;
  dy?: number | null;
  /** One close per `MarketPanelData.dates` entry; null where NSE published none. */
  series?: (number | null)[];
}

export interface UniverseStock {
  sym: string;
  name: string;
  ex: 'NSE+BSE' | 'NSE' | 'BSE';
  bseCode: string;
  close: number;
  chg: number;
  vol: number;
  valCr: number;
  delivPct: number;
  sector: string;
  shard: string;
  /** An exchange-traded fund, not a company. Absent when the directory does not say. */
  fund?: boolean;
  /** Highest and lowest close of the past year. Absent when less than a year of prices is held. */
  hi52?: number;
  lo52?: number;
}

export interface UniverseData {
  asOf: string;
  bseDate: string;
  nseCount: number;
  bseOnlyCount: number;
  total: number;
  coreCount: number;
  fields: string[];
  rows: (string | number)[][];
  /** NSE codes that changed since the price history starts: old code to current code. */
  renamed?: Record<string, string>;
  /** Earlier names of companies: [current code, earlier name]. */
  formerNames?: [string, string][];
}

export interface MarketPanelData {
  asOf: string;
  /** When the price files last changed. It moves without `asOf` when prices for the same date are corrected. */
  panelBuiltAt?: string;
  days: number;
  dates: string[];
  universeCount?: number;
  nseCount?: number;
  bseOnlyCount?: number;
  coreCount?: number;
  shardCount?: number;
  stocks: Record<string, StockSeries>;
  names: Record<string, string>;
  indices: Record<string, IndexEntry>;
  sectorMembers: Record<string, string[]>;
  /** Members of the Nifty 50, Next 50, Midcap 150, Smallcap 250 and Dividend Opportunities 50, from NSE's own lists. */
  indexMembers?: Record<string, string[]>;
  /** Stocks with a jump that is not an ordinary price move and could not be adjusted. No `was`: the older prices were dropped. */
  priceNotes?: Record<string, { date: string; was?: number; now?: number; why: string }>;
}

export interface IpoBook {
  symbol: string;
  name: string;
  board: 'Mainboard' | 'SME';
  start: string;
  end: string;
  low: number | null;
  high: number | null;
  lot: number | null;
  /** Times subscribed, NSE and BSE together. */
  demand?: { qib?: number; nii?: number; retail?: number; total?: number };
}

export interface IpoListing {
  symbol: string;
  name: string;
  board: 'Mainboard' | 'SME';
  listed: string;
  issue: number;
  firstClose: number;
  last: number;
  firstGain: number;
  gain: number;
}

export interface IpoFeed {
  asOf: string;
  pricesAsOf: string;
  books: IpoBook[];
  listed: IpoListing[];
  stats: Partial<Record<'Mainboard' | 'SME', { count: number; aboveIssue: number; medianFirstDay: number; medianNow: number }>>;
}

export interface LiveFeedsData {
  generatedAt: string;
  /** When the data build made this file; `generatedAt` moves on as the browser adds fresher news and FX. */
  builtAt?: string;
  deliveryDate: string;
  delivery: { symbol: string; close: number; chg: number; deliveryPct: number; turnoverCr: number; qty: number }[];
  participantDate: string;
  participantOi: {
    type: string;
    futIdxLong: number;
    futIdxShort: number;
    futIdxNet: number;
    futIdxLongPct: number;
    futStkNet: number;
    optIdxCallNet: number;
    optIdxPutNet: number;
    totalLong: number;
    totalShort: number;
  }[];
  bulkDeals: { date: string; symbol: string; company: string; client: string; buy: boolean; qty: number; price: number; valueCr: number; kind: string }[];
  blockDeals: { date: string; symbol: string; company: string; client: string; buy: boolean; qty: number; price: number; valueCr: number; kind: string }[];
  foBan: { date: string; symbols: string[] };
  news: { title: string; link: string; source: string; pubDate: string; summary: string }[];
  filings: { title: string; link: string; source: string; pubDate: string; summary: string; kind: string }[];
  /** PIB, RBI and SEBI releases, fetched by the data build (none of them answers a browser directly). */
  official?: { title: string; link: string; source: string; pubDate: string; summary: string }[];
  /** Sources that sent nothing in this build; their items above are the last ones they did send. */
  missing?: string[];
  /** NSE cash-market trading holidays. */
  holidays?: { date: string; name: string }[];
  ipo?: IpoFeed;
  amfiTop: { code: string; name: string; nav: number; date: string }[];
  fiidii?: { category?: string; date?: string; buyValue?: string | number; sellValue?: string | number; netValue?: string | number }[];
  fx?: {
    base: string;
    updatedAt: string;
    usdInr: number;
    eurInr: number;
    gbpInr: number;
    jpyInr: number;
    aedInr?: number;
    source?: string;
  };
  worldBank: { gdp: { year: string; value: number }[]; cpi: { year: string; value: number }[] };
}

export interface PinnedArtifact {
  id: string;
  title: string;
  command: string;
  card: CardPayload;
  pinnedAt: number;
}
