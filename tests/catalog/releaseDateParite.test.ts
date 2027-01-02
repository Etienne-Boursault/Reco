/**
 * La date de sortie vue par une page (R4 B, 27/11 ; « Q1 A », 7/12/2026, plan § 3) : celle de la
 * fiche, sur les deux chemins (PR05-D27, parité). Une carte porte un miroir ; il ne se lit jamais.
 * - chemin statique : les données lues par Zod dans `recos/`, passées par `appliquerVue` ;
 * - chemin de l'instantané : la reco du lecteur, rebâtie des lignes publiées.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { lecteurDeLInstantane } from '../../src/lib/catalog/lecteurInstantane.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { appliquerVue, calculerVuePages } from '../../src/lib/catalog/vuePages.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { corpusFixture, E1, E2, etatDe, item, nettoyerDossiers, optionsFixture, reco, SOURCE } from './catalogueFixture.ts';

afterAll(nettoyerDossiers);

const FICHE = '2026-12-07';
/** ubm-1 : miroir différent de la fiche ; ubm-3 : sans miroir ; ubm-2 : un miroir, sur une fiche sans date. */
const corpus = () => corpusFixture({
  items: [item('a', { releaseDate: FICHE }), item('b')],
  recos: [
    reco('ubm-1', 'Œuvre a', E1, { releaseDate: '2026-01-15' }),
    reco('ubm-2', 'Œuvre b', E1, { releaseDate: '2026-03-03' }),
    reco('ubm-3', 'Œuvre a', E2),
  ],
});
const ATTENDU = { 'ubm-1': FICHE, 'ubm-2': undefined, 'ubm-3': FICHE };

describe('la date affichée est celle de la fiche, sur les deux chemins', () => {
  it('chemin statique : appliquerVue remplace le miroir de la carte par la date de la fiche, ou la retire', () => {
    const c = corpus();
    const vue = calculerVuePages(c, new Map(), false);
    const dates = Object.fromEntries(c.recos.map((e) => {
      const data = e.donnees as Json;
      return [data.id, appliquerVue(data, vue.recos.get(data.id as string) as Json).releaseDate];
    }));
    expect(dates).toEqual(ATTENDU);
  });

  it('chemin de l’instantané : la page lit la date de la fiche, relue de l’instantané publié, jamais le miroir', async () => {
    const r = construireCatalogueDepuisCorpus(corpus(), etatDe(), optionsFixture());
    expect(r.bloquants).toEqual([]);
    const lignes = r.catalogue as Lignes;
    expect(lignes.oeuvres.find((o) => o.id === 'a')?.releaseDate).toBe(FICHE);
    const c = construireInstantane('copie',{ source: SOURCE, numero: 0, empreinte: empreinte(lignes) }, { lignes });
    if (c.statut !== 'construit') throw new Error(`instantané refusé : ${c.motif} ${c.detail}`);
    const lecteur = lecteurDeLInstantane(c.instantane);
    const dates = Object.fromEntries((await lecteur.collection('recos')).map((e) => [(e.data as Json).id, (e.data as Json).releaseDate]));
    expect(dates).toEqual(ATTENDU);
    const items = Object.fromEntries((await lecteur.collection('items')).map((e) => [(e.data as Json).id, (e.data as Json).releaseDate]));
    expect(items).toEqual({ a: FICHE, b: undefined });
  });
});
