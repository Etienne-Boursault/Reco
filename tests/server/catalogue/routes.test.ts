/**
 * `/.well-known/reco-publication` et le `buildId` (plan PR-04 § 5.11 et
 * § 7.3 : LEC-16 ; PR04-D16, PR04-D41 ; `03` § 3.1) : 200 `no-store`, les cinq
 * clés seules, avec ou sans instantané, en démarrage ; 503 sans `source` quand
 * la configuration est fausse ; 405 hors de `GET` et `HEAD`.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { construireInstantane } from '../../../src/server/catalogue/instantane.ts';
import type { Origine } from '../../../src/server/catalogue/instantane.ts';
import { buildIdDe, estCheminPublication, repondreOctets } from '../../../src/server/catalogue/routes.mjs';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { lignes, SRC } from '../../catalog/lignesFixture.ts';
import { demander, demarrer } from '../_client.ts';

const dossiers: string[] = [];
let arreterCourant: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (arreterCourant) await arreterCourant();
  arreterCourant = null;
});
afterAll(() => { for (const d of dossiers) rmSync(d, { recursive: true, force: true }); });

const l = lignes();
const instantane = (origine: Origine, numero: number) => {
  const c = construireInstantane(origine, { source: SRC, numero, empreinte: empreinte(l) }, { lignes: lignes(), empreinte: empreinte(l) });
  if (c.statut !== 'construit') throw new Error('fixture refusée');
  return c.instantane;
};
const service = (i: unknown, etat: string, source = 'base') => ({
  capture: () => ({ courant: i, precedent: null }), etat: () => ({ etat, causes: [] }), enDemarrage: () => false,
  publicationVide: () => ({ numero: 0, empreinte: empreinte({}), source }),
});
async function publication(catalogue: unknown, methode = 'GET') {
  const astro = (_q: unknown, res: { writeHead: (s: number) => void; end: () => void }) => { res.writeHead(299); res.end(); };
  const { port, arreter } = await demarrer(creerServeur(astro, tmpdir(), () => () => undefined, catalogue));
  arreterCourant = arreter;
  return demander(port, '/.well-known/reco-publication?x=1', { methode });
}

describe('LEC-16 : /.well-known/reco-publication', () => {
  it('LEC-16 : avec un instantané, son numéro, son empreinte et son origine ; no-store ; les cinq clés seules', async () => {
    for (const [origine, numero] of [['base', 4], ['copie', 3]] as const) {
      const r = await publication({ service: service(instantane(origine, numero), 'ok'), ferme: false, buildId: '0123456789ab' });
      expect([r.statut, r.entetes['cache-control'], r.entetes['content-type'], r.entetes['retry-after']]).toEqual([200, 'no-store', 'application/json; charset=utf-8', undefined]);
      expect(JSON.parse(r.texte)).toStrictEqual({ numero, empreinte: empreinte(l), source: origine, etat: 'ok', buildId: '0123456789ab' });
      await arreterCourant?.();
      arreterCourant = null;
    }
  });

  it('LEC-16 (PR04-D16) : sans instantané, numéro 0, l’empreinte du catalogue vide, la source configurée, vide ou dégradé', async () => {
    for (const [etat, source] of [['vide', 'base'], ['degrade', 'base']] as const) {
      const r = await publication({ service: service(null, etat, source), ferme: false, buildId: '' });
      expect([r.statut, JSON.parse(r.texte)]).toEqual([200, { numero: 0, empreinte: empreinte({}), source, etat, buildId: '' }]);
      await arreterCourant?.();
      arreterCourant = null;
    }
  });

  it('LEC-16 (PR04-D41) : configuration fausse : 503 no-store, Retry-After 120 (revue 1, F-8), sans source', async () => {
    const r = await publication({ service: null, ferme: false, buildId: '0123456789ab' });
    expect([r.statut, r.entetes['cache-control'], r.entetes['retry-after'], JSON.parse(r.texte)]).toEqual([503, 'no-store', '120', { etat: 'degrade', erreur: 'configuration' }]);
  });

  it('LEC-16 (PR04-D41) : POST reçoit 405 avec Allow, jamais Astro ; HEAD, les en-têtes sans corps', async () => {
    const r = await publication({ service: service(null, 'vide'), ferme: false, buildId: '' }, 'POST');
    expect([r.statut, r.entetes.allow, r.entetes['cache-control']]).toEqual([405, 'GET, HEAD', 'no-store']);
    await arreterCourant?.();
    arreterCourant = null;
    const h = await publication({ service: service(null, 'vide'), ferme: false, buildId: '' }, 'HEAD');
    expect([h.statut, h.brut.length, Number(h.entetes['content-length']) > 0]).toEqual([200, 0, true]);
  });

  it('le chemin seul compte, chaîne de requête comprise ; un autre chemin n’est pas la route', () => {
    expect([estCheminPublication('/.well-known/reco-publication'), estCheminPublication('/.well-known/reco-publication?a'),
      estCheminPublication('/.well-known/reco-publication/'), estCheminPublication('/.well-known/reco-registry.json')]).toEqual([true, true, false, false]);
  });
});

/** Sans base de test (la CI de GitHub), les tests de la route `export` sont sautés : ceux-ci gardent la fonction. */
describe('PR07-D108 : repondreOctets, la réponse de l’export', () => {
  const OCTETS = Buffer.from([0x1f, 0x8b, 0x00, 0xff, 0x0a, 0x80]);
  const servir = async (entetes?: Record<string, string>) => {
    const { port, arreter } = await demarrer(createServer((_q, res) => repondreOctets(res, 200, OCTETS, entetes)));
    arreterCourant = arreter;
    return demander(port, '/');
  };

  it('les octets tels quels, leur longueur, no-store, les en-têtes donnés, et aucun Content-Encoding', async () => {
    const r = await servir({ 'Content-Type': 'application/gzip', 'X-Reco-Numero': '3' });
    expect([...r.brut]).toEqual([0x1f, 0x8b, 0x00, 0xff, 0x0a, 0x80]);
    expect([r.statut, r.entetes['content-length'], r.entetes['cache-control'], r.entetes['content-type'], r.entetes['x-reco-numero'], r.entetes['content-encoding']])
      .toEqual([200, '6', 'no-store', 'application/gzip', '3', undefined]);
  });

  it('sans en-têtes donnés, la longueur et no-store restent', async () => {
    const r = await servir();
    expect([r.statut, r.entetes['content-length'], r.entetes['cache-control'], r.entetes['content-type']]).toEqual([200, '6', 'no-store', undefined]);
  });
});

