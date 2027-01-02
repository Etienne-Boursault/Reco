/**
 * Ce que la commande `ecran` dit de `BLOQUE-RECUPERATION` (PR-07b-8, tranche 8.3, 23/11 ; plan PR-07b § 1.8, T-CONFLIT
 * § 3.15, § 5.8 : CONFLIT-T côté données, CONFLIT-5 ; PR07b-D19, D20, D36, D40). Les fichiers valides viennent du vrai
 * écrivain (`ecrireConflit`, `ecrireDefauts`) ; les fichiers cassés sont déposés à la main ; chaque attendu est en dur (F6).
 * K1 (aucun des deux fichiers lu hors du blocage) est joué dans `ecran.test.ts`, qui a l'espion des lectures.
 *
 * PR-07b-R1, tranche R1.4 (23/11, PR07bR-D4, C-2, D-3) : `motifAffiche` joue après `recuperationDe`, dont il lit `acceptable`,
 * et avant `borner` ; l'offre n'est gardée que sous K3 acceptable.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecran, MOTIF_MAX } from '../../src/publieur/ecran.ts';
import { SORTIE_MAX } from '../../src/publieur/lanceur.ts';
import { ecrireConflit, ecrireDefauts } from '../../src/publieur/fichiersConflit.ts';
import type { EntiteConflit } from '../../src/publieur/fichiersConflit.ts';

const ENTITES: EntiteConflit[] = [
  { table: 'oeuvres', cle: 'e1', ligne: 'C2', champs: [{ champ: 'titre', avant: 'Avant', publiee: 'Publiée', venus: 'Venus' }] },
  { table: 'liens', cle: 'l1', ligne: 'C5d', champs: [{ champ: 'rang', avant: 1, publiee: null, venus: 2 }] },
  { table: 'citations', cle: 'c1', ligne: 'I1', raison: 'la ligne a disparu' },
];
const CONFLIT = { v: 1, numero: 7, entites: ENTITES };
const PHRASES = ['premier défaut', 'second défaut'];
const K5 = { cas: 'conflit-illisible', fichier: 'imports/7.conflit.json' };
const K6 = { cas: 'defauts-illisibles', fichier: 'imports/defauts.json' };
const JOURNAL_K5 = '[publieur] imports/7.conflit.json : illisible ou hors de son schéma';
const JOURNAL_K6 = '[publieur] imports/defauts.json : illisible ou hors de son schéma';
const JOURNAL_K7 = '[publieur] imports/7.conflit.json et imports/defauts.json présents ensemble : un arrêt les a laissés, l’écran montre le conflit';

let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'ecran-conflit-'));
  mkdirSync(join(d, 'imports'));
  writeFileSync(join(d, 'BLOQUE-RECUPERATION'), JSON.stringify({ v: 1, le: '2026-11-23T10:00:00.000Z', motif: 'le motif du blocage' }));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const deposer = (nom: string, contenu: string): void => writeFileSync(join(d, 'imports', nom), contenu);
function lire(): { recuperation: unknown; journal: string[] } {
  const journal: string[] = [];
  const r = ecran(d, 'un', (l) => void journal.push(l));
  expect(r.fait).toBe(true);
  return { recuperation: r.donnees?.recuperation, journal };
}

describe('CONFLIT-T (T-CONFLIT, K2 à K7) : une issue fermée par ligne de la table', () => {
  it.each<[string, () => void, unknown, string[]]>([
    ['K2 : le conflit seul, ses trois valeurs et sa raison', () => ecrireConflit(d, 7, ENTITES), { cas: 'conflit', conflit: CONFLIT, plus: 0, plusImpossibles: 0 }, []],
    ['K3 : les défauts seuls, tels quels et dans leur ordre', () => ecrireDefauts(d, PHRASES), { cas: 'defauts', defauts: PHRASES, defautsCoupes: { enPlus: 0, tronques: 0, sansFichier: true }, acceptable: false }, []],
    ['K4 : aucun des deux fichiers', () => undefined, { cas: 'motif' }, []],
    ['K4 : le dossier imports/ absent', () => rmSync(join(d, 'imports'), { recursive: true }), { cas: 'motif' }, []],
    ['K5 : un conflit coupé, jamais une liste vide (CONFLIT-5)', () => deposer('7.conflit.json', '{"v":1,"numero":7,"entites":['), K5, [JOURNAL_K5]],
    ['K5 : un conflit hors schéma (sans entité)', () => deposer('7.conflit.json', '{"v":1,"numero":7,"entites":[]}'), K5, [JOURNAL_K5]],
    ['K5 : un numéro qui n’est pas celui du nom du fichier (F17)', () => deposer('7.conflit.json', JSON.stringify({ ...CONFLIT, numero: 8 })), K5, [JOURNAL_K5]],
    ['K5 : un conflit illisible l’emporte sur des défauts lisibles (pas de case)', () => (deposer('7.conflit.json', '{'), ecrireDefauts(d, PHRASES)), K5, [JOURNAL_K5]],
    ['K6 : des défauts coupés, jamais une liste vide (CONFLIT-5)', () => deposer('defauts.json', '{"v":1,"defauts":['), K6, [JOURNAL_K6]],
    ['K6 : des défauts hors schéma (liste vide)', () => deposer('defauts.json', '{"v":1,"defauts":[]}'), K6, [JOURNAL_K6]],
    ['K7 : les deux lisibles, le conflit et une ligne au journal', () => (ecrireConflit(d, 7, ENTITES), ecrireDefauts(d, PHRASES)), { cas: 'conflit-et-defauts', conflit: CONFLIT, plus: 0, plusImpossibles: 0 }, [JOURNAL_K7]],
    ['K7 : un conflit lisible et des défauts illisibles restent « aussi présents »', () => (ecrireConflit(d, 7, ENTITES), deposer('defauts.json', '{')), { cas: 'conflit-et-defauts', conflit: CONFLIT, plus: 0, plusImpossibles: 0 }, [JOURNAL_K7]],
  ])('%s', (_nom, preparer, recuperation, journal) => {
    preparer();
    expect(lire()).toEqual({ recuperation, journal });
  });

  it('plusieurs conflits : aucun choisi, K4 même avec des défauts lisibles, et le journal les nomme dans l’ordre', () => {
    ecrireConflit(d, 7, ENTITES);
    ecrireConflit(d, 3, ENTITES);
    ecrireDefauts(d, PHRASES);
    expect(lire()).toEqual({ recuperation: { cas: 'motif' }, journal: ['[publieur] imports/ : plusieurs conflits (3.conflit.json, 7.conflit.json), aucun choisi : l’écran dit le motif du blocage'] });
  });

  it('imports/ qui ne se liste pas : « illisible » avec son nom, jamais K4, et la raison au journal (F4)', () => {
    rmSync(join(d, 'imports'), { recursive: true });
    writeFileSync(join(d, 'imports'), 'pas un dossier');
    const { recuperation, journal } = lire();
    expect(recuperation).toEqual({ cas: 'conflit-illisible', fichier: 'imports/' });
    expect(journal).toEqual([expect.stringMatching(/^\[publieur\] imports\/ : la lecture du dossier échoue \(.+\)$/)]);
  });

  it('un fichier voisin d’imports/ n’est pas pris pour un conflit', () => {
    deposer('7.plan.json', '{}');
    expect(lire()).toEqual({ recuperation: { cas: 'motif' }, journal: [] });
  });
});

/** Un conflit de `n` entités, chacune d'une valeur de `taille` octets (T1-2, D39 : au-delà de 200, l'écran ne les montre pas toutes). */
const grosConflit = (n: number, taille: number): EntiteConflit[] =>
  Array.from({ length: n }, (_, i) => ({ table: 'oeuvres' as const, cle: `e${i}`, ligne: 'C2' as const, champs: [{ champ: 'titre', avant: 'a'.repeat(taille), publiee: 'p'.repeat(taille), venus: 'v'.repeat(taille) }] }));

