/**
 * La base en retard, sur la base de test (`03` § 4.1, étape 2 bis, § 8.2 ;
 * plan PR-07 § 4.2.2, BR1 à BR5, PR07-D42, D43 ; § 5.2) : RETARD-1 à
 * RETARD-4, RETARD-6 et le cas sur la base de RETARD-7. Le témoin, la copie et
 * l'instantané servi sont posés par le test ; la réponse 409 porte `etat` et
 * `aDepasser`, et le témoin ne change pas.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { accesBase } from '../../src/server/bdd/acces.ts';
import { poserEtat } from '../../src/server/bdd/lignes.ts';
import { cheminsPublication, ecrireTemoin, lireCopie, lireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { ServiceCatalogue } from '../../src/server/catalogue/service.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';
import { VENUS } from '../server/publication/aidesGuichet.ts';
import { banc, complet, etatDeLaBase, issue, L, lot, nouvelId, point, publier, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

/** Un catalogue de 42 qui n'est pas L(1) : une œuvre de plus. */
const AUTRE42 = lignes({ oeuvres: ['a', 'b', 'c', 'd', 'z'].map((id) => oeuvreL(id)) });

describe.runIf(BASE)('La base en retard, sur la base de test', () => {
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
  beforeEach(async () => {
    await remettre(base, L(0), 41);
    b = banc(base);
  });
  afterEach(() => b.fermer());
  const champs = (r: unknown): unknown => (r as { champs: unknown }).champs;

  it('RETARD-1 : servi 41, la base ramenée à 39 : un lot 39 → 40 : 409 base-en-retard, aDepasser 41 (BR3) ; un complet 41 : 409 (BR5) ; 42 : appliqué (BR4)', async () => {
    await remettre(base, L(0), 39);
    b.service.servi = 41;
    const { r } = await publier(b, lot(L(0), L(1), point(39, L(0))));
    expect(issue(r)).toBe('409 base-en-retard');
    expect(champs(r)).toEqual({ etat: point(39, L(0)), aDepasser: 41 });
    expect(issue((await publier(b, complet(L(2), 'retour', point(39, L(0)), 41))).r)).toBe('409 base-en-retard');
    expect(issue((await publier(b, complet(L(2), 'retour', point(39, L(0)), 42))).r)).toBe('applique 42 ecrite refuse');
  });

  it('RETARD-2 : témoin (42, envoi A), base 41 : un lot B : 409, témoin inchangé ; le renvoi de A : appliqué (BR2), puis deja-applique (BR1)', async () => {
    const A = nouvelId();
    const corpsA = lot(L(0), L(1), point(41, L(0)));
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: A }, b.o);
    const temoin = await lireTemoin(SRC, b.o);
    const { r } = await publier(b, lot(L(0), AUTRE42, point(41, L(0))));
    expect(issue(r)).toBe('409 base-en-retard');
    expect(champs(r)).toEqual({ etat: point(41, L(0)), aDepasser: 42 });
    expect(await lireTemoin(SRC, b.o)).toEqual(temoin);
    // Le même envoiId que le témoin, une autre arrivée : ce n'est pas l'envoi du témoin (BR3).
    expect(issue((await publier(b, lot(L(0), AUTRE42, point(41, L(0))), { envoiId: A })).r)).toBe('409 base-en-retard');
    expect(issue((await publier(b, corpsA, { envoiId: A })).r)).toBe('applique 42 ecrite refuse');
    expect(issue((await publier(b, corpsA, { envoiId: A })).r)).toBe('deja-applique 42 inchangee');
  });

  it('RETARD-2 : le renvoi de A dont l’approbation a expiré : 409 approbation-expiree ; puis un renvoi complet approuvé numéroté 43 : appliqué (BR4)', async () => {
    const A = nouvelId();
    b.horloge.t = T0 + 25 * 3_600_000;
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: A }, b.o);
    expect(issue((await publier(b, lot(L(0), L(1), point(41, L(0)), [], { le: T0 }), { envoiId: A, emisLe: b.horloge.t })).r)).toBe('409 approbation-expiree');
    expect(issue((await publier(b, complet(L(2), 'retour', point(41, L(0)), 43, { le: b.horloge.t }), { emisLe: b.horloge.t })).r)).toBe('applique 43 ecrite refuse');
    expect(await lireTemoin(SRC, b.o)).toMatchObject(point(43, L(2)));
  });

  it('RETARD-3 : témoin 42 et base 42 d’une autre empreinte : un lot 42 → 43 : 409 (le témoin contredit la base, BR3) ; un complet 43 : appliqué (BR4)', async () => {
    await remettre(base, L(1), 42);
    await ecrireTemoin(SRC, { ...point(42, AUTRE42), envoiId: nouvelId() }, b.o);
    expect(issue((await publier(b, lot(L(1), L(2), point(42, L(1))))).r)).toBe('409 base-en-retard');
    expect(issue((await publier(b, complet(L(2), 'retour', point(42, L(1)), 43))).r)).toBe('applique 43 ecrite refuse');
  });

  it('RETARD-4 : deux services démarrés sur la même base et le même dossier, témoin 42 et base 41 : la même décision', async () => {
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: nouvelId() }, b.o);
    const service = (): ServiceCatalogue => new ServiceCatalogue({
      source: SRC, acces: accesBase(base, SRC),lireTemoin: () => lireTemoin(SRC, b.o), lireCopie: () => lireCopie(SRC, b.o),
      maintenant: () => T0, minuteries: { planifier: () => () => undefined }, journal: { info: () => undefined, erreur: () => undefined },
    });
    const decisions = [];
    for (const s of [service(), service()]) {
      await s.demarrer();
      decisions.push({ etat: s.etat(), servi: s.courant()?.numero ?? null });
      s.arreter();
    }
    expect(decisions[1]).toEqual(decisions[0]);
    expect(decisions[0].servi).toBeNull();
  });

  it('RETARD-6 : base 50, témoin (51, envoi X, une remise) : un autre renvoi complet 51 : 409 (BR5) ; puis le renvoi de X : appliqué (BR2), base et témoin à 51', async () => {
    await remettre(base, L(0), 50);
    const X = nouvelId();
    const remise = complet(L(1), 'remise', point(50, L(0)), 51);
    await ecrireTemoin(SRC, { ...point(51, L(1)), envoiId: X }, b.o);
    expect(issue((await publier(b, complet(AUTRE42, 'retour', point(50, L(0)), 51))).r)).toBe('409 base-en-retard');
    expect(issue((await publier(b, remise, { envoiId: X, cle: VENUS })).r)).toBe('applique 51 ecrite refuse');
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(51, L(1)));
    expect(await lireTemoin(SRC, b.o)).toEqual({ classe: 'lu', ...point(51, L(1)), envoiId: X });
  });

  it('RETARD-7 : témoin (41, envoi A), un service qui a servi 42, base 40 : le renvoi de A : 409 base-en-retard, aDepasser 42', async () => {
    await remettre(base, L(0), 40);
    b.service.servi = 42;
    const A = nouvelId();
    await ecrireTemoin(SRC, { ...point(41, L(1)), envoiId: A }, b.o);
    const { r } = await publier(b, lot(L(0), L(1), point(40, L(0))), { envoiId: A });
    expect(issue(r)).toBe('409 base-en-retard');
    expect(champs(r)).toEqual({ etat: point(40, L(0)), aDepasser: 42 });
    expect(empreinte(L(1))).not.toBe(empreinte(L(0)));
  });

  it('§ 4.2.2, autres sorties : une base restaurée plus ancienne garde au journal un vieil envoi : son renvoi reçoit 409 base-en-retard, jamais deja-applique ; un renvoi complet au-delà de H, déjà au journal : deja-applique, la copie non touchée', async () => {
    const vieux = lot(L(0), L(1), point(41, L(0)));
    const V = nouvelId();
    expect(issue((await publier(b, vieux, { envoiId: V })).r)).toBe('applique 42 ecrite refuse');
    const C = nouvelId();
    const loin = complet(L(2), 'retour', point(42, L(1)), 44);
    expect(issue((await publier(b, loin, { envoiId: C })).r)).toBe('applique 44 ecrite refuse');
    // La base restaurée à 41 sous le même journal ; un dossier neuf (ni témoin ni copie), un service qui a servi 42.
    await poserEtat(base, SRC, { ...point(41, L(0)), modele: 1 });
    b.fermer();
    b = banc(base);
    b.service.servi = 42;
    expect(issue((await publier(b, vieux, { envoiId: V })).r)).toBe('409 base-en-retard');
    expect(issue((await publier(b, loin, { envoiId: C })).r)).toBe('deja-applique 44 inchangee');
  });

  it('PR07-D9 : un témoin illisible ne compte pour rien : le lot passe (BR1), et le journal le dit', async () => {
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: nouvelId() }, b.o);
    writeFileSync(cheminsPublication(SRC, b.o.env).temoin, 'pas un témoin');
    expect(issue((await publier(b, lot(L(0), L(1), point(41, L(0))))).r)).toBe('applique 42 ecrite refuse');
    expect(b.journal.infos.some((m) => m.startsWith('[publication] le témoin est illisible'))).toBe(true);
  });
});
