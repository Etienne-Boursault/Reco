/**
 * Le site de test du publieur (plan PR-07v § 3, PR07v-D28, F16) : le vrai service et les vraies
 * routes de publication (`creerService`, qui crée `creerPublication`), sur la base de test, servis
 * sur un port libre, avec une horloge injectée. Les incidents se simulent sur la base et sur les
 * fichiers du site, jamais dans la mémoire du test : base vidée, restaurée, colonne modifiée, copie
 * ou témoin effacés, redémarrage. Son propre test : `siteDeTest.test.ts`.
 *
 * La clé de venus est générée ici, chiffrée par une phrase, et écrite dans un dossier jetable : le
 * client la charge par `cle.ts`, comme sur venus. `etatParLaRoute` signe par `crypto.sign`, jamais
 * par le code testé (F6).
 */
import { Buffer } from 'node:buffer';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { LectureConfiguration } from '../../src/publieur/configuration.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { viderSource } from '../../src/server/bdd/lignes.ts';
import { cheminsPublication, ecrireCopie, ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { creerService } from '../../src/server/lancement.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import type { Lancement } from '../../src/server/lancement.ts';
import type { EtatPublication } from '../../src/server/publication/etat.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { iso, L, nouvelId, point, remettre, T0 } from '../bdd/aidesAppliquer.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { horlogeDeTest } from '../server/catalogue/serviceAides.ts';
import type { Horloge } from '../server/catalogue/serviceAides.ts';
import { VIDE } from '../server/publication/aidesGuichet.ts';
import { envoyer } from '../server/publication/aidesRoutes.ts';

export const CLE_VENUS = 'venus-2026-11';
export const PHRASE = 'la phrase de la cle de test';

/** Une clé Ed25519 chiffrée par `PHRASE`, et le fichier de sa phrase, dans `dossier`. */
export function ecrireCle(dossier: string, nom: string): { fichier: string; phrase: string; publique: KeyObject; privee: KeyObject } {
  const p = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: PHRASE }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const fichier = join(dossier, `${nom}.pem`);
  const phrase = join(dossier, `${nom}.phrase`);
  writeFileSync(fichier, p.privateKey);
  writeFileSync(phrase, `${PHRASE}\n`);
  return { fichier, phrase, publique: createPublicKey(p.publicKey), privee: createPrivateKey({ key: p.privateKey, format: 'pem', passphrase: PHRASE }) };
}

export interface SiteDeTest {
  url: string;
  horloge: Horloge;
  /** Le journal du serveur, une ligne par message. */
  journal: string[];
  cle: ReturnType<typeof ecrireCle>;
  dossier: string;
  /** La configuration active du publieur pour ce site (`RECO_PUBLICATION=1`), modifiée par `plus`. */
  configuration(plus?: Partial<Record<string, string>>): LectureConfiguration;
  /** `etat` par la route, scellé par `crypto.sign` (jamais par le client testé). */
  etatParLaRoute(): Promise<{ statut: number; corps: EtatPublication }>;
  /** L'état de départ : L(0) au n° 41 (ou `l` au n° `n`, PR-07v-3b), son témoin et sa copie, le site redémarré. */
  reinitialiser(l?: Lignes, n?: number): Promise<void>;
  vider(): Promise<void>;
  /** Un site jamais publié, redémarré : ni copie ni témoin, et la ligne d'état que ses migrations posent (n° 0, PR04-D7). */
  neuf(): Promise<void>;
  restaurer(l: Lignes, numero: number): Promise<void>;
  modifierColonne(): Promise<void>;
  effacerCopie(): void;
  effacerTemoin(): void;
  redemarrer(): Promise<void>;
  /** Les pages que le site sert : l'instantané courant du service (PR-07c, tranche 12a). */
  servi(): Instantane | null;
  fermer(): Promise<void>;
}

