/**
 * Le classement des publications que le journal du site porte au-delà de C, et `recuperer` en lecture (plan PR-07v
 * § 4.6.2, la ligne R1 du § 4.6.6 ; `03` § 7.3 ; `04` § 5 ; PR07v-D37, D45, D51) : `classerUne` et `planifier`,
 * pures (la table du classement K1 à K7 et celle de `recuperer`, RC1 à RC9, au journal du plan, § 22.2.0), puis
 * `recuperer`, que lancent la commande et la ligne V3 de `verifier`. En 07v-5a, rien ne s'importe : une
 * publication à importer pose `BLOQUE-RECUPERATION` (07v-5b importe).
 *
 * Choix qui peuvent surprendre (PR-07v-5a, 19/11) :
 * - PR07v-D37 : l'origine se lit dans l'approbation (`methode`), jamais dans la clé ; une remise est de venus ;
 * - PR07v-D45 : J2 couvre l'envoi dont la dernière ligne au registre est un refus ou `abandonnee` ;
 * - PR07v-D176 : les J2 se confirment dans l'ordre, jusqu'à la première publication qui n'est pas J2 (à importer,
 *   J1, ou qui attend), jamais au-delà, sous `BLOQUE-RECUPERATION` (R1) comme sans lui : C ne passe jamais une
 *   publication que venus n'a pas ;
 * - PR07v-D177 : une chaîne rompue laisse confirmer les J2 vérifiées avant la rupture, puis elle est J1 ;
 * - PR07v-D178 : la J2 d'un envoi de `faits/` revient d'abord dans `envois/` (le `.json` en dernier), si aucun autre
 *   envoi n'est en cours (D9), puis `confirmer` d'`envoi.ts`, inchangé : une coupure se reprend par la table d'un
 *   envoi (EV2r ou EV-Rr avant « la ligne », EV2c ou EV-Rc après) ;
 * - PR07v-D179 : un `envoiId` de venus jamais envoyé (K4), ou un envoi d'un autre type, motif, base ou arrivée que
 *   la ligne du journal (K2x), est J1 ;
 * - PR07v-D180 : le genre d'import (que 07v-5b lira) se tire du type et de l'origine ; une `premiere`, lue seulement
 *   sans C, s'importe comme une migration ;
 * - PR07v-D181 : sous V3, la vérification confirme les J2, et une J1 y pose `BLOQUE-RECUPERATION` avec l'alerte de
 *   V6 ; une publication à importer attend `recuperer` ;
 * - PR07v-D182 : `recuperer` ne reprend pas d'envoi (il n'envoie rien) ; sans C, il lit depuis 0 et le vide (D122) ;
 *   il rend faux seulement si le journal ne se lit pas ; en 07v-5a, il ne levait jamais `RECUPERATION-EN-ATTENTE` (07v-5c le lève) ;
 * - PR07v-D183 (revue 1, journal § 22.3) : la lecture s'arrête à la première publication qui n'est pas J2 (R-4, F12) ;
 *   sous V3, ce que dit la lecture passe par le rythme de la ligne (R-5, D167), et le texte de `recuperer` revient à la
 *   ligne (R-6) ; « posé » seulement si le blocage ne l'était pas (R-7) ; l'export d'une J2 se juge là où il est, un
 *   rapatriement coupé ne bloque plus (R-3, F17) ; l'accord d'une J2 compare aussi l'approbationId et le SHA-256 du corps
 *   décompressé (R-11, D184), par la règle du site (`accordCorps.ts`, R-9, F2) ; un envoi parti dont les fichiers manquent a son texte (R-12) ;
 * - PR07v-D184 (revue 2, T2-1) : le corps se compare **décompressé** (son SHA-256 sur les octets décompressés, celui du corps
 *   de l'envoi et celui du journal), jamais sur les octets compressés : le site recompresse ce qu'il reçoit, et le gzip
 *   dépend de la version de zlib (D82). Un corps d'envoi absent ou illisible ne s'accorde avec rien (K2x, J1).
 *
 * PR-07v-5b, tranche 2 (19/11 ; journal du plan, § 23.2.0) :
 * - PR07v-D187 : devant une publication à importer, `recuperer` l'importe (`importer` de `recuperer.ts`), puis relit le
 *   journal depuis la nouvelle C : une publication à la fois, la lecture toujours arrêtée à la première qui n'est pas J2
 *   (D183), et `W` recalculée pour chacune ; un import arrêté pose `BLOQUE-RECUPERATION` et son alerte `import` ;
 * - PR07v-D188 : la commande reçoit le travail (`ContexteRecuperer.travail`) ; la vérification, qui n'importe jamais, non ;
 *   sans lui devant une publication à importer, `recuperer` lève (F4) ;
 * - PR07v-D189 : une approbation `importee` sans ligne au registre est un import coupé entre ses deux dernières lignes :
 *   l'`envoiId` se lit inconnu, et l'import reprend (il se lisait « jamais envoyé », J1).
 *
 * PR-07v-5c (20/11 ; la table FR au journal du plan, § 24.0) :
 * - quand plus rien n'est à importer, la commande finit par `terminer` (`controle.ts`) : R4 lève `RECUPERATION-EN-ATTENTE`,
 *   R5 et R6 jugent le contrôle final ; sous `BLOQUE-RECUPERATION`, rien n'est importé ni contrôlé (R1) ;
 * - PR07v-D197 : sous V3, la vérification ne contrôle ni ne lève (elle n'a pas les données de travail, D188) : la commande le fera ;
 * - PR07v-D196 (T3-4 de 07v-5a, D155) : une remise de venus au corps écrit absent ou abîmé s'accorde par son envoi seul (`accordDe`).
 *
 * PR-07v-6b (22/11 ; la table 2, RE1 à RE10, au journal du plan, § 26.1.0) :
 * - PR07v-D226 : un import qui attend (l'écrivain trouve le verrou de la chaîne tenu ailleurs, code 4) ne pose rien, ne
 *   signale rien et finit la commande avec `fait` vrai, comme l'attente D9 ; le `recuperer` suivant reprend son plan.
 *
 * PR-07b-5b (23/11, T-SORTIE, PR07b-D18, D32) : chaque sortie de la commande porte son issue fermée (`sortie.ts`) et,
 * quand une publication attend ou bloque, son numéro, que la ligne de sortie rend à l'écran ; les sorties propres à la
 * vérification (V3, `finV3`) n'ont pas d'issue : ce sont des `fait` de `verifier`, qui n'en lit que le texte. Seules
 * `sans-reponse` et `attend-envoi`, rendues avant la branche V3, gardent leur issue, que `verifier` ignore (T1-6).
 *
 * PR-07b-8, tranche 8.1 (23/11 ; T-FICHIERS, plan PR-07b § 3.16 ; PR07b-D19, D40) : chaque pose de `BLOQUE-RECUPERATION`
 * est précédée de l'écriture du fichier qui la décrit (X1) ou de l'effacement de tout fichier ancien (X2, la pose nouvelle
 * sous V3 comprise : l'invariant l'emporte sur X7, qui vaut pour les sorties de `verifier` sans pose) ; un refus de
 * l'écrivain n'a rien à écrire (X4 : X3 a effacé). Une panne de ces fichiers ne retient jamais le blocage : le motif la dit (K4).
 *
 * PR07c-D19 (2026-11-24) : `retourAdmis` (`--admettre-retour`) ne vaut qu'au premier tour ; refusé sans blocage, avant toute
 * lecture ; sinon jugé dans la lecture qui importe, puis `BLOQUE-RECUPERATION` levé par `lever`, juste avant l'import.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { corpsEnAccord, estRemise } from '../lib/catalog/accordCorps.ts';
import { EMPREINTE_VIDE, TABLES } from '../lib/catalog/empreinte.ts';
import { decompresserBorne } from '../lib/catalog/exportComplet.ts';
import { ENVOI_DECOMPRESSE_MAX } from '../lib/catalog/plafonds.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { dire, refusDAdmission } from './admettreRetour.ts';
import type { RetourAdmis } from './admettreRetour.ts';
import { BLOQUE, lever, poser } from './blocages.ts';
import { blocagePresent, chemins, ErreurDossier, lireJson } from './dossier.ts';
import { confirmer, enCours, exportJuge, fichier, SCHEMA_ENVOI } from './envoi.ts';
import type { Contexte, EnvoiEcrit } from './envoi.ts';
import { noterFichiers } from './fichiersConflit.ts';
import { lireJournal, origineDe, remisesDeVenus } from './journal.ts';
import type { Etape, Lecture, Origine, PublicationLue } from './journal.ts';
import { dernieresParEnvoi, derniereConfirmee, estConfirmation, exportDe, lireApprobations, lirePublications } from './registres.ts';
import type { LigneApprobation, LignePublication } from './registres.ts';
import type { PortAlertes } from './ports.ts';
import { terminer } from './controle.ts';
import { importer } from './recuperer.ts';
import type { Issue, Travail } from './recuperer.ts';
import type { Resultat } from './retraits.ts';
import type { IssueRecuperer } from './sortie.ts';

/** L'`envoiId` chez venus (journal § 22.2.0). */
export type Chez = 'inconnu' | 'en-attente' | 'confirme' | 'jamais-envoye';
export type Genre = 'conflit-retraits' | 'conflit' | 'retour';
export interface Classement { ligne: string; classe: 'J1' | 'J2' | 'J3' | 'J4 bis'; genre?: Genre; raison: string }
export interface Plan {
  j2: PublicationLue[];
  arret?: { quoi: 'attendre' | 'importer' | 'historique'; numero?: number; raison?: string; publication?: PublicationLue; classement?: Classement };
}

