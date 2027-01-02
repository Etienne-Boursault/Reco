/**
 * Le lancement du service (`src/server/lancement.ts`) et l'accès à la base
 * (`src/server/bdd/acces.ts`), sans base de test (plan PR-04 § 7.3 : LEC-5 ;
 * § 5.6 et § 16, point 4 ; PR04-D72). LEC-5 joue une base absente au
 * démarrage, sur un port fermé, avec un témoin et une copie écrits par
 * `ecrireTemoin` et `ecrireCopie`. L'accès est joué sur un pool simulé.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { accesBase, SQL_LIGNE_ETAT_SEULE } from '../../../src/server/bdd/acces.ts';
import type { ConfigurationService } from '../../../src/server/catalogue/configuration.ts';
import { ecrireCopie, ecrireTemoin } from '../../../src/server/catalogue/donneesSite.ts';
import { creerService } from '../../../src/server/lancement.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { erreurMysql, fausseBase as baseSimulee } from '../../bdd/fauxPool.ts';
import { catalogue, causes, horlogeDeTest, servi } from './serviceAides.ts';

/** La date d'une copie `v: 2` (PR07-D83) : sans effet sur ce que ces tests jugent. */
const PUBLIE = '2026-11-17T12:00:00.000Z';
const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
const silencieux = { info: () => undefined, erreur: () => undefined };
/** Un port fermé : rien n'écoute sur le port 1 de l'adresse de bouclage. */
const FERME = { hote: '127.0.0.1', port: 1, nom: 'reco_test_aucune', utilisateur: 'u', motDePasse: 'secret-de-test' };
const configuration = (donnees: string): ConfigurationService => ({ statut: 'service', id: SRC, ferme: false, donnees, bdd: FERME, avertissements: [] });

describe('LEC-5 : la base absente au démarrage (lignes 28 et 26)', () => {
  const dossier = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'lec-5-'));
    dossiers.push(d);
    return d;
  };

  it('LEC-5 (ligne 28) : la copie et le témoin à jour : la copie est servie, base-perdue', async () => {
    const d = dossier();
    const env = { env: { RECO_DONNEES_DIR: d } };
    await ecrireCopie(SRC, 2, catalogue(2), PUBLIE, env);
    await ecrireTemoin(SRC, { numero: 2, empreinte: empreinte(catalogue(2)), envoiId: 'A'.repeat(22) }, env);
    const h = horlogeDeTest();
    const { service, fermer } = creerService(configuration(d), { maintenant: h.maintenant, minuteries: h.minuteries, journal: silencieux });
    await service.demarrer();
    expect([servi(service), causes(service), service.temoin()?.classe]).toEqual([['copie', 2], ['base-perdue', 'origine-copie'], 'lu']);
    expect(service.etat().causes[0].motif).toMatch(/^migrations, connexion : base : injoignable/);
    await fermer();
  });

  it('LEC-5 : la copie sans témoin (ligne 27), puis sans copie (ligne 26) : 503', async () => {
    const d = dossier();
    await ecrireCopie(SRC, 2, catalogue(2), PUBLIE, { env: { RECO_DONNEES_DIR: d } });
    const sans = creerService(configuration(d), { minuteries: horlogeDeTest().minuteries, journal: silencieux });
    await sans.service.demarrer();
    expect([sans.service.courant(), causes(sans.service)]).toEqual([null, ['base-perdue', 'temoin-perdu']]);
    await sans.fermer();
    const rien = creerService(configuration(dossier()), { minuteries: horlogeDeTest().minuteries, journal: silencieux });
    await rien.service.demarrer();
    expect([rien.service.courant(), causes(rien.service)]).toEqual([null, ['base-perdue']]);
    await rien.fermer();
  });

  it('PR10-D8 : le lancement porte le dossier des vignettes du site, <données>/vignettes, celui du dépôt (dossierVignettes)', async () => {
    const d = dossier();
    const l = creerService(configuration(d), { minuteries: horlogeDeTest().minuteries, journal: silencieux });
    expect(l.vignettes).toBe(join(d, 'vignettes'));
    await l.fermer();
  });
});

describe('L’accès du service à la base (bdd/acces.ts), sur un pool simulé', () => {
  it('la seconde ne lit que la ligne d’état, hors transaction ; aucune ligne : « aucune »', async () => {
    const lue = baseSimulee((sql) => (sql === SQL_LIGNE_ETAT_SEULE ? [{ numero: 4, empreinte: 'a'.repeat(64) }] : []));
    expect(await accesBase(lue.base, SRC).lireEtat()).toEqual({ statut: 'lue', numero: 4, empreinte: 'a'.repeat(64) });
    expect(lue.pool.appels.filter((a) => !a.sql.startsWith('SET ') && !a.sql.startsWith('SELECT @@')).map((a) => [a.sql, a.valeurs])).toEqual([[SQL_LIGNE_ETAT_SEULE, [SRC]]]);
    expect(await accesBase(baseSimulee(() => []).base, SRC).lireEtat()).toEqual({ statut: 'aucune' });
  });

  it('§ 16, point 4 : un numéro ou une empreinte illisibles valent une erreur (R1)', async () => {
    for (const [ligne, motif] of [[{ numero: -1, empreinte: 'a'.repeat(64) }, 'numéro'], [{ numero: '4', empreinte: 'a'.repeat(64) }, 'numéro'], [{ numero: 4, empreinte: 'A'.repeat(64) }, 'empreinte']] as const) {
      expect(await accesBase(baseSimulee(() => [ligne]).base, SRC).lireEtat()).toEqual({ statut: 'erreur', motif: `ligne d’état illisible : ${motif}` });
    }
  });

  it('une panne de la base est rendue, avec son motif ; une autre exception remonte (F4)', async () => {
    const panne = baseSimulee(() => erreurMysql(undefined, 'ECONNRESET'));
    expect(await accesBase(panne.base, SRC).lireEtat()).toEqual({ statut: 'erreur', motif: 'base : injoignable (ECONNRESET)' });
    expect(await accesBase(baseSimulee(() => erreurMysql(undefined, 'ECONNRESET')).base, SRC).lirePublication()).toEqual({ statut: 'erreur', motif: 'base : injoignable (ECONNRESET)' });
    const { base, pool } = baseSimulee();
    pool.echecPrise = new RangeError('défaut du code');
    // La prise de la connexion traduit toute erreur en ErreurBase : c'est la frontière de PR-04a.
    expect(await accesBase(base, SRC).lireEtat()).toEqual({ statut: 'erreur', motif: 'base : autre' });
  });

  it('PR04-D72 : une migration en échec à la connexion dit la base injoignable ; à une autre étape, en échec', async () => {
    const injoignable = baseSimulee();
    injoignable.pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    expect(await accesBase(injoignable.base, SRC).migrer()).toEqual({ statut: 'injoignable', motif: 'migrations, connexion : base : injoignable (ECONNREFUSED)' });
    const verrou = baseSimulee((sql) => (sql.startsWith('SELECT DATABASE()') ? [{ base: 'reco_test_x' }] : sql.startsWith('SELECT GET_LOCK') ? [{ pris: 0 }] : []));
    expect(await accesBase(verrou.base, SRC).migrer()).toEqual({ statut: 'echec', motif: 'migrations, verrou : verrou non obtenu en 60 s' });
  });

  it('PR04-D72 : une erreur de migration avant toute connexion est un échec, pas une base injoignable', async () => {
    await expect(accesBase(baseSimulee().base, 'Source Fausse').migrer()).resolves.toEqual({ statut: 'echec', motif: 'migrations, source : la source est hors de son format' });
  });
});
