/**
 * La racine des vraies données (PR sans données, tranche 6a, 31/12/2026) : un
 * dossier qui contient `src/content`, `public/vignettes` et `tools/data`, hors
 * du dépôt de code. Les cas de ce dossier jugent les vraies données et non le
 * code : `vitest.config.ts` ne les inclut pas.
 *
 * Ce qui peut surprendre : sans la variable, on lève, on ne saute jamais. Un
 * contrôle des données lancé sans données ne doit pas rendre vert.
 */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function racineDesDonnees(): string {
  const racine = process.env.RECO_DONNEES_REELLES;
  const contenu = racine ? join(racine, 'src', 'content') : '';
  if (!contenu || !existsSync(contenu) || !statSync(contenu).isDirectory()) {
    throw new Error(`RECO_DONNEES_REELLES doit désigner un dossier qui contient src/content (reçu : « ${racine ?? ''} »)`);
  }
  return racine as string;
}
