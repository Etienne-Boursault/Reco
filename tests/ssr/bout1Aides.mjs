/**
 * Les parties de BOUT-1 (`verifier-instantane-ssr.mjs`) qui se testent sans
 * build ni base (revue 1 de PR-04c ; `tests/build/bout1Aides.test.ts`) :
 * l'environnement du build, l'état d'un enfant, le verdict de la n+1, la boucle
 * des requêtes pendant la pose, le `node_modules` de la copie et le retrait des
 * copies restées d'un passage tué ; depuis PR-06b, les publications n+2 et n+3
 * et le jugement d'un `/search.json?p=` (CACHE-E, plan PR-06 § 6.4) ; depuis
 * PR-07-3b (BOUT-A, plan PR-07 § 4.3.5, PR07-D29), la clé de test, les corps
 * et les requêtes scellées des publications par les routes, et la comparaison
 * des corps de COPIE-B.
 *
 * Les envois se scellent par `crypto.sign`, jamais par `sceller` (le code du
 * site qui les juge, F6) ; les corps viennent du constructeur (`calculerComplet`,
 * `calculerLot`), comme ceux de venus. H19 : les aides d'`appliquer`
 * (`tests/bdd/aidesAppliquer.ts`) figent les dates et importent `mysql2` ;
 * BOUT-1 vit sur l'horloge réelle, d'où cette fabrique à part.
 */
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte, TABLES } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { calculerComplet, calculerLot } from '../../src/lib/catalog/lot.ts';
import { compresser } from '../../src/lib/catalog/plafonds.ts';
import { CACHE_IMMUABLE, pDe } from '../../src/server/catalogue/publication.mjs';
import { episodeL } from '../catalog/lignesFixture.ts';

/**
 * CACHE-E2 : les publications qui suivent `derniere`, chacune un épisode de plus (`suite-<numero>`), sur le schéma de la n+1.
 * PR-07-3b : n porte le numéro 1 (H17) ; `e<numero>` reprenait alors `e3` et `e4` de la fixture.
 */
export function publicationsSuivantes(derniere, combien = 2) {
  const suivantes = [];
  let { numero, lignes } = derniere;
  for (let i = 0; i < combien; i += 1) {
    numero += 1;
    lignes = { ...lignes, episodes: [...lignes.episodes, episodeL(`suite-${numero}`)] };
    suivantes.push({ numero, lignes, empreinte: empreinte(lignes) });
  }
  return suivantes;
}

/**
 * CACHE-E : une réponse de `/search.json?p=…` (`{ statut, cache, corps }`),
 * jugée contre `{ publication, avecE5 }` (200 `immutable`, le `p` du corps,
 * l'épisode e5 présent ou non) ou `{ courante }` (410 `no-store` qui la
 * nomme) ; les `p` sont composés par `pDe` (F2). Rend `null`, ou la raison.
 */
export function jugerCacheE(r, attendu) {
  const corps = (() => { try { return JSON.parse(r.corps.toString('utf8')); } catch { return {}; } })();
  if (attendu.courante !== undefined) {
    const p = pDe(attendu.courante, attendu.courante.buildId);
    return r.statut === 410 && r.cache === 'no-store' && corps.courante === p ? null : `attendu 410 no-store, courante ${p} : ${r.statut}, ${r.cache}, ${corps.courante}`;
  }
  const p = pDe(attendu.publication, attendu.publication.buildId);
  if (r.statut !== 200 || r.cache !== CACHE_IMMUABLE) return `attendu 200 immutable : ${r.statut}, ${r.cache}`;
  if (corps.publication !== p) return `attendu la publication ${p} : ${corps.publication}`;
  const e5 = (corps.docs ?? []).some((d) => d.url === '/un/episode/e5');
  return e5 === attendu.avecE5 ? null : `l'épisode e5 ${attendu.avecE5 ? 'manque' : 'est servi'} sous ${p}`;
}

