/**
 * Les pannes pendant l'application, sur la base de test (plan PR-07 § 4.2.5,
 * PR07-D44, D45, D54 ; § 5.2) : PANNE-1 (un arrêt simulé à chaque étape),
 * PANNE-2 (le témoin ne s'écrit pas), PANNE-2 bis (le témoin remplacé, son
 * dossier non forcé : PR07-D67, M2 de la revue 1), PANNE-3 et PANNE-4 (le
 * COMMIT d'issue inconnue, le rollback certain), PANNE-6 (les erreurs de la
 * base, étape par étape, et la ligne de journal d'un écart, M3) et PANNE-7 (le
 * budget avant le témoin, sur l'horloge injectée).
 */
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinteDeTextes } from '../../src/lib/catalog/empreinte.ts';
import { accesBase } from '../../src/server/bdd/acces.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireTextes } from '../../src/server/bdd/lecture.ts';
import { ecrireCopie, ecrireTemoin, lireCopie, lireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { ServiceCatalogue } from '../../src/server/catalogue/service.ts';
import { appliquer } from '../../src/server/publication/appliquer.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { approuver, banc, basePiegee, etatDeLaBase, iso, issue, L, lot, lotBrut, nouvelId, photo, point, quarantaines, recu, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc, Piege } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql } from './fauxPool.ts';

describe.runIf(BASE)('Les pannes, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  const piege: Piege = {};
  let piegee: Base;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    piegee = basePiegee(bt, piege);
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await piegee?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    delete piege.avant;
    delete piege.apres;
    await remettre(base, L(0), 41);
    b = banc(base);
    // L'état de départ : le témoin et la copie à 41, comme après la publication de la 41.
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
    await ecrireCopie(SRC, 41, L(0), iso(T0), b.o);
  });
  afterEach(() => b.fermer());
  /** La base est à 41 ou à 42, ses lignes d'accord avec sa ligne d'état, et le témoin n'est jamais plus bas. */
  const coherente = async (): Promise<number> => {
    const { etat } = await etatDeLaBase(base);
    const textes = await avecConnexion(base, (s) => lireTextes(s, SRC));
    expect(empreinteDeTextes(textes as Record<string, string[]>)).toBe(etat.empreinte);
    expect([point(41, L(0)), point(42, L(1))]).toContainEqual({ numero: etat.numero, empreinte: etat.empreinte });
    const t = await lireTemoin(SRC, b.o);
    expect(t.classe === 'lu' && t.numero).toBeGreaterThanOrEqual(etat.numero);
    return etat.numero;
  };
  /** Une connaissance sous un piège : la première requête qui commence par `debut` lève `e`, une seule fois. */
  const une = (debut: string, e: Error): ((sql: string) => Error | undefined) => {
    let fait = false;
    return (sql) => {
      if (fait || !sql.startsWith(debut)) return undefined;
      fait = true;
      return e;
    };
  };

  it('PAQUET-1 (D81) : un 1153 levé par l’INSERT de publications, puis par poserLignes : 413 trop-gros sans limite, aucune quarantaine, la base à 41', async () => {
    const paquet = erreurMysql(1153, 'ER_NET_PACKET_TOO_LARGE');
    const lignes = (sql: string): boolean => sql.startsWith('INSERT INTO ') && !sql.startsWith('INSERT INTO publications');
    for (const vise of [(sql: string) => sql.startsWith('INSERT INTO publications'), lignes]) {
      let fait = false;
      piege.avant = (sql) => (!fait && vise(sql) ? ((fait = true), paquet) : undefined);
      const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
      const r = await appliquer(envoi, { ...b.ctx, base: piegee });
      expect([issue(r), (r as { champs?: unknown }).champs, fait]).toEqual(['413 trop-gros', {}, true]);
      expect(await etatDeLaBase(base)).toMatchObject({ etat: point(41, L(0)), quarantaine: 0 });
    }
    expect(b.journal.infos.filter((m) => m.includes('max_allowed_packet'))).toEqual([
      expect.stringMatching(/^\[publication\] l’envoi \S+ : un paquet dépasse max_allowed_packet à l’étape 8 : 413 trop-gros$/),
      expect.stringMatching(/^\[publication\] l’envoi \S+ : un paquet dépasse max_allowed_packet à l’étape 5 : 413 trop-gros$/),
    ]);
  });

  it('PANNE-1 : un arrêt simulé (le crochet lève) à chacune des étapes 1 à 10 : la base à 41 ou à 42, jamais entre ; un renvoi : applique ou deja-applique', async () => {
    for (const etape of [1, 2, 3, 4, 5, 6, 8, 9, 10]) {
      await remettre(base, L(0), 41);
      await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
      await ecrireCopie(SRC, 41, L(0), iso(T0), b.o);
      const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
      const r = await appliquer(envoi, { ...b.ctx, crochet: (n) => { if (n === etape) throw new Error(`arrêt simulé à l’étape ${n}`); } });
      expect(issue(r), `étape ${etape}`).toBe('500 interne');
      await coherente();
      const encore = issue(await appliquer(envoi, b.ctx));
      expect(encore, `étape ${etape}`).toMatch(/^(applique 42|deja-applique 42)/);
      expect(await coherente()).toBe(42);
    }
  });

  it('PANNE-2 : le témoin ne s’écrit pas (ENOSPC) : 503 temoin, ROLLBACK, la base à 41, le témoin ancien intact', async () => {
    const avant = await photo(base, b);
    b.o.fs = {
      open: async (chemin, drapeaux) => {
        if (chemin.includes('temoin-')) throw Object.assign(new Error('plus de place'), { code: 'ENOSPC' });
        return fsp.open(chemin, drapeaux);
      },
    };
    expect(issue(await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx))).toBe('503 temoin');
    expect(await photo(base, b)).toBe(avant);
    expect(b.journal.erreurs.some((m) => m.includes('le témoin de l’envoi') && m.includes('plus de place'))).toBe(true);
  });

  it('PANNE-2 bis (PR07-D67) : le témoin remplacé, puis le fsync de son dossier en échec (EIO) : 503 commit-incertain, ROLLBACK, la base à 41, le témoin à 42 ; le renvoi : appliqué (BR2)', async () => {
    const dossier = join(b.dossier, 'publication');
    b.o.plateforme = 'linux';
    b.o.fs = {
      open: async (chemin, drapeaux) => {
        if (chemin === dossier) throw Object.assign(new Error('erreur d’entrée-sortie'), { code: 'EIO' });
        return fsp.open(chemin, drapeaux);
      },
    };
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    expect(issue(await appliquer(envoi, b.ctx))).toBe('503 commit-incertain');
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(41, L(0)));
    expect(await lireTemoin(SRC, b.o)).toEqual({ classe: 'lu', ...point(42, L(1)), envoiId: envoi.enveloppe.envoiId });
    expect(b.journal.erreurs.some((m) => m.includes(`le témoin de l’envoi ${envoi.enveloppe.envoiId} est remplacé`) && m.includes('pas forcé'))).toBe(true);
    delete b.o.fs;
    delete b.o.plateforme;
    expect(issue(await appliquer(envoi, b.ctx))).toBe('applique 42 ecrite refuse');
    expect(await coherente()).toBe(42);
  });

  it('PANNE-3 : un COMMIT exécuté puis ECONNRESET : 503 commit-incertain, le témoin à 42 ; un service redémarré, base injoignable, copie à 41 : rien de servi', async () => {
    piege.apres = une('COMMIT', erreurMysql(undefined, 'ECONNRESET'));
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    const r = await appliquer(envoi, { ...b.ctx, base: piegee });
    expect(issue(r)).toBe('503 commit-incertain');
    expect(b.journal.erreurs.some((m) => m.includes(`l’envoi ${envoi.enveloppe.envoiId} : le COMMIT a échoué`))).toBe(true);
    expect(await lireTemoin(SRC, b.o)).toEqual({ classe: 'lu', ...point(42, L(1)), envoiId: envoi.enveloppe.envoiId });
    expect((await lireCopie(SRC, b.o)).classe === 'lue' && (await etatDeLaBase(base)).etat.numero).toBe(42);
    const perdue = bt.ouvrir();
    await perdue.fermer();
    const s = new ServiceCatalogue({
      source: SRC, acces: accesBase(perdue, SRC),lireTemoin: () => lireTemoin(SRC, b.o), lireCopie: () => lireCopie(SRC, b.o),
      maintenant: () => T0, minuteries: { planifier: () => () => undefined }, journal: { info: () => undefined, erreur: () => undefined },
    });
    await s.demarrer();
    expect(s.courant()).toBeNull();
    s.arreter();
  });

  it('PANNE-4 : un rollback certain (la panne avant l’envoi du COMMIT) : témoin à 42, base à 41 ; le renvoi : appliqué (BR2), base et témoin à 42', async () => {
    piege.avant = une('COMMIT', erreurMysql(undefined, 'ECONNRESET'));
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    expect(issue(await appliquer(envoi, { ...b.ctx, base: piegee }))).toBe('503 commit-incertain');
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(41, L(0)));
    expect(await lireTemoin(SRC, b.o)).toMatchObject(point(42, L(1)));
    expect(issue(await appliquer(envoi, b.ctx))).toBe('applique 42 ecrite refuse');
    expect(await coherente()).toBe(42);
  });

  it('PANNE-6 : chaque erreur de la base, à son étape : sa sortie, la base, le témoin et la copie inchangés', async () => {
    const CAS: [string, string, Error, string, number][] = [
      ['injoignable à 1', 'START TRANSACTION', erreurMysql(undefined, 'ECONNREFUSED'), '503 base', 0],
      ['delai à 2', 'SELECT numero, empreinte, mis_a_jour FROM publication_etat', erreurMysql(undefined, 'PROTOCOL_SEQUENCE_TIMEOUT'), '503 base', 0],
      ['autre à 3', 'SELECT numero, empreinte FROM publications', erreurMysql(9_999), '500 interne', 0],
      ['injoignable à 4 bis (A5)', 'SELECT 1 AS n FROM publications', erreurMysql(undefined, 'ECONNRESET'), '503 base', 0],
      ['verrou-attente à 5', 'INSERT INTO', erreurMysql(1205, 'ER_LOCK_WAIT_TIMEOUT'), '503 base', 0],
      ['interblocage à 5 (PR07-D96)', 'INSERT INTO', erreurMysql(1213, 'ER_LOCK_DEADLOCK'), '503 base', 0],
      ['check à 5', 'INSERT INTO', erreurMysql(4025), '409 ecart', 1],
      ['trop-long à 5', 'INSERT INTO', erreurMysql(1406, 'ER_DATA_TOO_LONG'), '409 ecart', 1],
      ['injoignable à 8', 'INSERT INTO publication_etat', erreurMysql(undefined, 'ECONNRESET'), '503 base', 0],
      ['doublon à 8', 'INSERT INTO publications', erreurMysql(1062, 'ER_DUP_ENTRY'), '500 interne', 0],
    ];
    for (const [nom, debut, erreur, attendu, nq] of CAS) {
      await remettre(base, L(0), 41);
      const avant = await photo(base, b);
      piege.avant = une(debut, erreur);
      const r = await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), { ...b.ctx, base: piegee });
      expect(issue(r), nom).toBe(attendu);
      expect((await quarantaines(base)).length, nom).toBe(nq);
      if (nq === 0) expect(await photo(base, b), nom).toBe(avant);
      else expect((await etatDeLaBase(base)).etat, nom).toMatchObject(point(41, L(0)));
    }
    expect(b.journal.erreurs.some((m) => m.includes('étape 8') && m.includes('doublon'))).toBe(true);
    // M3 : l'écart de l'étape 5 dit l'étape, la table et la contrainte, jamais une valeur (le premier INSERT du lot : l'épisode e5).
    for (const contrainte of ['base : check (4025)', 'base : trop-long (1406 ER_DATA_TOO_LONG)']) {
      expect(b.journal.infos.filter((m) => m.includes('écart à l’étape 5 (la pose de episodes)') && m.endsWith(contrainte)), contrainte).toHaveLength(1);
    }
  });

  it('PANNE-6 : une ligne du départ abîmée à la main dans donnees : 409 ecart à 6 bis, une quarantaine', async () => {
    await avecConnexion(base, (s) => s.requete("UPDATE oeuvres SET donnees = 'pas du json' WHERE id = 'd'"));
    const r = await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx);
    expect(issue(r)).toBe('409 ecart');
    expect((await quarantaines(base)).map((q) => q.motif)).toEqual(['ecart']);
    expect(b.journal.infos.some((m) => m.includes('(lignes-illisibles)'))).toBe(true);
  });

  it('PANNE-7 : le budget avant le témoin : l’horloge à 51 s du début à l’étape 8 : 503 base, rien de changé ; à 49 s : appliqué', async () => {
    const avant = await photo(base, b);
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    const avance = (s: number) => (n: number): void => { if (n === 8) b.horloge.t = T0 + s * 1_000; };
    expect(issue(await appliquer(envoi, { ...b.ctx, crochet: avance(51) }))).toBe('503 base');
    expect(await photo(base, b)).toBe(avant);
    b.horloge.t = T0;
    expect(issue(await appliquer(envoi, { ...b.ctx, crochet: avance(49) }))).toBe('applique 42 ecrite refuse');
  });

  it('PANNE-6 : un départ illisible à l’étape 4 ter (un lot qui porte des événements) : 409 ecart, une quarantaine', async () => {
    await avecConnexion(base, (s) => s.requete("UPDATE oeuvres SET donnees = 'pas du json' WHERE id = 'd'"));
    const envoi = await recu(lotBrut(L(0), L(1), point(41, L(0)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['titre', 'z']] }]));
    const r = await appliquer(envoi, b.ctx);
    expect(issue(r)).toBe('409 ecart');
    expect((await quarantaines(base)).map((q) => q.motif)).toEqual(['ecart']);
    // M3 : la table illisible, sans le message de JSON.parse, qui citerait le texte lu.
    const ligne = b.journal.infos.filter((m) => m.includes('écart à l’étape 4 ter'));
    expect(ligne).toEqual([`[publication] l’envoi ${envoi.enveloppe.envoiId} : écart à l’étape 4 ter, une ligne du départ dans oeuvres n’est pas un texte JSON`]);
  });

  it('F4 : la quarantaine qui ne s’écrit pas : la réponse reste 409, le journal le dit', async () => {
    piege.avant = une('INSERT INTO quarantaine', erreurMysql(undefined, 'ECONNRESET'));
    const corps = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
    const r = await appliquer(await recu(approuver({ ...corps, apres: { numero: 42, empreinte: 'f'.repeat(64) } })), { ...b.ctx, base: piegee });
    expect(issue(r)).toBe('409 ecart');
    expect(await quarantaines(base)).toEqual([]);
    expect(b.journal.erreurs.some((m) => m.includes('la quarantaine de l’envoi') && m.includes('injoignable'))).toBe(true);
  });
});
