/**
 * La copie datée, sur la base de test (plan PR-07 § 4.2.6, § 18.6 ; PR07-D16,
 * D82, D83 ; PR-07-3b) : COPIE-1, la copie écrite après chaque publication est
 * en `v: 2`, son `publieLe` égal au `mis_a_jour` relu de la base, et
 * l'instantané tiré de la copie porte cette date ; COPIE-1b, sur le chemin
 * D56 (la copie en retard réécrite sur un `deja-applique`), `publieLe` est le
 * `mis_a_jour` lu sous le verrou, pas l'heure de la réécriture ; illisible, la
 * copie ne s'écrit pas (`copie: "echec"`, comme D63).
 *
 * L'horloge du contexte avance de 7 ms à chaque lecture : une date relue de
 * l'horloge au lieu de celle de l'étape 8 diffère de la base (F6, F15).
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { instantDeLaPublication } from '../../src/lib/temps.ts';
import { avecConnexion, depuisHorodatage } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { cheminsPublication, ecrireCopie, ecrireTemoin, lireCopie, lireEnteteCopie } from '../../src/server/catalogue/donneesSite.ts';
import { lireCopieVerifiee } from '../../src/server/catalogue/rechargement.ts';
import { appliquer } from '../../src/server/publication/appliquer.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { banc, basePiegee, complet, etatDeLaBase, iso, issue, L, lot, nouvelId, point, recu, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc, Piege } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql } from './fauxPool.ts';

/** L'en-tête de la copie, lu dans le fichier (jamais par le code testé, F6). */
function enTete(b: Banc): Record<string, unknown> {
  const brut = gunzipSync(readFileSync(cheminsPublication(SRC, b.o.env).copie)).toString('utf8');
  return JSON.parse(brut.slice('copie\t'.length, brut.indexOf('\n'))) as Record<string, unknown>;
}
const relu = async (base: Base): Promise<string | null> => depuisHorodatage((await etatDeLaBase(base)).etat.mis_a_jour);

describe.runIf(BASE)('La copie datée (v: 2), sur la base de test', () => {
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
    b.ctx.maintenant = () => (b.horloge.t += 7);
  });
  afterEach(() => b.fermer());

  it('COPIE-1 : après un lot puis un renvoi complet, la copie est en v: 2, datée du mis_a_jour relu ; son instantané porte la date, que les pages montrent', async () => {
    expect(issue(await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx))).toBe('applique 42 ecrite refuse');
    const date42 = await relu(base);
    expect(date42).toMatch(/^2026-11-17T12:00:00\.\d{3}Z$/);
    expect(enTete(b)).toMatchObject({ v: 2, numero: 42, publieLe: date42 });
    const lue = lireCopieVerifiee(lireCopie(SRC, b.o), SRC, () => Date.parse('2031-01-01T00:00:00.000Z'));
    const { instantane } = await lue;
    expect([instantane?.origine, instantane?.publieLe]).toEqual(['copie', date42]);
    expect(instantDeLaPublication(instantane as NonNullable<typeof instantane>)).toBe(date42);

    expect(issue(await appliquer(await recu(complet(L(2), 'retour', point(42, L(1)), 43)), b.ctx))).toBe('applique 43 ecrite refuse');
    const date43 = await relu(base);
    expect(date43).not.toBe(date42);
    expect(enTete(b)).toMatchObject({ v: 2, numero: 43, publieLe: date43 });
  });

  /** Base et témoin à 42, la copie à 41 : un COMMIT d'issue inconnue qui a réussi (COPIE-3, D56). */
  async function commitIncertain(): Promise<Awaited<ReturnType<typeof recu>>> {
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
    await ecrireCopie(SRC, 41, L(0), iso(T0 - 3_600_000), b.o);
    let fait = false;
    piege.apres = (sql) => (!fait && sql === 'COMMIT' && (fait = true) ? erreurMysql(undefined, 'ECONNRESET') : undefined);
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    expect(issue(await appliquer(envoi, { ...b.ctx, base: piegee }))).toBe('503 commit-incertain');
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ numero: 41 });
    return envoi;
  }

  it('COPIE-1b (D82) : sur le chemin D56, la copie réécrite porte le mis_a_jour de la base, pas l’heure de la réécriture', async () => {
    const envoi = await commitIncertain();
    const date42 = await relu(base);
    b.horloge.t += 3_600_000;
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 ecrite');
    expect(enTete(b)).toMatchObject({ v: 2, numero: 42, publieLe: date42 });
  });

  it('COPIE-1b (D82, F4) : sur le chemin D56, un mis_a_jour illisible : copie echec, une ligne de journal, la copie à 41', async () => {
    const envoi = await commitIncertain();
    await avecConnexion(base, (s) => s.requete("UPDATE publication_etat SET mis_a_jour = '0000-00-00 00:00:00.000' WHERE source_id = ?", [SRC]));
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 echec');
    expect(b.journal.infos.filter((m) => m.includes('la date de la ligne d’état ne se lit pas : la copie n° 42 n’est pas réécrite'))).toHaveLength(1);
    expect(await lireEnteteCopie(SRC, b.o)).toMatchObject({ numero: 41 });
  });
});