/** F3, F1 (F13) : l'environnement d'un enfant et son état, partagés avec `scripts/` (F2). */
export { ENV_BUILD, environnementBuild, estFini, nomsInterdits } from '../../scripts/environnement-enfant.mjs';

/** F6 : vue à temps, vue trop tard, ou jamais vue. */
export function verdictN1(premier, max) {
  if (premier === undefined) return { ok: false, message: `n+1 jamais vue en ${max / 1000} s, sans redémarrage` };
  if (premier > max) return { ok: false, message: `n+1 vue après ${premier} ms, au-delà de ${max / 1000} s` };
  return { ok: true, message: `n+1 vue ${premier} ms après sa pose, sans redémarrage` };
}

/**
 * M1 : des requêtes en continu, pendant que `poser` publie la n+1. Le rejet de
 * `poser` est attrapé tout de suite (aucune exception orpheline) : la boucle
 * s'arrête, puis l'erreur est relancée, et le `finally` de l'appelant nettoie.
 * Une borne absolue (`borne`) arrête la boucle quoi qu'il arrive.
 */
export async function echangeEnContinu({ interroger, poser, attendre, maintenant, numeros, min, delaiMax, borne, parVague = 10, pas = 50 }) {
  const debut = maintenant();
  const enCours = [];
  const vus = Object.fromEntries(numeros.map((n) => [n, 0]));
  const fautes = [];
  let posee;
  let premier;
  let panne;
  const pose = poser().then(() => {
    posee = maintenant();
  });
  pose.catch((e) => {
    panne = e;
  });
  const continuer = () => panne === undefined && maintenant() - debut < borne
    && (posee === undefined || enCours.length < min || (premier === undefined && maintenant() - posee < delaiMax));
  while (continuer()) {
    for (let i = 0; i < parVague; i += 1) {
      enCours.push(interroger().then((r) => {
        if (r.faute !== undefined) fautes.push(r.faute);
        else {
          vus[r.numero] += 1;
          if (r.numero === numeros[1] && posee !== undefined) premier ??= maintenant() - posee;
        }
      }, (e) => fautes.push(e.message)));
    }
    await attendre(pas);
  }
  await Promise.all(enCours);
  if (panne !== undefined) throw panne;
  if (posee === undefined) throw new Error(`la n+1 n'est pas posée après ${borne / 1000} s`);
  return { lancees: enCours.length, vus, fautes, premier };
}

/** F4 : le correctif d'une mutation, désigné depuis la racine du dépôt (un chemin absolu reste ce qu'il est). */
export const cheminMutation = (racine, valeur) => resolve(racine, valeur);

/** Défait un lien de dossier (jonction ou lien symbolique) sans toucher sa cible. */
export function defaireLien(lien) {
  try {
    unlinkSync(lien);
  } catch {
    rmdirSync(lien);
  }
}

/**
 * Les entrées du `node_modules` du dépôt qui passent dans la copie : aucune
 * entrée cachée (qui commence par un point : `.astro`, `.vite`, `.vite-temp`,
 * `.vitest-cache`, `.cache`, `.package-lock.json`…), sauf `.bin` (tour 2 de la
 * revue de PR-04c, point 2 : une liste de caches en oubliait).
 */
export const estLiee = (nom) => !nom.startsWith('.') || nom === '.bin';

/**
 * F2 : un vrai `node_modules` dans la copie, une jonction par entrée de celui
 * du dépôt (une copie par fichier), sauf les entrées cachées : ce que le build
 * de la copie y écrit (`.astro/data-store.json`, `.vite/deps`) reste dans la
 * copie, et le prochain build du dépôt ne le relit pas.
 */
export function lierNodeModules(source, cible) {
  mkdirSync(cible);
  for (const nom of readdirSync(source)) {
    if (!estLiee(nom)) continue;
    const de = join(source, nom);
    if (lstatSync(de).isDirectory()) symlinkSync(de, join(cible, nom), 'junction');
    else copyFileSync(de, join(cible, nom));
  }
}

