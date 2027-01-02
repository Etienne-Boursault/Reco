/**
 * Le format fermé du nom d'une vignette et le type lu dans ses octets
 * (PR-10, PR10-D1 et PR10-D3, 24/11/2026 ; `03` § 9).
 *
 * Choix qui peuvent surprendre :
 * - un `.mjs` sans aucun import : `serveur.mjs` le lira, et son graphe
 *   statique n'atteint aucun module `.ts` (garde ENV-2,
 *   `tests/server/catalogue/imports.test.ts`) ; les modules `.ts` passent par
 *   `vignettesPublication.ts`, qui le réexporte ;
 * - le nom suit une grammaire fermée, `yt-<identifiant YouTube>-<mq|hq>.jpg`
 *   ou `ep-<12 hexadécimaux>.<jpg|jpeg|png|webp>` (les noms de
 *   `nomVignette`) : il n'a ni `/`, ni `..`, ni fin de ligne, et se sert tel
 *   quel ;
 * - le type se lit dans les premiers octets, jamais dans l'extension ni un
 *   `Content-Type` : c'est la donnée qui dit ce qu'elle est.
 */

/** PR10-D1 : le nom d'une vignette publiée (`vignettes.mq.nom`, `vignettes.hq.nom`). */
export const FORMAT_NOM_VIGNETTE = /^(yt-[A-Za-z0-9_-]{11}-(mq|hq)\.jpg|ep-[0-9a-f]{12}\.(jpg|jpeg|png|webp))$/;

/** Les octets qu'une image porte à un décalage donné. */
const SIGNATURES = /** @type {const} */ ([
  ['jpeg', [[0, [0xff, 0xd8, 0xff]]]],
  ['png', [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]]],
  ['webp', [[0, [0x52, 0x49, 0x46, 0x46]], [8, [0x57, 0x45, 0x42, 0x50]]]], // « RIFF », puis « WEBP »
]);

/**
 * Le type d'une image d'après ses premiers octets (un de `IMAGE_TYPES`), ou
 * `undefined` : ni JPEG, ni PNG, ni WebP, un corps vide compris.
 * @param {Uint8Array} octets
 * @returns {'jpeg' | 'png' | 'webp' | undefined}
 */
export function typeImage(octets) {
  const trouve = SIGNATURES.find(([, parts]) => parts.every(([debut, attendus]) => attendus.every((b, i) => octets[debut + i] === b)));
  return trouve?.[0];
}
