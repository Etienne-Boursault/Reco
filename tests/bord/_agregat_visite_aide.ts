/**
 * Un `AgregatVisite` écrit à la main pour les tests de rendu de l'onglet Audience :
 * des valeurs « rien de mesuré » que chaque test surcharge par ce qu'il veut voir.
 */
import type { AgregatVisite } from '../../src/lib/audience/agregat-visite';
import { TRANCHES } from '../../src/lib/audience/signal.mjs';

export const agregat = (over: Partial<AgregatVisite> = {}): AgregatVisite => ({
  classe: 'confirmes', du: '2026-11-26', au: '2026-12-02', bascule: '2026-12-01', pagesVues: 10, visiteurs: 4,
  topPages: [], pagesDistinctes: 0, provenances: [], provenancesDistinctes: 0, appareils: [], systemes: [],
  langues: [], languesDistinctes: 0, paysConnus: [], paysDistincts: 0, paysIndisponible: false,
  erreurs404: [], erreurs404Distinctes: 0, sondes: 0, plateformes: [], plateformesDistinctes: 0, clicsFiltrables: false,
  durees: { etat: 'pas-mesure', mesure: false, rattachees: 0, tranches: TRANCHES.map((cle) => ({ cle, n: 0 })), interagi: null },
  jours: [], revenants: null,
  provenancesAutres: 0, sansProvenance: 0, arrivees: 0, paysAutres: 0, erreurs404Total: 0,
  ...over,
});
