/**
 * Tests post-build : sitemap-index.xml et sitemap-0.xml tels que les sert le
 * serveur de la V2, lus dans `rendu/` (`npm run rendu`).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { distRoot } from '../helpers/distRoot';

const DIST = distRoot();

describe('sitemap-index.xml', () => {
  const xml = readFileSync(join(DIST, 'sitemap-index.xml'), 'utf-8');

  it('contient au moins un <sitemap>', () => {
    expect(xml).toMatch(/<sitemap>/);
  });

  it('référence un sitemap-N.xml', () => {
    expect(xml).toMatch(/sitemap-\d+\.xml/);
  });
});

describe('sitemap-0.xml', () => {
  const xml = readFileSync(join(DIST, 'sitemap-0.xml'), 'utf-8');

  it('contient au moins une URL', () => {
    expect(xml).toMatch(/<url>/);
    expect(xml).toMatch(/<loc>https?:\/\//);
  });

  it('exclut les pages /verifier', () => {
    expect(xml).not.toMatch(/\/verifier/);
  });

  it('exclut les images OG et endpoints (heuristique)', () => {
    expect(xml).not.toMatch(/\/og\/[^<]*\.png/);
  });

  it('exclut le FRAGMENT des recos, mais garde la page complète', () => {
    // Le fragment est un morceau de page : ni `<html>`, ni `<head>`, ni titre.
    // Indexé — et il l'était — il concurrence la page complète qu'il duplique,
    // et sert au visiteur venu du moteur un document sans mise en forme ni
    // navigation. Relevé au test manuel du 2026-08-17.
    expect(xml).not.toMatch(/recos-fragment/);
    // La page publique de cette vue, elle, DOIT y être : l'exclure au passage
    // ferait disparaître 1209 recos des moteurs.
    expect(xml).toMatch(/<loc>[^<]*\/recos\/?<\/loc>/);
  });

  it('contient lastmod (CR senior H5)', () => {
    expect(xml).toMatch(/<lastmod>/);
  });

  it('contient changefreq (CR senior H5)', () => {
    expect(xml).toMatch(/<changefreq>/);
  });
});
