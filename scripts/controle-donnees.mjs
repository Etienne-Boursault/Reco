#!/usr/bin/env node
/**
 * `npm run controle:donnees` : le contrôle des vraies données (PR sans données,
 * tranche 6b, 31/12/2026). La suite ordinaire se passe de `src/content`,
 * `public/vignettes` et `tools/data` ; ce qui juge les vraies données se joue
 * ici, sur le dossier que désigne `RECO_DONNEES_REELLES`.
 *
 *   npm run controle:donnees [-- --sans-base]
 *
 * Réglages : `RECO_DONNEES_REELLES`, `RECO_ARBITRAGES` (le dossier des décisions du lot 5) et la
 * base de test (`RECO_BDD_TEST_*`, posées par `scripts/bdd-test.sh`), sauf avec
 * `--sans-base`, qui écarte PLAF-2 et l'écrit en fin de sortie.
 *
 * Étapes, toutes jouées même si l'une échoue : les deux fixtures croisées du vrai
 * corpus (dans un dossier temporaire), vitest sur `tests/donnees-reelles`, le
 * contraste des vraies sources, les invariants du corpus (ADR 0061, jugés contre
 * le `divergences-connues.json` du même dossier), pytest sur
 * `tests/donnees-reelles`. Un cas sauté, ou aucun cas joué, est un échec.
 *
 * Code de sortie : 0 tout est vert ; 1 au moins une étape échoue ; 2 réglage
 * manquant (rien n'est lancé).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RACINE = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SANS_BASE = 'non joué : PLAF-2, base de test absente';

const lancerReel = (commande, args, env) => spawnSync(commande, args, { cwd: RACINE, env, stdio: 'inherit' }).status ?? 1;

const estDossier = (chemin) => chemin !== '' && existsSync(chemin) && statSync(chemin).isDirectory();

/** Le premier réglage manquant, ou `undefined`. */
function manque(env, sansBase) {
  const racine = env.RECO_DONNEES_REELLES ?? '';
  if (!estDossier(racine === '' ? '' : join(racine, 'src', 'content'))) {
    return `RECO_DONNEES_REELLES doit désigner un dossier qui contient src/content (reçu : « ${racine} »)`;
  }
  // Un dossier, pas le fichier : `decisionsDuLot5` y cherche le seul `lot5-decisions-*.json` (PR03-D28).
  if (!estDossier(env.RECO_ARBITRAGES ?? '')) return 'RECO_ARBITRAGES doit désigner le dossier qui contient lot5-decisions-*.json';
  if (!sansBase && (env.RECO_BDD_TEST_HOTE ?? '') === '') {
    return 'RECO_BDD_TEST_HOTE n’est pas posée : déclarer la base de test (scripts/bdd-test.sh), ou passer --sans-base';
  }
  return undefined;
}

const lire = (fichier) => (existsSync(fichier) ? readFileSync(fichier, 'utf8') : '');

/** Les cas joués et sautés du rapport JSON de vitest. */
function comptesVitest(texte) {
  if (texte === '') return undefined;
  const r = JSON.parse(texte);
  return { joues: r.numPassedTests + r.numFailedTests, sautes: r.numPendingTests + r.numTodoTests };
}

/** Les cas joués et sautés du rapport JUnit de pytest. */
function comptesPytest(texte) {
  const suite = texte.match(/<testsuite [^>]*>/)?.[0];
  if (suite === undefined) return undefined;
  const n = (nom) => Number(suite.match(new RegExp(` ${nom}="(\\d+)"`))?.[1] ?? 0);
  return { joues: n('tests') - n('skipped'), sautes: n('skipped') };
}

/** La raison de l'échec d'une suite, ou `undefined`. */
function echec(code, comptes) {
  if (comptes === undefined) return `code ${code}, aucun rapport`;
  if (comptes.joues === 0) return 'aucun cas joué';
  if (comptes.sautes > 0) return `${comptes.sautes} cas sauté(s)`;
  return code === 0 ? undefined : `code ${code}`;
}

export function principal(args, env, lancer = lancerReel, dire = console.log) {
  const sansBase = args.includes('--sans-base');
  const inconnus = args.filter((a) => a !== '--sans-base');
  const raison = inconnus.length > 0 ? `usage : npm run controle:donnees [-- --sans-base] (reçu : ${inconnus.join(' ')})` : manque(env, sansBase);
  if (raison !== undefined) {
    dire(`[controle:donnees] ${raison}`);
    return 2;
  }
  const racine = resolve(env.RECO_DONNEES_REELLES);
  const contenu = join(racine, 'src', 'content');
  const dossier = mkdtempSync(join(tmpdir(), 'controle-donnees-'));
  const enfant = { ...env, RECO_DONNEES_REELLES: racine, RECO_FIXTURES_REELLES: dossier };
  const echecs = [];
  const noter = (etape, r) => {
    if (r !== undefined) echecs.push(`${etape} : ${r}`);
  };
  const etape = (nom, commande, argsEtape) => {
    dire(`\n[controle:donnees] ${nom}`);
    return lancer(commande, argsEtape, enfant);
  };
  try {
    for (const nom of ['fidelite', 'reunion']) {
      const code = etape(`fixture croisée ${nom}`, process.execPath,
        [`scripts/${nom}-liens.ts`, '--contenu', contenu, '--sortie', join(dossier, `${nom}.json`)]);
      noter(`fixture ${nom}`, code === 0 ? undefined : `code ${code}`);
    }
    const rapportVitest = join(dossier, 'vitest.json');
    const codeVitest = etape('vitest', process.execPath, ['node_modules/vitest/vitest.mjs', 'run',
      '--config', 'tests/donnees-reelles/vitest.config.ts', '--root', '.', '--reporter=default', '--reporter=json',
      `--outputFile.json=${rapportVitest}`, ...(sansBase ? ['--exclude', '**/plafond.test.ts'] : [])]);
    noter('vitest', echec(codeVitest, comptesVitest(lire(rapportVitest))));
    const codeContraste = etape('contraste des vraies sources', process.execPath,
      ['tests/a11y/check_contrast.mjs', '--sources', join(contenu, 'sources')]);
    noter('contraste', codeContraste === 0 ? undefined : `code ${codeContraste}`);
    const codeInvariants = etape('invariants du corpus', process.execPath, ['scripts/verifier-corpus.ts', '--contenu', contenu,
      '--reference', join(racine, 'tools', 'data', 'divergences-connues.json')]);
    noter('invariants du corpus', codeInvariants === 0 ? undefined : `code ${codeInvariants}`);
    const rapportPytest = join(dossier, 'pytest.xml');
    const codePytest = etape('pytest', env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
      ['-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', '-rs', 'tests/donnees-reelles', `--junitxml=${rapportPytest}`]);
    noter('pytest', echec(codePytest, comptesPytest(lire(rapportPytest))));
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
  dire(echecs.length === 0 ? '\n[controle:donnees] vert' : `\n[controle:donnees] ÉCHEC — ${echecs.join(' ; ')}`);
  if (sansBase) dire(SANS_BASE);
  return echecs.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = principal(process.argv.slice(2), process.env);
}
