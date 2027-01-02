/**
 * Ce que partagent les pages sans props (plan PR-05 § 5.4, PR-05a, 16/11) :
 * trouver la source de l'adresse, répondre 404, et garder un calcul lourd
 * d'une page à l'autre.
 *
 * Décisions :
 * - PR05-D15 : les fonctions `parametresDe…` ne rendent que les paramètres des
 *   adresses (le sitemap les lit) ; la page calcule ses données dans son corps,
 *   par une fonction de
 *   `src/lib/pages/`, la seule règle d'existence de la page. Les paramètres
 *   sont ceux pour lesquels cette fonction ne rend pas `null` (F2) ;
 * - PR05-D18 : un paramètre inconnu, hostile ou connu mais filtré rend `null`,
 *   donc le 404, jamais une exception ;
 * - PR05-D38 : `pasTrouve()` rend `new Response(null, { status: 404 })` ;
 *   Astro rend alors `404.astro`, avec les mêmes `locals` ;
 * - PR05-D32 et § 20 point 9 : `memoParLecteur` garde un calcul sous la
 *   version du contenu du lecteur (`version()`), puis sous sa clé ; deux
 *   versions sont gardées (`03` § 8.1 : deux instantanés peuvent vivre
 *   ensemble pendant 15 min), la plus ancienne part à la troisième.
 */
import type { Entree } from '../catalog/schemas.ts';
import type { CatalogReader } from '../catalog/reader';
import { instantDuLecteur } from '../temps';

export type Source = Entree<'sources'>;

/** Les paramètres d'une adresse, tels qu'Astro les donne (`Astro.params`). */
export type Parametres = Readonly<Record<string, string | undefined>>;

/** La source d'identifiant `id`, ou `undefined` : la seule règle de toutes les pages de source (PAGE-5). */
export function trouverSource(sources: readonly Source[], id: string | undefined): Source | undefined {
  return id === undefined ? undefined : sources.find((s) => s.id === id);
}

/** Le 404 d'une page dont le paramètre est inconnu (PR05-D38). */
export function pasTrouve(): Response {
  return new Response(null, { status: 404 });
}

/** Les paramètres d'une page qui n'a qu'une source dans son adresse. */
export async function parametresDeSource(lecteur: CatalogReader): Promise<{ params: { source: string } }[]> {
  return (await lecteur.collection('sources')).map((s) => ({ params: { source: s.id } }));
}

/** La source de l'adresse, ou `null` (le 404). */
export async function donneesDeSource(lecteur: CatalogReader, params: Parametres): Promise<{ source: Source } | null> {
  const source = trouverSource(await lecteur.collection('sources'), params.source);
  return source === undefined ? null : { source };
}

/** Le nombre de versions gardées (§ 20 point 9). */
export const VERSIONS_GARDEES = 2;

const memoire = new Map<string, Map<string, Promise<unknown>>>();

/**
 * Le résultat de `calcul`, calculé une fois par version du contenu du lecteur
 * et par `cle`. La clé dit tout ce dont le calcul dépend en dehors du lecteur
 * (la source, l'instant fixé). Un calcul qui échoue n'est pas gardé : l'erreur
 * remonte, et l'appel suivant recalcule (F4).
 */
export async function memoParLecteur<T>(lecteur: CatalogReader, cle: string, calcul: () => Promise<T>): Promise<T> {
  const version = await lecteur.version();
  let calculs = memoire.get(version);
  if (calculs === undefined) {
    calculs = new Map();
    memoire.set(version, calculs);
    for (const ancienne of memoire.keys()) {
      if (memoire.size <= VERSIONS_GARDEES) break;
      memoire.delete(ancienne);
    }
  }
  let resultat = calculs.get(cle) as Promise<T> | undefined;
  if (resultat === undefined) {
    const garde = calculs;
    resultat = calcul();
    garde.set(cle, resultat);
    // Aucun autre appel ne remplace l'entrée avant ce rejet : seul un absent est calculé.
    resultat.catch(() => garde.delete(cle));
  }
  return resultat;
}

/**
 * `memoParLecteur` pour un calcul qui montre l'instant des pages (PR06-D4, D33) : la clé porte
 * l'instant fixe du lecteur (`'horloge'` sans lui, PR05-D49), et le calcul reçoit l'instant
 * d'`instantDuLecteur`. Une seule règle pour les fiches, les cartes, `/stats` et les trois JSON
 * (F2) ; le sitemap de la V2, sorti de 06a (PR06-D51), la suivra.
 */
export function memoALInstant<T>(lecteur: CatalogReader, nom: string, calcul: (instant: string) => Promise<T>): Promise<T> {
  return memoParLecteur(lecteur, `${nom}:${lecteur.instantFixe() ?? 'horloge'}`, () => calcul(instantDuLecteur(lecteur)));
}
