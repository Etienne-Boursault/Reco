/**
 * T-JOURNAL (plan PR-07b-R § 3.1 ; PR07bR-D1, constat C-1, 23/11) : `etatDuJournal`, la seule règle qui dit si le journal
 * des épisodes a bougé depuis la préparation, jouée sur sa table (J1 à J7), puis ce que la vue en montre (`journal`, la
 * phrase A de `enTete.enAttente`). Mutation citée par la PR (F6) : `n !== r` remplacé par `n > r` laisse passer un journal
 * raccourci ; la vue qui ne retire pas les rangs caducs dit la phrase A sur une ligne caduque (L-4). Attendus écrits en dur.
 * J1b, J1c (PR07bR-1.1a-a, 23/11) : une marque illisible n'arrête que ce qui s'en sert pour partir, un lot ou un retour.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { etatDuJournal } from '../../src/publieur/retraits.ts';
import { vuePreparation } from '../../src/publieur/vuePreparation.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { completLibre } from '../catalog/lignesFixture.ts';
import { deposerPreparation } from './aidesEnvoi.ts';

type Json = Record<string, unknown>;
const LE = '2026-11-17T12:00:00.000Z';
const RETRAIT = (guid: string): Json => ({ type: 'retirerEpisode', guid, motif: 'm', le: LE });
const RETABLI = (guid: string): Json => ({ type: 'retablirEpisode', guid, le: LE });
const B_E5 = 'rétablissement de e5 en attente (rang 1) : sans objet après le retour n° 43, il ne sera pas envoyé (ligne caduque écrite à sa confirmation)';
const A_UN = 'ce renvoi complet ne porte pas ce retrait ou ce rétablissement en attente : il partira avec le prochain lot publié';
const A_DEUX = 'ce renvoi complet ne porte pas ces 2 retraits ou rétablissements en attente : ils partiront avec le prochain lot publié';

let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'journal-episodes-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const ecrireJournal = (lignes: Json[], fin = ''): void => writeFileSync(chemins(d).episodes, `${lignes.map((l) => `${JSON.stringify(l)}\n`).join('')}${fin}`);
const marquer = (episodes: number): void => writeFileSync(chemins(d).publies, `${JSON.stringify({ envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', numero: 42, episodes, identifiants: 0 })}\n`);
const prep = (type: 'lot' | 'complet', r: number, motif: string = type === 'lot' ? 'publication' : 'premiere') => ({ type, motif, rangs: { episodes: r } });
const MARQUE_ILLISIBLE = 'evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma';
const PHRASE_MARQUE = 'la marque (evenements-publies.jsonl) est illisible : ce qui reste en attente est inconnu, et ce renvoi complet ne le porte pas';
const abimerLaMarque = (): void => writeFileSync(chemins(d).publies, '{pas du json}\n');

describe('T-JOURNAL : etatDuJournal, sa table', () => {
  it.each([
    ['J2 : lot, journal plus long', 'lot', 2, 1, undefined, true],
    ['J2 : lot, journal raccourci (mutation : > au lieu de !==)', 'lot', 1, 2, undefined, true],
    ['J2 : lot, n ≠ r, même si n = vu', 'lot', 2, 1, 2, true],
    ['J3 : lot, n = r, n ≠ vu', 'lot', 2, 2, 1, true],
    ['J4 : lot, n = r = vu', 'lot', 2, 2, 2, false],
    ['J4 : lot, n = r, sans vu (approuver, secours)', 'lot', 2, 2, undefined, false],
    ['J5 : complet, n ≠ vu', 'complet', 2, 0, 1, true],
    ['J6 : complet, n = vu, ses rangs valent 0', 'complet', 2, 0, 2, false],
    ['complet sans vu : jamais, ses rangs valent 0', 'complet', 2, 0, undefined, false],
    ['J7 : complet, journal vide', 'complet', 0, 0, 0, false],
  ] as const)('%s', (_nom, type, n, r, vu, bouge) => {
    ecrireJournal(Array.from({ length: n }, (_, i) => RETRAIT(`e${i + 1}`)));
    expect(etatDuJournal(d, prep(type, r), vu)).toEqual({ lignes: n, bouge, attente: Array.from({ length: n }, (_, i) => i) });
  });

  it('J1 : un journal illisible arrête, il ne se lit jamais comme vide', () => {
    ecrireJournal([], '{pas du json}\n');
    expect(() => etatDuJournal(d, prep('lot', 0))).toThrow(new ErreurDossier('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma'));
  });

  it('une dernière ligne coupée ne compte pas : le retrait n’est pas confirmé', () => {
    ecrireJournal([RETRAIT('e1')], '{"type":"retirerEpi');
    expect(etatDuJournal(d, prep('lot', 1))).toEqual({ lignes: 1, bouge: false, attente: [0] });
  });

  it('l’attente saute ce que la marque couvre, les lignes caduques et celles qu’elles nomment ; n compte tout le journal', () => {
    ecrireJournal([RETRAIT('e1'), RETABLI('e2'), { type: 'caduque', guid: 'e2', rang: 1, motif: 'm', le: LE, renouvele: 43 }, RETRAIT('e3')]);
    marquer(1);
    expect(etatDuJournal(d, prep('lot', 4))).toEqual({ lignes: 4, bouge: false, attente: [3] });
  });

  it('J1 l’emporte sur J1c : journal et marque illisibles, un complet s’arrête sur le journal', () => {
    ecrireJournal([], '{pas du json}\n');
    abimerLaMarque();
    expect(() => etatDuJournal(d, prep('complet', 0))).toThrow(new ErreurDossier('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma'));
  });

  it.each([['un lot', 'lot', 'publication'], ['un retour, dont le renouvellement lit la marque', 'complet', 'retour']] as const)('J1b : marque illisible, %s : arrêt qui nomme le fichier', (_nom, type, motif) => {
    ecrireJournal([RETRAIT('e1')]);
    abimerLaMarque();
    expect(() => etatDuJournal(d, prep(type, 1, motif))).toThrow(new ErreurDossier(MARQUE_ILLISIBLE));
  });

  it('J1c ne couvre pas une panne du disque : un complet la voit remonter, jamais une attente inconnue (F4)', () => {
    ecrireJournal([RETRAIT('e1')]);
    mkdirSync(chemins(d).publies);
    expect(() => etatDuJournal(d, prep('complet', 0))).toThrow(/EISDIR/);
  });

  it.each(['premiere', 'migration'])('J1c : marque illisible, complet %s : n et bouge jugés, l’attente inconnue', (motif) => {
    ecrireJournal([RETRAIT('e1')]);
    abimerLaMarque();
    expect(etatDuJournal(d, prep('complet', 0, motif), 1)).toEqual({ lignes: 1, bouge: false, attente: null });
    expect(etatDuJournal(d, prep('complet', 0, motif), 2)).toEqual({ lignes: 1, bouge: true, attente: null });
  });
});

describe('T-JOURNAL : ce que la vue en montre', () => {
  /** Un retour n° 43 qui fait revenir e5 (retiré), le journal `lignes`, la marque à `marque`. */
  function retour(lignes: Json[], marque = 0): string {
    writeFileSync(chemins(d).retraits, `{"episodes":{"e5":{"etat":"retire","le":"${LE}","motif":"m"}},"jusqua":${marque},"source":"un","v":1}\n`);
    ecrireJournal(lignes);
    if (marque > 0) marquer(marque);
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(42), ecrireExport(L(0)).compresse);
    return deposerPreparation(d, completLibre(L(1), 'retour', point(42, L(0)), 43) as unknown as Json, L(1));
  }
  const vue = (nom: string) => vuePreparation(d, nom, 'un', () => Date.parse(LE));

  it('J7 : un complet sans rien en attente : aucune phrase', () => {
    const v = vue(retour([]));
    expect(v.journal).toEqual({ lignes: 0, bouge: false, partiront: 0, caducs: 0 });
    expect(v.enTete.enAttente).toEqual([]);
  });

  it('J6a : un retrait en attente que le complet ne porte pas : la phrase A, au singulier', () => {
    const v = vue(retour([RETRAIT('e2')]));
    expect(v.journal).toEqual({ lignes: 1, bouge: false, partiront: 1, caducs: 0 });
    expect(v.enTete.enAttente).toEqual([A_UN]);
  });

  it('J6a : deux lignes en attente : la phrase A, au pluriel, avec leur nombre', () => {
    const v = vue(retour([RETRAIT('e2'), RETRAIT('e3')]));
    expect(v.journal).toEqual({ lignes: 2, bouge: false, partiront: 2, caducs: 0 });
    expect(v.enTete.enAttente).toEqual([A_DEUX]);
  });

  it('J6b (L-4) : le rétablissement d’un épisode qui revient devient caduc : la phrase B seule, jamais A sur la même ligne', () => {
    const v = vue(retour([RETRAIT('e5'), RETABLI('e5')], 1));
    expect(v.journal).toEqual({ lignes: 2, bouge: false, partiront: 0, caducs: 1 });
    expect(v.enTete.enAttente).toEqual([]);
    expect(v.enTete.renouvellement).toEqual([B_E5]);
  });

  it('J6c (L-4) : une ligne caduque et une qui partira : A pour celle-ci, B pour celle-là', () => {
    const v = vue(retour([RETRAIT('e5'), RETABLI('e5'), RETRAIT('e2')], 1));
    expect(v.journal).toEqual({ lignes: 3, bouge: false, partiront: 1, caducs: 1 });
    expect(v.enTete.enAttente).toEqual([A_UN]);
    expect(v.enTete.renouvellement).toEqual([B_E5]);
  });

  /** Un lot du n° 41, préparé quand le journal avait `r` lignes. */
  function lotA(r: number): string {
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
    return deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1), { episodes: r, identifiants: 0 });
  }

  it('J4 : un lot au journal inchangé : rien ne bouge ; ses lignes sont dans le lot, aucune phrase A', () => {
    ecrireJournal([RETRAIT('e2')]);
    const v = vue(lotA(1));
    expect(v.journal).toEqual({ lignes: 1, bouge: false, partiront: 1, caducs: 0 });
    expect(v.enTete.enAttente).toEqual([]);
  });

  it('J2 : un retrait noté après la préparation du lot : bouge', () => {
    ecrireJournal([RETRAIT('e2'), RETRAIT('e3')]);
    expect(vue(lotA(1)).journal).toEqual({ lignes: 2, bouge: true, partiront: 2, caducs: 0 });
  });

  it('J1 : un journal illisible refuse la vue, jamais une vue sans journal', () => {
    const nom = lotA(0);
    ecrireJournal([], '{pas du json}\n');
    expect(() => vue(nom)).toThrow(new ErreurDossier('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma'));
  });

  it('J1b : marque illisible, un lot : la vue est refusée et nomme le fichier', () => {
    ecrireJournal([RETRAIT('e2')]);
    const nom = lotA(1);
    abimerLaMarque();
    expect(() => vue(nom)).toThrow(new ErreurDossier(MARQUE_ILLISIBLE));
  });

  it('J1b : marque illisible, un retour : la vue est refusée et nomme le fichier', () => {
    const nom = retour([RETRAIT('e2')]);
    abimerLaMarque();
    expect(() => vue(nom)).toThrow(new ErreurDossier(MARQUE_ILLISIBLE));
  });

  it('J1c : marque illisible, une migration : la vue se montre, ce qui reste en attente est dit inconnu', () => {
    ecrireJournal([RETRAIT('e2')]);
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
    const nom = deposerPreparation(d, completLibre(L(1), 'migration', point(41, L(0)), 42) as unknown as Json, L(1));
    abimerLaMarque();
    const v = vue(nom);
    expect(v.journal).toEqual({ lignes: 1, bouge: false, partiront: 0, caducs: 0 });
    expect(v.enTete.enAttente).toEqual([PHRASE_MARQUE]);
  });
});
