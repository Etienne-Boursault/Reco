/**
 * La capture par requête et le 503 du catalogue (plan PR-04 § 5.11 et § 7.3 :
 * LEC-13, LEC-14, LEC-15, LEC-17, SVC-7) : `traiter` reçoit `catalogue`
 * (`{ service, ferme, buildId }`) ; il lit l'instantané une seule fois (I-1),
 * prend les redirections de l'instantané (PR04-D19), répond 503 à ce qui
 * irait à Astro quand le catalogue est fermé, mal configuré, qui démarre ou
 * vide (PR04-D18, PR04-D30), et, sans `catalogue`, se conduit comme la V1.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../../src/server/catalogue/instantane.ts';
import { ServiceCatalogue } from '../../../src/server/catalogue/service.ts';
import type { ResultatMigrer } from '../../../src/server/catalogue/service.ts';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { lignes, SRC } from '../../catalog/lignesFixture.ts';
import { demander, demarrer } from '../_client.ts';
import { fausseBase, horlogeDeTest } from './serviceAides.ts';

const LONG = 'Il pleure dans mon cœur comme il pleut sur la ville. '.repeat(60);
let racine: string;
let arreterCourant: (() => Promise<void>) | null = null;
beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), 'reco-capture-'));
  writeFileSync(join(racine, 'index.html'), '<!doctype html><p>accueil</p>');
  writeFileSync(join(racine, '404.html'), '<!doctype html><p>introuvable</p>');
});
afterAll(() => rmSync(racine, { recursive: true, force: true }));
afterEach(async () => {
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});

const instantane = (numero = 3): Instantane => {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};

/** Un service simulé, dont `capture` (le courant et le précédent gardé, PR06-D14) est un espion. */
const fauxService = (i: Instantane | null, o: { demarrage?: boolean; source?: string } = {}) => ({
  source: o.source ?? 'base', capture: vi.fn(() => ({ courant: i, precedent: null })), etat: () => ({ etat: i ? 'ok' : 'degrade', causes: [] }), enDemarrage: () => o.demarrage ?? false,
  publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
});

interface Vu { args: number; locals: unknown; url: string }
/** Le faux Astro : note ce qu'il reçoit, répond longuement (pour la compression), ou passe la main. */
function astro(vus: Vu[], passer = false, pendant: () => void = () => undefined) {
  return (req: { url: string }, res: { writeHead: (s: number, e: object) => void; end: (c: string) => void }, suivant: () => void, ...reste: unknown[]) => {
    vus.push({ args: 3 + reste.length, locals: reste[0], url: req.url });
    pendant();
    if (passer) return suivant();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(LONG) });
    res.end(LONG);
  };
}
async function monter(catalogue: unknown, o: { passer?: boolean; pendant?: () => void } = {}) {
  const vus: Vu[] = [];
  const { port, arreter } = await demarrer(creerServeur(astro(vus, o.passer, o.pendant), racine, () => () => undefined, catalogue));
  arreterCourant = arreter;
  return { port, vus };
}

describe('LEC-13 (I-1) : une seule lecture de l’instantané par requête', () => {
  it('LEC-13 : capture() lue une fois ; la même valeur va dans locals.catalogue, avec son p (PR-06b), par envelopper (gzip)', async () => {
    const i = instantane();
    const service = fauxService(i);
    const { port, vus } = await monter({ service, ferme: false, buildId: '' });
    const r = await demander(port, '/une-page', { entetes: { 'accept-encoding': 'gzip' } });
    expect([r.statut, r.entetes['content-encoding'], r.texte]).toEqual([200, 'gzip', LONG]);
    expect(service.capture).toHaveBeenCalledTimes(1);
    expect(vus).toEqual([{ args: 4, locals: { catalogue: i, publication: `3-${i.empreinte.slice(0, 8)}.` }, url: '/une-page' }]);
  });

  it('LEC-13 : le 404 sans route ni page 404 (PR-05b : le texte brut, 404.html jamais lu), /.well-known comme une redirection ne lisent qu’une fois', async () => {
    const service = fauxService(instantane());
    const { port } = await monter({ service, ferme: false, buildId: '' }, { passer: true });
    const r = await demander(port, '/nulle-part');
    expect([r.statut, r.texte]).toEqual([404, 'Page introuvable']);
    await demander(port, '/.well-known/reco-publication');
    await demander(port, '/un/oeuvre/vieille');
    expect(service.capture).toHaveBeenCalledTimes(3);
  });
});

