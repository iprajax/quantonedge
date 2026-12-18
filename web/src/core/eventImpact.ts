/**
 * "The government signed a trade deal — which sectors and stocks does it touch?"
 *
 * This reads the coverage a search returned and reports what THE SOURCES say: which sectors and listed companies they
 * name, whether the sentence naming them talks of gains or of risks, and the sentence itself with its citation. It
 * then lines that up with the prices already on this device (one-month move of each sector's members, last close of
 * each named company). Nothing here is the desk's own opinion: a sector appears only because a cited line names it,
 * and the stance is read from the wording of that line. No buy or sell call is made.
 */
import type { MarketPanelData } from '../types';
import type { WebResult } from './webSearch';

export type ImpactStance = 'gain' | 'pressure' | 'mixed' | 'named';

interface SectorDef {
  id: string;
  label: string;
  re: RegExp;
  /** The matching sector in the local market panel, when there is one. */
  panelKey?: string;
  /** Or a curated theme of the stock ontology (e.g. SECTOR:DEFENCE). */
  themeId?: string;
  /** The word to search news with, when the label's first word is not it. */
  q?: string;
}

/** Recognises the words coverage uses for a sector. A recogniser only — it carries no view on any sector. */
export const SECTOR_LEXICON: SectorDef[] = [
  { id: 'auto', label: 'Auto & auto components', panelKey: 'Automobile and Auto Components', re: /\b(?:auto(?:mobile|motive)?s?(?![- ]?(?:debit|pay|renew|matic))|car\s?makers?|automakers?|two[- ]wheelers?|electric\s+vehicles?|evs)\b/i },
  { id: 'banks', label: 'Banks', panelKey: 'Nifty Bank', re: /\b(?:banks|bank\s+stocks|banking\s+(?:sector|stocks|space|system|shares)|lenders)\b/i },
  { id: 'financials', label: 'Financial services', panelKey: 'Financial Services', re: /\b(?:nbfcs?|financials|financial\s+services|insurers|insurance\s+(?:sector|stocks|companies)|microfinance|fintechs?)\b/i },
  { id: 'it', label: 'IT services', panelKey: 'Information Technology', re: /\b(?:IT\s+(?:services|sector|stocks|companies|firms|exporters|majors|index|professionals)|[Ii]nformation\s+[Tt]echnology|[Ss]oftware\s+(?:services|exporters)|[Tt]ech(?:nology)?\s+(?:stocks|sector))\b/ },
  { id: 'pharma', label: 'Pharma & healthcare', panelKey: 'Healthcare', re: /\b(?:pharma(?:ceuticals?)?|drug\s?makers?|generics|healthcare|hospitals|medical\s+devices?|biotech)\b/i },
  { id: 'textiles', label: 'Textiles & apparel', panelKey: 'Textiles', re: /\b(?:textiles?|apparel|garments?|readymade|yarn|clothing)\b/i },
  { id: 'leather', label: 'Leather & footwear', re: /\b(?:leather|footwear)\b/i },
  { id: 'gems', label: 'Gems & jewellery', q: 'jewellery', re: /\b(?:gems?\s*(?:&|and)\s*jewel(?:le)?ry|jewel(?:le)?ry|diamonds?)\b/i },
  { id: 'marine', label: 'Marine products & seafood', q: 'seafood', re: /\b(?:marine\s+(?:products?|exports?)|seafood|shrimps?|fisheries)\b/i },
  { id: 'agri', label: 'Agriculture & food', re: /\b(?:agri(?:culture|cultural)?|farmers|farm\s+(?:goods|products|exports|sector)|dairy|spices|basmati|sugar)\b/i },
  { id: 'alcohol', label: 'Wines & spirits', q: 'liquor', re: /\b(?:wines?|spirits|liquor|whisk(?:e)?y|alcoholic\s+beverages?)\b/i },
  { id: 'chemicals', label: 'Chemicals', panelKey: 'Chemicals', re: /\b(?:chemicals?|agrochemicals?|petrochemicals?|fertili[sz]ers?)\b/i },
  { id: 'metals', label: 'Metals & mining', panelKey: 'Metals & Mining', re: /\b(?:metals?|steel|alumin(?:i)?um|copper|zinc|iron\s+ore|mining|miners)\b/i },
  { id: 'oilgas', label: 'Oil & gas', panelKey: 'Oil Gas & Consumable Fuels', re: /\b(?:oil\s*(?:&|and)\s*gas|refiner(?:s|ies|y)|oil\s+marketing\s+companies|omcs|natural\s+gas|lng|city\s+gas)\b/i },
  { id: 'power', label: 'Power & renewables', panelKey: 'Power', re: /\b(?:power\s+(?:sector|stocks|companies|producers|utilities|generation)|renewables?|solar|wind\s+energy|green\s+(?:energy|hydrogen)|clean\s+energy|nuclear\s+(?:power|energy))\b/i },
  { id: 'capgoods', label: 'Capital goods & engineering', q: 'engineering', panelKey: 'Capital Goods', re: /\b(?:capital\s+goods|engineering\s+(?:goods|exports?|companies|firms)|machinery|industrial\s+(?:goods|components|machinery)|cables)\b/i },
  { id: 'defence', label: 'Defence', themeId: 'SECTOR:DEFENCE', re: /\b(?:defen[cs]e|aerospace|shipbuilding|missiles?)\b/i },
  { id: 'electronics', label: 'Electronics & semiconductors', re: /\b(?:electronics|EMS|semiconductors?|chipmakers?|smartphones?|mobile\s+phones?)\b/ },
  { id: 'fmcg', label: 'FMCG & consumer goods', panelKey: 'Fast Moving Consumer Goods', re: /\b(?:fmcg|consumer\s+(?:goods|staples)|packaged\s+foods?|processed\s+foods?|food\s+processing)\b/i },
  { id: 'durables', label: 'Consumer durables', panelKey: 'Consumer Durables', re: /\b(?:consumer\s+durables|white\s+goods|air\s+conditioners?|appliances)\b/i },
  { id: 'cement', label: 'Cement & building materials', panelKey: 'Construction Materials', re: /\b(?:cement|building\s+materials)\b/i },
  { id: 'infra', label: 'Infrastructure & construction', panelKey: 'Construction', re: /\b(?:infrastructure|infra\s+(?:stocks|sector|companies)|construction|highways)\b/i },
  { id: 'railways', label: 'Railways', re: /\brailways?\b/i },
  { id: 'realty', label: 'Real estate', panelKey: 'Realty', re: /\b(?:real\s+estate|realty|housing\s+(?:sector|market)|property\s+developers)\b/i },
  { id: 'telecom', label: 'Telecom', panelKey: 'Telecommunication', re: /\b(?:telecoms?|telcos?)\b/i },
  // No local group: the panel's "Services" also holds outsourcing and trading companies, so its move would not be this sector's.
  { id: 'logistics', label: 'Logistics, ports & shipping', re: /\b(?:logistics|ports|shipping|freight)\b/i },
  { id: 'travel', label: 'Aviation & travel', re: /\b(?:aviation|airlines?|hotels|tourism)\b/i },
  { id: 'toys', label: 'Toys & sports goods', re: /\b(?:toys|sports\s+goods)\b/i },
];

