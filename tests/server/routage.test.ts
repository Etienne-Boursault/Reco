/**
 * Le test « Routage » de `05` § 4 (plan PR-05 § 5.3 et § 9.2 : ROU-1 à ROU-8,
 * ROU-10) : l'aiguillage de `traiter` (`src/server/serveur.mjs`) pour un serveur
 * de la V2, avec un faux gestionnaire d'Astro.
 *
 * Le dossier client porte un fichier de chaque sorte : ceux de la liste fermée
 * (`FERMES`), et des fichiers de la V1 aux chemins des pages
 * (`un/films/index.html`, `index.html`, `search.json`, `404.html`…) qu'un
 * serveur de la V2 ne doit jamais servir (`03` § 8.5, L-10).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { estHorsCatalogue } from '../../src/server/catalogue/routes.mjs';
import { avecCharsetHtml, creerServeur, traiter } from '../../src/server/serveur.mjs';
import { specificateursDe } from '../catalog/specificateurs.ts';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { demander, demarrer } from './_client.ts';

const V1 = '<!-- v1-posee -->';
/** Les fichiers de la V1 posés aux chemins des pages, une famille chacun (ROU-2). */
const POSES: Record<string, string> = {
  '/': 'index.html', '/un/films/': 'un/films/index.html', '/un/oeuvre/a/': 'un/oeuvre/a/index.html', '/search.json': 'search.json',
  '/og/un/oeuvre/a.png': 'og/un/oeuvre/a.png', '/.well-known/reco-registry.json': '.well-known/reco-registry.json', '/404.html': '404.html',
  '/un/oeuvre/vieille/': 'un/oeuvre/vieille/index.html',
};
/** Un fichier de chaque sorte que le build pose : son type et son cache, écrits en dur. */
const DUREE_HACHE = 'public, max-age=31536000, immutable';
const A_REVALIDER = 'public, max-age=0, must-revalidate';
const FERMES: [string, string, string][] = [
  ['_astro/police.abc123.woff2', 'font/woff2', DUREE_HACHE],
  ['icons/a.png', 'image/png', A_REVALIDER],
  ['favicon.svg', 'image/svg+xml', A_REVALIDER],
  ['robots.txt', 'text/plain; charset=utf-8', A_REVALIDER],
];
let racine: string;
let arreterCourant: (() => Promise<void>) | null = null;
beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), 'reco-routage-'));
  for (const f of [...Object.values(POSES), ...FERMES.map(([f]) => f)]) {
    mkdirSync(dirname(join(racine, f)), { recursive: true });
    writeFileSync(join(racine, f), Object.values(POSES).includes(f) ? V1 : `fichier ${f}`);
  }
});
afterAll(() => rmSync(racine, { recursive: true, force: true }));
afterEach(async () => {
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});

const instantane = (): Instantane => {
  const l = lignes();
  const c = construireInstantane('base', { source: SRC, numero: 3, empreinte: empreinte(l) }, { lignes: l });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};
const fauxService = (i: Instantane | null, demarrage = false) => ({
  source: 'base', capture: vi.fn(() => ({ courant: i, precedent: null })), etat: () => ({ etat: i ? 'ok' : 'degrade', causes: [] }), enDemarrage: () => demarrage,
  publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
});

interface Vu { url: string; locals: unknown }
/**
 * Le faux Astro : `/a/b/c/d` n'a pas de route (il passe la main) ; `/404` rend
 * la page 404 ; tout le reste rend une page, en `text/html` nu, comme Astro.
 */
function astro(vus: Vu[], sansPage404 = false) {
  return (req: { url: string }, res: { writeHead: (s: number, e: object) => void; end: (c?: string) => void }, suivant: () => void, locals: unknown) => {
    vus.push({ url: req.url, locals });
    if (req.url.startsWith('/a/b/c/d') || (sansPage404 && req.url === '/404')) return suivant();
    const page404 = req.url === '/404';
    res.writeHead(page404 ? 404 : 200, { 'Content-Type': 'text/html', 'X-Origine': page404 ? 'astro-404' : 'astro' });
    res.end(page404 ? 'page 404 du site' : `astro ${req.url}`);
  };
}
async function monter(catalogue: unknown, o: { sansPage404?: boolean } = {}) {
  const vus: Vu[] = [];
  const { port, arreter } = await demarrer(creerServeur(astro(vus, o.sansPage404), racine, () => () => undefined, catalogue));
  arreterCourant = arreter;
  return { port, vus };
}

