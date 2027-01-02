/**
 * Test post-build (H10 — Fixer coordination Vague 1) :
 *  - `astro.config.mjs` `throw` déjà si `SITE_URL` est absent en prod.
 *  - Ce test ajoute une ceinture de sécurité côté tests : on vérifie
 *    qu'aucun token `reco.example` n'a fuité dans les pages de `rendu/`
 *    (`npm run rendu`).
 *
 * Cf. ADR 0021 §5 — SITE_URL fail-fast.
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { distRoot } from '../helpers/distRoot';

const DIST = distRoot();

// Collecte récursive des fichiers HTML du rendu (épisodes, sources, home,
// /verifier, etc.). Permet de couvrir TOUS les types de pages — un leak
// ne pourrait pas se cacher dans une route particulière.
function collectHtml(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectHtml(full, acc);
    else if (entry.isFile() && entry.name.endsWith('.html')) acc.push(full);
  }
  return acc;
}

describe('no placeholder leak (post-build)', () => {
  test('index.html ne contient pas reco.example', () => {
    const html = readFileSync(join(DIST, 'index.html'), 'utf-8');
    expect(html).not.toContain('reco.example');
  });

  test('aucune page HTML du rendu ne contient reco.example', () => {
    const files = collectHtml(DIST);
    const leaks: string[] = [];
    for (const file of files) {
      const html = readFileSync(file, 'utf-8');
      if (html.includes('reco.example')) leaks.push(file);
    }
    expect(leaks).toEqual([]);
  });

  test('robots.txt ne contient pas reco.example', () => {
    const txt = readFileSync(join(DIST, 'robots.txt'), 'utf-8');
    expect(txt).not.toContain('reco.example');
  });
});
