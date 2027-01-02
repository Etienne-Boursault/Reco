/**
 * Le fichier des identifiants de la base de test du poste (plan PR-04, § 3.2 ;
 * PR04-D4), appelé par `scripts/bdd-test.sh demarrer`.
 *
 *   node scripts/bdd-test-identifiants.mjs <exemple> <fichier>
 *
 * - Fichier absent : il est tiré de l'exemple, où les deux lignes vides
 *   `MARIADB_PASSWORD=` et `RECO_BDD_TEST_MOT_DE_PASSE=` reçoivent le même mot
 *   de passe, 24 octets de `node:crypto` en base64url ; écrit en 0600 (sans
 *   effet sous NTFS, où le profil de l'utilisateur le protège).
 * - Fichier présent : chaque nom de l'exemple doit y être ; sinon code 1, et
 *   les noms manquants (on supprime le fichier, il se refait).
 * - Aucune valeur n'est jamais écrite ailleurs que dans le fichier : ni dans
 *   la sortie, ni dans un argument, ni dans un journal (règle `secrets.md`).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const A_REMPLIR = ['MARIADB_PASSWORD', 'RECO_BDD_TEST_MOT_DE_PASSE'];

/** Les noms des lignes `NOM=…` d'un texte, sans les commentaires. */
export function noms(texte) {
  return texte.split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=/.exec(l)?.[1]).filter((n) => n !== undefined);
}

/** Le texte du fichier réel, tiré de l'exemple ; lève si une ligne à remplir manque ou n'est pas vide. */
export function remplir(exemple, motDePasse) {
  const lignes = exemple.split(/\r?\n/);
  for (const nom of A_REMPLIR) {
    if (!lignes.includes(`${nom}=`)) throw new Error(`l'exemple n'a pas la ligne vide « ${nom}= »`);
  }
  return `${lignes.map((l) => (A_REMPLIR.some((n) => l === `${n}=`) ? `${l}${motDePasse}` : l)).join('\n').replace(/\n*$/, '')}\n`;
}

/** Les noms de l'exemple absents du fichier réel. */
export const nomsManquants = (exemple, reel) => {
  const presents = new Set(noms(reel));
  return noms(exemple).filter((n) => !presents.has(n));
};

/** Rend le code de sortie ; n'écrit dans `sortie` que des noms, jamais une valeur. */
export function principal([exemple, fichier] = [], sortie = console.error) {
  if (exemple === undefined || fichier === undefined) {
    sortie('usage : node scripts/bdd-test-identifiants.mjs <exemple> <fichier>');
    return 2;
  }
  const texteExemple = readFileSync(exemple, 'utf8');
  if (existsSync(fichier)) {
    const manquants = nomsManquants(texteExemple, readFileSync(fichier, 'utf8'));
    if (manquants.length === 0) return 0;
    sortie(`identifiants de la base de test : il manque ${manquants.join(', ')} dans ${fichier} ; le supprimer pour qu'il se refasse`);
    return 1;
  }
  writeFileSync(fichier, remplir(texteExemple, randomBytes(24).toString('base64url')), { mode: 0o600, flag: 'wx' });
  sortie(`identifiants de la base de test écrits dans ${fichier}`);
  return 0;
}

/** Le chemin réel, liens et casse résolus ; un chemin qui ne se résout pas ne désigne pas ce script. */
function reel(chemin) {
  try {
    return realpathSync.native(chemin);
  } catch {
    return undefined;
  }
}

// Les deux côtés par leur chemin réel (revue 1 de PR-04a, item 14, comme F9 de PR-03a) : lancé par un
// lien, la comparaison de textes ne reconnaissait pas le script, qui sortait en 0 sans rien écrire.
const ici = reel(fileURLToPath(import.meta.url));
if (process.argv[1] !== undefined && ici !== undefined && reel(process.argv[1]) === ici) process.exitCode = principal(process.argv.slice(2));
