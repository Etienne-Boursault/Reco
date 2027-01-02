/**
 * Le branchement de l'écrivain des données de travail dans la commande `recuperer` (PR-07v-6b ; PR07v-D188, D226,
 * D228) : `principal` passe à `recuperer` le travail de `travailDeLaCommande`, dont l'écrivain lance
 * `tools/importer_publication.py` (ici une commande introuvable, par `RECO_PYTHON` : un refus nommé) et dont le registre
 * est `registre-oeuvres.json` des données de travail. `recuperer` est remplacé pour lire ce qu'il reçoit ; le parcours
 * entier avec le vrai écrivain est RECUP-E (`recupererEcrivain.test.ts`).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ContexteRecuperer } from '../../src/publieur/classer.ts';
import { principal } from '../../src/publieur/principal.ts';
import type { PlanImport } from '../../src/publieur/recuperer.ts';
import { T0 } from '../bdd/aidesAppliquer.ts';
import { ecrireCle } from './siteDeTest.ts';

const recus: ContexteRecuperer[] = [];
vi.mock('../../src/publieur/classer.ts', async (original) => ({
  ...(await original<typeof import('../../src/publieur/classer.ts')>()),
  recuperer: async (ctx: ContexteRecuperer) => (recus.push(ctx), { fait: true, texte: 'recuperer : remplacé' }),
}));

it('recuperer reçoit l’écrivain Python (pas celui qui refuse) et le registre des données de travail', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'principal-ecrivain-'));
  const cle = ecrireCle(racine, 'venus');
  const contenu = join(racine, 'editorial');
  const env = {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: join(racine, 'publication'), RECO_PUBLICATION_CONTENU: contenu, RECO_PUBLICATION_VERROU: '1',
    RECO_PYTHON: join(racine, 'introuvable-07v-6b'),
  };
  const code = await principal(['recuperer', '--source', 'un', '--sortie-chaine', join(racine, 'output')], { env, sortie: () => undefined, erreur: () => undefined, horloge: () => T0 });
  expect([code, recus.length, recus[0].travail?.registre, recus[0].travail?.sortieChaine]).toEqual([0, 1, join(contenu, 'registre-oeuvres.json'), join(racine, 'output')]);
  expect(recus[0].travail?.ecrivain.ecrire({ numero: 42 } as PlanImport).texte).toMatch(/^l’écrivain des données de travail \(.*introuvable-07v-6b\) ne se lance pas ou ne finit pas : .*ENOENT/);
});
