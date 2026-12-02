/**
 * Ce que l'onglet Audience de `/bord` dit des chiffres d'`agregerVisite` : des
 * titres lisibles à la place des chemins, des noms de plateformes, la longueur des
 * barres (décision du 2026-12-02 : « les graphiques de l'audience ne sont pas
 * clairs » ; ADR 0056). Rien n'est recompté ici : on met en forme ce que
 * l'agrégat rend, et rien d'autre.
 *
 * F22 : une page qu'on ne sait pas nommer garde son chemin (jamais une erreur,
 * jamais un titre inventé) ; un jour inconnu n'a pas de hauteur (`null`), il ne
 * vaut pas 0. Un texte venu d'un visiteur (chemin, provenance) n'est jamais
 * interprété : le composant l'écrit tel quel et Astro l'échappe.
 */
import { getCollection } from 'astro:content';
import type { ClickCategory } from '../tracking/types';
import { suiteDuTitre } from './lecture';

// --- Titres des pages ------------------------------------------------------------------------

export interface TitresDesPages {
  sources: string[];
  episodes: { source: string; guid: string; titre: string; saison?: number; numero?: number }[];
  oeuvres: { id: string; titre: string }[];
}

/** Les titres connus du site, lus dans les collections ; une collection illisible donne une liste vide, les pages gardent alors leur chemin. */
export async function lireLesTitres(): Promise<TitresDesPages> {
  const lire = async (nom: 'sources' | 'episodes' | 'items'): Promise<any[]> => {
    try {
      return await getCollection(nom);
    } catch {
      return [];
    }
  };
  const [sources, episodes, items] = await Promise.all([lire('sources'), lire('episodes'), lire('items')]);
  return {
    sources: sources.map((s) => s.id),
    episodes: episodes.map((e) => ({ source: e.data.sourceId.id, guid: e.data.guid, titre: e.data.title, saison: e.data.season, numero: e.data.number })),
    oeuvres: items.map((i) => ({ id: i.data.id, titre: i.data.title })),
  };
}

function titreDEpisode(e: TitresDesPages['episodes'][number]): string {
  const dansLeTitre = /S\d+-E\d+/i.exec(e.titre)?.[0] ?? null;
  const code = e.saison && e.numero ? `S${e.saison}-E${e.numero}` : dansLeTitre;
  // `suiteDuTitre` retire le code ; sans code dans le titre, elle viderait tout le titre.
  const suite = dansLeTitre ? suiteDuTitre({ titre: e.titre, guid: e.guid }) : e.titre;
  return [code, suite].filter(Boolean).join(' · ');
}

/** « S6-E11 · titre » pour un épisode, le titre d'une fiche d'œuvre, « Accueil » ; sinon le chemin tel quel. */
export function titreDePage(chemin: string, titres: TitresDesPages): string {
  if (chemin === '/') return 'Accueil';
  const morceaux = chemin.split('/').slice(1).map((m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
  const [source, rubrique, id, ...suite] = morceaux;
  if (!titres.sources.includes(source)) return chemin;
  if (rubrique === undefined) return 'Accueil';
  if (suite.length > 0 || id === undefined) return chemin;
  if (rubrique === 'episode') {
    const e = titres.episodes.find((x) => x.source === source && x.guid === id);
    return (e && titreDEpisode(e)) || chemin;
  }
  if (rubrique === 'oeuvre') return titres.oeuvres.find((x) => x.id === id)?.titre ?? chemin;
  return chemin;
}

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