/** Le site de test sur la base `bt` (migrée ici), à l'état de départ ; `cles` : d'autres entrées `;nom=x` de la liste (le poste, PR-07c). */
export async function ouvrirSite(bt: BaseDeTest, cles = ''): Promise<SiteDeTest> {
  const dossier = mkdtempSync(join(tmpdir(), 'site-de-test-'));
  const cle = ecrireCle(dossier, 'venus');
  const x = (cle.publique.export({ format: 'jwk' }) as { x: string }).x;
  const base: Base = bt.ouvrir();
  await migrer(base, MIGRATIONS, SRC);
  const horloge = horlogeDeTest(T0);
  const journal: string[] = [];
  const conf = { statut: 'service' as const, id: SRC, ferme: false, donnees: dossier, bdd: bt.config, avertissements: [] };
  const o = { env: { RECO_DONNEES_DIR: dossier } };
  let lancement: Lancement | undefined;
  const demarrer = async (): Promise<void> => {
    lancement = creerService(conf, {
      // 07v-4b (§ 20.0) : un buildId posé, comme chez l'hébergeur ; vide, il est une condition sans action de la vérification.
      env: { RECO_PUBLICATION_CLES: `${CLE_VENUS}=${x}${cles}`, RECO_PUBLICATION_REMISE: CLE_VENUS }, buildId: 'site-de-test', maintenant: horloge.maintenant, minuteries: horloge.minuteries,
      journal: { info: (m) => void journal.push(m), erreur: (m, e) => void journal.push(`${m} : ${String(e)}`) },
    });
    await lancement.service.demarrer();
  };
  const serveur = http.createServer((req, res) => void (lancement?.publication as NonNullable<Lancement['publication']>).traiter(req, res));
  await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  const chemins = cheminsPublication(SRC, o.env);
  const site: SiteDeTest = {
    url, horloge, journal, cle, dossier,
    configuration: (plus = {}) => ({
      statut: 'active',
      conf: { url, cleId: CLE_VENUS, cleFichier: cle.fichier, phraseFichier: cle.phrase, dossier: join(dossier, 'venus'), contenu: join(dossier, 'editorial'), verrou: true, ...plus },
      locale: { statut: 'lue', locale: { dossier: join(dossier, 'venus'), verrou: true } },
    }),
    async etatParLaRoute() {
      const env = { v: 1, action: 'etat', source: SRC, envoiId: nouvelId('S'), emisLe: iso(horloge.maintenant()), cleId: CLE_VENUS, corps: { octets: 0, sha256: VIDE, encodage: 'brut' } };
      const octets = Buffer.from(canonique(env), 'utf8');
      const sceau = `${CLE_VENUS}:${sign(null, octets, cle.privee).toString('base64url')}`;
      const r = await envoyer(Number(new URL(url).port), '/api/_publication/etat', { entetes: { 'X-Reco-Enveloppe': octets.toString('base64url'), 'X-Reco-Sceau': sceau, 'Content-Length': '0' } });
      return { statut: r.statut, corps: r.corps as unknown as EtatPublication };
    },
    async reinitialiser(l = L(0), n = 41) {
      await remettre(base, l, n);
      await ecrireTemoin(SRC, { ...point(n, l), envoiId: nouvelId('T') }, o);
      await ecrireCopie(SRC, n, l, iso(T0), o);
      await site.redemarrer();
    },
    async vider() {
      await avecConnexion(base, (s) => s.requete('DELETE FROM publication_etat'));
      await viderSource(base, SRC);
    },
    async neuf() {
      await site.vider();
      site.effacerCopie();
      site.effacerTemoin();
      await site.redemarrer();
    },
    restaurer: (l, numero) => remettre(base, l, numero),
    modifierColonne: () => avecConnexion(base, async (s) => void (await s.requete("UPDATE oeuvres SET titre = 'Modifié à la main' WHERE source_id = ? ORDER BY id LIMIT 1", [SRC]))),
    effacerCopie: () => rmSync(chemins.copie, { force: true }),
    effacerTemoin: () => rmSync(chemins.temoin, { force: true }),
    async redemarrer() {
      await lancement?.fermer();
      await demarrer();
    },
    servi: () => lancement?.service.capture().courant ?? null,
    async fermer() {
      serveur.closeAllConnections();
      await new Promise((r) => serveur.close(r));
      await lancement?.fermer();
      await base.fermer();
      rmSync(dossier, { recursive: true, force: true });
    },
  };
  await site.reinitialiser();
  return site;
}
