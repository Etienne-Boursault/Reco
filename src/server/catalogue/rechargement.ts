/**
 * La table du rechargement en marche (plan PR-04 § 5.6 et § 16 ; annexe
 * `instantane-base.md` § 6 : R1 à R9), en fonctions pures : ce que la seconde
 * fait de la ligne d'état lue, si une lecture complète est prise, et si un
 * refus se mémorise ; avec le contrat de la base (`AccesBase`) et les deux
 * lectures en instantanés, de la base et de la copie. `service.ts` les
 * applique ; sorti de `service.ts` quand celui-ci a dépassé 400 lignes (plan
 * § 9 ; revue 1 de PR-04b-2).
 *
 * Choix qui peuvent surprendre :
 * - PR04-D77 : la garde R8 (le couple refusé) et celle d'une lecture en
 *   erreur (PR04-D83) se placent devant toute lecture complète (R6, R9) ; R3,
 *   R4 et R7, qui ne lisent rien, posent leur cause ;
 * - PR04-D83 (le coordinateur, revue 1 de PR-04b-2) : une lecture complète en
 *   erreur ne mémorise pas son couple (c'est une panne, pas un contenu
 *   refusé), mais la suivante pour ce même couple attend 30 s ; la requête
 *   simple de chaque seconde continue ;
 * - PR04-D70 : une lecture complète est prise si son couple est plus récent
 *   que le servi, ou, servi depuis la copie, si c'est le couple servi (R6) ;
 * - revue 1 de PR-04b-2 (M1) : un refus ne compte (cause et mémoire) que pour
 *   un couple que la seconde relirait : plus récent que le servi, ou le couple
 *   servi depuis la copie (R6, § 16 point 2). Un couple plus ancien, ou celui
 *   de la base déjà servie, n'est pas un refus : R4 ou R5 le traitent.
 */
import type { Lecture } from '../bdd/lecture.ts';
import type { EntreeBase, EntreeCopie } from './demarrage.ts';
import type { CopieLue } from './donneesSite.ts';
import { construireInstantane } from './instantane.ts';
import type { Instantane, Origine } from './instantane.ts';
import type { CauseService } from './service.ts';

export const DELAI_CHARGEMENT = 30_000;

export type Couple = { numero: number; empreinte: string };
export type ResultatMigrer = { statut: 'ok' | 'base-en-avance' } | { statut: 'injoignable' | 'echec'; motif: string };
export type LigneEtat = ({ statut: 'lue' } & Couple) | { statut: 'aucune' } | { statut: 'erreur'; motif: string };
export type LecturePublication = Lecture | { statut: 'erreur'; motif: string };

/** Ce que le service demande à la base ; une panne attendue est rendue, jamais levée. */
export interface AccesBase {
  migrer(): Promise<ResultatMigrer>;
  lireEtat(): Promise<LigneEtat>;
  lirePublication(): Promise<LecturePublication>;
}

/** Une lecture de la base, rangée pour la décision (`demarrage.ts`). */
export interface Lue {
  entree: EntreeBase;
  instantane?: Instantane;
  /** Le couple que la lecture complète a rendu, quand elle l'a rendu. */
  lu?: Couple;
}

/** Les causes que la base revenue au couple servi efface (R5, PR04-D71). */
export const CAUSES_R5: readonly CauseService[] = ['base-perdue', 'sans-ligne-d-etat', 'base-vide', 'base-en-retard', 'lecture-refusee'];

export type Servi = Couple & { origine: Origine };
export type Action =
  | { faire: 'poser'; cause: CauseService; motif: string }
  | { faire: 'effacer-r5' }
  | { faire: 'rien' }
  | { faire: 'lire'; demande: Couple };

export const meme = (a: Couple, b: Couple): boolean => a.numero === b.numero && a.empreinte === b.empreinte;

