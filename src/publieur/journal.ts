/**
 * La lecture du journal du site et la chaîne rejouée (plan PR-07v § 4.6.1 ; `03` § 7.3 ; annexe
 * `publication-site.md` § 7 ; PR07v-D51, V2-10) : `journal` lu par pages depuis nC, chaque contenu
 * décodé et jugé, chaque arrivée recalculée depuis L et comparée à son empreinte, chaque approbation
 * recoupée avec son corps. La table de la lecture (JL1 à JL18) est au journal du plan, § 22.1.0.
 * Rien n'est écrit : le classement et `recuperer` (07v-5a, tranche 2) lisent ce qu'elle rend.
 *
 * Choix qui peuvent surprendre (PR-07v-5a, 19/11) :
 * - trois issues : `lue`, `rompue` (J1 du § 4.6.2, avec les publications vérifiées avant la rupture)
 *   et `sans-reponse` (attendre : une panne ou un défaut du site, à n'importe quelle page ; rien n'est
 *   rendu, même les pages déjà lues, et la lecture suivante repart de nC) ;
 * - PR07v-D51 : la base d'une remise est celle que son envoi a écrite si venus la connaît
 *   (`remisesDeVenus` : le registre des publications et les envois en cours), L sinon ; une remise
 *   connue remplace L comme les autres publications ; une `premiere` après C n'a pas de cas à part :
 *   sa base est 0, et ce n'est pas L ;
 * - PR07v-D174 : le corps doit dire ce que dit sa ligne du journal (type, motif, base, arrivée,
 *   `approbationId`) et porter la source de la commande ; le site le jugeait déjà à la réception
 *   (`accord` de `corps.ts`), venus le rejuge sur ce qu'elle lit, comme le reste du contenu ;
 * - PR07v-D175 : un numéro qui ne passe pas le précédent (ou `depuis`), ou différent de celui de son
 *   arrivée, rompt la chaîne (J1), au lieu d'être un défaut du site qu'on attendrait : la chaîne ne se
 *   lit pas, et rien ne dit qu'attendre la répare ; une page vide qui annonce une suite est un défaut
 *   (alerté ici, comme le client alerte les siens, D67) : relire ne finirait jamais ;
 * - PR07v-D183 (revue 1, journal § 22.3) : l'accord du corps et de sa ligne est la règle du site (`accordCorps.ts`, R-9, F2) ;
 *   `arreter` coupe la lecture à la publication désignée (R-4) ; chaque publication porte le SHA-256 de son corps décompressé (R-11, D184) ;
 * - le contenu est jugé comme le site juge un corps reçu (`decompresserBorne` à 32 Mio,
 *   `verifierCorps`, `problemesDuCorpsRecu` au modèle de venus), par les mêmes fonctions (F2) ;
 * - PR07c-D6 (2026-11-24) : `depuisComplet`, pour `revenir` du poste, rejoue depuis le dernier renvoi complet, chaque corps
 *   à son propre modèle (`modeleDe`) : rejouer depuis le n° 0 au seul `MODELE`, une publication d'un ancien modèle romprait tout.
 * - PR07c-D19 (2026-11-24) : `retourAdmis`, pour l'atelier, juge dans cette lecture même le retour du poste qu'il admet ;
 *   `origineDe` vit ici pour que `juger` lise la même règle que le classement (F2).
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { corpsEnAccord, estRemise, memePoint } from '../lib/catalog/accordCorps.ts';
import { ErreurCanonique, verifierCorps } from '../lib/catalog/canonique.ts';
import { empreinte } from '../lib/catalog/empreinte.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import type { CorpsEnvoi } from '../lib/catalog/evenements.ts';
import { decompresserBorne } from '../lib/catalog/exportComplet.ts';
import { appliquer } from '../lib/catalog/lot.ts';
import type { CorpsComplet, CorpsLot } from '../lib/catalog/lot.ts';
import { ENVOI_DECOMPRESSE_MAX } from '../lib/catalog/plafonds.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { MODELE, modeleDe, problemesDuCorpsRecu } from '../lib/catalog/schemaEnvoi.ts';
import type { Approbation } from '../lib/catalog/schemaEnvoi.ts';
import type { RetourAdmis } from './admettreRetour.ts';
import type { Client } from './client.ts';
import { chemins, lireJson } from './dossier.ts';
import { enCours, SCHEMA_ENVOI } from './envoi.ts';
import type { PortAlertes } from './ports.ts';
import { dernieresParEnvoi, lirePublications } from './registres.ts';
import type { Point } from './registres.ts';
import type { Issue, JournalLu } from './reponses.ts';

/** Un point de la chaîne et ses lignes : C et son export au départ, puis l'arrivée de chaque publication. */
export interface Etape { point: Point; lignes: Lignes }
type LigneDuJournal = JournalLu['publications'][number];
/**
 * Une publication lue et vérifiée : sa ligne du journal sans `contenu`, son corps sans l'approbation,
 * l'approbation (absente pour une remise), L avant elle (`depart`), son arrivée, et le SHA-256 des octets **décompressés**
 * du corps (`corpsSha256`, PR07v-D184 : le site recompresse ce qu'il reçoit, le gzip dépend de zlib, D82 ; `recuperer` le compare
 * à celui du corps de l'envoi de venus, décompressé aussi).
 */
