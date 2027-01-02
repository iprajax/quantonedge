import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_PRESET_LIST } from '../ai/litertEngine';
import type { VisualCatalog } from '../types';
import { ALGO_FAMILIES, ALGO_LIBRARY } from './algoLibrary';
import { PLAYBOOK_ENTRIES } from './playbook';
import { toWebCatalog } from './webCatalog';

const ROOT = join(__dirname, '../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
/** Without the parts written from the Android app's code (DocsInSyncTest.kt). */
const own = (p: string) => read(p).replace(/<!-- (terminal-commands|terminal|counts) -->[\s\S]*?<!-- \/\1 -->/g, '');
const DOCS = ['README.md', 'ARCHITECTURE.md', 'CONTRIBUTING.md', 'PRIVACY.md', 'SECURITY.md', 'web/README.md', 'web/DATA_SOURCES.md', 'web/CLOUDFLARE_OPTIMIZATION.md'];
const PAGES = [...DOCS, 'docs/index.html'];

describe('documents', () => {
  it('state the counts the code has', () => {
    const web = toWebCatalog(JSON.parse(read('web/public/data/catalog.json')) as VisualCatalog);
    const [, androidCommands, androidVisuals] = /\*\*(\d+) commands · (\d+) real-data visuals/.exec(read('README.md')) ?? [];
    const thousands = (n: string) => Number(n).toLocaleString('en-US');
    const commands = [String(web.commands.length), androidCommands];
    for (const page of PAGES) {
      const text = own(page).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      for (const [, n] of text.matchAll(/(\d{3,}) commands\b/g)) if (n !== '400') expect(commands, page).toContain(n);
      for (const [, n] of text.matchAll(/(\d+) charts and tables/g)) expect(n, page).toBe(String(web.visuals.length));
      for (const [, n] of text.matchAll(/([\d,]{3,}) visuals\b/g)) expect(n, page).toBe(thousands(androidVisuals));
      for (const [, n] of text.matchAll(/(\d+) (?:anomaly |pattern )?detectors\b/g)) expect(n, page).toBe(String(ALGO_LIBRARY.length));
      for (const [, n] of text.matchAll(/(\d+) (?:optional AI )?models\b/g)) expect(n, page).toBe(String(MODEL_PRESET_LIST.length));
      for (const [, n] of text.matchAll(/(\d+) strategies\b/g)) expect(n, page).toBe(String(PLAYBOOK_ENTRIES.length));
    }
    expect(read('web/README.md')).toContain(`in ${ALGO_FAMILIES.length} families`);
  });

  it('link only to files and headings that exist', () => {
    const anchors = (p: string) =>
      [...read(p).matchAll(/^#{1,6} (.+)$/gm)].map(([, h]) => h.toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-'));
    for (const page of DOCS) {
      for (const [, target] of read(page).matchAll(/(?:\]\(|(?:href|src)=")(?!https?:|mailto:)([^)"\s]+)/g)) {
        const [path, hash] = target.split('#');
        const file = path ? join(dirname(page), path) : page;
        expect(existsSync(join(ROOT, file)), `${page} -> ${target}`).toBe(true);
        if (hash) expect(anchors(file), `${page} -> ${target}`).toContain(hash);
      }
    }
  });

  it('name every desk file the website has', () => {
    const named = [...read('ARCHITECTURE.md').matchAll(/`(\w+)\*?\.ts`/g)].map((m) => m[1]);
    const desks = readdirSync(join(ROOT, 'web/src/term/desks')).filter((f) => f !== 'index.ts');
    expect(desks.filter((f) => !named.some((n) => f.startsWith(n)))).toEqual([]);
  });

  it('use no company the site keeps out of its examples', () => {
    for (const page of PAGES) expect(own(page), page).not.toMatch(/INFY|Infosys/);
  });
});