/** D180 : le genre d'import d'une J3 ou J4 bis. */
const genreDe = (o: Origine, type: string, motif: string): Genre => (type === 'lot' ? (o === 'poste' ? 'conflit-retraits' : 'conflit') : motif === 'retour' ? 'retour' : 'conflit');

/** La table du classement (K1 à K7), pure. */
export function classerUne(e: { origine: Origine; chez: Chez; accord: boolean; type: string; motif: string; envoiId?: string; /** R-12 : l'approbation est utilisée (l'envoi est parti) et ses fichiers manquent. */ partiSansFichiers?: boolean }): Classement {
  const id = e.envoiId === undefined ? '' : ` ${e.envoiId}`;
  const J1 = (ligne: string, raison: string): Classement => ({ ligne, classe: 'J1', raison });
  if (e.origine === 'aucune') return J1('K1', 'ni approbation ni remise');
  if (e.origine === 'poste') return e.chez === 'inconnu' ? { ligne: 'K6', classe: 'J3', genre: genreDe('poste', e.type, e.motif), raison: 'du poste' } : J1('K7', `une publication du poste dont venus connaît l’envoiId (J3x)${id}`);
  switch (e.chez) {
    case 'en-attente': return e.accord ? { ligne: 'K2', classe: 'J2', raison: 'un envoi de venus' } : J1('K2x', `l’envoi${id} de venus n’a pas le type, le motif, la base, l’arrivée, l’approbation ou le corps de la publication (ou ses fichiers manquent)`);
    case 'confirme': return J1('K3', `l’envoi${id} de venus est déjà confirmé (J4) : venus l’aurait déjà`);
    case 'jamais-envoye': return J1('K4', e.partiSansFichiers === true ? `l’envoi${id} est parti (son approbation est utilisée), mais ses fichiers manquent et le registre n’en a pas la ligne` : `un envoi que venus n’a jamais envoyé${id}`);
    default: return { ligne: 'K5', classe: 'J4 bis', genre: genreDe('venus', e.type, e.motif), raison: 'de venus, inconnue d’elle : venus a été restaurée en retard' };
  }
}

