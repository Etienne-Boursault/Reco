/**
 * La copie et le rechargement après le COMMIT, sur la base de test (plan
 * PR-07 § 4.2.1, étape 10 ; PR07-D17, D18, D56, D61 ; § 5.2) : COPIE-2 (la
 * réponse dit ce qui a eu lieu) et COPIE-3 (la file de la copie, et la copie
 * en retard réécrite sur un `deja-applique`). Les opérations de fichier
 * retardées le sont par des promesses tenues à la main, jamais par une durée
 * (F15) : un système de fichiers en mémoire, dont chaque opération se résout
 * en micro-tâche.
 */
import { Buffer } from 'node:buffer';
import * as fsp from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { ecrireCopie, ecrireTemoin, lireEnteteCopie } from '../../src/server/catalogue/donneesSite.ts';
import type { Operations } from '../../src/server/catalogue/donneesSite.ts';
import { appliquer } from '../../src/server/publication/appliquer.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { banc, basePiegee, etatDeLaBase, iso, issue, L, lot, nouvelId, point, publier, recu, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc, Piege } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql } from './fauxPool.ts';

const EACCES = (): Error => Object.assign(new Error('accès refusé'), { code: 'EACCES' });
/** `open` qui refuse la copie, et laisse passer le reste. */
const copieRefusee = (): Partial<Operations> => ({
  open: async (chemin, drapeaux) => {
    if (chemin.includes('copie-')) throw EACCES();
    return fsp.open(chemin, drapeaux);
  },
});

/** Un système de fichiers en mémoire ; `retenir(n)` tient le n-ième renommage d'une copie jusqu'à `lacher()`. */
function memoire(): { fs: Operations; renommageAtteint: Promise<void>; lacher: () => void } {
  const fichiers = new Map<string, Buffer>();
  let atteint!: () => void;
  let lacher!: () => void;
  const renommageAtteint = new Promise<void>((r) => { atteint = r; });
  const tenu = new Promise<void>((r) => { lacher = r; });
  let copies = 0;
  const fs: Operations = {
    readFile: async (chemin) => {
      const o = fichiers.get(chemin);
      if (o === undefined) throw Object.assign(new Error('absent'), { code: 'ENOENT' });
      return o;
    },
    mkdir: async () => undefined,
    open: async (chemin) => ({
      writeFile: async (o: Uint8Array) => void fichiers.set(chemin, Buffer.from(o)),
      sync: async () => undefined,
      close: async () => undefined,
    }),
    rename: async (de, vers) => {
      if (vers.includes('copie-') && (copies += 1) === 1) {
        atteint();
        await tenu;
      }
      fichiers.set(vers, fichiers.get(de) as Buffer);
      fichiers.delete(de);
    },
    rm: async (chemin) => void fichiers.delete(chemin),
  };
  return { fs, renommageAtteint, lacher };
}