describe('CONFLIT-CAP (T1-2, PR07b-8.T1-a, D39) : un très gros conflit ne rend pas l’écran inutilisable', () => {
  it('1 000 entités de 9 Kio : 200 montrées, « et 800 de plus », la ligne sous la borne de la sortie, le fichier entier', () => {
    ecrireConflit(d, 7, grosConflit(1000, 3000));
    expect(Buffer.byteLength(JSON.stringify({ texte: 'x', donnees: ecran(d, 'un', () => undefined).donnees }))).toBeLessThan(SORTIE_MAX);
    const { recuperation } = lire() as { recuperation: { cas: string; conflit: { numero: number; entites: { cle: string }[] }; plus: number } };
    expect([recuperation.cas, recuperation.conflit.numero, recuperation.conflit.entites.length, recuperation.conflit.entites[199].cle, recuperation.plus]).toEqual(['conflit', 7, 200, 'e199', 800]);
    expect(statSync(join(d, 'imports', '7.conflit.json')).size).toBeGreaterThan(SORTIE_MAX); // sans plafond, la ligne dépasserait
  });

  it('exactement 200 entités : toutes montrées, plus 0 ; 201 : « et 1 de plus » (K7 aussi)', () => {
    ecrireConflit(d, 7, grosConflit(200, 1));
    expect(lire().recuperation).toMatchObject({ cas: 'conflit', plus: 0 });
    ecrireConflit(d, 7, grosConflit(201, 1));
    ecrireDefauts(d, PHRASES);
    const { recuperation } = lire() as { recuperation: { conflit: { entites: unknown[] }; plus: number } };
    expect([recuperation, recuperation.conflit.entites.length, recuperation.plus]).toEqual([expect.objectContaining({ cas: 'conflit-et-defauts' }), 200, 1]);
  });

  const poserMotif = (motif: string): void => writeFileSync(join(d, 'BLOQUE-RECUPERATION'), JSON.stringify({ v: 1, le: '2026-11-23T10:00:00.000Z', motif }));
  const motifRendu = (): string => ecran(d, 'un', () => undefined).donnees?.blocages[0].motif as string;

  it('T2-1 : le motif trop long garde sa tête et sa fin, coupe le milieu, et ne compte que les caractères coupés', () => {
    poserMotif(`${'a'.repeat(1500)}${'b'.repeat(1500)}`);
    const dit = motifRendu();
    const [tete, coupes, fin] = /^(a+) … (\d+) caractères de plus … (b+)$/.exec(dit)?.slice(1, 4) ?? [];
    expect(dit.length).toBeLessThanOrEqual(MOTIF_MAX);
    expect(dit.length).toBeGreaterThan(MOTIF_MAX - 5);
    expect(Number(coupes) + tete.length + fin.length).toBe(3000);
  });

  it('T2-1 : la conduite et la panne, à la fin d’un motif qui nomme mille entités, restent lisibles', () => {
    const motif = `la publication n° 7 : ${Array.from({ length: 1000 }, (_, i) => `oeuvres e${i} (C2) : titre`).join(' ; ')} : BLOQUE-RECUPERATION posé ; corriger, lever ; défauts non écrits (EACCES)`;
    poserMotif(motif);
    const dit = motifRendu();
    expect(dit.length).toBeLessThanOrEqual(MOTIF_MAX);
    expect(dit.startsWith('la publication n° 7 : oeuvres e0 (C2) : titre ; oeuvres e1')).toBe(true);
    expect(dit.endsWith('défauts non écrits (EACCES)')).toBe(true);
    expect(ecran(d, 'un', () => undefined).texte).toContain(dit);
  });

  it('un motif court reste entier, et celui qui tient pile dans la borne aussi', () => {
    poserMotif('z'.repeat(MOTIF_MAX));
    expect(motifRendu()).toBe('z'.repeat(MOTIF_MAX));
  });

  it('T2-1, T-MOTIF : la réécriture du motif se fait avant la borne : plus long que la borne avant, il tient après, entier', () => {
    const conduite = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart)';
    const offre = ' ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';
    poserMotif(`${'a'.repeat(1870)} ; ${conduite}${offre} ; fin`);
    expect(motifRendu()).toBe(`${'a'.repeat(1870)} ; RECUPERATION-EN-ATTENTE n’est plus posé : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications ; fin`);
  });

  it('T2-3 : une coupe ne tombe jamais au milieu d’une paire de substituts, ni en fin de tête ni en début de fin', () => {
    for (let avant = 0; avant < 4; avant++) {
      for (let apres = 0; apres < 4; apres++) {
        poserMotif(`${'a'.repeat(avant)}${'😀'.repeat(1500)}${'a'.repeat(apres)}`);
        const r = ecran(d, 'un', () => undefined);
        const dit = r.donnees?.blocages[0].motif as string;
        expect(dit.isWellFormed()).toBe(true);
        expect(dit.length).toBeLessThanOrEqual(MOTIF_MAX);
        const ligne = JSON.stringify({ texte: r.texte, donnees: r.donnees });
        expect(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(ligne, 'utf8'))).toBe(ligne);
      }
    }
  });

  it('T2-2 : `plusImpossibles` compte, parmi les entités coupées, les impossibles (K2 et K7)', () => {
    const impossible = (i: number): EntiteConflit => ({ table: 'citations', cle: `i${i}`, ligne: 'I1', raison: 'disparue' });
    ecrireConflit(d, 7, [...grosConflit(200, 1), impossible(0), ...grosConflit(1, 1).map((e) => ({ ...e, cle: 'z' })), impossible(1)]);
    expect(lire().recuperation).toMatchObject({ cas: 'conflit', plus: 3, plusImpossibles: 2 });
    ecrireDefauts(d, PHRASES);
    expect(lire().recuperation).toMatchObject({ cas: 'conflit-et-defauts', plus: 3, plusImpossibles: 2 });
    ecrireConflit(d, 7, grosConflit(201, 1));
    expect(lire().recuperation).toMatchObject({ plus: 1, plusImpossibles: 0 });
  });
});

