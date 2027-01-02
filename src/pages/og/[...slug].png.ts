/**
 * Endpoint OG PNG dynamique, rendu à la demande (PR-05b).
 *
 * Routes servies :
 *  - /og/default.png                            (carte de repli)
 *  - /og/<source>.png                           (source, accueil mono-source)
 *  - /og/<source>/episode/<guid>.png            (épisode avec ≥ 1 reco)
 *  - /og/<source>/galerie/<slug>.png            (galerie par type)
 *  - /og/<source>/oeuvre/<itemId>.png           (œuvre assez citée)
 *
 * Le cache est sous `<dossier de données>/cartes`, résolu à chaque rendu
 * (PR06-D10, D49 ; ADR 0050) : un dossier que le déploiement ne remplace pas,
 * et que `dossierDonnees` désigne pour tout le site.
 */

import type { APIRoute } from 'astro';
import { join } from 'node:path';
import { lecteur } from '../../lib/catalog/reader';
import { renderOG } from '../../lib/og/renderer.js';
import { dossierDonnees } from '../../server/catalogue/donneesSite.ts';
import { donneesDeCarte } from '../../lib/pages/cartes';

/**
 * Les cartes « Étiquette » (audit d'interface du 2026-10-07) : accueil,
 * sources, épisodes, galeries et fiches d'œuvre. Le choix des cartes et leurs
 * chiffres vivent dans `lib/og/cartes.ts`, la lecture des collections dans
 * `lib/pages/cartes.ts` : l'endpoint retrouve sa carte par son adresse
 * (PR05-D15) ; sinon, la page 404 du site (D61).
 */
export const GET: APIRoute = async (contexte) => {
  const carte = await donneesDeCarte(lecteur(contexte), contexte.params);
  // Un endpoint qui répond 404 n'est pas renvoyé par Astro vers la page 404 : la
  // réécriture la rend (plan PR-05 § 22, PR05-D61).
  if (carte === null) return contexte.rewrite('/404');
  // `dossierDonnees` lève sur une variable vide : le renderer l'appelle dans son `try`, et la carte se rend sans cache.
  const png = await renderOG(carte, { dossierCache: () => join(dossierDonnees(process.env), 'cartes') });
  // TS 5.7 a rendu `Uint8Array` generique sur son buffer ; `BodyInit`
  // n'accepte que la variante `ArrayBuffer`. Le PNG rendu par resvg en est
  // bien une — l'ecart est purement nominal, aucun changement d'execution.
  return new Response(png as Uint8Array<ArrayBuffer>, {
    headers: { 'Content-Type': 'image/png' },
  });
};
