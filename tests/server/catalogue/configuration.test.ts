/**
 * ENV-1 (plan PR-04 § 5.9 et § 7.3, PR04-D31) : `serviceDepuisEnv` lit toutes
 * les variables du service, une fois, ligne par ligne de la table du § 5.9.
 * Une valeur fausse est une erreur de configuration qui nomme la variable,
 * jamais la valeur d'un secret ; une valeur vide est fausse ;
 * `RECO_CATALOGUE_FERME` inconnue ferme. ENV-2 est dans `imports.test.ts`,
 * avec le graphe des imports.
 */
import { describe, expect, it } from 'vitest';
import { serviceDepuisEnv } from '../../../src/server/catalogue/configuration.ts';

const BDD = { RECO_BDD_HOTE: 'h', RECO_BDD_PORT: '3306', RECO_BDD_NOM: 'n', RECO_BDD_UTILISATEUR: 'u', RECO_BDD_MOT_DE_PASSE: 'mot-de-passe-secret' };
const BASE = { RECO_CATALOGUE_SOURCE: 'base', RECO_SOURCES: 'un-bon-moment', ...BDD };
const erreur = (env: Record<string, string | undefined>) => {
  const c = serviceDepuisEnv(env);
  if (c.statut !== 'erreur') throw new Error(`attendu une erreur, reçu ${c.statut}`);
  return c;
};

describe('ENV-1 : RECO_CATALOGUE_SOURCE', () => {
  it('ENV-1 : absente, aucun service, même si les autres variables sont fausses', () => {
    expect(serviceDepuisEnv({})).toEqual({ statut: 'aucun' });
    expect(serviceDepuisEnv({ RECO_SOURCES: '', RECO_CATALOGUE_FERME: 'oui', RECO_BDD_PORT: 'x' })).toEqual({ statut: 'aucun' });
  });

  it('ENV-1 (PR04-D17) : une autre valeur, la chaîne vide comprise, est une erreur qui nomme la variable', () => {
    for (const v of ['', 'Base', 'copie', ' base']) {
      expect(erreur({ ...BASE, RECO_CATALOGUE_SOURCE: v })).toMatchObject({ variable: 'RECO_CATALOGUE_SOURCE' });
    }
  });

  it('ENV-1 : base est admise', () => {
    expect(serviceDepuisEnv(BASE)).toMatchObject({ statut: 'service', id: 'un-bon-moment', ferme: false });
  });

  it('ENV-1 : embarque, la source de l’essai, est refusée comme toute autre valeur, nommée avec la variable', () => {
    expect(erreur({ ...BASE, RECO_CATALOGUE_SOURCE: 'embarque' })).toEqual({
      statut: 'erreur', variable: 'RECO_CATALOGUE_SOURCE', motif: 'RECO_CATALOGUE_SOURCE vaut "embarque" : seule « base » est admise',
    });
  });
});

describe('ENV-1 : RECO_SOURCES, lue par sourcesDe', () => {
  it('ENV-1 : absente ou vide : erreur', () => {
    for (const env of [{ ...BASE, RECO_SOURCES: undefined }, { ...BASE, RECO_SOURCES: '' }, { ...BASE, RECO_SOURCES: ' , ' }]) {
      expect(erreur(env)).toMatchObject({ variable: 'RECO_SOURCES' });
    }
  });

  it('ENV-1 (PR04-D7) : deux identifiants, ou un identifiant hors du format des sources : erreur', () => {
    for (const v of ['un,deux', 'Un-Bon', 'un_bon', 'a'.repeat(65)]) expect(erreur({ ...BASE, RECO_SOURCES: v })).toMatchObject({ variable: 'RECO_SOURCES' });
  });

  it('ENV-1 (F2) : la lecture est celle de la mesure d’audience : espaces et virgule finale ignorés', () => {
    expect(serviceDepuisEnv({ ...BASE, RECO_SOURCES: ' un-bon-moment , ' })).toMatchObject({ statut: 'service', id: 'un-bon-moment' });
  });
});

describe('ENV-1 : RECO_CATALOGUE_FERME', () => {
  it('ENV-1 : absente ou 0, ouvert ; 1, fermé ; sans avertissement', () => {
    for (const [v, ferme] of [[undefined, false], ['0', false], ['1', true]] as const) {
      expect(serviceDepuisEnv({ ...BASE, RECO_CATALOGUE_FERME: v })).toMatchObject({ statut: 'service', ferme, avertissements: [] });
    }
  });

  it('ENV-1 (PR04-D31) : toute autre valeur ferme, et un avertissement nomme la valeur reçue', () => {
    for (const v of ['oui', '', 'true', ' 0']) {
      const c = serviceDepuisEnv({ ...BASE, RECO_CATALOGUE_FERME: v });
      expect(c).toMatchObject({ statut: 'service', ferme: true });
      expect(c.statut === 'service' && c.avertissements).toEqual([`RECO_CATALOGUE_FERME vaut ${JSON.stringify(v)}, ni « 0 » ni « 1 » : le catalogue est fermé`]);
    }
  });
});

describe('ENV-1 : RECO_DONNEES_DIR', () => {
  it('ENV-1 : absente, le défaut (résolu à l’appel, gardée absente) ; un texte, gardé tel quel', () => {
    expect(serviceDepuisEnv(BASE)).toMatchObject({ statut: 'service', donnees: undefined });
    expect(serviceDepuisEnv({ ...BASE, RECO_DONNEES_DIR: 'ailleurs' })).toMatchObject({ statut: 'service', donnees: 'ailleurs' });
  });

  it('ENV-1 (PR04-D67) : vide, une erreur, jamais le défaut', () => {
    expect(erreur({ ...BASE, RECO_DONNEES_DIR: '' })).toMatchObject({ variable: 'RECO_DONNEES_DIR' });
  });
});

describe('ENV-1 : RECO_BDD_*, avec base', () => {
  it('ENV-1 : la configuration de la base, le port en nombre', () => {
    expect(serviceDepuisEnv(BASE)).toMatchObject({ bdd: { hote: 'h', port: 3306, nom: 'n', utilisateur: 'u', motDePasse: 'mot-de-passe-secret' } });
  });

  it('ENV-1 : chaque variable absente ou vide, et un port faux, sont des erreurs qui la nomment, sans la valeur', () => {
    for (const nom of Object.keys(BDD)) {
      for (const v of [undefined, '']) {
        const e = erreur({ ...BASE, [nom]: v });
        expect(e.variable).toBe(nom);
        expect(JSON.stringify(e)).not.toContain('mot-de-passe-secret');
      }
    }
    for (const port of ['abc', '0', '65536', '3306 ']) expect(erreur({ ...BASE, RECO_BDD_PORT: port })).toMatchObject({ variable: 'RECO_BDD_PORT' });
  });
});