describe('CONFLIT-ACCEPTER (T1-4, T1-5, PR07b-8.T1-a) : l’offre d’accepter l’écart se calcule ici', () => {
  const OFFRE = ' ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';
  const motifDe = (): string => ecran(d, 'un', () => undefined).donnees?.blocages.find((b) => b.nom === 'BLOQUE-RECUPERATION')?.motif as string;
  const poserMotif = (motif: string): void => writeFileSync(join(d, 'BLOQUE-RECUPERATION'), JSON.stringify({ v: 1, le: '2026-11-23T10:00:00.000Z', motif }));

  it('T1-5 : `acceptable` vaut vrai si RECUPERATION-EN-ATTENTE est un fichier posé ; faux s’il manque ou si c’est un dossier', () => {
    ecrireDefauts(d, PHRASES);
    expect(lire().recuperation).toMatchObject({ cas: 'defauts', acceptable: false });
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"m"}');
    expect(lire().recuperation).toMatchObject({ cas: 'defauts', acceptable: true });
    rmSync(join(d, 'RECUPERATION-EN-ATTENTE'));
    mkdirSync(join(d, 'RECUPERATION-EN-ATTENTE'));
    expect(lire().recuperation).toMatchObject({ cas: 'defauts', acceptable: false });
  });

  const CONDUITE = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart)';
  const R6 = `contrôle en défaut : x ; ${CONDUITE}${OFFRE} ; fin`;
  const SANS_OFFRE = `contrôle en défaut : x ; ${CONDUITE} ; fin`;
  const poserAttente = (): void => writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"m"}');

  it('T1-4, C-2 (M4) : sans RECUPERATION-EN-ATTENTE, ni l’offre ni « le contrôle se refait » ; même avec des défauts encore là (effacement à la main), rien ne dit « accepté »', () => {
    poserMotif(R6);
    const reste = 'contrôle en défaut : x ; RECUPERATION-EN-ATTENTE n’est plus posé : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications ; fin';
    expect(motifDe()).toBe(reste);
    ecrireDefauts(d, PHRASES);
    expect(motifDe()).toBe(reste);
    expect(motifDe()).not.toMatch(/accept/i);
  });

  it('M2 : K3 acceptable : l’offre et la conduite restent', () => {
    poserMotif(R6);
    poserAttente();
    ecrireDefauts(d, PHRASES);
    expect(motifDe()).toBe(R6);
  });

  it.each<[string, () => void]>([
    ['K2 : un conflit', () => ecrireConflit(d, 7, ENTITES)],
    ['K4 : aucun fichier', () => undefined],
    ['K5 : un conflit illisible', () => deposer('7.conflit.json', '{')],
    ['K6 : des défauts illisibles', () => deposer('defauts.json', '{')],
    ['K7 : un conflit et des défauts', () => (ecrireConflit(d, 7, ENTITES), ecrireDefauts(d, PHRASES))],
  ])('D-3 (M3) : RECUPERATION-EN-ATTENTE posé, %s : l’écran ne peut pas accepter, l’offre est retirée, la conduite reste', (_nom, preparer) => {
    poserMotif(R6);
    poserAttente();
    preparer();
    expect(motifDe()).toBe(SANS_OFFRE);
  });

  it('D-3 (M3) : K3 dont RECUPERATION-EN-ATTENTE est un dossier (pas acceptable) : l’offre est retirée', () => {
    poserMotif(R6);
    mkdirSync(join(d, 'RECUPERATION-EN-ATTENTE'));
    ecrireDefauts(d, PHRASES);
    expect(motifDe()).toBe(SANS_OFFRE);
  });

  it('M1 : le motif d’un conflit d’import reste intact, RECUPERATION-EN-ATTENTE posé ou non', () => {
    const conflit = 'import n° 7 : conflit, voir imports/7.conflit.json';
    poserMotif(conflit);
    ecrireConflit(d, 7, ENTITES);
    expect(motifDe()).toBe(conflit);
    poserAttente();
    expect(motifDe()).toBe(conflit);
  });
});

