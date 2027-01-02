/**
 * Tests de `src/server/redirections.mjs` — les 301 des fiches fusionnées.
 *
 * Deux niveaux : le module seul (table, cible, réponse) et le serveur complet
 * avec un faux gestionnaire (le 301 part AVANT Astro). La vraie table (aucune
 * chaîne, aucune adresse mal formée) est une propriété des données :
 * `tests/donnees-reelles/redirections.test.ts` (PR sans données, tranche 6a).
 */
import { afterEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { CACHE_REDIRECTION, REDIRECTIONS_DU_SITE, cibleDe, rediriger } from '../../src/server/redirections.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerServeur } from '../../src/server/serveur.mjs';
import { catalogueOuvert, demander, demarrer } from './_client';

const TABLE = new Map([
  ['/un-bon-moment/oeuvre/perdant', '/un-bon-moment/oeuvre/survivant'],
]);

describe('REDIRECTIONS_DU_SITE', () => {
  it('ne redirige jamais vers une autre redirection', () => {
    for (const vers of REDIRECTIONS_DU_SITE.values()) expect(REDIRECTIONS_DU_SITE.has(vers)).toBe(false);
  });
});

describe('cibleDe', () => {
  it('trouve la cible, avec ou sans barre finale', () => {
    expect(cibleDe(TABLE, '/un-bon-moment/oeuvre/perdant')).toBe('/un-bon-moment/oeuvre/survivant');
    expect(cibleDe(TABLE, '/un-bon-moment/oeuvre/perdant/')).toBe('/un-bon-moment/oeuvre/survivant');
  });

  it('garde la chaîne de requête', () => {
    expect(cibleDe(TABLE, '/un-bon-moment/oeuvre/perdant/?ref=x'))
      .toBe('/un-bon-moment/oeuvre/survivant?ref=x');
  });

  it('ne redirige ni une adresse inconnue, ni la racine, ni avec une table vide', () => {
    expect(cibleDe(TABLE, '/un-bon-moment/oeuvre/autre')).toBeNull();
    expect(cibleDe(TABLE, '/')).toBeNull();
    expect(cibleDe(new Map(), '/un-bon-moment/oeuvre/perdant')).toBeNull();
  });
});

describe('rediriger', () => {
  function fausseReponse() {
    const r: { statut?: number; entetes?: Record<string, unknown>; fini: boolean } = { fini: false };
    return {
      r,
      res: {
        writeHead: (s: number, e: Record<string, unknown>) => { r.statut = s; r.entetes = e; },
        end: () => { r.fini = true; },
      },
    };
  }

  it('garde un 301 une heure au plus (`03` § 8.1 de la V2)', () => {
    // La seule valeur écrite en dur : la changer doit être un choix, pas un accident.
    expect(CACHE_REDIRECTION).toBe('public, max-age=3600');
  });

  it('répond 301 vers le survivant, avec sa durée de cache', () => {
    const { r, res } = fausseReponse();
    expect(rediriger(TABLE, { method: 'GET', url: '/un-bon-moment/oeuvre/perdant' }, res)).toBe(true);
    expect(r).toEqual({
      statut: 301,
      entetes: { Location: '/un-bon-moment/oeuvre/survivant', 'Content-Length': 0, 'Cache-Control': CACHE_REDIRECTION },
      fini: true,
    });
  });

  it('laisse passer un POST et une URL absente', () => {
    const { r, res } = fausseReponse();
    expect(rediriger(TABLE, { method: 'POST', url: '/un-bon-moment/oeuvre/perdant' }, res)).toBe(false);
    expect(rediriger(TABLE, { method: 'HEAD' }, res)).toBe(false);
    expect(r.fini).toBe(false);
  });
});

describe('le serveur redirige avant de chercher la page', () => {
  let arreter: (() => Promise<void>) | null = null;
  afterEach(async () => { await arreter?.(); arreter = null; });

  it('301 sans appeler Astro, puis aiguillage normal pour le reste', async () => {
    const recu: string[] = [];
    const handler = (req: any, res: any) => {
      recu.push(req.url);
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': 2 });
      res.end('ok');
    };
    const serveur = creerServeur(handler, '/nulle-part', null, catalogueOuvert(TABLE));
    const lance = await demarrer(serveur);
    arreter = lance.arreter;

    const redirige = await demander(lance.port, '/un-bon-moment/oeuvre/perdant/');
    expect(redirige.statut).toBe(301);
    expect(redirige.entetes.location).toBe('/un-bon-moment/oeuvre/survivant');
    // Sans durée, un navigateur garde un 301 sans limite : une redirection corrigée ne l'atteindrait jamais.
    expect(redirige.entetes['cache-control']).toBe(CACHE_REDIRECTION);

    const normal = await demander(lance.port, '/un-bon-moment/oeuvre/survivant');
    expect(normal.statut).toBe(200);
    expect(recu).toEqual(['/un-bon-moment/oeuvre/survivant']);
  });
});
