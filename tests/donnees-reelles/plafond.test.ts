/**
 * PLAF-2 (plan PR-07 § 18.6) : la mesure de taille sur le vrai corpus, sortie
 * de `tests/bdd/routesBase.test.ts` (PR sans données, tranche 6a, 31/12/2026).
 *
 * Ce cas exige en plus la base de test (`RECO_BDD_TEST_*`, lancée par
 * `scripts/bdd-test.sh`) et les décisions du lot 5 (`RECO_ARBITRAGES`). Sans
 * l'une des deux, ou sans `RECO_DONNEES_REELLES`, il lève : jamais sauté. Sans
 * base, `npm run controle:donnees -- --sans-base` écarte ce fichier et le dit.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construireCatalogue } from '../../src/lib/catalog/catalogue.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { etatAmorcage } from '../../src/lib/catalog/publication.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { decisionsDuLot5, VARIABLE_ARBITRAGES } from '../../src/lib/catalog/vuePages.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { limitesDepuis } from '../../src/server/publication/guichet.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { complet, point, rangerVignettes, scellerEnvoi } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { sansGels } from '../catalog/corpusSansGels.ts';
import { enClair, envoyer, servir } from '../server/publication/aidesRoutes.ts';
import { racineDesDonnees } from './racine.ts';

describe('PLAF-2 : la mesure de taille, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  beforeAll(async () => {
    if (!BASE) throw new Error('PLAF-2 : base de test absente (RECO_BDD_TEST_*, posées par scripts/bdd-test.sh)');
    if ((process.env[VARIABLE_ARBITRAGES] ?? '') === '') throw new Error(`PLAF-2 : ${VARIABLE_ARBITRAGES} n’est pas posée`);
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });

  // PLAF-2 : le corpus réel, sans les gels qui y restent (les 4 ordres de types), avec les décisions du lot 5 (F12).
  // Délai de 300 s (F15, marge large) : la construction et le scellement du corpus entier prennent
  // 39 s seuls sous la couverture, mais PLAF-2 a passé 120 s dans la suite complète (avant-fusion,
  // passage 73 du 17/11), dont 7 s seulement pour les renvois.
  it('PLAF-2 : par la route, la mesure posée : le corpus entier sur une base d’un épisode, puis après un renvoi qui a presque tout retiré : appliqué', async () => {
    const racine = (r: string): string => join(racineDesDonnees(), r);
    const dossier = mkdtempSync(join(tmpdir(), 'bdd-plaf2-'));
    const SOURCE = 'un-bon-moment';
    try {
      const contenu = sansGels(racine('src/content'), dossier);
      const guids = lireCorpus(contenu).episodes.map((e) => e.donnees?.guid).filter((g): g is string => typeof g === 'string');
      const r = construireCatalogue(contenu, etatAmorcage(guids), {
        source: SOURCE, vignettes: racine('public/vignettes'), reference: racine('tools/data/divergences-connues.json'),
        creatorFlags: racine('tools/data/creator-flags.json'), decisionsLiens: decisionsDuLot5(process.env), variablePosee: true,
      });
      expect(r.bloquants).toEqual([]);
      const corpus = r.catalogue as unknown as Lignes;
      const un = { ...corpus, episodes: corpus.episodes.slice(0, 1), oeuvres: [], liens: [], citations: [], redirections: [] } as Lignes;
      await migrer(base, MIGRATIONS, SOURCE);
      await viderSource(base, SOURCE);
      await insererLignes(base, SOURCE, un);
      await poserEtat(base, SOURCE, { numero: 41, empreinte: empreinte(un), modele: 1 });
      const s = await servir(base, { limites: limitesDepuis('335389,1680962').limites }, SOURCE);
      rangerVignettes(s.b.o, corpus, racine('public/vignettes'));
      try {
        const durees: number[] = [];
        // Le corpus sur un épisode, le retrait de presque tout, puis le corpus de nouveau : la limite ne suit pas la base.
        for (const [arrivee, depart, numero] of [[corpus, un, 41], [un, corpus, 42], [corpus, un, 43]] as const) {
          const envoi = await enClair(scellerEnvoi(complet(arrivee, 'retour', point(numero, depart), numero + 1, { source: SOURCE })));
          expect(envoi.corps.length).toBeLessThan(1_341_556);
          const t0 = performance.now();
          const x = await envoyer(s.port, '/api/_publication/complet', envoi);
          durees.push(Math.round(performance.now() - t0));
          expect([x.statut, x.corps.resultat, x.corps.numero]).toEqual([200, 'applique', numero + 1]);
        }
        console.log(`[PLAF-2] trois renvois complets par la route : ${durees.join(' ms, ')} ms`);
      } finally {
        await s.fermer();
        await viderSource(base, SOURCE);
      }
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  }, 300_000);
});
