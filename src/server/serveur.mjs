/**
 * Assemblage du serveur de production : la liste fermée du disque, puis Astro.
 *
 * Ce module ne connaît PAS Astro — il reçoit un gestionnaire en paramètre.
 * C'est ce qui le rend testable : `server.mjs`, qui importe le gestionnaire
 * réel depuis `dist/server/entry.mjs`, n'existe qu'après un build, alors que
 * ce fichier-ci s'éprouve avec un faux gestionnaire en quelques millisecondes.
 *
 * `traiter` reçoit toujours `catalogue` (`{ service, ferme, buildId }`, voir
 * `catalogue/routes.mjs` ; PR-04b-2, plan PR-04 § 5.11). Le serveur sans
 * catalogue, celui de la V1, est retiré (PR-SANS-DONNEES, 31/12/2026) :
 * - I-1 (`03` § 8.1) : l'instantané est lu UNE fois, juste après la mesure, et
 *   cette seule valeur sert à `/.well-known/reco-publication`, aux redirections
 *   et à `locals.catalogue` : une publication pendant la requête ne la mêle
 *   jamais à la suivante ;
 * - PR04-D19 : les redirections viennent de l'instantané, plus du fichier ;
 *   PR04-D84 : aucune quand le catalogue est fermé ;
 * - PR-05b (`03` § 8.5, plan PR-05 § 5.3, table de `traiterV2`) : seule la
 *   liste fermée se sert depuis le disque (`listeFermee.mjs`), jugée sur le
 *   chemin résolu (PR05-D37) ; tout autre fichier, même présent, est ignoré, et
 *   la page vient d'Astro (L-10). La redirection passe avant la liste fermée,
 *   catalogue ouvert ; catalogue fermé, le 503 passe avant toute redirection
 *   (PR04-D84), la liste fermée avant le 503 (PR05-D22) ;
 * - PR05-D29 : Astro rend une page à la demande en `text/html` sans charset ;
 *   `avecCharsetHtml` pose `; charset=utf-8` ;
 * - PR05-D7, D38 : sans route, le gestionnaire est rappelé sur `/404`, avec le
 *   même instantané : la page 404 du site, rendue à la demande, code 404 ; le
 *   texte brut ne reste qu'en dernier recours. `404.html` n'est jamais lu ;
 * - ATELIER-D20 (25/11/2026) : sous `RECO_SERVEUR_ESSAI=1` (la valeur exacte), `traiter` pose `habillerEssai`
 *   (`compression.mjs`, qui n'applique `avecEssai` que sous cette valeur) avant tout, pour toutes les réponses du
 *   serveur : `no-store` et `noindex` ; le serveur de maintenance en fait autant (T1-6) ;
 * - BV-1, T18 (plan `pr-bord-v2-bv1.md` § 2, 7/12/2026) : `POST /api/vue` (le signal de page vue et de fin de visite)
 *   et le clic d'une adresse exclue se traitent dans `traiter`, juste après `habillerEssai`, AVANT la mesure et avant
 *   `traiterV2`. `traiterV2` répond à toute requête : placés après, le signal recevrait le 503 « indisponible » d'avant
 *   la bascule, et les clics de l'éditeur seraient comptés. La mesure ne compte aucun chemin `/api/` : les placer
 *   avant elle ne change rien à son comptage. Ordre des paramètres : `catalogue` est le 6e de `traiter` et le 4e de
 *   `creerServeur`, `signaler` et `exclut` le suivent.
 *   Un `exclut` injecté sans `signaler` : le signal par défaut se bâtit sur cet `exclut` (revue, tour 2).
 * - BV-2, T8 (7/12/2026) : les deux adresses du tableau de bord reçues par Node, `POST /api/bord/resume` (l'envoi de
 *   la chaîne) et `POST /bord/action` (le clic de l'éditeur), se traitent au même endroit, juste après le clic exclu
 *   et avant la mesure, pour la même raison : `traiterV2` leur répondrait le 503 d'avant la bascule. Égalité exacte sur
 *   le chemin sans la requête (`/bord/action?x=1` oui, `/bord/action/autre` non), toute méthode : le gestionnaire
 *   répond 405 ou le refus d'une adresse inconnue. `/api/bord` seul (le JSON de l'audience) reste à Astro, hors du
 *   catalogue. Une fausse clé répond comme une adresse inconnue : le rappel `introuvable` rend la requête à
 *   `traiterV2` (le 503 d'avant la bascule, puis la page 404 d'Astro).
 *   Le défaut de `bord` (9e paramètre de `traiter`, 7e de `creerServeur`) naît au premier usage, une fois par
 *   processus : la fenêtre des 6 envois par minute vit dans `creerEnvoi`, deux défauts la remettraient à zéro.
 */
