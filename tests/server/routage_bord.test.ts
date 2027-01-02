/**
 * Le branchement des deux adresses du tableau de bord dans `traiter` (`src/server/serveur.mjs`) : l'envoi de la
 * chaîne (`POST /api/bord/resume`) et le clic de l'éditeur (`POST /bord/action`), avec les vrais gestionnaires
 * (`creerEnvoi`, `creerAction`) dans un dossier temporaire, un faux Astro, et le catalogue d'avant la bascule
 * (service absent : 503 pour tout ce qui n'est pas hors catalogue) puis ouvert.
 */
import http from 'node:http';
import { rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { creerAction } from '../../src/server/bord-action.mjs';
import { creerEnvoi } from '../../src/server/bord-envoi.mjs';
import { creerServeur } from '../../src/server/serveur.mjs';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { demarrer } from './_client.ts';
import { CLE, ENV, journalMuet, racineTemporaire, resumeTemoin } from './_bord_aide.ts';

const FAUSSE = 'une-autre-cle-0123456789';
let racine: string;
let arreterCourant: (() => Promise<void>)[] = [];
beforeAll(() => {
  racine = racineTemporaire();
});
afterAll(() => rmSync(racine, { recursive: true, force: true }));
afterEach(async () => {
  for (const arreter of arreterCourant) await arreter();
  arreterCourant = [];
  vi.unstubAllEnvs();
});

const instantane = (): Instantane => {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};
const fauxService = (i: Instantane | null) => ({
  source: 'base', capture: vi.fn(() => ({ courant: i, precedent: null })), etat: () => ({ etat: i ? 'ok' : 'degrade', causes: [] }), enDemarrage: () => false,
  publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
});
const CATALOGUES = {
  'avant la bascule': () => ({ service: null, ferme: false, buildId: '' }),
  ouvert: () => ({ service: fauxService(instantane()), ferme: false, buildId: '' }),
} as const;

/** Le faux Astro : `/api/bord/…` et `/bord/action…` n'ont pas de route ; `/404` rend la page 404 ; le reste, une page. */
function astro(vus: string[]) {
  return (req: { url: string; method: string }, res: { writeHead: (s: number, e: object) => void; end: (c?: string) => void }, suivant: () => void) => {
    vus.push(req.url);
    if (req.url === '/404') {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      return res.end('page 404 du site');
    }
    if (req.url.startsWith('/api/bord/') || req.url.startsWith('/bord/action')) return suivant();
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`astro ${req.url}`);
  };
}

type Rep = { statut: number; entetes: http.IncomingHttpHeaders; texte: string };
function envoyer(port: number, chemin: string, o: { methode?: string; entetes?: Record<string, string>; corps?: string } = {}): Promise<Rep> {
  return new Promise((resoudre, rejeter) => {
    const requete = http.request({ host: '127.0.0.1', port, path: chemin, method: o.methode ?? 'POST', headers: o.entetes ?? {}, agent: false }, (r) => {
      const morceaux: Buffer[] = [];
      r.on('data', (m) => morceaux.push(m));
      r.on('end', () => resoudre({ statut: r.statusCode ?? 0, entetes: r.headers, texte: Buffer.concat(morceaux).toString('utf-8') }));
    });
    requete.on('error', rejeter);
    requete.end(o.corps);
  });
}
/** La forme que voit un visiteur : le statut, le type et le corps. */
const forme = (r: Rep) => [r.statut, r.entetes['content-type'], r.texte];

