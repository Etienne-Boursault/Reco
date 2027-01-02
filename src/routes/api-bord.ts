/**
 * GET /api/bord — l'audience et les signalements en attente, pour le tableau
 * de bord de venus (tableau de bord, R2 B du 27/11/2026 ; TB-1 C du
 * 28/11/2026, l'audience au centre).
 *
 * L'ACCÈS
 * -------
 * La même clé que `/audience` (`RECO_AUDIENCE_KEY`), comparée par `acces()`
 * en temps constant, mais reçue dans l'en-tête `X-Reco-Cle`, jamais dans
 * l'URL : un appel de machine n'a pas de signet, et l'URL finit dans les
 * journaux. Sans clé valide, ou pour toute autre méthode que GET, la route
 * répond comme `/audience` sans clé : 404, texte « Page introuvable » (7/12/2026 :
 * c'est la réponse de `/audience`, pas celle d'une adresse inconnue, que seuls
 * les deux `POST` du tableau de bord rendent).
 *
 * Comme `/audience`, elle n'est pas dans `src/pages/` : `routesDuBuild.mjs`
 * l'injecte, et `HORS_CATALOGUE` (`routes.mjs`) la
 * laisse passer avant la bascule, car elle ne lit pas le catalogue. La mesure
 * ignore `/api/` (`derive.mjs`) : les appels de venus ne comptent pas comme des visites.
 *
 * LA LECTURE
 * ----------
 * `lireAudience`, la même que `/audience`, sur 7 puis 30 jours : deux
 * lectures du disque. C'est venus qui espace ses appels (au plus un toutes les
 * 10 min) : la route elle-même n'impose aucune limite. Le résumé est fait par
 * `src/lib/bord/resume.ts`, qui ne laisse sortir d'un signalement ni le nom,
 * ni l'adresse, ni le texte.
 *
 * LES TITRES (BORD B V2, Q8 A, 7/12/2026)
 * ---------------------------------------
 * La chaîne titre ce que les onglets montrent : `signalements.enAttente` (les 10 que l'onglet
 * À faire liste) et `pagesATitrer`. Pour les pages, la route lit les trois classes de `?qui=`
 * (`CLASSES_PAR_QUI`) sur 7 jours par `agregerVisite`, la fonction de l'onglet Audience : une
 * page des incertains absente des confirmés est donc titrée aussi (R-2).
 *
 * `new Date()` : l'heure du résumé, lue UNE fois à la requête et partagée avec les lectures des
 * classes (exception de la garde d'horloge des pages, hors du catalogue).
 */
import type { APIRoute } from 'astro';

import { acces } from '../lib/audience/acces.mjs';
import type { Compte } from '../lib/audience/agregat';
import { sourcesDisponibles } from '../lib/audience/agregat';
import { agregerVisite } from '../lib/audience/agregat-visite';
import type { ClasseDemandee } from '../lib/audience/agregat-visite';
import { lireAudience } from '../lib/audience/vue';
import { CLASSES_PAR_QUI } from '../lib/bord/onglets.mjs';
import { duDossier, resumerBord } from '../lib/bord/resume';
import { listReports, listSourcesWithReports } from '../lib/reports/storage';
import type { Report } from '../lib/reports/types';

const ENTETES = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

/**
 * Tous les signalements, ou `null` (journalisé) si un dossier ou un fichier ne se lit pas :
 * un fichier sauté en silence ferait dire « aucun en attente ».
 */
function lireSignalements(racine: string): Report[] | null {
  try {
    const sautes: string[] = [];
    const tous = listSourcesWithReports(racine).flatMap((s) => duDossier(s, listReports(s, { cwd: racine, sautes })));
    if (sautes.length > 0) {
      console.error('[api/bord] signalements illisibles :', sautes);
      return null;
    }
    return tous;
  } catch (e) {
    console.error('[api/bord] signalements illisibles :', e);
    return null;
  }
}

/**
 * Les pages classées de chaque classe de `?qui=` sur 7 jours. Une lecture en échec est journalisée
 * et rend `[]` : le résumé part quand même, ses pages gardent leur adresse jusqu'au suivant (F4).
 */
function lirePagesParClasse(racine: string, hoteDuSite: string, aujourdhui: Date): Compte[][] {
  try {
    const sourceId = sourcesDisponibles(racine);
    return Object.values(CLASSES_PAR_QUI).map(
      (classe) => agregerVisite({ racine, sourceId, nbJours: 7, aujourdhui, hoteDuSite, classe: classe as ClasseDemandee }).topPages,
    );
  } catch (e) {
    console.error('[api/bord] pages à titrer illisibles :', e);
    return [];
  }
}

export const ALL: APIRoute = ({ request, url, site }) => {
  if (request.method !== 'GET' || !acces(request.headers.get('x-reco-cle')).ouvert) {
    return new Response('Page introuvable', {
      status: 404,
      headers: { ...ENTETES, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  const racine = process.cwd();
  const lire = (nbJours: number) => lireAudience({ racine, filtre: null, nbJours, site, url });
  const maintenant = new Date();
  const resume = resumerBord({
    sept: lire(7),
    trente: lire(30),
    signalements: lireSignalements(racine),
    pagesParClasse: lirePagesParClasse(racine, site?.hostname ?? url.hostname, maintenant),
    maintenant,
  });
  return new Response(JSON.stringify(resume), {
    status: 200,
    headers: { ...ENTETES, 'Content-Type': 'application/json; charset=utf-8' },
  });
};
