/**
 * L'état attendu d'un épisode, la correspondance d'une publication de venus perdue avec le journal local, et
 * l'étape 4 de l'import (plan PR-07v § 4.3.2, cas 9 à 14 de la table d'EVT-T, et § 4.6.4 ; PR07v-D38, D54 ; les
 * tables EA, CO et IM8 au journal du plan, § 23.2.0). Les journaux, l'état et la marque sont écrits à la main, les
 * attendus en dur (F6). Les rangs sont ceux du journal, à partir de 0 : « journal 1 à 4, marque 3 » du plan est ici
 * les lignes 0 à 3, marque 3.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Evenement } from '../../src/lib/catalog/evenements.ts';
import { correspondre, etatAttendu, rejouerImport } from '../../src/publieur/retraits.ts';

const LE = '2026-11-19T10:00:00.000Z';
const EMIS = '2026-11-18T08:00:00.000Z';
const ENVOI = `${'V'.repeat(21)}A`;
let d: string;
const f = (nom: string): string => join(d, nom);
const lire = (nom: string): string => readFileSync(f(nom), 'utf8');
const retire = (g: string): string => `{"guid":"${g}","le":"${LE}","motif":"m","type":"retirerEpisode"}`;
const retabli = (g: string): string => `{"guid":"${g}","le":"${LE}","type":"retablirEpisode"}`;
const journal = (...l: string[]): void => writeFileSync(f('evenements-episodes.jsonl'), l.map((x) => `${x}\n`).join(''));
const ids = (...l: string[]): void => writeFileSync(f('evenements-identifiants.jsonl'), l.map((x) => `${x}\n`).join(''));
const marque = (episodes: number, identifiants = 0): void => writeFileSync(f('evenements-publies.jsonl'), `{"envoiId":"${'M'.repeat(21)}A","episodes":${episodes},"identifiants":${identifiants},"numero":41}\n`);
/** L'état, écrit à la main : `jusqua` lignes reflétées. */
const etat = (jusqua: number, episodes: Record<string, unknown> = {}): void => writeFileSync(f('retraits-episodes.json'), `${JSON.stringify({ episodes, jusqua, source: 'un', v: 1 })}\n`);
const ev = (rang: number, type: 'retirerEpisode' | 'retablirEpisode', guid: string): Evenement => ({ rang, type, guid });
const emettre = (rang: number, id: string): Evenement => ({ rang, type: 'emettre', id, cles: [['wikidata', 'Q1']] });

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'retraits-import-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('etatAttendu (D54 ; table EA, journal § 23.2.0)', () => {
  const R = { type: 'retirerEpisode', guid: 'x' };
  const B = { type: 'retablirEpisode', guid: 'x' };
  const AUTRE = { type: 'retirerEpisode', guid: 'y' };
  it('EA1 : une ligne en attente de g décide, la dernière, même après un événement importé contraire (cas 14)', () => {
    expect(etatAttendu('x', [R, AUTRE, B], [R])).toBe('retabli');
    expect(etatAttendu('x', [B, R], [B])).toBe('retire');
  });
  it('EA2 : sans ligne en attente de g, le dernier événement importé qui le nomme', () => {
    expect(etatAttendu('x', [AUTRE], [R, B])).toBe('retabli');
    expect(etatAttendu('x', [], [B, AUTRE, R])).toBe('retire');
  });
  it('EA3 : ni ligne ni événement : aucun état (l’état ne change pas)', () => {
    expect(etatAttendu('x', [AUTRE], [AUTRE, { type: 'emettre', id: 'x' }])).toBeUndefined();
  });
});

