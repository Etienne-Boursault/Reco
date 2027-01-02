/**
 * R-9 (revue 1 de PR-07v-6, 20/11 ; F2, F7) : les tuples que l'écrivain Python des données de travail recopie du schéma
 * publié (`tools/importer_publication_donnees.py` : `CLES_EXTERNES`, `ATTRIBUTS`) sont ceux du TypeScript. Son commentaire
 * disait « gardée par un test », et aucun ne la gardait : une clé ajoutée côté TypeScript aurait été ôtée de la valeur
 * actuelle par `ligne_oeuvre`, et chaque import d'`externalIds` qui la porte se serait arrêté sur un faux conflit.
 * Les tuples Python sont lus dans le source (les valeurs sont des littéraux), les listes du TypeScript sont importées.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAMPS_LUS } from '../../src/lib/catalog/lecteurInstantane.ts';
import { CLES_EXTERNES_OEUVRE, SCHEMA_DIFFUSEUR, SCHEMA_LIEN, SCHEMA_OEUVRE } from '../../src/lib/catalog/schemaPublication.ts';
import { CHAMPS_DERIVES } from '../../src/publieur/conflit.ts';

const source = (fichier: string): string => readFileSync(join(import.meta.dirname, '..', '..', 'tools', fichier), 'utf8');
const PYTHON = source('importer_publication_donnees.py');
const JUGEMENT = source('importer_publication_jugement.py');

/** Les textes entre guillemets du tuple qui suit `debut` dans le source Python (par défaut, celui des données). */
function tuple(debut: RegExp, texte: string = PYTHON): string[] {
  const m = debut.exec(texte);
  if (m === null) throw new Error(`motif introuvable : ${String(debut)}`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

/** Les clés d'une ligne de lien que l'écrivain compare : celles du schéma, sans ce que la ligne porte d'elle-même. */
const ATTRIBUTS = (shape: Record<string, unknown>): string[] => Object.keys(shape).filter((k) => !['id', 'oeuvreId', 'rang', 'liste'].includes(k)).sort();

describe('R-9 : les tuples de l’écrivain Python sont ceux du schéma publié', () => {
  it('CLES_EXTERNES = CLES_EXTERNES_OEUVRE', () => {
    expect(tuple(/CLES_EXTERNES = \(([^)]*)\)/).sort()).toEqual([...CLES_EXTERNES_OEUVRE].sort());
  });
  it('ATTRIBUTS["lien"] et ["perso"] = les clés de SCHEMA_LIEN, hors id, oeuvreId, rang et liste', () => {
    expect(tuple(/ATTRIBUTS = \{"lien": \(([^)]*)\)/).sort()).toEqual(ATTRIBUTS(SCHEMA_LIEN.shape));
    expect(PYTHON).toContain('ATTRIBUTS["perso"] = ATTRIBUTS["lien"]');
  });
  it('ATTRIBUTS["diffuseur"] = les clés de SCHEMA_DIFFUSEUR, hors id, oeuvreId, rang et liste', () => {
    expect(tuple(/"diffuseur": \(([^)]*)\)/).sort()).toEqual(ATTRIBUTS(SCHEMA_DIFFUSEUR.shape));
  });
});

/**
 * Revue de R4a, tour 2 (RV2-10, 7/12/2026 ; F2) : `releaseDate` avait été ajouté au schéma et aux listes de champs de la
 * fiche, côté Python et côté lecteur, à la main, sans qu'un test les rapproche ; un champ oublié dans l'une aurait été
 * ôté en silence à l'import, à l'écriture ou à la lecture. Les écarts voulus sont nommés : `id` (la clé de la fiche,
 * posée à part) et `externalIds` (filtré par `CLES_EXTERNES`, ajouté après la projection par `ligne_oeuvre`).
 * De même `creatorFlag` (PR-SIGNALEMENTS, SIG-D1) : calculé à la publication depuis le fichier des signalements, il
 * n'est écrit par aucun code Python ; le lecteur, lui, le lit.
 */
describe('RV2-10 : les champs d’une fiche sont les mêmes côté Python et côté TypeScript', () => {
  const OEUVRE = Object.keys(SCHEMA_OEUVRE.shape).sort();
  const sans = (cles: string[], ...ecartees: string[]): string[] => cles.filter((c) => !ecartees.includes(c)).sort();
  /** Les champs des fiches : ceux du schéma, hors les champs calculés. */
  const FICHE = sans(OEUVRE, 'creatorFlag');

  it('SIG-D8 : les champs dérivés sont déclarés pareil en TypeScript (`CHAMPS_DERIVES`) et en Python (`DERIVES`)', () => {
    const dict = /^DERIVES = \{([^}]*)\}/m.exec(PYTHON);
    const python = Object.fromEntries([...(dict?.[1] ?? '').matchAll(/"([^"]+)": \(([^)]*)\)/g)].map(([, table, champs]) => [table, [...champs.matchAll(/"([^"]+)"/g)].map((x) => x[1])]));
    expect(CHAMPS_DERIVES).toEqual({ oeuvres: ['creatorFlag'] });
    expect(python).toEqual({ oeuvres: ['creatorFlag'] });
  });

  it('ECRITS["oeuvres"] = les champs du schéma, hors id', () => {
    expect(tuple(/"oeuvres": \(([^)]*)\)/).sort()).toEqual(sans(FICHE, 'id'));
  });
  it('la projection de ligne_oeuvre = les champs du schéma, hors externalIds (filtré à part)', () => {
    expect(tuple(/projeter\(fiche, \(([^)]*)\)\)/).sort()).toEqual(sans(FICHE, 'externalIds'));
  });
  it('_CHAMPS_FICHE_NEUVE = les champs du schéma, hors id (la clé de la fiche neuve)', () => {
    expect(tuple(/_CHAMPS_FICHE_NEUVE = \(([^)]*)\)/, JUGEMENT).sort()).toEqual(sans(FICHE, 'id'));
  });
  it('CHAMPS_LUS.oeuvres = les champs du schéma', () => {
    expect([...CHAMPS_LUS.oeuvres].sort()).toEqual(OEUVRE);
  });
});