const GAIN_RE =
  /\b(?:gain(?:s|ed|ing|ers)?|benefit(?:s|ed|ting|ing)?|beneficiar(?:y|ies)|boost(?:s|ed|ing)?|winners?|opportunit(?:y|ies)|advantage|competitive\s+edge|upside|tailwinds?|greater\s+access|market\s+access|duty[- ]free|zero[- ]duty|tariff\s+cuts?|lower\s+(?:tariffs?|duties)|cheaper\s+inputs?|rall(?:y|ies|ied)|surge[sd]?|jump(?:s|ed)?|open(?:s|ed)?\s+(?:up|global|new)|expand(?:s|ed)?)\b/i;
const PRESSURE_RE =
  /\b(?:risks?|hurt(?:s|ing)?|pressure[sd]?|losers?|loss(?:es)?|threat(?:s|ens?|ened)?|headwinds?|tougher|stiff(?:er)?|competition|concerns?|worr(?:y|ies|ied)|erode[sd]?|squeeze[sd]?|drag(?:s|ged)?|slump(?:s|ed)?|cheaper\s+imports|import\s+surge|dumping|vulnerable|hit\s+(?:by|hard)|take\s+a\s+hit)\b/i;
/** "unlikely to benefit", "no impact on": the cue word is there but the sentence says the opposite. */
const NEGATED_RE = /\b(?:no|not|unlikely|without|little|limited|won't|will\s+not|may\s+not|does\s+not|doesn't)\s+(?:\w+\s+){0,3}(?:gain|benefit|boost|impact|hurt|risk|threat|affect)/i;
/** Proper names that contain a sector word without being about the sector. */
const NOT_A_SECTOR_RE = /\b(?:(?:central|world|reserve|development|investment)\s+banks?|bank\s+of\s+\w+|auto\s+expo|power\s+of|purchasing\s+power)\b/gi;

