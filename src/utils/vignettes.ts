/**
 * La vignette d'un épisode, servie par le site lui-même.
 *
 * Les fichiers sont téléchargés une fois par `tools/vignettes_episodes.py`
 * dans `public/vignettes/` : les noms calculés ici doivent rester identiques
 * aux siens. Charger `i.ytimg.com` envoyait l'adresse IP de chaque visiteur à
 * Google sans qu'il ait cliqué (mentions légales, 2026-10-22).
 *
 * Une page ne lit pas le disque : `cheminVignette` rend le nom que la ligne de
 * l'épisode désigne, s'il est dans l'index de la publication servie, sans
 * regarder si le fichier existe. Le corps de la page ne change donc pas sous un
 * même `p` quand un fichier apparaît ou disparaît (PR10-D9, 24/11/2026 ; `plan
 * PR-06` § 4.7). Pas de repli vers l'adresse d'origine ni vers les fichiers du
 * dépôt (31/12/2026) : sans désignation, `null`, et la carte s'affiche sans image.
 */
import { createHash } from 'node:crypto';
import type { Instantane } from '../server/catalogue/instantane.ts';

const EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export interface EpisodeImage {
  youtubeUrl?: string;
  imageUrl?: string;
  /** La désignation publiée (V2) : le nom de chaque taille, dans l'index de la publication. */
  vignettes?: Partial<Record<Taille, { nom: string }>>;
}

/** Ce que `cheminVignette` lit de l'instantané servi (`Astro.locals.catalogue`). */
export type IndexServi = Pick<Instantane, 'index'>;

/** `mq` : 320×180, catalogue. `hq` : 480×360, page de l'épisode. */
export type Taille = 'mq' | 'hq';

export function youtubeId(url?: string): string | null {
  return url?.match(/[?&]v=([\w-]+)/)?.[1] ?? null;
}

/** Le nom du fichier, qu'il existe ou non. */
export function nomVignette(episode: EpisodeImage, taille: Taille): string | null {
  const id = youtubeId(episode.youtubeUrl);
  if (id) return `yt-${id}-${taille}.jpg`;
  if (!episode.imageUrl) return null;
  const point = new URL(episode.imageUrl).pathname.lastIndexOf('.');
  const extension = point >= 0 ? new URL(episode.imageUrl).pathname.slice(point).toLowerCase() : '';
  const empreinte = createHash('sha1').update(episode.imageUrl).digest('hex').slice(0, 12);
  return `ep-${empreinte}${EXTENSIONS.has(extension) ? extension : '.jpg'}`;
}

/**
 * Le chemin public de la vignette (PR10-D9) : le nom désigné, s'il est dans
 * l'index de l'instantané servi (un nom sous deux SHA-256 n'y est pas,
 * PR10-D7) ; sinon `null`, jamais l'adresse d'origine ni le disque.
 */
export function cheminVignette(episode: EpisodeImage, taille: Taille, instantane: IndexServi): string | null {
  const nom = episode.vignettes?.[taille]?.nom;
  return nom !== undefined && instantane.index.vignettes.has(nom) ? `/vignettes/${nom}` : null;
}
