/** Les modules du catalogue public se chargent sous Node seul (PR-07 les importera). */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('Import sous Node seul (PR-07 les importera)', () => {
  it('catalogue.ts et schemaPublication.ts se chargent sans aucun module astro:*', () => {
    for (const m of ['catalogue.ts', 'schemaPublication.ts', 'reglesPublication.ts']) {
      const url = new URL(`../../src/lib/catalog/${m}`, import.meta.url).href;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)}); console.log('ok');`], { encoding: 'utf8' });
      expect(r.stdout.trim(), `${m} : ${r.stderr}`).toBe('ok');
    }
  });
});
