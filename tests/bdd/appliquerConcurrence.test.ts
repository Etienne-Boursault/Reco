/**
 * La concurrence et les arrêts réels, sur la base de test (plan PR-07 § 4.2.1,
 * étape 2 ; § 5.2 ; PR07-D33, D34) : CONCU-1 (deux pools dans ce processus),
 * CONCU-2 (le cas de `05`, deux processus fils), PANNE-5 (un processus fils
 * qui se tue lui-même autour du COMMIT, puis la décision d'un service
 * redémarré sur la même base et le même dossier, `annexes/instantane-base.md`
 * § 4.2). Aucun verdict ne porte sur une durée : les processus fils ont une
 * marge de 60 s, et seul l'état laissé est jugé (F13, F15).
 */
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accesBase } from '../../src/server/bdd/acces.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireCopie, lireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { ServiceCatalogue } from '../../src/server/catalogue/service.ts';
import { appliquer, creerFileCopie } from '../../src/server/publication/appliquer.ts';
import type { Envoi } from '../../src/server/publication/appliquer.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { banc, complet, etatDeLaBase, issue, L, lot, nouvelId, point, recu, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import type { Ordre } from './enfantAppliquer.ts';

const TOURS = 200;
const ENFANT = fileURLToPath(new URL('./enfantAppliquer.ts', import.meta.url));

describe.runIf(BASE)('La concurrence et les arrêts réels, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(() => {
    b = banc(base);
  });
  afterEach(() => b.fermer());
  /** Le dossier de données vidé : ni témoin ni copie, comme au départ de chaque tour. */
  const viderDossier = (): void => {
    const d = join(b.dossier, 'publication');
    for (const f of (() => { try { return readdirSync(d); } catch { return []; } })()) rmSync(join(d, f), { force: true });
  };
  /** Un tour : exactement un 200 et un 409 depart, une ligne de journal, aucune quarantaine, la ligne d'état à l'arrivée du gagnant. */
  const juger = async (issues: string[], arrivees: Record<string, { numero: number; empreinte: string }>, tour: number): Promise<void> => {
    const gagnant = issues.findIndex((x) => x.startsWith('applique '));
    expect([...issues].sort(), `tour ${tour}`).toEqual([issues[gagnant], '409 depart'].sort());
    const e = await etatDeLaBase(base);
    expect({ p: e.publications, q: e.quarantaine }, `tour ${tour}`).toEqual({ p: 1, q: 0 });
    expect({ numero: e.etat.numero, empreinte: e.etat.empreinte }, `tour ${tour}`).toEqual(arrivees[String(gagnant)]);
  };

  it(`CONCU-1 : deux pools, même départ, ${TOURS} tours ; un sur deux, deux lots 41 → 42, l’autre un lot contre un renvoi complet 41 → 43 : un 200 et un 409 depart`, async () => {
    const autre = bt.ouvrir();
    try {
      const b2 = { ...b.ctx, base: autre, file: creerFileCopie(SRC, b.o) };
      const depart = point(41, L(0));
      const lotA = await recu(lot(L(0), L(1), depart));
      const lotB = await recu(lot(L(0), L(2), depart));
      const remise = await recu(complet(L(3), 'retour', depart, 43));
      for (let tour = 0; tour < TOURS; tour += 1) {
        await remettre(base, L(0), 41);
        viderDossier();
        b.horloge.t = T0 + tour * 1_000;
        const second: Envoi = tour % 2 === 0 ? lotB : remise;
        const issues = (await Promise.all([appliquer(lotA, b.ctx), appliquer(second, b2)])).map(issue);
        await juger(issues, { 0: point(42, L(1)), 1: tour % 2 === 0 ? point(42, L(2)) : point(43, L(3)) }, tour);
      }
    } finally {
      await autre.fermer();
    }
  }, 120_000);

  /** Un processus fils prêt, dans le dossier de données de ce banc. */
  const enfant = async (): Promise<ChildProcess> => {
    const p = fork(ENFANT, [], { execPath: process.execPath, env: { ...process.env, RECO_BDD_TEST_NOM: bt.nom, DOSSIER_DONNEES: b.dossier }, stdio: 'inherit' });
    await new Promise<void>((ok, ko) => {
      p.once('message', () => ok());
      p.once('error', ko);
    });
    return p;
  };
  const demander = (p: ChildProcess, o: Ordre): Promise<string> => new Promise((ok, ko) => {
    const sortie = (): void => ko(new Error('le processus fils est sorti'));
    p.once('exit', sortie);
    p.once('message', (m) => {
      p.off('exit', sortie);
      ok((m as { issue: string }).issue);
    });
    p.send(o);
  });

  it(`CONCU-2 : le cas de 05, deux processus fils, même départ, ${TOURS} tours menés par le parent : un 200 et un 409 depart`, async () => {
    const [p1, p2] = await Promise.all([enfant(), enfant()]);
    try {
      const depart = point(41, L(0));
      const lots = [lot(L(0), L(1), depart), lot(L(0), L(2), depart)];
      for (let tour = 0; tour < TOURS; tour += 1) {
        await remettre(base, L(0), 41);
        viderDossier();
        const t = T0 + tour * 1_000;
        const issues = await Promise.all([p1, p2].map((p, i) => demander(p, { corps: lots[i], envoiId: nouvelId(`P${i}`), t })));
        await juger(issues, { 0: point(42, L(1)), 1: point(42, L(2)) }, tour);
      }
    } finally {
      for (const p of [p1, p2]) p.send('fin');
    }
  }, 240_000);

  it('PANNE-5 : un processus fils qui se tue avant le COMMIT, avant la copie, au renommage de la copie : la décision du service redémarré, puis un renvoi', async () => {
    const CAS: [Ordre['tuer'], number | null][] = [[9, null], [10, 42], ['renommage', 42]];
    for (const [tuer, servi] of CAS) {
      viderDossier();
      await remettre(base, L(0), 40);
      b.horloge.t = T0;
      const r41 = await appliquer(await recu(lot(L(0), L(1), point(40, L(0)))), { ...b.ctx, file: creerFileCopie(SRC, b.o) });
      expect(issue(r41)).toBe('applique 41 ecrite refuse');
      const corps = lot(L(1), L(2), point(41, L(1)));
      const envoiId = nouvelId('K');
      const p = await enfant();
      const sortie = new Promise((ok) => p.once('exit', ok));
      p.send({ corps, envoiId, t: T0, tuer } satisfies Ordre);
      await sortie;
      const s = new ServiceCatalogue({
        source: SRC, acces: accesBase(base, SRC),lireTemoin: () => lireTemoin(SRC, b.o), lireCopie: () => lireCopie(SRC, b.o),
        maintenant: () => T0, minuteries: { planifier: () => () => undefined }, journal: { info: () => undefined, erreur: () => undefined },
      });
      await s.demarrer();
      expect(s.courant()?.numero ?? null, String(tuer)).toBe(servi);
      s.arreter();
      const encore = issue(await appliquer(await recu(corps, { envoiId }), { ...b.ctx, file: creerFileCopie(SRC, b.o) }));
      expect(encore, String(tuer)).toMatch(/^(applique 42|deja-applique 42)/);
      expect((await etatDeLaBase(base)).etat).toMatchObject(point(42, L(2)));
    }
  }, 180_000);
});
