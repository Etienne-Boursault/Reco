/**
 * Lecture des playlists et des listes SensCritique (`src/lib/listes/donnees.ts`).
 *
 * Les fichiers de `tools/data/` sont une frontière : on vérifie que ce qui n'a
 * pas la forme attendue est écarté, et que des fichiers entiers (les listes
 * d'exemple) donnent bien des listes pour `un-bon-moment`, et rien pour une
 * autre source. Les vrais fichiers se jugent dans `tests/donnees-reelles/`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listeDuGenre,
  lirePlaylists,
  lireSensCritique,
  listesAEnvoyer,
  nombreDeListes,
  playlistDeLaSaison,
  type Listes,
} from '../../src/lib/listes/donnees';
import { LISTES } from '../../src/lib/listes/schema';
import { listesEssai } from '../server/publication/aidesGuichet';
import { listesExemple } from '../aides/listesExemple';

const p =(id: string | number, n: number) => ({ id, titres: Array.from({ length: n }, (_, i) => `t${i}`) });

describe('lirePlaylists', () => {
  it('garde les playlists présentes sur les deux plateformes, saisons récentes d’abord', () => {
    const r = lirePlaylists(
      { playlists: { 'Saison 1': p('a1', 3), 'Toutes les recos musicales': p('aT', 9), 'Saison 2': p('a2', 4) } },
      { playlists: { 'Saison 1': p(111, 3), 'Saison 2': p(222, 5), 'Toutes les recos musicales': p(999, 9) } },
    );
    expect(r.toutes).toEqual({
      nom: 'Toutes les recos musicales',
      saison: null,
      spotify: 'https://open.spotify.com/playlist/aT',
      deezer: 'https://www.deezer.com/fr/playlist/999',
      titres: { spotify: 9, deezer: 9 },
    });
    expect(r.saisons.map((s) => s.saison)).toEqual([2, 1]);
    expect(r.saisons[0].titres).toEqual({ spotify: 4, deezer: 5 });
  });

  it('écarte une playlist d’un seul côté, un nom inconnu, un identifiant douteux', () => {
    const r = lirePlaylists(
      {
        playlists: {
          'Saison 3': p('ok', 1),
          'Saisons 1 à 4 (2020-2024)': p('vieux', 2),
          'Saison 4': p('../piege', 1),
          'Saison 5': { id: 'sanstitres' },
          'Saison 6': p('seul', 1),
        },
      },
      { playlists: { 'Saison 3': p('d3', 1), 'Saisons 1 à 4 (2020-2024)': p('d', 2), 'Saison 4': p('d4', 1), 'Saison 5': p('d5', 1) } },
    );
    expect(r.toutes).toBeNull();
    expect(r.saisons.map((s) => s.nom)).toEqual(['Saison 3']);
  });

  it('tolère des fichiers absents ou malformés', () => {
    expect(lirePlaylists(null, undefined)).toEqual({ toutes: null, saisons: [] });
    expect(lirePlaylists({ playlists: [] }, 'texte')).toEqual({ toutes: null, saisons: [] });
    expect(lirePlaylists({ playlists: { 'Saison 1': null } }, { playlists: { 'Saison 1': p('x', 1) } }).saisons).toEqual([]);
  });
});

describe('lireSensCritique', () => {
  it('lit les listes valides dans l’ordre film, série, livre, BD', () => {
    const r = lireSensCritique({
      listes: {
        bd: { url: 'https://www.senscritique.com/liste/bd/4', ajoutees: ['b1', 7, 'b2'], traitees: ['x'] },
        film: { url: 'https://www.senscritique.com/liste/films/1', ajoutees: ['f1'] },
      },
    });
    expect(r).toEqual([
      { genre: 'film', url: 'https://www.senscritique.com/liste/films/1', oeuvres: ['f1'] },
      { genre: 'bd', url: 'https://www.senscritique.com/liste/bd/4', oeuvres: ['b1', 'b2'] },
    ]);
  });

  it('attache la liste « évoqués » à la liste « recommandés » du même genre', () => {
    const r = lireSensCritique({
      listes: {
        film: { url: 'https://www.senscritique.com/liste/films/1', ajoutees: ['f1'] },
        serie: { url: 'https://www.senscritique.com/liste/series/2', ajoutees: [] },
      },
      evoquees: {
        film: { url: 'https://www.senscritique.com/liste/films_evoques/5', ajoutees: ['f2', 'f3'] },
        serie: { url: 'https://exemple.com/x', ajoutees: [] },
        bd: { url: 'https://www.senscritique.com/liste/bd_evoquees/8', ajoutees: ['b'] },
      },
    });
    expect(r).toEqual([
      {
        genre: 'film',
        url: 'https://www.senscritique.com/liste/films/1',
        oeuvres: ['f1'],
        evoquees: { url: 'https://www.senscritique.com/liste/films_evoques/5', oeuvres: ['f2', 'f3'] },
      },
      { genre: 'serie', url: 'https://www.senscritique.com/liste/series/2', oeuvres: [] },
    ]);
  });

  it('écarte une adresse hors SensCritique ou une liste sans `ajoutees`', () => {
    expect(
      lireSensCritique({
        listes: {
          film: { url: 'https://exemple.com/liste/1', ajoutees: [] },
          serie: { url: 'https://www.senscritique.com/liste/s/2' },
          livre: { url: 42, ajoutees: [] },
          bd: 'rien',
        },
      }),
    ).toEqual([]);
    expect(lireSensCritique(null)).toEqual([]);
  });
});

describe('listesAEnvoyer : la lecture qui dit ce qu’elle écarte (PR-LISTES L-2, § 4)', () => {
  let dossier = '';
  afterEach(() => {
    if (dossier) rmSync(dossier, { recursive: true, force: true });
    dossier = '';
  });

  const SPOTIFY = 'tools/data/playlists_spotify.json';
  const DEEZER = 'tools/data/playlists_deezer.json';
  const SC = 'tools/data/senscritique.json';
  const URL = 'https://www.senscritique.com/liste/films/1';
  const liste = (plus: Record<string, unknown> = {}) => ({ id: 1, traitees: [], url: URL, ajoutees: ['jaws-1975'], ...plus });
  type Contenus = Record<string, unknown>;
  const complets = (): Contenus => ({
    [SPOTIFY]: { playlists: { 'Toutes les recos musicales': p('aT', 3), 'Saison 2': p('a2', 2) } },
    [DEEZER]: { playlists: { 'Toutes les recos musicales': p(9, 3), 'Saison 2': p(2, 1) } },
    [SC]: { listes: { film: liste() }, evoquees: { film: liste({ ajoutees: [] }) } },
  });
  /** Un dépôt de fixtures : un texte s'écrit tel quel, `undefined` ne s'écrit pas, `null` devient un dossier (illisible). */
  function racine(contenus: Contenus): string {
    dossier = mkdtempSync(join(tmpdir(), 'listes-envoi-'));
    mkdirSync(join(dossier, 'tools', 'data'), { recursive: true });
    for (const [chemin, contenu] of Object.entries(contenus)) {
      if (contenu === null) mkdirSync(join(dossier, chemin));
      else if (contenu !== undefined) writeFileSync(join(dossier, chemin), typeof contenu === 'string' ? contenu : JSON.stringify(contenu));
    }
    return dossier;
  }
  const lire = (contenus: Contenus) => listesAEnvoyer('un-bon-moment', racine(contenus));

  it('cas normaux, écartés sans refus : playlist d’un seul côté, nom inconnu (« Saisons 1 à 4 »), « évoqués » absents', () => {
    const c = complets();
    Object.assign((c[SPOTIFY] as { playlists: object }).playlists, { 'Saison 3': p('a3', 1), 'Saisons 1 à 4': p('a14', 7) });
    Object.assign((c[DEEZER] as { playlists: object }).playlists, { 'Saisons 1 à 4': p(14, 7) });
    c[SC] = { listes: { film: liste() } };
    const r = lire(c) as { listes: Listes };
    expect(r.listes.saisons.map((s) => s.nom)).toEqual(['Saison 2']);
    expect(r.listes.senscritique).toEqual([{ genre: 'film', url: URL, oeuvres: ['jaws-1975'] }]);
  });

  it('des fichiers entiers, à la forme des vrais : les nombres envoyés sont ceux des fichiers', () => {
    const l = listesExemple();
    expect(l.toutes?.titres.spotify).toBe(5);
    expect(l.saisons.map((s) => [s.saison, s.titres.spotify])).toEqual([[2, 3], [1, 2]]);
    expect(listeDuGenre(l, 'film')?.oeuvres.length).toBe(3);
    expect(listeDuGenre(l, 'film')?.evoquees?.oeuvres.length).toBe(2);
  });

  it('une source sans listes : rien', () => {
    expect(listesAEnvoyer('autre-podcast', racine(complets()))).toBeNull();
  });

  it.each([SPOTIFY, DEEZER, SC])('%s absent, puis illisible (JSON coupé, puis un dossier) : trois refus différents, qui nomment le fichier', (chemin) => {
    expect(lire({ ...complets(), [chemin]: undefined })).toEqual({ refus: `${chemin} : absent` });
    rmSync(dossier, { recursive: true, force: true });
    expect(lire({ ...complets(), [chemin]: '{ "playlists":' })).toEqual({ refus: `${chemin} : illisible (JSON invalide)` });
    rmSync(dossier, { recursive: true, force: true });
    expect(lire({ ...complets(), [chemin]: null })).toEqual({ refus: `${chemin} : illisible (EISDIR)` });
  });

  const pl = (entrees: Record<string, unknown>) => ({ playlists: { 'Toutes les recos musicales': p('aT', 3), ...entrees } });
  const sc = (listes: unknown, evoquees: unknown = {}) => ({ listes, evoquees });
  const mauvaises: [string, string, unknown, string][] = [
    ['sans table « playlists »', SPOTIFY, [], 'pas de table « playlists »'],
    ['une playlist sans titres', SPOTIFY, pl({ 'Saison 2': { id: 'a2' } }), 'entrée « Saison 2 » mal formée'],
    ['un identifiant de playlist inattendu', DEEZER, pl({ 'Saison 2': p('a/../x', 1) }), 'entrée « Saison 2 » mal formée'],
    ['une entrée mal formée, même sous un nom inconnu', DEEZER, pl({ 'Saisons 1 à 4': null }), 'entrée « Saisons 1 à 4 » mal formée'],
    ['sans « Toutes » chez Spotify', SPOTIFY, { playlists: { 'Saison 2': p('a2', 2) } }, 'la playlist « Toutes les recos musicales » manque'],
    ['sans « Toutes » chez Deezer', DEEZER, { playlists: { 'Saison 2': p(2, 2) } }, 'la playlist « Toutes les recos musicales » manque'],
    ['sans table « listes »', SC, { evoquees: {} }, 'pas de table « listes »'],
    ['un fichier SensCritique qui n’est pas un objet', SC, 3, 'pas de table « listes »'],
    ['des « évoqués » qui ne sont pas une table', SC, sc({ film: liste() }, 'x'), 'pas de table « evoquees »'],
    ['une liste hors de SensCritique', SC, sc({ film: liste({ url: 'https://ailleurs.test/liste/1' }) }), 'entrée « listes.film » mal formée'],
    ['une liste sans « ajoutees »', SC, sc({ film: liste({ ajoutees: undefined }) }), 'entrée « listes.film » mal formée'],
    ['un identifiant d’œuvre qui n’est pas un texte', SC, sc({ film: liste({ ajoutees: ['jaws-1975', 12] }) }), 'entrée « listes.film » mal formée'],
    ['un identifiant d’œuvre hors forme', SC, sc({ film: liste(), bd: liste({ ajoutees: ['Pas Un Id'] }) }), 'entrée « listes.bd » mal formée'],
    ['une liste d’« évoqués » mal formée', SC, sc({ film: liste() }, { film: { url: URL } }), 'entrée « evoquees.film » mal formée'],
    ['aucune liste « recommandés »', SC, sc({}, { film: liste() }), 'aucune liste « recommandés »'],
  ];
  it.each(mauvaises)('refusé : %s', (_nom, chemin, contenu, raison) => {
    expect(lire({ ...complets(), [chemin]: contenu })).toEqual({ refus: `${chemin} : ${raison}` });
  });

  it('ce que le schéma du site refuserait se refuse ici, avec sa place (un numéro de saison hors des entiers)', () => {
    const enorme = { 'Saison 99999999999999999999': p('a9', 1) };
    expect(lire({ ...complets(), [SPOTIFY]: pl(enorme), [DEEZER]: pl(enorme) })).toEqual({
      refus: 'les listes de un-bon-moment ne passent pas le schéma du site (saisons.0.saison)',
    });
  });
});

