/**
 * Le chemin canonique d'une page, ramené à la forme du build (plan PR-05
 * § 5.5, PR05-D30, § 20 point 10).
 *
 * La forme du build en dossiers, celle des adresses publiées avant le rendu à
 * la demande : le chemin finit par `/` (`/404/` pour la page 404). La page
 * reçoit le chemin de la requête : `/un-bon-moment/films`,
 * `/un-bon-moment/films/` et `/un-bon-moment/%66ilms` auraient trois
 * canoniques, et le référencement verrait trois pages. Le chemin est donc
 * décodé puis réencodé (`encodeURI(decodeURI(…))`), et reçoit sa barre
 * finale.
 *
 * Un chemin indécodable (`%` seul) rend `null` : la page, qui ne le connaît
 * pas, répond déjà 404 (PR05-D18), et `Layout` garde le chemin tel quel.
 */
export function cheminCanonique(chemin: string): string | null {
  let decode: string;
  try {
    decode = decodeURI(chemin);
  } catch {
    return null;
  }
  return encodeURI(decode.endsWith('/') ? decode : `${decode}/`);
}
