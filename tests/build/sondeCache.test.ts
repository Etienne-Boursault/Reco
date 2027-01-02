/**
 * SONDE-1 (plan PR-06 § 9.2, PR06-D43) : `scripts/sonde-cache.mjs` contre le
 * vrai serveur de la V2 (un faux gestionnaire d'Astro, un vrai `buildId`) :
 * vert ; contre un serveur qui retire l'ETag, qui sert le courant pour un `p`
 * inconnu, ou qui rend un `buildId` vide : rouge chaque fois, avec la ligne
 * qui échoue, et un code non nul pour la commande.
 * Une publication pendant la sonde (revue 1 de PR-06b) : rejouée une fois sous
 * le nouveau `p`, verte ; publiée deux fois, rouge pour le courant qui bouge,
 * sans aucun écart de cache compté.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { creerServeur } from '../../src/server/serveur.mjs';
import { conclusion, sonder } from '../../scripts/sonde-cache.mjs';
import { lignes, SRC } from '../catalog/lignesFixture.ts';
import { demarrer } from '../server/_client.ts';

const BUILD = '0123456789ab';
let arreterCourant: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});

/** Un serveur sous la publication 5 ; `publier(n)` y rend courante la publication `n` (mêmes lignes). */
async function monterPubliant(buildId = BUILD, listes?: { capture(): { listes: object; sha256: string } }) {
  const l = lignes();
  const instantane = (numero: number) => {
    const c = construireInstantane('base', { source: SRC, numero, empreinte: empreinte(l) }, { lignes: l });
    if (c.statut !== 'construit') throw new Error('fixture refusée');
    return c.instantane;
  };
  let i = instantane(5);
  const service = {
    source: 'base', capture: () => ({ courant: i, precedent: null }), etat: () => ({ etat: 'ok', causes: [] }), enDemarrage: () => false,
    publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source: 'base' }),
  };
  const astro = (_q: unknown, res: { writeHead: (s: number, e: object) => void; end: (c: string) => void }) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
    res.end('{"docs":[]}');
  };
  const { port, arreter } = await demarrer(creerServeur(astro, tmpdir(), () => () => undefined, { service,listes, ferme: false, buildId }));
  arreterCourant = arreter;
  return { base: `http://127.0.0.1:${port}`, publier: (numero: number) => { i = instantane(numero); } };
}

const monter = async (buildId = BUILD) => (await monterPubliant(buildId)).base;

/** Un client qui publie `numeros[k]` juste après la (k+1)-ième lecture de la publication servie. */
const publiantApres = (publier: (n: number) => void, numeros: number[]) => {
  let lectures = 0;
  return async (u: URL, init?: RequestInit) => {
    const r = await fetch(u, init);
    if (u.pathname === '/.well-known/reco-publication') {
      lectures += 1;
      if (numeros[lectures - 1] !== undefined) publier(numeros[lectures - 1]);
    }
    return r;
  };
};

/** Un faux serveur : la vraie réponse, transformée. */
const transformer = (f: (u: URL, r: Response) => Response) => async (u: URL, init?: RequestInit) => f(u, await fetch(u, init));