/** La table de `recuperer` (RC1 à RC8), pure : les J2 dans l'ordre, jusqu'au premier arrêt (D176, D177). */
export function planifier(l: Lecture, classer: (p: PublicationLue) => Classement): Plan {
  if (l.issue === 'sans-reponse') return { j2: [], arret: { quoi: 'attendre', raison: `${l.conduite} ${l.code}` } };
  const j2: PublicationLue[] = [];
  for (const p of l.publications) {
    const k = classer(p);
    if (k.classe === 'J2') {
      j2.push(p);
      continue;
    }
    return { j2, arret: k.classe === 'J1' ? { quoi: 'historique', numero: p.numero, raison: `n° ${p.numero} : ${k.raison}` } : { quoi: 'importer', numero: p.numero, publication: p, classement: k } };
  }
  return l.issue === 'rompue' ? { j2, arret: { quoi: 'historique', numero: l.numero, raison: l.raison } } : { j2 };
}

/** `corpsSha256` : le SHA-256 des octets décompressés du `.corps.gz` de l'envoi, absent si le fichier manque ou est abîmé (D184). */
interface ChezVenus { chez: Chez; envoi?: EnvoiEcrit; lieu: 'envois' | 'faits' | 'absent'; partiSansFichiers?: boolean; corpsSha256?: string }

