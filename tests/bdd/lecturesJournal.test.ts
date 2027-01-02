/**
 * `journal` et `export` sur la base de test, et les trois lectures par la
 * route (plan PR-07 § 4.4.2, § 4.4.3, § 5.4 et § 19.5 : JOURNAL-1, EXPORT-1,
 * FORME-2 ; PR07-D53, D97, D99, D107, D108). Les coupes fines de `journal` et
 * l'export dont l'empreinte ne correspond pas : `lectures.test.ts`.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte, octetsExport } from '../../src/lib/catalog/empreinte.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireJournal } from '../../src/server/publication/lectures.ts';
import type { JournalLu } from '../../src/server/publication/lectures.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { enveloppe, scellee, VENUS, VIDE } from '../server/publication/aidesGuichet.ts';
import { instantaneDe } from '../server/publication/aidesLectures.ts';
import { enClair, envoyer, envoyerBrut, servir } from '../server/publication/aidesRoutes.ts';
import type { BancRoutes } from '../server/publication/aidesRoutes.ts';
import { banc, complet, iso, L, lot, point, publier, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

describe.runIf(BASE)('journal et export sur la base de test (PR07-D107, D108)', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  let r: BancRoutes | undefined;
  const lire = (depuis: number, borne?: number): Promise<JournalLu> => lireJournal({ base, source: SRC, journal: b.ctx.journal }, depuis, { borne }) as Promise<JournalLu>;
  /** `n` publications posées à la main, numéros 1 à n, chacune de `octets` octets de contenu. */
  const poser = (n: number, octets: number): Promise<unknown> => avecConnexion(base, (s) => {
    const lignes = Array.from({ length: n }, (_, i) => [
      SRC, i + 1, 'lot', 'publication', i, 'a'.repeat(64), 'b'.repeat(64), VENUS, `E${String(i + 1).padStart(20, 'x')}A`, null,
      '2026-11-17 12:00:00.000', '2026-11-17 12:00:01.000', 1, 0, 0, octets, Buffer.alloc(octets, i + 1),
    ]);
    return s.requete('INSERT INTO publications (source_id, numero, type, motif, base_numero, base_empreinte, empreinte, cle_id, envoi_id, approbation_id, '
      + `emis_le, recu_le, ajouts, modifications, retraits, octets, contenu) VALUES ${lignes.map(() => `(${Array(17).fill('?').join(', ')})`).join(', ')}`, lignes.flat());
  });
  const numeros = (j: JournalLu): [number[], boolean] => [j.publications.map((p) => p.numero), j.suite];
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await remettre(base, L(0), 41);
    b = banc(base);
  });
  afterEach(async () => {
    await r?.fermer();
    r = undefined;
    b.fermer();
  });

  it('JOURNAL-1 : une publication appliquée, chaque champ ; une remise, sans approbationId ; le contenu est le corps reçu', async () => {
    const { envoi } = await publier(b, lot(L(0), L(1), point(41, L(0))));
    const remise = await publier(b, complet(L(1), 'remise', point(42, L(1)), 43));
    const j = await lire(41);
    const { ajouts, modifications, retraits } = (envoi.corps as unknown as { resume: { ajouts: number; modifications: number; retraits: number } }).resume;
    const resume = { ajouts, modifications, retraits };
    expect(j.publications[0]).toEqual({
      numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), cleId: VENUS, envoiId: envoi.enveloppe.envoiId,
      approbationId: envoi.corps.approbation?.approbationId, emisLe: iso(T0), recuLe: iso(T0), ...resume, contenu: expect.any(String),
    });
    expect(gunzipSync(Buffer.from(j.publications[0].contenu, 'base64')).equals(envoi.octets)).toBe(true);
    expect([j.publications[1].numero, j.publications[1].motif, 'approbationId' in j.publications[1], remise.envoi.enveloppe.envoiId]).toEqual([43, 'remise', false, j.publications[1].envoiId]);
    expect(j.suite).toBe(false);
  });

  it('JOURNAL-1 : depuis 0, 100 et au-delà ; 120 publications : 100 et suite, puis les 20 suivantes ; une seule plus grosse que la borne : rendue seule', async () => {
    await poser(120, 4);
    const tous = Array.from({ length: 120 }, (_, i) => i + 1);
    expect(numeros(await lire(0))).toEqual([tous.slice(0, 100), true]);
    expect(numeros(await lire(100))).toEqual([tous.slice(100), false]);
    expect(numeros(await lire(119))).toEqual([[120], false]);
    expect(numeros(await lire(120))).toEqual([[], false]);
    const j = await lire(1, 3);
    expect([numeros(j), Buffer.from(j.publications[0].contenu, 'base64').toString('hex')]).toEqual([[[2], true], '02020202']);
  });

  it('EXPORT-1 : l’export de l’instantané servi (L(1), n° 42, sur une base à L(0), n° 41), jamais de la base, ses en-têtes, sans Content-Encoding ; les donnees de la base modifiées sans rechargement ne le changent pas ; sans instantané : 503', async () => {
    r = await servir(base);
    const requete = async (): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> => enClair(scellee('export'));
    const sans = await envoyer(r.port, '/api/_publication/export', await requete());
    expect([sans.statut, sans.corps.erreur, sans.entetes['retry-after']]).toEqual([503, 'rien-a-servir', undefined]);
    // Revue 1 de 07-4, R-4 : l'instantané servi diffère de la base dans ce qui s'exporte (les donnees), pas seulement dans son numéro.
    r.ctx.service.courant = () => instantaneDe(L(1), 42);
    const x = await envoyerBrut(r.port, '/api/_publication/export', await requete());
    const brut = gunzipSync(x.octets);
    const E1 = empreinte(L(1));
    expect([E1 === empreinte(L(0)), octetsExport(L(1)).equals(octetsExport(L(0)))]).toEqual([false, false]);
    expect([x.statut, x.entetes['content-type'], x.entetes['x-reco-numero'], x.entetes['x-reco-empreinte'], x.entetes['content-encoding'], x.entetes['cache-control'], x.entetes['content-length']])
      .toEqual([200, 'application/gzip', '42', E1, undefined, 'no-store', String(x.octets.length)]);
    expect([brut.equals(octetsExport(L(1))), createHash('sha256').update(brut).digest('hex')]).toEqual([true, E1]);
    await avecConnexion(base, (s) => s.requete("UPDATE oeuvres SET donnees = JSON_SET(donnees, '$.titre', 'Autre') WHERE source_id = ?", [SRC]));
    expect((await envoyerBrut(r.port, '/api/_publication/export', await requete())).octets.equals(x.octets)).toBe(true);
    await Promise.all(r.traites);
    expect((r.ctx.envois as unknown as { lignes: { action: string; issue: string; motif: string }[] }).lignes.map((l) => `${l.action} ${l.issue} ${l.motif}`))
      .toEqual(['export refus rien-a-servir', 'export ok lu', 'export ok lu']);
  });

  it('FORME-2 (D53) : pour etat, journal et export, un octet : 400 corps-forme et Connection: close ; un corps vide en gzip : 400 ; l’appel juste : 200', async () => {
    r = await servir(base);
    r.ctx.service.courant = () => instantaneDe(L(0), 41);
    const vus: unknown[] = [];
    for (const action of ['etat', 'journal', 'export']) {
      const chemin = `/api/_publication/${action}`;
      const octet = await envoyer(r.port, chemin, await enClair(scellee(action, { corps: Buffer.from('x') })));
      const gz = await envoyer(r.port, chemin, await enClair(scellee(action, { env: enveloppe(action, Buffer.alloc(0), { corps: { octets: 0, sha256: VIDE, encodage: 'gzip' } }) })));
      const juste = await envoyerBrut(r.port, chemin, await enClair(scellee(action)));
      vus.push([action, octet.statut, octet.corps.erreur, octet.entetes.connection, gz.statut, gz.corps.erreur, juste.statut]);
    }
    expect(vus).toEqual(['etat', 'journal', 'export'].map((a) => [a, 400, 'corps-forme', 'close', 400, 'corps-forme', 200]));
  });
});
