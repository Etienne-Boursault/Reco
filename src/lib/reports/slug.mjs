/**
 * Le slug d'un signalement (nom de source, identifiant de reco ou de report) : la règle
 * UNIQUE, sans dépendance, pour que `storage.ts` (garde contre la traversée de chemin),
 * `sources.mjs` (la liste des sources que `/api/bord` lit et que le clic « Traité » accepte)
 * et `types.ts` (la borne de la validation) ne l'écrivent pas chacun de leur côté.
 * Un `.mjs` parce que le gestionnaire des clics tourne sous Node seul, qui n'importe pas
 * de TypeScript (décision du 2026-12-07 : un dossier dont le nom n'est pas un slug faisait
 * lever `listReports`, donc tombait tout le bloc des signalements, alors que le clic
 * l'acceptait).
 */

/** Longueur maximale d'un slug (alignée sur `CLICK_LIMITS.slugMax`). */
export const SLUG_MAX = 128;

const SLUG = new RegExp(`^[a-z0-9_-]{1,${SLUG_MAX}}$`, 'i');

/**
 * La forme d'un identifiant de signalement : `rep-` et un UUID (`handler.ts`). Le clic
 * (`bord/signalements.mjs`) la refuse autrement, et `OngletAFaire.astro` n'offre ses boutons
 * qu'à cette forme : même constante, pour qu'un bouton ne soit jamais refusé en 400. Elle ne
 * décide pas si le signalement existe (`storage.ts`, BV-3, revue, tour 3, 2026-12-07).
 */
export const ID_SIGNALEMENT = /^rep-[0-9a-f-]{36}$/;

/** Vrai si `valeur` est un slug strict : `[a-z0-9_-]{1,SLUG_MAX}`, sans `..`, `/` ni `\`. */
export const estSlug = (valeur) => typeof valeur === 'string' && SLUG.test(valeur);
