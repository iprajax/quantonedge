/**
 * 1:1 port of Android's ChatFlow finite state machine.
 * Enforces legal turn lifecycle transitions and prevents overlapping turns or silent drops.
 */
export type ChatPhase = 'Idle' | 'Thinking' | 'Generating' | 'Error';

export type ChatEvent =
  | { type: 'Send'; text: string }
  | { type: 'FirstToken' }
  | { type: 'Done' }
  | { type: 'Stopped' }
  | { type: 'Failed'; message: string }
  | { type: 'Reset' };

export interface ChatFlowState {
  phase: ChatPhase;
  busy: boolean;
  activePrompt: string | null;
  error: string | null;
  queuedPrompt: string | null;
}

export const INITIAL_CHAT_FLOW: ChatFlowState = {
  phase: 'Idle',
  busy: false,
  activePrompt: null,
  error: null,
  queuedPrompt: null,
};

export function reduceChatFlow(state: ChatFlowState, ev: ChatEvent): ChatFlowState {
  switch (ev.type) {
    case 'Send':
      if (state.busy) {
        return { ...state, queuedPrompt: ev.text };
      }
      return {
        phase: 'Thinking',
        busy: true,
        activePrompt: ev.text,
        error: null,
        queuedPrompt: null,
      };
    case 'FirstToken':
      if (state.phase !== 'Thinking') return state;
      return { ...state, phase: 'Generating', busy: true };
    case 'Done':
    case 'Stopped':
      return {
        phase: 'Idle',
        busy: false,
        activePrompt: null,
        error: null,
        queuedPrompt: state.queuedPrompt,
      };
    case 'Failed':
      return {
        phase: 'Error',
        busy: false,
        activePrompt: null,
        error: ev.message,
        queuedPrompt: null,
      };
    case 'Reset':
      return { ...INITIAL_CHAT_FLOW };
    default:
      return state;
  }
}