describe('PR-LISTES L-7, L-8 : les listes dans la requête', () => {
  const version = (lettre: string) => ({ listes: { nom: lettre }, sha256: lettre.repeat(64) });
  const [A, B] = [version('a'), version('b')];
  /** Les listes simulées : `servies` change comme après un dépôt. */
  const fauxListes = (servies: ReturnType<typeof version> | null) => {
    const etat = { servies };
    return { etat, capture: vi.fn(() => etat.servies) };
  };
  const listesDe = (v: Vu | undefined): unknown => (v?.locals as { listes?: unknown }).listes;

  it('capturées une fois ; la même valeur va à locals.listes et à l’ETag ; elles changent sans publication : l’ancien If-None-Match n’obtient pas de 304', async () => {
    const i = instantane();
    const p = `3-${i.empreinte.slice(0, 8)}.`;
    const listes = fauxListes(A);
    const { port, vus } = await monter({ service: fauxService(i), listes, ferme: false, buildId: '' });
    const r = await demander(port, '/une-page');
    expect(listes.capture).toHaveBeenCalledTimes(1);
    expect([listesDe(vus[0]), r.entetes.etag]).toEqual([A.listes, `W/"${p}-aaaaaaaa"`]);
    expect((await demander(port, '/une-page', { entetes: { 'if-none-match': `W/"${p}-aaaaaaaa"` } })).statut).toBe(304);
    listes.etat.servies = B;
    const apres = await demander(port, '/une-page', { entetes: { 'if-none-match': `W/"${p}-aaaaaaaa"` } });
    expect([apres.statut, apres.entetes.etag, listesDe(vus.at(-1))]).toEqual([200, `W/"${p}-bbbbbbbb"`, B.listes]);
  });

  it('sous ?p=, l’ETag reste W/"<p>" et la page reçoit les listes', async () => {
    const i = instantane();
    const p = `3-${i.empreinte.slice(0, 8)}.`;
    const { port, vus } = await monter({ service: fauxService(i), listes: fauxListes(A), ferme: false, buildId: '' });
    const r = await demander(port, `/une-page?p=${p}`);
    expect([r.entetes.etag, listesDe(vus[0])]).toEqual([`W/"${p}"`, A.listes]);
  });

  it('un dépôt entre la capture et le rendu : la page et l’ETag restent ceux de la même liste', async () => {
    const i = instantane();
    const listes = fauxListes(A);
    const { port, vus } = await monter({ service: fauxService(i), listes, ferme: false, buildId: '' }, { pendant: () => { listes.etat.servies = B; } });
    const r = await demander(port, '/une-page');
    expect([listesDe(vus[0]), r.entetes.etag]).toEqual([A.listes, `W/"3-${i.empreinte.slice(0, 8)}.-aaaaaaaa"`]);
  });

  it('aucune liste servie : locals.listes vaut null, l’ETag W/"<p>" ; sans service des listes, la clé est absente', async () => {
    const i = instantane();
    const nulles = await monter({ service: fauxService(i), listes: fauxListes(null), ferme: false, buildId: '' });
    const r = await demander(nulles.port, '/une-page');
    expect([listesDe(nulles.vus[0]), r.entetes.etag]).toEqual([null, `W/"3-${i.empreinte.slice(0, 8)}."`]);
    await arreterCourant?.();
    const sans = await monter({ service: fauxService(i), ferme: false, buildId: '' });
    await demander(sans.port, '/une-page');
    expect('listes' in (sans.vus[0]?.locals as object)).toBe(false);
  });

  it('la page 404 reçoit les mêmes listes, sans nouvelle capture', async () => {
    const listes = fauxListes(A);
    const { port, vus } = await monter({ service: fauxService(instantane()), listes, ferme: false, buildId: '' }, { passer: true, pendant: () => { listes.etat.servies = B; } });
    await demander(port, '/nulle-part');
    expect(listes.capture).toHaveBeenCalledTimes(1);
    expect(vus.map(listesDe)).toEqual([A.listes, A.listes]);
  });
});

