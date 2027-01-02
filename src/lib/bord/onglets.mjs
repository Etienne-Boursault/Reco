/**
 * Les adresses du tableau de bord `/bord`, lues par trois endroits qui ne
 * doivent pas se contredire (F2) : le clic (`server/bord-action.mjs`, qui
 * renvoie à l'onglet d'origine), le serveur (`server/catalogue/routes.mjs`,
 * qui laisse répondre ces adresses avant la bascule du catalogue) et, plus
 * tard, la page et `/api/bord`.
 *
 * - Q2 A (2026-12-07) : mêmes adresses et mêmes cinq onglets que la V1.
 * - Q8 A (2026-12-07) : le `/bord` répond avant la bascule, il ne lit pas le
 *   catalogue : ses cinq adresses sont hors catalogue.
 * - `/bord/marche` (Q2 A) : l'ancienne adresse de la V1 redirige vers
 *   `/bord/coulisses`. Elle est à part des cinq onglets : `POST /bord/action`
 *   n'accepte pas `onglet=marche` (un onglet inconnu retombe sur Général), mais
 *   le serveur la laisse répondre elle aussi, sinon la redirection serait un 503.
 * - MQ-2 A : `?qui=` de l'onglet Audience, trois valeurs fixes ; toute autre
 *   retombe sur les confirmés.
 */

/** Les cinq onglets du tableau de bord, et l'adresse de chacun. */
export const ONGLETS = Object.freeze({
  general: '/bord',
  audience: '/bord/audience',
  'a-faire': '/bord/a-faire',
  episode: '/bord/episode',
  coulisses: '/bord/coulisses',
});

/** Les adresses de la V1 qui redirigent encore : l'ancienne, vers celle d'aujourd'hui. */
export const ANCIENNES_ADRESSES = Object.freeze({ '/bord/marche': ONGLETS.coulisses });

/** `?qui=` de l'onglet Audience : la valeur et la classe de `agregerVisite` qu'elle demande. */
export const CLASSES_PAR_QUI = Object.freeze({ confirmes: 'confirmes', incertains: 'tout', tout: 'avec-robots' });

/** `?qui=` : trois valeurs fixes ; toute autre (absente, inconnue, `__proto__`) retombe sur les confirmés. */
export function quiDemande(valeur) {
  return typeof valeur === 'string' && Object.hasOwn(CLASSES_PAR_QUI, valeur) ? valeur : 'confirmes';
}
