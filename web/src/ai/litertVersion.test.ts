import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LITERT_LM_VERSION } from './litertEngine';

describe('LiteRT-LM runtime', () => {
  it('fetches the runtime files of the same release as the bundled library', () => {
    const installed = JSON.parse(fs.readFileSync('node_modules/@litert-lm/core/package.json', 'utf8')).version;
    expect(LITERT_LM_VERSION).toBe(installed);
  });
});
