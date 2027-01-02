/**
 * Ce qu'on retient d'une visite — et surtout ce qu'on jette.
 *
 * POURQUOI CE MODULE EXISTE
 * -------------------------
 * Infomaniak ne fournit aucune statistique pour un site Node.js : il sert ses
 * requêtes lui-même, le serveur web mutualisé n'en voit rien passer. Or le
 * site est son propre serveur — chaque requête traverse `server.mjs`. Compter
 * ici est la seule façon de savoir qui vient, et la seule qui n'ajoute aucun
 * tiers.
 *
 * LA RÈGLE
 * --------
 * Le manifeste du projet dit : « Aucun tracker tiers. Aucun cookie. Une mesure
 * propre au site, refusable en un clic » (révisé par AU-2 B, 2026-11-27). Ce
 * module s'y tient, et va plus loin : chaque
 * en-tête est réduit à une CATÉGORIE avant d'être écrit, jamais conservé tel
 * quel. Un agent utilisateur complet, un référent complet, une IP : ce sont
 * des empreintes. « mobile », « google.com », un condensat salé du jour : ce
 * n'en sont pas.
 *
 * CE QU'ON NE FAIT PAS
 * --------------------
 * Pas de reconstitution de parcours par personne. Relier deux pages d'un même
 * visiteur est bien plus identifiant que leur somme, pour un gain faible —
 * arbitrage de l'éditeur, 2026-08-25.
 *
 * RÉVISÉ PAR AU-2 B (2026-11-27) : l'éditeur a décidé de mesurer aussi les
 * revenants et le chemin épisode → fiche → clic. Le navigateur garde pour cela
 * une entrée de stockage local (`reco.mesure`, 13 mois sans prolongation,
 * refusable en un clic) qui ne le quitte JAMAIS : aucun identifiant n'existe.
 * Seuls trois oui/non (`revenant`, `aVuEpisode`, `aVuFiche`) accompagnent le
 * signal « page vue » (`evenementDeSignal`, plus bas) et le clic. La ligne de
 * visite, elle, ne porte toujours aucun parcours ; les mentions légales
 * décrivent chaque champ, et un test les relit contre les clés de ces lignes.
 *
 * L'HÉBERGEUR (AU-1 A, 2026-11-27)
 * --------------------------------
 * Chaque ligne porte un booléen `hebergeur` : l'adresse est-elle celle d'un
 * centre de données ou d'un VPN ? Il sert à séparer les robots des visiteurs.
 * Lu dans une table embarquée (`hebergeurs.mjs`), l'adresse n'est pas écrite.
 *
 * Pas de poids de réponse non plus. `server.mjs` compresse, et la compression
 * retire `Content-Length` — il annonçait la taille EN CLAIR. Le champ aurait
 * donc été vide pour toutes les pages HTML, c'est-à-dire précisément celles
 * qui comptent. Capter la taille compressée demanderait de modifier la couche
 * de compression, du code tenu à 100 % de couverture, pour une mesure que
 * l'éditeur a lui-même classée secondaire. Un champ qui prétend mesurer sans
 * mesurer vaut moins que pas de champ.
 */
import { createHash } from 'node:crypto';
import { paysDeIP } from './geoip.mjs';
import { estHebergeur } from './hebergeurs.mjs';

/**
 * Ce qui n'est pas une page : on ne compte pas les feuilles de style.
 *
 * Sans ce filtre, une seule visite écrirait trente lignes — une par ressource
 * — et les chiffres ne voudraient plus rien dire.
 */
const EXT_IGNOREES = new Set([
  '.css', '.js', '.mjs', '.map', '.svg', '.png', '.jpg', '.jpeg', '.webp',
  '.avif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.xml', '.json', '.txt',
]);

/** Chemins techniques : utiles au fonctionnement, pas à la fréquentation. */
const PREFIXES_IGNORES = ['/_astro/', '/api/', '/og/', '/.well-known/', '/bord/'];

