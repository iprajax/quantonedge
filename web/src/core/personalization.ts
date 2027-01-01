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
    tagline: 'Bloomberg-style institutional desk & visual maths',
    systemFocus:
      'Act like a senior Bloomberg Terminal desk analyst for Indian markets: NEVER write walls of text. Lead with a razor-sharp 1-sentence Quick Take, use concise Markdown comparison tables for side-by-side figures, and close with at most 3 tight bullets on Risks & Watchpoints. Educational only, never buy/sell calls.',
  },
  PLANNER: {
    id: 'PLANNER',
    title: 'Financial planner',
    tagline: 'Goals, SIPs, asset glidepath, tax & FIRE',
    systemFocus:
      'Act like a fiduciary Indian financial planner: frame answers around the user horizon, tax slab, emergency buffer, asset allocation, and real post-inflation compounding. Explain trade-offs objectively; never prescribe specific buy/sell calls.',
  },
  ADVISOR: {
    id: 'ADVISOR',
    title: 'Research',
    tagline: 'Deep equity risk, concentration & scenarios',
    systemFocus:
      'Act like a fundamental equity researcher: analyze business quality, drawdowns, relative valuation, volatility, and sector concentration objectively. Present both bull and bear angles cleanly without buy/sell recommendations.',
  },
};

export function greetingForProfile(p: PersonalizationProfile): { title: string; subtitle: string } {
  const hr = new Date().getHours();
  const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const session =
    hr >= 9 && hr < 16
      ? 'NSE & BSE cash session active · 429 commands & 1,012 visuals ready'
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
    { label: 'Compare Reliance vs HDFC Bank', prompt: 'Compare Reliance vs HDFC Bank for a long-term investor', badge: 'Decision Matrix' },
    { label: 'Scan the market for anomalies', prompt: '/anomalies', badge: 'Anomalies' },
  ];

  if (profile.persona === 'PLANNER' || profile.riskStyle === 'conservative') {
    list.push({ label: `FIRE Plan (₹${Math.round(profile.monthlyExpense / 1000)}K/mo)`, prompt: `/fire ${profile.monthlyExpense}`, badge: 'Personalized' });
    list.push({ label: `Cash Parking (${profile.taxSlab}% Slab)`, prompt: `/cashpark 1000000`, badge: 'Tax Smart' });
  } else if (profile.riskStyle === 'trader') {
    list.push({ label: 'Stealth Accumulation & CUSUM Hunt', prompt: 'find stealth institutional accumulation and CUSUM breaks today', badge: 'AI Selector' });
    list.push({ label: 'FII / DII / Pro F&O Positioning', prompt: '/partoi', badge: 'Derivatives' });
  } else {
    list.push({ label: 'IPO Valuation & Demand Desk', prompt: '/ipo', badge: 'IPO Desk' });
    list.push({ label: 'Full 652-Algo Stock Profile · BSE', prompt: '/anomalies BSE', badge: '652 Algos' });
  }

  list.push({ label: 'FII / DII Cash & Participant OI', prompt: '/partoi', badge: 'Flows' });
  list.push({ label: 'Explore 1,012 Visual Artifacts', prompt: '/artifacts', badge: '119 D3 Charts' });
  return list.slice(0, 6);
}

/**
 * Extracts explicit user personalization facts stated naturally in chat
 * (e.g., "my name is Pradeep", "I am 35", "30% tax slab", "SIP 40000")
 * and saves them locally to IndexedDB (zero cloud upload).
 */
export function extractPersonalFacts(text: string): { profilePatch: Partial<PersonalizationProfile>; note?: string } {
  const patch: Partial<PersonalizationProfile> = {};
  const notes: string[] = [];

  const nameM = /\b(?:[Mm]y name is|[Cc]all me|[Ii]'m|[Ii] am)\s+([A-Z][a-z]{2,18})\b/.exec(text);
  if (nameM && !['Investing', 'Looking', 'Saving', 'Buying', 'Planning', 'Interested', 'Conservative', 'Balanced'].includes(nameM[1])) {
    patch.name = nameM[1];
    notes.push(`Name: ${nameM[1]}`);
  }
  const ageM = /\b(?:i am|i'm|age)\s+(\d{2})\s*(?:years?\s*old|yrs?)?\b/i.exec(text);
  if (ageM) {
    const age = Number(ageM[1]);
    if (age >= 18 && age <= 80) {
      patch.age = age;
      notes.push(`Age: ${age} (glidepath ${Math.max(25, Math.min(80, 105 - age))}% equity baseline)`);
    }
  }
  const slabM = /\b(10|20|30)\s*%\s*(?:tax\s*)?slab\b/i.exec(text);
  if (slabM) {
    patch.taxSlab = Number(slabM[1]) as 10 | 20 | 30;
    notes.push(`Tax slab: ${slabM[1]}%`);
  }
  const sipM = /\bsip\s*(?:of\s*)?(?:₹|rs\.?\s*)?([\d,]+)\b/i.exec(text);
  if (sipM) {
    const val = Number(sipM[1].replace(/,/g, ''));
    if (val >= 500 && val <= 5_000_000) {
      patch.monthlySip = val;
      notes.push(`Monthly SIP: ₹${val.toLocaleString('en-IN')}`);
    }
  }
  if (/\bconservative\b/i.test(text) && /\brisk|investor|profile\b/i.test(text)) {
    patch.riskStyle = 'conservative';
    notes.push('Risk style: Conservative');
  } else if (/\baggressive|high risk|growth investor\b/i.test(text)) {
    patch.riskStyle = 'growth';
    notes.push('Risk style: Growth');
  } else if (/\bswing trader|active trader|options trader\b/i.test(text)) {
    patch.riskStyle = 'trader';
    notes.push('Risk style: Active Trader');
  }

  return { profilePatch: patch, note: notes.length ? notes.join(' · ') : undefined };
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
    `User profile (private on-device):${profile.name ? ` Name=${profile.name};` : ''} Risk=${profile.riskStyle}; Age=${profile.age}; Horizon=${profile.horizonYears}Y; Tax=${profile.taxSlab}% (${profile.taxRegime} regime); Monthly SIP=₹${profile.monthlySip.toLocaleString('en-IN')}; Preferred sectors=${profile.preferredSectors.join(', ') || 'Broad'}.`,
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
    `User profile (private on-device):${profile.name ? ` Name=${profile.name};` : ''} Risk=${profile.riskStyle}; Age=${profile.age}; Horizon=${profile.horizonYears}Y; Tax=${profile.taxSlab}% (${profile.taxRegime} regime); Monthly SIP=₹${profile.monthlySip.toLocaleString('en-IN')}; Preferred sectors=${profile.preferredSectors.join(', ') || 'Broad'}.`,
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
