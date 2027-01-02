/**
 * L'état de publication assemblé (plan PR-07v § 4.3.1 et § 7.3 ; PR07v-D40 ; `02` § 6) : ETATT-1
 * (`finalized`, jamais `published`, lu dans l'état de la chaîne qu'écrit `save_state`, sur la
 * fixture de `tests/test_journal_identifiants.py`, F1), ETATT-2 (une source absente, illisible ou
 * hors schéma arrête), ETATT-3 (`deja-publies.json`, complété des seuls exports au-delà de
 * `jusqua`, reconstruit s'il manque). Les exports sont écrits par `ecrireExport` sur des lignes
 * écrites ici, les registres par leur écrivain (F6).
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { assemblerEtat, dejaPublies, finalises } from '../../src/publieur/etatDeTravail.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { retirer } from '../../src/publieur/retraits.ts';
import { L, nouvelId, point } from '../bdd/aidesAppliquer.ts';

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'pipeline-un.json');
const T = Date.parse('2026-11-19T10:00:00.000Z');
let racine: string;
let d: string;
let sortie: string;
let journal: string[];
const ecrire = (l: string): void => void journal.push(l);

beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'etat-de-travail-'));
  d = join(racine, 'publication');
  sortie = join(racine, 'output');
  mkdirSync(join(sortie, 'pipeline'), { recursive: true });
  journal = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));
/** L'état vide des retraits, comme l'amorçage le crée : aucune commande ne le crée (R-6, D101). */
const retraitsVides = (): void => {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{},"jusqua":0,"source":"un","v":1}\n');
};

const etatChaine = (texte?: string): void => {
  if (texte === undefined) copyFileSync(FIXTURE, join(sortie, 'pipeline', 'un.json'));
  else writeFileSync(join(sortie, 'pipeline', 'un.json'), texte);
};
/** La publication `n`, confirmée au registre, son export écrit, arrivée sur `l`. */
function publiee(n: number, l: Lignes, resultat = 'applique'): void {
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(join(d, 'exports', `${n}.export.gz`), ecrireExport(l).compresse);
  ajouterPublication(d, {
    numero: n, type: 'lot', motif: 'publication', base: point(n - 1, L(0)), apres: point(n, l), envoiId: nouvelId('E'), approbationId: nouvelId('A'),
    cleId: 'venus-2026-11', resultat, dureeMs: 0, le: '2026-11-19T09:00:00.000Z',
  });
}
/** L(k) sans l'épisode `g` (un retrait, ou un retour qui le fait disparaître). */
const sans = (l: Lignes, g: string): Lignes => ({ ...l, episodes: l.episodes.filter((e) => e.guid !== g), citations: l.citations.filter((c) => c.episodeGuid !== g) });

describe('ETATT-1 : finalises vient de finalized, jamais de published (F1, la fixture de save_state)', () => {
  it('ETATT-1 : l’état de la chaîne écrit par Python, au chemin de state_path, se lit ici, ses autres clés laissées', () => {
    etatChaine();
    expect(finalises(sortie, 'un')).toEqual(['e5', 'e6']);
  });

  it('ETATT-1 : en CRLF (save_state sous Windows), le même état', () => {
    etatChaine(readFileSync(FIXTURE, 'utf8').replaceAll('\n', '\r\n'));
    expect(finalises(sortie, 'un')).toEqual(['e5', 'e6']);
  });
});