/**
 * Pages d'administration : consultées par l'éditeur, pas par le public.
 *
 * Chemins EXACTS, pas des préfixes — `/audience` ne doit pas écarter
 * `/audiences-publiques`, qui serait une page comme une autre.
 *
 * Sans cette garde, `/audience` est arrivée en tête des pages les plus
 * consultées le jour même de sa mise en service, et ses appels sans clé — qui
 * répondent 404 — ont rempli la section des liens morts. Un tableau de bord
 * qui se compte lui-même dégrade ses chiffres à chaque consultation.
 *
 * `/bord` (décision du 2026-12-01, ADR 0064) : l'accueil du tableau de bord,
 * exact ; ses onglets passent par le préfixe `/bord/`. `/bordeaux` reste une
 * page.
 */
const CHEMINS_IGNORES = new Set(['/audience', '/bord']);

/**
 * Marqueurs de robots.
 *
 * La liste est courte et le restera : elle sert à SÉPARER, pas à identifier.
 * Un robot inconnu comptera comme un humain — mieux vaut ça qu'une liste
 * interminable qui finirait par distinguer les navigateurs entre eux.
 */
const MARQUEURS_ROBOT = [
  'bot', 'crawl', 'spider', 'slurp', 'facebookexternalhit', 'preview',
  'monitor', 'curl', 'wget', 'python-requests', 'headless', 'lighthouse',
];

/** Une requête vaut-elle d'être comptée comme page vue ? */
export function estUnePage(chemin, methode = 'GET') {
  if (methode !== 'GET') return false;
  if (typeof chemin !== 'string' || !chemin.startsWith('/')) return false;
  const sansQuery = chemin.split('?')[0];
  if (PREFIXES_IGNORES.some((p) => sansQuery.startsWith(p))) return false;
  // `trailingSlash: 'ignore'` : `/audience` et `/audience/` sont la même page.
  const nu = sansQuery.length > 1 && sansQuery.endsWith('/')
    ? sansQuery.slice(0, -1)
    : sansQuery;
  if (CHEMINS_IGNORES.has(nu)) return false;
  const point = sansQuery.lastIndexOf('.');
  if (point > sansQuery.lastIndexOf('/')) {
    return !EXT_IGNOREES.has(sansQuery.slice(point).toLowerCase());
  }
  return true;
}

/** Le chemin, sans la chaîne de requête — elle peut porter n'importe quoi. */
export function cheminSeul(url) {
  if (typeof url !== 'string') return '/';
  const chemin = url.split('?')[0].split('#')[0];
  return chemin.startsWith('/') ? chemin.slice(0, 512) : '/';
}

/**
 * Le domaine du référent, jamais son URL complète — celle-ci peut contenir
 * une recherche ou un identifiant de session.
 *
 * Rend `null` pour une navigation interne : ce qui nous intéresse, c'est
 * d'OÙ l'on arrive sur le site, pas comment on s'y déplace.
 */