/** D184 : le SHA-256 du corps de l'envoi `id` décompressé ; `undefined` si le fichier manque ou ne se décompresse pas (borne comprise). */
function corpsDecompresseSha(d: string, lieu: 'envois' | 'faits', id: string): string | undefined {
  // R-3 : un rapatriement coupé peut avoir ramené le corps dans envois/ quand le `.json` est encore dans faits/.
  const f = [join(chemins(d)[lieu], `${id}.corps.gz`), join(chemins(d).envois, `${id}.corps.gz`)].find((c) => existsSync(c));
  if (f === undefined) return undefined;
  const { octets } = decompresserBorne(readFileSync(f), ENVOI_DECOMPRESSE_MAX, 'il');
  return octets === undefined ? undefined : createHash('sha256').update(octets).digest('hex');
}
/** L'`envoiId` chez venus : la dernière ligne au registre (D45), l'envoi écrit (illisible : arrêt, F4), ses approbations. */
function chezVenus(d: string, id: string, dernieres: ReadonlyMap<string, LignePublication>, approbations: readonly LigneApprobation[]): ChezVenus {
  const lieu = existsSync(join(chemins(d).envois, `${id}.json`)) ? 'envois' : existsSync(join(chemins(d).faits, `${id}.json`)) ? 'faits' : 'absent';
  const envoi = lieu === 'absent' ? undefined : lireJson(join(chemins(d)[lieu], `${id}.json`), SCHEMA_ENVOI, `${lieu === 'faits' ? 'envois/faits' : 'envois'}/${id}.json`);
  const corpsSha256 = lieu === 'absent' ? undefined : corpsDecompresseSha(d, lieu, id);
  const l = dernieres.get(id);
  if (l !== undefined) return { chez: estConfirmation(l.resultat) ? 'confirme' : 'en-attente', envoi, lieu, corpsSha256 };
  const decision = approbations.filter((a) => a.envoiId === id).at(-1)?.decision;
  if (lieu === 'envois') return { chez: envoi?.motif === 'remise' || decision === 'utilisee' ? 'en-attente' : 'jamais-envoye', envoi, lieu, corpsSha256 };
  // PR07v-D189 : une approbation `importee` seule est un import coupé entre ses deux lignes (§ 4.6.4, étape 6) : inconnu, l'import reprend.
  return { chez: lieu === 'faits' || (decision !== undefined && decision !== 'importee') ? 'jamais-envoye' : 'inconnu', envoi, lieu, corpsSha256, partiSansFichiers: lieu === 'absent' && decision === 'utilisee' };
}

/**
 * K2, R-11, D184 : l'envoi écrit dit ce que dit la publication (type, motif, base, arrivée, approbationId : `corpsEnAccord`, la règle du site, F2) et son corps, décompressé, est celui du journal (SHA-256 des octets décompressés, jamais des compressés).
 * PR07v-D196 (CA4, T3-4 de 07v-5a) : une remise de venus dont le corps écrit est absent ou abîmé s'accorde par son envoi seul : sans événement ni approbation, ses lignes sont entières dans l'empreinte de l'arrivée, que la chaîne rejouée a prouvée.
 */
const accordDe = (c: ChezVenus, p: PublicationLue): boolean => c.envoi !== undefined && corpsEnAccord({ ...p.corps, ...(p.approbation === undefined ? {} : { approbation: p.approbation }) }, { type: c.envoi.action, motif: c.envoi.motif, base: c.envoi.base, apres: c.envoi.apres, approbationId: c.envoi.approbationId }) && (c.corpsSha256 === p.corpsSha256 || (estRemise(p) && c.corpsSha256 === undefined));

/** R-3 : le fichier d'export d'une J2 là où il est : celui du lieu de son `.json`, ou, si un rapatriement coupé l'a déjà ramené dans `envois/`, celui-là. */
function exportOu(ctx: Contexte, c: ChezVenus, id: string): string {
  const ici = fichier(ctx, c.lieu === 'faits' ? 'faits' : 'envois', id, '.export.gz');
  const ramene = fichier(ctx, 'envois', id, '.export.gz');
  return c.lieu === 'faits' && !existsSync(ici) && existsSync(ramene) ? ramene : ici;
}

