/**
 * Le service du catalogue sur la vraie base de test (plan PR-04 § 7.3 :
 * LEC-3, LEC-4, LEC-6 à LEC-9, LEC-11, SVC-1, SVC-2, SVC-4, SVC-6), par
 * `creerService` (`src/server/lancement.ts`) et `bdd/acces.ts`. Les
 * publications sont posées dans la base par `insererLignes` et `poserEtat`
 * (PR04-D21) ; l'horloge et les minuteries sont simulées, base comprise
 * (PR04-D74, F15 : « se rejoindre en 2 s » se compte en secondes simulées, pas
 * à l'horloge réelle). Sautés sans base déclarée (PR04-D5).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../../src/lib/catalog/reglesPublication.ts';
import { avecConnexion } from '../../../src/server/bdd/connexion.ts';
import type { Base, OptionsPool, PoolBrut } from '../../../src/server/bdd/connexion.ts';
import { insererLignes, poserEtat, viderSource } from '../../../src/server/bdd/lignes.ts';
import type { ConfigurationService } from '../../../src/server/catalogue/configuration.ts';
import { creerService } from '../../../src/server/lancement.ts';
import type { Lancement } from '../../../src/server/lancement.ts';
import { creerServeur } from '../../../src/server/serveur.mjs';
import { BASE, creerBaseDeTest } from '../../bdd/base.ts';
import type { BaseDeTest } from '../../bdd/base.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { demander, demarrer } from '../_client.ts';
import { catalogue, causes, horlogeDeTest, servi } from './serviceAides.ts';
import type { Horloge } from './serviceAides.ts';

/** La date d'une copie `v: 2` (PR07-D83) : sans effet sur ce que ces tests jugent. */
const PUBLIE = '2026-11-17T12:00:00.000Z';

