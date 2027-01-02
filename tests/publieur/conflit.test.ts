/**
 * Le conflit, champ par champ (plan PR-07v § 4.6.3, § 7.8 ; `03` § 7.3 ; PR07v-D23, D43, DV-07v-3 A, DV-07v-5 B) :
 * CONFLIT-T (chaque combinaison de `L`, `A`, `W`, des données, du genre, de la table, d'un événement et de `retires`
 * contre la table du journal du plan § 23.1.0, transcrite en motifs ; une seule ligne s'applique), puis chaque ligne
 * jouée avec son verdict écrit en dur (F6), puis `jugerPublication` sur des lots entiers (les événements lus par
 * `lireEnSequence`, l'ordre de `differences`). Tout est pur : ni dossier, ni site, ni données de travail.
 */
import { describe, expect, it } from 'vitest';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import type { Evenement } from '../../src/lib/catalog/evenements.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { ErreurConflit, jugerEntite, jugerPublication } from '../../src/publieur/conflit.ts';
import type { EntreeEntite, Verdict } from '../../src/publieur/conflit.ts';

type Json = Record<string, unknown>;
const vide = (): Lignes => ({ sources: [], episodes: [], oeuvres: [], liens: [], citations: [], redirections: [] });
const avec = (l: Partial<Lignes>): Lignes => ({ ...vide(), ...l });
const ent = (e: Partial<EntreeEntite>): EntreeEntite => ({ genre: 'conflit', table: 'episodes', cle: 'g1', donnees: true, sortParEvenement: false, retire: false, ...e });