import http from 'node:http';

import { creerExclusion } from '../lib/audience/exclusion.mjs';
import { adresseCliente, hoteDe, mesurerVisite, sourcesDe } from '../lib/audience/mesure.mjs';
import { creerSignal } from '../lib/audience/signal.mjs';
import { ENTETES_PIXEL, PIXEL_GIF } from '../lib/tracking/pixel.mjs';
import { envelopper } from './compression.mjs';
import { METHODES_STATIQUES, fichierPour, servirFichier } from './fichiers.mjs';
import { habillerEssai, lireEntete, normaliserEntetes } from './compression.mjs';
import { estListeFermee, relatifA } from './catalogue/listeFermee.mjs';
import { sansParametreP, servirLaPublication } from './catalogue/publication.mjs';
import { creerAction } from './bord-action.mjs';
import { creerEnvoi } from './bord-envoi.mjs';
import { servirVignette } from './catalogue/vignettes.mjs';
import {
  estCheminPublication, estHorsCatalogue, estRoutePublication, repondrePublication, repondreRefusPublication, repondreSiIndisponible,
} from './catalogue/routes.mjs';
import { REDIRECTIONS_DU_SITE, rediriger } from './redirections.mjs';

/** Le domaine public et les sources connues — voir `lib/audience/mesure.mjs`. */
const HOTE_DU_SITE = hoteDe(process.env.SITE_URL);
const SOURCES_CONNUES = sourcesDe(process.env.RECO_SOURCES);
/**
 * Les adresses de l'éditeur, à ne pas mesurer (`RECO_AUDIENCE_EXCLURE`, R-14), et le gestionnaire de
 * `POST /api/vue` (une seule table de limitation pour tout le processus) : créés au premier usage d'un
 * défaut, pas à l'import (BV-1, revue, tour 1 : importer le module lançait la résolution DNS et le minuteur).
 */
let EXCLUSION;
let SIGNALER_VUE;
const exclusionDuProcessus = () => (EXCLUSION ??= creerExclusion());
const signalDuProcessus = () => (SIGNALER_VUE ??= creerSignal({
  sourcesConnues: SOURCES_CONNUES, exclut: exclusionDuProcessus().exclut,
}));
/**
 * Le signal par défaut d'un `exclut` injecté (BV-1, revue, tour 2) : bâti sur CETTE exclusion, pour que les visites
 * et les signaux écartent les mêmes adresses, sans créer celle du processus (résolution DNS). Un par `exclut`,
 * pour que `traiter` appelé en direct, requête après requête, garde sa table de limitation.
 */
const SIGNAUX_PAR_EXCLUSION = new WeakMap();
const signalPour = (exclut) => {
  if (exclut == null) return signalDuProcessus();
  if (!SIGNAUX_PAR_EXCLUSION.has(exclut)) {
    SIGNAUX_PAR_EXCLUSION.set(exclut, creerSignal({ sourcesConnues: SOURCES_CONNUES, exclut }));
  }
  return SIGNAUX_PAR_EXCLUSION.get(exclut);
};
/** Les gestionnaires du tableau de bord, créés au premier envoi ou clic : une seule fenêtre de limitation par processus. */
let BORD;
const bordDuProcessus = () => (BORD ??= { envoyer: creerEnvoi(), agir: creerAction() });
/** La capture d'un serveur mal configuré (sans service) : rien à servir. */
const SANS_CAPTURE = Object.freeze({ courant: null, precedent: null });

