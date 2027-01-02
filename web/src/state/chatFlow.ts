/**
 * 1:1 port of Android's ChatFlow finite state machine.
 * Enforces legal turn lifecycle transitions and prevents overlapping turns or silent drops.
 */
export type ChatPhase = 'Idle' | 'Thinking' | 'Generating' | 'Error';

export type ChatEvent =
  | { type: 'Send'; text: string; threadId?: string }
  | { type: 'Queue'; text: string; threadId?: string }
  | { type: 'Dequeue' }
  | { type: 'FirstToken' }
  | { type: 'Done' }
  | { type: 'Stopped' }
  | { type: 'Failed'; message: string }
  | { type: 'Reset' };

/** A question sent while another was being answered or the data was still loading, with the chat it was typed in. */
export interface QueuedPrompt {
  text: string;
  threadId?: string;
}

export interface ChatFlowState {
  phase: ChatPhase;
  busy: boolean;
  activePrompt: string | null;
  error: string | null;
  /** Oldest first. Each one runs when the answers before it are done, stopped or failed. */
  queue: QueuedPrompt[];
}

export const INITIAL_CHAT_FLOW: ChatFlowState = {
  phase: 'Idle',
  busy: false,
  activePrompt: null,
  error: null,
  queue: [],
};

export function reduceChatFlow(state: ChatFlowState, ev: ChatEvent): ChatFlowState {
  switch (ev.type) {
    case 'Send':
      if (state.busy) return reduceChatFlow(state, { ...ev, type: 'Queue' });
      return {
        phase: 'Thinking',
        busy: true,
        activePrompt: ev.text,
        error: null,
        queue: state.queue,
      };
    case 'Queue':
      return { ...state, queue: [...state.queue, { text: ev.text, threadId: ev.threadId }] };
    case 'Dequeue':
      return { ...state, queue: state.queue.slice(1) };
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
        queue: state.queue,
      };
    case 'Failed':
      return {
        phase: 'Error',
        busy: false,
        activePrompt: null,
        error: ev.message,
        queue: state.queue,
      };
    case 'Reset':
      return { ...INITIAL_CHAT_FLOW };
    default:
      return state;
  }
}