describe('CONFLIT-T : la table du conflit (§ 4.6.3 ; journal § 23.1.0)', () => {
  type VarW = 'absente' | 'egale-L' | 'melee' | 'egale-A' | 'autre';
  interface Combi { L: boolean; A: boolean; W: VarW; D: boolean; genre: 'conflit-retraits' | 'conflit'; table: 'liens' | 'episodes'; evt: boolean; retire: boolean }
  // Les motifs : la table du journal § 23.1.0, ligne par ligne (la transcription du plan § 4.6.3), et `marquer` attendu.
  const nonI2 = (c: Combi): boolean => c.W === 'absente' || c.D;
  const lienPoste = (c: Combi): boolean => c.table === 'liens' && c.genre === 'conflit-retraits';
  const marque = (c: Combi): boolean => c.table === 'episodes' && !c.retire;
  const MOTIFS: [string, (c: Combi) => boolean, ((c: Combi) => boolean)?][] = [
    ['I1', (c) => !c.L && !c.A],
    ['I2', (c) => (c.L || c.A) && c.W !== 'absente' && !c.D],
    ['C5a', (c) => c.L && !c.A && c.evt && nonI2(c)],
    ['C5c', (c) => c.L && !c.A && !c.evt && lienPoste(c) && c.W === 'egale-L' && c.D],
    ['C5d', (c) => c.L && !c.A && !c.evt && lienPoste(c) && c.W === 'autre' && c.D],
    ['C5e', (c) => c.L && !c.A && !c.evt && lienPoste(c) && c.W === 'absente'],
    ['C5b', (c) => c.L && !c.A && !c.evt && !lienPoste(c) && nonI2(c)],
    ['C1', (c) => c.L && c.A && ['egale-L', 'melee', 'egale-A'].includes(c.W) && c.D, () => false],
    ['C2', (c) => c.L && c.A && c.W === 'autre' && c.D],
    ['C3', (c) => c.L && c.A && c.W === 'absente' && c.D, () => false],
    ['C4', (c) => c.L && c.A && c.W === 'absente' && !c.D, marque],
    ['C6', (c) => !c.L && c.A && c.W === 'egale-A' && c.D],
    ['C7', (c) => !c.L && c.A && c.W === 'autre' && c.D],
    ['C8', (c) => !c.L && c.A && c.W === 'absente' && c.D, marque],
    ['C9', (c) => !c.L && c.A && c.W === 'absente' && !c.D, marque],
  ];
  const lignesW = (L: boolean, A: boolean): VarW[] => (L && A ? ['absente', 'egale-L', 'melee', 'egale-A', 'autre'] : L ? ['absente', 'egale-L', 'autre'] : A ? ['absente', 'egale-A', 'autre'] : ['absente', 'autre']);
  const combis: Combi[] = [];
  for (const L of [true, false]) for (const A of [true, false]) for (const W of lignesW(L, A)) for (const D of [true, false])
    for (const genre of ['conflit-retraits', 'conflit'] as const) for (const table of ['liens', 'episodes'] as const) for (const evt of [true, false]) for (const retire of [true, false])
      combis.push({ L, A, W, D, genre, table, evt, retire });

  function entree(c: Combi): EntreeEntite {
    const k = c.table === 'liens' ? 'id' : 'guid';
    const l: Json = { [k]: 'x1', titre: 'l', note: 1 };
    const a: Json = { [k]: 'x1', titre: 'a', note: 2 };
    const w: Record<VarW, Json | undefined> = {
      absente: undefined, 'egale-L': { ...l }, melee: { [k]: 'x1', titre: 'l', note: 2 }, 'egale-A': { ...a },
      autre: { [k]: 'x1', titre: 'w', note: c.A ? 2 : c.L ? 1 : 0 },
    };
    return { genre: c.genre, table: c.table, cle: 'x1', L: c.L ? l : undefined, A: c.A ? a : undefined, W: w[c.W], donnees: c.D, sortParEvenement: c.evt, retire: c.retire };
  }

  it('chaque combinaison (416) a une seule ligne, et le verdict de cette ligne', () => {
    const ecarts: string[] = [];
    for (const c of combis) {
      const motifs = MOTIFS.filter(([, m]) => m(c));
      if (motifs.length !== 1) {
        ecarts.push(`${JSON.stringify(c)} : ${motifs.length} lignes (${motifs.map((m) => m[0]).join(', ')})`);
        continue;
      }
      const [ligne, , marquer] = motifs[0];
      const v = jugerEntite(entree(c)) as Verdict & { marquer?: boolean };
      if (v.ligne !== ligne) ecarts.push(`${JSON.stringify(c)} : ${v.ligne} au lieu de ${ligne}`);
      else if (marquer !== undefined && v.marquer !== marquer(c)) ecarts.push(`${JSON.stringify(c)} : marquer ${String(v.marquer)}`);
    }
    expect(ecarts).toEqual([]);
    // 13 couples (L, A, W) : 5 quand L et A sont là, 3 avec L seule, 3 avec A seule, 2 sans elles ; × 2⁵.
    expect(combis.length).toBe(416);
  });

  it('un retour n’entre pas dans la table : ErreurConflit (DV-07v-4 A, F4)', () => {
    expect(() => jugerEntite(ent({ genre: 'retour', L: { guid: 'g1', titre: 'l' }, A: { guid: 'g1', titre: 'a' } }))).toThrow(ErreurConflit);
    expect(() => jugerEntite(ent({ genre: 'retour', L: { guid: 'g1', titre: 'l' }, A: { guid: 'g1', titre: 'a' } }))).toThrow('un retour n’entre pas dans la table du conflit (DV-07v-4 A)');
  });
});

