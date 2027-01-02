/**
 * La cohérence d'une visite (`03` § 8.3 ; plan PR-06 § 5.3 et § 5.4 ; PR06-D12
 * à D20, D34 à D36, D47, D48) : une adresse `?p=` ne sert jamais que la
 * publication qu'elle nomme (L-02), et le serveur pose le cache des réponses du
 * catalogue. Un module seul, en `.mjs` (ENV-2 : `serveur.mjs` ne charge aucun
 * `.ts`), pour que la règle du `p` n'ait qu'un endroit (F2).
 *
 * - `pDe` est la seule fabrique du `p` : `<numero>-<8 premiers caractères de
 *   l'empreinte>.<buildId>` (D15) ; le serveur, BOUT-1 et la sonde du jour J
 *   l'importent (CACHE-3). Un `buildId` vide donne un `p` qui finit par
 *   le point, et vide des deux côtés n'est pas un autre build (D16).
 * - `lireP` (D15 révisée, R17) : dès qu'un `p` est présent, la chaîne de
 *   requête brute doit valoir exactement `p=<forme canonique>` ; un caractère
 *   encodé, un autre paramètre, un second `p` : `malforme`, donc 400. Sans `p`,
 *   les autres paramètres restent ignorés, comme dans la V1.
 * - `resoudreP` (D13, D14 révisée) : pure, sur la capture de la requête
 *   (`service.capture()`, le seul appel, I-1), qui ne rend le précédent que
 *   s'il est encore gardé. La table R1 à R6 du plan : R3 (un autre build)
 *   passe avant R4, même pour la publication courante.
 * - Le périmètre du rang 5 bis (D17 révisée, D48, bloquante R1 de la
 *   relecture) : `GET` et `HEAD` qui vont au rendu du catalogue. Il réutilise
 *   `estHorsCatalogue` (`routes.mjs`) et ajoute deux préfixes : `/api/` (dont
 *   `/api/report`, qui reste sous le 503 mais n'est pas une page) et
 *   `/__tests/`. `/.well-known/reco-publication` répond avant (rang 2), et les
 *   routes de publication de PR-07 sont des `POST`. Hors du périmètre, ni `?p=`
 *   lu, ni habillage : la réponse part telle qu'Astro l'écrit.
 * - L'habillage (`avecCachePublication`), qui habille `res.writeHead` comme
 *   `avecCharsetHtml`, et doit donc être posé après lui pour être appelé le
 *   premier : un 200 reçoit l'ETag `W/"<p>"` et `immutable` sous un `p`, ou,
 *   sans `p`, `max-age=0, must-revalidate` et l'ETag `W/"<p>-<listes>"` quand
 *   des listes sont servies (`etagDe`, PR-LISTES L-8, 31/12/2026), à la place
 *   de ce que l'endpoint a posé (D17) ; une directive `no-store` ou `private`, lue sans casse
 *   (`interditLeCache`), laisse la réponse telle quelle, sans ETag ni 304 : le
 *   formulaire de signalement (D18), `/api/captcha` s'il entrait au
 *   périmètre ; tout autre code sous un `p` résolu part en `no-store` (D36),
 *   sans `p` il reste tel quel, comme dans la V1.
 * - Le 304 (D19) se décide après le rendu, par l'égalité exacte de
 *   `servirFichier` : le code devient 304, `Content-Length` est retiré, et
 *   `Vary: Accept-Encoding` gardé ou ajouté pour un type compressible, comme
 *   le 304 de `servirFichier` (R15). Node n'envoie aucun corps sur un 304, et
 *   `envelopper`, appelé après, ne compresse pas un 304 (relevé de l'étape 0).
 * - ATELIER-D20 (25/11/2026) : `avecEssai` (`compression.mjs`), posé par `traiter` sous `RECO_SERVEUR_ESSAI=1`, force
 *   `no-store` et `X-Robots-Tag: noindex` sur toute réponse, et l'emporte sur l'habillage du cache ci-dessus.
 * - D47 : sous `?p=`, la redirection du rang 3 suit la publication courante
 *   (D34), et le paramètre `p` est retiré de sa cible (`sansParametreP`), qui
 *   sinon répondrait 410.
 */
import { COMPRESSIBLE, fusionnerVary, lireEntete, normaliserEntetes, poser, retirerEntete } from '../compression.mjs';
import { cheminDe, estHorsCatalogue } from './routes.mjs';

export const CACHE_IMMUABLE = 'public, max-age=31536000, immutable';
export const CACHE_REVALIDER = 'public, max-age=0, must-revalidate';

/** La seule fabrique du `p` d'un instantané (D15). */
export const pDe = (instantane, buildId) => `${instantane.numero}-${instantane.empreinte.slice(0, 8)}.${buildId}`;

/** La chaîne de requête exacte d'une adresse qui nomme une publication. */
const FORME = /^p=(0|[1-9][0-9]{0,15})-([0-9a-f]{8})\.((?:[0-9a-f]{12})?)$/;

/** `'absent'`, `'malforme'`, ou `{ numero, empreinte8, buildId }` (plan § 5.3). */
export function lireP(url) {
  const debut = url.indexOf('?');
  if (debut === -1) return 'absent';
  const requete = url.slice(debut + 1);
  if (!new URLSearchParams(requete).has('p')) return 'absent';
  const m = FORME.exec(requete);
  if (m === null || !Number.isSafeInteger(Number(m[1]))) return 'malforme';
  return { numero: Number(m[1]), empreinte8: m[2], buildId: m[3] };
}

