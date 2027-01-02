/**
 * La table d'états d'un envoi (plan PR-07v § 4.2.2 ; `03` § 5 ; PR07v-D74, D86, D139), pure, jouée
 * entière par COUPE-T (`tests/publieur/envoiTable.test.ts`) : `ligneDe` rend la ligne et son action,
 * `expireeA` juge l'expiration à l'heure de venus, `classer` lit `etat` vu de l'arrivée de l'envoi.
 *
 * PR-10 (24/11/2026, plan § 7.3) : sortie telle quelle d'`envoi.ts`, qui la réexporte, pour que ce
 * fichier reste sous le plafond de 500 lignes quand les tranches 3 et 11 y ajoutent la conduite `deposer` (R1.12 : `envoi.ts` en a 467).
 */
import type { EtatLu, Issue } from './reponses.ts';
import type { LigneApprobation, Point } from './registres.ts';

export type LectureEtat = 'arrivee' | 'inutile' | 'au-dela' | 'ailleurs' | 'avant';
export interface Entrees {
  lieu: 'absent' | 'envois' | 'faits';
  approbation: LigneApprobation['decision'] | 'aucune';
  registre: 'aucune' | 'confirmation' | 'refus';
  blocage: boolean;
  expiree: boolean;
  etat: LectureEtat;
}
export type Action = 'ecrire' | 'expirer' | 'refuser' | 'marquer' | 'deplacer' | 'confirmer' | 'renvoyer' | 'finir' | 'rien' | 'remise' | 'impossible';

const LIGNES: Readonly<Record<string, string>> = {
  'absent/approuvee/aucune': 'EV0', 'absent/expiree/aucune': 'EV4', 'envois/approuvee/aucune': 'EV1', 'envois/expiree/aucune': 'EV1x',
  'envois/utilisee/aucune': 'EV2', 'envois/utilisee/confirmation': 'EV2c', 'envois/utilisee/refus': 'EV2r',
  'faits/utilisee/confirmation': 'EV3', 'faits/utilisee/refus': 'EV4', 'faits/expiree/aucune': 'EV4',
  'faits/aucune/confirmation': 'EV-R3', 'faits/aucune/refus': 'EV-R3',
  'envois/aucune/aucune': 'EV-R', 'envois/aucune/confirmation': 'EV-Rc', 'envois/aucune/refus': 'EV-Rr',
};

function actionDe(ligne: string, e: Entrees): Action {
  switch (ligne) {
    case 'EV0': return e.expiree ? 'expirer' : e.blocage ? 'refuser' : 'ecrire';
    case 'EV1': return e.expiree ? 'expirer' : e.blocage ? 'rien' : 'marquer';
    case 'EV1x': case 'EV2r': case 'EV-Rr': return 'deplacer';
    case 'EV2': return e.etat === 'arrivee' ? 'confirmer' : e.etat === 'avant' && !e.blocage ? 'renvoyer' : 'rien';
    case 'EV2c': case 'EV-Rc': return 'finir';
    // D36 : la base à l'arrivée, confirmée d'abord ; D35 : sous un blocage, rien ; le reste, le juge (D139).
    case 'EV-R': return e.etat === 'arrivee' ? 'confirmer' : e.etat === 'inutile' || e.blocage ? 'rien' : 'remise';
    case 'impossible': return 'impossible';
    default: return 'rien'; // EV3, EV4, EVi, EV-R3
  }
}

/** La ligne de la table du § 4.2.2 pour ces entrées, et ce qu'elle fait. */
export function ligneDe(e: Entrees): { ligne: string; action: Action } {
  const ligne = LIGNES[`${e.lieu}/${e.approbation}/${e.registre}`]
    ?? (e.approbation === 'importee' && e.lieu === 'absent' ? 'EVi' : 'impossible');
  return { ligne, action: actionDe(ligne, e) };
}

const JOUR = 86_400_000;
const CINQ_MINUTES = 300_000;
/** Expirée à l'heure de venus : plus de 24 h après `le`, ou `le` plus de 5 min dans l'avenir (`03` § 5). */
export const expireeA = (le: string, maintenant: number): boolean => maintenant - Date.parse(le) > JOUR || Date.parse(le) - maintenant > CINQ_MINUTES;

/** Où `etat` montre le site, vu de l'arrivée de l'envoi. */
export function classer(i: Issue<EtatLu>, apres: Point): LectureEtat {
  if (i.conduite !== 'confirmer') return 'inutile';
  const b = i.valeur.base;
  if (b.statut !== 'lue' || b.numero < apres.numero) return 'avant';
  if (b.numero > apres.numero) return 'au-dela';
  return b.empreinteEnregistree === apres.empreinte ? 'arrivee' : 'ailleurs';
}
