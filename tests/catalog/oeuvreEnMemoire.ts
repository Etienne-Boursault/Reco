/**
 * Une petite œuvre construite en mémoire (plan 2c-3, § 7.1) : sa fiche, ses
 * mentions et ses cartes passent par `normaliser`, avec la forme fixe, comme
 * le site. Partagé par le joueur des cas `fusionOeuvre`
 * (`liensCas.test.ts`) et la garde de la construction (`reunionLiens.test.ts`).
 */
import type { Corpus } from '../../src/lib/catalog/invariants.ts';
import type { Json, Lien } from '../../src/lib/catalog/modele.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import type { ResultatNormalisation } from '../../src/lib/catalog/normaliser.ts';
import { oeuvreDeFiche } from '../../src/lib/catalog/normaliserOeuvre.ts';
import type { FusionDeLOeuvre } from '../../src/lib/catalog/normaliserOeuvre.ts';
import { nettoyer, nouveauJournal } from '../../src/lib/catalog/valeurs.ts';

export interface OeuvreEnMemoire {
  fiche: Json;
  mentions: Json[];
  cartes: Json[];
}

export interface Construite {
  resultat: ResultatNormalisation;
  /** La fusion des liens de l'œuvre, `undefined` sans carte prise. */
  fusion?: FusionDeLOeuvre;
  /** `o.links` du modèle, ou `[]`. */
  liensDuModele: Lien[];
  /** Les liens de la fiche telle qu'elle est, lus comme la construction les lit. */
  ficheLue: Lien[];
}

const entrees = (dossier: string, docs: Json[]) =>
  docs.map((donnees, i) => ({ chemin: `${dossier}/s/${String(i).padStart(4, '0')}.json`, donnees }));

export function construire(e: OeuvreEnMemoire): Construite {
  const corpus = {
    sources: [], episodes: [], recos: entrees('recos', e.cartes), items: entrees('items', [e.fiche]), mentions: entrees('mentions', e.mentions), redirections: {},
  } as unknown as Corpus;
  const resultat = normaliser(corpus, { formeFixe: true });
  const id = String(e.fiche.id);
  return {
    resultat,
    fusion: resultat.fusionsDesOeuvres.get(id),
    liensDuModele: resultat.modele.oeuvres.get(id)?.links ?? [],
    ficheLue: oeuvreDeFiche(nettoyer(e.fiche, id, nouveauJournal()), id, nouveauJournal()).links ?? [],
  };
}
