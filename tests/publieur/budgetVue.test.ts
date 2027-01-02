/**
 * T-BUDGET (plan PR-07b-R § 3.2, lignes B-V1 à B-V6 ; PR07bR-D14, 23/11, constats S-1 et L-2) : un budget unique, en octets du
 * JSON, couvre toute la vue. Les vues sont écrites à la main et chaque attendu est en dur (F6).
 */
import { describe, expect, it } from 'vitest';
import { BUDGET_VUE, budgeterVue } from '../../src/publieur/budgetVue.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { SORTIE_MAX } from '../../src/publieur/lanceur.ts';
import { ligneDe } from '../../src/publieur/sortie.ts';
import type { EntiteVue, Vue } from '../../src/publieur/vuePreparation.ts';

const octets = (x: unknown): number => Buffer.byteLength(JSON.stringify(x), 'utf8');
const POINT = { numero: 1, empreinte: 'a'.repeat(64) };
const vueDe = (o: Partial<Omit<Vue, 'alertes'>> & { alertes?: Omit<Vue['alertes'], 'adresses'> } = {}): Vue => ({
  preparation: 'p-1', type: 'lot', motif: 'publication', depart: POINT, arrivee: POINT, lotSha256: 'b'.repeat(64), resume: 'lot publication', pages: [],
  enTete: { caduques: [], reapparitions: [], renouvellement: [], enAttente: [] },
  journal: { lignes: 0, bouge: false, partiront: 0, caducs: 0 },
  incomplet: [], comptes: {} as Vue['comptes'], entites: [], enPlus: [], evenements: [], alertes: { vignettes: [], liens: [] }, ...o,
} as Vue);
const ajout = (cle: string, texte: string): EntiteVue => ({ table: 'oeuvres', cle, op: 'ajout', champs: [{ champ: 'title', apres: texte }] });
const retrait = (cle: string, texte: string): EntiteVue => ({ table: 'oeuvres', cle, op: 'retrait', champs: [{ champ: 'title', avant: texte }] });
const modif = (cle: string, texte: string, n = 1): EntiteVue => ({
  table: 'oeuvres', cle, op: 'modification', champs: Array.from({ length: n }, (_, i) => ({ champ: `c${i}`, avant: 'x', apres: texte })),
});
const LONG = 'a'.repeat(10_000);
const lien = (texte: string): Vue['alertes']['liens'][number] => ({ avant: texte, apres: 'b', plateforme: 'youtube', occurrences: 1, exemple: 'e' }) as Vue['alertes']['liens'][number];

