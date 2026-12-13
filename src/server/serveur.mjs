/**
 * Assemblage du serveur de production : statique d'abord, Astro ensuite.
 *
 * Ce module ne connaît PAS Astro — il reçoit un gestionnaire en paramètre.
 * C'est ce qui le rend testable : `server.mjs`, qui importe le gestionnaire
 * réel depuis `dist/server/entry.mjs`, n'existe qu'après un build, alors que
 * ce fichier-ci s'éprouve avec un faux gestionnaire en quelques millisecondes.
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

import { creerExclusion } from '../lib/audience/exclusion.mjs';
import { adresseCliente, hoteDe, mesurerVisite, sourcesDe } from '../lib/audience/mesure.mjs';
import { creerSignal } from '../lib/audience/signal.mjs';
import { ENTETES_PIXEL, PIXEL_GIF } from '../lib/tracking/pixel.mjs';
import { creerAction } from './bord-action.mjs';
import { creerEnvoi } from './bord-envoi.mjs';
import { envelopper } from './compression.mjs';
import { METHODES_STATIQUES, fichierPour, servirFichier } from './fichiers.mjs';
import { rediriger, toutesLesRedirections } from './redirections.mjs';

/** Le domaine public et les sources connues — voir `lib/audience/mesure.mjs`. */
const HOTE_DU_SITE = hoteDe(process.env.SITE_URL);
const SOURCES_CONNUES = sourcesDe(process.env.RECO_SOURCES);

/** Les adresses de l'éditeur, à ne pas mesurer (`RECO_AUDIENCE_EXCLURE`, R-14). */
const EXCLUSION = creerExclusion();

/** Le gestionnaire de `POST /api/vue` : une seule table de limitation pour tout le processus. */
const SIGNALER_VUE = creerSignal({ sourcesConnues: SOURCES_CONNUES, exclut: EXCLUSION.exclut });

/**
 * Les deux adresses du tableau de bord reçues par Node (décision du
 * 2026-12-01, ADR 0056) : l'envoi du résumé de la chaîne et les clics de
 * l'éditeur. Chacune a son état (limite d'envois) : un seul pour tout le
 * processus. Elles n'existent que si la clé de `/audience` est configurée.
 */
const BORD = { envoyer: creerEnvoi(), agir: creerAction() };

/**
 * Traite une requête : fichier construit si l'URL en désigne un, sinon Astro.
 *
 * L'ordre n'est pas indifférent. Le statique passe en premier parce qu'il
 * couvre l'écrasante majorité des requêtes et coûte le moins ; et parce qu'une
 * route à la demande ne doit jamais masquer un fichier réellement construit.
 */
