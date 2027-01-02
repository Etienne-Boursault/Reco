/**
 * F4 : `serviceDepuisEnv` ne change en erreur de configuration que les refus
 * attendus (`TypeError` du dossier de données, `ErreurBase` des réglages) ;
 * toute autre exception est un défaut du code et remonte. Les deux lectures
 * sont simulées : elles ne lèvent rien d'autre.
 */
import { describe, expect, it, vi } from 'vitest';

const pannes = vi.hoisted(() => ({ dossier: false, reglages: false }));
vi.mock('../../../src/server/catalogue/donneesSite.ts', async (importer) => {
  const vrai = await importer<typeof import('../../../src/server/catalogue/donneesSite.ts')>();
  return { ...vrai, dossierDonnees: (env: never) => { if (pannes.dossier) throw new RangeError('défaut du dossier'); return vrai.dossierDonnees(env); } };
});
vi.mock('../../../src/server/bdd/reglages.ts', async (importer) => {
  const vrai = await importer<typeof import('../../../src/server/bdd/reglages.ts')>();
  return { ...vrai, configDepuis: (...a: Parameters<typeof vrai.configDepuis>) => { if (pannes.reglages) throw new RangeError('défaut des réglages'); return vrai.configDepuis(...a); } };
});

const { serviceDepuisEnv } = await import('../../../src/server/catalogue/configuration.ts');
const BDD = { RECO_BDD_HOTE: 'h', RECO_BDD_PORT: '1', RECO_BDD_NOM: 'n', RECO_BDD_UTILISATEUR: 'u', RECO_BDD_MOT_DE_PASSE: 'm' };

describe('F4 : une exception inattendue remonte de la configuration', () => {
  it('du dossier de données et des réglages de la base', () => {
    pannes.dossier = true;
    expect(() => serviceDepuisEnv({ RECO_CATALOGUE_SOURCE: 'base', RECO_SOURCES: 'un', ...BDD })).toThrow('défaut du dossier');
    pannes.dossier = false;
    pannes.reglages = true;
    expect(() => serviceDepuisEnv({ RECO_CATALOGUE_SOURCE: 'base', RECO_SOURCES: 'un', ...BDD })).toThrow('défaut des réglages');
  });
});
