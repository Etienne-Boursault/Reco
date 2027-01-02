/**
 * Le client scellé du publieur (plan PR-07v § 3 et § 4.1 ; `03` § 2.1, § 3.1, § 3.2, § 3.5) :
 * chaque requête au site, sous une enveloppe neuve scellée par la clé de venus, et sa réponse
 * rangée dans une conduite (`reponses.ts`), dont il signale les causes par les ports (D48).
 *
 * Choix qui peuvent surprendre (PR-07v-1, 18/11) :
 * - PR07v-D3 : il refuse de se créer si la publication n'est pas active, pour qu'aucun appelant
 *   futur ne contourne l'interrupteur ; puis les vecteurs se rejouent (`03` § 2.1) : un écart
 *   alerte et lève `ErreurVecteurs` (code de sortie 3), avant même que la clé soit lue ;
 * - PR07v-D11 : l'identifiant d'envoi est 16 octets aléatoires en base64url : 22 caractères dont
 *   les 4 bits de fin sont nuls par construction (`envoiIdCanonique`) ;
 * - PR07v-D35 : le `cleId` et la clé viennent de la configuration à chaque requête, jamais de
 *   l'envoi : un envoi écrit sous une autre clé (avant une restauration) part sous la clé du jour ;
 * - une lecture part en `POST` sans corps (`fetch` envoie `Content-Length: 0`), `brut`, au SHA-256
 *   du vide ; un envoi porte son corps compressé, `gzip`, et `fetch` pose sa longueur ;
 * - PR07v-D27 : 30 s pour une lecture, 120 s pour un envoi [H] ; un délai dépassé est un échec
 *   réseau, que `conduiteDuReseau` range (D34), et le journal d'erreurs dit sa cause ;
 * - PR07v-D61 : la réponse est lue même après un refus anticipé (`Connection: close`, PR07-D49,
 *   D79) : `fetch` rend le statut quand le site ferme avant la fin du corps ;
 * - `redirect: 'manual'` (R-2 de la revue, 18/11) : une redirection n'est jamais suivie, une requête
 *   scellée ne part pas ailleurs que vers `RECO_PUBLICATION_URL` ; `conduiteDe` la range en défaut ;
 * - PR07v-D67 (corrige D58) : seul un **défaut** alerte ici, par le texte de son code
 *   (`texteDuDefaut`) ; **reessayer** ne monte aucun compteur : les compteurs se comptent par
 *   vérification (D21, 07v-4a) ; **abandonner** et **relire puis renvoyer** sont laissés à l'envoi
 *   (07v-2), qui sait quoi dire et quoi faire ;
 * - l'export servi (200) se juge par ses en-têtes : `application/gzip`, sans `Content-Encoding`,
 *   `X-Reco-Numero` et `X-Reco-Empreinte` à leur forme ; sinon, un défaut ;
 * - PR07c-D20 (24/11/2026) : `clientDeCle` est le client d'une clé déjà ouverte, pour venus comme pour le poste ; les
 *   vecteurs (`controlerVecteurs`) restent hors de lui, car venus les rejoue avant de lire sa clé, et le poste après.
 * - PR10-D2, D18 (24/11/2026) : `deposer` dépose une vignette : ses octets tels quels, en `brut` (le guichet refuse
 *   tout autre encodage, 400 `corps-forme`), sous le `nom` de leur SHA-256 ; `requete` reçoit l'encodage de son
 *   appelant, au lieu de le déduire de la présence d'un corps. Seul venus l'appelle (D4) ; le poste jamais.
 * - PR-LISTES L-9 (31/12/2026) : `deposerListes` dépose de même les listes d'écoute, sans `nom` (l'action
 *   `listes` n'en a pas). Seul le `verifier` de la machine l'appelle.
 */
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { sceller } from '../lib/catalog/enveloppe.ts';
import { rejouerVecteurs } from '../lib/catalog/vecteurs.ts';
import { causeDe } from '../lib/reports/notify.ts';
import type { FichiersVecteurs } from '../lib/catalog/vecteurs.ts';
import { chargerCle } from './cle.ts';
import type { ConfigurationPublieur, LectureConfiguration } from './configuration.ts';
import type { Ports } from './ports.ts';
import { conduiteDe, conduiteDuReseau, texteDuDefaut } from './reponses.ts';
import type { Demande, EtatLu, Issue, JournalLu, Point, ResultatDepot, ResultatLu } from './reponses.ts';

