import { ALGO_COUNT } from './algoCount';
import type { MemoryBullet, PersonaId, PersonalizationProfile } from '../types';

export const DEFAULT_PROFILE: PersonalizationProfile = {
  name: '',
  persona: 'ANALYST',
  riskStyle: 'balanced',
  age: 34,
  horizonYears: 10,
  taxSlab: 30,
  taxRegime: 'new',
  monthlySip: 25000,
  monthlyExpense: 100000,
  goals: ['Long-term compounding', 'FIRE corpus'],
  preferredSectors: ['IT', 'Banking'],
  customInstructions: '',
  onboarded: false,
};

export interface PersonaSpec {
  id: PersonaId;
  title: string;
  tagline: string;
  systemFocus: string;
}

export const PERSONAS: Record<PersonaId, PersonaSpec> = {
  ANALYST: {
    id: 'ANALYST',
    title: 'Analyst',
    tagline: 'Short answers with tables and charts',
    systemFocus:
      'Act like a senior Bloomberg Terminal desk analyst for Indian markets: NEVER write walls of text. Lead with a razor-sharp 1-sentence Quick Take, use concise Markdown comparison tables for side-by-side figures, and close with at most 3 tight bullets on Risks & Watchpoints. Educational only, never buy/sell calls.',
  },
  PLANNER: {
    id: 'PLANNER',
    title: 'Financial planner',
    tagline: 'Goals, SIPs, tax and retirement',
    systemFocus:
      'Act like a fiduciary Indian financial planner: frame answers around the user horizon, tax slab, emergency buffer, asset allocation, and real post-inflation compounding. Explain trade-offs objectively; never prescribe specific buy/sell calls.',
  },
  ADVISOR: {
    id: 'ADVISOR',
    title: 'Research',
    tagline: 'The business, its risks and both sides',
    systemFocus:
      'Act like a fundamental equity researcher: analyze business quality, drawdowns, relative valuation, volatility, and sector concentration objectively. Present both bull and bear angles cleanly without buy/sell recommendations.',
  },
};

export function greetingForProfile(p: PersonalizationProfile): { title: string; subtitle: string } {
  const hr = new Date().getHours();
  const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const session =
    hr >= 9 && hr < 16
      ? 'NSE & BSE cash session active · figures are from the last close'
      : hr < 9
        ? 'Pre-market NSE & BSE desk ready · global cues, FII positioning & filings'
        : 'Post-close NSE & BSE desk ready · delivery %, bulk deals & 3Y screeners';
  const who = p.name.trim() ? `, ${p.name.trim()}` : '';
  return {
    title: `${part}${who}`,
    subtitle: `${session}`,
  };
}

/** Personalized home starter suggestions adapting to user's risk style, persona & sectors. */
export function personalizedStarters(profile: PersonalizationProfile): { label: string; prompt: string; badge: string }[] {
  const list: { label: string; prompt: string; badge: string }[] = [
    { label: 'Compare Reliance vs HDFC Bank', prompt: 'Compare Reliance vs HDFC Bank for a long-term investor', badge: 'Compare' },
    { label: 'Scan the market for anomalies', prompt: '/anomalies', badge: 'Anomalies' },
  ];

  if (profile.persona === 'PLANNER' || profile.riskStyle === 'conservative') {
    list.push({ label: `Retire early on ₹${Math.round(profile.monthlyExpense / 1000)}K a month`, prompt: `/fire ${profile.monthlyExpense}`, badge: isOwnFigure(profile, 'monthlyExpense') ? 'Your figure' : 'Example' });
    list.push({ label: `Where to keep ₹10 lakh, ${profile.taxSlab}% tax slab`, prompt: `/cashpark 1000000`, badge: 'After tax' });
  } else if (profile.riskStyle === 'trader') {
    list.push({ label: 'High delivery and a change of pace', prompt: 'find stealth institutional accumulation and CUSUM breaks today', badge: 'Anomalies' });
    list.push({ label: 'Who holds futures and options', prompt: '/partoi', badge: 'F&O' });
  } else {
    list.push({ label: 'IPOs: price, demand & listings', prompt: '/ipo', badge: 'IPOs' });
    list.push({ label: `All ${ALGO_COUNT} detectors on BSE Ltd`, prompt: '/anomalies BSE', badge: 'One stock' });
  }

  list.push({ label: 'What foreign and Indian funds bought', prompt: '/fiidii', badge: 'Flows' });
  list.push({ label: 'Browse charts and tables', prompt: '/artifacts', badge: 'Gallery' });
  return list.slice(0, 6);
}