/** D178 : un envoi de `faits/` revient dans `envois/`, le `.json` en dernier : tant qu'il n'y est pas, l'envoi reste terminé. */
function rapatrier(d: string, id: string): void {
  for (const s of ['.export.gz', '.corps.gz', '.json']) if (existsSync(join(chemins(d).faits, `${id}${s}`))) renameSync(join(chemins(d).faits, `${id}${s}`), join(chemins(d).envois, `${id}${s}`));
}

const VIDES = Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes;
const decrire = (p: PublicationLue): string => (p.type === 'lot' ? 'un lot' : `un renvoi complet ${p.motif}`);

/** D188 : le contexte de `recuperer` ; `travail`, ce que l'import reçoit : la commande le donne, la vérification (qui n'importe pas) non. */
export type ContexteRecuperer = Contexte & { travail?: Travail; /** PR07c-D19 : `--admettre-retour`, jugé au premier tour seul (`admettreRetour.ts`). */ retourAdmis?: RetourAdmis };
/** Ce que rend `recuperer` : son issue et, quand une publication attend ou bloque, son numéro (T-SORTIE) ; sans issue pour les sorties de la branche V3 (`finV3`), qui ne passent pas par `principal`. */
export type FinRecuperer = Resultat & { issue?: IssueRecuperer; donnees?: { numero: number } };

/**
 * `recuperer` : lit le journal depuis C, classe, confirme les J2, puis, devant la première publication à importer,
 * l'importe (`importer`, 07v-5b) et recommence depuis la nouvelle C (D187), jusqu'à ce que rien ne reste à importer, ou
 * qu'un arrêt pose `BLOQUE-RECUPERATION` (journal § 22.2.0 et § 23.2.0). `verification` : sous V3, ce que dit la
 * vérification (le rythme de sa ligne) ; une publication à importer y attend `recuperer`, et une J1 a l'alerte de V6 (D181).
 */
export async function recuperer(ctx: ContexteRecuperer, verification?: (cause: string, texte: string) => void): Promise<FinRecuperer> {
  const faits: string[] = [];
  let admis = ctx.retourAdmis;
  for (;;) {
    const fin = await tour(ctx, faits, verification, admis);
    admis = undefined; // D19 : le retour admis est importé par ce tour ; les suivants relisent sans l'option
    if (fin !== undefined) return fin;
  }
}

