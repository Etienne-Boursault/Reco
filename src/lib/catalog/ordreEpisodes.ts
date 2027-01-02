/**
 * L'ordre des épisodes : saison (absente : 0), puis numéro (absent : en
 * dernier), puis GUID, comparé explicitement (plan PR-05, PR05-D40, § 20
 * point 5).
 *
 * Le tri du lecteur de l'instantané ne comparait que la saison et le numéro,
 * et laissait le GUID départager par la stabilité du tri, sur des lignes déjà
 * rangées par clé (PR04-D61). Sur des entrées rangées autrement (les fichiers
 * de `getCollection`, rangés par nom), le même tri aurait départagé par nom de
 * fichier. Avec le GUID écrit dans la règle, l'ordre ne dépend plus du
 * rangement d'entrée. Le lecteur de l'instantané l'importe sans que son ordre
 * change ; `collectionsReader` l'adoptera en PR-05b (PR05-Q1 A), pour que
 * PR-05a garde un `dist/` identique.
 */

/** Ce que l'ordre lit d'un épisode. */
export interface CleEpisode {
  saison?: number | null;
  numero?: number | null;
  guid: string;
}

/** Le comparateur des épisodes, pour une forme d'entrée donnée par son extracteur. */
export function comparerEpisodes<T>(extraire: (e: T) => CleEpisode): (a: T, b: T) => number {
  return (a, b) => {
    const x = extraire(a);
    const y = extraire(b);
    const saisons = (x.saison ?? 0) - (y.saison ?? 0);
    if (saisons !== 0) return saisons;
    const nx = x.numero ?? Infinity;
    const ny = y.numero ?? Infinity;
    if (nx !== ny) return nx < ny ? -1 : 1;
    return x.guid < y.guid ? -1 : x.guid > y.guid ? 1 : 0;
  };
}