describe('LEC-16 (PR04-D41) : le buildId', () => {
  const ecrire = (contenu: string): string => {
    const d = mkdtempSync(join(tmpdir(), 'build-id-'));
    dossiers.push(d);
    writeFileSync(join(d, 'version.txt'), contenu);
    return d;
  };

  it('LEC-16 : les 12 premiers caractères de version.txt, s’ils sont 12 hexadécimaux minuscules', () => {
    const journal: string[] = [];
    expect(buildIdDe(ecrire('0123456789abcdef0123456789abcdef01234567\n'), { journal: (m: string) => journal.push(m) })).toBe('0123456789ab');
    expect(journal).toEqual([]);
  });

  it('LEC-16 : absent, ou mal formé (majuscules, trop court) : texte vide, et une ligne de journal', () => {
    const journal: string[] = [];
    const j = { journal: (m: string) => journal.push(m) };
    expect([buildIdDe(join(tmpdir(), 'absent-de-partout'), j), buildIdDe(ecrire('0123456789ABCDEF'), j), buildIdDe(ecrire('01234'), j)]).toEqual(['', '', '']);
    expect(journal).toEqual([
      '[catalogue] buildId vide : version.txt ne se lit pas (ENOENT)',
      '[catalogue] buildId vide : version.txt ne commence pas par 12 hexadécimaux minuscules',
      '[catalogue] buildId vide : version.txt ne commence pas par 12 hexadécimaux minuscules',
    ]);
  });

  it('une erreur de lecture sans code est nommée « erreur » ; le journal par défaut est console.warn', () => {
    const journal: string[] = [];
    expect(buildIdDe('/x', { lire: () => { throw new Error('sans code'); }, journal: (m: string) => journal.push(m) })).toBe('');
    expect(journal).toEqual(['[catalogue] buildId vide : version.txt ne se lit pas (erreur)']);
    expect(buildIdDe(ecrire('0123456789abcdef'))).toBe('0123456789ab');
  });
});