/** Ce qu'une réponse est, par sa source : la publication, un 301, un 503, un fichier, une page d'Astro, sa page 404. */
function nature(r: { statut: number; entetes: Record<string, unknown> }): string {
  if (r.statut === 301) return '301';
  if (r.statut === 503) return '503';
  const origine = r.entetes['x-origine'];
  if (typeof origine === 'string') return origine;
  if (String(r.entetes['content-type']).startsWith('application/json')) return `publication-${r.statut}`;
  return `fichier-${r.statut}`;
}

const ETATS = {
  ouvert: () => ({ service: fauxService(instantane()), ferme: false, buildId: '' }),
  ferme: () => ({ service: fauxService(instantane()), ferme: true, buildId: '' }),
  demarrage: () => ({ service: fauxService(null, true), ferme: false, buildId: '' }),
  configuration: () => ({ service: null, ferme: false, buildId: '' }),
  vide: () => ({ service: fauxService(null), ferme: false, buildId: '' }),
} as const;

/** ROU-1 : la table du § 5.3, une case par classe et par état, écrite en dur (F3). */
const TABLE: Record<string, { adresse: string; attendu: Record<keyof typeof ETATS, string> }> = {
  publication: { adresse: '/.well-known/reco-publication', attendu: { ouvert: 'publication-200', ferme: 'publication-200', demarrage: 'publication-200', configuration: '503', vide: 'publication-200' } },
  redirection: { adresse: '/un/oeuvre/vieille', attendu: { ouvert: '301', ferme: '503', demarrage: '503', configuration: '503', vide: '503' } },
  'redirection du site (décision « A » du 2026-12-13)': { adresse: '/nous-contacter', attendu: { ouvert: '301', ferme: '503', demarrage: '503', configuration: '503', vide: '503' } },
  'liste fermée présente': { adresse: '/icons/a.png', attendu: { ouvert: 'fichier-200', ferme: 'fichier-200', demarrage: 'fichier-200', configuration: 'fichier-200', vide: 'fichier-200' } },
  'liste fermée absente': { adresse: '/icons/absent.png', attendu: { ouvert: 'astro', ferme: '503', demarrage: '503', configuration: '503', vide: '503' } },
  'hors catalogue': { adresse: '/api/click', attendu: { ouvert: 'astro', ferme: 'astro', demarrage: 'astro', configuration: 'astro', vide: 'astro' } },
  'page, un fichier de la V1 posé': { adresse: '/un/films/', attendu: { ouvert: 'astro', ferme: '503', demarrage: '503', configuration: '503', vide: '503' } },
  'sans route': { adresse: '/a/b/c/d', attendu: { ouvert: 'astro-404', ferme: '503', demarrage: '503', configuration: '503', vide: '503' } },
};
/** PR-06b (rang 5 bis, après le 503) : catalogue ouvert, `?p=x` sur ce qui va au rendu du catalogue reçoit le 400 ; le reste ne change pas. */
const AVEC_P_X = new Set(['liste fermée absente', 'page, un fichier de la V1 posé', 'sans route']);

describe('ROU-1 : la table de traiter, chaque classe dans chaque état, en GET et en HEAD, avec et sans ?p=', () => {
  for (const etat of Object.keys(ETATS) as (keyof typeof ETATS)[]) {
    it(`état ${etat}`, async () => {
      const { port } = await monter(ETATS[etat]());
      const vus: string[] = [];
      const attendus: string[] = [];
      for (const [classe, { adresse, attendu }] of Object.entries(TABLE)) {
        for (const methode of ['GET', 'HEAD']) {
          for (const suffixe of ['', '?p=x']) {
            vus.push(`${classe} ${methode}${suffixe} : ${nature(await demander(port, `${adresse}${suffixe}`, { methode }))}`);
            attendus.push(`${classe} ${methode}${suffixe} : ${suffixe !== '' && etat === 'ouvert' && AVEC_P_X.has(classe) ? 'publication-400' : attendu[etat]}`);
          }
        }
      }
      expect(vus).toEqual(attendus);
    });
  }
});

