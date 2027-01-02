/**
 * T-LIENS-NOUVEAUX, adresses sans `//` régulier (PR-07b-R1, journal § 28) : le navigateur lit `https:/piege.example/x` comme
 * une adresse, `z.string().url()` aussi ; l'écran doit la dire. Attendus écrits en dur (F6).
 */
import { describe, expect, it } from 'vitest';
import { differences } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { adressesNouvelles } from '../../src/publieur/vueLiens.ts';
import { lienL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';

const juge = (avant: Lignes, apres: Lignes) => adressesNouvelles(avant, differences(avant, apres).changements, []);
const avecA = (plus: Record<string, unknown>): Lignes => lignes({ oeuvres: [oeuvreL('a', plus), ...['b', 'c', 'd'].map((id) => oeuvreL(id))] });
const enLien = (url: string): Lignes => lignes({ liens: [...lignes().liens, lienL('b', 0, url)] });

const FORMES: [string, string][] = [
  ['https:/piege.example/x', 'https:/piege.example/x…@piege.example'],
  ['https:piege.example/x', 'https:piege.example/x…@piege.example'],
  ['ht\ttps://piege.example/x', 'ht\ttps://piege.example/x…@piege.example'],
  ['https:\t//piege.example/x', 'https:\t//piege.example/x…@piege.example'],
  ['HTTPS:/piege.example/x', 'HTTPS:/piege.example/x…@piege.example'],
  ['https:\n//piege.example/x', 'https:\n//piege.example/x…@piege.example'],
];

describe('T-LIENS-NOUVEAUX : une adresse sans « // » régulier', () => {
  it.each(FORMES)('%j : une ligne qui garde sa forme courte (domaine lu dans le `href`), en `description` et en `liens.url`', (valeur, attendu) => {
    const ligne = (exemple: string) => ({ adresse: attendu, domaine: 'piege.example', domaineNouveau: true, occurrences: 1, exemple });
    expect(juge(lignes(), avecA({ description: valeur }))).toEqual([ligne('oeuvres a description')]);
    const apres = enLien(valeur);
    expect(juge(lignes(), apres).map((l) => [l.adresse, l.domaine])).toEqual([[attendu, 'piege.example']]);
  });

  it('une forme déjà présente au départ ne redonne pas d’alerte', () => {
    expect(juge(avecA({ description: 'https:/piege.example/x' }), avecA({ description: 'https:/piege.example/x', resume: 'https:/piege.example/x' }))).toEqual([]);
  });

  it.each(['https: voir plus loin', 'Le site https:', 'un texte quelconque', ' \thttp://ok.example'])('%j : aucune alerte sur le texte ordinaire', (valeur) => {
    expect(juge(lignes(), avecA({ description: valeur })).filter((l) => l.domaine === null)).toEqual([]);
  });

  it('un blanc de tête devant `https://ok.example` ne sonne pas comme une forme sans `//`', () => {
    expect(juge(lignes(), avecA({ description: '\n https://ok.example/p' })).map((l) => l.adresse)).toEqual(['https://ok.example/p']);
  });

  it('1 Mio de cette forme : la ligne reste courte', () => {
    const r = juge(lignes(), avecA({ description: `https:/piege.example/${'x'.repeat(1024 * 1024)}` }));
    expect(r).toHaveLength(1);
    expect(r[0].adresse.length).toBeLessThan(400);
    expect(r[0].adresse.endsWith('…@piege.example')).toBe(true);
  });

  it('un autre schéma (`ftp:/piege.example/x`) ne sonne pas', () => {
    expect(juge(lignes(), avecA({ description: 'ftp:/piege.example/x' }))).toEqual([]);
  });
});
