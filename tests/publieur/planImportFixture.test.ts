/**
 * IMP-P5 (plan PR-07v § 7.9, F1, F13 ; PR-07v-6, tranche 1) : le plan d'import que `recuperer` écrit
 * (`imports/<n>.json`, `SCHEMA_PLAN`) a, octet pour octet, les octets de `tests/fixtures/publieur/plan-import.json`,
 * que `tests/test_importer_publication.py` fait lire et appliquer à l'écrivain Python. Le lot, du poste, change le
 * titre et l'année de l'œuvre `b` et la citation `c1`, retire le lien `a`/2 (C5c, DV-07v-5 B) et ajoute le lien
 * `a`/3 à sa place (C9). La fixture a été générée par ce test, puis relue à la main (le 20/11, 07v-6) ; la fixer
 * ici garde le contrat entre les deux langages : un champ du plan renommé côté TS rougit ce test, et Python la lit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recuperer } from '../../src/publieur/classer.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, siteDuJournal, travailDe } from './aidesRecuperer.ts';

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'plan-import.json');
const FIXTURE_C8 = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'plan-import-c8.json');
const ENVOI = 'EplanImportFixture000A';

describe('IMP-P5 (F1) : le plan d’import du TS, lu par Python', () => {
  it('le plan écrit par recuperer a les octets de la fixture que lit tools/importer_publication.py', async () => {
    const d = dossierAvecC();
    const base = lignes();
    const arrivee = lignes({
      oeuvres: base.oeuvres.map((o) => (o.id === 'b' ? oeuvreL('b', { title: 'Œuvre B corrigée', year: 1999 }) : o)),
      liens: [lienL('a', 0, 'https://exemple.fr/1'), lienL('a', 1, 'https://exemple.fr/3')],
      citations: base.citations.map((c) => (c.id === 'c1' ? citationL('c1', 'a', 'e1', { quote: 'Une phrase.' }) : c)),
    });
    const W = L(0);
    const t = travailDe(d, { W, ecrivain: ecrivainSur(W) });
    const site = siteDuJournal(() => [enLigne(lot(L(0), arrivee, point(41, L(0)), [], { approbation: { methode: 'poste' } }), { envoiId: ENVOI })]);
    await recuperer(contexteDe(d, site, t));
    expect(t.appels).toEqual(['ecrire 42']);
    expect(readFileSync(join(d, 'imports', '42.json')).equals(readFileSync(FIXTURE))).toBe(true);
  });

  it('C8 (R-1, revue 1 de 07v-6) : le plan d’une entité présente dans les données sans être projetée porte toutes les clés de A, en avantActuel', async () => {
    const d = dossierAvecC();
    const base = lignes();
    const url = 'https://exemple.fr/9';
    const arrivee = lignes({
      episodes: [...base.episodes, episodeL('e5', { title: 'Cinq' })],
      liens: [...base.liens, lienL('a', 2, url)],
      citations: [...base.citations, citationL('c5', 'b', 'e5', { quote: 'Q5' })],
    });
    const W = L(0);
    const t = travailDe(d, { W, ecrivain: ecrivainSur(W), donnees: ['episodes e5', 'citations c5', `liens ${cleLien({ oeuvreId: 'a', liste: 'lien', url })}`] });
    const site = siteDuJournal(() => [enLigne(lot(L(0), arrivee, point(41, L(0)), [], { approbation: { methode: 'poste' } }), { envoiId: ENVOI })]);
    await recuperer(contexteDe(d, site, t));
    expect(t.appels).toEqual(['ecrire 42']);
    expect(readFileSync(join(d, 'imports', '42.json')).equals(readFileSync(FIXTURE_C8))).toBe(true);
  });
});