/** "India-EU", "India–US": the name of the deal, not one side of it. */
const PAIR_RE = /\b(?:India|EU|US|UK|EFTA|China|Japan)\s*[-–—]\s*(?:India|EU|US|UK|EFTA|China|Japan)\b/g;
const HOME_SIDE_RE = /\b(?:India(?:n|'s|’s)?|domestic|homegrown)\b/gi;
/** The other side of a deal — "European cars", "EU automakers" — but not a destination such as "EU markets". Case matters: "US", not "us". */
const FOREIGN_SIDE_RE =
  /\b(?:Europe(?:an)?|EU|US|American|Chin(?:a|ese)|Pakistan(?:i)?|Bangladesh(?:i)?|Turk(?:ey|ish)|Vietnam(?:ese)?|Japan(?:ese)?|Korean?|British|UK)\b(?!\s+(?:markets?|tariffs?|regulations?|rules|duties|duty|carbon|deal|pact|fta|trade|leaders?|council|parliament|commission|buyers|demand|consumers))/g;

/** Whose sector is it? The nearest "Indian …" or "European …" before the sector word decides; none means the sentence is about India's. */
function sideBefore(sentence: string, index: number): 'home' | 'foreign' | 'none' {
  let best = -1;
  let side: 'home' | 'foreign' | 'none' = 'none';
  for (const [re, name] of [
    [HOME_SIDE_RE, 'home'],
    [FOREIGN_SIDE_RE, 'foreign'],
  ] as const) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sentence)) !== null && m.index < index) {
      if (m.index > best) {
        best = m.index;
        side = name;
      }
    }
  }
  return side;
}

const CORP_WORDS = /\b(?:limited|ltd|private|pvt|corporation|corp|company|co|india|industries|enterprises|technologies|holdings|the)\b/g;
function nameKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9& ]/g, ' ').replace(CORP_WORDS, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Listed companies a line names in full ("Gokaldas Exports", "Bharat Forge"). [resolve] looks a name up in the stock
 * directory; a match counts only when the whole name is there — a phrase that merely starts like a company's is not it.
 */
export function namedCompanies(text: string, resolve: (phrase: string) => { symbol?: string | null; name: string; shortName?: string; type: string } | undefined): { symbol: string; name: string }[] {
  const out = new Map<string, { symbol: string; name: string }>();
  const runs = text.match(/[A-Z][A-Za-z0-9&.'-]*(?:\s+(?:&\s+)?[A-Z][A-Za-z0-9&.'-]*){1,4}/g) || [];
  for (const run of runs) {
    const words = run.split(/\s+/);
    for (let len = Math.min(4, words.length); len >= 2; len--) {
      for (let i = 0; i + len <= words.length; i++) {
        const phrase = words.slice(i, i + len).join(' ');
        const key = nameKey(phrase);
        if (key.length < 6) continue;
        const e = resolve(phrase);
        if (e && e.type === 'STOCK' && e.symbol && nameKey(e.name) === key) out.set(e.symbol, { symbol: e.symbol, name: e.shortName || e.name });
      }
    }
  }
  return [...out.values()];
}