describe('ROU-2, ROU-3, ROU-3b, ROU-4, ROU-5 : les fichiers, la redirection, le 404', () => {
  it('ROU-2 : un fichier de la V1 au chemin d’une page, pour chaque famille : la réponse vient du gestionnaire, jamais du fichier', async () => {
    const { port } = await monter(ETATS.ouvert());
    for (const adresse of Object.keys(POSES).filter((a) => a !== '/un/oeuvre/vieille/')) {
      const r = await demander(port, adresse);
      expect([adresse, r.statut, r.texte.includes(V1)]).toEqual([adresse, 200, false]);
    }
  });

  it('ROU-3 : un fichier haché, une icône, favicon et robots.txt se servent depuis le disque, avec leur type et leur cache, catalogue ouvert ou fermé', async () => {
    for (const etat of ['ouvert', 'ferme'] as const) {
      const { port } = await monter(ETATS[etat]());
      for (const [f, type, cache] of FERMES) {
        const r = await demander(port, `/${f}`);
        expect([r.statut, r.texte, r.entetes['content-type'], r.entetes['cache-control']]).toEqual([200, `fichier ${f}`, type, cache]);
      }
      await arreterCourant?.();
      arreterCourant = null;
    }
  });

  it('ROU-3b (PR05-D37) : /icons/%2e%2e/un/films/ passe le préfixe brut, se résout sur la page : la réponse vient du gestionnaire', async () => {
    const { port, vus } = await monter(ETATS.ouvert());
    const r = await demander(port, '/icons/%2e%2e/un/films/');
    expect([r.statut, r.texte.includes(V1)]).toEqual([200, false]);
    expect(vus.map((v) => v.url)).toEqual(['/icons/%2e%2e/un/films/']);
  });

  it('ROU-4 : catalogue ouvert, la redirection de l’instantané passe avant un fichier posé et avant la page', async () => {
    const { port, vus } = await monter(ETATS.ouvert());
    const r = await demander(port, '/un/oeuvre/vieille/');
    expect([r.statut, r.entetes.location]).toEqual([301, '/un/oeuvre/a']);
    expect(vus).toEqual([]);
  });

  it('ROU-4 bis (décision « A » du 2026-12-13) : /contactez-nous et /nous-contacter mènent à /contact', async () => {
    const { port, vus } = await monter(ETATS.ouvert());
    for (const adresse of ['/contactez-nous', '/contactez-nous/', '/nous-contacter', '/nous-contacter/']) {
      const r = await demander(port, adresse);
      expect([adresse, r.statut, r.entetes.location]).toEqual([adresse, 301, '/contact']);
    }
    expect(vus).toEqual([]);
  });

  it('ROU-5 (PR05-D7, D38) : sans route,le gestionnaire est rappelé sur /404 avec les mêmes locals ; 404.html n’est jamais lu', async () => {
    const etat = ETATS.ouvert();
    const { port, vus } = await monter(etat);
    const r = await demander(port, '/a/b/c/d?x=1');
    expect([r.statut, r.texte, r.entetes['content-type']]).toEqual([404, 'page 404 du site', 'text/html; charset=utf-8']);
    expect(vus.map((v) => v.url)).toEqual(['/a/b/c/d?x=1', '/404']);
    expect(vus[1].locals).toBe(vus[0].locals);
    const i = etat.service.capture.mock.results[0].value.courant as Instantane;
    expect(vus[0].locals).toEqual({ catalogue: i, publication: `3-${i.empreinte.slice(0, 8)}.` });
  });

  it('ROU-5 : sans page 404 non plus, le texte brut, jamais 404.html', async () => {
    const { port } = await monter(ETATS.ouvert(), { sansPage404: true });
    const r = await demander(port, '/a/b/c/d');
    expect([r.statut, r.texte, r.entetes['content-type']]).toEqual([404, 'Page introuvable', 'text/plain; charset=utf-8']);
  });
});