async function monter(catalogue: unknown, bord?: unknown) {
  const vus: string[] = [];
  const { port, arreter } = await demarrer(creerServeur(astro(vus), racine, () => () => undefined, catalogue as never, undefined, undefined, bord as never));
  arreterCourant.push(arreter);
  return { port, vus };
}
/** Les vrais gestionnaires sur un dossier neuf, que `dernier` désigne et qu'`afterAll` efface. */
let dernier = '';
const dossiers: string[] = [];
afterAll(() => dossiers.forEach((d) => rmSync(d, { recursive: true, force: true })));
const bordTemoin = () => {
  dernier = racineTemporaire();
  dossiers.push(dernier);
  return {
    envoyer: creerEnvoi({ racine: dernier, env: ENV, journal: journalMuet() }),
    agir: creerAction({ racine: dernier, env: ENV, journal: journalMuet() }),
  };
};
const envoi = (cle: string, corps: string) => ({ entetes: { 'X-Reco-Cle': cle, 'Content-Type': 'application/json' }, corps });
const clic = (port: number, cle: string, id = 'zz') => ({
  entetes: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `http://127.0.0.1:${port}` },
  corps: new URLSearchParams({ cle, type: 'annuler', id, onglet: 'general' }).toString(),
});

describe('une fausse clé répond comme une adresse inconnue (statut, type, corps)', () => {
  const ATTENDU = { 'avant la bascule': [503, 'text/html; charset=utf-8'], ouvert: [404, 'text/html; charset=utf-8'] } as const;
  for (const nom of Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[]) {
    it(`l'envoi de la chaîne, catalogue ${nom}`, async () => {
      const { port } = await monter(CATALOGUES[nom](), bordTemoin());
      const corps = JSON.stringify(resumeTemoin());
      const faux = await envoyer(port, '/api/bord/resume', envoi(FAUSSE, corps));
      const inconnue = await envoyer(port, '/api/bord/inconnue', envoi(FAUSSE, corps));
      expect([faux.statut, faux.entetes['content-type']]).toEqual(ATTENDU[nom]);
      expect(forme(faux)).toEqual(forme(inconnue));
      expect(faux.entetes.connection).toBe('close');
      // Aucune clé, ou une autre méthode : la même réponse, avant la méthode et le corps.
      expect(forme(await envoyer(port, '/api/bord/resume', { methode: 'GET' }))).toEqual(forme(inconnue));
    });

    it(`le clic de l'éditeur, catalogue ${nom}`, async () => {
      const { port } = await monter(CATALOGUES[nom](), bordTemoin());
      const faux = await envoyer(port, '/bord/action', clic(port, FAUSSE));
      const inconnue = await envoyer(port, '/bord/action/autre', clic(port, FAUSSE));
      expect([faux.statut, faux.entetes['content-type']]).toEqual(ATTENDU[nom]);
      expect(forme(faux)).toEqual(forme(inconnue));
      expect(faux.entetes.connection).toBe('close');
      expect(forme(await envoyer(port, '/bord/action', { methode: 'GET' }))).toEqual(forme(inconnue));
    });
  }

  it('l\'ouvert rend la page 404 du site', async () => {
    const { port } = await monter(CATALOGUES.ouvert(), bordTemoin());
    expect((await envoyer(port, '/bord/action', clic(port, FAUSSE))).texte).toBe('page 404 du site');
  });
});

describe('la bonne clé atteint le gestionnaire, avant la bascule comme après', () => {
  for (const nom of Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[]) {
    it(`catalogue ${nom}`, async () => {
      const { port, vus } = await monter(CATALOGUES[nom](), bordTemoin());
      const mauvais = await envoyer(port, '/api/bord/resume', envoi(CLE, 'pas du json'));
      expect([mauvais.statut, JSON.parse(mauvais.texte)]).toEqual([400, { erreur: 'json illisible' }]);
      const bon = await envoyer(port, '/api/bord/resume', envoi(CLE, JSON.stringify(resumeTemoin())));
      expect([bon.statut, JSON.parse(bon.texte)]).toMatchObject([200, { ok: true, actions: [], total: 0 }]);
      expect(existsSync(join(dernier, 'tools/output/bord-site/resume.json'))).toBe(true);
      // Le clic : la requête (avec son `?`) arrive au gestionnaire, qui juge l'identifiant mal formé.
      for (const adresse of ['/bord/action', '/bord/action?x=1']) {
        const c = await envoyer(port, adresse, clic(port, CLE));
        expect([adresse, c.statut, c.texte]).toEqual([adresse, 400, 'Identifiant invalide.']);
      }
      expect((await envoyer(port, '/api/bord/resume?x=1', { methode: 'GET', entetes: { 'X-Reco-Cle': CLE } })).statut).toBe(405);
      expect(vus).toEqual([]);
    });
  }
});

