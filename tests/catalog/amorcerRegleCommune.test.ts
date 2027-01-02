/**
 * A-2 (PR-MENAGE-IMPORT, 25/11/2026) : le filtre de `classer` (`scripts/amorcer-lecture.ts`) est une copie de celui de
 * `fichiersJson` (`src/lib/catalog/lireCorpus.ts`) ; la copie est gardée (F2), et cette table commune joue chaque chemin
 * par les deux. Attendu dans les deux sens : ou bien `lireCommit` refuse, ou bien les chemins de `contenu` (hors
 * `redirections-oeuvres.json`, lu à part) sont ceux que `lireCorpus` lit sur le même arbre posé sur le disque.
 * N-1 : chaque ligne a son propre commit, et chaque fichier ajouté est un objet JSON d'identifiant bien formé et unique,
 * pour que seul le filtre décide (sinon `analyser` refuserait, et une mutation du filtre resterait verte).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COLLECTIONS } from '../../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { lireCommit, RefusAmorcage } from '../../scripts/amorcer-lecture.ts';
import { depot, json } from './aidesAmorcer.ts';

const BASE = { 'src/content/sources/s.json': json({ id: 's' }) };
/** Le chemin ajouté au commit, et ce que les deux lisent : les chemins relatifs à `src/content`, ou `'refus'`. */
const TABLE: [string, string[] | 'refus'][] = [
  ['src/content/x.json', 'refus'],
  ['src/content/items/__cross_stack_fixture__/f.json', ['sources/s.json']],
  ['src/content/mentions/__cross_stack_fixture__/f.json', ['sources/s.json']],
  ['src/content/recos/__cross_stack_fixture__/f.json', ['recos/__cross_stack_fixture__/f.json', 'sources/s.json']],
  ['src/content/items/s/notes.md', ['sources/s.json']],
  ['src/content/items/s/a/b/c.json', ['items/s/a/b/c.json', 'sources/s.json']],
];

/** Ce que `lireCorpus` lit de `fichiers` posés sur le disque : les chemins de toutes ses collections, triés. */
function lusParLeCorpus(fichiers: Record<string, string>): string[] {
  const ici = mkdtempSync(join(tmpdir(), 'amorcer-regle-'));
  for (const [c, v] of Object.entries(fichiers)) {
    mkdirSync(dirname(join(ici, c)), { recursive: true });
    writeFileSync(join(ici, c), v);
  }
  const corpus = lireCorpus(join(ici, 'src', 'content'));
  return COLLECTIONS.flatMap((k) => corpus[k].map((e) => e.chemin)).sort();
}

describe('A-2 : classer et fichiersJson, une table commune (F2)', () => {
  it('chaque chemin, dans son propre commit : lireCommit refuse, ou copie exactement ce que lireCorpus lit', () => {
    const d = depot();
    TABLE.forEach(([chemin, attendu], i) => {
      const fichiers = { ...BASE, [chemin]: json({ id: `ajout-${i}` }) };
      const corpus = lusParLeCorpus(fichiers);
      let commit: string[] | 'refus';
      try {
        commit = [...lireCommit(d.dir, d.commit(fichiers)).contenu.keys()].filter((c) => c !== 'redirections-oeuvres.json').sort();
      } catch (e) {
        if (!(e instanceof RefusAmorcage)) throw e;
        commit = 'refus';
      }
      expect([chemin, commit]).toEqual([chemin, attendu]);
      if (commit !== 'refus') expect([chemin, corpus]).toEqual([chemin, commit]);
    });
  });
});
