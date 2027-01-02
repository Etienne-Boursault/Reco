/**
 * La table de décision de la vérification (plan PR-07v § 4.4.3 et § 19.0 ; `03` § 10, priorités 1 à
 * 7 ; DV-05 A, L-04 A, N-04 ; PR07v-D16, D42, D52) : `decider`, pure, lit la connaissance de venus
 * et la réponse d'`etat`, **après la reprise**, et rend la première ligne qui s'applique (V0 à V6),
 * la classe de son observation et la cause qu'elle compte. Ce que fait chaque ligne est l'affaire de
 * `verifier.ts`. VERIF-T joue toutes les combinaisons.
 *
 * Choix qui peuvent surprendre (PR-07v-4a, 19/11) :
 * - PR07v-D122 : sans C (aucune publication confirmée), nC vaut 0 et eC l'empreinte vide : un site
 *   neuf est V2 ; les signes S5 exigent C, puisqu'une remise remet C ;
 * - PR07v-D42 : la borne `nB ≤ nC` porte sur toute la condition S5 : un site au-delà de C n'est
 *   jamais remis par-dessus une publication que venus n'a pas lue ;
 * - PR07v-D123 : V1 ne renvoie rien ici : la reprise (EV2, lecture « avant ») est le renvoi de BR2 ;
 *   l'envoi de venus est celui qui reste dans `envois/` après elle ;
 * - PR07v-D124 : chaque `etat` qui répond a sa classe, V0 et V0b compris (`base-en-erreur` ou
 *   `anomalie`) ; seule une `conforme` rend récente, seule une `avance` efface (§ 4.4.2) ;
 * - un **défaut** d'`etat` n'a pas de cause comptée : le client l'a déjà alerté dès le premier (D67).
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8.2, la table refaite avec chaque sortie de la reprise, F10) :
 * - PR07v-D130 (R-1) : V1b, la base à l'arrivée de l'envoi en cours (appliqué, pas confirmé : la
 *   reprise arrêtée, ou sa lecture d'`etat` sans réponse), passe avant V3 : rien n'est posé ;
 * - PR07v-D131 (R-1) : V1c, le site en avance quand l'arrivée de l'envoi en cours ne se lit pas : rien
 *   n'est posé, aucun envoi ne partant tant qu'il reste dans `envois/` ;
 * - PR07v-D132 (R-2) : le témoin à nC + 1 d'un envoi de venus connu (au registre, ou en cours) ne compte
 *   jamais hors base ; abandonné, la base à C, il a sa ligne, V2b ;
 * - PR07v-D133 (R-8) : « à C » exige `eR = eE` ; V1 n'excepte que le témoin, jamais la copie ni
 *   l'instantané (`03` § 10, priorité 4).
 *
 * Revue 2 de 07v-4a (19/11, plan § 19.9, T2-6) : V2b ne vaut que pour un envoi qui n'est plus en cours ;
 * le témoin d'un second envoi en cours (deux envois, l'arrêt D125 déjà alerté) est V1.
 *
 * PR-07v-4b (19/11, plan § 20.0, PR07v-D140) : `deVenus` donne le numéro d'arrivée de chaque envoi de
 * venus connu ; son témoin ne compte pas à ce numéro, au-delà de nC (une remise est numérotée au-delà
 * d'`aDepasser`, BR4, pas toujours à nC + 1).
 *
 * Revue 2 de 07v-4b (19/11, plan § 20.9, PR07v-D156) : `temoinDe` dit si le témoin du site porte un envoi de
 * venus, pour les deux remèdes d'un envoi qui ne se reprend pas (le corps abîmé d'une remise, V5d) : la même règle.
 */
import { EMPREINTE_VIDE } from '../lib/catalog/empreinte.ts';
import { MODELE } from '../lib/catalog/schemaEnvoi.ts';
import type { Point } from './registres.ts';
import type { EtatLu, Issue } from './reponses.ts';

export type LigneDeVerification = 'V0' | 'V0b' | 'V1' | 'V1b' | 'V1c' | 'V2' | 'V2b' | 'V3' | 'V4' | 'V5' | 'V5b' | 'V5c' | 'V5d' | 'V6';
export type Classe = 'conforme' | 'avance' | 'anomalie' | 'base-en-erreur';
/**
 * `c` : C ; `connus` : ε(n) ; `envoi` : l'envoi non terminé après la reprise, et `arrivee`, la sienne,
 * s'il est seul et que son fichier se lit ; `enCours` : tous les envois non terminés (deux après
 * l'arrêt D125 : T2-6) ; `deVenus` : les `envoiId` du registre des publications et ceux en cours
 * (D132), chacun à son numéro d'arrivée (D140) ; `recente` : § 4.4.2.
 */
