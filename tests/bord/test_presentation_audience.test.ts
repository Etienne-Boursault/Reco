/**
 * Tests de `presentation-audience.ts` (décision du 2026-12-02 : l'onglet Audience
 * dit les pages par leur titre, les plateformes par leur nom, et dessine des barres
 * dont les parts font le total ; ADR 0056). Les collections du site sont simulées :
 * aucune lecture du vrai contenu.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCollection = vi.fn();
vi.mock('astro:content', () => ({ getCollection: (nom: string) => getCollection(nom) }));

const { hauteursDesJours, lireLesTitres, nomDePlateforme, parts, pileParRang, titreDePage } = await import('../../src/lib/bord/presentation-audience');
type Titres = Parameters<typeof titreDePage>[1];

const TITRES: Titres = {
  sources: ['un-bon-moment'],
  episodes: [
    { source: 'un-bon-moment', guid: 'g11', titre: 'Kateb et Ménochet les pieds sur Terre (Un Bon Moment, S6-E11)', saison: 6, numero: 11 },
    { source: 'un-bon-moment', guid: 'g12', titre: 'Un titre sans saison (Un Bon Moment, S6-E12)' },
    { source: 'un-bon-moment', guid: 'g13', titre: 'Hors-série', saison: 6, numero: 13 },
    { source: 'un-bon-moment', guid: 'g14', titre: 'Un titre libre, sans code' },
    { source: 'un-bon-moment', guid: 'g15', titre: '' },
  ],
  oeuvres: [{ id: 'abc123', titre: 'Karma' }],
};

describe('titreDePage', () => {
  it('nomme un épisode « S6-E11 · titre », sans répéter le code du titre', () => {
    expect(titreDePage('/un-bon-moment/episode/g11', TITRES)).toBe('S6-E11 · Kateb et Ménochet les pieds sur Terre (Un Bon Moment)');
    expect(titreDePage('/un-bon-moment/episode/g12', TITRES)).toBe('S6-E12 · Un titre sans saison (Un Bon Moment)');
  });

  it('prend le code de la saison et du numéro, ou garde le titre seul quand il n’y a aucun code', () => {
    expect(titreDePage('/un-bon-moment/episode/g13', TITRES)).toBe('S6-E13 · Hors-série');
    expect(titreDePage('/un-bon-moment/episode/g14', TITRES)).toBe('Un titre libre, sans code');
  });

  it('nomme une fiche d’œuvre par son titre', () => {
    expect(titreDePage('/un-bon-moment/oeuvre/abc123', TITRES)).toBe('Karma');
  });

  it('nomme l’accueil du site et celui d’un podcast', () => {
    expect(titreDePage('/', TITRES)).toBe('Accueil');
    expect(titreDePage('/un-bon-moment', TITRES)).toBe('Accueil');
  });

  it.each([
    '/un-bon-moment/episode/inconnu',
    '/un-bon-moment/episode/g15',
    '/un-bon-moment/oeuvre/inconnue',
    '/un-bon-moment/episode',
    '/un-bon-moment/episode/g11/en-trop',
    '/un-bon-moment/films',
    '/un-bon-moment/report/une-reco',
    '/autre-podcast/episode/g11',
    '/a-propos',
    '/un-bon-moment/episode/%E0%A4%A',
    '',
  ])('garde le chemin quand la page ne se nomme pas : %s', (chemin) => {
    expect(titreDePage(chemin, TITRES)).toBe(chemin);
  });

  it('lit un identifiant encodé dans l’adresse', () => {
    const titres = { ...TITRES, oeuvres: [{ id: 'é', titre: 'Accent' }] };

    expect(titreDePage('/un-bon-moment/oeuvre/%C3%A9', titres)).toBe('Accent');
  });
});

describe('lireLesTitres', () => {
  beforeEach(() => {
    getCollection.mockReset();
  });

  it('lit les trois collections du site', async () => {
    getCollection.mockImplementation(async (nom: string) => ({
      sources: [{ id: 'un-bon-moment' }],
      episodes: [{ data: { sourceId: { id: 'un-bon-moment' }, guid: 'g1', title: 'T', season: 6, number: 1 } }],
      items: [{ data: { id: 'i1', title: 'Film' } }],
    })[nom]);

    expect(await lireLesTitres()).toEqual({
      sources: ['un-bon-moment'],
      episodes: [{ source: 'un-bon-moment', guid: 'g1', titre: 'T', saison: 6, numero: 1 }],
      oeuvres: [{ id: 'i1', titre: 'Film' }],
    });
  });

  it('rend des listes vides quand une collection ne se lit pas : les pages gardent leur chemin', async () => {
    getCollection.mockImplementation(() => {
      throw new Error('illisible');
    });

    expect(await lireLesTitres()).toEqual({ sources: [], episodes: [], oeuvres: [] });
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
