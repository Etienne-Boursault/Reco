/**
 * Ce que le serveur de la V2 répond de lui-même, avant Astro (plan PR-04
 * § 5.11 ; `03` § 3.1 et § 8.2) : `/.well-known/reco-publication`, et le 503
 * d'un catalogue fermé, mal configuré, qui démarre ou qui n'a rien à servir.
 *
 * `catalogue`, que reçoit `traiter` (`src/server/serveur.mjs`), vaut
 * `{ service, ferme, buildId }` : `service` est le service du catalogue
 * (`service.ts`), ou `null` quand la configuration est fausse.
 *
 * Choix qui peuvent surprendre :
 * - PR04-D16 et PR04-D41 : `/.well-known` répond 200 `no-store` dès qu'un
 *   service existe, même sans instantané (numéro 0, l'empreinte du catalogue
 *   vide, la source configurée) ; 503 `{ etat, erreur: "configuration" }`,
 *   sans `source`, quand la configuration est fausse ; 405 hors de `GET` et
 *   `HEAD`. Il ne dit aucun motif : c'est le rôle de la route `etat`, scellée
 *   (`publication/etat.ts`, PR-07-4) ;
 * - PR04-D41 : `buildId`, les 12 premiers caractères de
 *   `dist/client/version.txt` (le SHA du commit, écrit par la commande de
 *   build de l'hébergeur), lus une fois, s'ils sont 12 hexadécimaux
 *   minuscules ; sinon le texte vide, et une ligne de journal ;
 * - PR04-D18 et PR04-D73 (16/11), repris route par route par PR05-D11 : le
 *   503 touche ce qui irait à Astro, `/api/report` compris, mais plus
 *   `/api/click`, `/api/captcha`, `/audience` ni `/api/bord` (7/12/2026), qui
 *   ne lisent pas le catalogue (`estHorsCatalogue`) ; `Retry-After` vaut 5 s
 *   pendant le démarrage (PR04-D30), 30 s sans instantané (le nouvel essai),
 *   120 s pour un catalogue fermé ou mal configuré (le défaut de la page de
 *   maintenance) ; le 503 de configuration de `/.well-known` porte aussi 120 s
 *   (F-8) ;
 * - PR04-D84 (le coordinateur, revue 1) : catalogue fermé, aucune redirection
 *   de l'instantané ne part (`serveur.mjs`) : une redirection tirée d'un
 *   import non vérifié ne doit pas sortir avant le 503 ;
 * - ce module ne charge aucun `.ts` : sans service, `serveur.mjs` reste celui
 *   de la V1, module pour module (ENV-2).
 *
 * Les routes de publication (PR-07-3, 17/11 ; plan PR-07 § 4.3.2) :
 * - PR07-D50, D75 : `estRoutePublication` reconnaît le préfixe
 *   `/api/_publication/` et `/api/_publication` sans barre ; `routes.ts` ne
 *   prend que le chemin exact d'une action ;
 * - PR07-D73, D74 : les deux réponses que `serveur.mjs` et
 *   `chargerCatalogue.mjs` écrivent sans aucun `.ts` (404 `inconnue` sans
 *   publication, 503 `configuration` d'une publication en panne) vivent ici,
 *   leurs messages recopiés de la table de `refus.ts` (ROUTE-7 compare) ; et
 *   `repondreJson`, l'écriture d'une réponse JSON des routes, à côté de
 *   `repondreOctets`, celle de l'export (PR-07-4) ;
 * - PR07-D49, D79 (étape 0, 17/11) : un refus rendu avant la fin du corps
 *   porte `Connection: close`. Node ferme alors la connexion dès la réponse
 *   écrite ; détruite tant que le client écrit encore son corps, elle part en
 *   RST, et sous Windows le client perd la réponse (`fetch` comme une socket
 *   brute : ECONNRESET, sous Node 22.18 et 24.11). La fermeture est donc
 *   différée : la connexion fermée en écriture, puis détruite 2 s plus tard.
 *   Node ne lit plus le corps après la réponse : le serveur a reçu 0,4 Mio
 *   sous Windows, 2,6 Mio sous Linux (`node:24.11.1`), d'un client qui en
 *   annonçait 64.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ANCIENNES_ADRESSES, ONGLETS } from '../../lib/bord/onglets.mjs';
import { ATTENTE_MAINTENANCE, repondreMaintenance } from '../maintenance.mjs';

export const CHEMIN_PUBLICATION = '/.well-known/reco-publication';
export const ATTENTE_DEMARRAGE = 5;
export const ATTENTE_ESSAI = 30;
export const ATTENTE_FERME = ATTENTE_MAINTENANCE;
/** Le préfixe des routes de publication, sans sa barre finale (PR07-D50, D75). */
export const PREFIXE_PUBLICATION = '/api/_publication';
/** Le délai entre la fermeture en écriture d'une connexion et sa destruction (PR07-D79). */
export const ATTENTE_FERMETURE = 2_000;
/** Les deux refus écrits sans `.ts`, recopiés de `refus.ts` (PR07-D74, ROUTE-7). */
export const REFUS_SANS_TS = Object.freeze({
  inconnue: [404, 'Cette route n’existe pas.'],
  configuration: [503, 'La publication est mal configurée.'],
});