export interface Connaissance { c?: Point; connus: ReadonlyMap<number, string>; envoi?: string; enCours: readonly string[]; arrivee?: Point; deVenus: ReadonlyMap<string, number>; blocage: boolean; recente: boolean }
export interface Decision { ligne: LigneDeVerification; classe?: Classe; cause?: string }

/** L'`envoiId` du témoin au-delà de `nC`, s'il est celui d'un envoi de venus connu, à son arrivée (`03` § 10, priorité 4 ; D132, D140). */
export function temoinDeVenus(e: EtatLu, nC: number, deVenus: ReadonlyMap<string, number>): string | undefined {
  return e.temoin.classe === 'lu' && e.temoin.numero > nC && deVenus.get(e.temoin.envoiId) === e.temoin.numero ? e.temoin.envoiId : undefined;
}

/**
 * Ce que le témoin du site, lu par `etat`, dit de l'envoi `id` (revue 2 de 07v-4b, T2-1, PR07v-D155, D156) :
 * `retirer` vrai seulement s'il ne le porte pas (un autre envoi, ou aucun) ; illisible, on ne sait pas, rien ne
 * se retire : un envoi retiré dont le témoin est au site compterait comme une publication inconnue (V4).
 */
export function temoinDe(e: EtatLu, id: string): { retirer: boolean; dit: string } {
  if (e.temoin.classe === 'illisible') return { retirer: false, dit: 'ne se lit pas' };
  return e.temoin.classe === 'lu' && e.temoin.envoiId === id ? { retirer: false, dit: `porte l’envoi ${id}` } : { retirer: true, dit: `ne porte pas l’envoi ${id}` };
}

/** Les numéros que le site connaît hors de sa base (instantané, copie, témoin), au-delà de `nC`, sauf le témoin d'un envoi de venus (D132). */
export function horsBaseAuDela(e: EtatLu, nC: number, deVenus: ReadonlyMap<string, number>): number[] {
  const t = e.temoin.classe === 'lu' && temoinDeVenus(e, nC, deVenus) === undefined ? e.temoin.numero : undefined;
  return [e.instantane?.numero, e.copie.classe === 'lue' ? e.copie.numero : undefined, t].filter((n): n is number => n !== undefined && n > nC);
}

/** La ligne du § 4.4.3 pour cette connaissance et cette lecture d'`etat`. */
export function decider(k: Connaissance, lu: Issue<EtatLu>): Decision {
  if (lu.conduite !== 'confirmer') return lu.conduite === 'reessayer' ? { ligne: 'V0', cause: lu.cause } : { ligne: 'V0' };
  const e = lu.valeur;
  const b = e.base;
  if (b.statut !== 'lue') return { ligne: 'V0', classe: 'base-en-erreur', cause: 'base' };
  if (!e.publicationsPermises) return { ligne: 'V0', classe: 'anomalie', cause: 'publications-refusees' };
  if (e.modele !== MODELE) return { ligne: 'V0b', classe: 'anomalie', cause: 'modele' };
  const nC = k.c?.numero ?? 0;
  const eC = k.c?.empreinte ?? EMPREINTE_VIDE;
  const coherente = b.empreinteRecalculee === b.empreinteEnregistree;
  const horsBase = horsBaseAuDela(e, nC, k.deVenus).length > 0;
  // D133 : à C, d'empreinte cohérente, rien hors base que le témoin d'un envoi de venus.
  if (b.numero === nC && b.empreinteEnregistree === eC && coherente && !horsBase) {
    const t = temoinDeVenus(e, nC, k.deVenus);
    return { ligne: t === undefined ? 'V2' : k.enCours.includes(t) ? 'V1' : 'V2b', classe: 'conforme' };
  }
  if (b.numero > nC && coherente) {
    if (k.envoi !== undefined && k.arrivee === undefined) return { ligne: 'V1c', classe: 'avance' };
    const aLArrivee = b.numero === k.arrivee?.numero && b.empreinteEnregistree === k.arrivee.empreinte;
    return aLArrivee ? { ligne: 'V1b', classe: 'anomalie' } : { ligne: 'V3', classe: 'avance' };
  }
  if (horsBase) return { ligne: 'V4', classe: 'anomalie' };
  const alteree = b.empreinteRecalculee !== b.empreinteEnregistree || b.empreinteEnregistree !== eC;
  const s5 = k.c !== undefined && b.numero <= nC && (b.numero === 0 || (b.numero < nC ? k.connus.has(b.numero) : alteree));
  if (!s5) return { ligne: 'V6', classe: 'anomalie' };
  if (!k.recente) return { ligne: 'V5b', classe: 'anomalie' };
  if (k.blocage) return { ligne: 'V5c', classe: 'anomalie' };
  return { ligne: k.envoi === undefined ? 'V5' : 'V5d', classe: 'anomalie' };
}
