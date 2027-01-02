import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALGO_COUNT } from '../core/algoCount';
import { ALGO_LIBRARY } from '../core/algoLibrary';

const SRC = join(__dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));

describe('engines load on demand', () => {
  it('the count shown on the first screen is the real size of the library', () => {
    expect(ALGO_COUNT).toBe(ALGO_LIBRARY.length);
  });

  it('nothing on the first screen imports the engines directly', () => {
    // These are loaded on demand themselves, are the engines and their desks, or (drawnBy) are run only by a script and the tests.
    const allowed = /(term\/(engineLoader|terminalEngine|liveDynamicEngine|desks\/\w+)|core\/(algo(Router|Library|Math)|signalRecord|strategyRules|drawnBy)|components\/AlgoLabModal)\.tsx?$/;
    const offenders = files(SRC)
      .filter((f) => !allowed.test(f))
      .filter((f) => /^import (?!type)[^;]*from '[^']*(terminalEngine|algoRouter|algoLibrary|desks(\/\w+)?)'/m.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
