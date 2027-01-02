/**
 * L'accord des ISBN d'une carte de reco avec ceux de sa fiche (ISBN-MULTI A,
 * 14/12/2026, `02` § 4.6).
 *
 * Un livre a plusieurs éditions, donc plusieurs ISBN : `externalIds.isbn` reste
 * le premier (le lien vers le libraire), et `externalIds.isbns` porte la liste,
 * des ISBN-13 séparés par une espace. La liste vit sur les cartes seulement ;
 * le site ne la publie pas.
 *
 * Une seule règle, jumelle de `tools/isbn_accord.py` (`ensemble_isbn`,
 * `accord_isbn`) : les deux jouent la même table, `tests/fixtures/isbn/accord.json`.
 * - l'ensemble d'une copie : `isbn` d'abord, puis les mots de `isbns`, sans doublon ;
 * - une carte sans ISBN ne dit rien : aucun écart ;
 * - une carte avec des ISBN, une fiche sans : C2 ;
 * - un ISBN en commun : aucun écart ; aucun en commun : C3.
 */

export type AccordIsbn = 'aucun' | 'C2' | 'C3';

// Un nombre s'écrit comme son texte ; toute autre forme compte pour vide, et son défaut
// de type est rapporté par la lecture des identifiants (`type-champ`), pas ici.
const texteIsbn = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Les ISBN d'une copie : `isbn` d'abord, puis les mots de `isbns` (n'importe quelle suite d'espaces), sans doublon. */
export function ensembleIsbn(isbn: unknown, isbns: unknown): string[] {
  const tete = texteIsbn(isbn).trim();
  return [...new Set([...(tete === '' ? [] : [tete]), ...texteIsbn(isbns).split(/\s+/).filter((m) => m !== '')])];
}

/** `aucun`, `C2` ou `C3` : l'accord de l'ensemble d'ISBN d'une carte avec celui de sa fiche. */
export function accordIsbn(carte: readonly string[], fiche: readonly string[]): AccordIsbn {
  if (carte.length === 0) return 'aucun';
  if (fiche.length === 0) return 'C2';
  return carte.some((x) => fiche.includes(x)) ? 'aucun' : 'C3';
}

/**
 * Pour chaque carte, dans l'ordre : vrai si elle est candidate à un écart d'ISBN (C2 ou C3). ISBN-MULTI A, revue,
 * tour 1, R2 ; jumelle de `cartes_en_ecart` (`tools/isbn_accord.py`), même table (`reference` de `accord.json`).
 *
 * La référence est l'ensemble de la fiche, à défaut celui de la première carte qui a des ISBN. Cette première carte
 * reste candidate quand la fiche est vide (elle donne le C2) ; une carte d'accord avec la référence ne l'est plus ;
 * une carte sans rien de commun avec elle l'est (C3) ; une carte sans ISBN ne l'est jamais.
 *
 * raccourci : la référence dépend de l'ordre des cartes ; deux ordres peuvent donner deux références, donc deux
 * ensembles de candidates, mais jamais un C3 entre deux cartes d'accord.
 */
export function cartesEnEcart(fiche: readonly string[], cartes: readonly (readonly string[])[]): boolean[] {
  const premiere = cartes.findIndex((c) => c.length > 0);
  const reference = fiche.length > 0 ? fiche : premiere >= 0 ? cartes[premiere] : [];
  return cartes.map((c, i) => accordIsbn(c, fiche.length > 0 || i === premiere ? fiche : reference) !== 'aucun');
}