export interface ImpactSector {
  id: string;
  label: string;
  stance: ImpactStance;
  /** The cited sentence that names the sector, in the source's own words. */
  why: string;
  /** Numbers of the results that name it, as shown in the sources list. */
  cites: number[];
  panelKey?: string;
  /** A number a source states about this sector ("26%"), with the sentence it comes from. */
  figure?: { value: string; text: string; cite: number };
  /** Listed companies a source names alongside this sector. */
  companies?: { symbol: string; name: string; cite: number }[];
  /** Median one-month move of the sector's members in the local data, in percent. */
  move1m?: number;
  /** Median move of the same members since the last close before the event date, in percent. */
  moveSince?: number;
  membersUp?: number;
  membersCounted?: number;
  moveAsOf?: string;
}

export interface ImpactStock {
  symbol: string;
  name: string;
  stance: ImpactStance;
  why: string;
  cites: number[];
  close?: number;
  /** One-month move, when the price history for it is on this device. */
  move1m?: number;
  /** Move since the last close before the event date, in percent. */
  moveSince?: number;
  asOf?: string;
}

/** A sentence from a source that states a number about the event: a duty, a market size, an export target. */
export interface ImpactFigure {
  text: string;
  cite: number;
}

export interface ImpactRead {
  sectors: ImpactSector[];
  stocks: ImpactStock[];
  figures: ImpactFigure[];
  /** A sentence that says when the event takes effect, if a source has one. */
  timing?: ImpactFigure;
  /** The event date the "since" moves are measured from, and the session whose close is the base. */
  since?: { date: string; baseDate: string };
  /** Listed companies named only in articles left out as stock tips: the names, never the calls. */
  tipNamed?: { symbol: string; name: string }[];
  tipArticles?: number;
}