const AMOUNT = String.raw`(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l)?\b(?:\s*(?:rupees|rs))?`;
const SIP_RE = new RegExp(
  String.raw`\b(?:my\s+(?:monthly\s+)?sip\s+(?:is|of)|i\s+(?:have|do|run|started)\s+an?\s+(?:monthly\s+)?sip\s+of)\s*(?:about\s+|around\s+)?${AMOUNT}` +
    String.raw`|\bi\s+invest\s+(?:about\s+|around\s+)?${AMOUNT}\s*(?:(?:a|per|every|each)\s+month|\/\s*month|monthly|(?:in|through|via|as)\s+(?:an?\s+|my\s+)?sips?\b)`,
  'i',
);
const SIP_PART_RE = new RegExp(String.raw`^(?:monthly\s+)?sip\s+(?:of\s+)?${AMOUNT}$`, 'i');
/** What can follow "call me" without being a name. */
const NOT_A_NAME = /^(?:later|back|when|if|at|on|in|by|not|a|an|the|now|today|tomorrow|again|soon|once|for|about|sir|madam|crazy|stupid|old)$/i;

const unitOf = (unit = '') => (/^(?:k|thousand)$/i.test(unit) ? 1_000 : unit ? 100_000 : 1);

/** A made-up case to work out, not something the person does. */
const SUPPOSED_RE = /^(?:and\s+|but\s+|so\s+)?(?:if|agar)\b|\b(?:what\s+if|what\s+happens|suppose|supposing|assume|assuming|imagine|let['’]?s\s+say|how\s+much|how\s+many|kitn[aei])\b/i;

/**
 * Facts a person states about themselves in chat ("my name is Aarav", "I am 35 years old", "my SIP is 5000"), kept in this
 * browser. Commands, questions and talk about the market or other people state none: "best sip 2027" is not anyone's SIP.
 */
export function extractPersonalFacts(text: string): { profilePatch: Partial<PersonalizationProfile>; note?: string } {
  const patch: Partial<PersonalizationProfile> = {};
  const notes: string[] = [];
  const t = text.trim();
  if (t.startsWith('/') || t.endsWith('?') || SUPPOSED_RE.test(t)) return { profilePatch: patch };

  const name = /\b(?:my name is|mera naam|call me)\s+([a-z]{2,18})\b/i.exec(t)?.[1];
  if (name && !NOT_A_NAME.test(name)) {
    patch.name = name[0].toUpperCase() + name.slice(1);
    notes.push(`Name: ${patch.name}`);
  }
  const age = Number(
    (/\b(?:i am|i['’]?m|my age is)\s+(\d{2})\s*(?:years?|yrs?)(?:\s+old|\s+of\s+age|\s*(?=$|[.,;!]|and\b))/i.exec(t) ||
      /\b(?:i am|i['’]?m|my age is)\s+(\d{2})\s*(?=$|[.!;]|,(?!\d)|and\s+(?:i|my|want|would|plan|have|earn|retir)\b)/i.exec(t))?.[1],
  );
  if (age >= 18 && age <= 80) {
    patch.age = age;
    notes.push(`Age: ${age}`);
  }
  // After an introduction, a part that stands alone is about the same person: "I am 36, 30% tax slab, SIP of 45,000".
  const parts = patch.name || patch.age ? t.split(/[.;,](?!\d)\s*/) : [];
  const alone = (re: RegExp) => parts.map((p) => re.exec(p.trim())).find(Boolean);

  const slab = (/\b(?:(?:i am|i['’]?m|i fall|i come)\s+(?:in|under)|my\s+(?:income\s+)?(?:tax\s+)?slab\s+is)\s+(?:the\s+|a\s+)?(10|20|30)\s*%/i.exec(t) || alone(/^(10|20|30)\s*%\s+(?:income\s+)?(?:tax\s+)?slab$/i))?.[1];
  if (slab) {
    patch.taxSlab = Number(slab) as 10 | 20 | 30;
    notes.push(`Tax slab: ${slab}%`);
  }
  const sip = SIP_RE.exec(t) || alone(SIP_PART_RE);
  if (sip) {
    const amount = Number((sip[1] || sip[3]).replace(/,/g, '')) * unitOf(sip[2] || sip[4]);
    if (amount >= 500 && amount <= 5_000_000) {
      patch.monthlySip = amount;
      notes.push(`Monthly SIP: ₹${amount.toLocaleString('en-IN')}`);
    }
  }
  const risk =
    /\b(?:i am|i['’]?m)\s+an?\s+(?:very\s+|fairly\s+)?(conservative|aggressive|growth|balanced|moderate)\b/i.exec(t)?.[1] ||
    /\bmy\s+risk(?:\s+(?:profile|style|appetite|tolerance|level))?\s+is\s+(?:very\s+)?(conservative|low|aggressive|high|growth|balanced|moderate|medium)\b/i.exec(t)?.[1] ||
    alone(/^(?:an?\s+)?(conservative|aggressive|growth|balanced|moderate)\s+investor$/i)?.[1];
  if (/\b(?:i am|i['’]?m)\s+an?\s+(?:(?:active|swing|day|intraday|options?|f&o|futures)\s+)+trader\b/i.test(t)) {
    patch.riskStyle = 'trader';
    notes.push('Risk style: Active Trader');
  } else if (risk) {
    patch.riskStyle = /conservative|low/i.test(risk) ? 'conservative' : /aggressive|high|growth/i.test(risk) ? 'growth' : 'balanced';
    notes.push(`Risk style: ${patch.riskStyle[0].toUpperCase()}${patch.riskStyle.slice(1)}`);
  }

  return { profilePatch: patch, note: notes.length ? notes.join(' · ') : undefined };
}

/** The saved notes without what a new note from chat replaces: one name, one age, one SIP. Notes the user wrote stay as they are. */
export function dropReplacedNotes(memories: MemoryBullet[], note: string): MemoryBullet[] {
  const kind = (part: string) => part.split(':')[0];
  const kinds = new Set(note.split(' · ').map(kind));
  return memories.flatMap((m) => {
    if (m.source !== 'chat' || !/^(?:Name|Age|Tax slab|Monthly SIP|Risk style): /.test(m.text)) return [m];
    const left = m.text.split(' · ').filter((part) => !kinds.has(kind(part)));
    return left.length ? [{ ...m, text: left.join(' · ') }] : [];
  });
}

/** True when a figure of the profile is the visitor's own, not the example every visitor starts with. */
export function isOwnFigure(profile: PersonalizationProfile, key: 'age' | 'taxSlab' | 'monthlySip' | 'monthlyExpense' | 'horizonYears' | 'riskStyle'): boolean {
  return profile.onboarded || profile[key] !== DEFAULT_PROFILE[key];
}

/** The profile as the model is told it: only what the visitor has said, never the example figures. */
function profileLine(profile: PersonalizationProfile): string {
  const own = (key: Parameters<typeof isOwnFigure>[1], text: string) => (isOwnFigure(profile, key) ? [text] : []);
  const facts = [
    ...(profile.name ? [`Name=${profile.name}`] : []),
    ...own('riskStyle', `Risk=${profile.riskStyle}`),
    ...own('age', `Age=${profile.age}`),
    ...own('horizonYears', `Horizon=${profile.horizonYears}Y`),
    ...own('taxSlab', `Tax=${profile.taxSlab}% (${profile.taxRegime} regime)`),
    ...own('monthlySip', `Monthly SIP=₹${profile.monthlySip.toLocaleString('en-IN')}`),
    ...(profile.onboarded ? [`Preferred sectors=${profile.preferredSectors.join(', ') || 'Broad'}`] : []),
  ];
  return facts.length ? `User profile (private on-device): ${facts.join('; ')}.` : 'The user has not told you their age, income, tax slab, savings or risk style: do not assume any.';
}

/**
 * Builds a BYTE-STABLE static system prompt prefix for on-edge KV-cache pinning
 * across all 11 models (LiteRT-LM Gemma 4 + ONNX Qwen3.5/Qwen3/LFM2.5/Granite/SmolLM2).
 * Never embeds per-minute timestamps or per-query snippets so prefix KV-cache survives across turns!
 */
export function buildStableSystemPrefix(
  profile: PersonalizationProfile,
  memories: MemoryBullet[],
  acePlaybookPrompt = '',
): string {
  const persona = PERSONAS[profile.persona] || PERSONAS.ANALYST;
  const parts: string[] = [
    persona.systemFocus,
    'Time & Data Honesty: Always quote the exact market date from the turn context and explicitly say "Last updated" whenever data is older than today.',
    profileLine(profile),
  ];
  if (profile.customInstructions.trim()) {
    parts.push(`User custom preferences: ${profile.customInstructions.trim().slice(0, 240)}`);
  }
  if (memories.length > 0) {
    parts.push(`Remembered notes: ${memories.slice(0, 6).map((m) => m.text).join('; ')}`);
  }
  if (acePlaybookPrompt.trim()) {
    parts.push(acePlaybookPrompt.trim());
  }
  parts.push('Disclaimer: Educational only — not SEBI-registered investment advice.');
  return parts.join('\n');
}

/** Builds compact personalized system context for local on-edge AI (always time- & data-date-aware; never leaves browser). */
export function buildPersonalizedSystemPrompt(
  profile: PersonalizationProfile,
  memories: MemoryBullet[],
  ontologyHint: string,
  workingMem: string,
  clockContext?: string,
): string {
  const persona = PERSONAS[profile.persona] || PERSONAS.ANALYST;
  const parts: string[] = [
    persona.systemFocus,
    clockContext ||
      `Current time awareness: Always state the exact date of any market figure you quote and clearly note "Last updated" if data is older than today.`,
    profileLine(profile),
  ];
  if (profile.customInstructions.trim()) {
    parts.push(`User custom preferences: ${profile.customInstructions.trim().slice(0, 240)}`);
  }
  if (memories.length > 0) {
    parts.push(`Remembered notes: ${memories.slice(0, 6).map((m) => m.text).join('; ')}`);
  }
  if (workingMem) parts.push(`Conversation state: ${workingMem}`);
  if (ontologyHint) parts.push(ontologyHint);
  parts.push('Disclaimer: Educational only — not SEBI-registered investment advice.');
  return parts.join('\n');
}
