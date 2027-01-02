/**
 * Le lot 3 des valeurs (`05` § 3, PR-MC-donnees) : l'étoile « leur œuvre »
 * (`guestWork`), calculée sans rien écrire.
 *
 * - DV-04 A, « la reco fait foi » : quand la reco publique porte l'étoile et
 *   pas sa mention, `normaliser()` la retient pour la citation. Le lot l'écrit
 *   chez le propriétaire de la V1, la mention ; la reco la porte déjà, aucune
 *   carte ne change. Sur la fiche d'œuvre de la V1, la liste des mentions par
 *   année (`MentionsTimeline`) lit l'étoile de la mention : la ligne reçoit la
 *   pastille « Leur œuvre », et son verbe devient « Présentée par » quand la
 *   personne qui en parle est le créateur (`verbeMention`).
 * - Le motif inverse (l'étoile sur la mention seule, F1 M2) n'a pas de règle
 *   décidée : il reste au lot 4, et le lot 3 le liste sans l'écrire.
 * - Une citation qui n'est pas publique (reco ou mention écartée) n'est pas
 *   arbitrée par `normaliser()` : le lot ne la touche pas.
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit, écrit et rapporte.
 */
import type { Corpus, Entree, Json } from './invariants.ts';
import type { Changement } from './lotLiens.ts';
import { normaliser } from './normaliser.ts';

export const REGLE_LOT3 = 'DV-04 A : la reco fait foi';

export interface ResultatLot3 {
  changements: Changement[];
  /** Les fichiers qui changent : chemin (relatif au contenu) → données réécrites. */
  apres: Map<string, Json>;
  /** L'étoile sur la mention seule (F1 M2) : au lot 4, non écrite. */
  auLot4: string[];
  /** Les fiches d'œuvre dont la liste des mentions change (`05` § 3), à comparer à la différence de `dist/`. */
  pages: { fiches: string[] };
}

export function calculerLot3(corpus: Corpus): ResultatLot3 {
  const res: ResultatLot3 = { changements: [], apres: new Map(), auLot4: [], pages: { fiches: [] } };
  // L'appelant a passé `problemesDeForme` : un identifiant par fichier, sans quoi
  // l'étoile pourrait viser un autre fichier que celui que `normaliser()` arbitre.
  const mentions = new Map(corpus.mentions.filter((e) => e.donnees !== undefined).map((e): [string, Entree] => [String(e.donnees!.id), e]));
  const n = normaliser(corpus);
  const fiches = new Set<string>();

  for (const e of n.ecarts) {
    if (e.champ !== 'guestWork') continue;
    if (e.lot !== 3) {
      res.auLot4.push(e.entite);
      continue;
    }
    // DV-04 A est décidée : l'écart est appliqué, et la mention change.
    if (!e.appliquee || !e.proprietaireChange) continue;
    const m = mentions.get(e.entite)!;
    const d = structuredClone(m.donnees!);
    const avant = d.guestWork;
    d.guestWork = true;
    res.apres.set(m.chemin, d);
    res.changements.push({ fichier: m.chemin, champ: 'guestWork', avant: avant === undefined ? '(absent)' : JSON.stringify(avant), apres: 'true', regle: REGLE_LOT3 });
    fiches.add(String(d.itemId));
  }
  res.pages.fiches = [...fiches].sort();
  return res;
}
