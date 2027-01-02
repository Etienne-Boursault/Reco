/**
 * BV-4b-1, T1 (9/12/2026) : retirer un lien d'une œuvre, vu par la construction du site (F1). Les cartes
 * que `tools/lien_retire.py` doit rendre sont dans `tests/fixtures/liens/retrait.json`, écrites à la main et
 * jouées aussi par `tests/test_lien_retire.py` ; ici la vraie construction (`normaliser`, forme fixe, comme
 * le site) lit les cartes d'avant, puis les cartes réécrites, et la sortie n'a plus le lien.
 */
import { describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/modele.ts';
import retrait from '../fixtures/liens/retrait.json' with { type: 'json' };
import { construire } from './oeuvreEnMemoire.ts';
import type { OeuvreEnMemoire } from './oeuvreEnMemoire.ts';

interface Cas {
  nom: string;
  entree: OeuvreEnMemoire;
  url: string;
  attendu: { cartes: Record<string, Json>; liensAvant: string[]; liensApres: string[] };
}

describe('retirer un lien : la sortie de la construction', () => {
  it.each((retrait as unknown as { cas: Cas[] }).cas.map((c) => [c.nom, c] as const))('%s', (_nom, c) => {
    expect(construire(c.entree).liensDuModele.map((l) => l.url)).toEqual(c.attendu.liensAvant);
    const apres: OeuvreEnMemoire = {
      ...c.entree,
      cartes: c.entree.cartes.map((carte) => ({ ...carte, ...(c.attendu.cartes[String(carte.id)] as object | undefined) })),
    };
    expect(construire(apres).liensDuModele.map((l) => l.url)).toEqual(c.attendu.liensApres);
  });
});