describe.runIf(BASE)('La copie et le rechargement, sur la base de test', () => {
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
    delete piege.apres;
    await remettre(base, L(0), 41);
    b = banc(base);
  });
  afterEach(() => b.fermer());

  it('COPIE-2 : la copie ne s’écrit pas (EACCES) : 200, copie echec, une ligne de journal, la publication en place', async () => {
    b.o.fs = copieRefusee();
    const { envoi, r } = await publier(b, lot(L(0), L(1), point(41, L(0))));
    expect(issue(r)).toBe('applique 42 echec refuse');
    expect(b.journal.erreurs.filter((m) => m.includes(`l’envoi ${envoi.enveloppe.envoiId} : la copie n° 42 ne s’écrit pas`))).toHaveLength(1);
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(42, L(1)));
    expect((await lireEnteteCopie(SRC, b.o)).classe).toBe('absente');
    // Le renvoi : une copie absente n'est pas « en retard » (PR07-D56 ne la touche pas).
    delete b.o.fs;
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 inchangee');
  });

  it('COPIE-2 : le rechargement refusé : instantane refuse, journalisé ; servi : servi ; un rechargement qui lève : refuse, journalisé', async () => {
    expect(issue((await publier(b, lot(L(0), L(1), point(41, L(0))))).r)).toBe('applique 42 ecrite refuse');
    expect(b.journal.infos.some((m) => m.includes('rechargement de la n° 42 est refusé : faux service'))).toBe(true);
    b.service.rechargement = { statut: 'servi', instantane: {} as never };
    expect(issue((await publier(b, lot(L(1), L(2), point(42, L(1))))).r)).toBe('applique 43 ecrite servi');
    b.service.rechargement = new Error('panne du service');
    expect(issue((await publier(b, lot(L(2), L(3), point(43, L(2))))).r)).toBe('applique 44 ecrite refuse');
    expect(b.journal.erreurs.some((m) => m.includes('rechargement de la n° 44 a levé') && m.includes('panne du service'))).toBe(true);
    expect(b.service.recharges.map((c) => c.numero)).toEqual([42, 43, 44]);
  });

  it('COPIE-3 : deux publications de suite, la seconde prête à écrire sa copie avant que la première ait fini : la copie finale est la plus récente', async () => {
    const m = memoire();
    b.o.fs = m.fs;
    b.o.plateforme = 'win32';
    const p1 = appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx);
    await m.renommageAtteint;
    let a10!: () => void;
    const deuxiemeA10 = new Promise<void>((r) => { a10 = r; });
    const p2 = appliquer(await recu(lot(L(1), L(2), point(42, L(1)))), { ...b.ctx, crochet: (n) => { if (n === 10) a10(); } });
    await deuxiemeA10;
    // Une tâche plus tard : sans la file, la seconde copie, tout en micro-tâches, serait déjà écrite.
    await new Promise((r) => setImmediate(r));
    m.lacher();
    expect([issue(await p1), issue(await p2)]).toEqual(['applique 42 ecrite refuse', 'applique 43 ecrite refuse']);
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ classe: 'lue', numero: 43 });
    // La file saute une copie plus ancienne que la dernière écrite (PR07-D61).
    expect(await b.ctx.file.ecrire(42, L(1), iso(T0))).toBe('inchangee');
  });

  /** Base et témoin à 42, la copie à 41 : un COMMIT d'issue inconnue qui a réussi. */
  async function commitIncertain(): Promise<Awaited<ReturnType<typeof recu>>> {
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
    await ecrireCopie(SRC, 41, L(0), iso(T0), b.o);
    let fait = false;
    piege.apres = (sql) => (!fait && sql === 'COMMIT' && (fait = true) ? erreurMysql(undefined, 'ECONNRESET') : undefined);
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    expect(issue(await appliquer(envoi, { ...b.ctx, base: piegee }))).toBe('503 commit-incertain');
    expect((await lireEnteteCopie(SRC, b.o)).classe === 'lue' && (await etatDeLaBase(base)).etat.numero).toBe(42);
    return envoi;
  }

  it('COPIE-3 (D56) : après un COMMIT incertain réussi, le renvoi : deja-applique, copie ecrite, l’en-tête à 42 ; un second renvoi : inchangee', async () => {
    const envoi = await commitIncertain();
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ numero: 41 });
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 ecrite');
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ classe: 'lue', ...point(42, L(1)) });
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 inchangee');
  });

  it('COPIE-3 (D56, F8) : la même réécriture en échec (EACCES) : copie echec, une ligne de journal, la copie à 41 ; une base qui ne se relit pas : echec', async () => {
    const envoi = await commitIncertain();
    b.o.fs = copieRefusee();
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 echec');
    expect(b.journal.erreurs.filter((m) => m.includes('la copie n° 42 ne s’écrit pas'))).toHaveLength(1);
    delete b.o.fs;
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ numero: 41 });
    await avecConnexion(base, (s) => s.requete("UPDATE oeuvres SET donnees = 'pas du json' WHERE id = 'd'"));
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 echec');
    expect(b.journal.infos.some((m) => m.includes('ne se relit pas pour réécrire la copie (lignes-illisibles)'))).toBe(true);
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ numero: 41 });
  });
});
