/**
 * L'instant de référence des pages : la seule lecture de l'heure pour ce
 * qu'une page du catalogue affiche (la tendance d'une fiche, `generatedAt` du
 * registre, de `stats.json`, de `/search.json` et des statistiques).
 *
 * Il vient de la publication servie (PR06-D2, D4). Les variables
 * `SOURCE_DATE_EPOCH` et `RECO_BUILD_TIMESTAMP` (PR05-D27, D46, D47) sont
 * parties le 31/12/2026 (PR sans données, tranche 9) : elles fixaient la date
 * d'un build statique et du témoin de la parité, qui n'existent plus, et ni le
 * rendu, ni l'accessibilité, ni BOUT-1 ne les posent.
 */

/**
 * Ce que `instantDeLaPublication` lit d'un instantané (`server/catalogue/instantane.ts`), sans
 * l'importer : `lib/` ne dépend pas de `server/`.
 */
export interface PublicationDatee {
  readonly origine: 'base' | 'copie';
  readonly publieLe: string | null;
  readonly chargeLe: number;
}

/**
 * L'instant d'une page ou d'une projection servie à la demande (PR06-D2, plan PR-06 § 3.2) :
 * celui de la publication servie, le même pour tous les processus et à chaque redémarrage.
 * - `base` : `publieLe`, la date de `publication_etat.mis_a_jour` ; sans elle, un défaut du
 *   code (F4) ;
 * - `copie` : `publieLe`, la date de l'en-tête `v: 2` (PR07-D16, codé en PR-07-3b le 17/11) ; une
 *   copie `v: 1`, sans date, prend l'heure du chargement (PR06-D3).
 */
export function instantDeLaPublication(p: PublicationDatee): string {
  switch (p.origine) {
    case 'base':
      if (p.publieLe === null) throw new TypeError('instantDeLaPublication : un instantané de la base sans date de publication');
      return p.publieLe;
    case 'copie':
      return p.publieLe ?? new Date(p.chargeLe).toISOString();
    default:
      throw new TypeError(`instantDeLaPublication : origine inconnue : ${String(p.origine)}`);
  }
}

/**
 * L'instant que montrent les pages et les projections d'un lecteur (PR06-D4) : son instant fixe
 * (`CatalogReader.instantFixe()`), sinon l'horloge. Seule porte vers l'heure pour les pages
 * (PR05-D31) : PAGE-9 refuse toute autre lecture de l'horloge dans `src/` hors de ses
 * exceptions.
 */
export function instantDuLecteur(lecteur: { instantFixe(): string | null }, horloge: () => Date = () => new Date()): string {
  return lecteur.instantFixe() ?? horloge().toISOString();
}