describe('ETATT-2 : une source absente, illisible ou hors schéma arrête ; jamais un état vide', () => {
  it('ETATT-2 : l’état de la chaîne absent, illisible, sans finalized, ou finalized mal formé', () => {
    expect(() => finalises(sortie, 'un')).toThrow('état de la chaîne pipeline/un.json : absent');
    for (const texte of ['{', '{"published":["e1"]}', '{"finalized":"e5"}', '{"finalized":[5]}']) {
      etatChaine(texte);
      expect(() => finalises(sortie, 'un')).toThrow('état de la chaîne pipeline/un.json : illisible ou hors de son schéma');
    }
  });

  it('ETATT-2 : retraits-episodes.json absent, ou deja-publies.json illisible : arrêt', () => {
    etatChaine();
    expect(() => assemblerEtat(d, 'un', sortie, ecrire)).toThrow('retraits-episodes.json : absent');
    retraitsVides();
    retirer(d, 'un', 'e2', 'doublon', T);
    writeFileSync(join(d, 'deja-publies.json'), '{"v":1,"source":"un","jusqua":0,"guids":[],"plus":1}\n');
    expect(() => assemblerEtat(d, 'un', sortie, ecrire)).toThrow(ErreurDossier);
    writeFileSync(join(d, 'deja-publies.json'), '{"v":1,"source":"deux","jusqua":0,"guids":[]}\n');
    expect(() => assemblerEtat(d, 'un', sortie, ecrire)).toThrow('deja-publies.json : d’une autre source (deux), pas de un');
  });

  it('ETATT-2 : un GUID que lireEtat refuse (F2) arrête l’assemblage, qui le dit, et rien n’est préparé', () => {
    etatChaine('{"finalized":["un guid avec des espaces"]}');
    retraitsVides();
    retirer(d, 'un', 'e2', 'doublon', T);
    expect(() => assemblerEtat(d, 'un', sortie, ecrire)).toThrow(/^l’état assemblé ne passe pas lireEtat : finalises\.0 : GUID hors du format de l’épisode/);
    expect(readdirSync(d).sort()).toEqual(['deja-publies.json', 'evenements-episodes.jsonl', 'retraits-episodes.json']);
  });

  it('l’état assemblé : retires (l’état retire seul), dejaPublies, finalises, triés, dans le texte que reçoit le constructeur', () => {
    etatChaine();
    publiee(41, L(2));
    retraitsVides();
    retirer(d, 'un', 'e2', 'doublon', T);
    retirer(d, 'un', 'e3', 'doublon', T);
    writeFileSync(join(d, 'evenements-episodes.jsonl'), `${readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8')}{"guid":"e3","le":"2026-11-19T10:00:00.000Z","type":"retablirEpisode"}\n`);
    const a = assemblerEtat(d, 'un', sortie, ecrire);
    expect(a.texte).toBe('{"dejaPublies":["e1","e2","e3","e4","e5","e6"],"finalises":["e5","e6"],"retires":["e2"]}\n');
    expect([...a.etat.retires]).toEqual(['e2']);
  });
});

/** Chaque fichier de `publication/` et ses octets : ce qu'un essai ne doit pas changer. */
const releve = (): [string, string][] =>
  (readdirSync(d, { recursive: true }) as string[]).sort().filter((c) => statSync(join(d, c)).isFile()).map((c) => [c, readFileSync(join(d, c), 'latin1')]);
const RETIRE_E2 = '{"guid":"e2","le":"2026-11-19T10:00:00.000Z","motif":"doublon","type":"retirerEpisode"}\n';
const ETAT_E2 = '{"dejaPublies":["e1","e2","e3","e4","e5","e6"],"finalises":["e5","e6"],"retires":["e2"]}\n';

