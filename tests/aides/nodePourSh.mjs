/**
 * Un `node` pour les scripts `sh` lancés par un test ou un contrôle (consigne
 * C-1 du `CLAUDE.md` de reco-v2) : sous le Node 24 d'`npx`, le `node` posé à
 * côté de `node.exe` est un fichier laissé vide exprès, que `sh` prendrait
 * (« This: command not found », passage 53 d'avant-fusion, 16/11). L'aide écrit
 * dans `dossier/outils` un `node` qui relance le Node en cours, et rend ce
 * dossier, à mettre en tête du `PATH`. Une seule copie (revue 1 de PR-04c,
 * F11) : `tests/bdd/bddTestScript.test.ts` et `tests/ssr/verifier-instantane-ssr.mjs`.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function nodePourSh(dossier, execPath = process.execPath) {
  const outils = join(dossier, 'outils');
  mkdirSync(outils, { recursive: true });
  writeFileSync(join(outils, 'node'), `#!/bin/sh\nexec "${execPath.replaceAll('\\', '/')}" "$@"\n`);
  chmodSync(join(outils, 'node'), 0o755);
  return outils;
}
