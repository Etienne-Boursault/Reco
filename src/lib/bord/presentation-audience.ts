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
  /** Le nom de l'émission de chaque source (`id` → titre), pour le retirer de la fin des titres d'épisode. */
  emissions?: Record<string, string>;
  episodes: { source: string; guid: string; titre: string; saison?: number; numero?: number }[];
  /** `sources` : celles où la fiche existe (une mention visible) ; absent si les mentions n'ont pas pu être lues. */
  oeuvres: { id: string; titre: string; sources?: string[] }[];
}

/**
 * Les titres connus du site, lus dans les collections ; une collection illisible donne une liste vide
 * (dite dans le journal du serveur), les pages gardent alors leur chemin.
 */
export async function lireLesTitres(): Promise<TitresDesPages> {
  const lire = async (nom: 'sources' | 'episodes' | 'items' | 'mentions'): Promise<any[] | null> => {
    try {
      return await getCollection(nom);
    } catch (e) {
      console.error(`[bord] collection « ${nom} » illisible :`, e);
      return null;
    }
  };
  const [sources, episodes, items, mentions] = await Promise.all([lire('sources'), lire('episodes'), lire('items'), lire('mentions')]);
  // La fiche d'une œuvre n'existe que dans les sources où elle a une mention visible (comme `utils/oeuvreDesRecos.ts`).
  const parOeuvre = new Map<string, Set<string>>();
  for (const m of mentions ?? []) {
    if (m.data.status !== 'discarded') parOeuvre.set(m.data.itemId, (parOeuvre.get(m.data.itemId) ?? new Set()).add(m.data.sourceRef.sourceId));
  }
  return {
    sources: (sources ?? []).map((s) => s.id),
    emissions: Object.fromEntries((sources ?? []).filter((s) => s.data?.title).map((s) => [s.id, s.data.title])),
    episodes: (episodes ?? []).map((e) => ({ source: e.data.sourceId.id, guid: e.data.guid, titre: e.data.title, saison: e.data.season, numero: e.data.number })),
    oeuvres: (items ?? []).map((i) => ({ id: i.data.id, titre: i.data.title, ...(mentions ? { sources: [...(parOeuvre.get(i.data.id) ?? [])] } : {}) })),
  };
}

/** Le titre sans « (nom de l'émission) » à la fin : le nom de l'émission est celui de toutes les pages. */
function sansEmission(titre: string, emission: string | undefined): string {
  const fin = emission ? `(${emission})` : null;
  const net = titre.trimEnd();
  return fin && net.toLowerCase().endsWith(fin.toLowerCase()) ? net.slice(0, -fin.length).trimEnd() : titre;
}

function titreDEpisode(e: TitresDesPages['episodes'][number], emission?: string): string {
  const dansLeTitre = /S\d+-E\d+/i.exec(e.titre)?.[0] ?? null;
  const code = e.saison && e.numero ? `S${e.saison}-E${e.numero}` : dansLeTitre;
  // `suiteDuTitre` retire le code ; sans code dans le titre, elle viderait tout le titre.
  const suite = sansEmission(dansLeTitre ? suiteDuTitre({ titre: e.titre, guid: e.guid }) : e.titre, emission);
  return [code, suite].filter(Boolean).join(' · ');
}

/** « Épisode S6-E11 · titre », « Fiche « Karma » », « Accueil » ; sinon le chemin tel quel. */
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
    const titre = e && titreDEpisode(e, titres.emissions?.[source]);
    return titre ? `Épisode ${titre}` : chemin;
  }
  if (rubrique === 'oeuvre') {
    // Sans mention visible dans cette source, la fiche n'y existe pas : la page se dit par son chemin.
    const o = titres.oeuvres.find((x) => x.id === id && (x.sources === undefined || x.sources.includes(source)));
    return o ? `Fiche « ${o.titre} »` : chemin;
  }
  return chemin;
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
