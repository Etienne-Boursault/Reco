/**
 * Les règles des vignettes que partagent le constructeur, le site et venus
 * (PR-10, PR10-D1 et PR10-D7, 24/11/2026). Pur : ni disque, ni réseau.
 *
 * - `FORMAT_NOM_VIGNETTE` et `typeImage` viennent de `formatVignettes.mjs`,
 *   que `serveur.mjs` lit sans passer par un module `.ts` (garde ENV-2) ;
 * - `indexDesVignettes` : « un nom, un SHA-256 » (VIGN, PR03-D11). Un nom
 *   qui désigne deux SHA-256 est un ambigu, rendu à part et **hors** de
 *   l'index (PR10-D7) : le constructeur en fait un bloquant VIGN, le site un
 *   409 `vignette-ambigue` à l'étape 6, ou le sort de l'index de
 *   l'instantané en le journalisant. Comparer au départ reste au
 *   constructeur (`lot.ts`) ; le site ne le fait jamais ;
 * - `vignettesDuCorps` (PR10-D6, 24/11/2026) : ce que l'étape 0 du site lit ;
 *   pour un `lot`, les seuls épisodes posés : un épisode laissé tel quel n'est
 *   pas relu, `etat` en répond (plan PR-10 § 4.2).
 */
import { estObjet } from './formes.ts';
import type { Lignes } from './reglesPublication.ts';
import type { CorpsRecu } from './schemaEnvoi.ts';

export { FORMAT_NOM_VIGNETTE, typeImage } from './formatVignettes.mjs';

/** Un nom qui désigne plusieurs fichiers : ses SHA-256 et les épisodes qui le désignent, dans l'ordre des lignes. */
export interface VignetteAmbigue {
  nom: string;
  shas: string[];
  guids: string[];
}

/** L'index nom → SHA-256 des vignettes que désignent les épisodes, et les noms ambigus, qui n'y sont pas. */
export function indexDesVignettes(lignes: Pick<Lignes, 'episodes'>): { index: Map<string, string>; ambigus: VignetteAmbigue[] } {
  const noms = new Map<string, { shas: Set<string>; guids: string[] }>();
  for (const e of lignes.episodes) {
    for (const v of estObjet(e.vignettes) ? Object.values(e.vignettes) : []) {
      const { nom, sha256 } = v as { nom: string; sha256: string };
      const n = noms.get(nom) ?? { shas: new Set<string>(), guids: [] };
      n.shas.add(sha256);
      n.guids.push(e.guid as string);
      noms.set(nom, n);
    }
  }
  const index = new Map<string, string>();
  const ambigus: VignetteAmbigue[] = [];
  for (const [nom, { shas, guids }] of noms) {
    if (shas.size > 1) ambigus.push({ nom, shas: [...shas], guids });
    else index.set(nom, [...shas][0]);
  }
  return { index, ambigus };
}

/** Une vignette que désigne une ligne : son nom et le SHA-256 de son fichier. */
export interface VignetteDesignee {
  nom: string;
  sha256: string;
}

/** Les vignettes que désignent des épisodes, chaque paire (nom, SHA-256) une fois, dans l'ordre des lignes. */
export function vignettesDesignees(episodes: readonly Record<string, unknown>[]): VignetteDesignee[] {
  const vues = new Map<string, VignetteDesignee>();
  for (const e of episodes) {
    for (const v of estObjet(e.vignettes) ? Object.values(e.vignettes) : []) {
      const { nom, sha256 } = v as VignetteDesignee;
      vues.set(`${nom} ${sha256}`, { nom, sha256 });
    }
  }
  return [...vues.values()];
}

/** Celles d'un corps : les épisodes posés d'un `lot`, toutes les lignes d'un `complet` (PR10-D6). */
export function vignettesDuCorps(corps: Pick<CorpsRecu & { type: 'lot' }, 'type' | 'changements'> | Pick<CorpsRecu & { type: 'complet' }, 'type' | 'lignes'>): VignetteDesignee[] {
  if (corps.type === 'complet') return vignettesDesignees(corps.lignes.episodes);
  return vignettesDesignees(corps.changements.flatMap((c) => (c.op === 'poser' && c.table === 'episodes' ? [c.donnees] : [])));
}