describe('les méthodes et une requête sans adresse', () => {
  it('un POST vers un fichier de la liste fermée va au gestionnaire, jamais au disque (seuls GET et HEAD se servent depuis le disque)', async () => {
    const { port, vus } = await monter(ETATS.ouvert());
    expect(nature(await demander(port, '/icons/a.png', { methode: 'POST' }))).toBe('astro');
    expect(vus.map((v) => v.url)).toEqual(['/icons/a.png']);
  });

  it('une requête sans adresse est traitée comme /', () => {
    const vus: Vu[] = [];
    const res = { writeHead: () => undefined, end: () => undefined, getHeader: () => undefined, setHeader: () => undefined, on: () => undefined };
    const gestionnaire = (req: { url?: string }) => { vus.push({ url: String(req.url), locals: undefined }); };
    traiter(gestionnaire, racine, { method: 'POST', headers: {} } as never, res as never, null, ETATS.ouvert());
    expect(vus.map((v) => v.url)).toEqual(['undefined']);
  });
});

describe('ROU-7 (PR05-D11, BV-3) : les routes hors catalogue', () => {
  it('passent le 503 : /api/click, /api/captcha, /audience, /api/bord, avec ou sans barre ; /api/report et un voisin non', () => {
    for (const oui of ['/api/click', '/api/captcha?x=1', '/audience', '/audience/', '/api/bord', '/api/bord/']) expect(estHorsCatalogue(oui), oui).toBe(true);
    for (const non of ['/api/report', '/api/clicks', '/audience/x', '/api/click/x', '/', '/api', '/api/bord/resume', '/api/bordx', '/bord/action']) expect(estHorsCatalogue(non), non).toBe(false);
  });

  // Écrites en dur (F6) : la liste de `routes.mjs` vient d'`onglets.mjs`, la recopier ici ne prouverait rien.
  const BORD_HORS_CATALOGUE: [string, string][] = [
    ['/bord', 'Q8 A : l’onglet Général répond avant la bascule, il lit le résumé gardé, pas le catalogue'],
    ['/bord/audience', 'Q8 A : l’onglet Audience, même raison'],
    ['/bord/a-faire', 'Q8 A : l’onglet À faire, même raison'],
    ['/bord/episode', 'Q8 A : l’onglet Épisode, même raison'],
    ['/bord/coulisses', 'Q8 A : l’onglet Coulisses, même raison'],
    ['/bord/marche', 'Q2 A : l’ancienne adresse de la V1 redirige vers /bord/coulisses, sans passer par le 503'],
  ];

  it('BV-3 : les six adresses du tableau de bord, avec ou sans barre finale ou chaîne de requête', () => {
    expect(BORD_HORS_CATALOGUE).toHaveLength(6);
    for (const [adresse, raison] of BORD_HORS_CATALOGUE) {
      for (const oui of [adresse, `${adresse}/`, `${adresse}?cle=x`]) expect(estHorsCatalogue(oui), `${oui} (${raison})`).toBe(true);
    }
  });

  it('BV-3 : un voisin des six reste sous le 503 : jamais un préfixe (/bord/x, /bord/a-faire/x, /bordeaux, /bord/action/x)', () => {
    for (const non of ['/bord/x', '/bord/a-faire/x', '/bord/marche/x', '/bordeaux', '/bord/action/x', '/bord/audiencex']) expect(estHorsCatalogue(non), non).toBe(false);
  });

  it('catalogue fermé : /api/captcha, /audience et /api/bord vont au gestionnaire ; /api/report reçoit le 503', async () => {
    const { port } = await monter(ETATS.ferme());
    expect(nature(await demander(port, '/api/captcha'))).toBe('astro');
    expect(nature(await demander(port, '/audience'))).toBe('astro');
    expect(nature(await demander(port, '/api/bord'))).toBe('astro');
    // BV-3, T12 (Q8 A, Q2 A) : le tableau de bord et l'ancienne adresse répondent avant la bascule ; `/bord/x` reste sous le 503.
    for (const bord of ['/bord', '/bord/coulisses', '/bord/marche']) expect(nature(await demander(port, bord)), bord).toBe('astro');
    expect(nature(await demander(port, '/bord/x'))).toBe('503');
    expect(nature(await demander(port, '/api/report'))).toBe('503');
  });

  it('le graphe des imports de chacune, à travers .astro, .ts, .js et .mjs, n’atteint pas le lecteur du catalogue', () => {
    const RACINE = resolve(process.cwd());
    const resoudre = (de: string, s: string): string | null => {
      if (!s.startsWith('.')) return null;
      const base = resolve(dirname(de), s);
      for (const c of [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}.mjs`, `${base}.js`, join(base, 'index.ts')]) if (existsSync(c) && statSync(c).isFile()) return c; // `../../i18n` est un dossier : on lit son `index.ts` (BV-3, T12)
      throw new Error(`import introuvable : ${s} depuis ${de}`);
    };
    for (const entree of ['src/pages/api/click.ts', 'src/pages/api/captcha.ts', 'src/routes/audience.astro', 'src/routes/api-bord.ts', 'src/routes/bord/[...onglet].astro']) {
      const vus = new Set<string>();
      const modules = new Set<string>();
      const aVoir = [join(RACINE, entree)];
      while (aVoir.length > 0) {
        const f = aVoir.pop() as string;
        if (vus.has(f)) continue;
        vus.add(f);
        for (const s of specificateursDe(readFileSync(f, 'utf8'))) {
          const cible = resoudre(f, s);
          if (cible !== null) aVoir.push(cible);
          else modules.add(s);
        }
      }
      const atteints = [...vus].map((f) => f.slice(RACINE.length + 1).split('\\').join('/'));
      // BV-3 (R-3, Q8 A) : `getCollection` vient d'`astro:content`, un spécificateur non relatif que le graphe sautait ; c'est la lecture du catalogue que ces routes écartent.
      expect([...modules].filter((s) => s === 'astro:content'), entree).toEqual([]);
      expect(atteints.filter((f) => f.includes('catalog/reader') || f.includes('layouts/')), entree).toEqual([]);
      expect(atteints.length, entree).toBeGreaterThan(1);
    }
  });
});

describe('ROU-8 (I-1) : une seule capture par requête', () => {
  it('capture() lue une fois, même quand le gestionnaire est rappelé pour le 404 (PR-06b : capture() remplace courant())', async () => {
    const etat = ETATS.ouvert();
    const { port } = await monter(etat);
    await demander(port, '/a/b/c/d');
    await demander(port, '/un/films/');
    expect(etat.service.capture).toHaveBeenCalledTimes(2);
  });
});

describe('ROU-10 (PR05-D29) : le charset d’un HTML nu', () => {
  /** Une fausse réponse : `writeHead` note ce qu'il reçoit. */
  function fausseReponse(poses: Record<string, string> = {}) {
    const recu: unknown[][] = [];
    const entetes: Record<string, string> = { ...poses };
    const res = {
      writeHead: (...args: unknown[]) => { recu.push(args); },
      getHeader: (n: string) => entetes[n.toLowerCase()],
      setHeader: (n: string, v: string) => { entetes[n.toLowerCase()] = v; },
    };
    return { res: avecCharsetHtml(res), recu, entetes };
  }

  it('text/html en argument devient text/html; charset=utf-8, quelle que soit la casse du nom ; avec un message de statut aussi', () => {
    const a = fausseReponse();
    a.res.writeHead(200, { 'content-type': 'text/html', 'x-a': '1' });
    expect(a.recu).toEqual([[200, { 'content-type': 'text/html; charset=utf-8', 'x-a': '1' }]]);
    const b = fausseReponse();
    b.res.writeHead(404, 'Introuvable', [['Content-Type', 'text/html']]);
    expect(b.recu).toEqual([[404, 'Introuvable', { 'Content-Type': 'text/html; charset=utf-8' }]]);
  });

  it('un text/html posé par setHeader est corrigé de même ; application/json et un charset déjà dit passent tels quels', () => {
    const a = fausseReponse({ 'content-type': 'text/html' });
    a.res.writeHead(200);
    expect(a.entetes['content-type']).toBe('text/html; charset=utf-8');
    for (const type of ['application/json', 'text/html; charset=iso-8859-1', 'image/png']) {
      const c = fausseReponse();
      c.res.writeHead(200, { 'Content-Type': type });
      expect(c.recu[0][1]).toEqual({ 'Content-Type': type });
      const d = fausseReponse({ 'content-type': type });
      d.res.writeHead(200);
      expect(d.entetes['content-type']).toBe(type);
    }
  });

  it('dans le serveur, une page d’Astro sort avec son charset', async () => {
    const { port } = await monter(ETATS.ouvert());
    expect((await demander(port, '/un/films/', { entetes: { 'accept-encoding': 'gzip' } })).entetes['content-type']).toBe('text/html; charset=utf-8');
  });
});

describe('BV-1, T18 (plan pr-bord-v2-bv1 § 2) : /api/vue et le clic d’une adresse exclue passent avant traiterV2', () => {
  const MOI = '192.0.2.7';
  const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  /** Un serveur de la V2 dont le signal et l’exclusion sont des doublures qui notent ce qu’elles reçoivent. */
  async function monterAvecDoublures(catalogue: unknown) {
    const vus: Vu[] = [];
    const signaux: string[] = [];
    const mesures: string[] = [];
    const signaler = (req: { method: string; url: string }, res: { writeHead: (s: number) => void; end: () => void }) => {
      signaux.push(`${req.method} ${req.url}`);
      res.writeHead(204);
      res.end();
    };
    const mesurer = (req: { url: string }) => { mesures.push(req.url); return () => undefined; };
    const { port, arreter } = await demarrer(
      creerServeur(astro(vus), racine, mesurer, catalogue, signaler, (ip: string | null) => ip === MOI));
    arreterCourant = arreter;
    return { port, vus, signaux, mesures };
  }

  it('POST /api/vue répond 204 dans chaque état du catalogue, jamais le 503 ; la mesure et Astro ne le voient pas', async () => {
    for (const etat of Object.keys(ETATS) as (keyof typeof ETATS)[]) {
      const { port, vus, signaux, mesures } = await monterAvecDoublures(ETATS[etat]());
      const r = await demander(port, '/api/vue', { methode: 'POST' });
      expect([etat, r.statut, signaux, mesures, vus]).toEqual([etat, 204, ['POST /api/vue'], [], []]);
      // Le reste du site garde son 503 : seul le signal passe avant la bascule.
      if (etat !== 'ouvert') expect([etat, nature(await demander(port, '/un/films/'))]).toEqual([etat, '503']);
      await arreterCourant?.();
      arreterCourant = null;
    }
  });

  it('un clic d’une adresse exclue, catalogue ouvert : le GIF au pixel GET, 204 au POST, et Astro n’est jamais appelé ; une autre adresse atteint Astro', async () => {
    const { port, vus } = await monterAvecDoublures(ETATS.ouvert());
    const pixel = await demander(port, '/api/click?url=x', { entetes: { 'x-forwarded-for': MOI } });
    expect([pixel.statut, pixel.entetes['content-type'], pixel.brut.equals(Buffer.from(GIF, 'base64'))]).toEqual([200, 'image/gif', true]);
    expect((await demander(port, '/api/click', { methode: 'POST', entetes: { 'x-forwarded-for': MOI } })).statut).toBe(204);
    expect(vus).toEqual([]);
    await demander(port, '/api/click', { methode: 'POST', entetes: { 'x-forwarded-for': '192.0.2.8' } });
    expect(vus.map((v) => v.url)).toEqual(['/api/click']);
  });

  it('l’appel de creerServeur du server.mjs racine garde le catalogue en 4e paramètre : signaler et exclut prennent leurs défauts', async () => {
    const source = readFileSync(join(resolve(process.cwd()), 'server.mjs'), 'utf8');
    expect(source).toContain("creerServeur(handler, resolve('./dist/client'), undefined, catalogue)");
    const vus: Vu[] = [];
    const { port, arreter } = await demarrer(creerServeur(astro(vus), racine, () => () => undefined, ETATS.ferme()));
    arreterCourant = arreter;
    expect(nature(await demander(port, '/un/films/'))).toBe('503');
    // Le vrai signal, sans Origin : 403, ni le 503 du catalogue fermé ni Astro.
    expect((await demander(port, '/api/vue', { methode: 'POST' })).statut).toBe(403);
    expect(vus).toEqual([]);
  });
});