describe('T-BUDGET : ce qui ne tient plus', () => {
  it('B-V1 : une vue qui tient se rend entière, sans aucune marque', () => {
    const v = vueDe({ entites: [ajout('a', 'A'), modif('m', 'B')], pages: ['/un/'], evenements: [{ type: 'retrait' }] });
    const r = budgeterVue(v);
    expect(r).toEqual(v);
    expect(JSON.stringify(r)).toBe(JSON.stringify(v));
  });

  it('B-V2 : un ajout et un retrait perdent leurs champs avant une modification, listée après eux ; le bouton reste', () => {
    const r = budgeterVue(vueDe({ entites: [ajout('a', LONG), retrait('r', LONG), modif('m', LONG)] }), 15_000);
    expect(r.entites).toEqual([
      { table: 'oeuvres', cle: 'a', op: 'ajout', champs: [], champsCoupes: true },
      { table: 'oeuvres', cle: 'r', op: 'retrait', champs: [], champsCoupes: true },
      modif('m', LONG),
    ]);
    expect(r.incomplet).toEqual([]);
    expect(r.coupees).toBeUndefined();
  });

  it('B-V2 : un ajout coupé n’empêche pas un ajout plus court de garder ses champs', () => {
    const r = budgeterVue(vueDe({ entites: [ajout('a', LONG.repeat(2)), ajout('b', 'B')] }), 15_000);
    expect(r.entites).toEqual([{ table: 'oeuvres', cle: 'a', op: 'ajout', champs: [], champsCoupes: true }, ajout('b', 'B')]);
  });

  it('B-V3 : une modification coupée, au singulier, et une phrase qui retire le bouton', () => {
    const r = budgeterVue(vueDe({ entites: [modif('m1', LONG), modif('m2', LONG), modif('m3', 'court')] }), 15_000);
    expect(r.entites).toEqual([modif('m1', LONG), { table: 'oeuvres', cle: 'm2', op: 'modification', champs: [], champsCoupes: true }, modif('m3', 'court')]);
    expect(r.incomplet).toEqual(['faute de place, il manque les champs de 1 modification']);
  });

  it('B-V3 : la phrase compte les modifications, pas leurs champs (F8), après une phrase déjà là', () => {
    const r = budgeterVue(vueDe({ incomplet: ['déjà là'], entites: [modif('m1', LONG, 3), modif('m2', LONG, 3)] }), 15_000);
    expect(r.incomplet).toEqual(['déjà là', 'faute de place, il manque les champs de 2 modifications']);
  });

  it('B-V4 : une liste garde son début, dit ce qui manque, et retire le bouton', () => {
    const pages = Array.from({ length: 300 }, (_, i) => `/${String(i).padStart(99, '0')}`);
    const r = budgeterVue(vueDe({ pages }), 15_000);
    const n = r.pages.length;
    expect(n).toBeGreaterThan(100);
    expect(n).toBeLessThan(300);
    expect(r.pages).toEqual(pages.slice(0, n));
    expect(r.coupees).toEqual({ pages: 300 - n });
    expect(r.incomplet).toEqual([`la liste « pages » est incomplète, faute de place : il en manque ${300 - n}`]);
  });

  it('B-V4 : une ligne trop longue arrête sa liste, même si la suivante tiendrait ; les listes se remplissent dans l’ordre du plan', () => {
    const texte = 'x'.repeat(5_000);
    const r = budgeterVue(vueDe({
      pages: [texte], evenements: [{ t: texte }, 'court'],
      alertes: { vignettes: [{ guid: texte, manquantes: [] }], liens: [lien(texte), lien('court')] },
    }), 8_000);
    expect(r.pages).toEqual([texte]);
    expect([r.evenements, r.alertes.vignettes, r.alertes.liens]).toEqual([[], [], []]);
    expect(r.coupees).toEqual({ evenements: 2, vignettes: 1, liens: 2 });
    expect(r.incomplet).toEqual([
      'la liste « événements » est incomplète, faute de place : il en manque 2',
      'la liste « vignettes manquantes » est incomplète, faute de place : il en manque 1',
      'la liste « liens à vérifier » est incomplète, faute de place : il en manque 2',
    ]);
  });

  it('les listes passent avant les champs d’une modification', () => {
    const r = budgeterVue(vueDe({ pages: ['p'.repeat(9_000)], entites: [modif('m', 'q'.repeat(9_000))] }), 15_000);
    expect(r.pages).toHaveLength(1);
    expect(r.entites[0].champsCoupes).toBe(true);
  });

  it('B-V5 : l’étape des adresses passe avant les listes, reçoit ce qui reste, et sa phrase retire le bouton', () => {
    const recus: number[] = [];
    const r = budgeterVue(vueDe({ pages: ['/un/'], entites: [modif('m', 'B')] }), 15_000, (reste) => {
      recus.push(reste);
      return { octets: reste, phrase: 'trop de domaines nouveaux pour les montrer' };
    });
    expect(recus).toHaveLength(1);
    expect(recus[0]).toBeGreaterThan(10_000);
    expect(recus[0]).toBeLessThan(15_000);
    expect(r.pages).toEqual([]);
    expect(r.incomplet).toEqual([
      'trop de domaines nouveaux pour les montrer',
      'la liste « pages » est incomplète, faute de place : il en manque 1',
      'faute de place, il manque les champs de 1 modification',
    ]);
  });

  it('B-V5 : une étape des adresses qui tient, sans phrase, ne change rien au reste', () => {
    const v = vueDe({ pages: ['/un/'] });
    expect(budgeterVue(v, 15_000, () => ({ octets: 100 }))).toEqual(v);
  });

  it('B-V6 : un socle qui ne tient pas refuse la vue et la nomme (F4)', () => {
    const v = vueDe({ enPlus: [{ table: 'oeuvres', op: 'ajout', nombre: 1, texte: LONG }] });
    expect(() => budgeterVue(v, 5_000)).toThrow(ErreurDossier);
    expect(() => budgeterVue(v, 5_000)).toThrow(/préparation p-1 : .*5000 octets/);
  });
});

