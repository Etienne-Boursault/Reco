/**
 * Tests post-build des pages stats (`/stats` et `/[source]/stats`), lues dans
 * `rendu/` (`npm run rendu`), sur le corpus d'exemple (une seule source).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { distRoot } from '../helpers/distRoot';

const DIST = distRoot();

describe('build output — /stats', () => {
  const html = readFileSync(join(DIST, 'stats', 'index.html'), 'utf-8');

  it('contient le titre principal', () => {
    expect(html).toContain('Statistiques publiques');
  });

  it('embarque un JSON-LD Dataset', () => {
    expect(html).toMatch(/"@type"\s*:\s*"Dataset"/);
    expect(html).toContain('variableMeasured');
  });

  it('contient une table sémantique TopList', () => {
    expect(html).toContain('top-list');
    expect(html).toMatch(/<th[^>]*scope="col"/);
  });

  it('contient un chart SVG dans une <figure aria-labelledby> (M26-9)', () => {
    // Le libellé est porté par <figcaption> (SSOT a11y) et lié via
    // `aria-labelledby` sur la figure, pas par `aria-label` sur le SVG.
    expect(html).toMatch(/<figure[^>]*aria-labelledby="chart-/);
    expect(html).toMatch(/<figcaption[^>]*id="chart-/);
    expect(html).toMatch(/role="img"/);
  });

  it('contient les compteurs principaux (cards)', () => {
    // La carte « podcasts indexés » n'est rendue que s'il y a plusieurs
    // sources : « 1 podcast indexé » n'informe pas (audit d'interface du
    // 2026-10-07). Le corpus d'exemple n'en a qu'une.
    expect(html).not.toContain('podcasts indexés');
    expect(html).toContain('recommandations');
    expect(html).toContain('œuvres uniques');
    expect(html).toContain('invités uniques');
  });
});

describe('build output — /[source]/stats', () => {
  it('contient un JSON-LD Dataset scopé', () => {
    const html = readFileSync(join(DIST, 'veillees-du-phare', 'stats', 'index.html'), 'utf-8');
    expect(html).toMatch(/"@type"\s*:\s*"Dataset"/);
    expect(html).toContain('Statistiques publiques');
  });
});
