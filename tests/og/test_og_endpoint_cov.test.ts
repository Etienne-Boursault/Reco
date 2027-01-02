/**
 * tests/og/test_og_endpoint_cov.test.ts
 *
 * Endpoint OG PNG (`src/pages/og/[...slug].png.ts`).
 *
 * `lib/pages/cartes.ts` lit les collections et les met à plat pour
 * `lib/og/cartes.ts`, qui décide des cartes (testé dans `test_cartes`). Ici,
 * seulement la lecture, les slugs et la glue, en mockant le lecteur. `renderOG` (Satori + resvg, ~1 s par rendu) est mocké :
 * son intégration est déjà couverte par `test_og_render.test.ts`, ici seule
 * compte la glue endpoint → renderer.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { lecteur } from '../../src/lib/catalog/reader';
import { donneesDeCarte } from '../../src/lib/pages/cartes';

const getCollection = vi.fn();
const renderOG = vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]));

vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

vi.mock('../../src/lib/og/renderer.js', () => ({
  renderOG: (...args: unknown[]) => renderOG(...(args as [])),
}));

interface Entry {
  id?: string;
  data: Record<string, unknown>;
}

function collections(map: Record<string, Entry[]>): void {
  getCollection.mockImplementation(async (name: string) => map[name] ?? []);
}

type Route = typeof import('../../src/pages/og/[...slug].png.js');

async function loadRoute(): Promise<Route> {
  return (await import('../../src/pages/og/[...slug].png.js')) as unknown as Route;
}

/** La carte que l'endpoint retrouve depuis l'adresse (`lib/pages/cartes.ts`, PR05-D15). */
const carte = (slug: string) => donneesDeCarte(lecteur(), { slug });

beforeEach(() => {
  getCollection.mockReset();
  renderOG.mockClear();
});

describe('les cartes — lecture des collections', () => {
  it('génère /og/default.png même sans aucun contenu', async () => {
    collections({});

    expect(await carte('default')).toMatchObject({ gabarit: 'etiquette', chiffre: 0, rubrique: 'Catalogue' });
    expect(await carte('ubm')).toBeNull();
  });

  it('charge les cinq collections dont les cartes tirent leurs chiffres', async () => {
    collections({});
    await carte('default');

    // Lire les recos lit aussi ce dont leur vue a besoin (lot 8) : on compte les collections, pas les appels.
    expect([...new Set(getCollection.mock.calls.map((c) => c[0]))].sort()).toEqual([
      'episodes',
      'items',
      'mentions',
      'recos',
      'sources',
    ]);
  });

  it('met les collections à plat : source, épisode, reco, item, mention', async () => {
    collections({
      sources: [{ id: 'ubm', data: { title: 'Un Bon Moment', theme: { colors: { accent: '#ff0066', bg: '#101010' } } } }],
      episodes: [{ data: { guid: 'ep-1', sourceId: { id: 'ubm' }, title: 'Titre', number: 3, season: 6 } }],
      recos: [{ data: { id: 'r1', status: 'validated', sourceId: { id: 'ubm' }, episodeGuid: 'ep-1', title: 'Bref' } }],
      // L'identifiant d'entrée d'un item porte sa source : `<source>/<id>`.
      items: [{ id: 'ubm/f1', data: { id: 'f1', title: 'Bref', types: ['serie'], creator: 'Kyan Khojandi' } }],
      mentions: [
        { data: { id: 'm1', itemId: 'f1', kind: 'reco', status: 'validated', sourceRef: { sourceId: 'ubm', episodeGuid: 'ep-1' } } },
        { data: { id: 'm2', itemId: 'f1', kind: 'citation', status: 'validated', sourceRef: { sourceId: 'ubm', episodeGuid: 'ep-1' } } },
      ],
    });
    expect(await carte('ubm')).toMatchObject({ accent: '#ff0066', bg: '#101010' });
    expect(await carte('ubm/episode/ep-1')).toMatchObject({ repere: 'S6·E3', chiffre: 1 });
    expect(await carte('ubm/galerie/series')).not.toBeNull();
    expect(await carte('ubm/oeuvre/f1')).not.toBeNull();
  });
});

