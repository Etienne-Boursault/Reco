/**
 * F6 (revue 1 de PR-03c) : seule une `ErreurDecisionsLot5` devient une erreur
 * de configuration (code 2) ; une autre exception de `decisionsDuLot5`, un
 * défaut du code, remonte avec sa pile (F4). `arbitragesDe`, la règle commune du
 * constructeur et de la vue de l'import (R-3 de 07v-5b), est remplacée ici pour
 * faire lever l'une puis l'autre.
 */
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { nettoyerDossiers } from './catalogueFixture.ts';
import { lancer, surDisque } from './constructeurOutil.ts';

const panne = vi.hoisted(() => ({ erreur: undefined as Error | undefined }));
vi.mock('../../src/lib/catalog/vuePages.ts', async (importer) => {
  const vrai = await importer<typeof import('../../src/lib/catalog/vuePages.ts')>();
  return { ...vrai, arbitragesDe: () => { throw panne.erreur as Error; } };
});
afterAll(nettoyerDossiers);

describe('les erreurs de decisionsDuLot5', () => {
  it('une ErreurDecisionsLot5 : code 2, son message, sans l’usage', async () => {
    const { ErreurDecisionsLot5 } = await import('../../src/lib/catalog/vuePages.ts');
    panne.erreur = new ErreurDecisionsLot5('dossier des décisions illisible');
    const { racine, communes } = surDisque();
    expect(lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage'])).toEqual({ code: 2, out: '', err: 'dossier des décisions illisible' });
  });

  it('une autre exception remonte, jamais lue comme une erreur de configuration', () => {
    panne.erreur = new TypeError('défaut du code');
    const { racine, communes } = surDisque();
    expect(() => lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage'])).toThrow('défaut du code');
  });
});