export class ErreurVecteurs extends Error {
  readonly codeDeSortie = 3;
}
export interface Envoi { action: 'lot' | 'complet'; envoiId: string; base: Point; apres: Point; motif: string; approbationId?: string; corps: Buffer; modele: number }
export interface ExportLu { octets: Buffer; numero: number; empreinte: string }
/** Chaque requête rend sa conduite ; une enveloppe fausse (`journal(-1)`, un envoi hors forme) lève `ErreurSceau` : un défaut de l'appelant (D11). */
export interface Client {
  /** La source de l'enveloppe, celle de la commande (`--source`, D30) : `envoi.ts` la compare au lot avant de marquer ou d'envoyer (PR07v-D98). */
  readonly source: string;
  nouvelId(): string;
  etat(): Promise<Issue<EtatLu>>;
  journal(depuis: number): Promise<Issue<JournalLu>>;
  export(): Promise<Issue<ExportLu>>;
  /** La valeur confirmée garde `copie` et `instantane`, dont la confirmation de 07v-2 tire son alerte (§ 4.2.3, R-4). */
  envoyer(e: Envoi): Promise<Issue<ResultatLu>>;
  /** PR10-D2 : dépose une vignette, sous le SHA-256 de ses octets. */
  deposer(octets: Buffer): Promise<Issue<ResultatDepot>>;
  /** PR-LISTES L-9 : dépose les listes d'écoute, sous le SHA-256 des octets donnés. */
  deposerListes(octets: Buffer): Promise<Issue<ResultatDepot>>;
}
/** `source` : celle de la commande (`--source`, D30) ; `ecrire` : le journal d'erreurs (la sortie d'erreur par défaut). */
export interface OptionsClient {
  conf: LectureConfiguration; source: string; ports: Ports;
  horloge?: () => number; fetch?: typeof fetch; vecteurs?: FichiersVecteurs; ecrire?: (ligne: string) => void;
}
/** Le client d'une clé déjà ouverte (PR07c-D20) : l'appelant a joué ses contrôles et `controlerVecteurs`. */
export interface OptionsCle {
  url: string; cleId: string; cle: KeyObject; source: string; ports: Ports;
  horloge?: () => number; fetch?: typeof fetch; ecrire?: (ligne: string) => void;
}

const DELAI = { lecture: 30_000, envoi: 120_000 };
const sha256 = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');

/** L'export servi, jugé par ses en-têtes (annexe § 7). */
function exportDe(r: Response, octets: Buffer): Issue<ExportLu> {
  const numero = Number(r.headers.get('x-reco-numero') ?? 'x');
  const empreinte = r.headers.get('x-reco-empreinte') ?? '';
  const juste = r.headers.get('content-type') === 'application/gzip' && !r.headers.has('content-encoding')
    && /^(0|[1-9][0-9]*)$/.test(r.headers.get('x-reco-numero') ?? '') && Number.isSafeInteger(numero) && /^[0-9a-f]{64}$/.test(empreinte);
  return juste ? { conduite: 'confirmer', valeur: { octets, numero, empreinte } } : { conduite: 'defaut', code: 'hors-schema', cause: 'defaut' };
}

/** Rejoue les vecteurs (`03` § 2.1) : un écart alerte et lève `ErreurVecteurs`, avant tout sceau. */
export function controlerVecteurs(ports: Ports, vecteurs?: FichiersVecteurs): void {
  const ecarts = rejouerVecteurs(vecteurs);
  if (ecarts.length === 0) return;
  ports.alertes.signaler('vecteurs', `${ecarts.length} écart(s) des vecteurs au démarrage : le publieur ne scelle rien`);
  throw new ErreurVecteurs(`les vecteurs ne se rejouent pas : ${ecarts.slice(0, 3).join(' ; ')}`);
}

