/**
 * Le rechargement en marche (plan PR-04 § 5.6 et § 16, points 2 et 4 ; annexe
 * `instantane-base.md` § 6 : R1 à R9), le précédent gardé 15 min (LEC-12),
 * le couple refusé (SVC-4, PR04-D35), `recharger` (SVC-6), sur une base et
 * une horloge simulées (PR04-D25, F15). Les mêmes familles, sur la vraie base
 * de test : `serviceBase.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { PRECEDENT_GARDE } from '../../../src/server/catalogue/service.ts';
import type { LecturePublication } from '../../../src/server/catalogue/service.ts';
import { catalogue, causes, copie, fausseBase, monter, publication, servi, temoin } from './serviceAides.ts';

const couple = (n: number) => ({ numero: n, empreinte: empreinte(catalogue(n)) });
const ligne = (n: number, e = couple(n).empreinte) => ({ statut: 'lue' as const, numero: n, empreinte: e });

async function enMarche(o: Parameters<typeof monter>[0] = {}) {
  const m = monter(o);
  await m.s.demarrer();
  return m;
}

describe('R1 à R5 : la ligne d’état seule, chaque seconde', () => {
  it('R1 : une erreur garde l’instantané et pose base-perdue ; R5 : la base revenue au couple servi l’efface', async () => {
    const { s, h, base } = await enMarche({ temoin: { classe: 'illisible', motif: 'le témoin ne finit pas par un saut de ligne' } });
    expect(causes(s)).toEqual(['temoin-illisible']);
    base.etat = { statut: 'erreur', motif: 'base : injoignable (ECONNREFUSED)' };
    await h.avancer(1_000);
    expect([servi(s), causes(s), h.enAttente()]).toEqual([['base', 1], ['base-perdue', 'temoin-illisible'], [1_000]]);
    base.etat = undefined;
    await h.avancer(1_000);
    // LEC-7 (union, PR04-D26) : le retour de la base n'efface que sa cause.
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 1], ['temoin-illisible'], 1]);
  });

  it('R2 : aucune ligne d’état : garder, sans-ligne-d-etat', async () => {
    const { s, h, base } = await enMarche();
    base.etat = { statut: 'aucune' };
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 1], ['sans-ligne-d-etat']]);
  });

  it('R3 (LEC-6) : une base au numéro 0 : garder, base-vide, jamais un instantané de numéro 0', async () => {
    const { s, h, base } = await enMarche({ base: fausseBase(publication(3)) });
    base.etat = ligne(0, empreinte({}));
    await h.avancer(5_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 3], ['base-vide'], 1]);
  });

  it('R4 (LEC-8, NE-RECULE-PAS) : une base restaurée à n−1 : garder, base-en-retard ; une n+1 plus tard est prise', async () => {
    const { s, h, base } = await enMarche({ base: fausseBase(publication(3)) });
    base.publication = publication(2);
    base.etat = undefined;
    await h.avancer(3_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 3], ['base-en-retard'], 1]);
    base.publication = publication(4);
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 4], []]);
  });

  it('R5 : le même couple, servi depuis la base : aucune lecture complète', async () => {
    const { h, base } = await enMarche();
    await h.avancer(10_000);
    expect([base.lecturesEtat, base.lectures]).toEqual([10, 1]);
  });
});

describe('R6, R7 : le même numéro', () => {
  it('R6 (SVC-2) : servi depuis la copie, la base au même couple : une lecture complète, puis l’origine devient base', async () => {
    const base = fausseBase(publication(1));
    base.migration = { statut: 'injoignable', motif: 'i' };
    const { s, h } = await enMarche({ base, copie: copie(1), temoin: temoin(1) });
    base.migration = { statut: 'ok' };
    await h.avancer(30_000);
    expect([servi(s), base.lectures]).toEqual([['copie', 1], 0]);
    await h.avancer(1_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 1], [], 1]);
  });

  it('R7 (LEC-9, PR04-D13) : même numéro, autre empreinte : garder, deux-contenus, sans lecture complète', async () => {
    const { s, h, base } = await enMarche();
    base.etat = ligne(1, '0'.repeat(64));
    await h.avancer(3_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 1], ['deux-contenus'], 1]);
  });

  it('R7 depuis la copie (SVC-2) : garder la copie, deux-contenus', async () => {
    const base = fausseBase(publication(1));
    const { s, h } = await enMarche({ base, copie: copie(2), temoin: temoin(2) });
    base.etat = ligne(2, '0'.repeat(64));
    await h.avancer(1_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['copie', 2], ['base-en-retard', 'deux-contenus', 'origine-copie'], 1]);
  });

  it('PR04-D71 : deux-contenus de la décision (ligne 17) s’efface à la reprise R6, la copie relue n’étant plus en conflit', async () => {
    // La base 2 d'un autre contenu, la copie 2 et le témoin 2 de la copie : la copie est servie.
    const base = fausseBase(publication(2, catalogue(20)));
    const { s, h } = await enMarche({ base, copie: copie(2), temoin: temoin(2) });
    expect([servi(s), causes(s)]).toEqual([['copie', 2], ['base-en-retard', 'deux-contenus', 'origine-copie']]);
    base.publication = publication(2);
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 2], []]);
  });
});

describe('R8, R9 : un numéro plus grand, le couple refusé (PR04-D35)', () => {
  it('R9 : une n+1 saine est échangée d’un coup ; l’ancien devient le précédent', async () => {
    const { s, h, base } = await enMarche();
    const ancien = s.courant();
    base.publication = publication(2);
    await h.avancer(1_000);
    expect([servi(s), s.numeroServiMax(), s.instantanePour(couple(1))]).toEqual([['base', 2], 2, ancien]);
  });

  it('SVC-4 : une n+1 refusée (empreinte fausse) : une seule lecture complète en dix secondes ; une n+2 posée ensuite est relue', async () => {
    const { s, h, base } = await enMarche();
    base.publication = publication(2, catalogue(2), '0'.repeat(64));
    await h.avancer(10_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 1], ['lecture-refusee'], 2]);
    base.publication = publication(3);
    await h.avancer(1_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 3], [], 3]);
  });

  it('SVC-4 (§ 16, point 2) : n = servi, depuis la copie, une base refusée : une seule lecture complète en dix secondes', async () => {
    const base = fausseBase({ statut: 'invalide', motif: 'donnees-non-texte', table: 'liens' });
    base.etat = ligne(1);
    const { s, h } = await enMarche({ base, copie: copie(1), temoin: temoin(1) });
    expect(base.lectures).toBe(1);
    await h.avancer(10_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['copie', 1], ['lecture-refusee', 'origine-copie'], 2]);
  });

  it('le couple refusé est oublié dès qu’un autre est lu : revenu, il est relu une fois', async () => {
    const { s, h, base } = await enMarche();
    base.publication = publication(2, catalogue(2), '0'.repeat(64));
    await h.avancer(2_000);
    base.etat = ligne(1);
    await h.avancer(1_000);
    expect(causes(s)).toEqual([]);
    base.etat = undefined;
    await h.avancer(3_000);
    expect([causes(s), base.lectures]).toEqual([['lecture-refusee'], 3]);
  });

  it('PR04-D70 : une lecture complète qui rend un couple plus récent que la ligne d’état (une publication entre les deux) est prise', async () => {
    const { s, h, base } = await enMarche();
    base.etat = ligne(2);
    base.publication = publication(3);
    await h.avancer(1_000);
    expect(servi(s)).toEqual(['base', 3]);
  });

  it('PR04-D70, revue 1 (M1) : une lecture complète qui rend un couple pas plus récent que le servi n’est pas prise, ni comptée en refus', async () => {
    const { s, h, base } = await enMarche({ base: fausseBase(publication(3)) });
    base.etat = ligne(4);
    base.publication = publication(2);
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 3], []]);
    // Rien n'est mémorisé : la ligne d'état dit toujours 4, et 4 se relit.
    await h.avancer(1_000);
    expect(base.lectures).toBe(3);
  });

  it('une lecture complète qui rend une base au numéro 0 n’est pas prise, sans reculer ; R3 le dira à la seconde suivante', async () => {
    const { s, h, base } = await enMarche();
    base.etat = ligne(2);
    base.publication = publication(0, catalogue(0));
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 1], []]);
  });

  it('PR04-D83 : une lecture complète en erreur pose base-perdue, ne mémorise rien, et ne se relit pour ce couple qu’après 30 s', async () => {
    const { s, h, base } = await enMarche();
    base.etat = ligne(2);
    base.publication = { statut: 'erreur', motif: 'base : delai' };
    await h.avancer(1_000);
    expect([causes(s), base.lectures]).toEqual([['base-perdue'], 2]);
    await h.avancer(29_000);
    // La requête simple de chaque seconde continue ; la lecture complète attend.
    expect([base.lectures, base.lecturesEtat]).toEqual([2, 30]);
    await h.avancer(1_000);
    expect(base.lectures).toBe(3);
    // Un autre couple se lit tout de suite, et une lecture réussie lève l'attente.
    base.etat = ligne(3);
    base.publication = publication(3);
    await h.avancer(1_000);
    expect([servi(s), causes(s), base.lectures]).toEqual([['base', 3], [], 4]);
  });

  it('à l’échange, le témoin et la copie relus mettent à jour leurs seules causes', async () => {
    const m = await enMarche({ copie: copie(1), temoin: { classe: 'illisible', motif: 'x' } });
    expect(causes(m.s)).toEqual(['temoin-illisible', 'temoin-perdu']);
    m.fichiers.temoin = temoin(2);
    m.fichiers.copie = { classe: 'illisible', motif: 'la copie ne se lit pas (EACCES)' };
    m.base.publication = publication(2);
    await m.h.avancer(1_000);
    expect([servi(m.s), causes(m.s), m.s.temoin()]).toEqual([['base', 2], ['copie-illisible'], temoin(2)]);
    m.fichiers.temoin = { classe: 'absent' };
    m.fichiers.copie = copie(3);
    m.base.publication = publication(3);
    await m.h.avancer(1_000);
    expect(causes(m.s)).toEqual(['temoin-perdu']);
    m.fichiers.temoin = { classe: 'illisible', motif: 'le témoin est celui d’une autre source' };
    m.base.publication = publication(4);
    await m.h.avancer(1_000);
    expect(m.s.etat().causes).toEqual([{ cause: 'temoin-illisible', motif: 'le témoin est celui d’une autre source' }, { cause: 'temoin-perdu', motif: 'copie 3 sans témoin lisible' }]);
  });

  it('à l’échange, deux-contenus reste si la copie relue est d’un autre contenu au même numéro', async () => {
    const { s, h, base, fichiers } = await enMarche();
    base.etat = ligne(1, '0'.repeat(64));
    await h.avancer(1_000);
    fichiers.copie = copie(2, catalogue(21));
    fichiers.temoin = temoin(2);
    base.etat = undefined;
    base.publication = publication(2);
    await h.avancer(1_000);
    expect([servi(s), causes(s)]).toEqual([['base', 2], ['deux-contenus']]);
  });
});

describe('LEC-12 : le précédent gardé 15 min', () => {
  it('LEC-12 : instantanePour rend le précédent jusqu’à 15 min, plus après ; un troisième échange le remplace ; deux au plus', async () => {
    const { s, h, base } = await enMarche();
    const [un] = [s.courant()];
    base.publication = publication(2);
    await h.avancer(1_000);
    const deux = s.courant();
    expect([s.instantanePour(couple(1)), s.instantanePour(couple(2))]).toEqual([un, deux]);
    await h.avancer(PRECEDENT_GARDE - 1_000);
    expect(s.instantanePour(couple(1))).toBe(un);
    await h.avancer(1_000);
    expect([s.instantanePour(couple(1)), s.instantanePour(couple(2))]).toEqual([null, deux]);
    base.publication = publication(3);
    await h.avancer(1_000);
    base.publication = publication(4);
    await h.avancer(1_000);
    expect([s.instantanePour(couple(2)), s.instantanePour(couple(3)), servi(s)]).toEqual([null, expect.anything(), ['base', 4]]);
    expect(s.instantanePour({ numero: 9, empreinte: 'f'.repeat(64) })).toBeNull();
    // La minuterie d'un précédent remplacé ne relâche pas celui qui l'a remplacé.
    await h.avancer(PRECEDENT_GARDE - 1_000);
    expect(s.instantanePour(couple(3))).not.toBeNull();
    await h.avancer(1_000);
    expect(s.instantanePour(couple(3))).toBeNull();
  });
});

describe('revue 1 (M2) : deux instantanés au plus (`03` § 8.1)', () => {
  it('tour 2 (F10) : une minuterie de précédent déjà tirée, qui attend derrière un échange, n’efface pas le précédent qu’il a posé', async () => {
    const minuteries: { ms: number; fn: () => Promise<void> }[] = [];
    const { s, base } = await enMarche({ options: { minuteries: { planifier: (ms, fn) => { minuteries.push({ ms, fn }); return () => undefined; } } } });
    base.publication = publication(2);
    expect((await s.recharger(couple(2))).statut).toBe('servi');
    const deA = minuteries.filter((m) => m.ms === PRECEDENT_GARDE).at(-1) as { fn: () => Promise<void> };
    // Un échange vers 3 est en cours : la minuterie de A part et attend derrière lui.
    let liberer: (v: LecturePublication) => void = () => undefined;
    base.publication = () => new Promise((r) => { liberer = r; });
    const vers3 = s.recharger(couple(3));
    await new Promise((r) => setImmediate(r));
    const tireeA = deA.fn();
    liberer(publication(3));
    expect((await vers3).statut).toBe('servi');
    await tireeA;
    // B (l'instantané 2), posé par l'échange vers 3, reste le précédent.
    expect(s.instantanePour(couple(2))?.numero).toBe(2);
  });

  it('M2 : après cinq publications, une seule minuterie de précédent attend, et le remplacé n’est plus rendu', async () => {
    const { s, h, base } = await enMarche();
    for (const n of [2, 3, 4, 5, 6]) {
      base.publication = publication(n);
      await h.avancer(1_000);
    }
    // La seconde (1 s) et le seul précédent (15 min : le dernier échange vient d'avoir lieu).
    expect([servi(s), h.enAttente()]).toEqual([['base', 6], [1_000, PRECEDENT_GARDE]]);
    expect([s.instantanePour(couple(4)), s.instantanePour(couple(5))?.numero]).toEqual([null, 5]);
  });
});

describe('LEC-12 : le précédent expire à l’heure', () => {
  it('LEC-12 : même si sa minuterie tarde, le précédent n’est plus rendu au-delà de 15 min', async () => {
    let t = 0;
    const { s, base } = await enMarche({ options: { maintenant: () => t, minuteries: { planifier: () => () => undefined } } });
    const un = s.courant();
    base.publication = publication(2);
    expect((await s.recharger(couple(2))).statut).toBe('servi');
    t += PRECEDENT_GARDE - 1;
    expect(s.instantanePour(couple(1))).toBe(un);
    t += 1;
    expect(s.instantanePour(couple(1))).toBeNull();
  });
});

describe('CACHE-1 (PR06-D14) : capture(), le courant et le précédent encore gardé, d’un seul appel', () => {
  it('le précédent rendu juste avant sa fin de garde, absent juste après, par l’horloge du service ; instantanePour la suit', async () => {
    let t = 0;
    const { s, base } = await enMarche({ options: { maintenant: () => t, minuteries: { planifier: () => () => undefined } } });
    const un = s.courant();
    expect(s.capture()).toEqual({ courant: un, precedent: null });
    base.publication = publication(2);
    expect((await s.recharger(couple(2))).statut).toBe('servi');
    const deux = s.courant();
    t += PRECEDENT_GARDE - 1;
    expect(s.capture()).toEqual({ courant: deux, precedent: un });
    t += 1;
    expect([s.capture(), s.instantanePour(couple(1))]).toEqual([{ courant: deux, precedent: null }, null]);
  });
});

describe('SVC-6 : recharger, après un COMMIT', () => {
  it('SVC-6 : attend le chargement en cours, puis lit tout de suite ; rend l’instantané au couple', async () => {
    const { s, h, base } = await enMarche();
    let liberer: (v: LecturePublication) => void = () => undefined;
    base.publication = () => new Promise((r) => { liberer = r; });
    base.etat = ligne(2);
    const seconde = h.avancer(1_000);
    await new Promise((r) => setImmediate(r));
    base.etat = undefined;
    const r = s.recharger(couple(3));
    await new Promise((r2) => setImmediate(r2));
    expect([base.enCours, base.lectures]).toEqual([1, 2]);
    base.publication = publication(3);
    liberer(publication(2));
    await seconde;
    expect(await r).toEqual({ statut: 'servi', instantane: s.courant() });
    expect([servi(s), base.maxEnCours, base.lectures]).toEqual([['base', 3], 1, 3]);
  });

  it('SVC-6 : sans le couple demandé, le motif du refus ; un couple déjà refusé n’est pas relu (R8)', async () => {
    const { s, base } = await enMarche();
    base.publication = publication(2, catalogue(2), '0'.repeat(64));
    expect(await s.recharger(couple(2))).toEqual({ statut: 'refuse', motif: `empreinte : empreinte recalculée ${couple(2).empreinte}, attendue ${'0'.repeat(64)}` });
    expect(await s.recharger({ numero: 2, empreinte: '0'.repeat(64) })).toEqual({ statut: 'refuse', motif: `le couple 2 (00000000) a déjà été refusé (R8)` });
    base.publication = publication(3);
    // Revue 1 (F-1) : le motif est l'issue de cette lecture-ci, pas l'ancien refus.
    expect(await s.recharger(couple(2))).toEqual({ statut: 'refuse', motif: `la base a rendu 3 (${couple(3).empreinte.slice(0, 8)}), plus récent, désormais servi` });
    expect(base.lectures).toBe(3);
  });

  it('revue 1 (F-1) : une base en panne pendant recharger : le motif de la panne, pas celui d’un refus plus ancien', async () => {
    const { s, base } = await enMarche();
    base.publication = publication(2, catalogue(2), '0'.repeat(64));
    expect((await s.recharger(couple(2))).statut).toBe('refuse');
    expect(causes(s)).toEqual(['lecture-refusee']);
    base.publication = { statut: 'erreur', motif: 'base : delai' };
    expect(await s.recharger(couple(3))).toEqual({ statut: 'refuse', motif: 'base : delai' });
  });

  it('revue 1 (M1) : recharger le couple déjà servi rend servi sans lire, sans refus', async () => {
    const { s, base } = await enMarche();
    expect(await s.recharger(couple(1))).toEqual({ statut: 'servi', instantane: s.courant() });
    expect([base.lectures, causes(s)]).toEqual([1, []]);
    // Un couple plus ancien : la lecture rend le couple servi, qui n'est ni pris ni compté en refus.
    expect(await s.recharger(couple(0))).toMatchObject({ statut: 'refuse' });
    expect(causes(s)).toEqual([]);
    expect(await s.recharger(couple(1))).toMatchObject({ statut: 'servi' });
  });

  it('revue 1 (F-3) : recharger qui fait passer de rien à un instantané remplace l’essai de 30 s par la seconde', async () => {
    const { s, h, base } = await enMarche({ temoin: temoin(2) });
    expect(h.enAttente()).toEqual([30_000]);
    base.publication = publication(2);
    expect((await s.recharger(couple(2))).statut).toBe('servi');
    expect(h.enAttente()).toEqual([1_000]);
    await h.avancer(1_000);
    expect(h.enAttente()).toEqual([1_000]);
  });

  it('revue 1 (F-3) : recharger en 503 sans rien à servir dit le motif de la décision', async () => {
    const { s } = await enMarche({ temoin: temoin(2) });
    expect(await s.recharger(couple(2))).toEqual({ statut: 'refuse', motif: 'rien à servir : base en retard sur le témoin' });
  });

  it('revue 1 (F-1) : recharger en 503 qui sert un autre couple que celui demandé le dit', async () => {
    const { s, base } = await enMarche({ temoin: temoin(2) });
    base.publication = publication(3);
    expect(await s.recharger(couple(2))).toEqual({ statut: 'refuse', motif: `la base a rendu 3 (${couple(3).empreinte.slice(0, 8)}), désormais servi` });
    expect(servi(s)).toEqual(['base', 3]);
  });

  it('SVC-6 : en 503, recharger rejoue la décision ; sans migration, il refuse sans lire', async () => {
    const { s, base } = await enMarche({ temoin: temoin(2) });
    expect(s.courant()).toBeNull();
    base.publication = publication(2);
    expect(await s.recharger(couple(2))).toEqual({ statut: 'servi', instantane: s.courant() });
    const sans = fausseBase();
    sans.migration = { statut: 'echec', motif: 'm' };
    const m = await enMarche({ base: sans });
    expect(await m.s.recharger(couple(1))).toEqual({ statut: 'refuse', motif: 'le service ne lit pas la base : migrations non faites' });
    expect(sans.lectures).toBe(0);
  });
});