export function provenance(referer, hoteDuSite) {
  if (!referer) return null;
  let hote;
  try {
    hote = new URL(referer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hote) return null;
  if (hoteDuSite && (hote === hoteDuSite || hote.endsWith(`.${hoteDuSite}`))) return null;
  return hote.slice(0, 128);
}

/**
 * Un préchargement n'est pas une visite.
 *
 * Le site précharge une page dès qu'on survole un lien (`prefetch: hover`
 * dans `astro.config.mjs`) : parcourir une liste de douze recos à la souris
 * envoyait douze requêtes, toutes comptées comme pages vues. Le navigateur
 * les signale — `Sec-Purpose: prefetch` pour `<link rel="prefetch">`, et un
 * `Sec-Fetch-Mode` autre que `navigate` pour le repli `fetch()` d'Astro.
 * Un navigateur qui n'envoie aucun de ces en-têtes est compté, faute de
 * pouvoir trancher.
 */
export function estPrechargement(entetes = {}) {
  const intention = [entetes['sec-purpose'], entetes.purpose, entetes['x-moz']]
    .filter((v) => typeof v === 'string')
    .join(' ')
    .toLowerCase();
  if (intention.includes('prefetch')) return true;
  const mode = entetes['sec-fetch-mode'];
  return typeof mode === 'string' && mode !== 'navigate';
}

/** Robot ou humain — un booléen, l'en-tête lui-même n'est jamais écrit. */
export function estRobot(userAgent) {
  if (!userAgent) return true; // Un client sans agent n'est pas un navigateur.
  const ua = userAgent.toLowerCase();
  return MARQUEURS_ROBOT.some((m) => ua.includes(m));
}

/**
 * `telephone`, `tablette`, `ordinateur` ou `inconnu` (BORD B, AUD-3 B,
 * 2026-12-01). Quatre catégories, jamais le modèle : au-delà, ce serait une
 * empreinte. Avant cette date la ligne portait `mobile` : l'agrégat les compte
 * à part (« mobile (avant) »), jamais comme téléphone.
 *
 * raccourci : par défaut, la plupart des iPad comptent comme Mac (Safari demande
 * la version ordinateur depuis iPadOS 13) : appareil `ordinateur`, système
 * `mac`. La catégorie tablette est surtout faite de tablettes Android. L'agent
 * ne permet pas de les distinguer, à revoir seulement si l'éditeur le demande.
 */
export function appareil(userAgent) {
  if (!userAgent) return 'inconnu';
  const ua = userAgent.toLowerCase();
  // « Tablet PC 2.0 » : marqueur de vieux Windows (ordinateur), pas une tablette.
  if (ua.includes('ipad') || (ua.includes('tablet') && !ua.includes('tablet pc'))) return 'tablette';
  if (ua.includes('iphone') || ua.includes('ipod')) return 'telephone';
  // Android : « Mobile » dans l'agent pour un téléphone, absent pour une tablette.
  if (ua.includes('android')) return ua.includes('mobile') ? 'telephone' : 'tablette';
  return ua.includes('mobile') ? 'telephone' : 'ordinateur';
}

/**
 * `ios`, `android`, `windows`, `mac`, `linux`, `autre` ou `inconnu` : la famille
 * du système, sans version. L'ordre compte : un agent iOS dit « like Mac OS X »
 * et un agent Android dit « Linux ».
 */
export function systeme(userAgent) {
  if (!userAgent) return 'inconnu';
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (ua.includes('android')) return 'android';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('macintosh') || ua.includes('mac os x')) return 'mac';
  if (/\bcros\b/.test(ua)) return 'autre'; // pas « micROSoft »
  if (ua.includes('linux') || ua.includes('x11')) return 'linux';
  return 'autre';
}

/**
 * La langue préférée, réduite à son code sur deux lettres.
 *
 * L'en-tête complet (`fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7`) est un composant
 * d'empreinte connu ; « fr » ne l'est pas.
 */
export function langue(acceptLanguage) {
  if (!acceptLanguage) return null;
  const premier = acceptLanguage.split(',')[0]?.trim().slice(0, 5) ?? '';
  const code = premier.split('-')[0].toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : null;
}

/**
 * En-têtes de pays qu'un intermédiaire peut poser.
 *
 * On lit ce qui est offert plutôt que d'embarquer une base GeoIP de plusieurs
 * mégaoctets. Si l'hébergeur n'en pose aucun, le champ vaut `null` et le
 * tableau de bord le dit — plutôt que de faire croire à une mesure absente.
 */
const ENTETES_PAYS = [
  'cf-ipcountry',        // Cloudflare
  'x-geo-country',
  'x-country-code',
  'x-appengine-country',
  'x-vercel-ip-country',
];

/**
 * Le code pays sur deux lettres.
 *
 * L'en-tête d'abord : quand l'hébergeur en pose un, il vaut mieux que notre
 * table — il voit l'adresse réelle, là où nous ne voyons que ce que le proxy
 * a bien voulu transmettre. Vérifié le 2026-08-25, Infomaniak n'en pose
 * aucun ; d'où le repli sur `geoip.mjs` et sa table embarquée.
 */
export function pays(entetes, ip = null, { resoudre = paysDeIP } = {}) {
  for (const nom of ENTETES_PAYS) {
    const brut = entetes?.[nom];
    if (typeof brut !== 'string') continue;
    const code = brut.trim().toUpperCase();
    // `XX` et `T1` sont les codes « inconnu » et « réseau Tor » de Cloudflare.
    if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') return code;
  }
  return ip ? resoudre(ip) : null;
}

/** L'adresse appartient-elle à un hébergeur ? Faux sans adresse. */
export function heberge(ip, { resoudre = estHebergeur } = {}) {
  return ip ? resoudre(ip) : false;
}

