/**
 * tests/reports/test_storage.test.ts — Persistance atomique des reports.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  writeReport,
  readReport,
  listReports,
  listSourcesWithReports,
  reportPath,
} from '../../src/lib/reports/storage.ts';
import type { Report } from '../../src/lib/reports/types.ts';

let CWD: string;

/** Un id de signalement valide (`rep-<uuid>`), distinct par caractère : la forme que le clic accepte. */
const rep = (c: string) => `rep-${c.repeat(8)}-4a5b-4c6d-8e7f-0123456789ab`;
const ID_BON = rep('0');

beforeEach(() => {
  CWD = mkdtempSync(join(tmpdir(), 'reco-reports-'));
});

function mkReport(overrides: Partial<Report> = {}): Report {
  return {
    id: rep('1'),
    sourceId: 'un-bon-moment',
    recoId: 'ubm-0001',
    category: 'error',
    details: 'Le titre est incorrect.',
    submitter: { wantCredit: false },
    submittedAt: '2026-06-11T10:00:00.000Z',
    status: 'pending',
    resolvedAt: null,
    resolvedBy: null,
    notes: null,
    ...overrides,
  };
}

describe('reports storage', () => {
  it('écrit un report au bon chemin', () => {
    const r = mkReport();
    writeReport(r, CWD);
    const p = reportPath(r.sourceId, r.id, CWD);
    expect(existsSync(p)).toBe(true);
    const text = readFileSync(p, 'utf8');
    expect(JSON.parse(text)).toMatchObject({ id: r.id, sourceId: r.sourceId });
  });

  it('readReport renvoie le report écrit', () => {
    const r = mkReport({ details: 'détail avec accent é' });
    writeReport(r, CWD);
    const back = readReport(r.sourceId, r.id, CWD);
    expect(back).not.toBeNull();
    expect(back?.details).toBe('détail avec accent é');
  });

  it('readReport renvoie null si absent', () => {
    expect(readReport('absent-source', 'rep-nope', CWD)).toBeNull();
  });

  it('listReports trie par submittedAt desc', () => {
    writeReport(mkReport({ id: rep('a'), submittedAt: '2026-06-11T10:00:00.000Z' }), CWD);
    writeReport(mkReport({ id: rep('b'), submittedAt: '2026-06-12T10:00:00.000Z' }), CWD);
    writeReport(mkReport({ id: rep('c'), submittedAt: '2026-06-10T10:00:00.000Z' }), CWD);
    const list = listReports('un-bon-moment', { cwd: CWD });
    expect(list.map((r) => r.id)).toEqual([rep('b'), rep('a'), rep('c')]);
  });

  it('listReports note les fichiers illisibles dans `sautes`, sans changer sa liste', () => {
    writeReport(mkReport({ id: ID_BON }), CWD);
    const dir = join(CWD, 'tools', 'output', 'reports', 'un-bon-moment');
    writeFileSync(join(dir, 'rep-casse.json'), '{"id": "rep-casse", "reco', 'utf8');

    const sautes: string[] = [];
    expect(listReports('un-bon-moment', { cwd: CWD, sautes }).map((r) => r.id)).toEqual([ID_BON]);
    expect(sautes).toEqual(['rep-casse.json']);
    // Sans l'option : même liste, aucun changement pour les appelants d'aujourd'hui.
    expect(listReports('un-bon-moment', { cwd: CWD }).map((r) => r.id)).toEqual([ID_BON]);
  });

  it.each([
    ['null', 'null'],
    ['une liste', '[]'],
    ['un objet vide', '{}'],
    ['un nombre', '3'],
    ['un objet sans status', '{"id": "rep-forme"}'],
    ['un objet dont le status n’est pas une chaîne', '{"id": "rep-forme", "status": 3}'],
    ['un objet dont l’id n’est pas une chaîne', '{"id": 3, "status": "pending"}'],
  ])('listReports saute, et nomme dans `sautes`, un fichier qui n’est pas un signalement : %s', (_nom, contenu) => {
    writeReport(mkReport({ id: ID_BON }), CWD);
    const dir = join(CWD, 'tools', 'output', 'reports', 'un-bon-moment');
    writeFileSync(join(dir, 'rep-forme.json'), contenu, 'utf8');

    const sautes: string[] = [];
    expect(listReports('un-bon-moment', { cwd: CWD, sautes }).map((r) => r.id)).toEqual([ID_BON]);
    expect(sautes).toEqual(['rep-forme.json']);
    // Aussi avec un filtre, et sans l'option : jamais de `null` dans la liste, jamais d'exception.
    expect(listReports('un-bon-moment', { cwd: CWD, status: 'pending' }).map((r) => r.id)).toEqual([ID_BON]);
    expect(listReports('un-bon-moment', { cwd: CWD }).map((r) => r.id)).toEqual([ID_BON]);
  });

  it('listReports saute un signalement dont l’id n’est pas le nom du fichier : le clic ouvre `<id>.json`', () => {
    writeReport(mkReport({ id: ID_BON }), CWD);
    const dir = join(CWD, 'tools', 'output', 'reports', 'un-bon-moment');
    writeFileSync(join(dir, `${rep('a')}.json`), JSON.stringify(mkReport({ id: rep('b') })), 'utf8');

    const sautes: string[] = [];
    expect(listReports('un-bon-moment', { cwd: CWD, sautes }).map((r) => r.id)).toEqual([ID_BON]);
    expect(sautes).toEqual([`${rep('a')}.json`]);
  });

  it('listReports garde un signalement dont l’id égale le nom du fichier sans suivre `rep-<uuid>` : la forme ne décide que des boutons du tableau de bord', () => {
    writeReport(mkReport({ id: ID_BON, submittedAt: '2026-06-12T10:00:00.000Z' }), CWD);
    const dir = join(CWD, 'tools', 'output', 'reports', 'un-bon-moment');
    writeFileSync(join(dir, 'abc.json'), JSON.stringify(mkReport({ id: 'abc', submittedAt: '2026-06-11T10:00:00.000Z' })), 'utf8');

    const sautes: string[] = [];
    expect(listReports('un-bon-moment', { cwd: CWD, sautes }).map((r) => r.id)).toEqual([ID_BON, 'abc']);
    expect(sautes).toEqual([]);
  });

  it('listReports filtre par statut un signalement hors `rep-<uuid>` comme les autres, sans le sauter', () => {
    const dir = join(CWD, 'tools', 'output', 'reports', 'un-bon-moment');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'abc.json'), JSON.stringify(mkReport({ id: 'abc', status: 'resolved' })), 'utf8');

    const sautes: string[] = [];
    expect(listReports('un-bon-moment', { cwd: CWD, status: 'pending', sautes })).toEqual([]);
    expect(listReports('un-bon-moment', { cwd: CWD, status: 'resolved', sautes }).map((r) => r.id)).toEqual(['abc']);
    expect(sautes).toEqual([]);
  });

  it('listReports filtre par status', () => {
    writeReport(mkReport({ id: rep('a'), status: 'pending' }), CWD);
    writeReport(mkReport({ id: rep('b'), status: 'resolved' }), CWD);
    const pending = listReports('un-bon-moment', { status: 'pending', cwd: CWD });
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toBe(rep('a'));
  });

  it('listSourcesWithReports énumère les sources avec reports', () => {
    writeReport(mkReport({ sourceId: 'src-a' }), CWD);
    writeReport(mkReport({ id: rep('2'), sourceId: 'src-b' }), CWD);
    expect(listSourcesWithReports(CWD)).toEqual(['src-a', 'src-b']);
  });

  it('listSourcesWithReports ignore un dossier qui n’est pas un slug : `listReports` ne peut pas le lire', () => {
    writeReport(mkReport({ sourceId: 'src-a' }), CWD);
    const racineReports = join(CWD, 'tools', 'output', 'reports');
    for (const nom of ['archive.2025', 'nom invalide', 'a'.repeat(129)]) {
      mkdirSync(join(racineReports, nom), { recursive: true });
    }
    mkdirSync(join(racineReports, 'a'.repeat(128)), { recursive: true }); // la limite : encore un slug
    const sources = listSourcesWithReports(CWD);
    expect(sources).toEqual(['a'.repeat(128), 'src-a']);
    for (const source of sources) expect(() => listReports(source, { cwd: CWD })).not.toThrow();
  });

  it("listReports d'une source absente renvoie []", () => {
    expect(listReports('inexistante', { cwd: CWD })).toEqual([]);
  });
});

// Cleanup au teardown (tmp dirs)
import { afterAll } from 'vitest';
afterAll(() => {
  // les CWD individuels sont sous tmp/ — on ne tente pas de tout supprimer
  // (mkdtempSync laisse des dossiers, ramassés par OS). Le CWD courant est
  // jeté par beforeEach à chaque test.
  if (CWD && existsSync(CWD)) {
    try { rmSync(CWD, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
