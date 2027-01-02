/**
 * La table de l'étape 2 bis, la base en retard (`03` § 4.1, § 8.2 ; plan PR-07 § 4.2.2 ; annexe
 * `publication-site.md`, BR1 à BR5) : fonctions pures, sur les entrées lues sous le verrou.
 *
 * Choix qui peuvent surprendre (PR-07-2, 17/11) :
 * - PR07-D42 : la condition de `03` § 4.1 en tête ; une base qui n'est pas en retard va à l'étape
 *   3, lot comme renvoi complet ; base en retard, l'envoi du témoin, lot **ou** renvoi complet,
 *   passe s'il est le plus récent connu (`nT = H`) : un témoin plus bas que l'instantané servi ou
 *   que la copie ne se réécrit jamais ;
 * - PR07-D9 : un témoin ou une copie illisibles ne comptent pour rien ; à numéro égal, la copie et
 *   l'instantané servi ne comptent que par leur numéro ;
 * - PR07-D43 : `etatDuRetard` rend `aDepasser` (`H`) sans l'envoi, pour la réponse 409 et pour
 *   `etat` (07-4) : venus le lit au lieu de recalculer la règle (F2).
 */
import type { EnteteCopieLu, TemoinLu } from '../catalogue/donneesSite.ts';

type Point = { numero: number; empreinte: string };
export interface EntreesRetard {
  /** `B`, la ligne d'état lue sous le verrou. */
  base: Point;
  /** `T`, le témoin. */
  temoin: TemoinLu;
  /** `C`, la copie, par son en-tête seul (PR07-D52) : une copie lue porte toujours son numéro (revue 1 de 07-2, f8). */
  copie: EnteteCopieLu;
  /** `S`, le plus grand numéro servi par ce processus (`numeroServiMax`). */
  servi: number;
}
export interface EnvoiRetard {
  type: 'lot' | 'complet';
  envoiId: string;
  apres: Point;
}
export type LigneRetard = 'BR1' | 'BR2' | 'BR3' | 'BR4' | 'BR5';

/** « La base est en retard » et le numéro qu'un renvoi complet doit dépasser, sans l'envoi. */
export function etatDuRetard(e: EntreesRetard): { enRetard: boolean; aDepasser: number } {
  const t = e.temoin;
  const H = Math.max(e.servi, t.classe === 'lu' ? t.numero : 0, e.copie.classe === 'lue' ? e.copie.numero : 0);
  const contredit = t.classe === 'lu' && (t.numero > e.base.numero || (t.numero === e.base.numero && t.empreinte !== e.base.empreinte));
  return { enRetard: H > e.base.numero || contredit, aDepasser: H };
}

/** La ligne de la table pour cet envoi : BR1, BR2 et BR4 vont à l'étape 3 ; BR3 et BR5 rendent 409. */
export function decider(e: EntreesRetard, envoi: EnvoiRetard): { ligne: LigneRetard; enRetard: boolean; aDepasser: number } {
  const r = etatDuRetard(e);
  const t = e.temoin;
  const duTemoin = t.classe === 'lu' && envoi.envoiId === t.envoiId && envoi.apres.numero === t.numero
    && envoi.apres.empreinte === t.empreinte && t.numero === r.aDepasser;
  let ligne: LigneRetard;
  if (!r.enRetard) ligne = 'BR1';
  else if (duTemoin) ligne = 'BR2';
  else if (envoi.type === 'lot') ligne = 'BR3';
  else ligne = envoi.apres.numero > r.aDepasser ? 'BR4' : 'BR5';
  return { ligne, ...r };
}