describe('le conflit, ligne par ligne, verdicts écrits en dur (§ 4.6.3)', () => {
  const L1 = { guid: 'g1', titre: 'l', note: 1, local: 'x' };
  const A1 = { guid: 'g1', titre: 'a', note: 2, local: 'x' };

  it('C1 : un champ importé, un champ déjà fait ; un champ que p ne change pas, modifié sur venus, n’est pas regardé (V2-02)', () => {
    expect(jugerEntite(ent({ L: L1, A: A1, W: { guid: 'g1', titre: 'l', note: 2, local: 'venus' } }))).toEqual({
      table: 'episodes', cle: 'g1', ligne: 'C1', quoi: 'importer', champs: [{ champ: 'titre', avant: 'l', apres: 'a' }], dejaFaits: ['note'], marquer: false,
    });
  });

  it('C1 : un champ qui naît et un champ qui disparaît, l’avant ou l’après absent ; les champs triés', () => {
    const v = jugerEntite(ent({ L: { guid: 'g1', zeta: 1, ancien: true }, A: { guid: 'g1', zeta: 1, neuf: [1, 2] }, W: { guid: 'g1', zeta: 1, ancien: true } }));
    // toStrictEqual : un `avant: undefined` présent n'est pas un avant absent (la forme du plan d'import, D185).
    expect(v).toStrictEqual({ table: 'episodes', cle: 'g1', ligne: 'C1', quoi: 'importer', champs: [{ champ: 'ancien', avant: true }, { champ: 'neuf', apres: [1, 2] }], dejaFaits: [], marquer: false });
  });

  it('C1 : une valeur égale par son JSON canonique, pas par la référence (un objet recopié)', () => {
    const v = jugerEntite(ent({ L: { guid: 'g1', o: { b: 1, a: 2 } }, A: { guid: 'g1', o: { a: 3 } }, W: { guid: 'g1', o: { a: 2, b: 1 } } }));
    expect(v).toMatchObject({ ligne: 'C1', champs: [{ champ: 'o', avant: { b: 1, a: 2 }, apres: { a: 3 } }] });
  });

  it('C2 : un champ changé par p, autre sur venus : conflit sur ce seul champ', () => {
    expect(jugerEntite(ent({ L: L1, A: A1, W: { guid: 'g1', titre: 'venus', note: 1, local: 'autre' } }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C2', quoi: 'conflit', champs: ['titre'] });
  });

  it('C3 : présente dans les données, absente de W : les champs changés, avant L ; jamais marquée, même hors de retires', () => {
    expect(jugerEntite(ent({ L: L1, A: A1, retire: false }))).toEqual({
      table: 'episodes', cle: 'g1', ligne: 'C3', quoi: 'importer', champs: [{ champ: 'note', avant: 1, apres: 2 }, { champ: 'titre', avant: 'l', apres: 'a' }], dejaFaits: [], marquer: false,
    });
  });

  it('C4 et C9 : absente des données : créée depuis A ; un épisode marqué sauf s’il est dans retires (DV-07v-3 A, V2-01)', () => {
    expect(jugerEntite(ent({ L: L1, A: A1, donnees: false }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C4', quoi: 'creer', creer: A1, marquer: true });
    expect(jugerEntite(ent({ A: A1, donnees: false, retire: true }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C9', quoi: 'creer', creer: A1, marquer: false });
    expect(jugerEntite(ent({ table: 'citations', cle: 'c1', A: { id: 'c1', t: 1 }, donnees: false }))).toEqual({ table: 'citations', cle: 'c1', ligne: 'C9', quoi: 'creer', creer: { id: 'c1', t: 1 }, marquer: false });
  });

  it('C8 : chaque champ de A, l’avant « actuel », la clé exclue ; un épisode marqué sauf s’il est dans retires', () => {
    expect(jugerEntite(ent({ A: { guid: 'g1', titre: 'a', note: 2 } }))).toEqual({
      table: 'episodes', cle: 'g1', ligne: 'C8', quoi: 'importer', champs: [{ champ: 'note', apres: 2, avantActuel: true }, { champ: 'titre', apres: 'a', avantActuel: true }], dejaFaits: [], marquer: true,
    });
    expect(jugerEntite(ent({ A: { guid: 'g1', titre: 'a' }, retire: true }))).toMatchObject({ ligne: 'C8', marquer: false });
  });

  it('C6 et C7 : W égale à A, rien ; autre sur un champ, conflit nommé', () => {
    expect(jugerEntite(ent({ A: A1, W: { ...A1 } }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C6', quoi: 'rien' });
    expect(jugerEntite(ent({ A: A1, W: { ...A1, local: 'y', venus: 1 } }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C7', quoi: 'conflit', champs: ['local', 'venus'] });
  });

  it('C5a : un événement la fait sortir : aucun champ, quel que soit W', () => {
    expect(jugerEntite(ent({ L: L1, W: { ...L1, titre: 'venus' }, sortParEvenement: true }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C5a', quoi: 'evenement' });
  });

  it('C5b : sans événement : rien ne se retire ; « hors de corriger » pour un lot du poste seulement', () => {
    expect(jugerEntite(ent({ L: L1, W: L1 }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'C5b', quoi: 'sans-effet', horsCorriger: false });
    expect(jugerEntite(ent({ genre: 'conflit-retraits', table: 'citations', cle: 'c1', L: { id: 'c1' } }))).toEqual({ table: 'citations', cle: 'c1', ligne: 'C5b', quoi: 'sans-effet', horsCorriger: true });
  });

  it('C5b : un lien retiré par un lot de venus (J4 bis) ne se retire pas des données (DV-07v-5 B ne vaut que pour le poste)', () => {
    const lien = { id: 'k1', oeuvreId: 'o1', liste: 'lien', url: 'https://a.example/', rang: 0 };
    expect(jugerEntite(ent({ genre: 'conflit', table: 'liens', cle: 'k1', L: lien, W: lien }))).toEqual({ table: 'liens', cle: 'k1', ligne: 'C5b', quoi: 'sans-effet', horsCorriger: false });
  });

  it('C5c, C5d, C5e : un lien retiré par un lot du poste (DV-07v-5 B)', () => {
    const lien = { id: 'k1', oeuvreId: 'o1', liste: 'lien', url: 'https://a.example/', rang: 0 };
    const poste = { genre: 'conflit-retraits' as const, table: 'liens' as Table, cle: 'k1', L: lien };
    expect(jugerEntite(ent({ ...poste, W: { ...lien } }))).toEqual({ table: 'liens', cle: 'k1', ligne: 'C5c', quoi: 'retirer-lien', avant: lien });
    expect(jugerEntite(ent({ ...poste, W: { ...lien, rang: 1 } }))).toEqual({ table: 'liens', cle: 'k1', ligne: 'C5d', quoi: 'conflit', champs: ['rang'] });
    expect(jugerEntite(ent({ ...poste, donnees: false }))).toEqual({ table: 'liens', cle: 'k1', ligne: 'C5e', quoi: 'retirer-lien', avant: lien });
  });

  it('I1 et I2 : les impossibles rendent la raison (F4)', () => {
    expect(jugerEntite(ent({}))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'I1', quoi: 'impossible', raison: 'episodes g1 : non touchée par la publication (L et A égales ou absentes)' });
    expect(jugerEntite(ent({ L: L1, A: { ...L1 } }))).toMatchObject({ ligne: 'I1' });
    expect(jugerEntite(ent({ L: L1, A: A1, W: L1, donnees: false }))).toEqual({ table: 'episodes', cle: 'g1', ligne: 'I2', quoi: 'impossible', raison: 'episodes g1 : dans la projection W, absente des données de travail' });
  });
});

describe('SIG-D8 : le ⚠️ d’une œuvre, calculé depuis la liste, ne décide de rien (PR-SIGNALEMENTS § 4.4)', () => {
  const F = (situation: string): Json => ({ situation, source: 'https://exemple.fr/s', severity: 'accusation' });
  const oe = (plus: Json = {}): Json => ({ id: 'o1', title: 'T', ...plus });
  const cas = (e: Partial<EntreeEntite>): Verdict => jugerEntite(ent({ table: 'oeuvres', cle: 'o1', ...e }));
  const rien = { table: 'oeuvres', cle: 'o1', ligne: 'C11', quoi: 'rien' };
  const SEULS: [string, Json, Json][] = [
    ['posé', oe(), oe({ creatorFlag: F('un') })],
    ['changé', oe({ creatorFlag: F('un') }), oe({ creatorFlag: F('deux') })],
    ['retiré', oe({ creatorFlag: F('un') }), oe()],
  ];

  it.each(SEULS)('%s seul : C11, rien à importer, quel que soit le ⚠️ que venus calcule', (_nom, L, A) => {
    for (const W of [L, A, oe({ creatorFlag: F('trois') }), oe(), oe({ title: 'venus' })]) expect(cas({ L, A, W })).toEqual(rien);
    expect(cas({ L, A })).toEqual(rien); // dans les données, non projetée
    expect(cas({ L, A, donnees: false })).toEqual(rien); // absente : pas recréée pour un ⚠️
    expect(cas({ L, A, donnees: false, retireeEnAttente: true })).toEqual(rien);
  });

  const L = oe();
  const A = oe({ title: 'A', creatorFlag: F('un') });
  const noté = { champ: 'creatorFlag', apres: F('un') };
  const titre = { champ: 'title', avant: 'T', apres: 'A' };

  it('avec un autre champ changé : C1 sans conflit sur le ⚠️ ; le plan le note, quelle que soit la liste de venus', () => {
    for (const creatorFlag of [undefined, F('un'), F('venus')]) {
      expect(cas({ L, A, W: oe(creatorFlag === undefined ? {} : { creatorFlag }) })).toMatchObject({ ligne: 'C1', champs: [noté, titre], dejaFaits: [] });
    }
    expect(cas({ L, A, W: oe({ title: 'A' }) })).toMatchObject({ ligne: 'C1', champs: [noté], dejaFaits: ['title'] });
  });

  it('avec un autre champ changé : C3, C4, C10 et I2 comme sans lui', () => {
    expect(cas({ L, A })).toMatchObject({ ligne: 'C3', champs: [noté, titre] });
    expect(cas({ L, A, donnees: false })).toMatchObject({ ligne: 'C4', creer: A });
    expect(cas({ L, A, donnees: false, retireeEnAttente: true })).toMatchObject({ ligne: 'C10' });
    expect(cas({ L, A: oe({ creatorFlag: F('un') }), W: L, donnees: false })).toMatchObject({ ligne: 'I2' });
  });

  it('un autre champ autre sur venus reste un conflit, nommé seul : C2 et C7', () => {
    const W = oe({ title: 'venus', creatorFlag: F('venus') });
    expect(cas({ L, A, W })).toMatchObject({ ligne: 'C2', champs: ['title'] });
    expect(cas({ A, W })).toMatchObject({ ligne: 'C7', champs: ['title'] });
  });

  it('une œuvre signalée que la publication retire (hors de la table du § 4.4) : C5 comme sans ⚠️', () => {
    const signalee = oe({ creatorFlag: F('un') });
    expect(cas({ L: signalee, W: signalee })).toMatchObject({ ligne: 'C5b' });
    expect(cas({ L: signalee, W: signalee, sortParEvenement: true })).toMatchObject({ ligne: 'C5a' });
  });

  it('une œuvre créée par la publication : C6 si venus l’a au ⚠️ près, C8 ou C9 avec lui au plan', () => {
    expect(cas({ A, W: oe({ title: 'A' }) })).toMatchObject({ ligne: 'C6' });
    expect(cas({ A, W: oe({ title: 'A', creatorFlag: F('venus') }) })).toMatchObject({ ligne: 'C6' });
    expect(cas({ A })).toMatchObject({ ligne: 'C8', champs: [{ champ: 'creatorFlag', apres: F('un') }, { champ: 'title', apres: 'A' }] });
    expect(cas({ A, donnees: false })).toMatchObject({ ligne: 'C9', creer: A });
  });
});

describe('jugerPublication : une publication entière (§ 4.6.3, § 4.6.4 étape 1)', () => {
  const ep = (guid: string, titre = 't'): Json => ({ guid, titre });
  const oe = (id: string, titre = 't'): Json => ({ id, titre });
  const ci = (id: string, episodeGuid: string): Json => ({ id, episodeGuid });
  const li = (id: string, rang = 0): Json => ({ id, oeuvreId: 'o3', liste: 'lien', url: `https://${id}.example/`, rang });
  const tout = (): ((t: Table, c: string) => boolean) => () => true;

  it('un lot de venus : les sorties par événement (retirerEpisode, supprimer, fusionner), les lignes sorties sans événement, un champ importé', () => {
    const L = avec({ episodes: [ep('g1'), ep('g2')], oeuvres: [oe('o1'), oe('o2'), oe('o3', 'l')], citations: [ci('c1', 'g1')], liens: [li('k1')] });
    const A = avec({ episodes: [ep('g2')], oeuvres: [oe('o3', 'a')], redirections: [{ de: 'o2', vers: 'o3' }] });
    const evenements: Evenement[] = [{ rang: 0, type: 'retirerEpisode', guid: 'g1' }, { rang: 1, type: 'supprimer', id: 'o1' }, { rang: 2, type: 'fusionner', id: 'o2', vers: 'o3' }];
    const presentes: string[] = [];
    const j = jugerPublication({ genre: 'conflit', depart: L, arrivee: A, evenements, W: L, retires: new Set(), presente: (t, c) => (presentes.push(`${t} ${c}`), t !== 'redirections') });
    expect(j.verdicts.map((v) => `${v.table} ${v.cle} ${v.ligne}`)).toEqual(['episodes g1 C5a', 'oeuvres o1 C5a', 'oeuvres o2 C5a', 'oeuvres o3 C1', 'liens k1 C5b', 'citations c1 C5b', 'redirections o2 C9']);
    expect(j.verdicts[3]).toMatchObject({ champs: [{ champ: 'titre', avant: 'l', apres: 'a' }] });
    expect(j.conflits).toEqual([]);
    expect(j.impossibles).toEqual([]);
    expect(presentes).toHaveLength(7);
  });

  it('un événement qui ne la fait pas sortir (retirée puis rétablie) : C5b, pas C5a', () => {
    const j = jugerPublication({ genre: 'conflit', depart: avec({ episodes: [ep('g1')] }), arrivee: vide(), evenements: [{ rang: 0, type: 'retirerEpisode', guid: 'g1' }, { rang: 1, type: 'retablirEpisode', guid: 'g1' }], W: vide(), retires: new Set(), presente: tout() });
    expect(j.verdicts).toEqual([{ table: 'episodes', cle: 'g1', ligne: 'C5b', quoi: 'sans-effet', horsCorriger: false }]);
  });

  it('R-18 (PR-IMPORT, B3) : une œuvre retirée ici en attente d’envoi, absente des données : C10, sans écriture ; présente : C8, comme avant ; un épisode de même clé ne lit pas la règle', () => {
    const j = jugerPublication({
      genre: 'conflit', depart: avec({ oeuvres: [oe('x', 'l')] }), arrivee: avec({ episodes: [ep('z')], oeuvres: [oe('x', 'a'), oe('y'), oe('z')] }), evenements: [], W: vide(), retires: new Set(),
      presente: (t, c) => t === 'oeuvres' && c === 'y', retireesEnAttente: new Map<string, string | null>([['x', null], ['y', null], ['z', 'a']]),
    });
    expect(j.verdicts).toEqual([
      { table: 'episodes', cle: 'z', ligne: 'C9', quoi: 'creer', creer: { guid: 'z', titre: 't' }, marquer: true },
      { table: 'oeuvres', cle: 'x', ligne: 'C10', quoi: 'rien' },
      { table: 'oeuvres', cle: 'y', ligne: 'C8', quoi: 'importer', champs: [{ champ: 'titre', apres: 't', avantActuel: true }], dejaFaits: [], marquer: false },
      { table: 'oeuvres', cle: 'z', ligne: 'C10', quoi: 'rien' },
    ]);
  });

  it('T1-B4 (PR-IMPORT) : le lien d’une œuvre retirée en attente : C10 ; sa citation : créée vers le bout de la chaîne de fusions, ou C10 si elle est supprimée ; les autres œuvres comme avant', () => {
    const j = jugerPublication({
      genre: 'conflit', depart: vide(), arrivee: avec({
        liens: [{ id: 'k1', oeuvreId: 'z' }, { id: 'k2', oeuvreId: 'y' }],
        citations: [{ id: 'c1', itemId: 'z' }, { id: 'c2', itemId: 's' }, { id: 'c3', itemId: 'y' }, { id: 'c4', itemId: 'f' }],
      }), evenements: [], W: vide(), retires: new Set(), presente: () => false,
      // z fusionnée vers a ; f fusionnée vers z, elle-même fusionnée vers a (le bout est déjà résolu) ; s supprimée.
      retireesEnAttente: new Map<string, string | null>([['z', 'a'], ['f', 'a'], ['s', null]]),
    });
    expect(j.verdicts).toEqual([
      { table: 'liens', cle: 'k1', ligne: 'C10', quoi: 'rien' },
      { table: 'liens', cle: 'k2', ligne: 'C9', quoi: 'creer', creer: { id: 'k2', oeuvreId: 'y' }, marquer: false },
      { table: 'citations', cle: 'c1', ligne: 'C9', quoi: 'creer', creer: { id: 'c1', itemId: 'a' }, marquer: false },
      { table: 'citations', cle: 'c2', ligne: 'C10', quoi: 'rien' },
      { table: 'citations', cle: 'c3', ligne: 'C9', quoi: 'creer', creer: { id: 'c3', itemId: 'y' }, marquer: false },
      { table: 'citations', cle: 'c4', ligne: 'C9', quoi: 'creer', creer: { id: 'c4', itemId: 'a' }, marquer: false },
    ]);
    expect(j.impossibles).toEqual([]);
  });

  it('T1-B4 (PR-IMPORT) : une citation déjà publiée (dans L), absente des données, qui cite une œuvre fusionnée en attente : C4, recréée vers le bout de la chaîne', () => {
    const j = jugerPublication({
      genre: 'conflit', depart: avec({ citations: [{ id: 'c5', itemId: 'z' }] }), arrivee: avec({ citations: [{ id: 'c5', itemId: 'z', t: 2 }] }),
      evenements: [], W: vide(), retires: new Set(), presente: () => false, retireesEnAttente: new Map<string, string | null>([['z', 'a']]),
    });
    expect(j.verdicts).toEqual([{ table: 'citations', cle: 'c5', ligne: 'C4', quoi: 'creer', creer: { id: 'c5', itemId: 'a', t: 2 }, marquer: false }]);
  });

  it('une scission ne fait pas sortir l’œuvre scindée : C5b', () => {
    const j = jugerPublication({ genre: 'conflit', depart: avec({ oeuvres: [oe('o1')] }), arrivee: vide(), evenements: [{ rang: 0, type: 'scinder', id: 'o1', depuis: 'o9' }], W: vide(), retires: new Set(), presente: tout() });
    expect(j.verdicts.map((v) => v.ligne)).toEqual(['C5b']);
  });

  it('un lot du poste : un lien retiré, un lien modifié sur venus et retiré, une citation retirée, un champ en conflit ; les conflits à part', () => {
    const L = avec({ episodes: [ep('g1', 'l')], liens: [li('k1'), li('k2'), li('k3', 2)], citations: [ci('c1', 'g1')] });
    const A = avec({ episodes: [ep('g1', 'a')], liens: [li('k3', 2)] });
    const W = avec({ episodes: [ep('g1', 'venus')], liens: [li('k1'), li('k2', 5), li('k3', 2)], citations: [ci('c1', 'g1')] });
    const j = jugerPublication({ genre: 'conflit-retraits', depart: L, arrivee: A, evenements: [], W, retires: new Set(), presente: tout() });
    expect(j.verdicts.map((v) => `${v.cle} ${v.ligne}`)).toEqual(['g1 C2', 'k1 C5c', 'k2 C5d', 'c1 C5b']);
    expect(j.conflits).toEqual([
      { table: 'episodes', cle: 'g1', ligne: 'C2', quoi: 'conflit', champs: ['titre'] },
      { table: 'liens', cle: 'k2', ligne: 'C5d', quoi: 'conflit', champs: ['rang'] },
    ]);
    expect(j.verdicts[3]).toMatchObject({ horsCorriger: true });
  });

  it('R-17 (PR07v-D192) : le rang d’un lien se compare comme un autre champ : un lien ajouté sur venus plus haut décale le rang d’un lien que le poste retire (C5d) et d’un lien dont le poste change le rang (C2)', () => {
    const L = avec({ liens: [li('k1', 0), li('k2', 1)] });
    const A = avec({ liens: [li('k2', 0)] }); // le poste retire k1 et fait remonter k2
    const W = avec({ liens: [li('k0', 0), li('k1', 1), li('k2', 2)] }); // venus a ajouté k0 en tête, sans le publier
    const j = jugerPublication({ genre: 'conflit-retraits', depart: L, arrivee: A, evenements: [], W, retires: new Set(), presente: tout() });
    expect(j.conflits).toEqual([
      { table: 'liens', cle: 'k1', ligne: 'C5d', quoi: 'conflit', champs: ['rang'] },
      { table: 'liens', cle: 'k2', ligne: 'C2', quoi: 'conflit', champs: ['rang'] },
    ]);
  });

  it('un épisode retiré que la publication rétablit (L sans lui) : C8, jamais marqué ; un autre, hors de retires : marqué', () => {
    const j = jugerPublication({ genre: 'conflit', depart: vide(), arrivee: avec({ episodes: [ep('g1'), ep('g2')] }), evenements: [], W: vide(), retires: new Set(['g1']), presente: tout() });
    expect(j.verdicts.map((v) => [v.cle, v.ligne, (v as { marquer?: boolean }).marquer])).toEqual([['g1', 'C8', false], ['g2', 'C8', true]]);
  });

  it('une entité projetée sans données : impossible, rendue à part', () => {
    const j = jugerPublication({ genre: 'conflit', depart: avec({ episodes: [ep('g1', 'l')] }), arrivee: avec({ episodes: [ep('g1', 'a')] }), evenements: [], W: avec({ episodes: [ep('g1', 'l')] }), retires: new Set(), presente: () => false });
    expect(j.impossibles).toEqual([{ table: 'episodes', cle: 'g1', ligne: 'I2', quoi: 'impossible', raison: 'episodes g1 : dans la projection W, absente des données de travail' }]);
    expect(j.conflits).toEqual([]);
  });

  it('rien de touché : aucun verdict', () => {
    const L = avec({ episodes: [ep('g1')] });
    expect(jugerPublication({ genre: 'conflit', depart: L, arrivee: avec({ episodes: [ep('g1')] }), evenements: [], W: L, retires: new Set(), presente: tout() })).toEqual({ verdicts: [], conflits: [], impossibles: [] });
  });

  it('un retour lève, même sans entité touchée (DV-07v-4 A, F4)', () => {
    expect(() => jugerPublication({ genre: 'retour', depart: vide(), arrivee: vide(), evenements: [], W: vide(), retires: new Set(), presente: tout() })).toThrow(ErreurConflit);
  });
});
