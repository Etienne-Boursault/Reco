/**
 * Tests d'intégration post-build : vérifient que les routes galerie sont bien
 * rendues dans `rendu/` (`npm run rendu`), sur le corpus d'exemple.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { distRoot } from '../helpers/distRoot';

const DIST = distRoot();
const SOURCE = 'veillees-du-phare';

const page = (relpath: string): string => readFileSync(resolve(DIST, SOURCE, relpath), 'utf8');
const cartes = (html: string): number => (html.match(/<h3 class="gcard-title"/g) ?? []).length;

describe('Galleries — pages rendues', () => {
  it('/[source]/films/index.html existe + contient h1 + ItemList JSON-LD', () => {
    const html = page('films/index.html');
    expect(html).toMatch(/<h1[^>]*>Tous les films<\/h1>/);
    expect(html).toContain('"@type":"ItemList"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(cartes(html)).toBe(1);
    expect(html).toContain('Les Marées de verre');
  });

  it('/[source]/livres existe + ses cartes', () => {
    const html = page('livres/index.html');
    expect(html).toMatch(/<h1[^>]*>Tous les livres<\/h1>/);
    expect(cartes(html)).toBe(2);
  });

  // Le rendu d'exemple lit la liste inventée du corpus, jamais la vraie (PR-SIGNALEMENTS).
  it('/[source]/livres : le ⚠️ du créateur signalé par le corpus, et de lui seul', () => {
    const pastilles = page('livres/index.html').match(/class="creator-flag-dot"[^>]*aria-label="[^"]*"/g);
    expect(pastilles).toEqual([expect.stringContaining('herbier emprunté')]);
  });

  it('/[source]/musique existe + JSON-LD', () => {
    const html = page('musique/index.html');
    expect(html).toMatch(/<h1[^>]*>Toute la musique<\/h1>/);
    expect(html).toContain('"@type":"ItemList"');
  });

  it('/[source]/series existe + JSON-LD', () => {
    expect(page('series/index.html')).toMatch(/<h1[^>]*>Toutes les séries<\/h1>/);
  });

  it('/[source]/invite/<slug> existe au moins pour un invité connu', () => {
    const html = page('invite/odile-sarrasin/index.html');
    // Direction B (2026-10-07) : le titre est le nom seul.
    expect(html).toMatch(/<h1[^>]*>Odile Sarrasin<\/h1>/);
    expect(html).toContain('"@type":"BreadcrumbList"');
  });

  it('skip-link a11y présent (Layout.astro)', () => {
    const html = page('films/index.html');
    expect(html).toMatch(/<a href="#main" class="skip-link"/);
    expect(html).toContain('id="main"');
  });

  it("hiérarchie de titres : 1 seul <h1>", () => {
    const h1s = page('films/index.html').match(/<h1[\s>]/g) ?? [];
    expect(h1s.length).toBe(1);
  });
});