/** Ce que la seconde fait de la ligne d'état ; `oublier` : le couple refusé est à oublier (la ligne en dit un autre). */
export function actionDeLaSeconde(
  l: LigneEtat, servi: Servi, refuse: Couple | null, panne: { couple: Couple; jusqua: number } | null, maintenant: number, id: string,
): { action: Action; oublier: boolean } {
  if (l.statut === 'erreur') return { action: { faire: 'poser', cause: 'base-perdue', motif: l.motif }, oublier: false }; // R1
  if (l.statut === 'aucune') return { action: { faire: 'poser', cause: 'sans-ligne-d-etat', motif: `aucune ligne d’état pour ${id}` }, oublier: false }; // R2
  const oublier = refuse !== null && !meme(refuse, l);
  const poser = (cause: CauseService, motif: string) => ({ action: { faire: 'poser', cause, motif } as Action, oublier });
  if (l.numero === 0) return poser('base-vide', `la base est au numéro 0, le servi au ${servi.numero}`); // R3
  if (l.numero < servi.numero) return poser('base-en-retard', `base ${l.numero}, servi ${servi.numero}`); // R4
  if (l.numero === servi.numero) {
    if (l.empreinte !== servi.empreinte) return poser('deux-contenus', `base et servi au numéro ${l.numero}, d’empreintes différentes`); // R7
    if (servi.origine === 'base') return { action: { faire: 'effacer-r5' }, oublier }; // R5
  }
  if (refuse !== null && !oublier) return { action: { faire: 'rien' }, oublier }; // R8
  if (panne !== null && meme(panne.couple, l) && maintenant < panne.jusqua) return { action: { faire: 'rien' }, oublier }; // PR04-D83
  return { action: { faire: 'lire', demande: { numero: l.numero, empreinte: l.empreinte } }, oublier }; // R6, R9
}

/**
 * Un couple que la seconde attend : plus récent que le servi, ou, servi depuis la copie, le couple
 * servi (R6). Une seule règle pour deux usages (F2) : une lecture complète de ce couple est prise
 * (PR04-D70) ; un refus de ce couple compte, cause et mémoire (revue 1 de PR-04b-2, M1).
 */
export const estAttendu = (couple: Couple, servi: Servi): boolean => couple.numero > servi.numero || (servi.origine === 'copie' && meme(couple, servi));

/** La base lue en entier, vérifiée ; sa classe pour la décision ; au plus 30 s par `borner` (PR04-D33). */
export async function lireBase(
  lecture: Promise<LecturePublication>, id: string, maintenant: () => number, borner: <T>(p: Promise<T>, enRetard: T) => Promise<T>,
): Promise<Lue> {
  const l = await borner<LecturePublication>(lecture, { statut: 'erreur', motif: `chargement abandonné au bout de ${DELAI_CHARGEMENT / 1000} s` });
  if (l.statut === 'erreur') return { entree: { classe: 'injoignable', motif: l.motif } };
  if (l.statut === 'invalide') return { entree: { classe: 'invalide', motif: `lecture invalide : ${l.motif}${l.table ? ` (${l.table})` : ''}` } };
  const lu = { numero: l.numero, empreinte: l.empreinteEnregistree };
  const c = construireInstantane('base', { source: id, ...lu }, { textes: l.textes }, { maintenant, publieLe: l.publieLe });
  if (c.statut === 'refuse') return { entree: { classe: 'invalide', motif: `${c.motif} : ${c.detail}` }, lu };
  if (c.instantane.numero === 0) return { entree: { classe: 'vide' }, instantane: c.instantane, lu };
  return { entree: { classe: 'saine', ...lu }, instantane: c.instantane, lu };
}

/**
 * La copie lue, vérifiée : PR04-D57, elle n'est intègre qu'après l'instantané, règles comprises ; un refus la rend illisible.
 * L'instantané porte la date de l'en-tête `v: 2` (PR07-D16, PR-07-3b) ; une copie `v: 1` n'en a pas.
 */
export async function lireCopieVerifiee(lecture: Promise<CopieLue>, id: string, maintenant: () => number): Promise<{ entree: EntreeCopie; instantane?: Instantane }> {
  const c = await lecture;
  if (c.classe !== 'lue') return { entree: c };
  const date = c.publieLe === undefined ? {} : { publieLe: c.publieLe };
  const i = construireInstantane('copie', { source: id, numero: c.numero, empreinte: c.empreinte }, { lignes: c.lignes, empreinte: c.empreinte }, { maintenant, ...date });
  if (i.statut === 'refuse') return { entree: { classe: 'illisible', motif: `copie refusée, ${i.motif} : ${i.detail}` } };
  return { entree: { classe: 'integre', numero: c.numero, empreinte: c.empreinte }, instantane: i.instantane };
}