describe('les adresses voisines vont à Astro ; l\'égalité est exacte sur le chemin', () => {
  it('catalogue ouvert : ni préfixe ni suffixe ne prend le gestionnaire', async () => {
    const { port, vus } = await monter(CATALOGUES.ouvert(), bordTemoin());
    const voisines = ['/api/bord', '/api/bord/resumex', '/api/bord/resume/x', '/api/bordx', '/bord', '/bord/action/autre', '/bord/actionx'];
    for (const chemin of voisines) {
      const r = await envoyer(port, chemin, { ...envoi(CLE, JSON.stringify(resumeTemoin())), methode: 'POST' });
      expect([chemin, r.texte.includes('"ok":true')]).toEqual([chemin, false]);
    }
    expect(vus.filter((u) => u !== '/404')).toEqual(voisines);
    expect(existsSync(join(dernier, 'tools'))).toBe(false);
  });

  it('BV-3 : les six adresses des pages /bord atteignent Astro avant la bascule, avec ou sans barre ; /bord/x reçoit le 503 (puis la page, une fois ouvert)', async () => {
    const adresses = ['/bord', '/bord/audience', '/bord/a-faire', '/bord/episode', '/bord/coulisses', '/bord/marche'];
    for (const nom of Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[]) {
      const { port } = await monter(CATALOGUES[nom](), bordTemoin());
      for (const a of adresses.flatMap((x) => [x, `${x}/`, `${x}?cle=x`])) {
        const r = await envoyer(port, a, { methode: 'GET' });
        expect([nom, a, r.statut, r.texte]).toEqual([nom, a, 200, `astro ${a}`]);
      }
      const voisine = await envoyer(port, '/bord/x', { methode: 'GET' });
      expect([nom, voisine.statut]).toEqual([nom, nom === 'ouvert' ? 200 : 503]);
      expect((await envoyer(port, '/bordeaux', { methode: 'GET' })).statut).toBe(nom === 'ouvert' ? 200 : 503);
    }
  });

  it('GET /api/bord (hors catalogue) atteint Astro, avant la bascule aussi', async () => {
    for (const nom of Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[]) {
      const { port } = await monter(CATALOGUES[nom](), bordTemoin());
      const r = await envoyer(port, '/api/bord', { methode: 'GET' });
      expect([nom, r.statut, r.texte]).toEqual([nom, 200, 'astro /api/bord']);
    }
  });
});

describe('le gestionnaire par défaut : un par processus, une fenêtre d\'envoi pour tous', () => {
  it('deux serveurs sans `bord` partagent les 6 envois par minute ; un `bord` injecté a la sienne', async () => {
    vi.stubEnv('RECO_AUDIENCE_KEY', CLE);
    const a = await monter(CATALOGUES.ouvert());
    const b = await monter(CATALOGUES.ouvert());
    const statuts: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      // Un corps qui n'est pas du JSON : 400 après la limite, rien n'est écrit.
      statuts.push((await envoyer(i % 2 ? a.port : b.port, '/api/bord/resume', envoi(CLE, 'x'))).statut);
    }
    expect(statuts).toEqual([400, 400, 400, 400, 400, 400, 429]);
    const c = await monter(CATALOGUES.ouvert(), bordTemoin());
    expect((await envoyer(c.port, '/api/bord/resume', envoi(CLE, 'x'))).statut).toBe(400);
  });
});