export type PublicationLue = Omit<LigneDuJournal, 'contenu'> & { corps: CorpsLot | CorpsComplet; approbation?: Approbation; depart: Etape; arrivee: Etape; corpsSha256: string };
export type Lecture =
  | { issue: 'lue'; publications: PublicationLue[]; fin: Etape; /** PR07v-D183 : la lecture s'est arrêtée à `arreter`, la dernière publication rendue ; rien au-delà n'est lu. */ coupee?: true }
  | { issue: 'rompue'; publications: PublicationLue[]; numero: number; raison: string }
  | { issue: 'sans-reponse'; conduite: Issue['conduite']; code: string };
export type Origine = 'venus' | 'poste' | 'aucune';
/** D37 : venus par `ui`, `cli` ou une remise ; le poste par `poste` ; aucune sinon. Jamais par `cleId`. Ici et non dans `classer.ts`, pour que `juger` la lise (D19, F2). */
export function origineDe(p: Pick<PublicationLue, 'type' | 'motif' | 'approbation'>): Origine {
  if (estRemise(p)) return 'venus';
  const m = p.approbation?.methode;
  return m === undefined ? 'aucune' : m === 'poste' ? 'poste' : 'venus';
}
export interface EntreeLecture {
  client: Pick<Client, 'journal' | 'source'>;
  /** C et son export (`exportDe`), d'où part la chaîne. */
  depart: Etape;
  /** Les remises connues de venus, et la base que chacune a écrite (`remisesDeVenus`). */
  remises: ReadonlyMap<string, Point>;
  alertes: PortAlertes;
  /**
   * PR07v-D183 (R-4, F12) : vrai pour la publication où la lecture s'arrête : elle est rendue, vérifiée, et la page
   * suivante n'est pas lue. `recuperer` s'arrête à la première qui n'est pas J2 (D176) : rien au-delà ne sert, et un
   * journal long de renvois complets ne tient pas en mémoire. Sans elle, le journal se lit jusqu'au bout.
   */
  arreter?: (p: PublicationLue) => boolean;
  /**
   * PR07c-D6 : pour `revenir` du poste seul, jamais pour l'atelier. Un renvoi complet repart de ses propres lignes, quelle
   * que soit sa base (empreinte vérifiée) ; chaque corps est jugé à son modèle, jamais au-delà de `MODELE` ; seule la
   * dernière publication est rendue. Le départ peut n'être que le numéro d'avant le complet, d'empreinte `''` : aucune
   * base n'y ressemble, et seul un complet ouvre alors la chaîne.
   */
  depuisComplet?: true;
  /**
   * PR07c-D19 : `recuperer --admettre-retour`, pour l'atelier. La publication de ce numéro saute les gardes de base, mais
   * doit être un renvoi complet `retour` du poste dont l'arrivée commence par ces 8 signes ; le reste est jugé comme toujours.
   */
  retourAdmis?: RetourAdmis;
}

