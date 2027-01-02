/**
 * Le lancement de la publication avec le service (`src/server/lancement.ts` ;
 * plan PR-07 § 4.3.1 à § 4.3.3, PR07-D22, D23, D28, D41, D51, D73, D88 ; § 5.3,
 * ROUTE-4 et ROUTE-5 ; § 18.1, point 9), sans base de test : la base est un
 * port fermé, et chaque cas s'arrête avant elle (le guichet, le corps, les
 * vecteurs, la configuration).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigurationService } from '../../../src/server/catalogue/configuration.ts';
import { creerService } from '../../../src/server/lancement.ts';
import type { Lancement, OptionsLancement } from '../../../src/server/lancement.ts';
import { MIGRATIONS } from '../../../src/server/publication/migrations/index.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { fauxPool } from '../../bdd/fauxPool.ts';
import { avecCorps, contexte, corpsLot, enveloppe, listesEssai, MAINTENANT, POSTE, scellee, sha256, VENUS } from '../publication/aidesGuichet.ts';
import { enClair, envoyer } from '../publication/aidesRoutes.ts';
import { horlogeDeTest } from './serviceAides.ts';

const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
const FERME = { hote: '127.0.0.1', port: 1, nom: 'reco_test_aucune', utilisateur: 'u', motDePasse: 'secret-de-test' };
const base = (): ConfigurationService => {
  const d = mkdtempSync(join(tmpdir(), 'lancement-publication-'));
  dossiers.push(d);
  return { statut: 'service', id: SRC, ferme: false, donnees: d, bdd: FERME, avertissements: [] };
};
const xDe = (nom: string): string => (contexte().cles.get(nom) as unknown as { export(o: object): { x: string } }).export({ format: 'jwk' }).x;
const CLES = `${VENUS}=${xDe(VENUS)};${POSTE}=${xDe(POSTE)}`;

let ouvert: { lancement: Lancement; serveur?: http.Server; traites?: Promise<void>[] } | undefined;
afterEach(async () => {
  await Promise.all(ouvert?.traites ?? []);
  ouvert?.serveur?.closeAllConnections();
  await new Promise((r) => (ouvert?.serveur ? ouvert.serveur.close(r) : r(undefined)));
  await ouvert?.lancement.fermer();
  ouvert = undefined;
});
function lancer(conf: ConfigurationService, o: OptionsLancement): { lancement: Lancement; infos: string[] } {
  const infos: string[] = [];
  const lancement = creerService(conf, { journal: { info: (m) => void infos.push(m), erreur: (m) => void infos.push(`E ${m}`) }, ...o });
  ouvert = { lancement };
  return { lancement, infos };
}
/** La publication du lancement, servie sur un port libre. */
async function port(l: Lancement): Promise<number> {
  const traites: Promise<void>[] = [];
  const s = http.createServer((req, res) => void traites.push((l.publication as NonNullable<Lancement['publication']>).traiter(req, res)));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  Object.assign(ouvert as object, { serveur: s, traites });
  return (s.address() as AddressInfo).port;
}

