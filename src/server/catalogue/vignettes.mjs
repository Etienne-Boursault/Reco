/**
 * Le service de `/vignettes/<nom>`, rang 3 bis de `traiterV2` (PR-10,
 * PR10-D8, 24/11/2026 ; plan PR-10 § 4.3) : une vignette se sert d'après
 * l'index de la publication, et de nulle part ailleurs (tranche 10 de
 * PR-SANS-DONNEES, 31/12/2026 : plus de copie du build, et `fichiers.mjs` ne
 * sert rien sous `vignettes/`).
 *
 * | `GET` ou `HEAD` de `/vignettes/<nom>`                        | réponse
 * | catalogue fermé, sans instantané, configuration refusée      | rang 5 : 503, comme une page
 * | nom hors format, ou hors du courant et du précédent gardé    | rang 6 : page 404 du site
 * | dans un index, fichier présent et de type reconnu            | 200 ou 304
 * | dans un index, fichier absent, illisible ou de type inconnu  | 404 en texte
 *
 * Une autre méthode ne passe pas ici : elle suit le sort de toute adresse.
 *
 * Choix qui peuvent surprendre :
 * - un `.mjs` qui n'importe que `node:` et d'autres `.mjs` : `serveur.mjs` le
 *   charge, et son graphe statique n'atteint aucun `.ts` (garde ENV-2) ;
 *   l'index lui vient de la capture que `serveur.mjs` lui passe ;
 * - le nom de l'URL passe `FORMAT_NOM_VIGNETTE` avant tout accès au disque, et
 *   ne sert jamais de chemin dans le dossier de données : le fichier lu est
 *   `<dossier>/<sha256 de l'index>`, du courant, sinon du précédent gardé ;
 * - le type se lit dans les octets (`typeImage`), une fois par fichier (même chemin, même taille, même date), jamais
 *   sur l'extension ; R1.2 (tour 1) : l'ETag est faible, `W/"<taille>-<date>"`, car les octets ne sont pas vérifiés
 *   (un fichier tronqué, réparé ensuite par venus, ne doit pas rester en cache : 304) ;
 * - le fichier servi n'est pas haché à chaque requête : des octets abîmés
 *   au-delà de la signature partent tels quels ; `etat` les voit (D12) ;
 * - un 404 d'un nom indexé se dit au journal, une ligne par nom, par issue et par instantané ;
 * - une lecture impossible (autre qu'absente) donne 404 et une ligne de
 *   journal, jamais une exception : elle arrêterait le processus (F4).
 */
import { closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { FORMAT_NOM_VIGNETTE, typeImage } from '../../lib/catalog/formatVignettes.mjs';
import { METHODES_STATIQUES, TYPES } from '../fichiers.mjs';
import { CACHE_REVALIDER } from './publication.mjs';

const PREFIXE = '/vignettes/';
/**
 * Le type de chaque fichier du dossier de données déjà reconnu, par chemin : `{ taille, mtime, type }`, relu quand la
 * taille ou la date change (R1.8 : venus peut réécrire un `<sha256>` abîmé). PR-MENAGE-IMPORT, P-7, 25/11/2026 : la clé
 * n'a plus la taille ni la date, sinon chaque version d'un fichier ajoutait une entrée jamais retirée.
 */
const TYPES_LUS = new Map();
/**
 * Les lignes de journal déjà écrites. raccourci : jamais vidées ; elles ne naissent que d'un défaut (une vignette
 * manquante, que D12 répare) et restent donc peu nombreuses ; les ranger par instantané gardé si l'on en voit croître.
 */
const DITES = new Set();

const dire = (cle, ligne) => {
  if (DITES.has(cle)) return;
  DITES.add(cle);
  console.log(ligne);
};

/** Le nombre d'entrées de `TYPES_LUS` : ne sert qu'aux tests (P-7, une entrée par fichier). */
export const tailleDesTypesLus = () => TYPES_LUS.size;

/** Le type lu dans les 12 premiers octets du fichier. */
function lireType(chemin) {
  const fd = openSync(chemin, 'r');
  try {
    const tete = Buffer.alloc(12);
    return typeImage(tete.subarray(0, readSync(fd, tete, 0, 12, 0)));
  } finally {
    closeSync(fd);
  }
}

/** Le fichier du dossier de données, s'il est là et d'un type reconnu : `{ chemin, type, taille, etag }`, sinon `null`. */
function duDossier(dossier, sha) {
  const chemin = join(dossier, sha);
  const stat = statSync(chemin, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  const lu = TYPES_LUS.get(chemin);
  const type = lu?.taille === stat.size && lu.mtime === stat.mtimeMs ? lu.type : lireType(chemin);
  if (type === undefined) return null;
  TYPES_LUS.set(chemin, { taille: stat.size, mtime: stat.mtimeMs, type });
  return { chemin, type, taille: stat.size, etag: `W/"${stat.size}-${stat.mtimeMs}"` };
}

/** 200 (ou 304) : le type lu, son ETag, `nosniff` ; le corps par flux, comme `servirFichier`. */
function envoyer(req, res, { chemin, type, taille, etag }) {
  const communs = { ETag: etag, 'Cache-Control': CACHE_REVALIDER, 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === communs.ETag) {
    res.writeHead(304, communs);
    res.end();
    return true;
  }
  res.writeHead(200, { ...communs, 'Content-Type': TYPES.get(`.${type}`), 'Content-Length': taille });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  // Une erreur de lecture non captée terminerait le processus (voir `servirFichier`).
  createReadStream(chemin).on('error', () => res.destroy()).pipe(res);
  return true;
}

/**
 * Le rang 3 bis : `false` (les rangs suivants jouent), `true` (la réponse est
 * écrite), ou `'introuvable'` (au format, dans un index, mais sans fichier
 * lisible sous son SHA-256 : `serveur.mjs` répond 404).
 * @param {{ courant: any, precedent: any }} capture la capture unique de la requête (I-1)
 * @param {{ dossier: string }} lieux `<données>/vignettes`
 */
export function servirVignette(req, res, capture, { dossier }) {
  if (!METHODES_STATIQUES.has(req.method) || !req.url.startsWith(PREFIXE)) return false;
  const nom = req.url.slice(PREFIXE.length).split('?')[0];
  if (!FORMAT_NOM_VIGNETTE.test(nom)) return false;
  const instantane = [capture.courant, capture.precedent].find((i) => i?.index.vignettes.has(nom));
  if (instantane === undefined) return false;
  const sha = instantane.index.vignettes.get(nom);
  const tete = `[vignettes] n° ${instantane.numero} : ${nom} (${sha.slice(0, 8)})`;
  try {
    const fichier = duDossier(dossier, sha);
    if (fichier !== null) return envoyer(req, res, fichier);
    dire(`${instantane.numero} ${nom} 404`, `${tete} absente du dossier de données, ou d’un type non reconnu : 404 (PR10-D8)`);
  } catch (e) {
    dire(`${instantane.numero} ${nom} ${e.code}`, `${tete} illisible (${e.code}) : 404 (PR10-D8)`);
  }
  return 'introuvable';
}
