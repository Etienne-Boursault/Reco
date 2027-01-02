/**
 * Le rythme des envois scellés, l'étape 2 bis du guichet (`03` § 3.3 ; plan
 * PR-07 § 4.1.6 ; PR07-D21) : au plus `ENVOIS_PAR_MINUTE` requêtes acceptées
 * dans une fenêtre glissante de 60 s, pour tout le site.
 *
 * Choix qui peuvent surprendre (PR-07-3, 17/11) :
 * - PR07-D78 : seules les requêtes acceptées entrent dans la file ; un refus
 *   429 n'y entre pas. Sous un flot, la file reste bornée à 120 instants, et
 *   un appareil qui insiste retrouve sa place 60 s après la plus vieille ;
 * - une entrée compte tant que `maintenant − t < 60 000` : à 60 s pile, elle
 *   sort. L'horloge est celle du contexte (F15).
 */
import { ENVOIS_PAR_MINUTE } from '../../lib/catalog/plafonds.ts';

const FENETRE_MS = 60_000;

export interface Rythme {
  /** Vrai si la requête entre dans la fenêtre (elle y est alors comptée), faux pour un 429. */
  accepter(): boolean;
}

export function creerRythme(maintenant: () => number): Rythme {
  const instants: number[] = [];
  return {
    accepter() {
      const t = maintenant();
      while (instants.length > 0 && t - instants[0] >= FENETRE_MS) instants.shift();
      if (instants.length >= ENVOIS_PAR_MINUTE) return false;
      instants.push(t);
      return true;
    },
  };
}