/**
 * Un identifiant de visiteur qui ne survit pas à la journée.
 *
 * Condensat de l'adresse IP, d'un sel secret et de la DATE. Le sel change de
 * portée chaque jour : deux visites du même appareil à 24 h d'intervalle
 * donnent deux identifiants sans rapport, et rien ne se recoud dans le temps.
 * Tronqué à 12 caractères — assez pour distinguer, trop court pour prétendre
 * remonter à quoi que ce soit.
 *
 * Rend `null` sans IP : on ne hache pas une valeur par défaut, qui
 * regrouperait tous les visiteurs anonymes sous un même identifiant.
 */
export function empreinteDuJour(ip, sel, jour) {
  if (!ip || !sel) return null;
  return createHash('sha256').update(`${sel}|${jour}|${ip}`).digest('hex').slice(0, 12);
}

/** L'heure ISO, arrondie — à la milliseconde, l'horodatage identifierait. */
export function heureRonde(date) {
  const d = new Date(date);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

/**
 * Assemble l'événement écrit sur disque.
 *
 * Tout ce qui entre ici est brut ; tout ce qui en sort est catégorisé. C'est
 * le seul endroit à relire pour savoir ce que le site conserve de ses
 * visiteurs.
 */
export function evenementDeVisite({
  chemin,
  methode = 'GET',
  statut = 200,
  entetes = {},
  ip = null,
  sel = null,
  hoteDuSite = null,
  dureeMs = null,
  maintenant = new Date(),
}) {
  const jour = maintenant.toISOString().slice(0, 10);
  return {
    ts: heureRonde(maintenant),
    chemin: cheminSeul(chemin),
    statut,
    robot: estRobot(entetes['user-agent']),
    prechargement: estPrechargement(entetes),
    appareil: appareil(entetes['user-agent']),
    systeme: systeme(entetes['user-agent']),
    provenance: provenance(entetes.referer, hoteDuSite),
    langue: langue(entetes['accept-language']),
    pays: pays(entetes, ip),
    hebergeur: heberge(ip),
    visiteur: empreinteDuJour(ip, sel, jour),
    dureeMs: typeof dureeMs === 'number' ? Math.round(dureeMs) : null,
  };
}

/**
 * La ligne d'un signal « page vue » (AU-1 A, 2026-11-27), reçu par `signal.mjs`.
 *
 * Même règle qu'une visite : tout ce qui entre est brut, tout ce qui sort est
 * catégorisé. La ligne ne porte ni statut, ni agent, ni langue : un signal
 * dit seulement « un navigateur a affiché cette page », avec l'empreinte du
 * jour, l'indication d'hébergeur de l'adresse et, depuis AU-2 B (27/11/2026),
 * trois oui/non gardés par le navigateur : `revenant`, `aVuEpisode`, `aVuFiche`.
 * `null` = non communiqué (ancien script en cache) : jamais un « non » inventé.
 * Rien d'autre du navigateur n'entre sur la ligne.
 */
export function evenementDeSignal({
  chemin,
  ip = null,
  sel = null,
  maintenant = new Date(),
  revenant = null,
  aVuEpisode = null,
  aVuFiche = null,
}) {
  const jour = maintenant.toISOString().slice(0, 10);
  return {
    ts: heureRonde(maintenant),
    nature: 'signal',
    chemin: cheminSeul(chemin),
    hebergeur: heberge(ip),
    visiteur: empreinteDuJour(ip, sel, jour),
    revenant,
    aVuEpisode,
    aVuFiche,
  };
}

/**
 * La ligne d'un signal de fin de visite (BORD B, AUD-1 A, 2026-12-01), reçu par
 * `signal.mjs`. Une tranche de durée en temps de page visible (jamais la durée
 * exacte) et un oui/non « a interagi » (défilement, toucher ou touche) : rien
 * d'autre ne vient du navigateur. L'empreinte est celle du jour, comme pour un
 * signal « page vue ». Ce n'est jamais une visite : l'agrégat ne prend pour
 * visite qu'une ligne sans `nature`.
 */
export function evenementDeFin({
  chemin,
  tranche,
  interagi,
  ip = null,
  sel = null,
  maintenant = new Date(),
}) {
  const jour = maintenant.toISOString().slice(0, 10);
  return {
    ts: heureRonde(maintenant),
    nature: 'fin',
    chemin: cheminSeul(chemin),
    tranche,
    interagi,
    visiteur: empreinteDuJour(ip, sel, jour),
  };
}