const dit = (p: Point): string => `n° ${p.numero} (${p.empreinte.slice(0, 8)})`;
/** PR07v-D175 : un numéro qui ne passe pas le précédent (ou `depuis`), ou différent de celui de son arrivée ; la reprise du poste le lit aussi (F2). */
export const neSuitPas = (p: { numero: number; apres: { numero: number } }, dernier: number): boolean => p.numero <= dernier || p.numero !== p.apres.numero;

/** Les remises que venus connaît : la dernière ligne de chaque `envoiId` du registre, puis les envois en cours ; un envoi illisible arrête (F4). */
export function remisesDeVenus(d: string): Map<string, Point> {
  const m = new Map<string, Point>();
  for (const l of dernieresParEnvoi(lirePublications(d)).values()) if (l.motif === 'remise') m.set(l.envoiId, l.base);
  for (const id of enCours(d)) {
    const e = lireJson(join(chemins(d).envois, `${id}.json`), SCHEMA_ENVOI, `envois/${id}.json`);
    if (e.motif === 'remise') m.set(e.envoiId, e.base);
  }
  return m;
}

/** Le base64 strict : l'alphabet, le bourrage, et le réencodage égal au texte. */
export function base64Strict(texte: string): Buffer | undefined {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(texte)) return undefined;
  const o = Buffer.from(texte, 'base64');
  return o.toString('base64') === texte ? o : undefined;
}

/** Le corps de `p`, décodé et jugé (JL13), à `MODELE` ou, `aSonModele`, au sien sans le dépasser (PR07c-D6) ; ou la raison de son refus. */
function decoder(p: LigneDuJournal, aSonModele: boolean): { corps: Record<string, unknown>; sha: string } | { raison: string } {
  const gz = base64Strict(p.contenu);
  if (gz === undefined) return { raison: 'le contenu n’est pas du base64 strict' };
  const d = decompresserBorne(gz, ENVOI_DECOMPRESSE_MAX, 'le contenu');
  if (d.octets === undefined) return { raison: d.probleme as string };
  let corps: unknown;
  try {
    corps = verifierCorps(d.octets);
  } catch (e) {
    // PR07v-D183 (R-15, F4) : `verifierCorps` ramène toutes ses erreurs à `ErreurCanonique` ; aucun test n'atteint ce `throw`, gardé pour qu'une autre erreur ne devienne jamais « un contenu illisible ».
    /* v8 ignore next */
    if (!(e instanceof ErreurCanonique)) throw e;
    return { raison: `le contenu est un JSON non canonique (${e.code})` };
  }
  const modele = aSonModele ? (modeleDe(corps) ?? MODELE) : MODELE;
  if (modele > MODELE) return { raison: `le corps est du modèle ${modele}, au-delà de celui du code (${MODELE})` };
  const problemes = problemesDuCorpsRecu(corps, modele);
  if (problemes.length > 0) return { raison: `le corps est hors schéma : ${problemes.slice(0, 3).join(' ; ')}` };
  return { corps: corps as Record<string, unknown>, sha: createHash('sha256').update(d.octets).digest('hex') };
}

/**
 * La publication `p` jugée contre L (JL7 à JL17) ; vérifiée, elle devient le L suivant (JL18). PR07v-D183 (R-1) : la
 * garde du numéro ne sert seule que pour une remise connue, dont la base est celle de son envoi et non L (JL10) ; pour
 * toute autre, la règle de la base la rompt aussi.
 */