describe('SAUV-ED : l’essai de l’état assemblé n’écrit ni deja-publies.json ni retraits-episodes.json (PR-SAUVEGARDE, S1, SAUV-D6)', () => {
  it('ED-1 : même état en essai et sans, sur chaque cas ; en essai, deja-publies.json reste intact (absent, ou à ses octets), et sans essai il est écrit', () => {
    const cas: [string, () => void][] = [
      ['deja-publies.json absent : reconstruit depuis deux exports', () => { publiee(41, L(1)); publiee(42, L(2)); }],
      ['deja-publies.json tenu à 41, un export 42 au-delà', () => {
        publiee(41, L(1));
        writeFileSync(join(d, 'deja-publies.json'), '{"guids":["e1","e2","e3","e4","e5"],"jusqua":41,"source":"un","v":1}\n');
        publiee(42, L(2));
      }],
    ];
    for (const [nom, prepare] of cas) {
      rmSync(racine, { recursive: true, force: true });
      mkdirSync(join(sortie, 'pipeline'), { recursive: true });
      etatChaine();
      retraitsVides();
      writeFileSync(join(d, 'evenements-episodes.jsonl'), RETIRE_E2);
      writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{"e2":{"etat":"retire","le":"2026-11-19T10:00:00.000Z","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n');
      prepare();
      const avant = releve();
      expect(assemblerEtat(d, 'un', sortie, ecrire, { essai: true }).texte, nom).toBe(ETAT_E2);
      expect(releve(), nom).toEqual(avant);
      expect(assemblerEtat(d, 'un', sortie, ecrire).texte, nom).toBe(ETAT_E2);
      expect(releve(), nom).not.toEqual(avant);
    }
  });

  it('ED-2 : un journal des épisodes plus long que jusqua : en essai, retraits-episodes.json reste intact et le retrait est dans l’état ; sans essai, il est réécrit', () => {
    etatChaine();
    retraitsVides();
    publiee(41, L(2));
    writeFileSync(join(d, 'deja-publies.json'), '{"guids":["e1","e2","e3","e4","e5","e6"],"jusqua":41,"source":"un","v":1}\n');
    writeFileSync(join(d, 'evenements-episodes.jsonl'), RETIRE_E2);
    const avant = releve();
    expect(assemblerEtat(d, 'un', sortie, ecrire, { essai: true }).texte).toBe(ETAT_E2);
    expect(releve()).toEqual(avant);
    expect(assemblerEtat(d, 'un', sortie, ecrire).texte).toBe(ETAT_E2);
    expect(readFileSync(join(d, 'retraits-episodes.json'), 'utf8')).toBe('{"episodes":{"e2":{"etat":"retire","le":"2026-11-19T10:00:00.000Z","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n');
  });
});

describe('ETATT-3 : dejaPublies, les épisodes passés par au moins une publication (D40, `02` § 6)', () => {
  it('ETATT-3 : un épisode publié en 41, absent de l’export 43 (un retour), reste « déjà publié »', () => {
    publiee(41, L(1));
    publiee(42, L(2));
    publiee(43, sans(L(0), 'e4'));
    expect(dejaPublies(d, 'un', ecrire)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
  });

  it('ETATT-3 : complété des seuls exports au-delà de jusqua : l’export 41 n’est pas relu ; un refus ne compte pas', () => {
    publiee(41, L(1));
    writeFileSync(join(d, 'deja-publies.json'), '{"guids":["e1","e9"],"jusqua":41,"source":"un","v":1}\n');
    writeFileSync(join(d, 'exports', '41.export.gz'), 'abîmé');
    publiee(42, L(2));
    publiee(43, L(3), 'depart');
    expect(dejaPublies(d, 'un', ecrire)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e9']);
    expect(readFileSync(join(d, 'deja-publies.json'), 'utf8')).toBe('{"guids":["e1","e2","e3","e4","e5","e6","e9"],"jusqua":42,"source":"un","v":1}\n');
    expect(journal).toEqual([]);
  });

  it('ETATT-3 : absent, il est reconstruit depuis tous les exports, et le journal le dit (F4)', () => {
    publiee(41, L(1));
    publiee(42, sans(L(2), 'e1'));
    expect(dejaPublies(d, 'un', ecrire)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(journal).toEqual(['[publieur] deja-publies.json absent : reconstruit depuis 2 exports (jusqu’au n° 42)']);
  });

  it('ETATT-3 : rien de neuf au-delà de jusqua : deja-publies.json n’est pas réécrit', () => {
    publiee(41, L(1));
    const tenu = '{ "v": 1, "source": "un", "jusqua": 41, "guids": ["e1"] }\n';
    writeFileSync(join(d, 'deja-publies.json'), tenu);
    expect(dejaPublies(d, 'un', ecrire)).toEqual(['e1']);
    expect(readFileSync(join(d, 'deja-publies.json'), 'utf8')).toBe(tenu);
  });

  it('sans aucune publication confirmée : l’ensemble vide, écrit à jusqua 0', () => {
    expect(dejaPublies(d, 'un', ecrire)).toEqual([]);
    expect(readFileSync(join(d, 'deja-publies.json'), 'utf8')).toBe('{"guids":[],"jusqua":0,"source":"un","v":1}\n');
  });

  it('ETATT-3 : un export du registre absent, ou d’une autre empreinte que la sienne : arrêt', () => {
    publiee(41, L(1));
    rmSync(join(d, 'exports', '41.export.gz'));
    expect(() => dejaPublies(d, 'un', ecrire)).toThrow('41.export.gz absent');
    writeFileSync(join(d, 'exports', '41.export.gz'), ecrireExport(L(2)).compresse);
    expect(() => dejaPublies(d, 'un', ecrire)).toThrow('41.export.gz : d’une autre empreinte que celle du registre');
  });
});