describe('les cartes — slugs URL-safe', () => {
  function avecGuid(guid: string) {
    collections({
      sources: [{ id: 'ubm', data: { title: 'Un Bon Moment' } }],
      episodes: [{ data: { guid, sourceId: { id: 'ubm' }, title: 'X' } }],
      recos: [{ data: { id: 'r1', status: 'validated', sourceId: { id: 'ubm' }, episodeGuid: guid, title: 'Y' } }],
    });
  }

  it('GARDE la casse : la page réclame sa carte avec le guid brut', async () => {
    avecGuid('yt-7kh5yi46Xh8');
    expect(await carte('ubm/episode/yt-7kh5yi46Xh8')).not.toBeNull();
    expect(await carte('ubm/episode/yt-7kh5yi46xh8')).toBeNull();
  });

  it('remplace les caractères hors URL, tirets compressés', async () => {
    avecGuid('Épisode #42 / Spécial !!');
    // Le « / » du guid ne crée pas de dossier : il devient un tiret.
    expect(await carte('ubm/episode/-pisode-42-Sp-cial-')).not.toBeNull();
    expect(await carte('ubm/episode/Épisode #42 / Spécial !!')).toBeNull();
  });
});

describe('GET — rendu de la carte', () => {
  it('retrouve la carte de l’adresse, la passe à renderOG et renvoie un PNG', async () => {
    collections({});
    const { GET } = await loadRoute();
    const res = (await GET({ params: { slug: 'default' } } as never)) as Response;

    expect(renderOG).toHaveBeenCalledWith(expect.objectContaining({ gabarit: 'etiquette', chiffre: 0, rubrique: 'Catalogue' }), { dossierCache: expect.any(Function) });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    // H4 : pas de Cache-Control ici — c'est le serveur statique qui décide.
    expect(res.headers.get('Cache-Control')).toBeNull();

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('PR05-D61 : une carte inconnue réécrit vers /404 (la page 404 du site), sans rien dessiner ; un endpoint en 404 n’y serait pas renvoyé par Astro', async () => {
    collections({});
    const { GET } = await loadRoute();
    const rewrite = vi.fn(async () => new Response('page 404', { status: 404 }));
    const res = (await GET({ params: { slug: 'ubm/oeuvre/inconnue' }, rewrite } as never)) as Response;
    expect(rewrite).toHaveBeenCalledWith('/404');
    expect([res.status, await res.text()]).toEqual([404, 'page 404']);
    expect(renderOG).not.toHaveBeenCalled();
  });
});

describe('CART-1 (plan PR-06 § 9.1, PR06-D10, D49) : le dossier du cache que l’endpoint donne au renderer', () => {
  const instantane = async () => {
    const { construireInstantane } = await import('../../src/server/catalogue/instantane.ts');
    const { empreinte } = await import('../../src/lib/catalog/empreinte.ts');
    const { lignes, SRC } = await import('../catalog/lignesFixture.ts');
    const l = lignes();
    const c = construireInstantane('copie',{ source: SRC, numero: 0, empreinte: empreinte(l) }, { lignes: l });
    if (c.statut !== 'construit') throw new Error('fixture refusée');
    return c.instantane;
  };
  const avant = process.env.RECO_DONNEES_DIR;
  afterEach(() => {
    if (avant === undefined) delete process.env.RECO_DONNEES_DIR;
    else process.env.RECO_DONNEES_DIR = avant;
  });

  it('`<RECO_DONNEES_DIR>/cartes`, lu à chaque rendu ; vide, il lève dans le renderer, jamais dans l’endpoint', async () => {
    collections({});
    const { GET } = await loadRoute();
    process.env.RECO_DONNEES_DIR = join(tmpdir(), 'donnees-a');
    const res = (await GET({ params: { slug: 'default' }, locals: { catalogue: await instantane() } } as never)) as Response;
    expect(res.status).toBe(200);
    const { dossierCache } = renderOG.mock.calls[0]?.[1] as unknown as { dossierCache: () => string };
    expect(dossierCache()).toBe(join(tmpdir(), 'donnees-a', 'cartes'));
    process.env.RECO_DONNEES_DIR = join(tmpdir(), 'donnees-b');
    expect(dossierCache()).toBe(join(tmpdir(), 'donnees-b', 'cartes'));
    process.env.RECO_DONNEES_DIR = '';
    expect(dossierCache).toThrow('RECO_DONNEES_DIR est vide');
  });
});