/** Un tour de `recuperer`, depuis la C du moment : la fin de la commande, ou rien quand une publication vient d'être importée (D187). */
async function tour(ctx: ContexteRecuperer, faits: string[], verification?: (cause: string, texte: string) => void, admis?: RetourAdmis): Promise<FinRecuperer | undefined> {
  const d = ctx.dossier;
  // F17-R1 à R3, R6 : les registres, l'export de C, les remises connues et les blocages, lus avant toute écriture.
  const pubs = lirePublications(d);
  const approbations = lireApprobations(d);
  const c = derniereConfirmee(pubs);
  const depart: Etape = c === undefined ? { point: { numero: 0, empreinte: EMPREINTE_VIDE }, lignes: VIDES } : { point: c, lignes: exportDe(d, c.numero, c.empreinte) };
  const remises = remisesDeVenus(d);
  let bloque = blocagePresent(d).includes(BLOQUE.recuperationBloquee);
  // D19 : sans blocage, rien à admettre ; le refus vient avant toute lecture.
  if (admis !== undefined && !bloque) return { fait: false, texte: `recuperer : ${dire(admis)} refusé : BLOQUE-RECUPERATION n’est pas posé : rien n’est lu ni écrit` };
  // F17-R5 : chaque envoiId cherché chez venus, avant la première confirmation. R-4 (D183) : la lecture s'arrête à la première publication qui n'est pas J2.
  const dernieres = dernieresParEnvoi(pubs);
  const chez = new Map<string, ChezVenus>();
  const v = (p: PublicationLue): ChezVenus => {
    if (!chez.has(p.envoiId)) chez.set(p.envoiId, chezVenus(d, p.envoiId, dernieres, approbations));
    return chez.get(p.envoiId) as ChezVenus;
  };
  const classer = (p: PublicationLue): Classement => classerUne({ origine: origineDe(p), chez: v(p).chez, accord: accordDe(v(p), p), type: p.type, motif: p.motif, envoiId: p.envoiId, partiSansFichiers: v(p).partiSansFichiers });
  // R-5 (D183) : sous V3, ce que dit la lecture passe par le rythme de la ligne, comme les défauts du client (D167) ; seules les confirmations, qui ne se répètent pas, et la commande partent par les ports bruts.
  const alertesLecture: PortAlertes = verification === undefined ? ctx.ports.alertes : { signaler: (cause, texte) => (verification(cause, texte), true) };
  const lu = await lireJournal({ client: ctx.client, depart, remises, alertes: alertesLecture, arreter: (p) => classer(p).classe !== 'J2', retourAdmis: admis });
  const nC = depart.point.numero;
  const deja = (): string => faits.map((f) => `${f} ; `).join('');
  // T1-3 (F4) : l'issue est obligatoire pour une sortie de la commande ; seule la branche V3 (`finV3`) n'en a pas.
  const fin = (issue: IssueRecuperer, texte: string, numero?: number): FinRecuperer => ({ fait: true, texte: `recuperer : ${deja()}${texte}`, issue, donnees: numero === undefined ? undefined : { numero } });
  const finV3 = (texte: string): FinRecuperer => ({ fait: true, texte: `recuperer : ${deja()}${texte}` });
  if (lu.issue === 'sans-reponse') return { fait: false, issue: 'sans-reponse', texte: `recuperer : ${deja()}le journal du site ne se lit pas (${lu.conduite} ${lu.code}) : rien n’est fait ; le suivant relit depuis le n° ${nC}` };
  const plan = planifier(lu, classer);
  if (admis !== undefined) {
    // D19 (F17) : la lecture qui importe a jugé le retour ; le blocage ne se lève qu'ensuite, juste avant l'import.
    const refus = refusDAdmission(admis, plan, nC);
    if (refus !== undefined) return { fait: false, texte: `recuperer : ${refus}` };
    const l = lever(d, BLOQUE.recuperationBloquee, ctx.ports.alertes);
    if (!l.fait) return { fait: false, texte: `recuperer : ${dire(admis)} refusé : ${l.texte}` };
    bloque = false;
    faits.push(`BLOQUE-RECUPERATION levé par ${dire(admis)}`);
  }
  // R-3 (D183) : l'export de chaque J2 se juge là où il est, dans faits/ ou, si un rapatriement coupé l'a déjà ramené, dans envois/.
  for (const p of plan.j2) exportJuge(exportOu(ctx, v(p), p.envoiId), p.apres, `envoi ${p.envoiId} (J2, n° ${p.numero})`);
  const confirmees: number[] = [];
  let attente = '';
  let attendu: number | undefined;
  for (const p of plan.j2) {
    const { lieu, envoi } = v(p);
    if (lieu === 'faits') {
      const autres = enCours(d).filter((id) => id !== p.envoiId); // F17-R7 (D9)
      if (autres.length > 0) {
        attendu = p.numero;
        attente = `la publication n° ${p.numero} de venus (l’envoi abandonné ${p.envoiId}) attend : l’envoi ${autres.join(', ')} est en cours (D9) ; une fois celui-ci terminé, le recuperer suivant la confirme`;
        break;
      }
      rapatrier(d, p.envoiId);
    }
    confirmer(ctx, envoi as EnvoiEcrit, { resultat: 'applique', dureeMs: 0, copieEchec: false, instantaneRefuse: false });
    confirmees.push(p.numero);
  }
  if (confirmees.length > 0) faits.push(`${confirmees.length} publication${confirmees.length > 1 ? 's' : ''} de venus confirmée${confirmees.length > 1 ? 's' : ''} (n° ${confirmees.join(', ')})`);
  if (attente !== '') return fin('attend-envoi', attente, attendu);
  const a = plan.arret;
  if (a === undefined) {
    const debut = faits.length === 0 ? `rien à récupérer après le n° ${nC} ; ` : '';
    // PR07v-D197 (FR2) : la vérification n'a pas les données de travail (D188) : elle ne contrôle ni ne lève.
    if (verification !== undefined) return finV3(`${debut}rien à importer ; RECUPERATION-EN-ATTENTE reste : la commande recuperer le lève si le contrôle final passe`);
    if (bloque) return fin('sous-blocage', `${debut}sous BLOQUE-RECUPERATION, rien n’est importé ni contrôlé (R1) ; RECUPERATION-EN-ATTENTE, s’il est posé, reste`); // FR3b
    const t = terminer(ctx, `recuperer : ${deja()}${debut}`); // R4 à R6 (07v-5c, `controle.ts`)
    return fin(t.issue, `${debut}${t.texte}`);
  }
  if (verification !== undefined) {
    // R-6 (D183) : sous V3, ce que dit `recuperer` revient à la ligne de la vérification, même quand il n'y a rien à alerter (l'attente D9, une publication à importer).
    if (a.quoi === 'importer') return finV3(`la publication n° ${a.numero} attend recuperer`);
    const texte = `historique inexplicable : ${a.raison} : BLOQUE-RECUPERATION posé ; aucune action${bloque ? '' : noterFichiers(d)}`; // X2 sur une pose nouvelle ; déjà posé : X7
    // R-7 (D183) : « posé » seulement si ce `recuperer` vient de le poser ; l'alerte, qui passe par le rythme, garde un texte stable d'une vérification à l'autre.
    const neuf = poser(d, BLOQUE.recuperationBloquee, ctx.horloge(), texte);
    verification('historique', `historique inexplicable : ${a.raison} : BLOQUE-RECUPERATION en place ; aucune action`);
    return finV3(neuf ? texte : texte.replace('BLOQUE-RECUPERATION posé', 'BLOQUE-RECUPERATION toujours posé'));
  }
  if (bloque) return fin('sous-blocage', `sous BLOQUE-RECUPERATION, seules les publications de venus se confirment (R1) : arrêt au n° ${a.numero}, rien d’autre`, a.numero);
  let texte = `historique inexplicable : ${a.raison} : BLOQUE-RECUPERATION posé ; aucune action`;
  if (a.quoi === 'importer') {
    const p = a.publication as PublicationLue;
    const k = a.classement as Classement;
    // D188 (F4) : sans les données de travail, l'import ne se fait pas, et rien ne le cache.
    if (ctx.travail === undefined) throw new Error(`recuperer : la publication n° ${a.numero} est à importer, et la commande n’a pas reçu les données de travail`);
    let i: Issue;
    try {
      i = importer(ctx, ctx.travail, p, k);
    } catch (e) {
      // R-7 (F4, F8) : un arrêt nommé de l'import ne fait pas perdre ce que la commande a déjà importé.
      if (!(e instanceof ErreurDossier) || faits.length === 0) throw e;
      throw new ErreurDossier(`recuperer : ${deja()}${e.message}`);
    }
    if (i.importee) {
      faits.push(`publication n° ${a.numero} importée (${k.classe}, ${decrire(p)})`);
      return undefined; // D187 : relire depuis la nouvelle C
    }
    // D226 (RE2, RE5) : l'écrivain attend le verrou de la chaîne : rien n'est posé ni signalé, la commande n'a pas échoué.
    if (i.attendre === true) return fin('attend-tour', `la publication n° ${a.numero} (${k.classe}, ${k.raison} ; ${decrire(p)}) attend : ${i.raison} ; rien n’est posé, le recuperer suivant reprend son plan imports/${a.numero}.json`, a.numero);
    // X4 : un plan écrit a déjà tout effacé (X3). X1 : le conflit ; X2 : un arrêt sans valeurs (le journal local en désaccord).
    const conflit = i.valeurs === undefined ? undefined : { numero: a.numero as number, entites: i.valeurs };
    const panne = i.planEcrit ? '' : noterFichiers(d, conflit);
    const detail = conflit === undefined ? ' ni dans imports/' : panne === '' ? ` ; le détail est dans imports/${a.numero}.conflit.json` : '';
    texte = `la publication n° ${a.numero} (${k.classe}, ${k.raison} ; ${decrire(p)}) : ${i.raison} : BLOQUE-RECUPERATION posé ; ${i.planEcrit ? `le plan imports/${a.numero}.json reste, la publication n’est pas notée importée` : `rien n’est écrit dans les données de travail${detail}`}${panne}`;
  } else texte += noterFichiers(d);
  ctx.travail?.apres?.('fichiers'); // F17 : l'instant juste avant la pose
  poser(d, BLOQUE.recuperationBloquee, ctx.horloge(), texte); // F17-R9, F17-I11 : le blocage, puis son alerte
  ctx.ports.alertes.signaler(a.quoi === 'importer' ? 'import' : 'historique', `recuperer : ${texte}`);
  return fin('bloque', texte, a.numero);
}
