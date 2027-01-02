/**
 * Les tests « essai du serveur » de `05` § 4 (plan PR-ATELIER, ATELIER-D20, tranche B3 : ESS-1 à ESS-3) :
 * `RECO_SERVEUR_ESSAI=1` pose `Cache-Control: no-store` et `X-Robots-Tag: noindex` sur toute réponse du
 * serveur de la V2, et l'emporte sur le cache de la publication. Sans la valeur exacte `1`, rien ne change.
 *
 * Le serveur est le vrai (`creerServeur`), avec un faux Astro, comme `routage.test.ts`. Les attendus sont
 * écrits en dur (F6) : les valeurs de PR-06 viennent de `publication.mjs` (`CACHE_REVALIDER`) et de
 * `fichiers.mjs` (`politiqueCache`), relues à la main.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { avecEssai } from '../../src/server/compression.mjs';
import { creerServeurMaintenance } from '../../src/server/maintenance.mjs';
import { creerServeur } from '../../src/server/serveur.mjs';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { demander, demarrer } from './_client.ts';
import type { Reponse } from './_client.ts';

let racine: string;
let arreterCourant: (() => Promise<void>) | null = null;
beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), 'reco-essai-'));
  mkdirSync(join(racine, 'icons'), { recursive: true });
  writeFileSync(join(racine, 'icons/a.png'), 'fichier icons/a.png');
});
afterAll(() => rmSync(racine, { recursive: true, force: true }));
afterEach(async () => {
  vi.unstubAllEnvs();
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});

const instantane = (): Instantane => {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};
const fauxService = (i: Instantane | null) => ({
  source: 'base', capture: () => ({ courant: i, precedent: null }), etat: () => ({ etat: 'ok', causes: [] }), enDemarrage: () => false,
  publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
});
const ouvert = () => ({ service: fauxService(instantane()), ferme: false, buildId: '' });
const ferme = () => ({ service: fauxService(instantane()), ferme: true, buildId: '' });

/** Le faux Astro : `/a/b/c/d` n'a pas de route ; `/404` rend la page 404 ; le reste, une page en `text/html`. */
function astro(sansPage404: boolean) {
  return (req: { url: string }, res: { writeHead: (s: number, e: object) => void; end: (c?: string) => void }, suivant: () => void) => {
    if (req.url.startsWith('/a/b/c/d') || (sansPage404 && req.url === '/404')) return suivant();
    res.writeHead(req.url === '/404' ? 404 : 200, { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=60' });
    res.end('page');
  };
}
async function monter(catalogue: unknown, sansPage404 = false) {
  const { port, arreter } = await demarrer(creerServeur(astro(sansPage404), racine, () => () => undefined, catalogue));
  arreterCourant = arreter;
  return port;
}

const ESSAI = ['no-store', 'noindex'];
const duCache = (r: Reponse) => [r.entetes['cache-control'], r.entetes['x-robots-tag']];

describe('ESS-1 : la page de la publication, même quand le cache la ferait répondre 304', () => {
  it('RECO_SERVEUR_ESSAI=1 : no-store et noindex sur le 200 et sur le 304 (l’ETag du 200 rejoué)', async () => {
    vi.stubEnv('RECO_SERVEUR_ESSAI', '1');
    const port = await monter(ouvert());
    const premiere = await demander(port, '/un/films/');
    expect([premiere.statut, ...duCache(premiere)]).toEqual([200, ...ESSAI]);
    const etag = String(premiere.entetes.etag);
    expect(etag).toMatch(/^W\/"3-/);
    const rejouee = await demander(port, '/un/films/', { entetes: { 'If-None-Match': etag } });
    expect([rejouee.statut, ...duCache(rejouee)]).toEqual([304, ...ESSAI]);
  });
});

describe('ESS-2 : chaque chemin de réponse du serveur', () => {
  /** Une case par chemin de `traiter` et de `traiterV2` ; le premier champ est le statut attendu, en dur. */
  const CHEMINS: [string, number, () => unknown, string, { sansPage404?: boolean }?][] = [
    ['fichier de la liste fermée', 200, ouvert, '/icons/a.png'],
    ['redirection', 301, ouvert, '/un/oeuvre/vieille/'],
    ['page 404 du site', 404, ouvert, '/a/b/c/d'],
    ['404 en texte brut', 404, ouvert, '/a/b/c/d', { sansPage404: true }],
    ['400 d’un ?p= mal formé', 400, ouvert, '/un/films/?p=x'],
    ['410 d’une publication inconnue', 410, ouvert, '/un/films/?p=9-aaaaaaaa.'],
    ['503 du catalogue fermé', 503, ferme, '/un/films/'],
    ['/.well-known/reco-publication', 200, ouvert, '/.well-known/reco-publication'],
    ['route de publication sans publication (404 JSON)', 404, ouvert, '/api/_publication/x'],
  ];
  for (const [nom, statut, catalogue, adresse, o] of CHEMINS) {
    it(`${nom} : ${statut}, no-store et noindex`, async () => {
      vi.stubEnv('RECO_SERVEUR_ESSAI', '1');
      const r = await demander(await monter(catalogue(), o?.sansPage404), adresse);
      expect([r.statut, ...duCache(r)]).toEqual([statut, ...ESSAI]);
    });
  }

  it('un fichier : le 304 aussi (l’ETag du 200 rejoué)', async () => {
    vi.stubEnv('RECO_SERVEUR_ESSAI', '1');
    const port = await monter(ouvert());
    const etag = String((await demander(port, '/icons/a.png')).entetes.etag);
    const r = await demander(port, '/icons/a.png', { entetes: { 'If-None-Match': etag } });
    expect([r.statut, ...duCache(r)]).toEqual([304, ...ESSAI]);
  });

  it('un message de statut en argument de writeHead est gardé, et le Cache-Control posé par setHeader est remplacé', () => {
    const ecrit: unknown[][] = [];
    const retires: string[] = [];
    const res = { writeHead: (...a: unknown[]) => ecrit.push(a), removeHeader: (n: string) => retires.push(n) };
    avecEssai(res).writeHead(404, 'Introuvable', { 'cache-control': 'public', 'X-A': '1' });
    expect(ecrit).toEqual([[404, 'Introuvable', { 'X-A': '1', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }]]);
    expect(retires).toEqual(['Cache-Control', 'X-Robots-Tag']);
  });
});

describe('ESS-2 : le serveur de maintenance (T1-6, mode dégradé)', () => {
  async function maintenance() {
    const { port, arreter } = await demarrer(creerServeurMaintenance());
    arreterCourant = arreter;
    return port;
  }

  it('RECO_SERVEUR_ESSAI=1 : son 503 porte no-store et noindex, sur toute adresse', async () => {
    vi.stubEnv('RECO_SERVEUR_ESSAI', '1');
    const port = await maintenance();
    for (const adresse of ['/', '/un/films/']) {
      const r = await demander(port, adresse);
      expect([r.statut, ...duCache(r)]).toEqual([503, ...ESSAI]);
    }
  });

  it('sans la valeur exacte 1 : son 503 garde son no-store et n’a pas de X-Robots-Tag', async () => {
    vi.stubEnv('RECO_SERVEUR_ESSAI', '11');
    const r = await demander(await maintenance(), '/');
    expect([r.statut, ...duCache(r)]).toEqual([503, 'no-store', undefined]);
  });
});

describe('ESS-3 : sans la valeur exacte 1, les en-têtes de PR-06 sont inchangés', () => {
  const ATTENDUS_PAGE = { statut: 200, cache: 'public, max-age=0, must-revalidate' };
  for (const valeur of [undefined, '0', '', 'true', '11', ' 1']) {
    it(`RECO_SERVEUR_ESSAI=${JSON.stringify(valeur)} : page, 304 et fichier gardent leur cache, sans X-Robots-Tag`, async () => {
      vi.stubEnv('RECO_SERVEUR_ESSAI', valeur);
      const port = await monter(ouvert());
      const page = await demander(port, '/un/films/');
      expect([page.statut, page.entetes['cache-control'], page.entetes['x-robots-tag']]).toEqual([ATTENDUS_PAGE.statut, ATTENDUS_PAGE.cache, undefined]);
      const rejouee = await demander(port, '/un/films/', { entetes: { 'If-None-Match': String(page.entetes.etag) } });
      expect([rejouee.statut, rejouee.entetes['cache-control'], rejouee.entetes['x-robots-tag']]).toEqual([304, ATTENDUS_PAGE.cache, undefined]);
      const fichier = await demander(port, '/icons/a.png');
      expect([fichier.statut, fichier.entetes['cache-control'], fichier.entetes['x-robots-tag']]).toEqual([200, 'public, max-age=0, must-revalidate', undefined]);
    });
  }
});