function juger(p: LigneDuJournal, L: Etape, dernier: number, o: EntreeLecture): PublicationLue | string {
  if (neSuitPas(p, dernier)) return `le numéro ne suit pas (après le n° ${dernier}, arrivée n° ${p.apres.numero})`;
  const admis = o.retourAdmis?.numero === p.numero ? o.retourAdmis : undefined;
  const repart = (o.depuisComplet === true && p.type === 'complet') || admis !== undefined;
  const connue = estRemise(p) ? o.remises.get(p.envoiId) : undefined;
  if (!repart && connue !== undefined && !memePoint(p.base, connue)) return `la base ${dit(p.base)} d’une remise de venus n’est pas celle que son envoi a écrite, ${dit(connue)}`;
  if (!repart && connue === undefined && !memePoint(p.base, L.point)) {
    return estRemise(p) ? `une remise inconnue de venus, de base ${dit(p.base)}, pas L ${dit(L.point)} : ce qui a été publié avant elle est perdu (D51)` : `la base ${dit(p.base)} n’est pas L, ${dit(L.point)}`;
  }
  const lu = decoder(p, o.depuisComplet === true);
  if ('raison' in lu) return lu.raison;
  const { approbation, ...reste } = lu.corps as Record<string, unknown> & { approbation?: Approbation };
  const corps = reste as unknown as CorpsLot | CorpsComplet;
  if (!corpsEnAccord({ ...corps, ...(approbation === undefined ? {} : { approbation }) }, p)) {
    return 'le corps est en désaccord avec sa ligne du journal (type, motif, base, arrivée ou approbationId)';
  }
  if (corps.source !== o.client.source) return `le corps est de la source « ${corps.source} », pas de « ${o.client.source} »`;
  if (admis !== undefined) {
    const origine = origineDe({ type: p.type, motif: p.motif, approbation });
    if (p.type !== 'complet' || p.motif !== 'retour' || origine !== 'poste' || !p.apres.empreinte.startsWith(admis.empreinte8)) {
      const de = origine === 'poste' ? 'du poste' : origine === 'venus' ? 'de venus' : 'sans origine';
      return `ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée ${admis.empreinte8}) : ${p.type} ${p.motif}, ${de}, d’arrivée ${p.apres.empreinte.slice(0, 8)}`;
    }
  }
  if (estRemise(p) && approbation !== undefined) return 'une remise ne porte pas d’approbation';
  if (!estRemise(p)) {
    if (approbation === undefined) return 'sans approbation, et ce n’est pas une remise';
    if (approbation.lotSha256 !== lotSha256(corps as unknown as CorpsEnvoi)) return 'le lotSha256 de l’approbation n’est pas celui du corps';
    if (!memePoint(approbation.base, p.base) || !memePoint(approbation.apres, p.apres)) return 'les bouts de l’approbation ne sont pas ceux de la publication';
  }
  const lignes = corps.type === 'lot' ? appliquer(L.lignes, corps.changements) : corps.lignes;
  const e = empreinte(lignes);
  if (e !== p.apres.empreinte) return `l’arrivée a l’empreinte ${e.slice(0, 8)}, pas ${p.apres.empreinte.slice(0, 8)}`;
  const { contenu: _contenu, ...ligne } = p;
  return { ...ligne, corps, ...(approbation === undefined ? {} : { approbation }), depart: L, arrivee: { point: p.apres, lignes }, corpsSha256: lu.sha };
}

/** Le journal du site depuis C, page après page, et la chaîne rejouée (§ 4.6.1, table du journal § 22.1.0). */
export async function lireJournal(o: EntreeLecture): Promise<Lecture> {
  const publications: PublicationLue[] = [];
  let L = o.depart;
  let dernier = o.depart.point.numero;
  for (;;) {
    const depuis = dernier;
    const i = await o.client.journal(depuis);
    if (i.conduite !== 'confirmer') return { issue: 'sans-reponse', conduite: i.conduite, code: i.code };
    const { publications: page, suite } = i.valeur;
    if (page.length === 0 && suite) {
      o.alertes.signaler('defaut', `journal depuis ${depuis} : une page vide annonce une suite : défaut du site, à corriger dans le code`);
      return { issue: 'sans-reponse', conduite: 'defaut', code: 'page-vide' };
    }
    for (const p of page) {
      const r = juger(p, L, dernier, o);
      if (typeof r === 'string') return { issue: 'rompue', publications, numero: p.numero, raison: `n° ${p.numero} : ${r}` };
      if (o.depuisComplet === true) publications.length = 0; // F12 : `revenir` ne garde que la dernière publication.
      publications.push(r);
      L = r.arrivee;
      dernier = p.numero;
      if (o.arreter?.(r) === true) return { issue: 'lue', publications, fin: L, coupee: true };
    }
    if (!suite) return { issue: 'lue', publications, fin: L };
  }
}
