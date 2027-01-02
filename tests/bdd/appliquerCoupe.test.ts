/**
 * L'envoi coupé et ses renvois, sur la base de test (`03` § 3.5, § 5 ; plan
 * PR-07 § 4.2.1, étape 3 ; § 4.2.2, BR1 ; § 5.2) : COUPE-1 à COUPE-5. Un
 * renvoi d'un envoi déjà appliqué reçoit 200 `deja-applique`, quel que soit son
 * type, tant que la base n'est pas en retard (PR07-D42) ; un `envoiId` du
 * journal pour une autre arrivée reçoit 409 (PR07-D10).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { banc, complet, etatDeLaBase, issue, L, lot, nouvelId, photo, point, publier, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

const HEURE = 3_600_000;

describe.runIf(BASE)('L’envoi coupé, sur la base de test', () => {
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
  const lignesDe = async (id: string): Promise<number> =>
    (await avecConnexion(base, (s) => s.requete('SELECT COUNT(*) AS n FROM publications WHERE envoi_id = ?', [id])))[0].n as number;

  it('COUPE-1 : le même envoiId dans une enveloppe neuve (autre emisLe) : 200 deja-applique, une seule ligne au journal', async () => {
    const id = nouvelId();
    const corps = lot(L(0), L(1), point(41, L(0)));
    expect(issue((await publier(b, corps, { envoiId: id })).r)).toBe('applique 42 ecrite refuse');
    b.horloge.t = T0 + 90_000;
    expect(issue((await publier(b, corps, { envoiId: id, emisLe: T0 + 90_000 })).r)).toBe('deja-applique 42 inchangee');
    expect(await lignesDe(id)).toBe(1);
  });

  it('COUPE-2 : le même envoi repris 6 h plus tard : appliqué s’il ne l’était pas, deja-applique s’il l’était', async () => {
    const id = nouvelId();
    const corps = lot(L(0), L(1), point(41, L(0)), [], { le: T0 });
    b.horloge.t = T0 + 6 * HEURE;
    expect(issue((await publier(b, corps, { envoiId: id, emisLe: b.horloge.t })).r)).toBe('applique 42 ecrite refuse');
    b.horloge.t = T0 + 12 * HEURE;
    expect(issue((await publier(b, corps, { envoiId: id, emisLe: b.horloge.t })).r)).toBe('deja-applique 42 inchangee');
  });

  it('COUPE-3 : repris 25 h après l’approbation : jamais appliqué, 409 approbation-expiree, rien d’écrit ; déjà appliqué, 200 deja-applique', async () => {
    const corps = lot(L(0), L(1), point(41, L(0)), [], { le: T0 });
    b.horloge.t = T0 + 25 * HEURE;
    const avant = await photo(base, b);
    expect(issue((await publier(b, corps, { emisLe: b.horloge.t })).r)).toBe('409 approbation-expiree');
    expect(await photo(base, b)).toBe(avant);
    const id = nouvelId();
    b.horloge.t = T0 + HEURE;
    expect(issue((await publier(b, corps, { envoiId: id, emisLe: b.horloge.t })).r)).toBe('applique 42 ecrite refuse');
    b.horloge.t = T0 + 25 * HEURE;
    expect(issue((await publier(b, corps, { envoiId: id, emisLe: b.horloge.t })).r)).toBe('deja-applique 42 inchangee');
  });

  it('COUPE-4 : un envoiId du journal, renvoyé avec une autre arrivée : 409 envoi-en-conflit, rien d’écrit', async () => {
    const id = nouvelId();
    expect(issue((await publier(b, lot(L(0), L(1), point(41, L(0))), { envoiId: id })).r)).toBe('applique 42 ecrite refuse');
    const avant = await photo(base, b);
    expect(issue((await publier(b, lot(L(1), L(2), point(42, L(1))), { envoiId: id })).r)).toBe('409 envoi-en-conflit');
    expect(await photo(base, b)).toBe(avant);
  });

  it('COUPE-5 : premiere, retour, migration, puis une remise : appliqués, puis renvoyés sous le même envoiId : deja-applique, une ligne, le témoin inchangé', async () => {
    const motifs = ['premiere', 'retour', 'migration', 'remise'] as const;
    let n = 41;
    for (const motif of motifs) {
      const id = nouvelId();
      const corps = complet(L(n % 2), motif, point(n, L((n + 1) % 2)), n + 1);
      expect(issue((await publier(b, corps, { envoiId: id })).r), motif).toBe(`applique ${n + 1} ecrite refuse`);
      const temoin = await lireTemoin(SRC, b.o);
      b.horloge.t += 60_000;
      expect(issue((await publier(b, corps, { envoiId: id, emisLe: b.horloge.t })).r), motif).toBe(`deja-applique ${n + 1} inchangee`);
      expect(await lignesDe(id)).toBe(1);
      expect(await lireTemoin(SRC, b.o)).toEqual(temoin);
      n += 1;
    }
    expect((await etatDeLaBase(base)).publications).toBe(4);
  });
});
