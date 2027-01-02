/**
 * Le port d'écriture branché sur `tools/importer_publication.py` (plan PR-07v § 4.6.4, étapes 3 et 5 ; PR07v-D226 ;
 * la table 1 de 07v-6b au journal du plan, § 26.1.0) : `lireSortie` lit chaque issue du fils (S1 à S7) ; l'écrivain
 * lance la commande de chaque étape avec ses options, `cwd` `tools/`, `PYTHONIOENCODING=utf-8`, la commande de
 * `RECO_PYTHON`. Les sorties du fils sont écrites ici à la main (F6) ; un seul cas lance un vrai processus (S1).
 */
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeSync, openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { commandePython, descripteurFichier, ecrivainPython, lancerPython, lireSortie, optionsDescripteursDuTour, travailDeLaCommande } from '../../src/publieur/ecrivainPython.ts';
import type { Lancement, Lancer } from '../../src/publieur/ecrivainPython.ts';
import type { PlanImport } from '../../src/publieur/recuperer.ts';

const QUI = 'l’écrivain des données de travail (python)';
const sortie = (status: number | null, stdout: string, o: Partial<Lancement> = {}): Lancement => ({ status, signal: null, stdout, stderr: '', ...o });
const ligne = (fait: boolean, texte: string): string => `${JSON.stringify({ fait, texte, ecrits: [] })}\r\n`;
const PLAN = { numero: 42 } as PlanImport;
const TOOLS = resolve(import.meta.dirname, '..', '..', 'tools');

describe('lireSortie (table 1 de 07v-6b, D226)', () => {
  it('S3 : code 0 et fait vrai : fait, le texte de l’écrivain ; la fin de ligne de Windows ne compte pas', () => {
    expect(lireSortie('python', sortie(0, ligne(true, 'publication n° 42 : rien à écrire, 5 déjà faits')))).toEqual({ fait: true, texte: 'publication n° 42 : rien à écrire, 5 déjà faits' });
  });

  it('S4 : code 4 et fait faux : attendre (le verrou de la chaîne tenu ailleurs)', () => {
    expect(lireSortie('python', sortie(4, ligne(false, 'Le review_server tourne actuellement')))).toEqual({ fait: false, attendre: true, texte: 'Le review_server tourne actuellement' });
  });

  it('S5 : codes 1, 2 et 3 et fait faux : un refus, le texte de l’écrivain tel quel', () => {
    for (const code of [1, 2, 3]) expect(lireSortie('python', sortie(code, ligne(false, `arrêt ${code}`)))).toEqual({ fait: false, texte: `arrêt ${code}` });
  });

  it('S1 : le fils ne se lance pas ou ne finit pas (erreur de Node) : un refus qui le dit, même avec un code', () => {
    expect(lireSortie('python', sortie(null, '', { error: new Error('spawnSync python ENOENT') }))).toEqual({ fait: false, texte: `${QUI} ne se lance pas ou ne finit pas : spawnSync python ENOENT` });
  });

  it('S1, T1-6 (D234) : un fils arrêté par une borne (durée ETIMEDOUT, sortie ENOBUFS) a pu écrire : le refus le dit, comme S2 : rejouer le même plan suffit', () => {
    const REJOUER = ' ; ce qui est écrit vaut l’après ou l’avant, rejouer le même plan suffit';
    const borne = (code: string): Error => Object.assign(new Error(`spawnSync python ${code}`), { code });
    expect(lireSortie('python', sortie(null, '', { signal: 'SIGTERM', error: borne('ETIMEDOUT') }))).toEqual({ fait: false, texte: `${QUI} ne se lance pas ou ne finit pas : spawnSync python ETIMEDOUT${REJOUER}` });
    expect(lireSortie('python', sortie(0, ligne(true, 'fait'), { error: borne('ENOBUFS') }))).toEqual({ fait: false, texte: `${QUI} ne se lance pas ou ne finit pas : spawnSync python ENOBUFS${REJOUER}` });
    expect(lireSortie('python', sortie(null, '', { error: borne('ENOENT') })).texte).not.toContain('rejouer');
  });

  it('S2 : le fils tué par un signal : un refus, jamais un succès', () => {
    expect(lireSortie('python', sortie(null, ligne(true, 'fait'), { signal: 'SIGKILL' }))).toEqual({ fait: false, texte: `${QUI} tué (SIGKILL) : ce qui est écrit vaut l’après ou l’avant, rejouer le même plan suffit` });
    expect(lireSortie('python', sortie(null, ''))).toEqual({ fait: false, texte: `${QUI} tué (sans signal) : ce qui est écrit vaut l’après ou l’avant, rejouer le même plan suffit` });
  });

  it('S6 : une sortie illisible (vide, deux lignes, pas du JSON, une autre forme) : un refus qui cite la sortie et la fin de l’erreur standard', () => {
    const cas: [string, string][] = [
      ['', ''], [`${ligne(true, 'a')}${ligne(true, 'b')}`, `${ligne(true, 'a')}${ligne(true, 'b')}`.trim()], ['Traceback', 'Traceback'],
      ['{"fait":"oui","texte":"x"}', '{"fait":"oui","texte":"x"}'], ['{"fait":true,"texte":""}', '{"fait":true,"texte":""}'], ['[true]', '[true]'], ['null', 'null'],
      ['{"fait":true,\n"texte":"x"}', '{"fait":true,\n"texte":"x"}'], // un JSON valide, mais sur deux lignes
    ];
    for (const [out, cite] of cas) expect(lireSortie('python', sortie(0, out))).toEqual({ fait: false, texte: `${QUI} : sortie illisible (code 0) : « ${cite} »` });
    expect(lireSortie('python', sortie(2, 'x', { stderr: `${'a'.repeat(400)}\nZeroDivisionError\n` }))).toEqual({ fait: false, texte: `${QUI} : sortie illisible (code 2) : « x » ; erreur standard : …${`${'a'.repeat(400)}\nZeroDivisionError`.slice(-300)}` });
    expect(lireSortie('python', sortie(1, '', { stderr: 'Traceback\nKeyError\n' })).texte).toBe(`${QUI} : sortie illisible (code 1) : «  » ; erreur standard : Traceback\nKeyError`);
    expect(lireSortie('python', sortie(0, 'é'.repeat(400))).texte).toBe(`${QUI} : sortie illisible (code 0) : « ${'é'.repeat(300)}… »`);
  });

  it('S7 : un code et fait en désaccord, ou un code inconnu : un refus (F4)', () => {
    const cas: [number, boolean][] = [[0, false], [1, true], [4, true], [5, false], [127, false]];
    for (const [code, fait] of cas) expect(lireSortie('python', sortie(code, ligne(fait, 'dit')))).toEqual({ fait: false, texte: `${QUI} : code ${code} et fait ${fait} ne s’accordent pas : dit` });
  });
});

