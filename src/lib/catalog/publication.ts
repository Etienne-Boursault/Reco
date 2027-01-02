/**
 * Ce qui est public (`02` § 6) : une seule implémentation, en fonctions pures,
 * pour le constructeur des publications, les règles et les tests.
 *
 * Les états d'un épisode, du plus fort au plus faible (`02` § 6, L-01) :
 * 1. retiré : jamais public, même finalisé de nouveau, jusqu'à son rétablissement ;
 * 2. déjà publié, passé par au moins une publication : public ;
 * 3. finalisé par la chaîne : public à la publication suivante ;
 * 4. tout autre état (détecté, transcrit, en relecture) : jamais public.
 * Retirer la dernière citation d'un épisode ne le retire pas.
 *
 * Dans la V1, jusqu'au jour J, tous les épisodes du dépôt ont une page ; à
 * l'amorçage de la V2, `dejaPublies` vaut tous les épisodes du corpus importé
 * et `retires` est vide (`etatAmorcage`), ce qui reproduit le site actuel.
 *
 * Règle C de `05` § 0 : une valeur d'une autre forme n'est jamais publique.
 */

/** Où vivent ces états : `retires` dans `retraits-episodes.json` sur venus ; `dejaPublies` dans le registre des publications ; `finalises` dans l'état de la chaîne. */
export interface EtatPublication {
  retires: ReadonlySet<string>;
  dejaPublies: ReadonlySet<string>;
  finalises: ReadonlySet<string>;
}

/** L'état à l'amorçage de la V2 : tous les épisodes importés, aucun retrait. */
export function etatAmorcage(guids: Iterable<string>): EtatPublication {
  return { retires: new Set(), dejaPublies: new Set(guids), finalises: new Set() };
}

/**
 * L'état d'amorçage d'un corpus lu : les GUID textuels de ses épisodes. Une
 * seule règle pour `construire-publication --amorcage` et le rendu en local
 * (`scripts/rendre-catalogue.ts`) (PR04-D56, 16/11, F2).
 */
export function etatAmorcageDuCorpus(corpus: { episodes: readonly { donnees?: Readonly<Record<string, unknown>> }[] }): EtatPublication {
  return etatAmorcage(corpus.episodes.flatMap((e) => (typeof e.donnees?.guid === 'string' ? [e.donnees.guid] : [])));
}

const guidDe = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** `estEpisodePublic(e, etat) = !retiré && (déjà publié || finalisé)`. */
export function estEpisodePublic(e: { guid?: unknown }, etat: EtatPublication): boolean {
  const guid = guidDe(e?.guid);
  if (guid === undefined || etat.retires.has(guid)) return false;
  return etat.dejaPublies.has(guid) || etat.finalises.has(guid);
}

/** `estCitationPublique(m, etat) = m.status === 'validated' && estEpisodePublic(épisode de m, etat)`. Un brouillon ne l'est jamais. */
export function estCitationPublique(m: { status?: unknown; episodeGuid?: unknown }, etat: EtatPublication): boolean {
  return m?.status === 'validated' && estEpisodePublic({ guid: m.episodeGuid }, etat);
}

/**
 * `estOeuvrePublique(o, etat)` : il existe une citation publique `m` avec
 * `m.itemId === o.id`. Une œuvre sans citation publique n'a pas de page (404) ;
 * elle reste vivante au registre.
 */
export function estOeuvrePublique(
  o: { id?: unknown },
  citations: Iterable<{ itemId?: unknown; status?: unknown; episodeGuid?: unknown }>,
  etat: EtatPublication,
): boolean {
  const id = guidDe(o?.id);
  if (id === undefined) return false;
  for (const m of citations) if (m?.itemId === id && estCitationPublique(m, etat)) return true;
  return false;
}

/**
 * Les œuvres publiques en un seul passage sur les citations (PR03-D25 et F12,
 * PR-03b, 16/11) : la même règle qu'`estOeuvrePublique`, qui parcourt toutes
 * les citations pour chaque œuvre. Un test les compare œuvre par œuvre sur le
 * corpus réel (F2).
 */
export function oeuvresPubliques(
  citations: Iterable<{ itemId?: unknown; status?: unknown; episodeGuid?: unknown }>,
  etat: EtatPublication,
): Set<string> {
  const ids = new Set<string>();
  for (const m of citations) {
    const id = guidDe(m?.itemId);
    if (id !== undefined && estCitationPublique(m, etat)) ids.add(id);
  }
  return ids;
}
