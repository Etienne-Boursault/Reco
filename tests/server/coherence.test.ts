/**
 * Le test « Cache » de `05` § 4, niveau intégration (plan PR-06 § 5.3, § 5.4,
 * § 9.2 : CACHE-4, CACHE-6, CACHE-7, CACHE-8, CACHE-10, CACHE-13, CACHE-14) :
 * le rang 5 bis dans `traiter`, avec un faux gestionnaire d'Astro et le vrai
 * `ServiceCatalogue` sur une base et une horloge simulées (F15 : les 15 minutes
 * ne s'attendent jamais), ou un service simulé dont chaque accesseur est un
 * espion (I-1).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { PRECEDENT_GARDE } from '../../src/server/catalogue/service.ts';
import { creerServeur } from '../../src/server/serveur.mjs';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { demander, demarrer } from './_client.ts';
import { catalogue as catalogueDe, monter as monterService, publication } from './catalogue/serviceAides.ts';

const BUILD = '0123456789ab';
const LONG = 'Il pleure dans mon cœur comme il pleut sur la ville. '.repeat(60);
const racine = mkdtempSync(join(tmpdir(), 'reco-coherence-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
let arreterCourant: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});

interface Vu { url: string; locals: { catalogue?: Instantane | null; publication?: string } }
/** Le faux Astro : `/a/b/c/d` et `/api/x` n'ont pas de route ; `/404` rend la page 404 ; le reste, une longue page HTML. */
function astro(vus: Vu[], entetes: Record<string, string> = {}) {
  return (req: { url: string }, res: { writeHead: (s: number, e: object) => void; end: (c?: string) => void }, suivant: () => void, locals: Vu['locals']) => {
    vus.push({ url: req.url, locals });
    if (req.url.startsWith('/a/b/c/d') || req.url.startsWith('/api/x')) return suivant();
    const page404 = req.url === '/404';
    res.writeHead(page404 ? 404 : 200, { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=300', ...entetes });
    res.end(page404 ? 'page 404 du site' : LONG);
  };
}
async function monter(catalogue: unknown, entetes: Record<string, string> = {}) {
  const vus: Vu[] = [];
  const { port, arreter } = await demarrer(creerServeur(astro(vus, entetes), racine, () => () => undefined, catalogue));
  arreterCourant = arreter;
  return { port, vus };
}
const pDeCouple = (n: number) => `${n}-${empreinte(catalogueDe(n)).slice(0, 8)}.${BUILD}`;
const couple = (n: number) => ({ numero: n, empreinte: empreinte(catalogueDe(n)) });

/** Le vrai service, sur une base simulée et une horloge à la main ; `publier(n)` échange vers n. */
async function enMarche() {
  let t = 0;
  const m = monterService({ options: { maintenant: () => t, minuteries: { planifier: () => () => undefined } } });
  await m.s.demarrer();
  const publier = async (n: number) => {
    m.base.publication = publication(n);
    expect((await m.s.recharger(couple(n))).statut).toBe('servi');
  };
  return { ...m, publier, avancer: (ms: number) => { t += ms; } };
}

describe('CACHE-4 : le précédent sous ?p= tant qu’il est gardé, puis le 410', () => {
  it('sous n puis n+1 : ?p=pn sert encore n, immutable ; sans p, n+1 et max-age=0 ; trois publications et 16 minutes : 410, courante p(n+3)', async () => {
    const svc = await enMarche();
    const { port, vus } = await monter({ service: svc.s, ferme: false, buildId: BUILD });
    const sansP = await demander(port, '/un/films/');
    expect([sansP.statut, sansP.entetes.etag, sansP.entetes['cache-control']]).toEqual([200, `W/"${pDeCouple(1)}"`, 'public, max-age=0, must-revalidate']);
    await svc.publier(2);
    const precedent = await demander(port, `/un/films/?p=${pDeCouple(1)}`);
    expect([precedent.statut, precedent.entetes.etag, precedent.entetes['cache-control']]).toEqual([200, `W/"${pDeCouple(1)}"`, 'public, max-age=31536000, immutable']);
    expect([vus.at(-1)?.locals.catalogue?.numero, vus.at(-1)?.locals.publication]).toEqual([1, pDeCouple(1)]);
    await svc.publier(3);
    await svc.publier(4);
    svc.avancer(16 * 60_000);
    const parti = await demander(port, `/un/films/?p=${pDeCouple(1)}`);
    expect([parti.statut, parti.entetes['cache-control'], parti.entetes['x-reco-publication'], JSON.parse(parti.texte)])
      .toEqual([410, 'no-store', pDeCouple(4), { erreur: 'publication-indisponible', courante: pDeCouple(4) }]);
    const courant = await demander(port, `/un/films/?p=${pDeCouple(4)}`);
    expect([courant.statut, courant.entetes['cache-control']]).toEqual([200, 'public, max-age=31536000, immutable']);
    expect(vus.at(-1)?.locals.catalogue).toBe(svc.s.courant());
  });

  it('le précédent n’est plus servi après sa garde, même seul ; un p inconnu du bon build reçoit 410, jamais le courant', async () => {
    const svc = await enMarche();
    const { port, vus } = await monter({ service: svc.s, ferme: false, buildId: BUILD });
    await svc.publier(2);
    svc.avancer(PRECEDENT_GARDE);
    expect((await demander(port, `/un/films/?p=${pDeCouple(1)}`)).statut).toBe(410);
    expect((await demander(port, `/un/films/?p=${pDeCouple(9)}`)).statut).toBe(410);
    expect(vus).toEqual([]);
  });
});

const instantane = (numero = 3): Instantane => {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};
/** Un service simulé : chaque accesseur de l'état est un espion (CACHE-10). */
const espion = (courant: Instantane, precedent: Instantane | null = null) => ({
  source: 'base', capture: vi.fn(() => ({ courant, precedent })), courant: vi.fn(() => courant), instantanePour: vi.fn(() => null),
  etat: () => ({ etat: 'ok', causes: [] }), enDemarrage: () => false, publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
});
const pDe3 = (i: Instantane) => `${i.numero}-${i.empreinte.slice(0, 8)}.${BUILD}`;

describe('CACHE-6 : le 304 sur le vrai serveur, compression comprise', () => {
  it('If-None-Match égal : 304 sans corps ni Content-Length, jamais gzip, Vary: Accept-Encoding ; différent : 200 compressé', async () => {
    const i = instantane();
    const { port } = await monter({ service: espion(i), ferme: false, buildId: BUILD });
    const etag = `W/"${pDe3(i)}"`;
    const r = await demander(port, '/un/films/', { entetes: { 'accept-encoding': 'gzip', 'if-none-match': etag } });
    expect([r.statut, r.brut.length, r.entetes['content-length'], r.entetes['content-encoding'], r.entetes.vary, r.entetes.etag]).toEqual([304, 0, undefined, undefined, 'Accept-Encoding', etag]);
    const autre = await demander(port, '/un/films/', { entetes: { 'accept-encoding': 'gzip', 'if-none-match': 'W/"autre"' } });
    expect([autre.statut, autre.entetes['content-encoding'], autre.texte]).toEqual([200, 'gzip', LONG]);
  });

  it('une page qui pose no-store (le formulaire) : 200, jamais de 304, ni ETag', async () => {
    const i = instantane();
    const { port } = await monter({ service: espion(i), ferme: false, buildId: BUILD }, { 'Cache-Control': 'no-store' });
    const r = await demander(port, `/un/report/r1/?p=${pDe3(i)}`, { entetes: { 'if-none-match': `W/"${pDe3(i)}"` } });
    expect([r.statut, r.entetes['cache-control'], r.entetes.etag, r.texte]).toEqual([200, 'no-store', undefined, LONG]);
  });
});

describe('CACHE-7, CACHE-8 : le 400, le 410 et le rang 5 bis dans l’aiguillage', () => {
  it('?p=x : 400 no-store, sans appel au gestionnaire ; un autre build : 410 ; en HEAD, sans corps', async () => {
    const i = instantane();
    const { port, vus } = await monter({ service: espion(i), ferme: false, buildId: BUILD });
    const mal = await demander(port, '/un/films/?p=x');
    expect([mal.statut, mal.entetes['cache-control'], mal.texte]).toEqual([400, 'no-store', '{"erreur":"publication-mal-formee"}']);
    const autreBuild = await demander(port, `/search.json?p=${pDe3(i).replace(BUILD, 'aaaaaaaaaaaa')}`, { methode: 'HEAD' });
    expect([autreBuild.statut, autreBuild.entetes['x-reco-publication'], autreBuild.brut.length]).toEqual([410, pDe3(i), 0]);
    expect(vus).toEqual([]);
  });

  it('catalogue fermé et ?p=x : 503, pas 400 ; une redirection avec ?p=x : 301 ; /api/click et /audience : au gestionnaire ; un POST : au gestionnaire', async () => {
    const i = instantane();
    const ferme = await monter({ service: espion(i), ferme: true, buildId: BUILD });
    expect((await demander(ferme.port, '/un/films/?p=x')).statut).toBe(503);
    await arreterCourant?.();
    const { port, vus } = await monter({ service: espion(i), ferme: false, buildId: BUILD });
    expect((await demander(port, '/un/oeuvre/vieille?p=x')).statut).toBe(301);
    for (const url of ['/api/click?p=x', '/audience?p=x', '/api/report?p=x']) expect((await demander(port, url)).statut, url).toBe(200);
    expect((await demander(port, '/un/films/?p=x', { methode: 'POST' })).statut).toBe(200);
    expect(vus.map((v) => v.url)).toEqual(['/api/click?p=x', '/audience?p=x', '/api/report?p=x', '/un/films/?p=x']);
  });
});

describe('CACHE-10 (I-1) : un ?p= du précédent ne lit l’état du service qu’une fois', () => {
  it('capture() une fois par requête, 404 rappelé compris ; ni courant() ni instantanePour()', async () => {
    const service = espion(instantane(4), instantane(3));
    const { port, vus } = await monter({ service, ferme: false, buildId: BUILD });
    expect((await demander(port, `/un/films/?p=${pDe3(instantane(3))}`)).statut).toBe(200);
    expect((await demander(port, `/a/b/c/d?p=${pDe3(instantane(3))}`)).statut).toBe(404);
    expect([service.capture.mock.calls.length, service.courant.mock.calls.length, service.instantanePour.mock.calls.length]).toEqual([2, 0, 0]);
    expect(vus.map((v) => v.locals.catalogue?.numero)).toEqual([3, 3, 3]);
  });
});

describe('CACHE-13 (D34, D47) : une fiche fusionnée sous le ?p= d’une publication gardée', () => {
  it('le 301 de la courante, public, max-age=3600, ni immutable ni ETag ; Location sans p', async () => {
    const service = espion(instantane(4), instantane(3));
    const { port } = await monter({ service, ferme: false, buildId: BUILD });
    const r = await demander(port, `/un/oeuvre/vieille?p=${pDe3(instantane(3))}`);
    expect([r.statut, r.entetes.location, r.entetes['cache-control'], r.entetes.etag]).toEqual([301, '/un/oeuvre/a', 'public, max-age=3600', undefined]);
  });
});

describe('CACHE-14 (D48) : hors du périmètre, ni ?p= ni habillage ; locals.publication posé dès que l’instantané existe', () => {
  it('/api/report n’est pas habillé ; la page 404 rendue pour /api/x garde locals.publication ; un 404 sous p résolu part en no-store', async () => {
    const i = instantane();
    const { port, vus } = await monter({ service: espion(i), ferme: false, buildId: BUILD });
    const api = await demander(port, '/api/report');
    expect([api.statut, api.entetes.etag, api.entetes['cache-control']]).toEqual([200, undefined, 'public, max-age=300']);
    const page404 = await demander(port, '/api/x');
    expect([page404.statut, page404.entetes['cache-control']]).toEqual([404, 'public, max-age=300']);
    expect(vus.slice(1).map((v) => [v.url, v.locals.publication])).toEqual([['/api/x', pDe3(i)], ['/404', pDe3(i)]]);
    const sousP = await demander(port, `/a/b/c/d?p=${pDe3(i)}`);
    expect([sousP.statut, sousP.entetes['cache-control'], sousP.entetes.etag]).toEqual([404, 'no-store', undefined]);
    const sansP = await demander(port, '/a/b/c/d');
    expect([sansP.statut, sansP.entetes['cache-control']]).toEqual([404, 'public, max-age=300']);
  });
});