/**
 * PR05-D11 (plan PR-05 § 5.3) : les routes qui ne lisent pas le catalogue, et
 * passent donc le 503 d'un catalogue fermé, mal configuré, qui démarre ou vide.
 * Exactement ces adresses, avec ou sans la barre finale, jamais un préfixe
 * (`/api/bord/resume` et `/bord/action` ne sont pas ici : `serveur.mjs` les
 * traite avant ; `/bord/x` reste sous le 503) ; `/api/report` lit les recos, et
 * reste sous le 503. ROU-7 vérifie par le graphe des imports qu'aucune
 * n'atteint le lecteur.
 *
 * BV-3 (7/12/2026) y ajoute les six adresses du tableau de bord, prises de
 * `lib/bord/onglets.mjs` : les cinq onglets (Q8 A : le bord répond avant la
 * bascule, il lit le résumé gardé par le site, pas le catalogue) et
 * `/bord/marche` (Q2 A : l'ancienne adresse de la V1 redirige vers
 * `/bord/coulisses`, sans passer par le 503).
 */
export const HORS_CATALOGUE = Object.freeze([
  '/api/click', '/api/captcha', '/audience', '/api/bord', ...Object.values(ONGLETS), ...Object.keys(ANCIENNES_ADRESSES),
]);

/** Le chemin d'une adresse, sans la chaîne de requête. */
export const cheminDe = (url) => {
  const fin = url.indexOf('?');
  return fin === -1 ? url : url.slice(0, fin);
};

/** Vrai pour une route qui ne lit pas le catalogue (PR05-D11). */
export function estHorsCatalogue(url) {
  const c = cheminDe(url);
  return HORS_CATALOGUE.includes(c.length > 1 && c.endsWith('/') ? c.slice(0, -1) : c);
}

/** Vrai pour `/.well-known/reco-publication`, chaîne de requête comprise. */
export function estCheminPublication(url) {
  return cheminDe(url) === CHEMIN_PUBLICATION;
}

/** Vrai pour `/api/_publication` et tout chemin sous `/api/_publication/`, chaîne de requête comprise. */
export function estRoutePublication(url) {
  const c = cheminDe(url);
  return c === PREFIXE_PUBLICATION || c.startsWith(`${PREFIXE_PUBLICATION}/`);
}

/**
 * La seule écriture d'une réponse des routes : le JSON en UTF-8, `no-store`, jamais compressé.
 * `fermer` : `Connection: close`, et la connexion détruite `ATTENTE_FERMETURE` après sa fermeture
 * en écriture (PR07-D79) ; Node appelle `destroySoon` une fois la réponse partie.
 */
