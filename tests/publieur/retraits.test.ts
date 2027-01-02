/**
 * Les retraits d'épisodes, les deux journaux et la marque, sur les fichiers seuls (plan PR-07v
 * § 4.3.2, § 7.3 et § 17.0 ; PR07v-D13, D14, D38) : les lignes RE-0 à RE-5 et TR-1 à TR-4 de la
 * table du § 17.0, EVT-V3 (le second retrait refusé), EVT-V4 (le rejeu au-delà de `jusqua`),
 * EVT-V5 (le journal des identifiants écrit par Python, lu ici, F1), les lignes en attente et la
 * marque (MA-2, cas 15). Les fichiers attendus sont écrits en dur (F6). Les cas contre le site :
 * `evenements.test.ts`.
 * Revue 1 de 07v-3a (19/11) : l'état absent n'est plus créé par une commande (R-6, PR07v-D101) ;
 * les messages disent ce qui est fait (R-7, D105) ; un GUID `__proto__` reste une clé (R-9, D104) ;
 * une marque coupée en pleine écriture se finit, une autre ligne coupée arrête (R-3, D99, MQ-4 et
 * MQ-5 du § 17.7.0) ; la table de cas des événements d'identifiant partagée avec pytest (R-2, D100).
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { controlerEvenements } from '../../src/lib/catalog/evenements.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { etatDesRetraits, evenementsEnAttente, LIGNE_IDENTIFIANT, lireIdentifiants, oeuvresRetireesEnAttente, poserMarque, problemeDesMarques, retablir, retirer } from '../../src/publieur/retraits.ts';

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'evenements-identifiants.jsonl');
const CAS = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'identifiants-cas.json');
const T = Date.parse('2026-11-19T10:00:00.000Z');
const LE = '2026-11-19T10:00:00.000Z';
let d: string;
const f = (nom: string): string => join(d, nom);
const lire = (nom: string): string => readFileSync(f(nom), 'utf8');
const RETIRE_E5 = `{"guid":"e5","le":"${LE}","motif":"doublon","type":"retirerEpisode"}\n`;
const RETABLI_E5 = `{"guid":"e5","le":"${LE}","type":"retablirEpisode"}\n`;
const VIDE = '{"episodes":{},"jusqua":0,"source":"un","v":1}\n';
const RETIRE = 'retrait noté au journal ; le site ne le retire qu’à la confirmation d’un lot qui porte cet événement';
const RETABLI = 'rétablissement noté au journal ; le site ne le rétablit qu’à la confirmation d’un lot qui porte cet événement, et seulement s’il est déjà publié ou finalisé';

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'retraits-'));
  // L'état vide, comme l'amorçage le crée (D101).
  writeFileSync(f('retraits-episodes.json'), VIDE);
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('les commandes de retrait (§ 17.0, TR-1 à TR-4)', () => {
  it('TR-1 : retirer un épisode : la ligne, puis l’état, en JSON canonique et LF ; le message dit ce qui est fait (R-7)', () => {
    expect(retirer(d, 'un', 'e5', 'doublon', T)).toEqual({ fait: true, texte: `épisode e5 : ${RETIRE}` });
    expect(lire('evenements-episodes.jsonl')).toBe(RETIRE_E5);
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"e5":{"etat":"retire","le":"${LE}","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n`);
  });

  it('TR-2, EVT-V3 : un second retrait du même épisode est refusé, et rien n’est écrit', () => {
    retirer(d, 'un', 'e5', 'doublon', T);
    const avant = [lire('evenements-episodes.jsonl'), lire('retraits-episodes.json')];
    expect(retirer(d, 'un', 'e5', 'encore', T)).toEqual({ fait: false, texte: 'épisode e5 déjà retiré : rien n’est écrit' });
    expect([lire('evenements-episodes.jsonl'), lire('retraits-episodes.json')]).toEqual(avant);
  });

  it('TR-3 : rétablir un épisode retiré ; TR-4 : rétablir un épisode qui ne l’est pas est refusé', () => {
    expect(retablir(d, 'un', 'e5', T)).toEqual({ fait: false, texte: 'épisode e5 pas retiré : rien n’est écrit' });
    expect([existsSync(f('evenements-episodes.jsonl')), lire('retraits-episodes.json')]).toEqual([false, VIDE]);
    retirer(d, 'un', 'e5', 'doublon', T);
    expect(retablir(d, 'un', 'e5', T)).toEqual({ fait: true, texte: `épisode e5 : ${RETABLI}` });
    expect(lire('evenements-episodes.jsonl')).toBe(RETIRE_E5 + RETABLI_E5);
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"e5":{"etat":"retabli","le":"${LE}"}},"jusqua":2,"source":"un","v":1}\n`);
    expect(retablir(d, 'un', 'e5', T).fait).toBe(false);
    expect(retirer(d, 'un', 'e5', 'de nouveau', T).fait).toBe(true);
  });
});

describe('l’état des retraits et son rejeu (§ 17.0, RE-1 à RE-5 ; D38)', () => {
  it('RE-1 : un état illisible, hors schéma ou d’une autre source arrête, le nomme, et rien n’est écrit', () => {
    for (const texte of ['{', '{"v":1,"source":"un","jusqua":0,"episodes":{},"plus":1}\n', '{"v":1,"source":"deux","jusqua":0,"episodes":{}}\n']) {
      writeFileSync(f('retraits-episodes.json'), texte);
      expect(() => retirer(d, 'un', 'e5', 'doublon', T)).toThrow(ErreurDossier);
      expect(() => retirer(d, 'un', 'e5', 'doublon', T)).toThrow(/^retraits-episodes\.json : /);
      expect([existsSync(f('evenements-episodes.jsonl')), lire('retraits-episodes.json')]).toEqual([false, texte]);
    }
    expect(() => etatDesRetraits(d, 'un')).toThrow('retraits-episodes.json : d’une autre source (deux), pas de un');
  });

  it('RE-0 (R-6, D101) : l’état absent arrête la préparation et les deux commandes, qui disent qui le crée ; rien n’est écrit, même sous une autre --source', () => {
    rmSync(f('retraits-episodes.json'));
    const absent = 'retraits-episodes.json : absent ; l’amorçage (node scripts/amorcer.ts) le crée, avec la source de la chaîne (à la main : {"v":1,"source":"<la source>","jusqua":0,"episodes":{}}) ; rien n’est écrit';
    expect(() => etatDesRetraits(d, 'un')).toThrow(new ErreurDossier(absent));
    expect(() => retirer(d, 'autre', 'e5', 'doublon', T)).toThrow(new ErreurDossier(absent));
    expect(() => retablir(d, 'un', 'e5', T)).toThrow(new ErreurDossier(absent));
    expect([existsSync(f('retraits-episodes.json')), existsSync(f('evenements-episodes.jsonl'))]).toEqual([false, false]);
  });

  it('R-9 (D104) : un GUID __proto__ est une clé comme une autre : retiré, relu, refusé une seconde fois, rétabli', () => {
    expect(retirer(d, 'un', '__proto__', 'doublon', T).fait).toBe(true);
    expect(lire('retraits-episodes.json')).toBe(`{"episodes":{"__proto__":{"etat":"retire","le":"${LE}","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n`);
    expect(Object.keys(etatDesRetraits(d, 'un').episodes)).toEqual(['__proto__']);
    expect(retirer(d, 'un', '__proto__', 'encore', T).fait).toBe(false);
    expect(retablir(d, 'un', '__proto__', T).fait).toBe(true);
  });

  it('RE-3, EVT-V4 : deux lignes au-delà de jusqua sont rejouées dans l’ordre, puis l’état réécrit', () => {
    writeFileSync(f('evenements-episodes.jsonl'), RETIRE_E5 + RETABLI_E5 + RETIRE_E5.replace('e5', 'e6'));
    writeFileSync(f('retraits-episodes.json'), `{"episodes":{"e5":{"etat":"retire","le":"${LE}","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n`);
    expect(etatDesRetraits(d, 'un').episodes).toEqual({ e5: { etat: 'retabli', le: LE }, e6: { etat: 'retire', le: LE, motif: 'doublon' } });
    expect(JSON.parse(lire('retraits-episodes.json')).jusqua).toBe(3);
    // La commande suivante voit l'état rejoué : e6 est déjà retiré.
    expect(retirer(d, 'un', 'e6', 'doublon', T).fait).toBe(false);
  });

  it('RE-4 : jusqua au-delà du journal est impossible : arrêt, rien n’est écrit', () => {
    writeFileSync(f('evenements-episodes.jsonl'), RETIRE_E5);
    writeFileSync(f('retraits-episodes.json'), '{"episodes":{},"jusqua":2,"source":"un","v":1}\n');
    expect(() => retirer(d, 'un', 'e6', 'doublon', T)).toThrow('retraits-episodes.json reflète 2 lignes, evenements-episodes.jsonl n’en a que 1 : un journal plus court que l’état (une restauration ?), à réparer');
    expect(lire('evenements-episodes.jsonl')).toBe(RETIRE_E5);
  });

  it('RE-5 : une dernière ligne pas finie n’est pas lue, et la commande refuse d’ajouter (D70) : le journal reste tel quel', () => {
    writeFileSync(f('evenements-episodes.jsonl'), `${RETIRE_E5}{"guid":"e6","le"`);
    expect(etatDesRetraits(d, 'un').jusqua).toBe(1);
    expect(() => retirer(d, 'un', 'e7', 'doublon', T)).toThrow(/la dernière ligne n’est pas finie/);
    expect(lire('evenements-episodes.jsonl')).toBe(`${RETIRE_E5}{"guid":"e6","le"`);
  });
});

describe('les lignes en attente et la marque (§ 4.3.2, § 17.0 ; EVT-V5, MA-2, cas 15)', () => {
  const identifiants = (): string => {
    copyFileSync(FIXTURE, f('identifiants.jsonl'));
    return f('identifiants.jsonl');
  };

  it('EVT-V5 : le journal écrit par Python se lit ici ; une dernière ligne sans LF n’est pas lue', () => {
    const j = identifiants();
    const lues = lireIdentifiants(j);
    expect(lues.map((l) => l.type)).toEqual(['emettre', 'fusionner', 'scinder', 'supprimer']);
    expect(lues[0]).toEqual({ type: 'emettre', id: 'matrix', cles: [['tmdb', '603']], le: '2026-11-19T10:00:00.000Z' });
    writeFileSync(j, `${readFileSync(j, 'utf8')}{"id":"x","le":"2026-11-19T10:00:04.000Z","type":"supp`);
    expect(lireIdentifiants(j)).toHaveLength(4);
    expect(lireIdentifiants(f('absent.jsonl'))).toEqual([]);
  });

  it('une ligne du journal des identifiants hors de son schéma arrête et la nomme', () => {
    writeFileSync(f('identifiants.jsonl'), '{"id":"x","le":"2026-11-19T10:00:04.000Z","type":"renommer"}\n');
    expect(() => lireIdentifiants(f('identifiants.jsonl'))).toThrow('identifiants.jsonl, ligne 1 : illisible ou hors de son schéma');
  });

  it('cas 15 : sans marque, les épisodes puis les identifiants, rangs 0, 1, 2… ; le lot les accepte en forme', () => {
    retirer(d, 'un', 'e5', 'doublon', T);
    retablir(d, 'un', 'e5', T);
    const a = evenementsEnAttente(d, identifiants());
    expect(a.rangs).toEqual({ episodes: 2, identifiants: 4 });
    expect(a.evenements).toEqual([
      { rang: 0, type: 'retirerEpisode', guid: 'e5' }, { rang: 1, type: 'retablirEpisode', guid: 'e5' },
      { rang: 2, type: 'emettre', id: 'matrix', cles: [['tmdb', '603']] }, { rang: 3, type: 'fusionner', id: 'matrix-2', vers: 'matrix' },
      { rang: 4, type: 'scinder', id: 'animatrix', depuis: 'matrix' }, { rang: 5, type: 'supprimer', id: 'vieux-film' },
    ]);
    expect(controlerEvenements(a.evenements).problemes).toEqual([]);
  });

  it('cas 15 : la marque des deux rangs ; le lot suivant n’a aucun événement', () => {
    retirer(d, 'un', 'e5', 'doublon', T);
    const j = identifiants();
    poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', numero: 42, episodes: 1, identifiants: 4 });
    expect(evenementsEnAttente(d, j)).toEqual({ evenements: [], rangs: { episodes: 1, identifiants: 4 }, caduques: [] });
    expect(lire('evenements-publies.jsonl')).toBe('{"envoiId":"Exxxxxxxxxxxxxxxxxxx1A","episodes":1,"identifiants":4,"numero":42}\n');
  });

  it('MA-2 : une marque déjà posée pour cet envoiId n’est pas reposée ; la marque est le plus grand rang, jamais en recul', () => {
    retirer(d, 'un', 'e5', 'doublon', T);
    retablir(d, 'un', 'e5', T);
    retirer(d, 'un', 'e6', 'doublon', T);
    poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', numero: 42, episodes: 2, identifiants: 0 });
    poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', numero: 42, episodes: 2, identifiants: 0 });
    poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx2A', numero: 43, episodes: 1, identifiants: 0 });
    expect(lire('evenements-publies.jsonl').split('\n')).toHaveLength(3);
    expect(evenementsEnAttente(d, f('absent.jsonl')).evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e6' }]);
  });

  const MARQUE_1A = '{"envoiId":"Exxxxxxxxxxxxxxxxxxx1A","episodes":1,"identifiants":0,"numero":42}\n';
  it('MQ-4 (R-3, D99) : une marque coupée en pleine écriture se finit, sans rien effacer ; la ligne est celle qu’aurait posée MQ-2', () => {
    for (const coupe of [1, 20, MARQUE_1A.length - 1]) {
      writeFileSync(f('evenements-publies.jsonl'), MARQUE_1A.slice(0, coupe));
      poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', numero: 42, episodes: 1, identifiants: 0 });
      expect(lire('evenements-publies.jsonl'), String(coupe)).toBe(MARQUE_1A);
    }
  });

  it('MQ-5 (R-3, D99) : une ligne coupée qui n’est pas le début de cette marque arrête, dit le remède, et rien n’est écrit ; le remède fait, la marque se pose', () => {
    const autre = `${MARQUE_1A}{"envoiId":"Exxxxxxxxxxxxxxxxxxx3A","epi`;
    writeFileSync(f('evenements-publies.jsonl'), autre);
    expect(() => poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx2A', numero: 43, episodes: 2, identifiants: 0 })).toThrow(new ErreurDossier(
      'evenements-publies.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : elle n’est pas le début de la marque de l’envoi Exxxxxxxxxxxxxxxxxxx2A ; la retirer (elle seule), et la reprise posera la marque',
    ));
    expect(lire('evenements-publies.jsonl')).toBe(autre);
    writeFileSync(f('evenements-publies.jsonl'), MARQUE_1A);
    poserMarque(d, { envoiId: 'Exxxxxxxxxxxxxxxxxxx2A', numero: 43, episodes: 2, identifiants: 0 });
    expect(lire('evenements-publies.jsonl')).toBe(`${MARQUE_1A}{"envoiId":"Exxxxxxxxxxxxxxxxxxx2A","episodes":2,"identifiants":0,"numero":43}\n`);
  });

  it('R-2 (D100, F1) : la table de cas partagée avec pytest : le lecteur TS accepte et refuse les mêmes lignes que l’écrivain Python', () => {
    const cas = JSON.parse(readFileSync(CAS, 'utf8')) as { cas: string; ligne: unknown; accepte: boolean }[];
    expect(cas.filter((c) => c.accepte).length * cas.filter((c) => !c.accepte).length).toBeGreaterThan(0);
    for (const c of cas) expect(LIGNE_IDENTIFIANT.safeParse(c.ligne).success, c.cas).toBe(c.accepte);
  });

  it('une marque hors de son schéma arrête et la nomme', () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(f('evenements-publies.jsonl'), '{"envoiId":"x","episodes":-1,"identifiants":0,"numero":42}\n');
    expect(() => evenementsEnAttente(d, f('absent.jsonl'))).toThrow('evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma');
  });

  it('MQ-0 (T2-2 de la revue 2 de 07v-3a, F4) : une ligne hors schéma est rendue comme un problème, une panne du disque remonte telle quelle', () => {
    writeFileSync(f('evenements-publies.jsonl'), '{"envoiId":"x","episodes":-1,"identifiants":0,"numero":42}\n');
    expect(problemeDesMarques(d)).toBe('evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma');
    rmSync(f('evenements-publies.jsonl'));
    mkdirSync(f('evenements-publies.jsonl')); // un dossier à la place du fichier : EISDIR à la lecture
    expect(() => problemeDesMarques(d)).toThrow(expect.objectContaining({ code: 'EISDIR' }));
  });
});

describe('T1-B4 : oeuvresRetireesEnAttente rend le bout de la chaîne de fusions en attente', () => {
  const ligne = (type: string, id: string, plus = ''): string => `{"id":"${id}","le":"${LE}","type":"${type}"${plus}}\n`;
  const vers = (a: string): string => `,"vers":"${a}"`;
  it('une fusion vers le bout, une chaîne suivie, une suppression (null), une chaîne qui finit sur une suppression ou boucle (null), une scission défait le retrait', () => {
    writeFileSync(f('ids.jsonl'), ligne('fusionner', 'z', vers('a')) + ligne('fusionner', 'f', vers('z')) + ligne('supprimer', 's') + ligne('fusionner', 'g', vers('s'))
      + ligne('fusionner', 'p', vers('q')) + ligne('fusionner', 'q', vers('p')) + ligne('fusionner', 'r', vers('a')) + ligne('scinder', 'r', ',"depuis":"a"'));
    expect([...oeuvresRetireesEnAttente(d, f('ids.jsonl'))]).toEqual([['z', 'a'], ['f', 'a'], ['s', null], ['g', null], ['p', null], ['q', null]]);
  });
});
