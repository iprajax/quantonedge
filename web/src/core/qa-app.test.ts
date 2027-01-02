import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketPanelData } from '../types';
import { CommandPalette } from '../components/CommandPalette';
import { CrashPage } from '../components/CrashPage';
import { PersonalizationModal } from '../components/PersonalizationModal';
import { resolveProvenanceState } from '../state/provenanceState';
import { createSeedAcePlaybook, loadAcePlaybook, saveAcePlaybook } from './acePlaybook';
import type { LandingCore } from './landingData';
import { DEFAULT_PROFILE } from './personalization';
import { sinceThen } from './stockGlance';
import { hasHistory, seriesOf } from './stockHistory';

const web = process.cwd();
const json = <T>(file: string) => JSON.parse(fs.readFileSync(path.join(web, 'public/data', file), 'utf8')) as T;
const core = json<LandingCore>('landing_core.json');
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
const nothing = () => undefined;

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
});

describe('before the full price file has arrived', () => {
  // The app starts with this small file in place of the price file.
  const small = core as unknown as MarketPanelData;

  it('reads closes from the small file without the turnover it does not hold', () => {
    expect(Object.keys(core.stocks).length).toBeGreaterThan(0);
    for (const sym of Object.keys(core.stocks)) {
      const s = seriesOf(small, sym)!;
      expect(s.close.length, sym).toBeGreaterThan(0);
      expect(s.valCr.every((v) => v === 0), sym).toBe(true);
      expect(sinceThen(sym, core.dates.at(-5)!, small)!.toDate, sym).toBe(core.dates.at(-1));
      expect(() => hasHistory(sym, small, null)).not.toThrow();
    }
  });

  it('says that the commands are loading, and lets a failed download be tried again', () => {
    const palette = (loadError: string | null) => html(createElement(CommandPalette, { catalog: null, loadError, onRetry: nothing, onRun: nothing, onFill: nothing, onClose: nothing }));
    expect(palette(null)).toContain('Loading the commands');
    expect(palette(null)).not.toContain('Try again');
    expect(palette('HTTP 503')).toContain('could not load');
    expect(palette('HTTP 503')).toContain('Try again');
    for (const at of [palette(null), palette('HTTP 503')]) expect(at).not.toMatch(/\(0\)|No command/);
  });
});

describe('the page that replaces a broken one', () => {
  const page = (message: string, again: boolean) => html(createElement(CrashPage, { message, again }));

  it('offers a reload first, and deleting chats only when that did not help', () => {
    expect(page('x is undefined', false)).toContain('Your chats are still saved');
    expect(page('x is undefined', false)).toContain('>Reload</button>');
    expect(page('x is undefined', false)).not.toContain('Delete');
    expect(page('x is undefined', true)).toContain('Delete saved chats');
  });

  it('never blames saved chats for a file that did not download', () => {
    for (const m of ['Failed to fetch dynamically imported module: https://x/y.js', 'error loading dynamically imported module', 'Importing a module script failed.', 'Unable to preload CSS for /a.css']) {
      expect(page(m, true), m).toContain('could not be loaded');
      expect(page(m, true), m).not.toContain('Delete');
    }
  });
});

describe('the rules for answers', () => {
  it('shows the current wording of a built-in rule to someone who saved the old one', () => {
    const [first, second, ...rest] = createSeedAcePlaybook().bullets;
    const own = { ...first, id: 'mine', source: 'user', content: 'Show me gold first' } as typeof first;
    saveAcePlaybook({ ...createSeedAcePlaybook(), bullets: [{ ...first, content: 'archived CORS-blocked packs', helpful: 7 }, own, ...rest] });
    const now = loadAcePlaybook().bullets;
    expect(now[0]).toMatchObject({ content: first.content, helpful: 7 });
    expect(now[1].content).toBe('Show me gold first');
    expect(now.some((b) => b.id === second.id)).toBe(false);
  });

  it.each(['ace', 'profile'] as const)('names its fields, and uses no words from inside the program (%s)', (initialTab) => {
    const at = html(
      createElement(PersonalizationModal, {
        initialTab, profile: DEFAULT_PROFILE, memories: [], acePlaybook: createSeedAcePlaybook(), onCurateAce: nothing, onResetAce: nothing, themeMode: 'dark', gpuProbe: null,
        llmStatus: { state: 'idle', cached: false } as never, activePreset: 'qwen35-0.8b', onSelectPreset: nothing, onUpdateProfile: nothing, onAddMemory: nothing, onDeleteMemory: nothing,
        onThemeMode: nothing, onLoadModel: nothing, onUnloadModel: nothing, onClose: nothing,
      }),
    );
    const fields = (part: string) => part.match(/<(?:input|select|textarea)\b[^>]*>/g) || [];
    expect(fields(at).length).toBeGreaterThan(2);
    // A field is named by the label around it, or by its own aria-label.
    for (const f of fields(at.replace(/<label\b.*?<\/label>/g, ''))) expect(f, f).toContain('aria-label="');
    expect(at.replace(/<[^>]+>/g, ' ')).not.toMatch(/\bACE\b|bullet|delta|curat|reflect|heuristic|ontology|deterministic|CUSUM|glidepath|compounder|institutional/i);
  });
});

describe('the mark on an answer', () => {
  it('says ON DEVICE for saved prices: nothing is known there about the connection', () => {
    for (const dataDate of ['2026-12-16', '2026-12-11']) {
      const now = Date.parse('2026-12-16T12:00:00Z');
      expect(resolveProvenanceState({ origin: 'dataset', dataDate, syncedAtMs: now, computedAtMs: now, pulledFrom: 'NSE prices', nowMs: now }).modeChip).toBe('ON DEVICE');
    }
  });
});

describe('chart colours', () => {
  it('draws a second line in blue that cannot be taken for the price line', () => {
    const script = fs.readFileSync(path.join(web, 'scripts/sync-viz.mjs'), 'utf8');
    const overlay = script.slice(script.indexOf("'r_overlay.js'")).split('\n')[0];
    const [light, dark] = overlay.match(/#[0-9A-F]{6}/g)!;
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const far = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
    const [darkText, lightText] = [...script.matchAll(/text: "(#[0-9A-F]{6})"/g)].map((m) => m[1]);
    expect(far(dark, darkText)).toBeGreaterThan(100);
    expect(far(light, lightText)).toBeGreaterThan(100);
  });
});
