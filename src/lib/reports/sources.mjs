/**
 * Les sources qui ont un dossier de signalements : la règle UNIQUE, partagée par
 * `storage.ts` (`listSourcesWithReports`, lu par `/api/bord`) et par
 * `lib/bord/signalements.mjs` (le clic « Traité » ou « Écarté »). Un `.mjs`
 * parce que le gestionnaire des clics tourne sous Node seul, qui n'importe pas
 * de TypeScript, alors que le TypeScript importe très bien un `.mjs`
 * (2026-12-07 : les deux avaient chacun leur règle, et un lien symbolique vers
 * un dossier se voyait dans le tableau de bord mais se refusait au clic).
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { estSlug } from './slug.mjs';

/**
 * Les noms des dossiers de `dossier` qui sont un slug (la règle de `slug.mjs`, celle de
 * `storage.ts`), triés ; `statSync` suit les liens symboliques. Un dossier d'un autre nom
 * (`archive.2025`) n'est pas une source : `listReports` le refuserait en levant, ce qui
 * ferait tomber tout le bloc, et le clic le refuse (2026-12-07).
 */
export function sourcesAvecSignalements(dossier) {
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier)
    .filter(estSlug)
    .filter((nom) => {
      try {
        return statSync(join(dossier, nom)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
}
