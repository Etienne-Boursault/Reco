/**
 * Le dossier du poste (plan PR-07c § 2.4 ; PR07c-D13, D22) : où il vit, `poste.json`, et le verrou qui n'est jamais
 * repris seul. L'horloge est injectée (F15) ; aucun test ne lit le vrai dossier personnel.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dossierDuPoste, ecrirePoste, fichiersDuPoste, lirePoste, prendreVerrou, VerrouTenu } from '../../src/poste/dossier.ts';
import { lireConfiguration } from '../../src/publieur/configuration.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';

const T0 = Date.UTC(2026, 10, 24, 9, 30, 0);
const POSTE = { url: 'https://exemple.test', cleId: 'poste-2026-11', source: 'une-source' };
let d: string;

beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'poste-dossier-')); });
afterEach(() => { rmSync(d, { recursive: true, force: true }); });

const refusDuVerrou = (): VerrouTenu => {
  try {
    prendreVerrou(d, () => T0, 4242);
  } catch (e) {
    return e as VerrouTenu;
  }
  throw new Error('le verrou aurait dû être refusé');
};

describe('où vit le dossier', () => {
  it('RECO_POSTE_DOSSIER, sinon .reco-poste dans le dossier personnel', () => {
    expect(dossierDuPoste({ RECO_POSTE_DOSSIER: d }, join(d, 'accueil'))).toBe(d);
    expect(dossierDuPoste({}, join(d, 'accueil'))).toBe(join(d, 'accueil', '.reco-poste'));
    expect(dossierDuPoste({ RECO_POSTE_DOSSIER: '' }, join(d, 'accueil'))).toBe(join(d, 'accueil', '.reco-poste'));
    expect(dossierDuPoste({})).toBe(join(homedir(), '.reco-poste'));
  });

  it('refuse un chemin relatif', () => {
    expect(() => dossierDuPoste({ RECO_POSTE_DOSSIER: 'relatif/poste' }, d)).toThrow(ErreurDossier);
  });

  it('nomme ses trois fichiers', () => {
    expect(fichiersDuPoste(d)).toEqual({ cle: join(d, 'cle.pem'), poste: join(d, 'poste.json'), verrou: join(d, '.verrou') });
  });
});

describe('poste.json', () => {
  it('se relit tel qu’il a été écrit, en LF', () => {
    ecrirePoste(d, POSTE);
    expect(lirePoste(d)).toEqual(POSTE);
    expect(readFileSync(fichiersDuPoste(d).poste, 'latin1')).toBe('{"cleId":"poste-2026-11","source":"une-source","url":"https://exemple.test"}\n');
  });

  it('absent : le dit', () => {
    expect(() => lirePoste(d)).toThrow('poste.json : absent');
  });

  it.each([
    ['un champ de plus', { ...POSTE, phrase: 'x' }],
    ['un champ de moins', { url: POSTE.url, cleId: POSTE.cleId }],
    ['un cleId hors de sa forme', { ...POSTE, cleId: 'Poste_1' }],
    ['une source hors de sa forme', { ...POSTE, source: 'Une Source' }],
    ['une adresse avec un chemin', { ...POSTE, url: 'https://exemple.test/admin' }],
  ])('refuse à la lecture : %s', (_nom, valeur) => {
    writeFileSync(fichiersDuPoste(d).poste, JSON.stringify(valeur));
    expect(() => lirePoste(d)).toThrow('poste.json : illisible ou hors de son schéma');
  });

  it('n’écrit rien de hors de sa forme', () => {
    expect(() => ecrirePoste(d, { ...POSTE, url: 'ftp://exemple.test' })).toThrow(ErreurDossier);
    expect(existsSync(fichiersDuPoste(d).poste)).toBe(false);
  });

  // F2 : le poste importe la règle de l'origine de l'atelier ; cette table garde qu'il en exige la forme canonique.
  const ENV = { RECO_PUBLICATION: '1', RECO_PUBLICATION_CLE_ID: 'cle', RECO_PUBLICATION_CLE_FICHIER: '/a/cle', RECO_PUBLICATION_PHRASE_FICHIER: '/a/phrase', RECO_PUBLICATION_DOSSIER: '/a/d', RECO_PUBLICATION_CONTENU: '/a/c' };
  const absolu = (v: string): string => (process.platform === 'win32' ? `C:${v}` : v);
  const valeurDeLAtelier = (url: string): string | undefined => {
    const env = Object.fromEntries(Object.entries(ENV).map(([k, v]) => [k, v.startsWith('/') ? absolu(v) : v]));
    const l = lireConfiguration({ ...env, RECO_PUBLICATION_URL: url }, () => {});
    return l.statut === 'active' ? l.conf.url : undefined;
  };
  it('la table joue bien la règle de l’atelier', () => {
    expect(valeurDeLAtelier('https://exemple.test')).toBe('https://exemple.test');
    expect(valeurDeLAtelier('https://exemple.test/a')).toBeUndefined();
  });
  it.each([
    'https://exemple.test', 'http://127.0.0.1:8080', 'https://exemple.test/', 'HTTPS://Exemple.TEST', 'ftp://exemple.test',
    'https://exemple.test/a', 'https://exemple.test?q=1', 'https://exemple.test#f', 'https://moi@exemple.test', 'exemple.test', '',
  ])('accepte %j si, et seulement si, l’atelier en garde la même valeur', (url) => {
    writeFileSync(fichiersDuPoste(d).poste, JSON.stringify({ ...POSTE, url }));
    const accepte = (() => { try { lirePoste(d); return true; } catch { return false; } })();
    expect(accepte).toBe(valeurDeLAtelier(url) === url);
  });

  // Seul écart voulu (1/1/2027) : le site d'essai ne se joint du poste qu'en http, par le réseau de la maison ; l'atelier, lui, tourne à côté du site.
  it('accepte http vers un hôte distant, que l’atelier refuse', () => {
    const url = 'http://exemple.test:8080';
    writeFileSync(fichiersDuPoste(d).poste, JSON.stringify({ ...POSTE, url }));
    expect(lirePoste(d).url).toBe(url);
    expect(valeurDeLAtelier(url)).toBeUndefined();
  });
});

describe('le verrou (PR07c-D13)', () => {
  it('pris : un fichier avec le PID et la date ; rendu : effacé, et se reprend', () => {
    const rendre = prendreVerrou(join(d, 'neuf'), () => T0, 4242);
    expect(readFileSync(fichiersDuPoste(join(d, 'neuf')).verrou, 'utf8')).toBe('{"depuis":"2026-11-24T09:30:00.000Z","pid":4242}\n');
    rendre();
    expect(existsSync(fichiersDuPoste(join(d, 'neuf')).verrou)).toBe(false);
    prendreVerrou(join(d, 'neuf'), () => T0, 4243)();
  });

  it('sans PID donné, écrit celui du processus', () => {
    const rendre = prendreVerrou(d, () => T0);
    expect(readFileSync(fichiersDuPoste(d).verrou, 'utf8')).toBe(`{"depuis":"2026-11-24T09:30:00.000Z","pid":${process.pid}}\n`);
    rendre();
  });

  it.each([
    ['vivant', process.pid],
    ['mort', 2 ** 22 + 7],
  ])('tenu par un PID %s : refus en 2, qui nomme le fichier, le PID et la marche à suivre ; verrou intact', (_nom, pid) => {
    const contenu = `{"depuis":"2026-11-24T08:00:00.000Z","pid":${pid}}\n`;
    writeFileSync(fichiersDuPoste(d).verrou, contenu);
    const e = refusDuVerrou();
    expect(e).toBeInstanceOf(VerrouTenu);
    expect(e).toBeInstanceOf(ErreurDossier);
    expect(e.sortie).toBe(2);
    expect(e.message).toContain(fichiersDuPoste(d).verrou);
    expect(e.message).toContain(`PID ${pid}`);
    expect(e.message).toContain('2026-11-24T08:00:00.000Z');
    expect(e.message).toContain('efface ce fichier');
    expect(readFileSync(fichiersDuPoste(d).verrou, 'utf8')).toBe(contenu);
  });

  it.each([
    ['vide', ''],
    ['du texte piégé', '\u001b[2Jpiege'],
    // Échappés en JSON : `JSON.parse` les lit, et c'est le schéma qui doit les refuser.
    ['un PID piégé', String.raw`{"depuis":"2026-11-24T08:00:00.000Z","pid":"\u001b[2J"}`],
    ['une date piégée', String.raw`{"depuis":"\u001b[2J","pid":12}`],
  ])('illisible (%s) : refus quand même, sans recopier son contenu', (_nom, contenu) => {
    writeFileSync(fichiersDuPoste(d).verrou, contenu);
    const e = refusDuVerrou();
    expect(e).toBeInstanceOf(VerrouTenu);
    expect(e.message).toContain('PID illisible');
    expect(e.message).not.toContain('\u001b');
    expect(e.message).not.toContain('piege');
    expect(readFileSync(fichiersDuPoste(d).verrou, 'utf8')).toBe(contenu);
  });

  it('rendre n’efface pas le verrou d’une autre commande, posé après un effacement à la main', () => {
    const rendre = prendreVerrou(d, () => T0, 4242);
    rmSync(fichiersDuPoste(d).verrou);
    const autre = '{"depuis":"2026-11-24T10:00:00.000Z","pid":4243}\n';
    writeFileSync(fichiersDuPoste(d).verrou, autre);
    rendre();
    expect(readFileSync(fichiersDuPoste(d).verrou, 'utf8')).toBe(autre);
  });

  it('rendre un verrou déjà effacé à la main ne lève pas', () => {
    const rendre = prendreVerrou(d, () => T0, 4242);
    rmSync(fichiersDuPoste(d).verrou);
    expect(rendre).not.toThrow();
  });

  it('une pose impossible (le dossier est un fichier) se dit, sans passer pour un verrou tenu', () => {
    const fichier = join(d, 'un-fichier');
    writeFileSync(fichier, 'x');
    let e: unknown;
    try { prendreVerrou(fichier, () => T0, 4242); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(ErreurDossier);
    expect(e).not.toBeInstanceOf(VerrouTenu);
    expect((e as Error).message).toContain('le verrou ne se pose pas');
  });
});