/** Défait chaque lien du `node_modules` de la copie, puis le retire ; un `node_modules` qui est lui-même un lien est défait. */
export function delierNodeModules(cible) {
  if (!existsSync(cible) && !estLien(cible)) return;
  if (estLien(cible)) return defaireLien(cible);
  for (const nom of readdirSync(cible)) {
    const p = join(cible, nom);
    if (estLien(p)) defaireLien(p);
  }
  rmSync(cible, { recursive: true, force: true });
}

function estLien(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Le nom exact d'un dossier de `mkdtemp(join(tmpdir(), 'bout1-'))`. */
const NOM_PASSAGE = /^(bout1-|copie-ssr-)[A-Za-z0-9]{6}$/;
/** Sans fichier de pid, un dossier n'est jugé abandonné qu'au bout de 3 h. */
export const AGE_SANS_PID = 3 * 3600_000;
export const FICHIER_PID = 'bout1.pid';

/** Écrit le pid du passage dans son dossier, pour qu'une autre session sache qu'il vit. */
export const ecrirePid = (dossier, pid = process.pid) => writeFileSync(join(dossier, FICHIER_PID), `${pid}\n`);

/** Un processus vit-il ? `kill(pid, 0)` ne tue rien ; `EPERM` dit qu'il existe. */
export function pidVivant(pid, tuer = (p, sig) => process.kill(p, sig)) {
  try {
    tuer(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/**
 * Tour 2 de la revue de PR-04c, point 1 : un dossier n'est retiré que s'il est
 * celui d'un passage (le nom exact, `depot/.git` en fichier, comme une copie de
 * `git worktree`), et que ce passage est fini : son pid est mort, ou, sans pid
 * lisible, le dossier a plus de 3 h. Ni la copie d'un BOUT-1 vivant dans une
 * autre session, ni un dossier de l'utilisateur qui lui ressemble.
 */
export function estAbandonne(dossier, { vivant = pidVivant, maintenant = Date.now } = {}) {
  if (!NOM_PASSAGE.test(basename(dossier))) return false;
  try {
    if (!statSync(join(dossier, 'depot', '.git')).isFile()) return false;
  } catch {
    return false;
  }
  let pid;
  try {
    pid = Number(readFileSync(join(dossier, FICHIER_PID), 'utf8').trim());
  } catch {
    pid = NaN;
  }
  if (Number.isSafeInteger(pid) && pid > 0) return !vivant(pid);
  return maintenant() - statSync(dossier).mtimeMs > AGE_SANS_PID;
}

/**
 * M1 : les copies restées d'un passage tué, retirées au départ : les liens du
 * `node_modules` d'abord, puis la copie (`git worktree remove`), puis le
 * dossier ; `git worktree prune` à la fin. Rend les dossiers retirés.
 */
export function retirerCopiesRestees(racine, temporaire, lancer, options = {}) {
  const retires = [];
  for (const nom of readdirSync(temporaire)) {
    const dossier = join(temporaire, nom);
    if (!estAbandonne(dossier, options)) continue;
    const depot = join(dossier, 'depot');
    delierNodeModules(join(depot, 'node_modules'));
    lancer('git', ['worktree', 'remove', '--force', depot], { cwd: racine });
    rmSync(dossier, { recursive: true, force: true });
    retires.push(dossier);
  }
  lancer('git', ['worktree', 'prune'], { cwd: racine });
  return retires;
}

/**
 * Tour 2, point 3 : les nettoyages d'un passage, faits une fois, du dernier
 * posé au premier. Une ressource posée après le début du nettoyage (un signal
 * arrivé pendant un `await` de `principal`) est nettoyée aussitôt, au lieu
 * d'être oubliée ; `nettoyer` rend la même promesse à chaque appel (F7).
 */
export function creerNettoyages(journal = (m) => console.error(m)) {
  const pile = [];
  let enCours;
  const faire = async (f) => {
    try {
      await f();
    } catch (e) {
      journal(`[BOUT-1] nettoyage : ${e.message}`);
    }
  };
  return {
    poser(f) {
      if (enCours === undefined) pile.push(f);
      else enCours = enCours.then(() => faire(f));
    },
    nettoyer() {
      enCours ??= (async () => {
        while (pile.length > 0) await faire(pile.pop());
      })();
      return enCours;
    },
  };
}

/**
 * Une réponse de `/__tests/instantane`, jugée : un seul couple, les comptes de
 * ce couple. Tour 2, point 4 : chaque requête est coupée au bout de `delai`
 * (10 s) ; un `fetch` coupé rejette, et `echangeEnContinu` le compte en faute,
 * avec son message, sans attendre.
 */
/**
 * @param {string} url
 * @param {{ numero: number, empreinte: string, comptes: object }[]} attendus
 * @param {{ fetchImpl?: (url: string, init: { signal: AbortSignal }) => Promise<any>, delai?: number, collections: readonly string[] }} options
 */
export async function interroger(url, attendus, { fetchImpl = fetch, delai = 10_000, collections }) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(delai) });
  const type = r.headers.get('content-type') ?? '';
  if (!r.ok || !type.includes('application/json')) return { faute: `la route répond ${r.status} (${type || 'sans type'})` };
  const corps = await r.json();
  const p = attendus.find((x) => x.numero === corps.numero);
  if (p === undefined) return { faute: `numéro inattendu ${JSON.stringify(corps.numero)}` };
  const couple = `${p.numero}-${p.empreinte}`;
  if (!Array.isArray(corps.vus) || corps.vus.length !== collections.length || corps.vus.some((v) => v !== couple)) {
    return { faute: `mélange : ${JSON.stringify(corps.vus)} pour le numéro ${p.numero}` };
  }
  if (JSON.stringify(corps.comptes) !== JSON.stringify(p.comptes)) return { faute: `comptes ${JSON.stringify(corps.comptes)}, attendus ${JSON.stringify(p.comptes)}` };
  return { numero: p.numero };
}

/** BOUT-A : une paire Ed25519 neuve, et la valeur de `RECO_PUBLICATION_CLES` qui déclare sa clé publique (le `x` JWK). */
export function cleDeTest(nom = 'bout1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { nom, publique: publicKey, privee: privateKey, variable: `${nom}=${publicKey.export({ format: 'jwk' }).x}` };
}

const ETAT_NEUF = () => ({ retires: new Set(), dejaPublies: new Set(), finalises: new Set() });
const sansBloquant = (quoi, r) => {
  if (r.corps === undefined) throw new Error(`${quoi} : des bloquants (${r.bloquants.map((b) => `${b.regle} ${b.message}`).join(' ; ')})`);
  return r.corps;
};
/** BOUT-A, H17 : le renvoi complet `premiere` de `lignes`, du numéro 0 au numéro 1 (`calculerComplet`). */
export const corpsPremiere = (lignes, source) => sansBloquant('corpsPremiere', calculerComplet({ motif: 'premiere', arrivee: lignes, etat: ETAT_NEUF(), source }));
/** BOUT-A : le lot de `depart` à `arrivee`, parti de `base` (`calculerLot`, sans événement, les retraits massifs admis). */
export const corpsLot = (depart, arrivee, base, source) => sansBloquant('corpsLot', calculerLot({
  depart, arrivee, etat: ETAT_NEUF(), evenements: [], base, source, retraitsMassifs: [...TABLES],
}));

/** Un identifiant d'envoi ou d'approbation : 128 bits en base64url, 22 caractères (`03` § 3.2). */
const identifiant = () => randomBytes(16).toString('base64url');

/**
 * BOUT-A : la requête scellée qui porte `corps`, approuvé et émis à `maintenant` (`03` § 3.2 et
 * § 5) : `{ chemin, entetes, corps }`, le corps compressé, l'enveloppe accordée au corps.
 */
export function requeteScellee(corps, cle, maintenant = Date.now()) {
  const le = new Date(maintenant).toISOString();
  const approbationId = identifiant();
  const approuve = { ...corps, approbation: { approbationId, le, methode: 'cli', base: corps.base, apres: corps.apres, lotSha256: lotSha256(corps), resume: 'BOUT-1.' } };
  const octets = compresser(Buffer.from(canonique(approuve), 'utf8'));
  const enveloppe = {
    v: 1, action: corps.type, source: corps.source, envoiId: identifiant(), emisLe: le, cleId: cle.nom,
    corps: { octets: octets.length, sha256: createHash('sha256').update(octets).digest('hex'), encodage: 'gzip' },
    base: corps.base, apres: corps.apres, motif: corps.type === 'lot' ? 'publication' : corps.motif, approbationId,
  };
  const texte = Buffer.from(canonique(enveloppe), 'utf8');
  return {
    chemin: `/api/_publication/${corps.type}`,
    entetes: { 'X-Reco-Enveloppe': texte.toString('base64url'), 'X-Reco-Sceau': `${cle.nom}:${sign(null, texte, cle.privee).toString('base64url')}` },
    corps: octets,
  };
}

const EXTRAIT = 20;
/**
 * COPIE-B : les adresses dont la réponse diffère entre `avant` et `apres` (`{ adresse: { statut,
 * corps } }`), ou qui ne rendent pas 200 ; octet pour octet, sans aucune normalisation (une date
 * qui change est une différence : c'est ce que COPIE-B doit voir). Rend la liste des écarts.
 */
export function corpsDifferents(avant, apres) {
  const ecarts = [];
  for (const [adresse, a] of Object.entries(avant)) {
    const b = apres[adresse];
    if (b === undefined || a.statut !== 200 || b.statut !== 200) {
      ecarts.push(`${adresse} : statut ${a.statut}, puis ${b === undefined ? 'absente' : b.statut}`);
      continue;
    }
    if (a.corps.equals(b.corps)) continue;
    let i = 0;
    while (i < a.corps.length && i < b.corps.length && a.corps[i] === b.corps[i]) i += 1;
    const extrait = (o) => o.subarray(i, i + EXTRAIT).toString('utf8');
    ecarts.push(`${adresse} : les corps diffèrent à l’octet ${i} (« ${extrait(a.corps)} », puis « ${extrait(b.corps)} »)`);
  }
  return ecarts;
}

/** Le marqueur du fichier que BOUT-1 pose au chemin d'une page, et qu'un serveur ne doit jamais servir (D42). */
export const MARQUEUR = '<!-- v1-posee -->';

/** Ce que `tests/meta/valider_registre.py` écrit d'un registre valide (PR06-D45). */
export const REGISTRE_VALIDE = 'registre valide';

/**
 * REG-1, REG-2 (plan PR-06 § 6.1, PR06-D11, D45) : le registre réellement servi, écrit dans
 * `fichier`, passé au validateur Python par `tests/meta/valider_registre.py` (`script`), avec le
 * Python de `avant-fusion`. Le seul succès : le code 0 et la ligne « registre valide ». Un Python
 * introuvable, un code absent ou non nul, une sortie vide ou autre sont des échecs, avec leur motif
 * (F4), jamais un succès par défaut. La commande suit la règle du dépôt (`scripts/lot-redirection.ts`,
 * revue 1 de PR-06a) : `RECO_PYTHON`, sinon `python` sous Windows et `python3` ailleurs.
 */
const pythonParDefaut = () => process.env.RECO_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
export function validerRegistre(fichier, { script, python = pythonParDefaut(), executer = spawnSync } = {}) {
  const r = executer(python, [script, fichier], { encoding: 'utf8' });
  if (r.error !== undefined) return { ok: false, motif: `validateur introuvable (${python}) : ${r.error.message}` };
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status === 0 && sortie === REGISTRE_VALIDE) return { ok: true, motif: sortie };
  return { ok: false, motif: `validateur : code ${r.status ?? 'absent'}, ${sortie === '' ? 'sortie vide' : `« ${sortie.slice(0, 400)} »`}` };
}