describe('LEC-14 (PR04-D19) : avec un service, les redirections viennent de l’instantané', () => {
  it('LEC-14 : une redirection de l’instantané répond 301 public, max-age=3600 ; une adresse qu’il ne redirige pas va à la page', async () => {
    const { port, vus } = await monter({ service: fauxService(instantane()), ferme: false, buildId: '' });
    const r = await demander(port, '/un/oeuvre/vieille?x=1');
    expect([r.statut, r.entetes.location, r.entetes['cache-control']]).toEqual([301, '/un/oeuvre/a?x=1', 'public, max-age=3600']);
    expect((await demander(port, '/un/oeuvre/sans-redirection')).statut).toBe(200);
    expect(vus.map((v) => v.url)).toEqual(['/un/oeuvre/sans-redirection']);
  });
});

describe('LEC-15, SVC-7 : le 503 du catalogue', () => {
  it('LEC-15 (FERME, S-01) : fermé, avec un instantané sain : 503 et Retry-After pour une page et /api/report, 200 pour /.well-known', async () => {
    const { port, vus } = await monter({ service: fauxService(instantane()), ferme: true, buildId: '' });
    for (const chemin of ['/un/', '/api/report']) {
      const r = await demander(port, chemin);
      expect([r.statut, r.entetes['retry-after'], r.entetes['cache-control']]).toEqual([503, '120', 'no-store']);
    }
    expect((await demander(port, '/.well-known/reco-publication')).statut).toBe(200);
    expect(vus).toEqual([]);
  });

  it('PR04-D84 (revue 1, F-5) : fermé, une redirection de l’instantané ne part pas : le 503 d’abord', async () => {
    const { port } = await monter({ service: fauxService(instantane()), ferme: true, buildId: '' });
    const r = await demander(port, '/un/oeuvre/vieille');
    expect([r.statut, r.entetes.location]).toEqual([503, undefined]);
  });

  it('PR-05b (03 § 8.5, PR05-D22) : un fichier du build hors de la liste fermée n’est plus servi : catalogue fermé, le 503', async () => {
    const { port } = await monter({ service: fauxService(instantane()), ferme: true, buildId: '' });
    expect((await demander(port, '/index.html')).statut).toBe(503);
  });

  it('sans instantané : 503, Retry-After 30 (le nouvel essai) ; mal configuré : 503, Retry-After 120', async () => {
    const vide = await monter({ service: fauxService(null), ferme: false, buildId: '' });
    expect((await demander(vide.port, '/un/')).entetes['retry-after']).toBe('30');
    await arreterCourant?.();
    const faux = await monter({ service: null, ferme: false, buildId: '' });
    const r = await demander(faux.port, '/un/', { methode: 'HEAD' });
    expect([r.statut, r.entetes['retry-after'], r.brut.length]).toEqual([503, '120', 0]);
    expect(faux.vus).toEqual([]);
  });

  it('SVC-7 (PR04-D30) : en démarrage, une page reçoit 503 et Retry-After 5 ; après la décision, 200', async () => {
    let liberer: (m: ResultatMigrer) => void = () => undefined;
    const base = fausseBase();
    base.migration = () => new Promise((r) => { liberer = r; });
    const h = horlogeDeTest();
    const service = new ServiceCatalogue({
      source: SRC, acces: base, lireTemoin: async () => ({ classe: 'absent' }), lireCopie: async () => ({ classe: 'absente' }),
      maintenant: h.maintenant, minuteries: h.minuteries, journal: { info: () => undefined, erreur: () => undefined },
    });
    const { port } = await monter({ service, ferme: false, buildId: '' });
    const demarre = service.demarrer();
    const r = await demander(port, '/un/');
    expect([r.statut, r.entetes['retry-after']]).toEqual([503, '5']);
    expect(JSON.parse((await demander(port, '/.well-known/reco-publication')).texte)).toMatchObject({ numero: 0, etat: 'degrade' });
    liberer({ statut: 'ok' });
    await demarre;
    expect((await demander(port, '/un/')).statut).toBe(200);
    service.arreter();
  });
});
