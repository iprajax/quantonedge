import { pronounceIndian, reduceVoiceFlow, type VoiceEvent, type VoiceState } from '../state/voiceFlow';

export interface VoiceSnapshot {
  state: VoiceState;
  partial: string;
  caption: string;
  ttsSupported: boolean;
  sttSupported: boolean;
  muted: boolean;
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pickIndianVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  return (
    voices.find((v) => /en[-_]IN/i.test(v.lang) && v.localService) ||
    voices.find((v) => /en[-_]IN/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang) && v.localService) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0]
  );
}

/**
 * Browser Voice Engine driven strictly by the VoiceFlow finite state machine.
 * Uses local browser TTS with Indian financial pronunciation (`pronounceIndian`) and
 * browser speech recognition where available, with instant barge-in support.
 */
export class VoiceController {
  private state: VoiceState = 'Off';
  private partial = '';
  private caption = '';
  private muted = false;
  private rec: InstanceType<SpeechRecognitionCtor> | null = null;
  private listeners = new Set<(snap: VoiceSnapshot) => void>();
  private onTranscriptCb: ((text: string) => void) | null = null;

  get ttsSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  get sttSupported(): boolean {
    return getRecognitionCtor() !== null;
  }

  snapshot(): VoiceSnapshot {
    return {
      state: this.state,
      partial: this.partial,
      caption: this.caption,
      ttsSupported: this.ttsSupported,
      sttSupported: this.sttSupported,
      muted: this.muted,
    };
  }

  subscribe(fn: (snap: VoiceSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private dispatch(ev: VoiceEvent): void {
    this.state = reduceVoiceFlow(this.state, ev);
    this.emit();
  }

  /** One-shot read-aloud for any chat reply / card summary (does not open mic). */
  speakOnce(rawText: string): void {
    if (!this.ttsSupported) return;
    window.speechSynthesis.cancel();
    const clean = pronounceIndian(rawText).slice(0, 900);
    if (!clean) return;
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickIndianVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || 'en-IN';
    u.rate = 1.03;
    this.caption = clean;
    this.emit();
    u.onend = () => {
      this.caption = '';
      this.emit();
    };
    window.speechSynthesis.speak(u);
  }

  stopSpeaking(): void {
    if (this.ttsSupported) window.speechSynthesis.cancel();
    this.caption = '';
    if (this.state === 'Speaking') this.dispatch({ type: 'BargeIn' });
    else this.emit();
  }

  startLive(onTranscript: (text: string) => void): void {
    this.onTranscriptCb = onTranscript;
    this.partial = '';
    this.dispatch({ type: 'Start' });
    this.beginListening();
  }

  private beginListening(): void {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      this.partial = 'Browser voice dictation unavailable — tap any suggestion pill or type below.';
      this.emit();
      return;
    }
    try {
      this.rec?.abort();
    } catch {
      // ignore
    }
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.continuous = false;
    rec.interimResults = true;
    rec.onresult = (ev: any) => {
      let interim = '';
      let finalText = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const t = res[0]?.transcript || '';
        if (res.isFinal) finalText += t;
        else interim += t;
      }
      if (interim) {
        this.partial = interim.trim();
        this.dispatch({ type: 'Heard', partial: this.partial });
      }
      if (finalText.trim()) {
        const clean = finalText.trim();
        this.partial = clean;
        this.dispatch({ type: 'Final', text: clean });
        this.onTranscriptCb?.(clean);
      }
    };
    rec.onerror = () => {
      if (this.state === 'Listening' || this.state === 'Hearing') {
        this.dispatch({ type: 'Pause' });
      }
    };
    rec.onend = () => {
      if (this.state === 'Listening' && !this.muted) {
        // Stay ready unless paused/thinking
      }
    };
    this.rec = rec;
    try {
      rec.start();
    } catch {
      this.dispatch({ type: 'Pause' });
    }
  }

  speakReplyInLive(rawText: string): void {
    if (this.state === 'Off') return;
    const clean = pronounceIndian(rawText).slice(0, 700);
    if (!clean || !this.ttsSupported || this.muted) {
      this.dispatch({ type: 'ReplyReady' });
      this.dispatch({ type: 'Spoken' });
      if (this.state === 'Listening') this.beginListening();
      return;
    }
    window.speechSynthesis.cancel();
    this.caption = clean;
    this.dispatch({ type: 'ReplyReady' });
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickIndianVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || 'en-IN';
    u.rate = 1.04;
    u.onend = () => {
      this.caption = '';
      this.dispatch({ type: 'Spoken' });
      if (this.state === 'Listening') this.beginListening();
    };
    window.speechSynthesis.speak(u);
  }

  togglePause(): void {
    if (this.state === 'Paused') {
      this.dispatch({ type: 'Resume' });
      this.beginListening();
    } else if (this.state !== 'Off') {
      try {
        this.rec?.abort();
      } catch {
        // ignore
      }
      if (this.ttsSupported) window.speechSynthesis.cancel();
      this.dispatch({ type: 'Pause' });
    }
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.muted && this.ttsSupported) window.speechSynthesis.cancel();
    this.emit();
  }

  endLive(): void {
    try {
      this.rec?.abort();
    } catch {
      // ignore
    }
    this.rec = null;
    if (this.ttsSupported) window.speechSynthesis.cancel();
    this.partial = '';
    this.caption = '';
    this.onTranscriptCb = null;
    this.dispatch({ type: 'End' });
  }
}

export const voiceController = new VoiceController();