export function creerClient(o: OptionsClient): Client {
  if (o.conf.statut === 'coupee') throw new Error('le client du site ne se crée pas : RECO_PUBLICATION ne vaut pas 1');
  if (o.conf.statut === 'erreur') throw new Error(`le client du site ne se crée pas : variables fausses : ${o.conf.erreurs.map((e) => e.variable).join(', ')}`);
  const conf: ConfigurationPublieur = o.conf.conf;
  controlerVecteurs(o.ports, o.vecteurs);
  const cle = chargerCle(conf.cleFichier, conf.phraseFichier);
  return clientDeCle({ url: conf.url, cleId: conf.cleId, cle, source: o.source, ports: o.ports, horloge: o.horloge, fetch: o.fetch, ecrire: o.ecrire });
}

export function clientDeCle(o: OptionsCle): Client {
  const { cle } = o;
  const horloge = o.horloge ?? Date.now;
  const fetcher = o.fetch ?? fetch;
  const ecrire = o.ecrire ?? ((l: string) => console.error(l));
  const nouvelId = (): string => randomBytes(16).toString('base64url');

  /** La requête de la demande, ses champs propres et son corps ; la conduite de la réponse, signalée. */
  async function requete(d: Demande, champs: Record<string, unknown>, encodage: 'brut' | 'gzip', corps?: Buffer): Promise<Issue> {
    const octets = corps ?? Buffer.alloc(0);
    const env = {
      v: 1, action: d.action, source: o.source, envoiId: nouvelId(), emisLe: new Date(horloge()).toISOString(), ...champs, cleId: o.cleId,
      corps: { octets: octets.length, sha256: sha256(octets), encodage },
    };
    const { enveloppe, sceau } = sceller(env, cle);
    let r: Response, recu: Buffer;
    try {
      r = await fetcher(`${o.url}/api/_publication/${d.action}`, {
        method: 'POST', headers: { 'X-Reco-Enveloppe': enveloppe, 'X-Reco-Sceau': sceau }, body: corps as BodyInit | undefined, redirect: 'manual',
        signal: AbortSignal.timeout(corps === undefined ? DELAI.lecture : DELAI.envoi),
      });
      recu = Buffer.from(await r.arrayBuffer());
    } catch (e) {
      const texte = `${d.action} : le site ne répond pas (${causeDe(e)})`;
      ecrire(`[publieur] ${texte}`);
      return signaler(conduiteDuReseau(d), texte);
    }
    if (d.action === 'export' && r.status === 200) return signaler(exportDe(r, recu), `export : 200 hors de sa forme`);
    let json: unknown;
    try {
      json = JSON.parse(recu.toString('utf8'));
    } catch {
      // Un corps qui n'est pas du JSON : `conduiteDe` le range en défaut, que l'alerte dit.
      json = undefined;
    }
    const i = conduiteDe(d, r.status, json);
    return signaler(i, `${d.action} : ${r.status} ${'code' in i ? i.code : ''}`);
  }

  /** Un défaut alerte, par le texte de son code ; les autres conduites sont rendues à l'appelant (D67). */
  function signaler<T>(i: Issue<T>, texte: string): Issue<T> {
    if (i.conduite === 'defaut') o.ports.alertes.signaler(i.cause, `${texte} : ${texteDuDefaut(i)}`);
    return i;
  }

  return {
    source: o.source,
    nouvelId,
    etat: () => requete({ action: 'etat' }, {}, 'brut') as Promise<Issue<EtatLu>>,
    journal: (depuis) => requete({ action: 'journal' }, { depuis }, 'brut') as Promise<Issue<JournalLu>>,
    export: () => requete({ action: 'export' }, {}, 'brut') as Promise<Issue<ExportLu>>,
    envoyer: (e) => requete(
      { action: e.action, apres: e.apres, modele: e.modele },
      { envoiId: e.envoiId, base: e.base, apres: e.apres, motif: e.motif, ...(e.approbationId === undefined ? {} : { approbationId: e.approbationId }) },
      'gzip', e.corps,
    ) as Promise<Issue<ResultatLu>>,
    deposer: (octets) => {
      const nom = sha256(octets);
      return requete({ action: 'vignette', sha256: nom }, { nom }, 'brut', octets) as Promise<Issue<ResultatDepot>>;
    },
    deposerListes: (octets) => requete({ action: 'listes', sha256: sha256(octets) }, {}, 'brut', octets) as Promise<Issue<ResultatDepot>>,
  };
}