describe('le schéma strict partagé des listes (PR-LISTES L-2)', () => {
  it('accepte des listes sans playlist générale ni « évoqués »', () => {
    const l = listesEssai();
    const sans = { ...l, toutes: null, senscritique: [{ genre: 'bd', url: l.senscritique[0].url, oeuvres: [] }] };
    expect(LISTES.safeParse(sans).success).toBe(true);
  });

  type Essai = ReturnType<typeof listesEssai>;
  const defauts: [string, (l: Essai) => unknown][] = [
    ['une adresse Spotify en http', (l) => (l.toutes.spotify = 'http://open.spotify.com/playlist/aT')],
    ['une adresse Deezer en javascript:', (l) => (l.saisons[0].deezer = 'javascript:alert(1)')],
    ['une adresse de liste en http', (l) => (l.senscritique[0].url = 'http://www.senscritique.com/liste/films/1')],
    ['une adresse d’« évoqués » qui n’en est pas une', (l) => (l.senscritique[0].evoquees.url = 'https://')],
    ['un champ de plus à la racine', (l) => Object.assign(l, { autre: 1 })],
    ['un champ de plus dans une playlist', (l) => Object.assign(l.saisons[0], { autre: 1 })],
    ['un champ de plus dans les nombres de titres', (l) => Object.assign(l.toutes.titres, { apple: 1 })],
    ['un champ de plus dans une liste', (l) => Object.assign(l.senscritique[0], { traitees: [] })],
    ['un champ de plus dans les « évoqués »', (l) => Object.assign(l.senscritique[0].evoquees, { titre: 'x' })],
    ['un nombre de titres négatif', (l) => (l.toutes.titres.deezer = -1)],
    ['un nombre de titres à virgule', (l) => (l.toutes.titres.spotify = 1.5)],
    ['un identifiant d’œuvre hors forme', (l) => l.senscritique[0].oeuvres.push('Pas Un Id')],
    ['un genre inconnu', (l) => (l.senscritique[0].genre = 'musique')],
    ['senscritique absent', (l) => Reflect.deleteProperty(l, 'senscritique')],
  ];
  it.each(defauts)('refuse %s', (_nom, casser) => {
    const l = listesEssai();
    casser(l);
    expect(LISTES.safeParse(l).success).toBe(false);
  });
});

