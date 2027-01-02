/**
 * Tests de `presentation-audience.ts` (décision du 2026-12-02 : l'onglet Audience
 * dit les pages par leur titre, les plateformes par leur nom, et dessine des barres
 * dont les parts font le total ; ADR 0056). BORD B V2, Q8 A (7/12/2026) : les titres
 * ne viennent plus des collections du site mais de la brique `titres` du résumé.
 */
import { describe, expect, it } from 'vitest';

import { hauteursDesJours, nomDePlateforme, nomDeProvenance, parts, pileParRang, titreDePage } from '../../src/lib/bord/presentation-audience';
import { titresDuResume } from '../../src/lib/bord/lecture';

const TITRES = {
  pages: [
    { chemin: '/film/exemple-un', titre: 'Exemple un, le film' },
    { chemin: '/film/vide', titre: '' },
  ],
  recos: [],
};

describe('titreDePage', () => {
  it('donne le titre reçu de la chaîne pour ce chemin exact', () => {
    expect(titreDePage('/film/exemple-un', TITRES)).toBe('Exemple un, le film');
  });

  it.each([
    ['une page absente des titres reçus', '/film/inconnue'],
    ['un titre reçu vide', '/film/vide'],
    ['un chemin qui n’en diffère que par la barre finale', '/film/exemple-un/'],
  ])('garde le chemin pour %s (jamais une ligne vide)', (_, chemin) => {
    expect(titreDePage(chemin, TITRES)).toBe(chemin);
  });

  it('garde le chemin quand aucun titre n’est reçu (pas de résumé, ou résumé sans la brique)', () => {
    expect(titreDePage('/film/exemple-un', null)).toBe('/film/exemple-un');
  });

  it('nomme l’accueil du site, sauf si la chaîne en a donné le titre', () => {
    expect(titreDePage('/', null)).toBe('Accueil');
    expect(titreDePage('/', { pages: [{ chemin: '/', titre: 'Le site' }], recos: [] })).toBe('Le site');
  });
});

describe('titresDuResume', () => {
  const recu = (resume: object) => ({ etat: 'recu' as const, resume, genere: '2026-12-07T08:00:00Z', perime: false });

  it('rend la brique `titres` d’un résumé lu', () => {
    expect(titresDuResume(recu({ titres: TITRES }))).toBe(TITRES);
  });

  it('rend null sans la brique, et quand aucun résumé n’est lu', () => {
    expect(titresDuResume(recu({}))).toBeNull();
    expect(titresDuResume({ etat: 'inconnu', raison: 'absent' })).toBeNull();
  });
});

describe('nomDePlateforme', () => {
  it('donne un nom lisible à chaque catégorie de clic', () => {
    expect(['other', 'youtube', 'spotify', 'tmdb', 'imdb', 'library'].map(nomDePlateforme))
      .toEqual(['Autres', 'YouTube', 'Spotify', 'TMDB', 'IMDb', 'Librairies']);
  });

  it('garde telle quelle une catégorie inconnue, y compris un nom de l’objet', () => {
    expect(['deezer', 'toString', '__proto__'].map(nomDePlateforme)).toEqual(['deezer', 'toString', '__proto__']);
  });
});

describe('nomDeProvenance', () => {
  it.each([
    ['www.google.com', 'Google'], ['www.instagram.com', 'Instagram'], ['l.instagram.com', 'Instagram'], ['www.youtube.com', 'YouTube'],
    ['l.facebook.com', 'Facebook'], ['www.bing.com', 'Bing'], ['duckduckgo.com', 'DuckDuckGo'], ['www.qwant.com', 'Qwant'],
  ])('%s se dit « %s »', (hote, nom) => {
    expect(nomDeProvenance(hote)).toBe(nom);
  });

  it('un hôte inconnu s’affiche sans « www. », et un nom de l’objet reste tel quel', () => {
    expect(['www.exemple.test', 'exemple.fr', 'toString', '__proto__'].map(nomDeProvenance)).toEqual(['exemple.test', 'exemple.fr', 'toString', '__proto__']);
  });
});

describe('hauteursDesJours', () => {
  it('rapporte chaque jour au plus grand et garde « inconnu » à null, jamais 0', () => {
    expect(hauteursDesJours([8, 2, null])).toEqual([100, 25, null]);
  });

  it('ne dessine rien pour un jour à 0, et une barre visible pour un tout petit jour', () => {
    expect(hauteursDesJours([0, 0])).toEqual([0, 0]);
    expect(hauteursDesJours([1, 1000])).toEqual([2, 100]);
  });

  it('laisse tout à null quand aucun jour n’est connu', () => {
    expect(hauteursDesJours([null, null])).toEqual([null, null]);
    expect(hauteursDesJours([])).toEqual([]);
  });
});

const somme = (p: { n: number }[]) => p.reduce((s, x) => s + x.n, 0);
const pct = (p: { pct: number }[]) => p.reduce((s, x) => s + x.pct, 0);

describe('parts et pileParRang', () => {
  it('donne à chaque part sa part du total, et leur somme fait 100', () => {
    const p = parts([{ nom: 'a', n: 1, k: 'k1' }, { nom: 'b', n: 3, k: 'k2' }, { nom: 'zéro', n: 0, k: 'k3' }]);

    expect(p.map((x) => [x.nom, x.pct])).toEqual([['a', 25], ['b', 75]]);
  });

  it('ne rend aucune part sans rien à répartir', () => {
    expect(parts([])).toEqual([]);
    expect(parts([{ nom: 'a', n: 0, k: 'k1' }])).toEqual([]);
    expect(pileParRang([{ nom: 'a', n: 0 }])).toEqual([]);
  });

  it('colore du plus grand au plus petit, k1 à k5, sans « autres » jusqu’à cinq parts', () => {
    const p = pileParRang([{ nom: 'c', n: 1 }, { nom: 'a', n: 5 }, { nom: 'b', n: 3 }, { nom: 'd', n: 1 }, { nom: 'e', n: 1 }]);

    expect(p.map((x) => [x.nom, x.k])).toEqual([['a', 'k1'], ['b', 'k2'], ['c', 'k3'], ['d', 'k4'], ['e', 'k5']]);
    expect(pct(p)).toBeCloseTo(100);
  });

  it('au-delà de cinq parts, les quatre plus grandes gardent leur couleur et le reste fait « autres »', () => {
    const p = pileParRang(['a', 'b', 'c', 'd', 'e', 'f'].map((nom, i) => ({ nom, n: 10 - i })));

    expect(p.map((x) => x.nom)).toEqual(['a', 'b', 'c', 'd', 'autres']);
    expect(p[4]).toMatchObject({ n: 6 + 5, k: 'k5' });
    expect(somme(p)).toBe(10 + 9 + 8 + 7 + 6 + 5);
    expect(pct(p)).toBeCloseTo(100);
  });

  it('ajoute à « autres » ce que l’agrégat a déjà coupé, et garde alors quatre couleurs', () => {
    const p = pileParRang(['a', 'b', 'c', 'd', 'e'].map((nom) => ({ nom, n: 2 })), 7);

    expect(p.map((x) => x.nom)).toEqual(['a', 'b', 'c', 'd', 'autres']);
    expect(p[4].n).toBe(2 + 7);
    expect(somme(p)).toBe(17);
  });

  it('ne fait qu’une part « autres » quand tout a été coupé', () => {
    expect(pileParRang([], 4)).toEqual([{ nom: 'autres', n: 4, k: 'k5', pct: 100 }]);
  });
});