describe('T-BUDGET : le compte est en octets du JSON (L-2)', () => {
  // 3 000 unités de texte : au plus 3 002 caractères bruts, mais 6 000 octets ou plus dans le JSON.
  it.each([
    ['des guillemets (2 octets)', '"'.repeat(3_000)],
    ['des barres obliques inverses (2 octets)', '\\'.repeat(3_000)],
    ['des caractères de contrôle (6 octets)', '\u0001'.repeat(3_000)],
    ['du texte non ASCII (2 octets)', 'é'.repeat(3_000)],
    ['des emojis (4 octets pour 2 unités)', '😀'.repeat(1_500)],
  ])('%s : une ligne que les caractères laisseraient passer est coupée', (_nom, texte) => {
    const r = budgeterVue(vueDe({ pages: [texte] }), 5_500);
    expect(r.pages).toEqual([]);
    expect(r.coupees).toEqual({ pages: 1 });
  });

  it('jamais au-delà du budget, quel qu’il soit', () => {
    const v = vueDe({
      pages: ['"'.repeat(800), 'é'.repeat(800)], evenements: [{ t: '\u0001'.repeat(300) }],
      alertes: { vignettes: [{ guid: '😀'.repeat(200), manquantes: [] }], liens: [lien('l'.repeat(800))] },
      entites: [modif('m', '"'.repeat(900)), ajout('a', '\u0001'.repeat(300)), retrait('r', 'é'.repeat(900))],
    });
    for (let budget = 2_000; budget <= 12_000; budget += 137) expect(octets(budgeterVue(v, budget))).toBeLessThanOrEqual(budget);
  });

  it('la virgule de chaque ligne d’une liste compte : 10 000 lignes d’un caractère restent sous le budget', () => {
    const r = budgeterVue(vueDe({ pages: Array.from({ length: 10_000 }, () => '/') }), 20_000);
    expect(r.pages.length).toBeGreaterThan(4_000);
    expect(octets(r)).toBeLessThanOrEqual(20_000);
  });

  it('les champs de milliers de petites entités comptent : le total reste sous le budget', () => {
    const entites = Array.from({ length: 2_000 }, (_, i) => ajout(`a${i}`, 'x'));
    const r = budgeterVue(vueDe({ entites }), 170_000);
    expect(r.entites.some((e) => e.champsCoupes === true)).toBe(true);
    expect(octets(r)).toBeLessThanOrEqual(170_000);
  });

  it('une entité sans aucun champ n’est jamais dite coupée, même quand il ne reste plus rien', () => {
    const e: EntiteVue = { table: 'oeuvres', cle: 'a', op: 'ajout', champs: [] };
    expect(budgeterVue(vueDe({ entites: [e] }), 15_000, (reste) => ({ octets: reste })).entites).toEqual([e]);
  });

  it('une vue qui remplit son budget, de guillemets et de caractères de contrôle : la ligne de sortie reste sous SORTIE_MAX', () => {
    const entites = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? ajout(`a${i}`, '\u0001'.repeat(3_000)) : modif(`m${i}`, '"'.repeat(3_000))));
    const pages = Array.from({ length: 2_000 }, (_, i) => `/${i}/${'"'.repeat(200)}`);
    const v = vueDe({ entites, pages });
    expect(octets(v)).toBeGreaterThan(BUDGET_VUE);
    const r = budgeterVue(v);
    expect(octets(r)).toBeLessThanOrEqual(BUDGET_VUE);
    expect(octets(r)).toBeGreaterThan(BUDGET_VUE - 20_000);
    const ligne = ligneDe({ commande: 'vue', code: 0, issue: 'lu', texte: 'préparation p-1 : lot publication, du n° 1 au n° 1', donnees: r });
    expect(Buffer.byteLength(ligne, 'utf8')).toBeLessThan(SORTIE_MAX);
  });

  it('BUDGET_VUE vaut 3 Mio', () => {
    expect(BUDGET_VUE).toBe(3 * 1024 * 1024);
  });
});
