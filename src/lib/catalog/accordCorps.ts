/**
 * L'accord d'un corps avec sa ligne (PR07v-D183, R-9 de la revue 1 de 07v-5a ; `03` § 3.3 étape 7 et § 7.3) : le site
 * le juge sur l'enveloppe qu'il reçoit (`accord` de `corps.ts`), venus le rejuge sur la ligne du journal que le site
 * rend (`juger` de `publieur/journal.ts`). Une règle, une fonction (F2) : le type, le motif, les deux points et
 * l'`approbationId`. La source se juge à part, chacun avec son texte.
 */

export interface PointDe { numero: number; empreinte: string }

/** Deux points sont le même : le numéro et l'empreinte (F11 ne porte que sur les adresses). */
export const memePoint = (a: PointDe, b: PointDe): boolean => a.numero === b.numero && a.empreinte === b.empreinte;

/** Une remise : un renvoi complet de motif `remise`. */
export const estRemise = (p: { type: string; motif: string }): boolean => p.type === 'complet' && p.motif === 'remise';

/** Ce que dit une enveloppe ou une ligne du journal d'un envoi. */
export interface DitDeLEnvoi { type: string; motif: string; base: PointDe; apres: PointDe; approbationId?: string }

/** Le corps (`lot` ou `complet`, son approbation jointe ou non) dit ce que dit `e` : type, motif, base, arrivée, approbationId. */
export function corpsEnAccord(c: { type: string; motif?: string; base: PointDe; apres: PointDe; approbation?: { approbationId: string } }, e: DitDeLEnvoi): boolean {
  const motif = c.type === 'lot' ? 'publication' : c.motif;
  return c.type === e.type && motif === e.motif && memePoint(c.base, e.base) && memePoint(c.apres, e.apres) && c.approbation?.approbationId === e.approbationId;
}
