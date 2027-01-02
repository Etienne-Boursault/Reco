/**
 * Le titre et la page de la reco que vise un signalement, pour l'onglet À faire (décision du 2026-12-02).
 *
 * BORD B V2, Q8 A (2026-12-07) : la V2 ne lit pas le corpus avant la bascule. Titre et page viennent de
 * `titres.recos` du résumé (`titresDuResume`), où la chaîne met les signalements que `/api/bord` lui a
 * listés. Une reco signalée depuis le dernier résumé n'y est pas encore : elle se dit « pas reçu »
 * (F22 : jamais un titre inventé). La page peut être `null` : la chaîne n'en a pas trouvé.
 */
import type { TitresDuResume } from './lecture';

export type Fiche = {
  titre: string | null;
  page: string | null;
  /** Pourquoi le titre manque : `pas-recu` (aucun résumé, ou pas encore cette reco), sinon `null`. */
  manque: 'pas-recu' | null;
};

export type FicheDe = (source: string, recoId: string) => Fiche;

export function lesFiches(titres: TitresDuResume | null): FicheDe {
  return (source, recoId) => {
    const reco = titres?.recos.find((r) => r.source === source && r.id === recoId);
    return reco ? { titre: reco.titre, page: reco.page, manque: null } : { titre: null, page: null, manque: 'pas-recu' };
  };
}
