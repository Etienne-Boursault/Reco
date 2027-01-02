/**
 * Redirections permanentes des pages d'œuvre fusionnées.
 *
 * Fusionner deux fiches supprime la perdante, et son adresse `/oeuvre/<id>`,
 * déjà indexée et parfois partagée, répondait 404. Les outils de fusion notent
 * chaque ancienne adresse (`tools/redirections_oeuvres.py`), la base les garde
 * et l'instantané les porte ; ce module y répond par un 301, qui dit aux
 * moteurs de transférer la page.
 */

/**
 * Les adresses que des visiteurs devinent, vers la page qui y répond.
 *
 * Décision « A » du 2026-12-13 : `/contactez-nous` et `/nous-contacter`
 * répondaient 404 à des visiteurs confirmés humains. Elles sont au site, pas au
 * contenu : une publication ne les porte ni ne les retire.
 */
export const REDIRECTIONS_DU_SITE = new Map([
  ['/contactez-nous', '/contact'],
  ['/nous-contacter', '/contact'],
]);

/**
 * La cible d'une URL demandée, requête comprise, ou `null`.
 *
 * La barre finale est ignorée (`trailingSlash: 'ignore'`) ; la chaîne de
 * requête suit la redirection, pour ne perdre ni un filtre ni un marqueur.
 */
export function cibleDe(table, url) {
  if (table.size === 0) return null;
  const debutRequete = url.indexOf('?');
  const chemin = debutRequete === -1 ? url : url.slice(0, debutRequete);
  const requete = debutRequete === -1 ? '' : url.slice(debutRequete);
  const sansBarre = chemin.length > 1 ? chemin.replace(/\/+$/, '') : chemin;
  const cible = table.get(sansBarre);
  return cible ? cible + requete : null;
}

/**
 * Un 301 sans durée, le navigateur le garde sans limite : une redirection
 * corrigée (la cible d'une fusion qui change, une fiche séparée à nouveau)
 * ne l'atteindrait jamais. Une heure suffit à épargner le serveur.
 */
export const CACHE_REDIRECTION = 'public, max-age=3600';

/** Répond 301 si l'URL a une cible. Rend `true` si la réponse est partie. */
export function rediriger(table, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const cible = cibleDe(table, req.url || '/');
  if (!cible) return false;
  res.writeHead(301, { Location: cible, 'Content-Length': 0, 'Cache-Control': CACHE_REDIRECTION });
  res.end();
  return true;
}