/**
 * Traite une requête : les gestionnaires tenus par Node et la mesure, puis
 * `traiterV2`, où l'ordre des rangs est écrit.
 */
export function traiter(handler, racine, req, res, mesurer = mesurerVisite,
  catalogue, signaler = undefined, exclut = undefined, bord = undefined) {
  // Les défauts se résolvent dans cet ordre : le signal par défaut suit l'`exclut` injecté (BV-1, revue, tour 2).
  signaler ??= signalPour(exclut);
  exclut ??= exclusionDuProcessus().exclut;
  // L'essai (ATELIER-D20) : avant tout, pour que `writeHead` d'aucun autre habillage ne passe après lui.
  habillerEssai(res);
  // Le signal « page vue » (AU-1 A) se traite ici, en Node, pour partager l'empreinte du jour des visites ; toute
  // méthode y va, il répond 405 aux autres. Avant `traiterV2` (BV-1, T18) : il répond aussi avant la bascule.
  const adresse = (req.url || '').split('?')[0];
  if (adresse === '/api/vue') return signaler(req, res);
  // Le clic sortant passe par Astro, qui ne partage pas l'état de ce processus : l'exclusion de l'éditeur (R-14) se
  // tranche donc ici. 204 pour toute méthode, sauf le pixel GET de repli, qui rend le même GIF que `click.ts`.
  if (adresse === '/api/click' && exclut(adresseCliente(req))) {
    if (req.method === 'GET') {
      res.writeHead(200, ENTETES_PIXEL);
      res.end(PIXEL_GIF);
    } else {
      res.writeHead(204);
      res.end();
    }
    return undefined;
  }
  // Le tableau de bord (BV-2, T8) : une fausse clé reçoit la réponse d'une adresse inconnue, donc ce que rendrait la suite.
  const introuvable = () => traiterV2(handler, racine, req, res, catalogue);
  if (adresse === '/api/bord/resume') return (bord ??= bordDuProcessus()).envoyer(req, res, introuvable);
  if (adresse === '/bord/action') return (bord ??= bordDuProcessus()).agir(req, res, introuvable);
  // Le rang 0 de `traiterV2` (PR-07-3, PR07-D22) : les routes de publication, avant la mesure,
  // qui n'a rien à compter d'un appareil ; sans publication, 404 `inconnue` en JSON (D75).
  if (estRoutePublication(req.url || '/')) {
    return catalogue.publication ? catalogue.publication.traiter(req, res) : repondreRefusPublication(res, 'inconnue');
  }
  // La mesure se pose AVANT tout aiguillage, pour couvrir aussi bien une page
  // servie depuis le disque qu'une route à la demande ou un 404. Elle
  // n'écrit rien tout de suite : elle s'abonne à la fin de la réponse, quand
  // le statut et le poids sont connus. Voir `src/lib/audience/mesure.mjs`.
  //
  // Injectable pour que les tests du serveur n'écrivent pas sur le disque.
  mesurer?.(req, res, { hoteDuSite: HOTE_DU_SITE, sourcesConnues: SOURCES_CONNUES, exclut });
  return traiterV2(handler, racine, req, res, catalogue);
}

