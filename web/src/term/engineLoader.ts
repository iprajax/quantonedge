/**
 * The terminal engine and the anomaly library are the two largest pieces of the app (about 300 KB of script between
 * them) and nothing on first paint needs them. This module is the only door to both: the page loads without them,
 * fetches them when the browser is idle, and anything that needs one awaits it here.
 *
 * Do not import './terminalEngine', '../core/algoRouter' or '../core/algoLibrary' from a component — that puts them
 * back into the first download (engineLoader.test.ts checks).
 */
import type { RunContext } from './terminalEngine';

type Engine = typeof import('./terminalEngine');
type AlgoRouter = typeof import('../core/algoRouter');

let engine: Engine | null = null;
let enginePromise: Promise<Engine> | null = null;
let algoRouter: AlgoRouter | null = null;
let algoRouterPromise: Promise<AlgoRouter> | null = null;

export function loadEngine(): Promise<Engine> {
  if (!enginePromise) {
    enginePromise = import('./terminalEngine').then(
      (m) => (engine = m),
      (e) => {
        enginePromise = null; // a failed download (offline) can be tried again
        throw e;
      },
    );
  }
  return enginePromise;
}

export function loadAlgoRouter(): Promise<AlgoRouter> {
  if (!algoRouterPromise) {
    algoRouterPromise = import('../core/algoRouter').then(
      (m) => (algoRouter = m),
      (e) => {
        algoRouterPromise = null;
        throw e;
      },
    );
  }
  return algoRouterPromise;
}

/** The engine if it has arrived, for the few synchronous callers; null until then. */
export function loadedEngine(): Engine | null {
  return engine;
}

export function loadedAlgoRouter(): AlgoRouter | null {
  return algoRouter;
}

/** Same call as the engine's own: it was already asynchronous, so callers do not change. */
export const runTerminalCommand: Engine['runTerminalCommand'] = async (raw, ctx) => (await loadEngine()).runTerminalCommand(raw, ctx);

/** Nothing is cached until the engine has run, so there is nothing to clear before it loads. */
export function clearPackCache(): void {
  engine?.clearPackCache();
}

/** Starts both downloads once the browser is idle, so the first command does not wait for them. */
export function prefetchEngines(): void {
  const start = () => {
    void loadEngine().catch(() => undefined);
    void loadAlgoRouter().catch(() => undefined);
  };
  const w = typeof window !== 'undefined' ? (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }) : null;
  if (w?.requestIdleCallback) w.requestIdleCallback(start, { timeout: 2500 });
  else setTimeout(start, 1200);
}

export type { RunContext };