describe('correspondre (§ 4.3.2 ; table CO, journal § 23.2.0)', () => {
  it('CO1, cas 9 : la ligne en attente est l’événement de la publication : la marque des épisodes avance après elle', () => {
    journal(retire('a'), retire('b'), retire('c'), retire('d'));
    marque(3);
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'd')])).toEqual({ episodes: 4, identifiants: 0, perdus: [] });
  });
  it('CO2, cas 10 : un événement au-delà des lignes en attente est perdu, nommé par son rang', () => {
    journal(retire('a'), retire('b'), retire('c'), retire('d'));
    marque(3);
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'd'), ev(1, 'retablirEpisode', 'a')])).toEqual({ episodes: 4, identifiants: 0, perdus: [1] });
  });
  it('CO2 : des événements perdus des deux familles : leurs rangs, dans l’ordre de la publication', () => {
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [emettre(0, 'o1'), ev(1, 'retirerEpisode', 'x')])).toEqual({ episodes: 0, identifiants: 0, perdus: [0, 1] });
  });

  it('CO3, cas 11 : une ligne en attente au-delà des événements reste en attente (la marque ne la passe pas)', () => {
    journal(retire('a'), retire('b'), retire('c'), retire('d'), retire('e'));
    marque(3);
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'd')])).toEqual({ episodes: 4, identifiants: 0, perdus: [] });
  });
  it('CO4, cas 12 : une ligne en attente qui n’est pas l’événement suivant, alors qu’il en reste : désaccord, qui nomme la ligne et l’événement', () => {
    journal(retire('a'), retire('b'), retire('c'), retire('d'));
    marque(3);
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'e')])).toEqual({
      desaccord: 'evenements-episodes.jsonl, rang 3 (retirerEpisode d) : la publication porte à sa place retirerEpisode e (son rang 0)',
    });
  });
  it('rien ne correspond, aucune ligne en attente : la marque courante, chaque événement perdu', () => {
    journal(retire('a'));
    marque(1);
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retablirEpisode', 'a')])).toEqual({ episodes: 1, identifiants: 0, perdus: [0] });
  });
  it('les identifiants, à part des épisodes : comparés par type et cible (id, vers, depuis), pas par les clés ; un désaccord s’y voit aussi', () => {
    journal(retire('a'));
    ids(
      `{"cles":[["tmdb","9"]],"id":"o1","le":"${LE}","type":"emettre"}`,
      `{"id":"o1","le":"${LE}","type":"fusionner","vers":"o2"}`,
    );
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'a'), emettre(1, 'o1'), { rang: 2, type: 'fusionner', id: 'o1', vers: 'o2' }])).toEqual({ episodes: 1, identifiants: 2, perdus: [] });
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [emettre(0, 'o1'), { rang: 1, type: 'scinder', id: 'o1', depuis: 'o2' }])).toEqual({
      desaccord: 'evenements-identifiants.jsonl, rang 1 (fusionner o1 vers o2) : la publication porte à sa place scinder o1 depuis o2 (son rang 1)',
    });
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [emettre(0, 'o1'), { rang: 1, type: 'fusionner', id: 'o1', vers: 'o3' }])).toEqual({
      desaccord: 'evenements-identifiants.jsonl, rang 1 (fusionner o1 vers o2) : la publication porte à sa place fusionner o1 vers o3 (son rang 1)',
    });
  });
  it('les lignes caduques et celles qu’elles nomment ne sont pas en attente : la correspondance les saute', () => {
    journal(retabli('a'), `{"guid":"a","le":"${LE}","motif":"m","rang":0,"renouvele":43,"type":"caduque"}`, retire('b'));
    expect(correspondre(d, f('evenements-identifiants.jsonl'), [ev(0, 'retirerEpisode', 'b')])).toEqual({ episodes: 3, identifiants: 0, perdus: [] });
  });
});