describe('LANC : la publication du lancement, d’après sa configuration', () => {
  it('MODL-1 (sans base) : la publication prend le modèle de la dernière migration passée, et le guichet l’applique (409 modele, modele 3)', async () => {
    const h = horlogeDeTest(MAINTENANT);
    const migrations = [...MIGRATIONS, { version: 3, nom: 'test', etapes: [] }];
    const { lancement, infos } = lancer(base(), { env: { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: VENUS }, migrations, maintenant: h.maintenant, minuteries: h.minuteries });
    const x = await envoyer(await port(lancement), '/api/_publication/lot', await enClair(avecCorps('lot', corpsLot())));
    expect([x.statut, x.corps.erreur, x.corps.modele]).toEqual([409, 'modele', 3]);
    expect(infos[0]).toBe('[publication] RECO_PUBLICATION_MESURE absente : les plafonds s’appliquent seuls');
    // Le versement de refus_par_heure est planifié ; fermer l'annule (D88).
    expect(h.enAttente()).toContain(60_000);
    await Promise.all(ouvert?.traites ?? []);
    ouvert?.serveur?.closeAllConnections();
    await new Promise((r) => ouvert?.serveur?.close(r));
    await lancement.fermer();
    expect(h.enAttente()).not.toContain(60_000);
    ouvert = undefined;
  });

  it('BUILD-1, CONF-5 (PR07-D106) : etat rend le catalogue fermé, le buildId reçu et la mesure lue ; la base sur un port fermé : en erreur, le reste rendu', async () => {
    const h = horlogeDeTest(MAINTENANT);
    const env = { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: VENUS, RECO_PUBLICATION_MESURE: '335389,1680962' };
    const { lancement } = lancer({ ...base(), ferme: true }, { env, buildId: '0123456789ab', maintenant: h.maintenant, minuteries: h.minuteries });
    const x = await envoyer(await port(lancement), '/api/_publication/etat', await enClair(scellee('etat')));
    expect([x.statut, x.corps.catalogueFerme, x.corps.buildId, x.corps.limites, x.corps.base, x.corps.modele]).toEqual([
      200, true, '0123456789ab', { compresse: 1_341_556, decompresse: 6_723_848, mesure: { compresse: 335_389, decompresse: 1_680_962 }, mesureMalFormee: false },
      { statut: 'erreur', motif: 'injoignable' }, 2,
    ]);
  });

  it('LANCE-P (PR07-D109) : une publication configurée planifie ses purges dès sa création, fermer les arrête ; sans clés ou en panne, aucune', async () => {
    const h = horlogeDeTest(MAINTENANT);
    const { lancement } = lancer(base(), { env: { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: VENUS }, maintenant: h.maintenant, minuteries: h.minuteries });
    // Le premier tour des purges et celui des listes (0, PR-LISTES L-6), et le versement de refus_par_heure (60 s).
    expect(h.enAttente()).toEqual([0, 0, 60_000]);
    // Les migrations pas faites (le service n'est pas démarré) : P0, les deux tours reviennent dans 30 s.
    await h.avancer(0);
    expect(h.enAttente()).toEqual([30_000, 30_000, 60_000]);
    await lancement.fermer();
    ouvert = undefined;
    expect(h.enAttente()).toEqual([]);
    // Sans publication : aucune purge, les listes seules, que fermer arrête aussi.
    for (const env of [{}, { RECO_PUBLICATION_CLES: `${VENUS}=court` }]) {
      const autre = horlogeDeTest(MAINTENANT);
      const { lancement: l } = lancer(base(), { env, maintenant: autre.maintenant, minuteries: autre.minuteries });
      expect([autre.enAttente(), l.listes?.capture()]).toEqual([[0], null]);
      await l.fermer();
      ouvert = undefined;
      expect(autre.enAttente()).toEqual([]);
    }
  });

  it('PR-LISTES L-6 : le dépôt de la publication du lancement met à jour les listes que le lancement rend, et leur copie dans le dossier de données', async () => {
    const h = horlogeDeTest(MAINTENANT);
    const corps = Buffer.from(JSON.stringify(listesEssai()), 'utf8');
    const conf = base() as Extract<ConfigurationService, { statut: 'service' }>;
    const pool = fauxPool();
    const { lancement } = lancer(conf, { env: { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: VENUS }, base: { creerPool: () => pool }, maintenant: h.maintenant, minuteries: h.minuteries });
    const x = await envoyer(await port(lancement), '/api/_publication/listes', await enClair(scellee('listes', { env: enveloppe('listes', corps), corps })));
    expect([x.statut, x.corps.resultat]).toEqual([200, 'deposee']);
    expect(lancement.listes?.capture()?.sha256).toBe(sha256(corps));
    expect(existsSync(join(conf.donnees as string, 'listes.json'))).toBe(true);
  });

  it('sans RECO_PUBLICATION_CLES : aucune publication (le serveur répondra 404 inconnue)', () => {
    expect(lancer(base(), { env: {}, minuteries: horlogeDeTest().minuteries }).lancement.publication).toBeUndefined();
    expect(lancer(base(), { minuteries: horlogeDeTest().minuteries }).lancement.publication).toBeUndefined();
  });

  it('ROUTE-4 (D73) : une configuration fausse : la publication en panne, 503 configuration, et une ligne qui nomme la variable et le rang, jamais la valeur', async () => {
    const { lancement, infos } = lancer(base(), { env: { RECO_PUBLICATION_CLES: `${VENUS}=${xDe(VENUS)};x=court` }, minuteries: horlogeDeTest().minuteries });
    const x = await envoyer(await port(lancement), '/api/_publication/lot', {});
    expect([x.statut, x.corps.erreur]).toEqual([503, 'configuration']);
    expect(infos).toEqual(['[publication] configuration fausse, RECO_PUBLICATION_CLES, entrée 2 : la clé n’est pas 43 caractères base64url stricts (32 octets) : 503 configuration sur les routes']);
    const remise = lancer(base(), { env: { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: '' }, minuteries: horlogeDeTest().minuteries });
    expect(remise.infos).toEqual(['[publication] configuration fausse, RECO_PUBLICATION_REMISE : vide : 503 configuration sur les routes']);
  });

  it('ROUTE-5 : les vecteurs rejoués au lancement : un fichier faux, lot 503 vecteurs, et l’écart au journal', async () => {
    const vecteurs = { canonique: join(tmpdir(), 'nexiste-pas-canonique.json'), lot: join(tmpdir(), 'nexiste-pas-lot.json') };
    const { lancement, infos } = lancer(base(), { env: { RECO_PUBLICATION_CLES: CLES, RECO_PUBLICATION_REMISE: VENUS, RECO_PUBLICATION_MESURE: '335389,1680962' }, vecteurs, minuteries: horlogeDeTest().minuteries });
    expect(infos[0]).toBe('[publication] 2 écart(s) des vecteurs : lot et complet répondent 503 vecteurs');
    expect(infos.slice(1).every((l) => l.startsWith('[publication] écart des vecteurs : '))).toBe(true);
    const x = await envoyer(await port(lancement), '/api/_publication/lot', {});
    expect([x.statut, x.corps.erreur]).toEqual([503, 'vecteurs']);
  });

  it('les défauts : l’horloge, les minuteries et le journal du service ; les vecteurs du dépôt, sans écart', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const lancement = creerService(base(), { env: { RECO_PUBLICATION_CLES: CLES } });
      ouvert = { lancement };
      expect(log.mock.calls.map((c) => c[0])).toEqual([
        '[publication] RECO_PUBLICATION_REMISE absente : aucune clé ne peut sceller une remise',
        '[publication] RECO_PUBLICATION_MESURE absente : les plafonds s’appliquent seuls',
      ]);
      // Émise à l'heure réelle, l'enveloppe passe la fenêtre de l'horloge par défaut ; le service n'a
      // pas fait ses migrations (il n'est pas démarré) : 503 publications-refusees (PR07-D87).
      const x = await envoyer(await port(lancement), '/api/_publication/lot', await enClair(avecCorps('lot', corpsLot(), { emisLe: new Date().toISOString() })));
      expect([x.statut, x.corps.erreur]).toEqual([503, 'publications-refusees']);
      await Promise.all(ouvert?.traites ?? []);
      // La ligne d'envois vers une base sur un port fermé : le journal par défaut le dit (F4).
      expect(erreur.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/^\[publication\] envois : la ligne de l’envoi /)]);
    } finally {
      log.mockRestore();
      erreur.mockRestore();
    }
  });
});