export function repondreJson(res, statut, corps, { fermer = false, entetes = {} } = {}) {
  const texte = JSON.stringify(corps);
  const socket = res.socket;
  if (fermer && socket) {
    socket.destroySoon = () => {
      socket.end();
      setTimeout(() => socket.destroy(), ATTENTE_FERMETURE).unref();
    };
  }
  res.writeHead(statut, {
    ...entetes,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texte),
    'Cache-Control': 'no-store',
    ...(fermer ? { Connection: 'close' } : {}),
  });
  res.end(texte);
}

/**
 * Des octets (l'export de la route `export`, PR07-D108, PR-07-4) : le type que donne `entetes`,
 * `no-store`, `Content-Length`, et jamais `Content-Encoding` : un client HTTP décompresserait en
 * route, et l'outil du poste ne vérifierait plus l'empreinte sur les octets reçus.
 */
export function repondreOctets(res, statut, octets, entetes = {}) {
  res.writeHead(statut, { ...entetes, 'Content-Length': octets.length, 'Cache-Control': 'no-store' });
  res.end(octets);
}

/** `inconnue` (404) ou `configuration` (503), sans aucun `.ts` ; la connexion fermée (le corps n'est pas lu). */
export function repondreRefusPublication(res, code) {
  const [statut, message] = REFUS_SANS_TS[code];
  repondreJson(res, statut, { erreur: code, message }, { fermer: true });
}

/** La publication d'une configuration fausse : 503 `configuration` sur tout le préfixe (PR07-D73). */
export function publicationEnPanne() {
  return Object.freeze({
    traiter: async (_req, res) => repondreRefusPublication(res, 'configuration'),
    arreter: () => undefined,
  });
}

/** `{ numero, empreinte, source, etat, buildId }`, ou l'erreur de configuration. */
export function repondrePublication(req, res, catalogue, instantane) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Length': 0, 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  const { service } = catalogue;
  let statut = 200;
  let corps;
  if (service === null) {
    statut = 503;
    corps = { etat: 'degrade', erreur: 'configuration' };
  } else {
    const p = instantane
      ? { numero: instantane.numero, empreinte: instantane.empreinte, source: instantane.origine }
      : service.publicationVide();
    corps = { numero: p.numero, empreinte: p.empreinte, source: p.source, etat: service.etat().etat, buildId: catalogue.buildId };
  }
  const texte = JSON.stringify(corps);
  const entetes = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texte), 'Cache-Control': 'no-store' };
  res.writeHead(statut, statut === 503 ? { ...entetes, 'Retry-After': String(ATTENTE_FERME) } : entetes);
  res.end(req.method === 'HEAD' ? undefined : texte);
}

/** Le `Retry-After` du 503 du catalogue, ou `null` si la requête peut aller à Astro. */
export function attenteDuCatalogue(catalogue, instantane) {
  const { service } = catalogue;
  if (service === null) return ATTENTE_FERME;
  if (service.enDemarrage()) return ATTENTE_DEMARRAGE;
  if (catalogue.ferme) return ATTENTE_FERME;
  if (!instantane) return ATTENTE_ESSAI;
  return null;
}

/** Répond le 503 du catalogue si la requête ne peut pas aller à Astro ; rend vrai s'il est parti. */
export function repondreSiIndisponible(req, res, catalogue, instantane) {
  const attente = attenteDuCatalogue(catalogue, instantane);
  if (attente === null) return false;
  repondreMaintenance(req, res, { retryAfter: attente });
  return true;
}

/** Le `buildId` : les 12 premiers caractères de `version.txt`, s'ils sont 12 hexadécimaux minuscules ; sinon vide. */
export function buildIdDe(racine, { lire = readFileSync, journal = console.warn } = {}) {
  let texte;
  try {
    texte = lire(join(racine, 'version.txt'), 'utf8');
  } catch (e) {
    journal(`[catalogue] buildId vide : version.txt ne se lit pas (${e?.code ?? 'erreur'})`);
    return '';
  }
  const id = String(texte).slice(0, 12);
  if (/^[0-9a-f]{12}$/.test(id)) return id;
  journal('[catalogue] buildId vide : version.txt ne commence pas par 12 hexadécimaux minuscules');
  return '';
}
