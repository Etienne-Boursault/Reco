/**
 * Le lot 3 (`src/lib/catalog/lotEtoile.ts`) et son outil (`scripts/lot-valeurs.ts
 * --lot 3`) sur un petit corpus : l'étoile de la reco écrite sur sa mention
 * (DV-04 A), le motif inverse laissé au lot 4, les citations non publiques
 * intactes, le rejeu et l'ordre des clés. Le lot est passé : plus de cas sur
 * le vrai corpus (PR-SANS-DONNEES, 31/12/2026).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { calculerLot3, REGLE_LOT3 } from '../../src/lib/catalog/lotEtoile.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';
import { enMemoire, nettoyer } from './lotFixture.ts';

const mention = (id: string, itemId: string, plus: Json = {}): Json => ({ id, status: 'validated', itemId, kind: 'reco', sourceRef: { episodeGuid: 'e1', sourceId: 's' }, ...plus });
const reco = (id: string, plus: Json = {}): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', kind: 'reco', title: 'Vice', types: ['film'], ...plus });

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  'items/s/a.json': { id: 'a', title: 'Vice', types: ['film'] },
  'items/s/b.json': { id: 'b', title: 'Vice', types: ['film'] },
  // L'étoile sur la reco seule : la mention la reçoit.
  'recos/s/1.json': reco('ubm-1', { guestWork: true }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'a'),
  // Des deux côtés : rien à faire.
  'recos/s/2.json': reco('ubm-2', { guestWork: true }),
  'mentions/s/ubm-2.json': mention('ubm-2', 'a', { guestWork: true }),
  // Sur la mention seule (F1 M2) : au lot 4, rien n'est écrit.
  'recos/s/3.json': reco('ubm-3'),
  'mentions/s/ubm-3.json': mention('ubm-3', 'b', { guestWork: true }),
  // Une reco écartée ne fait pas foi.
  'recos/s/4.json': reco('ubm-4', { status: 'discarded', guestWork: true }),
  'mentions/s/ubm-4.json': mention('ubm-4', 'b', { status: 'discarded' }),
  // Ni l'un ni l'autre.
  'recos/s/5.json': reco('ubm-5'),
  'mentions/s/ubm-5.json': mention('ubm-5', 'b'),
};

const appliquer = (corpus: Corpus, apres: ReadonlyMap<string, Json>): Corpus => ({
  ...corpus, mentions: corpus.mentions.map((e) => (apres.has(e.chemin) ? { ...e, donnees: apres.get(e.chemin) } : e)),
});

describe('calculerLot3', () => {
  const corpus = enMemoire(FICHIERS);
  const lot = calculerLot3(corpus);

  it('écrit l’étoile de la reco sur sa mention, et seulement là', () => {
    expect([...lot.apres.keys()]).toEqual(['mentions/s/ubm-1.json']);
    expect(lot.apres.get('mentions/s/ubm-1.json')).toEqual({ ...FICHIERS['mentions/s/ubm-1.json'], guestWork: true });
    expect(lot.changements).toEqual([{ fichier: 'mentions/s/ubm-1.json', champ: 'guestWork', avant: '(absent)', apres: 'true', regle: REGLE_LOT3 }]);
  });

  it('laisse au lot 4 l’étoile de la mention seule, sans la retirer ; ne touche ni une reco écartée ni une citation sans étoile', () => {
    expect(lot.auLot4).toEqual(['ubm-3']);
    for (const c of ['ubm-2', 'ubm-3', 'ubm-4', 'ubm-5']) expect(lot.apres.has(`mentions/s/${c}.json`)).toBe(false);
    expect([...lot.apres.keys()].some((c) => !c.startsWith('mentions/'))).toBe(false);
  });

  it('liste la fiche dont la frise change, et ne modifie pas le corpus lu', () => {
    expect(lot.pages).toEqual({ fiches: ['a'] });
    expect(corpus.mentions.find((e) => e.chemin === 'mentions/s/ubm-1.json')!.donnees!.guestWork).toBeUndefined();
  });

  it('rejoué sur le corpus écrit, ne trouve plus rien à changer', () => {
    const rejeu = calculerLot3(appliquer(corpus, lot.apres));
    expect(rejeu.changements).toEqual([]);
    expect(rejeu.auLot4).toEqual(['ubm-3']);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

const trier = (d: Json): Json => Object.fromEntries(Object.keys(d).sort().map((k) => [k, d[k]]));

function surDisque(trie: boolean): { contenu: string; sortie: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot3-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(FICHIERS)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(trie ? trier(d) : d, { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  }
  return { contenu: join(racine, 'content'), sortie: join(racine, 'sortie') };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '3', '--sortie', sortie, ...args], { encoding: 'utf8' });

describe('scripts/lot-valeurs.ts --lot 3', () => {
  it('simule par défaut : rapports écrits, corpus intact', () => {
    const { contenu, sortie } = surDisque(false);
    const avant = readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8');
    const r = lancer(contenu, sortie);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Lot 3 (simulation) : 1 changement(s) dans 1 fichier(s)');
    expect(r.stdout).toContain('Fiches d’œuvre dont la liste des mentions change : 1 · étoiles laissées au lot 4 (mention seule) : 1');
    expect(readdirSync(sortie).sort()).toEqual(['lot3-arbitrage.json', 'lot3-rapport.json']);
    const arbitrage = JSON.parse(readFileSync(join(sortie, 'lot3-arbitrage.json'), 'utf8')) as Json;
    expect(arbitrage).toMatchObject({ lot: 3, decisions: ['DV-04 A (24/10)', 'LOT3 (8/11)'], decidePar: 'editeur', le: '2026-11-08' });
    expect(readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8')).toBe(avant);
  });

  it('refuse --diffuseurs et --verifie, qui servent aux lots 2 et 1', () => {
    const { contenu, sortie } = surDisque(false);
    expect(lancer(contenu, sortie, '--diffuseurs', 'x.csv').status).toBe(2);
    expect(lancer(contenu, sortie, '--verifie', 'x.csv').status).toBe(2);
  });

  it('applique dans le format du fichier, l’étoile en fin d’un objet non trié, et le rejeu ne trouve plus rien', () => {
    const { contenu, sortie } = surDisque(false);
    const r = lancer(contenu, sortie, '--apply');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('relus différents : 0 ; rejeu : 0 changement(s)');
    const texte = readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8');
    expect(texte).toContain('\r\n  "guestWork": true\r\n}');
    expect(Object.keys(JSON.parse(texte) as Json).at(-1)).toBe('guestWork');
    expect(lancer(contenu, sortie, '--apply').stdout).toContain('Lot 3 (application) : 0 changement(s) dans 0 fichier(s)');
  });

  it('range l’étoile à sa place dans un objet trié', () => {
    const { contenu, sortie } = surDisque(true);
    const r = lancer(contenu, sortie, '--apply');
    expect(r.status, r.stderr).toBe(0);
    expect(Object.keys(JSON.parse(readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8')) as Json))
      .toEqual(['guestWork', 'id', 'itemId', 'kind', 'sourceRef', 'status']);
  });
});