/**
 * Le serveur de la V2 (plan PR-05 § 5.3), dans l'ordre, pour un chemin `c` :
 *
 * | N° | Condition | Réponse |
 * |----|-----------|---------|
 * | 0  | le préfixe `/api/_publication` (avant la mesure, dans `traiter`) | `catalogue.publication`, ou 404 `inconnue` sans elle (PR-07-3) |
 * | 1  | toujours | la capture unique de l'instantané (I-1), après la mesure |
 * | 2  | `c` = `/.well-known/reco-publication` | `repondrePublication` |
 * | 3  | catalogue ouvert, une redirection de l'instantané ou du site (`REDIRECTIONS_DU_SITE`) pour `c` | 301 |
 * | 3 bis | (PR-10, PR10-D8, 24/11/2026) catalogue ouvert, GET ou HEAD vers `/vignettes/<nom>`, le nom au format et dans l'index du courant ou du précédent, `catalogue.vignettes` posé | `catalogue/vignettes.mjs` : le fichier `<dossier>/<sha256>`, ou 404 |
 * | 4  | GET ou HEAD, un fichier résolu dans la liste fermée (jamais sous `vignettes/`, `fichiers.mjs`) | le fichier |
 * | 5  | catalogue fermé, en démarrage, mal configuré ou vide, `c` dans le catalogue | 503 |
 * | 5 bis | (PR-06b) GET ou HEAD vers le rendu du catalogue : `?p=` lu et résolu | 400, 410, ou l'instantané qu'il nomme |
 * | 6  | sinon | Astro, `locals.catalogue`, `locals.publication` et, avec `catalogue.listes`, `locals.listes` (les listes capturées avec l'instantané, ou `null` ; PR-LISTES L-7, 31/12/2026), le charset HTML et, au rang 5 bis, le cache ; sans route, la page 404 |
 *
 * PR-06b (`03` § 8.3, `catalogue/publication.mjs`) : la capture rend le
 * courant et le précédent encore gardé, d'un seul appel (I-1, PR06-D14) ; la
 * redirection suit la publication courante, même sous `?p=`, sans le
 * paramètre `p` dans sa cible (PR06-D34, D47) ; l'habillage du cache est posé
 * après `avecCharsetHtml`, pour être appelé le premier : un 304 n'atteint
 * `envelopper` qu'en 304, qu'il ne compresse pas.
 */
function traiterV2(handler, racine, req, res, catalogue) {
  const url = req.url || '/';
  // I-1 : la seule lecture de l'état du service pour la requête, réutilisée par le 404 (ROU-8, CACHE-10).
  const capture = catalogue.service ? catalogue.service.capture() : SANS_CAPTURE;
  // PR-LISTES L-7 (31/12/2026) : les listes aussi, une seule fois : la page et son ETag parlent des mêmes.
  const servies = catalogue.listes?.capture();
  const instantane = capture.courant;
  if (estCheminPublication(url)) return repondrePublication(req, res, catalogue, instantane);

  // Catalogue fermé ou sans instantané, aucune redirection ne part : le 503 suit (PR04-D84).
  if (!catalogue.ferme && instantane) {
    const demande = { method: req.method, url: sansParametreP(url) };
    if (rediriger(instantane.index.redirections, demande, res) || rediriger(REDIRECTIONS_DU_SITE, demande, res)) return undefined;
  }

  // Rang 3 bis (PR10-D8) : fermé, une vignette attend comme une page (503) ; sans dossier (configuration refusée) aussi.
  const vignette = catalogue.vignettes && !catalogue.ferme ? servirVignette(req, res, capture, { dossier: catalogue.vignettes }) : false;
  if (vignette === 'introuvable') return repondreTexte404(res);
  if (vignette) return undefined;

  // Seuls GET et HEAD se servent depuis le disque : un POST vers un fichier doit atteindre le gestionnaire, et non
  // recevoir un 200 qui ferait croire l'envoi pris en compte. `servirFichier` rend `false` quand le fichier a disparu
  // entre la résolution et la lecture (un redéploiement) : la requête continue, une exception arrêterait le processus.
  const chemin = METHODES_STATIQUES.has(req.method) ? fichierPour(racine, url) : null;
  if (chemin && estListeFermee(relatifA(racine, chemin)) && servirFichier(req, res, chemin)) return undefined;

  if (!estHorsCatalogue(url) && repondreSiIndisponible(req, res, catalogue, instantane)) return undefined;
  const servie = servirLaPublication(req, res, capture, catalogue.buildId, servies);
  if (servie === null) return undefined;
  const sortie = servie.habiller(avecCharsetHtml(envelopper(req, res)));
  const locals = { catalogue: servie.instantane, publication: servie.p };
  // Sans service des listes (configuration refusée), la clé manque : la page n'en montre aucune (`listesDeLaPage`).
  if (catalogue.listes) locals.listes = servies?.listes ?? null;
  return handler(req, sortie, () => rendre404(handler, req, sortie, locals), locals);
}

