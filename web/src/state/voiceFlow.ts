/**
 * 1:1 port of Android's VoiceFlow state machine + Indian financial pronunciation rules (Pronounce.kt).
 */
export type VoiceState = 'Off' | 'Listening' | 'Hearing' | 'Thinking' | 'Speaking' | 'Paused';

export type VoiceEvent =
  | { type: 'Start' }
  | { type: 'Heard'; partial: string }
  | { type: 'Final'; text: string }
  | { type: 'ReplyReady' }
  | { type: 'Spoken' }
  | { type: 'BargeIn' }
  | { type: 'Pause' }
  | { type: 'Resume' }
  | { type: 'End' };

export function reduceVoiceFlow(state: VoiceState, ev: VoiceEvent): VoiceState {
  switch (ev.type) {
    case 'Start':
      return state === 'Off' ? 'Listening' : state;
    case 'Heard':
      return state === 'Listening' || state === 'Hearing' ? 'Hearing' : state;
    case 'Final':
      return state === 'Listening' || state === 'Hearing' ? 'Thinking' : state;
    case 'ReplyReady':
      return state === 'Thinking' ? 'Speaking' : state;
    case 'Spoken':
      return state === 'Speaking' ? 'Listening' : state;
    case 'BargeIn':
      return state === 'Speaking' ? 'Listening' : state;
    case 'Pause':
      return state === 'Off' ? 'Off' : 'Paused';
    case 'Resume':
      return state === 'Paused' ? 'Listening' : state;
    case 'End':
      return 'Off';
    default:
      return state;
  }
}

const KNOWN_SPEAK: Record<string, string> = {
  INFY: 'Infosys',
  TCS: 'T C S',
  HDFCBANK: 'H D F C Bank',
  ICICIBANK: 'I C I C I Bank',
  SBIN: 'S B I',
  BHARTIARTL: 'Bharti Airtel',
  TMPV: 'Tata Motors',
  ETERNAL: 'Zomato Eternal',
  NSE: 'N S E',
  BSE: 'B S E',
  SEBI: 'SEBI',
  AMFI: 'AMFI',
  CAGR: 'C A G R',
  DCF: 'D C F',
  PE: 'P E',
  'P/E': 'P E',
  FII: 'F I I',
  DII: 'D I I',
  VIX: 'VIX',
  SIP: 'S I P',
  EMI: 'E M I',
  FIRE: 'FIRE',
  LTCG: 'long term capital gains',
  STCG: 'short term capital gains',
};

/** Indian-friendly speech normalization: ₹ -> rupees, Cr -> crore, L -> lakh, tickers spoken naturally. */
export function pronounceIndian(raw: string): string {
  return raw
    .replace(/[#*_`|>]/g, ' ')
    .replace(/₹\s?([\d,.]+)\s?Cr\b/gi, '$1 crore rupees')
    .replace(/₹\s?([\d,.]+)\s?L\b/gi, '$1 lakh rupees')
    .replace(/₹\s?([\d,.]+)/g, '$1 rupees')
    .replace(/−/g, 'minus ')
    .replace(/%/g, ' percent')
    .replace(/\b([A-Z]{2,12})\b/g, (m) => KNOWN_SPEAK[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}
