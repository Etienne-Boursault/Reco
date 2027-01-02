/**
 * Le constructeur relit chaque corps qu'il va écrire avec le schéma de
 * l'envoi (`problemesDuCorps`, celui que le site appliquera) : un corps mal
 * construit, ici forgé en remplaçant le schéma, est bloquant, et rien n'est
 * écrit.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { nettoyerDossiers } from './catalogueFixture.ts';
import { lancer, surDisque } from './constructeurOutil.ts';

vi.mock('../../src/lib/catalog/schemaEnvoi.ts', async (importer) => ({
  ...(await importer<typeof import('../../src/lib/catalog/schemaEnvoi.ts')>()),
  problemesDuCorps: () => ['changement 0 : forgé'],
}));
afterAll(nettoyerDossiers);

describe('le schéma de l’envoi, appliqué avant l’écriture', () => {
  it('un corps hors schéma : code 1, un bloquant ENVOI, rien d’écrit', () => {
    const { racine, communes } = surDisque();
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage']);
    expect([r.code, r.err]).toEqual([1, '1 bloquant(s) : rien n\'est écrit\n  ✗ ENVOI — changement 0 : forgé']);
    expect(existsSync(join(racine, 's'))).toBe(false);
  });
});