export function traiter(handler, racine, req, res, mesurer = mesurerVisite,
  redirections = new Map(), signaler = SIGNALER_VUE, exclut = EXCLUSION.exclut, bord = BORD) {
  // La mesure se pose AVANT tout aiguillage, pour couvrir aussi bien une page
  // servie depuis le disque qu'une route à la demande ou un 404. Elle
  // n'écrit rien tout de suite : elle s'abonne à la fin de la réponse, quand
  // le statut et le poids sont connus. Voir `src/lib/audience/mesure.mjs`.
  //
  // Injectable pour que les tests du serveur n'écrivent pas sur le disque.
  mesurer?.(req, res, { hoteDuSite: HOTE_DU_SITE, sourcesConnues: SOURCES_CONNUES, exclut });

  // Le signal « page vue » (AU-1 A, 2026-11-27) se traite ici, en Node, et non
  // dans Astro : il doit partager l'empreinte du jour des visites. Toute
  // méthode y va, le gestionnaire répond 405 aux autres.
  if ((req.url || '').split('?')[0] === '/api/vue') return signaler(req, res);

  // Le tableau de bord (décision du 2026-12-01) : l'envoi du résumé par la
  // chaîne et les clics de l'éditeur, en Node, pour la même raison que le
  // signal (ils écrivent sur le disque du processus). Sans clé configurée ou
  // avec une fausse, ils répondent la page 404 du site, comme `/audience`.
  //
  // EN-TÊTES : ces deux adresses posent `Cache-Control: no-store` et
  // `Referrer-Policy: same-origin` sur leurs réponses (`ENTETES_PRIVES`,
  // `lib/bord/requete.mjs`). Les pages `/bord` (clé dans l'adresse) devront
  // être servies avec la même politique de référent : sous `no-referrer`, le
  // navigateur envoie `Origin: null` pour un POST et chaque clic serait refusé.
  const adresse = (req.url || '').split('?')[0];
  if (adresse === '/api/bord/resume') return bord.envoyer(req, res, () => repondre404(res, racine));
  if (adresse === '/bord/action') return bord.agir(req, res, () => repondre404(res, racine));

  // Le clic sortant (`/api/click`) passe par Astro, qui ne partage pas l'état
  // de ce processus : l'exclusion de l'éditeur (R-14, 27/11/2026) se tranche
  // donc ici, avec la même adresse que les visites. 204 pour toute méthode,
  // sauf le pixel GET de repli : il rend le même GIF que `click.ts`, pour ne
  // pas casser l'`<img>` (tour 1 de revue, PR #224).
  if ((req.url || '').split('?')[0] === '/api/click' && exclut(adresseCliente(req))) {
    if (req.method === 'GET') {
      res.writeHead(200, ENTETES_PIXEL);
      res.end(PIXEL_GIF);
    } else {
      res.writeHead(204);
      res.end();
    }
    return undefined;
  }

  // Une fiche fusionnée n'a plus de page : son adresse renvoie au survivant.
  if (rediriger(redirections, req, res)) return undefined;

  // Seuls GET et HEAD se servent depuis le disque : un POST vers `/index.html`
  // doit atteindre le gestionnaire, qui répondra 405, et non recevoir la page
  // avec un 200 qui laisserait croire que l'envoi a été pris en compte.
  const chemin = METHODES_STATIQUES.has(req.method)
    ? fichierPour(racine, req.url || '/')
    : null;
  // `servirFichier` rend `false` quand le fichier a disparu entre la
  // résolution du chemin et sa lecture — la fenêtre qu'ouvre un redéploiement.
  // On retombe alors sur le gestionnaire, qui répondra 404 ; laisser remonter
  // l'exception arrêterait le processus, donc tout le site.
  if (chemin && servirFichier(req, res, chemin)) return undefined;

  return handler(req, envelopper(req, res), () => repondre404(res, racine));
}

/**
 * Le dernier recours : la page 404 construite, ou du texte si elle manque.
 *
 * Ce repli servait seize octets de `text/plain` — « Page introuvable » — sans
 * navigation ni charte. Sur un catalogue de plus de mille pages indexées, dont
 * les fiches d'œuvre changent d'identifiant après une fusion de doublons, un
 * lien périmé est un cas ordinaire, pas une bizarrerie. Le visiteur tombait
 * dans un cul-de-sac.
 *
 * `dist/client/404.html` vient de `src/pages/404.astro` : même charte, mêmes
 * sorties que le reste du site. Le texte brut reste en dernier recours, pour
 * le cas où la page n'aurait pas été construite — un repli doit toujours avoir
 * un repli.
 */
export function repondre404(res, racine, { lire = readFileSync } = {}) {
  try {
    const page = lire(join(racine, '404.html'));
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': page.length,
    });
    res.end(page);
    return;
  } catch {
    // Page absente ou illisible : on ne laisse pas remonter, une erreur ici
    // arrêterait le processus — donc tout le site — pour une page manquante.
  }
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
 */
export function creerServeur(handler, racine, mesurer = mesurerVisite,
  redirections = toutesLesRedirections(), signaler = SIGNALER_VUE, exclut = EXCLUSION.exclut, bord = BORD) {
  return http.createServer(
    (req, res) => traiter(handler, racine, req, res, mesurer, redirections, signaler, exclut, bord));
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
