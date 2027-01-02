/**
 * L'environnement d'un processus lancé par un script, bâti de zéro, et l'état d'un
 * enfant. Sortis de `tests/ssr/bout1Aides.mjs`, qui les réexporte : `rendre-catalogue.ts`
 * les partage (PR sans données, tranche 4, 31/12/2026), et un script n'importe pas
 * depuis `tests/`.
 */

/**
 * F3 : l'environnement du build, en liste blanche. Ni `MARIADB_*`, ni
 * `RECO_BDD_*`, ni rien d'autre du poste n'y passe ; les noms se comparent sans
 * la casse (Windows). Le build lit `SITE_URL` (`astro.config.mjs`) ; le reste
 * est ce dont Node, npm et le système ont besoin.
 */
export const ENV_BUILD = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'SITE_URL'];
const INTERDITS = /^(MARIADB_|RECO_BDD_)/i;

export function environnementBuild(env, plus = {}) {
  const admis = new Set(ENV_BUILD);
  const sortie = Object.fromEntries(Object.entries(env).filter(([nom, v]) => admis.has(nom.toUpperCase()) && v !== undefined));
  return { ...sortie, ...plus };
}

/** Les noms, jamais les valeurs, qu'un environnement ne doit pas porter. */
export const nomsInterdits = (env) => Object.keys(env).filter((k) => INTERDITS.test(k)).sort();

/** F1 (F13) : un enfant tué par un signal a, sous Linux, `exitCode === null` et `signalCode` posé. */
export const estFini = (enfant) => enfant.exitCode !== null || enfant.signalCode !== null;