describe('aides', () => {
  const pl = (saison: number | null) => ({
    nom: saison ? `Saison ${saison}` : 'Toutes les recos musicales',
    saison,
    spotify: 's',
    deezer: 'd',
    titres: { spotify: 1, deezer: 1 },
  });
  const listes: Listes = {
    toutes: pl(null),
    saisons: [pl(6), pl(5)],
    senscritique: [{ genre: 'film', url: 'u', oeuvres: [] }],
  };

  it('nombreDeListes compte une playlist une fois pour ses deux plateformes', () => {
    expect(nombreDeListes(listes)).toBe(4);
    expect(nombreDeListes({ ...listes, toutes: null })).toBe(3);
    const avecEvoquees = { ...listes, senscritique: [{ genre: 'film' as const, url: 'u', oeuvres: [], evoquees: { url: 'e', oeuvres: [] } }] };
    expect(nombreDeListes(avecEvoquees)).toBe(5);
  });

  it('playlistDeLaSaison : la saison, sinon celle qui cumule tout', () => {
    expect(playlistDeLaSaison(listes, 5)?.nom).toBe('Saison 5');
    expect(playlistDeLaSaison(listes, undefined)?.nom).toBe('Toutes les recos musicales');
    expect(playlistDeLaSaison(listes, 9)?.nom).toBe('Toutes les recos musicales');
  });

  it('listeDuGenre', () => {
    expect(listeDuGenre(listes, 'film')?.url).toBe('u');
    expect(listeDuGenre(listes, 'bd')).toBeUndefined();
  });
});
