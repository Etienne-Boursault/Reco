/**
 * Ce que l'onglet Audience de `/bord` dit des chiffres d'`agregerVisite` : des
 * titres lisibles à la place des chemins, des noms de plateformes, la longueur des
 * barres (décision du 2026-12-02 : « les graphiques de l'audience ne sont pas
 * clairs » ; ADR 0056). Rien n'est recompté ici : on met en forme ce que
 * l'agrégat rend, et rien d'autre.
 *
 * BORD B V2, Q8 A (2026-12-07) : la V2 ne lit pas le corpus avant la bascule du
 * catalogue. Les titres des pages arrivent dans la brique `titres` du résumé que la
 * chaîne envoie (`titresDuResume`) ; plus de `astro:content` ici (ROU-7 le refuse).
 *
 * F22 : une page qu'on ne sait pas nommer garde son chemin (jamais une erreur,
 * jamais un titre inventé, jamais une ligne vide) ; un jour inconnu n'a pas de
 * hauteur (`null`), il ne vaut pas 0. Un texte venu d'un visiteur (chemin,
 * provenance) n'est jamais interprété : le composant l'écrit tel quel et Astro
 * l'échappe.
 */
import type { ClickCategory } from '../tracking/types';
import type { TitresDuResume } from './lecture';

// --- Titres des pages ------------------------------------------------------------------------

/** Le titre reçu de la chaîne pour ce chemin, « Accueil » pour `/` ; sinon le chemin tel quel. */
export function titreDePage(chemin: string, titres: TitresDuResume | null): string {
  return titres?.pages.find((p) => p.chemin === chemin)?.titre || (chemin === '/' ? 'Accueil' : chemin);
}

// --- Provenances -----------------------------------------------------------------------------

const PROVENANCES: Record<string, string> = {
  'www.google.com': 'Google', 'google.com': 'Google', 'www.google.fr': 'Google', 'google.fr': 'Google',
  'www.instagram.com': 'Instagram', 'l.instagram.com': 'Instagram', 'instagram.com': 'Instagram',
  'www.youtube.com': 'YouTube', 'm.youtube.com': 'YouTube', 'youtube.com': 'YouTube',
  'l.facebook.com': 'Facebook', 'www.facebook.com': 'Facebook', 'm.facebook.com': 'Facebook', 'facebook.com': 'Facebook',
  'www.bing.com': 'Bing', 'bing.com': 'Bing',
  'duckduckgo.com': 'DuckDuckGo', 'www.qwant.com': 'Qwant', 'qwant.com': 'Qwant',
};

/** « www.google.com » → « Google » ; un hôte qu'on ne connaît pas s'affiche tel quel, sans « www. ». */
export const nomDeProvenance = (hote: string): string => (Object.hasOwn(PROVENANCES, hote) ? PROVENANCES[hote] : hote.replace(/^www\./, ''));

// --- Plateformes -----------------------------------------------------------------------------

const PLATEFORMES: Record<ClickCategory, string> = {
  tmdb: 'TMDB',
  spotify: 'Spotify',
  imdb: 'IMDb',
  youtube: 'YouTube',
  library: 'Librairies',
  other: 'Autres',
};

/** Le nom lisible d'une catégorie de clic ; une catégorie qu'on ne connaît pas reste telle quelle. */
export const nomDePlateforme = (cle: string): string => (Object.hasOwn(PLATEFORMES, cle) ? PLATEFORMES[cle as ClickCategory] : cle);

// --- Barres ----------------------------------------------------------------------------------

/** La hauteur (en %) de la barre de chaque jour, relative au plus grand ; `null` pour un jour inconnu. Un jour à 0 n'a pas de barre. */
export function hauteursDesJours(valeurs: (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...valeurs.map((v) => v ?? 0));
  return valeurs.map((v) => (v === null ? null : v > 0 ? Math.max(2, Math.round((100 * v) / max)) : 0));
}

export interface Part { nom: string; n: number; k: string; pct: number }

/** Les parts d'une barre empilée : chaque `pct` est sa part du total, et leur somme fait 100 (total nul : aucune part). */
export function parts(segments: { nom: string; n: number; k: string }[]): Part[] {
  const total = segments.reduce((somme, s) => somme + s.n, 0);
  return total === 0 ? [] : segments.filter((s) => s.n > 0).map((s) => ({ ...s, pct: (100 * s.n) / total }));
}

const NOM_DU_RESTE = 'autres';

/**
 * Une barre dont les couleurs vont au plus grand d'abord (`k1` à `k5` de la charte). Au-delà de cinq
 * parts, ou dès que `autres` (ce que l'agrégat a déjà coupé) n'est pas nul, seules les quatre plus
 * grandes ont leur couleur et le reste se somme dans « autres », en gris (`k5`).
 */
export function pileParRang(segments: { nom: string; n: number }[], autres = 0): Part[] {
  const vues = segments.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const gardees = vues.length + (autres > 0 ? 1 : 0) <= 5 ? vues : vues.slice(0, 4);
  const reste = autres + vues.slice(gardees.length).reduce((somme, s) => somme + s.n, 0);
  return parts([
    ...gardees.map((s, i) => ({ ...s, k: `k${i + 1}` })),
    ...(reste > 0 ? [{ nom: NOM_DU_RESTE, n: reste, k: 'k5' }] : []),
  ]);
}
