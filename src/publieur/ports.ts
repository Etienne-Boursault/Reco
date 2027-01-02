/**
 * Les ports des alertes et des compteurs du publieur de venus (plan PR-07v § 3, PR07v-D48, V2-05) :
 * le client (07v-1, ses défauts), l'envoi (07v-2) et la vérification (07v-4a, les compteurs) les
 * appellent, injectés, et leurs tests passent un enregistreur. Les ports réels (`alertes.jsonl`,
 * `compteurs.json`) sont livrés en 07v-4a (`alertes.ts`, `blocages.ts`), que `principal` branche ;
 * l'envoi Matrix vient en 07v-4b.
 *
 * Choix qui peuvent surprendre (PR-07v-1, 18/11) :
 * - le seuil d'une cause (`03` § 10, `04` § 5) : `horloge` et `inconnue` alertent dès la première
 *   fois (l'horloge de venus, ou des routes inertes), toute autre cause à la troisième de suite ;
 * - PR07v-D67 (corrige D58, revue de 07v-1) : `compterEtAlerter` s'appelle une fois par
 *   vérification et par cause vue (07v-4a, § 4.4.5, D21), jamais par requête : le client ne compte
 *   rien. « De suite » vient de la vérification, qui `remettre` les causes qu'elle ne voit pas ;
 *   ce module ne remet rien à zéro de lui-même ;
 * - `compterEtAlerter` signale à chaque fois que le compte atteint ou passe le seuil ; seules les
 *   alertes sans action se disent à l'apparition et à la disparition, par `annoncer` dans la
 *   vérification (`alertes.ts`, PR07v-D142), jamais par le port ni pour une cause comptée (R-14 de
 *   la revue 1 de 07v-4b) ;
 * - PR-07v-4a (19/11, PR07v-D127) : `causes()` liste les causes comptées, pour que la
 *   vérification remette celles qu'elle n'a pas vues ; les ports de secours, branchés jusqu'à
 *   07v-4a, sont retirés (D48) ;
 * - PR-07v-4c (19/11, PR07v-D161, D162) : `auSalon` faux écrit l'alerte sans l'envoyer au salon
 *   Matrix ; seul le rythme des alertes qui durent (`rythmer`, `alertes.ts`) le passe ; `suivre` reçoit l'envoi
 *   au salon d'une alerte écrite (vrai : parti), pour que le rythme ne compte pas un envoi en échec (PR07v-D164).
 */

/** `signaler` rend vrai si l'alerte est écrite (R-6 de la revue 1 de 07v-4a, D135 : `lever` n'efface rien sans elle) ; `auSalon` : vrai si absent (D161) ; `suivre` : l'envoi au salon, s'il part (D164). */
/** Un envoi au salon : vrai s'il est parti, faux s'il ne l'est pas, `null` si on ne le sait pas (R2.3b, journal § 34 : le message a pu arriver). */
export type EnvoiSalon = boolean | null;
export interface PortAlertes { signaler(cause: string, texte: string, auSalon?: boolean, suivre?: (parti: Promise<EnvoiSalon>) => void): boolean }
/** `monter` monte le compteur de la cause et rend le compte ; `causes` liste les causes comptées. */
export interface PortCompteurs { monter(cause: string): number; remettre(cause: string): void; causes(): string[] }
export interface Ports { alertes: PortAlertes; compteurs: PortCompteurs }

const DES_LA_PREMIERE: ReadonlySet<string> = new Set(['horloge', 'inconnue']);

/** Le nombre de fois de suite qu'une cause doit être vue avant l'alerte. */
export const seuil = (cause: string): number => (DES_LA_PREMIERE.has(cause) ? 1 : 3);

/** Une cause vue : son compteur monte, et l'alerte part au seuil. */
export function compterEtAlerter(ports: Ports, cause: string, texte: string): void {
  if (ports.compteurs.monter(cause) >= seuil(cause)) ports.alertes.signaler(cause, texte);
}