/** L'adresse interne de la page 404 du site, rendue à la demande (PR05-D7). */
export const ADRESSE_404 = '/404';

/**
 * Sans route : le gestionnaire est rappelé sur `/404`, avec les mêmes
 * `locals` ; Astro donne le code 404 à cette route. Si elle manquait aussi, le
 * texte brut (PR05-D38).
 */
function rendre404(handler, req, res, locals) {
  req.url = ADRESSE_404;
  return handler(req, res, () => repondreTexte404(res), locals);
}

/**
 * PR05-D29 : un `Content-Type` qui vaut exactement `text/html` (le rendu à la
 * demande d'Astro) devient `text/html; charset=utf-8` ; tout autre type passe
 * tel quel. Habille `res.writeHead`
 * après `envelopper`, et lit les en-têtes là où ils sont (`normaliserEntetes`) :
 * en argument comme posés par `setHeader`.
 */
export function avecCharsetHtml(res) {
  const ecrire = res.writeHead.bind(res);
  res.writeHead = (code, ...reste) => {
    const { message, entetes } = normaliserEntetes(reste);
    const nom = Object.keys(entetes).find((k) => k.toLowerCase() === 'content-type');
    if (nom !== undefined) {
      if (lireEntete(entetes, 'content-type') === 'text/html') entetes[nom] = 'text/html; charset=utf-8';
    } else if (res.getHeader('content-type') === 'text/html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    return message === undefined ? ecrire(code, entetes) : ecrire(code, message, entetes);
  };
  return res;
}

/** Le texte brut du 404, le repli de la page 404 du site. */
export function repondreTexte404(res) {
  const corps = 'Page introuvable';
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(corps),
  });
  res.end(corps);
}

/**
 * Crée le serveur HTTP sans l'ouvrir : l'appelant décide quand écouter.
 *
 * `mesurer` est injectable pour la même raison que dans `traiter` : la mesure
 * par défaut ÉCRIT SUR LE DISQUE, sous `tools/output/audience/`. Les tests du
 * serveur passaient par ici sans la remplacer, et chaque exécution de la suite
 * ajoutait de vraies lignes au corpus local — `/nulle-part`,
 * `/../../../etc/passwd` et les autres chemins d'essai se retrouvaient dans le
 * tableau de bord. Le piège est ancien dans ce dépôt : un chemin résolu au
 * moment de l'appel finit toujours par pointer sur le vrai dossier.
 *
 * `signaler` (le gestionnaire de `POST /api/vue`) et `exclut` (l'exclusion des adresses de l'éditeur) sont
 * injectables pour la même raison : par défaut, ceux du processus (BV-1, T18). `bord` (les gestionnaires du tableau
 * de bord, `{ envoyer, agir }`) aussi : par défaut, ceux du processus, qui écrivent sous `tools/output/bord-site/`.
 */
export function creerServeur(handler, racine, mesurer = mesurerVisite,
  catalogue, signaler = undefined, exclut = undefined, bord = undefined) {
  // Résolus une fois ici, pas à chaque requête ; même ordre que dans `traiter`.
  signaler ??= signalPour(exclut);
  exclut ??= exclusionDuProcessus().exclut;
  return http.createServer(
    (req, res) => traiter(handler, racine, req, res, mesurer, catalogue, signaler, exclut, bord));
}

/**
 * Ferme proprement le serveur sur SIGTERM/SIGINT.
 *
 * L'hébergeur envoie SIGTERM à chaque redéploiement. Sans cette fermeture, les
 * requêtes en cours sont coupées net : le visiteur voit une page à moitié
 * chargée, sans erreur exploitable. `close` laisse finir ce qui est commencé
 * et refuse les nouvelles connexions.
 */
export function fermerProprement(serveur, { signaux = ['SIGTERM', 'SIGINT'], sortie = process.exit } = {}) {
  for (const signal of signaux) {
    process.once(signal, () => {
      serveur.close(() => sortie(0));
    });
  }
  return serveur;
}