/** R1 à R6 : `{ statut: 'servir', instantane, nomme }`, ou `{ statut: 400 }`, ou `{ statut: 410 }`. */
export function resoudreP(capture, lu, buildId) {
  if (lu === 'absent') return { statut: 'servir', instantane: capture.courant, nomme: false };
  if (lu === 'malforme') return { statut: 400 };
  if (lu.buildId !== buildId) return { statut: 410 };
  for (const i of [capture.courant, capture.precedent]) {
    if (i && i.numero === lu.numero && i.empreinte.startsWith(lu.empreinte8)) return { statut: 'servir', instantane: i, nomme: true };
  }
  return { statut: 410 };
}

/** Les préfixes hors du périmètre, en plus des routes hors du catalogue (D48). */
const PREFIXES_HORS = ['/api/', '/__tests/'];

/** Vrai pour une requête du rang 5 bis : `GET` ou `HEAD`, vers le rendu du catalogue. */
export function estDansLePerimetre(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const url = req.url || '/';
  const chemin = cheminDe(url);
  return !estHorsCatalogue(url) && !PREFIXES_HORS.some((p) => chemin.startsWith(p));
}

/** Vrai si une directive de `Cache-Control` vaut `no-store` ou `private`, sans casse (D17 révisée). */
export function interditLeCache(valeur) {
  if (valeur === undefined || valeur === null) return false;
  const directives = (Array.isArray(valeur) ? valeur.join(',') : String(valeur)).split(',');
  return directives.some((d) => ['no-store', 'private'].includes(d.split('=')[0].trim().toLowerCase()));
}

/**
 * La seule fabrique de l'ETag d'une page (PR-LISTES L-8, 31/12/2026). `listes` : celles qu'affiche la page sans `?p=`,
 * qui changent sans publication ; leur suffixe empêche un 304 de rendre les anciennes.
 */
export const etagDe = (p, listes) => (listes ? `W/"${p}-${listes.sha256.slice(0, 8)}"` : `W/"${p}"`);

/** Les en-têtes de cache d'une réponse du rendu, et son code (le 304 compris). */
function habiller(req, res, code, entetes, { p, nomme, listes }) {
  const lire = (nom) => lireEntete(entetes, nom) ?? res.getHeader(nom);
  if (code !== 200) {
    if (nomme) poser(res, entetes, 'Cache-Control', 'no-store');
    return code;
  }
  if (interditLeCache(lire('cache-control'))) return code;
  // raccourci : sous `?p=`, la page reste `immutable`, listes comprises (limite écrite de PR-LISTES L-8 ; aucun lien du site n'en produit).
  const etag = etagDe(p, nomme ? undefined : listes);
  poser(res, entetes, 'Cache-Control', nomme ? CACHE_IMMUABLE : CACHE_REVALIDER);
  poser(res, entetes, 'ETag', etag);
  if (req.headers?.['if-none-match'] !== etag) return code;
  retirerEntete(entetes, 'content-length');
  res.removeHeader('Content-Length');
  if (COMPRESSIBLE.test(String(lire('content-type') ?? ''))) poser(res, entetes, 'Vary', fusionnerVary(lire('vary')));
  return 304;
}

/** Habille `res.writeHead` du cache de la publication `p`, nommée ou non par l'adresse. */
export function avecCachePublication(req, res, options) {
  const ecrire = res.writeHead.bind(res);
  res.writeHead = (code, ...reste) => {
    const { message, entetes } = normaliserEntetes(reste);
    const statut = habiller(req, res, code, entetes, options);
    return message === undefined ? ecrire(statut, entetes) : ecrire(statut, message, entetes);
  };
  return res;
}

/** Le 400 d'un `?p=` mal formé, ou le 410 d'une publication indisponible (D20), sans passer par Astro. */
export function repondreSansPublication(req, res, statut, courante) {
  const corps = statut === 400 ? { erreur: 'publication-mal-formee' } : { erreur: 'publication-indisponible', courante };
  const texte = JSON.stringify(corps);
  const entetes = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texte), 'Cache-Control': 'no-store' };
  res.writeHead(statut, statut === 410 ? { ...entetes, 'X-Reco-Publication': courante } : entetes);
  res.end(req.method === 'HEAD' ? undefined : texte);
}

/** L'adresse sans son paramètre `p`, les autres gardés dans leur ordre (D47). */
export function sansParametreP(url) {
  const debut = url.indexOf('?');
  if (debut === -1) return url;
  const restes = url.slice(debut + 1).split('&').filter((s) => !new URLSearchParams(s).has('p'));
  return restes.length === 0 ? url.slice(0, debut) : `${url.slice(0, debut)}?${restes.join('&')}`;
}

const SANS_HABILLAGE = (sortie) => sortie;

/**
 * Le rang 5 bis de `traiterV2` : rend `null` si le 400 ou le 410 est parti ;
 * sinon l'instantané servi, son `p` (`locals.publication`, posé dès que
 * l'instantané existe, D48) et l'habillage à poser sur la sortie. `listes` :
 * la capture des listes de la requête, la même que celle de la page (L-7).
 */
export function servirLaPublication(req, res, capture, buildId, listes) {
  const courant = capture.courant;
  const pCourant = courant ? pDe(courant, buildId) : undefined;
  if (!estDansLePerimetre(req)) return { instantane: courant, p: pCourant, habiller: SANS_HABILLAGE };
  const r = resoudreP(capture, lireP(req.url || '/'), buildId);
  if (r.statut !== 'servir') {
    repondreSansPublication(req, res, r.statut, pCourant);
    return null;
  }
  const p = pDe(r.instantane, buildId);
  return { instantane: r.instantane, p, habiller: (sortie) => avecCachePublication(req, sortie, { p, nomme: r.nomme, listes }) };
}