describe('rejouerImport, l’étape 4 (§ 4.6.4 ; IM8, IM8b ; cas 9 à 14)', () => {
  const MOTIF = 'importé de la publication n° 50';
  const de50 = (evenements: Evenement[], correspondance?: { episodes: number; identifiants: number; perdus: number[] }) =>
    ({ envoiId: ENVOI, numero: 50, le: EMIS, evenements, ...(correspondance === undefined ? {} : { correspondance }) });

  it('cas 9 : la 50 portait la ligne en attente : la marque importee avance de 3 à 4, l’état ne change pas (il reflète déjà la ligne)', () => {
    journal(retire('a'), retire('b'), retire('c'), retire('d'));
    marque(3);
    const avant = `{"episodes":{"a":{"etat":"retire","le":"${LE}","motif":"m"},"d":{"etat":"retire","le":"${LE}","motif":"m"}},"jusqua":4,"source":"un","v":1}\n`;
    writeFileSync(f('retraits-episodes.json'), avant);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd')], { episodes: 4, identifiants: 0, perdus: [] }));
    expect(lire('retraits-episodes.json')).toBe(avant);
    expect(lire('evenements-publies.jsonl').split('\n')[1]).toBe(`{"envoiId":"${ENVOI}","episodes":4,"identifiants":0,"importee":true,"numero":50}`);
  });

  it('cas 10 : l’événement perdu de la 50 (retablir d) fixe l’état de d, à l’heure de la publication et sans motif', () => {
    journal(retire('d'));
    marque(0);
    etat(1, { d: { etat: 'retire', le: LE, motif: 'm' } });
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd'), ev(1, 'retablirEpisode', 'd')], { episodes: 1, identifiants: 0, perdus: [1] }));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"d":{"etat":"retabli","le":"${EMIS}"}},"jusqua":1,"source":"un","v":1}\n`);
  });

  it('un retrait importé d’un épisode qu’aucune ligne ne nomme : retiré, le motif dit la publication', () => {
    etat(0);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'x')], { episodes: 0, identifiants: 0, perdus: [0] }));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"x":{"etat":"retire","le":"${EMIS}","motif":"${MOTIF}"}},"jusqua":0,"source":"un","v":1}\n`);
  });

  it('cas 11 et 14 : une ligne locale en attente après la correspondance garde son état (retablir x après le retirer x importé)', () => {
    journal(retire('x'), retabli('x'));
    marque(0);
    etat(2, { x: { etat: 'retabli', le: LE } });
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'x')], { episodes: 1, identifiants: 0, perdus: [] }));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"x":{"etat":"retabli","le":"${LE}"}},"jusqua":2,"source":"un","v":1}\n`);
  });

  it('cas 13 (V2-15, R-4) : la marque importee de cet envoiId déjà posée : l’étape est sautée ; un état écrit à la main, que le rejeu changerait (retabli d), reste tel quel', () => {
    journal(retire('d'));
    writeFileSync(f('evenements-publies.jsonl'), `{"envoiId":"${ENVOI}","episodes":1,"identifiants":0,"importee":true,"numero":50}\n`);
    const avant = `{"episodes":{"d":{"etat":"retire","le":"${LE}","motif":"m"}},"jusqua":1,"source":"un","v":1}\n`;
    writeFileSync(f('retraits-episodes.json'), avant);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd'), ev(1, 'retablirEpisode', 'd')], { episodes: 1, identifiants: 0, perdus: [1] }));
    expect(lire('retraits-episodes.json')).toBe(avant);
    expect(lire('evenements-publies.jsonl').split('\n')).toHaveLength(2);
  });

  it('cas 13 (V2-15) : sautée même quand la marque a avancé depuis (une ligne locale déjà publiée ne passe pas pour absente : l’état n’est pas rejoué par-dessus)', () => {
    journal(retire('d'), retabli('d'));
    writeFileSync(f('evenements-publies.jsonl'), `{"envoiId":"${ENVOI}","episodes":1,"identifiants":0,"importee":true,"numero":50}\n{"envoiId":"${'N'.repeat(21)}A","episodes":2,"identifiants":0,"numero":51}\n`);
    const avant = `{"episodes":{"d":{"etat":"retabli","le":"${LE}"}},"jusqua":2,"source":"un","v":1}\n`;
    writeFileSync(f('retraits-episodes.json'), avant);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd')], { episodes: 1, identifiants: 0, perdus: [] }));
    expect(lire('retraits-episodes.json')).toBe(avant);
  });

  it('R-12 : une marque de cet envoiId, même non importee (une restauration partielle), saute l’étape comme poserMarque ne pose rien : la même règle, aucun rejeu à chaque reprise', () => {
    journal(retire('d'));
    writeFileSync(f('evenements-publies.jsonl'), `{"envoiId":"${ENVOI}","episodes":1,"identifiants":0,"numero":50}\n`);
    const avant = `{"episodes":{"d":{"etat":"retire","le":"${LE}","motif":"m"}},"jusqua":1,"source":"un","v":1}\n`;
    writeFileSync(f('retraits-episodes.json'), avant);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd'), ev(1, 'retablirEpisode', 'd')], { episodes: 1, identifiants: 0, perdus: [1] }));
    expect([lire('retraits-episodes.json'), lire('evenements-publies.jsonl').split('\n')]).toEqual([avant, [`{"envoiId":"${ENVOI}","episodes":1,"identifiants":0,"numero":50}`, '']]);
  });

  it('un arrêt entre l’état et la marque : l’étape refaite recalcule le même état (rien n’est appliqué par-dessus), puis pose la marque', () => {
    journal(retire('d'));
    marque(0);
    etat(1, { d: { etat: 'retabli', le: EMIS } }); // l'état déjà réécrit par l'étape coupée
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'd'), ev(1, 'retablirEpisode', 'd')], { episodes: 1, identifiants: 0, perdus: [1] }));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"d":{"etat":"retabli","le":"${EMIS}"}},"jusqua":1,"source":"un","v":1}\n`);
    expect(lire('evenements-publies.jsonl').split('\n')[1]).toBe(`{"envoiId":"${ENVOI}","episodes":1,"identifiants":0,"importee":true,"numero":50}`);
  });

  it('un état qui ne reflète pas les lignes en attente (écrit à la main) : recalculé depuis la dernière ligne, son heure et son motif, jamais l’état courant', () => {
    journal(retire('x'), retabli('y'));
    marque(0);
    etat(2, { x: { etat: 'retabli', le: EMIS }, y: { etat: 'retire', le: EMIS, motif: 'autre' } });
    rejouerImport(d, 'un', de50([ev(0, 'retablirEpisode', 'x'), ev(1, 'retirerEpisode', 'y')]));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"x":{"etat":"retire","le":"${LE}","motif":"m"},"y":{"etat":"retabli","le":"${LE}"}},"jusqua":2,"source":"un","v":1}
`);
  });

  it('H11 : un lot du poste (sans correspondance) qui porte des événements : l’état les suit, aucune marque', () => {
    etat(0);
    rejouerImport(d, 'un', de50([ev(0, 'retirerEpisode', 'x'), emettre(1, 'o1')]));
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"x":{"etat":"retire","le":"${EMIS}","motif":"${MOTIF}"}},"jusqua":0,"source":"un","v":1}\n`);
    expect(() => lire('evenements-publies.jsonl')).toThrow();
  });
});