describe('T2-4, L-9, M-5 (PR07bR-D13, 23/11) : des défauts coupés à l’affichage ne s’acceptent pas', () => {
  const poser = (): void => writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"m"}');
  const enDossier = (): void => mkdirSync(join(d, 'RECUPERATION-EN-ATTENTE'));
  const rien = (): void => undefined;
  const PLEINS = Array.from({ length: 200 }, () => 'x'.repeat(500));
  const UN_DE_TROP = Array.from({ length: 201 }, (_, i) => `d${i}`);
  const LONG = ['x'.repeat(501), 'court'];
  const LONG_COUPE = [`${'x'.repeat(499)}…`, 'court'];

  it.each<[string, string[], () => void, string[], { enPlus: number; tronques: number; sansFichier: boolean }, boolean]>([
    ['B1 : 200 défauts de 500 caractères, posé et fichier', PLEINS, poser, PLEINS, { enPlus: 0, tronques: 0, sansFichier: false }, true],
    ['B2 : 201 défauts', UN_DE_TROP, poser, UN_DE_TROP.slice(0, 200), { enPlus: 1, tronques: 0, sansFichier: false }, false],
    ['B2 : un défaut de 501 caractères', LONG, poser, LONG_COUPE, { enPlus: 0, tronques: 1, sansFichier: false }, false],
    ['B2 bis : coupés, posé en dossier', UN_DE_TROP, enDossier, UN_DE_TROP.slice(0, 200), { enPlus: 1, tronques: 0, sansFichier: true }, false],
    ['B2 bis : coupés, non posé', LONG, rien, LONG_COUPE, { enPlus: 0, tronques: 1, sansFichier: true }, false],
    ['B3 : entiers, posé en dossier', PHRASES, enDossier, PHRASES, { enPlus: 0, tronques: 0, sansFichier: true }, false],
    ['B4 : entiers, non posé', PHRASES, rien, PHRASES, { enPlus: 0, tronques: 0, sansFichier: true }, false],
  ])('%s', (_nom, defauts, attente, montres, defautsCoupes, acceptable) => {
    ecrireDefauts(d, defauts);
    attente();
    expect(lire().recuperation).toEqual({ cas: 'defauts', defauts: montres, defautsCoupes, acceptable });
  });

  it('un défaut au-delà des 200 montrés compte en plus, jamais en coupé', () => {
    ecrireDefauts(d, [...Array.from({ length: 200 }, () => 'court'), 'x'.repeat(501)]);
    poser();
    expect(lire().recuperation).toMatchObject({ defautsCoupes: { enPlus: 1, tronques: 0, sansFichier: false }, acceptable: false });
  });

  it('la coupe ne tombe pas dans une paire de substituts : un demi-caractère ne s’encode pas en UTF-8 (T2-3 de 07b-8)', () => {
    ecrireDefauts(d, [`${'x'.repeat(498)}😀${'y'.repeat(10)}`]);
    expect(lire().recuperation).toMatchObject({ defauts: [`${'x'.repeat(498)}…`] });
  });

  it('B2 : le motif n’offre plus d’accepter l’écart', () => {
    const offre = ' ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';
    const conduite = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart)';
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), JSON.stringify({ v: 1, le: '2026-11-23T10:00:00.000Z', motif: `contrôle en défaut : x ; ${conduite}${offre}` }));
    ecrireDefauts(d, UN_DE_TROP);
    poser();
    const motif = ecran(d, 'un', () => undefined).donnees?.blocages.find((b) => b.nom === 'BLOQUE-RECUPERATION')?.motif;
    expect(motif).toBe(`contrôle en défaut : x ; ${conduite}`);
  });

  /** Un `defauts.json` valide d'exactement `octets` octets. */
  const deTaille = (octets: number): string => {
    const vide = '{"v":1,"defauts":[""]}';
    return `{"v":1,"defauts":["${'x'.repeat(octets - vide.length)}"]}`;
  };

  it('B5 : un fichier de plus de 1 Mio n’est pas lu : K6, et le journal dit pourquoi (F4)', () => {
    deposer('defauts.json', deTaille(1024 * 1024 + 1));
    poser();
    const { recuperation, journal } = lire();
    expect(recuperation).toEqual(K6);
    expect(journal).toEqual([`[publieur] imports/defauts.json : plus de ${1024 * 1024} octets, non lu`]);
  });

  it('B5 : à 1 Mio tout juste, le fichier se lit encore, et son défaut trop long est coupé', () => {
    deposer('defauts.json', deTaille(1024 * 1024));
    poser();
    expect(lire().recuperation).toMatchObject({ cas: 'defauts', defautsCoupes: { enPlus: 0, tronques: 1, sansFichier: false }, acceptable: false });
  });

  it('un fichier de 5 Mio ne fait pas dépasser `SORTIE_MAX` à la sortie de `/ecran`', () => {
    ecrireDefauts(d, Array.from({ length: 5000 }, () => 'x'.repeat(1000)));
    poser();
    const r = ecran(d, 'un', () => undefined);
    expect(r.donnees?.recuperation).toEqual(K6);
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThan(SORTIE_MAX);
  });
});