describe('ecrivainPython : la commande de chaque étape', () => {
  const lancements: { commande: string; args: readonly string[]; cwd: string; env: Readonly<Record<string, string | undefined>> }[] = [];
  const espion = (rendu: Lancement): Lancer => (commande, args, o) => (lancements.push({ commande, args, ...o }), rendu);
  const o = { dossier: join('/p', 'publication'), contenu: '/donnees', source: 'un', sortieChaine: '/sortie', registre: '/donnees/registre-oeuvres.json' };

  it('étape 3 : --etape champs, le plan de imports/, les données, la source et la sortie de la chaîne ; cwd tools/, PYTHONIOENCODING, RECO_PYTHON', () => {
    lancements.length = 0;
    const e = ecrivainPython({ ...o, env: { RECO_PYTHON: 'py-du-test', PATH: '/bin' }, lancer: espion(sortie(0, ligne(true, 'écrit'))) });
    expect(e.ecrire(PLAN)).toEqual({ fait: true, texte: 'écrit' });
    expect(lancements).toEqual([{
      commande: 'py-du-test', args: ['importer_publication.py', '--etape', 'champs', '--plan', join('/p', 'publication', 'imports', '42.json'), '--contenu', '/donnees', '--source', 'un', '--sortie-chaine', '/sortie'],
      cwd: TOOLS, env: { RECO_PYTHON: 'py-du-test', PATH: '/bin', PYTHONIOENCODING: 'utf-8' },
    }]);
  });

  it('étape 5 : --etape identifiants et le registre ; le texte d’un refus nomme la commande lancée', () => {
    lancements.length = 0;
    const e = ecrivainPython({ ...o, env: { RECO_PYTHON: 'py-du-test' }, lancer: espion(sortie(9, ligne(false, 'non'))) });
    expect(e.identifiants(PLAN)).toEqual({ fait: false, texte: 'l’écrivain des données de travail (py-du-test) : code 9 et fait false ne s’accordent pas : non' });
    expect(lancements.map((l) => l.args)).toEqual([['importer_publication.py', '--etape', 'identifiants', '--plan', join('/p', 'publication', 'imports', '42.json'), '--contenu', '/donnees', '--source', 'un', '--registre', '/donnees/registre-oeuvres.json', '--sortie-chaine', '/sortie']]);
  });

  it('la commande Python suit la règle du dépôt : RECO_PYTHON, sinon python sous Windows et python3 ailleurs', () => {
    expect([commandePython({ RECO_PYTHON: 'p' }, 'linux'), commandePython({}, 'win32'), commandePython({}, 'linux')]).toEqual(['p', 'python', 'python3']);
  });

  it('D227 : le vrai lancement lit une sortie de 2 Mo (au-delà de la borne de 1 Mo de Node par défaut), en UTF-8', () => {
    const texte = `é${'x'.repeat(2 * 1024 * 1024)}`;
    const p = lancerPython(process.execPath, ['-e', 'process.stdout.write(JSON.stringify({ fait: true, texte: "é" + "x".repeat(2 * 1024 * 1024) }) + "\\n")'], { cwd: TOOLS, env: process.env });
    expect(lireSortie('node', p)).toEqual({ fait: true, texte });
  });

  const TOUR = { RECO_TOUR_VERROU: '1' };
  const DIX = { stdio: ['pipe', 'pipe', 'pipe', 'ignore', 'ignore', 'ignore', 'ignore', 7, 'ignore', 9] };

  it('H15 (PR-ATELIER, 25/11/2026) : dans un tour (variable à 1), 7 et 9 des fichiers ordinaires : le fils les reçoit aux mêmes numéros', () => {
    expect(optionsDescripteursDuTour(TOUR, () => true)).toEqual(DIX);
  });

  it('H15, T1-2 : sans la variable, même des descripteurs 7 et 9 ordinaires ne donnent aucun stdio (ceux d’un Node hors tour)', () => {
    expect(optionsDescripteursDuTour({}, () => true)).toEqual({});
    expect(optionsDescripteursDuTour({ RECO_TOUR_VERROU: '0' }, () => true)).toEqual({});
  });

  it('H15, T1-2 : la variable posée, un descripteur qui n’est pas un fichier ordinaire (7 ou 9) : aucun stdio', () => {
    expect(optionsDescripteursDuTour(TOUR, (fd) => fd === 7)).toEqual({});
    expect(optionsDescripteursDuTour(TOUR, (fd) => fd === 9)).toEqual({});
  });

  it('26/11/2026 : `tubes` donne les trois premiers descripteurs (7 et 9 inchangés) ; sans tour, toujours aucun stdio', () => {
    expect(optionsDescripteursDuTour(TOUR, () => true, ['pipe', 'ignore', 'ignore'])).toEqual({ stdio: ['pipe', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 7, 'ignore', 9] });
    expect(optionsDescripteursDuTour({}, () => true, ['pipe', 'ignore', 'ignore'])).toEqual({});
    expect(optionsDescripteursDuTour(TOUR, (fd) => fd === 9, ['pipe', 'ignore', 'ignore'])).toEqual({});
  });

  it('H15 : descripteurFichier lit l’état réel (un fichier ordinaire ouvert, un dossier, un fermé)', () => {
    const fd = openSync(fileURLToPath(import.meta.url), 'r');
    expect(descripteurFichier(fd)).toBe(true);
    closeSync(fd);
    expect(descripteurFichier(fd)).toBe(false);
    const dossier = openSync(TOOLS, 'r');
    expect(descripteurFichier(dossier)).toBe(false);
    closeSync(dossier);
  });

  it('S1 avec un vrai lancement : une commande introuvable est un refus nommé, rien ne lève', () => {
    const e = ecrivainPython({ ...o, env: { ...process.env, RECO_PYTHON: join(TOOLS, 'introuvable-07v-6b') } });
    expect(e.ecrire(PLAN)).toEqual({ fait: false, texte: expect.stringMatching(/^l’écrivain des données de travail \(.*introuvable-07v-6b\) ne se lance pas ou ne finit pas : .*ENOENT/) });
  });
});

describe('travailDeLaCommande : ce que reçoit recuperer sur venus (D188, D228)', () => {
  it('l’écrivain est celui de Python (pas celui qui refuse), le registre est registre-oeuvres.json des données de travail, la sortie de la chaîne celle de la commande', () => {
    const t = travailDeLaCommande({ dossier: '/p/publication', contenu: '/donnees', source: 'un', sortieChaine: '/sortie', communes: [], env: { RECO_PYTHON: join(TOOLS, 'introuvable-07v-6b') }, ecrire: () => undefined });
    expect([t.registre, t.sortieChaine]).toEqual([join('/donnees', 'registre-oeuvres.json'), '/sortie']);
    expect(t.ecrivain.identifiants(PLAN).texte).toMatch(/^l’écrivain des données de travail \(.*introuvable-07v-6b\) ne se lance pas/);
  });
});
