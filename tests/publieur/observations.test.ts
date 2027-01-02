/**
 * OBS-1 (plan PR-07v § 4.4.2, § 7.5 et § 19.0 ; PR07v-D16, D126) : les observations de venus,
 * `observations.jsonl`, écrites par `observer` et relues par `observationRecente` (l'aller-retour de
 * la promesse : une observation `conforme` rend récente la vérification suivante). Récente : la
 * dernière `conforme` de la même origine, de 0 à 30 minutes, sans `avance` après elle. Sans base de
 * test : les lignes d'`etat` sont écrites ici, à la main, et passent le schéma du publieur.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireObservations, observationRecente, observer, origineDe } from '../../src/publieur/observations.ts';
import type { Classe } from '../../src/publieur/decision.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import type { EtatLu } from '../../src/publieur/reponses.ts';

const T = Date.parse('2026-11-19T06:00:00.000Z');
const MIN = 60_000;
const URL_SITE = 'https://site.example';
const h = (c: string): string => c.repeat(64);
let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'observations-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const lu = (base: EtatLu['base']): EtatLu => SCHEMA_ETAT.parse({
  v: 1, source: 'un', modele: 1, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false, base,
  colonnesEnDesaccord: null, instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' }, service: { etat: 'ok', causes: [] },
  limites: { compresse: 1, decompresse: 1, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false,
});
const A41 = lu({ statut: 'lue', numero: 41, empreinteEnregistree: h('a'), empreinteRecalculee: null, modele: 1, publieLe: 'x', paquetMax: null });
const noter = (le: number, classe: Classe, url = URL_SITE): void => observer(d, { le, url, lu: A41, classe });

describe('OBS-1 : les observations récentes', () => {
  it('OBS-1 : une observation par appel, en JSON canonique et LF ; relue à l’identique ; la base en erreur sans numéro ni empreintes', () => {
    noter(T, 'conforme');
    observer(d, { le: T + MIN, url: URL_SITE, lu: lu({ statut: 'erreur', motif: 'sans-ligne-d-etat' }), classe: 'base-en-erreur' });
    expect(readFileSync(join(d, 'observations.jsonl'), 'utf8')).toBe([
      `{"classe":"conforme","empreinteEnregistree":"${h('a')}","empreinteRecalculee":null,"le":"2026-11-19T06:00:00.000Z","numero":41,"origine":"https://site.example"}`,
      '{"classe":"base-en-erreur","empreinteEnregistree":null,"empreinteRecalculee":null,"le":"2026-11-19T06:01:00.000Z","numero":null,"origine":"https://site.example"}',
      '',
    ].join('\n'));
    expect(lireObservations(d).map((o) => o.classe)).toEqual(['conforme', 'base-en-erreur']);
  });

  it('OBS-1 : récente à 30 min exactement, plus à 30 min + 1 ms ; aucune observation, ou aucune conforme : pas récente', () => {
    expect(observationRecente(lireObservations(d), T, URL_SITE)).toBe(false);
    noter(T - 60 * MIN, 'anomalie');
    expect(observationRecente(lireObservations(d), T, URL_SITE)).toBe(false);
    noter(T, 'conforme');
    const obs = lireObservations(d);
    expect([observationRecente(obs, T + 30 * MIN, URL_SITE), observationRecente(obs, T + 30 * MIN + 1, URL_SITE)]).toEqual([true, false]);
  });

  it('OBS-1 : une avance après la conforme l’efface ; une anomalie ou une base en erreur, non ; une conforme plus récente après l’avance rend de nouveau récente', () => {
    noter(T, 'conforme');
    noter(T + MIN, 'anomalie');
    noter(T + 2 * MIN, 'base-en-erreur');
    expect(observationRecente(lireObservations(d), T + 3 * MIN, URL_SITE)).toBe(true);
    noter(T + 3 * MIN, 'avance');
    expect(observationRecente(lireObservations(d), T + 4 * MIN, URL_SITE)).toBe(false);
    noter(T + 5 * MIN, 'conforme');
    expect(observationRecente(lireObservations(d), T + 6 * MIN, URL_SITE)).toBe(true);
  });

  it('OBS-1 (F11, D16) : une autre origine ne compte pas, ni pour rendre récente, ni pour effacer ; https://Site.example/ et https://site.example sont la même origine', () => {
    expect(origineDe('https://Site.example/')).toBe(origineDe('https://site.example'));
    expect(origineDe('https://site.example:443')).toBe('https://site.example');
    noter(T, 'conforme', 'https://essai.example');
    expect(observationRecente(lireObservations(d), T + MIN, URL_SITE)).toBe(false);
    noter(T, 'conforme', 'https://Site.example/');
    noter(T + MIN, 'avance', 'https://essai.example');
    expect(observationRecente(lireObservations(d), T + 2 * MIN, URL_SITE)).toBe(true);
    // L'adresse de la configuration se compare normalisée, elle aussi : pas son texte.
    expect(observationRecente(lireObservations(d), T + 2 * MIN, 'https://SITE.example:443/')).toBe(true);
  });

  it('OBS-1 (D126) : une conforme datée dans l’avenir (l’horloge de venus revenue en arrière) ne rend pas récente', () => {
    noter(T + 1, 'conforme');
    expect(observationRecente(lireObservations(d), T, URL_SITE)).toBe(false);
  });

  it('OBS-1 (F17) : une classe hors de la liste n’est pas écrite ; une ligne lue hors schéma arrête, avec le fichier et la ligne', () => {
    expect(() => noter(T, 'inconnue' as Classe)).toThrow();
    expect(lireObservations(d)).toEqual([]);
    noter(T, 'conforme');
    const f = join(d, 'observations.jsonl');
    writeFileSync(f, readFileSync(f, 'utf8').replace('"numero":41', '"numero":"41"'));
    expect(() => lireObservations(d)).toThrow('observations.jsonl, ligne 1 : illisible ou hors de son schéma');
  });
});
