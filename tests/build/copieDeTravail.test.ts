/**
 * La copie de travail de BOUT-1 (`tests/ssr/copieDeTravail.mjs`, plan PR-05
 * § 6.7 ; PR05-D23, D58) : `preparer` et le pid qu'il écrit, le retrait de ce
 * qui a été posé quand `preparer` échoue en chemin, et `retirer`. Un faux `git`
 * et un faux dépôt dans le dossier temporaire : aucun vrai `worktree`.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PREFIXE_COPIE, preparer, retirer } from '../ssr/copieDeTravail.mjs';

const dossiers: string[] = [];
const temporaire = (prefixe: string) => {
  const d = mkdtempSync(join(tmpdir(), prefixe));
  dossiers.push(d);
  return d;
};
afterEach(() => {
  for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Un faux dépôt : un `node_modules` avec un paquet, un fichier et un cache caché. */
function fauxDepot() {
  const racine = temporaire('copie-racine-');
  mkdirSync(join(racine, 'node_modules', 'paquet'), { recursive: true });
  writeFileSync(join(racine, 'node_modules', 'paquet', 'index.js'), 'module');
  writeFileSync(join(racine, 'node_modules', 'x.json'), '{}');
  mkdirSync(join(racine, 'node_modules', '.astro'));
  return racine;
}

/** Un faux `git` : `worktree add` crée le dossier de la copie ; `echec` fait échouer une sous-commande. */
function fauxGit({ echec }: { echec?: string } = {}) {
  const appels: string[] = [];
  const executer = (_cmd: string, args: string[]) => {
    appels.push(args.slice(0, 2).join(' '));
    if (echec !== undefined && args.join(' ').startsWith(echec)) return { code: 1, sortie: `refus de ${echec}`, erreur: undefined };
    if (args[0] === 'rev-parse') return { code: 0, sortie: 'abc123\n', erreur: undefined };
    if (args[1] === 'add') mkdirSync(args[3], { recursive: true });
    return { code: 0, sortie: '', erreur: undefined };
  };
  return { executer, appels };
}

const copiesDe = (d: string) => readdirSync(d).filter((n) => n.startsWith(PREFIXE_COPIE));

describe('preparer (PR05-D58)', () => {
  it('écrit le pid de ce processus, et lie le node_modules sans ses caches', () => {
    const { executer } = fauxGit();
    const { dossier } = preparer({ racine: fauxDepot(), temporaire: temporaire('copie-tmp-'), executer });
    expect(readFileSync(join(dossier, 'bout1.pid'), 'utf8')).toBe(`${process.pid}\n`);
    // Les liens du node_modules : le paquet et le fichier, jamais le cache caché (PR04-D91).
    expect(readdirSync(join(dossier, 'depot', 'node_modules')).sort()).toEqual(['paquet', 'x.json']);
    expect(readFileSync(join(dossier, 'depot', 'node_modules', 'paquet', 'index.js'), 'utf8')).toBe('module');
  });
});

describe('preparer qui échoue en chemin', () => {
  it('git worktree add refusé : l’erreur remonte, la copie et son dossier sont retirés', () => {
    const tmp = temporaire('copie-tmp-');
    const { executer, appels } = fauxGit({ echec: 'worktree add' });
    expect(() => preparer({ racine: fauxDepot(), temporaire: tmp, executer })).toThrow('git worktree add : refus de worktree add');
    expect(copiesDe(tmp)).toEqual([]);
    expect(appels).toContain('worktree remove');
  });

  it('le node_modules du dépôt absent : l’erreur remonte, et rien ne reste', () => {
    const racine = temporaire('copie-racine-');
    const tmp = temporaire('copie-tmp-');
    expect(() => preparer({ racine, temporaire: tmp, executer: fauxGit().executer })).toThrow();
    expect(copiesDe(tmp)).toEqual([]);
  });
});

describe('retirer', () => {
  it('défait les liens sans toucher au node_modules du dépôt, demande à git d’oublier la copie, retire le dossier', () => {
    const racine = fauxDepot();
    const tmp = temporaire('copie-tmp-');
    const { executer, appels } = fauxGit();
    const { dossier } = preparer({ racine, temporaire: tmp, executer });
    appels.length = 0;
    retirer(dossier, { racine, executer });
    expect(existsSync(dossier)).toBe(false);
    expect(readFileSync(join(racine, 'node_modules', 'paquet', 'index.js'), 'utf8')).toBe('module');
    expect(appels).toEqual(['worktree remove', 'worktree prune']);
  });

  it('un refus de git worktree remove est journalisé, et le dossier est retiré quand même', () => {
    const racine = fauxDepot();
    const tmp = temporaire('copie-tmp-');
    const { dossier } = preparer({ racine, temporaire: tmp, executer: fauxGit().executer });
    const journal: string[] = [];
    retirer(dossier, { racine, executer: fauxGit({ echec: 'worktree remove' }).executer, journal: (m: string) => journal.push(m) });
    expect(journal).toEqual(['[copie] git worktree remove rend 1 (refus de worktree remove)']);
    expect(existsSync(dossier)).toBe(false);
  });
});
