/**
 * `npm run rendu` (PR sans données, tranche 4, 31/12/2026) : construit le site de la V2,
 * puis rend le corpus d'exemple dans `rendu/`, que lisent les contrôles d'après
 * construction. En script, parce que `VAR=1 commande` ne passe pas sous Windows.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const lancer = (args, env) => {
  const r = spawnSync(process.execPath, args, { cwd: RACINE, stdio: 'inherit', env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// `SITE_URL` : sans elle, les adresses absolues porteraient le domaine de remplissage.
const build = { ...process.env, SITE_URL: process.env.SITE_URL || 'https://example.com' };
lancer([join(RACINE, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], build);
lancer(['scripts/rendre-catalogue.ts', '--contenu', 'tests/fixtures/corpus-exemple', '--source', 'veillees-du-phare',
  '--vignettes', 'tests/fixtures/vignettes-exemple', '--listes', 'tests/fixtures/listes-exemple', '--sortie', 'rendu'], build);