describe.runIf(BASE)('Le service sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let donnees: string;
  const lances: Lancement[] = [];
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    donnees = mkdtempSync(join(tmpdir(), 'service-base-'));
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
    rmSync(donnees, { recursive: true, force: true });
  });
  beforeEach(async () => {
    // Chaque cas repart d'une base sans tables : les migrations se jouent au démarrage du service.
    await avecConnexion(base, async (s) => {
      for (const t of ['quarantaine', 'refus_par_heure', 'envois', 'publications', 'publication_etat', 'redirections', 'citations', 'liens', 'oeuvres', 'episodes', 'sources', 'listes', 'modele_migrations']) {
        await s.requete(`DROP TABLE IF EXISTS ${t}`);
      }
    });
  });
  afterEach(async () => {
    for (const l of lances.splice(0)) await l.fermer();
  });

  const configuration = (): ConfigurationService => ({ statut: 'service', id: SRC, ferme: false, donnees, bdd: bt.config, avertissements: [] });
  /** Un service lancé sur la base de ce fichier, avec son horloge. */
  function lancer(o: { creerPool?: (options: OptionsPool) => PoolBrut } = {}): { l: Lancement; h: Horloge } {
    const h = horlogeDeTest();
    const l = creerService(configuration(), { maintenant: h.maintenant, minuteries: h.minuteries, journal: { info: () => undefined, erreur: () => undefined }, base: o });
    lances.push(l);
    return { l, h };
  }
  /** Pose la publication `numero` du catalogue `l` ; `enregistree` remplace l'empreinte de la ligne d'état. */
  async function publier(numero: number, l: Lignes = catalogue(numero), enregistree = empreinte(l)): Promise<void> {
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero, empreinte: enregistree, modele: 1 });
  }
  /** Démarre un service sur une base migrée et publiée au numéro `numero`. */
  async function enMarche(numero = 1): Promise<{ l: Lancement; h: Horloge }> {
    const premier = lancer();
    await premier.l.service.demarrer();
    await publier(numero);
    await premier.h.avancer(30_000);
    return premier;
  }

  it('SVC-1 : une migration en échec (une table mal réglée) : la base n’est pas lue, 503 ; l’essai de 30 s rejoue migrer, puis lit', async () => {
    await avecConnexion(base, (s) => s.requete('CREATE TABLE oeuvres (x INT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci'));
    const { l, h } = lancer();
    await l.service.demarrer();
    expect([l.service.courant(), causes(l.service), l.service.publicationsPermises()]).toEqual([null, ['migration-echec'], false]);
    expect(l.service.etat().causes[0].motif).toMatch(/^migrations, migration 1, étape [0-9]+ : /);
    await avecConnexion(base, (s) => s.requete('DROP TABLE oeuvres'));
    await h.avancer(30_000);
    // Migrée, la base est vide (numéro 0, ni copie ni témoin) : « vide », sans cause.
    expect([l.service.courant(), l.service.etat(), l.service.publicationsPermises()]).toEqual([null, { etat: 'vide', causes: [] }, true]);
    await publier(1);
    await h.avancer(30_000);
    expect(servi(l.service)).toEqual(['base', 1]);
  });

  it('LEC-4 (PR04-D24, PR04-D74) : deux services sur la même base, une n+1 posée : les deux la servent en moins de 2 s', async () => {
    const a = await enMarche(1);
    const b = lancer();
    await b.l.service.demarrer();
    expect([servi(a.l.service), servi(b.l.service)]).toEqual([['base', 1], ['base', 1]]);
    await publier(2);
    await Promise.all([a.h.avancer(2_000), b.h.avancer(2_000)]);
    expect([servi(a.l.service), servi(b.l.service)]).toEqual([['base', 2], ['base', 2]]);
  });

  it('LEC-6 : une base vidée en marche (tables vides, ligne d’état à 0) : l’instantané reste, base-vide', async () => {
    const { l, h } = await enMarche(3);
    await viderSource(base, SRC);
    await poserEtat(base, SRC, { numero: 0, empreinte: empreinte({}), modele: 1 });
    await h.avancer(2_000);
    expect([servi(l.service), causes(l.service)]).toEqual([['base', 3], ['base-vide']]);
  });

  it('LEC-7 : la base perdue en cours de route : l’instantané reste, base-perdue ; revenue, la cause disparaît', async () => {
    let coupee = false;
    const creerPool = (options: OptionsPool): PoolBrut => {
      const vrai = mysql.createPool(options) as unknown as PoolBrut;
      return { getConnection: () => (coupee ? Promise.reject(Object.assign(new Error('coupée'), { code: 'ECONNREFUSED' })) : vrai.getConnection()), end: () => vrai.end() };
    };
    const { l, h } = lancer({ creerPool });
    await l.service.demarrer();
    await publier(1);
    await h.avancer(30_000);
    coupee = true;
    await h.avancer(3_000);
    expect([servi(l.service), l.service.etat().causes]).toEqual([['base', 1], [{ cause: 'base-perdue', motif: 'base : injoignable (ECONNREFUSED)' }]]);
    coupee = false;
    await h.avancer(1_000);
    expect([servi(l.service), causes(l.service)]).toEqual([['base', 1], []]);
  });

  it('LEC-8 (NE-RECULE-PAS) : une base restaurée à n−1 en marche : n reste ; une n+1 plus tard est prise', async () => {
    const { l, h } = await enMarche(3);
    await publier(2);
    await h.avancer(2_000);
    expect([servi(l.service), causes(l.service)]).toEqual([['base', 3], ['base-en-retard']]);
    await publier(4);
    await h.avancer(1_000);
    expect([servi(l.service), causes(l.service)]).toEqual([['base', 4], []]);
  });

  it('LEC-9 (PR04-D13) : même numéro, autre empreinte enregistrée en marche : garder, deux-contenus', async () => {
    const { l, h } = await enMarche(3);
    await publier(3, catalogue(30));
    await h.avancer(1_000);
    expect([servi(l.service), causes(l.service), l.service.courant()?.empreinte]).toEqual([['base', 3], ['deux-contenus'], empreinte(catalogue(3))]);
  });

  it('LEC-11 : base restaurée ancienne, témoin présent : 503 ; une n+2 posée est servie au nouvel essai de 30 s', async () => {
    const premier = await enMarche(2);
    await premier.l.fermer();
    const { ecrireTemoin } = await import('../../../src/server/catalogue/donneesSite.ts');
    await ecrireTemoin(SRC, { numero: 2, empreinte: empreinte(catalogue(2)), envoiId: 'A'.repeat(22) }, { env: { RECO_DONNEES_DIR: donnees } });
    try {
      await publier(1);
      const { l, h } = lancer();
      await l.service.demarrer();
      expect([l.service.courant(), causes(l.service)]).toEqual([null, ['base-en-retard']]);
      await publier(4);
      await h.avancer(30_000);
      expect([servi(l.service), causes(l.service)]).toEqual([['base', 4], []]);
    } finally {
      rmSync(join(donnees, 'publication'), { recursive: true, force: true });
    }
  });

  it('SVC-2 : servi depuis la copie, la base au même couple : une lecture complète, puis l’origine devient base', async () => {
    const premier = await enMarche(2);
    await premier.l.fermer();
    const { ecrireCopie, ecrireTemoin } = await import('../../../src/server/catalogue/donneesSite.ts');
    const env = { env: { RECO_DONNEES_DIR: donnees } };
    try {
      await ecrireCopie(SRC, 3, catalogue(3), PUBLIE, env);
      await ecrireTemoin(SRC, { numero: 3, empreinte: empreinte(catalogue(3)), envoiId: 'A'.repeat(22) }, env);
      const { l, h } = lancer();
      await l.service.demarrer();
      expect([servi(l.service), causes(l.service)]).toEqual([['copie', 3], ['base-en-retard', 'origine-copie']]);
      await publier(3);
      await h.avancer(1_000);
      expect([servi(l.service), causes(l.service)]).toEqual([['base', 3], []]);
    } finally {
      rmSync(join(donnees, 'publication'), { recursive: true, force: true });
    }
  });

  it('SVC-4 (PR04-D35) : une n+1 refusée (empreinte fausse) : une seule lecture complète en dix secondes ; une n+2 posée ensuite est servie', async () => {
    // Les lectures complètes comptées à la base : chacune ouvre sa transaction cohérente.
    let completes = 0;
    const creerPool = (options: OptionsPool): PoolBrut => {
      const vrai = mysql.createPool(options) as unknown as PoolBrut;
      return {
        getConnection: async () => {
          const cx = await vrai.getConnection();
          const query = cx.query.bind(cx);
          return Object.assign(cx, { query: (o: { sql: string; timeout: number }, v: readonly unknown[]) => { if (o.sql.includes('CONSISTENT SNAPSHOT')) completes += 1; return query(o, v); } });
        },
        end: () => vrai.end(),
      };
    };
    const { l, h } = lancer({ creerPool });
    await l.service.demarrer();
    await publier(1);
    await h.avancer(30_000);
    await publier(2, catalogue(2), '0'.repeat(64));
    const avant = completes;
    await h.avancer(10_000);
    expect([servi(l.service), causes(l.service), completes - avant]).toEqual([['base', 1], ['lecture-refusee'], 1]);
    expect(l.service.etat().causes[0].motif).toContain('empreinte recalculée');
    await publier(3);
    await h.avancer(1_000);
    expect([servi(l.service), causes(l.service)]).toEqual([['base', 3], []]);
  });

  it('SVC-6 : recharger, après un COMMIT, lit tout de suite et rend l’instantané au couple', async () => {
    const { l } = await enMarche(1);
    await publier(2);
    const r = await l.service.recharger({ numero: 2, empreinte: empreinte(catalogue(2)) });
    expect([r.statut, servi(l.service)]).toEqual(['servi', ['base', 2]]);
  });

  it('revue 1 (M1) : recharger le couple déjà servi rend servi, sans refus ni couple mémorisé', async () => {
    const { l, h } = await enMarche(1);
    const r = await l.service.recharger({ numero: 1, empreinte: empreinte(catalogue(1)) });
    expect([r.statut, causes(l.service)]).toEqual(['servi', []]);
    await publier(2);
    await h.avancer(1_000);
    expect(servi(l.service)).toEqual(['base', 2]);
  });

  it('LEC-3 : une publication pendant une requête lente : la réponse reste celle de la n, la suivante voit la n+1', async () => {
    const { l } = await enMarche(1);
    const handler = async (_req: unknown, res: { writeHead: (s: number, e: object) => void; end: (c: string) => void }, _suivant: unknown, locals: { catalogue: { numero: number; lignes: { oeuvres: { title: string }[] } } }) => {
      const avant = locals.catalogue.numero;
      if (avant === 1) {
        await publier(2);
        await l.service.recharger({ numero: 2, empreinte: empreinte(catalogue(2)) });
      }
      const corps = JSON.stringify([avant, locals.catalogue.numero, locals.catalogue.lignes.oeuvres[0].title]);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corps) });
      res.end(corps);
    };
    const { port, arreter } = await demarrer(creerServeur(handler, donnees, () => () => undefined, { service: l.service, ferme: false, buildId: '' }));
    try {
      expect(JSON.parse((await demander(port, '/page')).texte)).toEqual([1, 1, 'Œuvre a, version 1']);
      expect(JSON.parse((await demander(port, '/page')).texte)).toEqual([2, 2, 'Œuvre a, version 2']);
    } finally {
      await arreter();
    }
  });
});
