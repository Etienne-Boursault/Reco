/**
 * La racine des listes d'exemple (PR sans données, tranche 6a, 31/12/2026) : un
 * faux dépôt dont `tools/data/` porte des listes d'écoute et SensCritique
 * fictives, de la forme des vraies, qui vont quitter Git.
 *
 * Ce qui peut surprendre : elles se lisent sous la source `un-bon-moment`, la
 * seule que `FICHIERS_PAR_SOURCE` connaisse. On passe ce dossier en `racine`,
 * ou on le fait rendre par `process.cwd()` quand l'appelant ne la reçoit pas.
 * Le rendu d'exemple (`npm run rendu`) les lit aussi.
 */
import { fileURLToPath } from 'node:url';
import { listesAEnvoyer } from '../../src/lib/listes/donnees';
import type { Listes } from '../../src/lib/listes/donnees';

export const LISTES_EXEMPLE = fileURLToPath(new URL('../fixtures/listes-exemple', import.meta.url));

/** Ces listes comme le publieur les envoie : ce que le serveur pose dans `locals.listes`. */
export function listesExemple(): Listes {
  const lu = listesAEnvoyer('un-bon-moment', LISTES_EXEMPLE);
  if (lu === null || 'refus' in lu) throw new Error(`listes d'exemple refusées : ${lu?.refus}`);
  return lu.listes;
}