export interface ImpactDeps {
  panel?: MarketPanelData | null;
  /** Listed companies named in a text (the stock ontology does this). */
  findStocks?: (text: string) => { symbol: string; name: string }[];
  /** Members of a curated theme, for sectors the panel has no index for. */
  themeMembers?: (themeId: string) => string[];
  /** Last close of a company the panel has no history for (the full ticker directory has one). */
  lastClose?: (symbol: string) => { close: number; asOf: string } | undefined;
  /** The market-data sector a company sits in, when the local data has one. */
  sectorOf?: (symbol: string) => string | undefined;
  /** The date of the event (YYYY-MM-DD), when a source states one: prices are then also shown since that day. */
  eventDate?: string;
  /** Headline and snippet of each on-topic article left out as a stock tip; read for company names only. */
  tipTexts?: string[];
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DATE_RE = new RegExp(`\\b(?:(\\d{1,2})\\s+(${MONTHS.join('|')})|(${MONTHS.join('|')})\\s+(\\d{1,2}),?)\\s+(\\d{4})\\b`, 'gi');

/** The latest full date a text states that is not in the future ("… signed on 16 December 2026") as YYYY-MM-DD; null when it states none. */
export function statedEventDate(text: string, nowMs: number): string | null {
  let best: string | null = null;
  for (const m of text.matchAll(DATE_RE)) {
    const day = Number(m[1] || m[4]);
    const month = MONTHS.indexOf((m[2] || m[3]).toLowerCase());
    const year = Number(m[5]);
    const ms = Date.UTC(year, month, day);
    if (day < 1 || day > 31 || new Date(ms).getUTCDate() !== day || ms > nowMs) continue;
    const iso = new Date(ms).toISOString().slice(0, 10);
    if (!best || iso > best) best = iso;
  }
  return best;
}

/** Percent move from the last close before [fromIndex] to the latest close; null when either is missing. */
function moveFrom(closes: (number | null)[], fromIndex: number): number | null {
  let i = closes.length - 1;
  while (i >= 0 && closes[i] == null) i--;
  let j = fromIndex - 1;
  while (j >= 0 && fromIndex - 1 - j < 5 && closes[j] == null) j--;
  if (j < 0 || i < fromIndex || closes[j] == null || (closes[j] as number) <= 0) return null;
  return (((closes[i] as number) - (closes[j] as number)) / (closes[j] as number)) * 100;
}

function sentencesOf(text: string): string[] {
  return text
    .split(/[.!?;]\s+|\s+(?:but|while|whereas|however|though|although)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

function stanceOf(sentence: string): ImpactStance {
  if (NEGATED_RE.test(sentence)) return 'named';
  const gain = GAIN_RE.test(sentence);
  const pressure = PRESSURE_RE.test(sentence);
  return gain && pressure ? 'mixed' : gain ? 'gain' : pressure ? 'pressure' : 'named';
}

/** Where one thought ends and the next begins inside a sentence: "… face tougher competition as European products get greater access". */
const CLAUSE_BREAK_RE = /;|\s[–—-]\s|,?\s+(?:as|while|whereas|but|although|though|even\s+as)\s+/gi;

/**
 * The stance of the part of the sentence that names the sector. A cue in another clause is about something else:
 * "auto companies could face tougher competition as European products get greater access" is a risk, not a gain.
 * A clause with no cue of its own takes the sentence's.
 */
function stanceAt(sentence: string, index: number, whole: ImpactStance): ImpactStance {
  if (whole !== 'mixed') return whole;
  let start = 0;
  let end = sentence.length;
  CLAUSE_BREAK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CLAUSE_BREAK_RE.exec(sentence)) !== null) {
    if (m.index + m[0].length <= index) start = m.index + m[0].length;
    else if (m.index > index) {
      end = m.index;
      break;
    }
  }
  const own = stanceOf(sentence.slice(start, end));
  return own === 'named' ? whole : own;
}

function merge(a: ImpactStance, b: ImpactStance): ImpactStance {
  if (a === b || b === 'named') return a;
  if (a === 'named') return b;
  return 'mixed';
}

/** Percent move over the last [sessions] trading days, and the last close; null without enough history. */
export function recentMove(closes: (number | null)[], sessions = 21): { last: number; move: number; index: number } | null {
  let i = closes.length - 1;
  while (i >= 0 && closes[i] == null) i--;
  if (i < 1) return null;
  let j = Math.max(0, i - sessions);
  while (j < i && closes[j] == null) j++;
  const last = closes[i] as number;
  const base = closes[j];
  if (base == null || base <= 0 || j === i) return null;
  return { last, move: ((last - base) / base) * 100, index: i };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** How many sector names and stance words a text carries — coverage that says who is affected ranks above a bare headline. */
export function impactRichness(text: string): number {
  const cleaned = text.replace(NOT_A_SECTOR_RE, ' ');
  const sectors = SECTOR_LEXICON.filter((d) => d.re.test(cleaned)).length;
  return sectors ? sectors + (GAIN_RE.test(cleaned) || PRESSURE_RE.test(cleaned) ? 1 : 0) : 0;
}

/** A text that names a sector in a sentence about risk. Such coverage is rarer than coverage of gains, so ranking keeps room for it. */
export function namesSectorRisk(text: string): boolean {
  return sentencesOf(text).some((s) => {
    const cleaned = s.replace(NOT_A_SECTOR_RE, ' ');
    return PRESSURE_RE.test(cleaned) && SECTOR_LEXICON.some((d) => d.re.test(cleaned));
  });
}

/** A number with a unit: "26%", "$750 billion", "₹1.2 lakh crore", "4-5 times". A bare year or count is not one. */
const FIGURE_RE = /(?:[$€£₹]|\b(?:Rs\.?|USD|EUR|INR)\s?)\s?\d[\d,.]*(?:[\s-]?(?:bn|billion|mn|million|trillion|crore|lakh\s+crore|lakh))?|\b\d[\d,.]*(?:\s?-\s?\d[\d,.]*)?\s?(?:%|per\s?cent|percent|bps|basis\s+points|times|x\b|bn\b|billion|million|trillion|crore|lakh\s+crore)/i;
/** What the number is about: trade terms, or one of the sectors. An index's daily move is not about the event. */
const FIGURE_TOPIC_RE = /\b(?:tariffs?|dut(?:y|ies)|exports?|imports?|market|trade|shipments?|orders|investments?|fdi|outlay|allocation|subsid(?:y|ies)|capex|revenue|jobs|prices?|rates?)\b/i;
const INDEX_MOVE_RE = /\b(?:sensex|nifty|dalal\s+street|benchmark\s+indices)\b/i;

const TIMING_RE = /\b(?:takes?\s+effect|come(?:s)?\s+into\s+(?:force|effect)|implementation|implemented|ratif\w+|parliamentary\s+approvals?|effective\s+from|expected\s+(?:in|by)\s+(?:early\s+|mid[- ]|late\s+)?20\d\d|from\s+(?:1\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)|phased\s+(?:in|over)|over\s+(?:the\s+next\s+)?\d+\s+years)\b/i;

/** The word to add to a news search for one sector: "textiles", "seafood". */
export function sectorSearchWord(id: string): string {
  const def = SECTOR_LEXICON.find((d) => d.id === id);
  return def ? def.q || def.label.split(/[\s,&]+/)[0].toLowerCase() : '';
}

/** Splits on sentence ends only, so "duty of up to 26% while …" stays whole. */
function fullSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z"'“₹$])/)
    .map((x) => x.trim().replace(/[.…\s]+$/, ''))
    .filter((x) => x.length > 12);
}

/** Sentences in the numbered results that state a figure about the event, one per figure, most-cited coverage first. */
export function citedFigures(results: WebResult[], limit = 6): ImpactFigure[] {
  const out: ImpactFigure[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    for (const sentence of [...fullSentences(r.title), ...fullSentences(r.snippet)]) {
      const m = FIGURE_RE.exec(sentence);
      if (!m || INDEX_MOVE_RE.test(sentence)) continue;
      const cleaned = sentence.replace(NOT_A_SECTOR_RE, ' ');
      if (!FIGURE_TOPIC_RE.test(sentence) && !SECTOR_LEXICON.some((d) => d.re.test(cleaned))) continue;
      const key = m[0].toLowerCase().replace(/\s+/g, '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text: sentence, cite: r.n });
      break; // one figure line per source keeps the list from being one article
    }
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Reads the numbered results. Every sector and company returned is named in at least one of them; [cites] says which.
 */
export function readImpact(results: WebResult[], deps: ImpactDeps = {}): ImpactRead {
  const sectors = new Map<string, { def: SectorDef; stance: ImpactStance; why: string; whyHasCue: boolean; cites: Set<number> }>();
  const stocks = new Map<string, { name: string; stance: ImpactStance; why: string; whyHasCue: boolean; cites: Set<number> }>();
  const sectorFigure = new Map<string, { value: string; text: string; cite: number }>();
  const sectorCompanies = new Map<string, Map<string, { symbol: string; name: string; cite: number }>>();
  const idsIn = (text: string) => {
    const c = text.replace(NOT_A_SECTOR_RE, ' ').replace(PAIR_RE, ' ');
    return SECTOR_LEXICON.filter((d) => d.re.test(c)).map((d) => d.id);
  };

  for (const r of results) {
    // Whose story the article is telling so far. "… rattling Pakistan & Bangladesh. Here is how it threatens billions
    // in textile exports" — the second sentence names no country, so it is about the ones before it.
    let carried: 'home' | 'foreign' | 'none' = 'none';
    const titleSectors = idsIn(r.title);
    for (const sentence of [...sentencesOf(r.title), ...sentencesOf(r.snippet)]) {
      const cleaned = sentence.replace(NOT_A_SECTOR_RE, ' ').replace(PAIR_RE, ' ');
      const sentenceStance = stanceOf(cleaned);
      const before = carried;
      const last = sideBefore(cleaned, cleaned.length);
      if (last !== 'none') carried = last;
      for (const def of SECTOR_LEXICON) {
        const at = def.re.exec(cleaned);
        if (!at) continue;
        // "European cars … stand to gain" is not a gain for India's car makers: the other side's sector is only named.
        const own = sideBefore(cleaned, at.index);
        const side = own !== 'none' ? own : last === 'none' ? before : 'none';
        const stance: ImpactStance = side === 'foreign' ? 'named' : stanceAt(cleaned, at.index, sentenceStance);
        const hasCue = stance !== 'named';
        const fig = FIGURE_RE.exec(sentence);
        if (fig && !INDEX_MOVE_RE.test(sentence) && !sectorFigure.has(def.id)) sectorFigure.set(def.id, { value: fig[0].trim(), text: sentence, cite: r.n });
        const cur = sectors.get(def.id);
        if (!cur) sectors.set(def.id, { def, stance, why: sentence, whyHasCue: hasCue, cites: new Set([r.n]) });
        else {
          cur.stance = merge(cur.stance, stance);
          cur.cites.add(r.n);
          // Keep the sentence that says most: one with a stance word beats one that only lists the sector.
          if (hasCue && !cur.whyHasCue) {
            cur.why = sentence;
            cur.whyHasCue = true;
          }
        }
      }
      const stance = sentenceStance;
      const hasCue = stance !== 'named';
      // A research house quoted as the author ("Crisil Intelligence examines …", "according to ICRA") is the source, not a company affected.
      const found = (deps.findStocks?.(sentence) || []).filter((c) => {
        const first = (c.name.split(/\s+/)[0] || c.symbol).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return !new RegExp(`\\b(?:according\\s+to\\s+(?:a\\s+)?${first}|${first}(?:\\s+\\w+)?\\s+(?:Intelligence|Ratings?|Research|Securities|report|study|note|examines|estimates|analysts?))\\b`, 'i').test(sentence);
      });
      // A company belongs with the sector its sentence names, else the one its article's headline is about, else its own.
      const here = found.length ? idsIn(sentence) : [];
      for (const s of found) {
        const own = deps.sectorOf?.(s.symbol);
        const ownId = own ? SECTOR_LEXICON.find((d) => d.panelKey === own)?.id : undefined;
        for (const id of here.length ? here : titleSectors.length ? titleSectors : ownId ? [ownId] : []) {
          if (!sectorCompanies.has(id)) sectorCompanies.set(id, new Map());
          if (!sectorCompanies.get(id)!.has(s.symbol)) sectorCompanies.get(id)!.set(s.symbol, { symbol: s.symbol, name: s.name, cite: r.n });
        }
      }
      for (const s of found) {
        const cur = stocks.get(s.symbol);
        if (!cur) stocks.set(s.symbol, { name: s.name, stance, why: sentence, whyHasCue: hasCue, cites: new Set([r.n]) });
        else {
          cur.stance = merge(cur.stance, stance);
          cur.cites.add(r.n);
          if (hasCue && !cur.whyHasCue) {
            cur.why = sentence;
            cur.whyHasCue = true;
          }
        }
      }
    }
  }

  const panel = deps.panel || null;
  // First session on or after the event date; the close before it is the base. Needs a session on each side.
  const sinceIndex = panel && deps.eventDate ? panel.dates.findIndex((d) => d >= deps.eventDate!) : -1;
  const hasSince = sinceIndex > 0;
  const rank = (s: { stance: ImpactStance; cites: Set<number> }) => s.cites.size * 2 + (s.stance === 'named' ? 0 : 1);

  const sectorOut: ImpactSector[] = [...sectors.values()]
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 8)
    .map(({ def, stance, why, cites }) => {
      const out: ImpactSector = { id: def.id, label: def.label, stance, why, cites: [...cites].sort((a, b) => a - b), panelKey: def.panelKey };
      const fig = sectorFigure.get(def.id);
      if (fig) out.figure = fig;
      const named = sectorCompanies.get(def.id);
      if (named?.size) out.companies = [...named.values()].slice(0, 4);
      const members = panel ? (def.panelKey ? panel.sectorMembers[def.panelKey] : def.themeId ? deps.themeMembers?.(def.themeId) : undefined) || [] : [];
      const moves: number[] = [];
      const since: number[] = [];
      let lastIndex = -1;
      for (const sym of members) {
        const m = panel?.stocks[sym] ? recentMove(panel.stocks[sym].close) : null;
        if (m) {
          moves.push(m.move);
          lastIndex = Math.max(lastIndex, m.index);
        }
        const sv = hasSince && panel?.stocks[sym] ? moveFrom(panel.stocks[sym].close, sinceIndex) : null;
        if (sv != null) since.push(sv);
      }
      if (since.length >= 3) out.moveSince = Math.round(median(since) * 10) / 10;
      if (panel && moves.length >= 3) {
        out.move1m = Math.round(median(moves) * 10) / 10;
        out.membersUp = moves.filter((v) => v > 0).length;
        out.membersCounted = moves.length;
        out.moveAsOf = panel.dates[lastIndex] || panel.asOf;
      }
      return out;
    });

  const stockOut: ImpactStock[] = [...stocks.entries()]
    .sort((a, b) => rank(b[1]) - rank(a[1]))
    .slice(0, 8)
    .map(([symbol, s]) => {
      const out: ImpactStock = { symbol, name: s.name, stance: s.stance, why: s.why, cites: [...s.cites].sort((a, b) => a - b) };
      const m = panel?.stocks[symbol] ? recentMove(panel.stocks[symbol].close) : null;
      if (m && panel) {
        out.close = m.last;
        out.move1m = Math.round(m.move * 10) / 10;
        out.asOf = panel.dates[m.index] || panel.asOf;
        const sv = hasSince ? moveFrom(panel.stocks[symbol].close, sinceIndex) : null;
        if (sv != null) out.moveSince = Math.round(sv * 10) / 10;
      } else {
        const q = deps.lastClose?.(symbol);
        if (q && q.close > 0) {
          out.close = q.close;
          out.asOf = q.asOf;
        }
      }
      return out;
    });

  const read: ImpactRead = { sectors: sectorOut, stocks: stockOut, figures: citedFigures(results) };
  if (hasSince && panel && (sectorOut.some((x) => x.moveSince != null) || stockOut.some((x) => x.moveSince != null))) {
    read.since = { date: deps.eventDate!, baseDate: panel.dates[sinceIndex - 1] };
  }
  if (deps.tipTexts?.length && deps.findStocks) {
    const extra = new Map<string, { symbol: string; name: string }>();
    let naming = 0;
    for (const t of deps.tipTexts) {
      const before = extra.size;
      for (const c of deps.findStocks(t)) {
        // The broker making the call ("Motilal lists 10 picks") is its author, not a company it names.
        const first = (c.name.split(/\s+/)[0] || c.symbol).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const author = new RegExp(`\\b${first}(?:\\s+\\w+){0,2}\\s+(?:lists?|names?|identif(?:y|ies)|sees|picks?|recommends?|says|bets|initiates?|upgrades?|downgrades?)\\b`, 'i').test(t);
        if (!author && !stocks.has(c.symbol) && !extra.has(c.symbol)) extra.set(c.symbol, c);
      }
      if (extra.size > before) naming++;
    }
    if (extra.size) {
      read.tipNamed = [...extra.values()].slice(0, 8);
      read.tipArticles = naming;
    }
  }
  outer: for (const r of results) {
    for (const sentence of [...fullSentences(r.title), ...fullSentences(r.snippet)]) {
      if (TIMING_RE.test(sentence) && !/\?/.test(sentence)) {
        read.timing = { text: sentence, cite: r.n };
        break outer;
      }
    }
  }
  return read;
}

export const STANCE_LABEL: Record<ImpactStance, string> = {
  gain: 'gains cited',
  pressure: 'risks cited',
  mixed: 'gains and risks cited',
  named: 'named',
};

export const STANCE_TONE: Record<ImpactStance, 'up' | 'down' | 'warn' | ''> = { gain: 'up', pressure: 'down', mixed: 'warn', named: '' };
