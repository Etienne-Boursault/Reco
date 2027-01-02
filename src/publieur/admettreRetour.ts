/**
 * L'atelier admet un retour du poste : `recuperer --admettre-retour <numéro>:<8 signes>` (PR07c-D19, 2026-11-24 ; `03`
 * § 7.3). Un retour du poste parti d'une base que l'atelier ne connaît pas rompt sa chaîne et pose `BLOQUE-RECUPERATION` ;
 * l'écran du poste donne cette commande (`revenir.ts`). L'atelier ne lève jamais ce blocage sur une simple option : la
 * lecture qui importe (`juger`, `journal.ts`) exige ce numéro, ces 8 signes, un renvoi complet `retour` du poste, et le
 * retour doit être la première publication après C. Sinon refus : le blocage reste, rien n'est écrit.
 * Ordre (F17) : le blocage posé, avant toute lecture ; puis la lecture jugée ; puis la levée (`lever`, son alerte « levé
 * par toi ») ; puis l'import, par le chemin de toujours. Écarté : admettre seul tout retour du poste (une ligne forgée du
 * journal serait importée sans regard humain) ; `renvoyer --remise`, refusée sous ce blocage, et qui écraserait le retour.
 */
import type { Plan } from './classer.ts';

export interface RetourAdmis { numero: number; empreinte8: string }

/** L'argument `<numéro>:<8 signes>` : un numéro sans zéro de tête, les 8 premiers hexadécimaux (minuscules) de l'arrivée. */
export function lireRetourAdmis(v: string): RetourAdmis | undefined {
  const m = /^([1-9][0-9]*):([0-9a-f]{8})$/.exec(v);
  return m === null || !Number.isSafeInteger(Number(m[1])) ? undefined : { numero: Number(m[1]), empreinte8: m[2] };
}

export const dire = (a: RetourAdmis): string => `--admettre-retour ${a.numero}:${a.empreinte8}`;

/** Pourquoi la lecture ne rend pas ce retour comme la première publication à importer après le n° `nC`, ou rien s'il l'est. */
export function refusDAdmission(a: RetourAdmis, plan: Plan, nC: number): string | undefined {
  const arret = plan.arret;
  if (plan.j2.length === 0 && arret?.quoi === 'importer' && arret.numero === a.numero) return undefined;
  const vu =
    plan.j2.length > 0 ? `le n° ${plan.j2[0].numero} est une publication de venus à confirmer d’abord : lancer recuperer sans l’option`
    : arret === undefined ? `rien n’est à récupérer`
    : arret.quoi === 'importer' ? `le n° ${arret.numero} est à importer avant lui`
    : arret.raison;
  return `${dire(a)} refusé : la première publication après le n° ${nC} n’est pas ce retour (${vu}) : BLOQUE-RECUPERATION reste posé, rien n’est écrit`;
}
