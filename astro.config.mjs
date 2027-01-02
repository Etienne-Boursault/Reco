import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import { integrationDesRoutes } from './src/server/catalogue/routesDuBuild.mjs';

/**
 * Site multi-source de recommandations de podcasts.
 *
 * `site` est lu depuis l'environnement pour s'adapter au déploiement
 * (Netlify / Vercel / GitHub Pages). En **production**, l'absence de
 * `SITE_URL` est une faute critique : tous les URLs absolus (`og:url`,
 * `canonical`) tomberaient sur `reco.example`. On `throw`
 * dans ce cas pour faire échouer le build (CR senior H10).
 */
const isProd = process.env.NODE_ENV === 'production' || process.env.CI === 'true';
const siteUrl = process.env.SITE_URL;
if (isProd && !siteUrl) {
  throw new Error(
    "[astro.config] SITE_URL est requis en production (build CI/CD). " +
    "Sans valeur, og:url et canonical fuiteraient `https://reco.example`. " +
    "Configure la variable d'environnement avant `astro build`.",
  );
}

export default defineConfig({
  site: siteUrl || 'https://reco.example',
  // Un seul build : les pages du catalogue sont rendues à la demande, sur la publication servie
  // (`src/server/catalogue/routesDuBuild.mjs`).
  //
  // Mode `middleware` et NON `standalone` : en standalone, Astro démarre son
  // propre serveur HTTP et rien ne peut s'insérer devant. Or `@astrojs/node`
  // ne compresse pas, et l'hébergement n'offre aucun réglage pour le faire —
  // le site partait donc à 2599 Ko au lieu de 199 (mesuré le 2026-08-16).
  // En `middleware`, l'entrée exporte un gestionnaire que `server.mjs` monte
  // derrière sa propre couche de compression. C'est `server.mjs` que lance
  // `npm start`, et donc l'hébergeur.
  adapter: node({ mode: 'middleware' }),
  trailingSlash: 'ignore',
  // Astro 7 bascule `compressHTML` sur `'jsx'` par défaut : la compression
  // devient JSX-aware et SUPPRIME les blancs entre un texte et une balise
  // inline quand ils ne tiennent qu'à un retour à la ligne du template.
  // Mesuré sur ce site : ça collait le texte sur 1 123 pages sur 2 661
  // (« publiée sur<a>source-internet.fr</a>et agrège » → « publiée
  // sursource-internet.fret agrège », « dans leManifeste éthique »). Ni le
  // build, ni vitest, ni l'a11y, ni le contraste ne voient les espaces : le
  // défaut se serait déployé sans qu'aucune porte ne sonne. On garde donc le
  // comportement HTML-aware d'Astro 5, qui préserve ces espaces.
  compressHTML: true,
  // Précharge la page cible au survol d'un lien — UX plus vive pour la
  // navigation catalogue → fiche épisode (réseau peu coûteux).
  prefetch: { defaultStrategy: 'hover' },
  integrations: [integrationDesRoutes(process.env)],
});