describe('SONDE-1 : la sonde du cache', () => {
  it('contre le vrai serveur, avec un buildId : verte, son p composé par pDe', async () => {
    const base = await monter();
    const r = await sonder(base, ['/search.json', '/un/recos-fragment/']);
    expect([r.ok, r.lignes, r.p?.startsWith('5-'), r.p?.endsWith(`.${BUILD}`)]).toEqual([true, [], true, true]);
  });

  const LISTES_SERVIES = { capture: () => ({ listes: {}, sha256: 'c'.repeat(64) }) };

  it('PR-LISTES L-8 : des listes servies : l’ETag sans ?p= porte leur suffixe, sous ?p= non ; verte, B4 rejoue l’ETag reçu', async () => {
    const { base } = await monterPubliant(BUILD, LISTES_SERVIES);
    const r = await sonder(base, ['/search.json']);
    expect([r.ok, r.lignes]).toEqual([true, []]);
    expect((await fetch(`${base}/search.json`)).headers.get('etag')).toMatch(/^W\/"5-[0-9a-f]{8}\.0123456789ab-cccccccc"$/);
  });

  it.each([
    ['un suffixe trop court', (etag: string) => etag.replace(/-c{8}"$/, '-ccccccc"')],
    ['un suffixe trop long', (etag: string) => etag.replace(/"$/, 'c"')],
    ['un suffixe qui n’est pas hexadécimal', (etag: string) => etag.replace(/-c{8}"$/, '-zzzzzzzz"')],
    ['un autre p', (etag: string) => etag.replace('W/"5-', 'W/"4-')],
  ])('PR-LISTES L-8 : sans ?p=, %s : rouge sur B1, et B4 qui le rejoue', async (_nom, abimer) => {
    const { base } = await monterPubliant(BUILD, LISTES_SERVIES);
    const abime = transformer((u, r) => {
      const h = new Headers(r.headers);
      const etag = h.get('etag');
      if (etag !== null && u.search === '') h.set('etag', abimer(etag));
      return new Response(r.status === 304 ? null : r.body, { status: r.status, headers: h });
    });
    const r = await sonder(base, ['/search.json'], { recuperer: abime });
    expect([r.ok, r.lignes.map((l) => l.split(' ')[0])]).toEqual([false, ['CACHE-B1', 'CACHE-B4']]);
  });

  it('PR-LISTES L-8 : sous ?p=, un ETag suffixé : rouge sur B2', async () => {
    const { base } = await monterPubliant(BUILD, LISTES_SERVIES);
    const suffixe = transformer((u, r) => {
      const h = new Headers(r.headers);
      const etag = h.get('etag');
      if (etag !== null && u.search !== '') h.set('etag', etag.replace(/"$/, '-cccccccc"'));
      return new Response(r.status === 304 ? null : r.body, { status: r.status, headers: h });
    });
    const r = await sonder(base, ['/search.json'], { recuperer: suffixe });
    expect(r.lignes.map((l) => l.split(' ')[0])).toEqual(['CACHE-B2']);
  });

  it('un serveur qui retire l’ETag : rouge sur B1 et B2 (le 304 de B4 reste un 304)', async () => {
    const base = await monter();
    const sansEtag = transformer((_u, r) => { const h = new Headers(r.headers); h.delete('etag'); return new Response(r.status === 304 ? null : r.body, { status: r.status, headers: h }); });
    const r = await sonder(base, ['/search.json'], { recuperer: sansEtag });
    expect([r.ok, r.lignes.map((l) => l.split(' ')[0])]).toEqual([false, ['CACHE-B1', 'CACHE-B2']]);
  });

  it('un serveur qui sert le courant pour un p inconnu : rouge sur B6', async () => {
    const base = await monter();
    const courant = transformer((u, r) => (r.status === 410 ? new Response('{"docs":[]}', { status: 200, headers: { 'cache-control': 'public, max-age=31536000, immutable' } }) : r));
    const r = await sonder(base, ['/search.json'], { recuperer: (u: URL, init?: RequestInit) => courant(u, init) });
    expect(r.lignes.map((l) => l.split(' ')[0])).toEqual(['CACHE-B6']);
  });

  it('un buildId vide : rouge, sans jouer le reste ; la commande sort en 1 et écrit la ligne, en 0 sur le vrai serveur, en 2 sans adresse', async () => {
    const vide = await monter('');
    expect(await sonder(vide, ['/search.json'])).toEqual({ ok: false, lignes: ['buildId "" : 12 hexadécimaux attendus (version.txt manque ou est faux au déploiement)'] });
    const lancer = (args: string[]) => new Promise<{ code: number | null; sortie: string }>((ok) => {
      const e = spawn(process.execPath, ['scripts/sonde-cache.mjs', ...args]);
      let sortie = '';
      e.stdout.on('data', (d) => { sortie += d; });
      e.stderr.on('data', (d) => { sortie += d; });
      e.on('exit', (code) => ok({ code, sortie }));
    });
    const rouge = await lancer([vide]);
    expect([rouge.code, rouge.sortie.includes('ÉCHEC buildId "" : 12 hexadécimaux')]).toEqual([1, true]);
    await arreterCourant?.();
    arreterCourant = null;
    const vert = await lancer([await monter()]);
    expect([vert.code, vert.sortie.startsWith('OK : la publication 5-')]).toEqual([0, true]);
    expect((await lancer([])).code).toBe(2);
  });

  it('une publication juste après la première lecture : rejouée sous le nouveau p, verte, sans écart compté', async () => {
    const { base, publier } = await monterPubliant();
    const r = await sonder(base, ['/search.json'], { recuperer: publiantApres(publier, [6]) });
    expect([r.ok, r.lignes, r.p?.startsWith('6-'), r.rejouee?.startsWith('5-')]).toEqual([true, [], true, true]);
    expect(conclusion(r, 1)).toBe(`OK : la publication ${r.p}, 1 adresse(s) (sonde rejouée : la publication ${r.rejouee} a été remplacée pendant la première passe)`);
  });

  it('deux publications pendant la sonde : rouge pour le courant qui a bougé, pas pour un écart de cache', async () => {
    const { base, publier } = await monterPubliant();
    const r = await sonder(base, ['/search.json'], { recuperer: publiantApres(publier, [6, 7]) });
    expect([r.ok, r.bouge, r.lignes.length, r.lignes[0]?.startsWith('le courant a bougé pendant la sonde : 5-'), r.lignes.some((l) => l.startsWith('CACHE-'))]).toEqual([false, true, 1, true, false]);
    expect(r.lignes[0]).toMatch(/ puis 6-.* puis 7-/);
    expect(conclusion(r, 1)).toBe('ROUGE : le courant a bougé pendant la sonde, aucun contrôle de cache jugé ; la relancer');
  });
});
