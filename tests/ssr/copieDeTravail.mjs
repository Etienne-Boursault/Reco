/**
 * La copie de travail de BOUT-1 (`verifier-instantane-ssr.mjs` ; plan PR-05
 * § 6.2 et § 6.7, PR05-D23). Partagée avec PARITE-1 jusqu'à son départ
 * (31/12/2026) : la copie passée d'un script à l'autre est partie avec lui.
 *
 * Une copie est un dossier `copie-ssr-XXXXXX` du dossier temporaire, qui porte
 * le pid de son détenteur (`bout1.pid`) et, sous `depot/`, une copie
 * `git worktree add --detach` du commit demandé, dont `node_modules` est fait
 * d'une jonction par entrée de celui du dépôt, sans ses caches (PR04-D91) : ni
 * le `dist/` ni les caches du dépôt ne sont touchés. Le script qui l'a créée la
 * retire ; celle d'un passage tué part au début du BOUT-1 suivant.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { delierNodeModules, ecrirePid, lierNodeModules } from './bout1Aides.mjs';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
/** Le préfixe des copies de ce module (`estAbandonne` le reconnaît, avec celui de BOUT-1). */
export const PREFIXE_COPIE = 'copie-ssr-';

/** Une commande menée à son terme ; rend son code, sa sortie et son erreur de lancement. */
function lancer(commande, args, options) {
  const r = spawnSync(commande, args, { encoding: 'utf8', ...options });
  return { code: r.status ?? 1, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}`, erreur: r.error };
}

/** F5 : ce qu'une commande ratée a dit, erreur de lancement comprise. */
const raison = (r, n = 400) => `${r.erreur ? `${r.erreur.message} ; ` : ''}${r.sortie.slice(-n)}`;

/**
 * Crée une copie du commit `commit` (par défaut, celui du dépôt) : rend
 * `{ dossier, copie }`, `copie` étant le dossier `depot/` de la copie. En
 * échec, ce qui a été posé est retiré avant de lever.
 */
export function preparer({ racine = RACINE, commit, temporaire = tmpdir(), executer = lancer, pid = process.pid } = {}) {
  const sha = commit ?? executer('git', ['rev-parse', 'HEAD'], { cwd: racine }).sortie.trim();
  const dossier = mkdtempSync(join(temporaire, PREFIXE_COPIE));
  ecrirePid(dossier, pid);
  const copie = join(dossier, 'depot');
  try {
    const ajout = executer('git', ['worktree', 'add', '--detach', copie, sha], { cwd: racine });
    if (ajout.code !== 0) throw new Error(`git worktree add : ${raison(ajout)}`);
    lierNodeModules(join(racine, 'node_modules'), join(copie, 'node_modules'));
  } catch (e) {
    retirer(dossier, { racine, executer });
    throw e;
  }
  return { dossier, copie };
}

/** Retire une copie : les liens de son `node_modules` d'abord, puis la copie pour git, puis le dossier. */
export function retirer(dossier, { racine = RACINE, executer = lancer, journal = (m) => console.error(m) } = {}) {
  const copie = join(dossier, 'depot');
  delierNodeModules(join(copie, 'node_modules'));
  const r = executer('git', ['worktree', 'remove', '--force', copie], { cwd: racine });
  if (r.code !== 0) journal(`[copie] git worktree remove rend ${r.code} (${raison(r, 200)})`);
  rmSync(dossier, { recursive: true, force: true });
  executer('git', ['worktree', 'prune'], { cwd: racine });
}
