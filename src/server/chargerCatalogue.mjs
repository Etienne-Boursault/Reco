/**
 * Le chargement du catalogue de la V2 au lancement du serveur (plan PR-04
 * § 5.11, PR04-D30 ; revue 1 de PR-04b-2, E1 ; tour 2) : sorti de
 * `server.mjs` pour que ses replis soient joués par des tests.
 *
 * Un seul mode (PR sans données, 31/12/2026). Table des cas (F10) ; `503` est
 * le 503 de configuration (`service: null`), et le journal dit ce qui manque :
 *
 * | marque du build | `RECO_CATALOGUE_SOURCE`      | issue                    |
 * | --------------- | ---------------------------- | ------------------------ |
 * | illisible       | quelle qu'elle soit          | 503, rien n'est importé  |
 * | absente         | quelle qu'elle soit          | 503, rien n'est importé  |
 * | présente        | absente                      | 503, rien n'est importé  |
 * | présente        | inconnue, configuration fausse | 503                    |
 * | présente        | connue                       | le service               |
 * | présente        | connue, mais un import échoue | 503                     |
 *
 * - La configuration puis le service sont importés par `importer` (des
 *   `import()` dynamiques dans `server.mjs`) : un module absent ou cassé (un
 *   `node_modules` incomplet, l'incident du 2026-08-21) ne tue pas le
 *   processus ; le journal dit le code de l'erreur, jamais son message, qui
 *   peut citer un chemin ou une valeur.
 * - Les avertissements de la configuration vont au journal.
 * - PR05-D6 (PR-05b) : un build porte une marque,
 *   `dist/server/reco-catalogue-ssr.json` (`routesDuBuild.mjs`). Un dossier
 *   `dist` sans elle n'est pas servi. Une marque illisible (une autre erreur
 *   que ENOENT, ou un autre contenu) se dit avec sa cause (PR-05b, revue 1).
 *
 * - PR-07-3 (17/11, PR07-D51, D73) : le catalogue porte `publication`, celle
 *   du lancement (`lancement.ts`, qui reçoit l'environnement) ; dans tout 503
 *   de configuration, `RECO_PUBLICATION_CLES` posée donne la publication en
 *   panne (503 `configuration` sur les routes, une ligne de journal) : un 404
 *   dirait à venus que les routes sont retirées, pas que le site est en panne.
 * - PR-10 (PR10-D8, 24/11/2026) : il porte aussi `vignettes`, le dossier des
 *   vignettes du lancement, que lit le rang 3 bis de `serveur.mjs`.
 * - PR-LISTES (L-6, 31/12/2026) : et `listes`, les listes que le site sert, que
 *   `serveur.mjs` capture à chaque requête.
 *
 * Ce module n'importe que `node:fs` et `catalogue/routes.mjs` : `server.mjs` le
 * charge statiquement, et son graphe statique ne tire que des modules `node:`
 * (ENV-2).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { publicationEnPanne } from './catalogue/routes.mjs';

/** Le nom de la marque, que `routesDuBuild.mjs` écrit en l'important d'ici (F2). */
export const FICHIER_MARQUE = 'reco-catalogue-ssr.json';

/**
 * La marque du dossier serveur du build (revue 1 de PR-05b, F4, F8) :
 * `{ etat: 'presente' }` pour `{ "catalogueSsr": true }` ; `{ etat: 'absente' }`
 * seulement quand le fichier n'existe pas (ENOENT) ;
 * `{ etat: 'illisible', cause }` pour tout le reste (accès refusé, un dossier à
 * sa place, un JSON tronqué, un autre contenu) : le journal le dit tel quel,
 * sans le faire passer pour une marque absente. La cause est le code de
 * l'erreur, jamais son message, qui peut citer un chemin.
 */
export function marqueDe(dossierServeur, { lire = readFileSync } = {}) {
  let texte;
  try {
    texte = lire(join(dossierServeur, FICHIER_MARQUE), 'utf8');
  } catch (e) {
    return e?.code === 'ENOENT' ? { etat: 'absente' } : { etat: 'illisible', cause: e?.code ?? 'erreur' };
  }
  let contenu;
  try {
    contenu = JSON.parse(texte);
  } catch {
    return { etat: 'illisible', cause: 'JSON illisible' };
  }
  return contenu?.catalogueSsr === true ? { etat: 'presente' } : { etat: 'illisible', cause: 'contenu inattendu' };
}

/**
 * `importer(nom)` rend le module `configuration` ou `lancement` ; `env`, les
 * variables ; `buildId()`, le `buildId` lu au besoin (une fois, passé aussi au lancement pour la route
 * `etat`, PR07-D106) ; `journal`, la console ;
 * `marque()`, l'état de la marque du build (`marqueDe`).
 */
export async function chargerCatalogue(importer, env, { buildId = () => '', journal = console, marque = () => ({ etat: 'absente' }) } = {}) {
  const fausse = () => {
    if (env.RECO_PUBLICATION_CLES === undefined) return { catalogue: { service: null, ferme: false, buildId: buildId() }, lancement: null };
    journal.error('[publication] RECO_PUBLICATION_CLES posée sur un catalogue mal configuré : 503 configuration sur les routes');
    return { catalogue: { service: null, ferme: false, buildId: buildId(), publication: publicationEnPanne() }, lancement: null };
  };
  const m = marque();
  if (m.etat === 'illisible') {
    journal.error(`[catalogue] la marque du build (reco-catalogue-ssr.json) ne se lit pas (${m.cause}) : 503 de configuration`);
    return fausse();
  }
  if (m.etat === 'absente') {
    journal.error('[catalogue] le build n’a pas sa marque (reco-catalogue-ssr.json) : 503 de configuration');
    return fausse();
  }
  if (env.RECO_CATALOGUE_SOURCE === undefined) {
    journal.error('[catalogue] RECO_CATALOGUE_SOURCE absente : 503 de configuration');
    return fausse();
  }
  try {
    const { serviceDepuisEnv } = await importer('configuration');
    const configuration = serviceDepuisEnv(env);
    if (configuration.statut === 'erreur') {
      journal.error(`[catalogue] configuration fausse, ${configuration.variable} : ${configuration.motif}`);
      return fausse();
    }
    for (const avertissement of configuration.avertissements) journal.warn(`[catalogue] ${avertissement}`);
    const { creerService } = await importer('lancement');
    // PR07-D106 (PR-07-4) : lu une fois, le même pour `/.well-known` et la route `etat`.
    const id = buildId();
    const lancement = creerService(configuration, { env, buildId: id });
    return { catalogue: { service: lancement.service, ferme: configuration.ferme, buildId: id, publication: lancement.publication, vignettes: lancement.vignettes, listes: lancement.listes }, lancement };
  } catch (err) {
    journal.error(`[catalogue] le catalogue ne se charge pas (${err?.code ?? 'erreur'}) : 503 de configuration`);
    return fausse();
  }
}
