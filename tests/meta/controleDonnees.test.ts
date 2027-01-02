/**
 * `npm run controle:donnees` (`scripts/controle-donnees.mjs`) : ce qui le rend
 * rouge. Les étapes sont remplacées par des doubles qui écrivent les rapports.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { principal } from '../../scripts/controle-donnees.mjs';

const dossier = mkdtempSync(join(tmpdir(), 'controle-test-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));
mkdirSync(join(dossier, 'src', 'content'), { recursive: true });
const decisions = join(dossier, 'arbitrages');
mkdirSync(decisions);
const fichier = join(decisions, 'lot5-decisions-essai.json');
writeFileSync(fichier, '{}');
const ENV = { RECO_DONNEES_REELLES: dossier, RECO_ARBITRAGES: decisions, RECO_BDD_TEST_HOTE: 'base.example' };

type Suite = { code?: number; joues?: number; sautes?: number; muet?: boolean };
function jouer(args: string[], env: Record<string, string>, v: Suite = {}, p: Suite = {}, autres: Record<string, number> = {}) {
  const appels: string[][] = [];
  const dit: string[] = [];
  const code = principal(args, env, (_commande: string, a: string[]) => {
    appels.push(a);
    const sortie = a.find((x) => x.startsWith('--outputFile.json='));
    const junit = a.find((x) => x.startsWith('--junitxml='));
    if (sortie) {
      if (!v.muet) writeFileSync(sortie.split('=')[1]!, JSON.stringify({ numPassedTests: v.joues ?? 3, numFailedTests: 0, numPendingTests: v.sautes ?? 0, numTodoTests: 0 }));
      return v.code ?? 0;
    }
    if (junit) {
      if (!p.muet) writeFileSync(junit.split('=')[1]!, `<testsuites><testsuite name="pytest" errors="0" failures="0" skipped="${p.sautes ?? 0}" tests="${(p.joues ?? 3) + (p.sautes ?? 0)}">`);
      return p.code ?? 0;
    }
    return autres[a[0]!] ?? 0;
  }, (t: string) => dit.push(t));
  return { code, appels, sortie: dit.join('\n') };
}

/** Ce que joue un appel : le script, ou la suite. */
const nomDe = (a: string[]): string => (a[0] === '-B' ? 'pytest' : a[0]!);
const TOUT = ['scripts/fidelite-liens.ts', 'scripts/reunion-liens.ts', 'node_modules/vitest/vitest.mjs', 'tests/a11y/check_contrast.mjs', 'scripts/verifier-corpus.ts', 'pytest'];

describe('controle:donnees : un réglage manquant rend le code 2 et ne lance rien', () => {
  it.each([
    ['variable absente', { RECO_DONNEES_REELLES: undefined }, 'RECO_DONNEES_REELLES'],
    ['variable vide', { RECO_DONNEES_REELLES: '' }, 'RECO_DONNEES_REELLES'],
    ['racine sans src/content', { RECO_DONNEES_REELLES: join(dossier, 'src') }, 'RECO_DONNEES_REELLES'],
    ['décisions absentes', { RECO_ARBITRAGES: '' }, 'RECO_ARBITRAGES'],
    ['décisions introuvables', { RECO_ARBITRAGES: join(dossier, 'rien') }, 'RECO_ARBITRAGES'],
    ['le fichier des décisions au lieu de son dossier', { RECO_ARBITRAGES: fichier }, 'RECO_ARBITRAGES'],
    ['base de test non déclarée', { RECO_BDD_TEST_HOTE: '' }, 'RECO_BDD_TEST_HOTE'],
  ])('%s', (_nom, x, variable) => {
    const r = jouer([], { ...ENV, ...x } as Record<string, string>);
    expect([r.code, r.appels]).toEqual([2, []]);
    expect(r.sortie).toContain(variable);
  });

  it('une option inconnue', () => {
    const r = jouer(['--sans-bases'], ENV);
    expect([r.code, r.appels]).toEqual([2, []]);
  });
});

describe('controle:donnees : le verdict', () => {
  it('les invariants du corpus jugent le dossier désigné, contre sa propre référence', () => {
    expect(jouer([], ENV).appels[4]).toEqual(['scripts/verifier-corpus.ts', '--contenu', join(dossier, 'src', 'content'),
      '--reference', join(dossier, 'tools', 'data', 'divergences-connues.json')]);
  });

  it('tout vert : les six étapes, dans l’ordre, code 0', () => {
    const r = jouer([], ENV);
    expect([r.code, r.appels.map(nomDe)]).toEqual([0, TOUT]);
    expect(r.sortie).not.toContain('non joué');
    expect(r.appels[2]).not.toContain('--exclude');
  });

  it.each([
    ['vitest rouge, pytest vert', { code: 1 }, {}],
    ['pytest rouge, vitest vert', {}, { code: 1 }],
    ['vitest ne joue aucun cas', { joues: 0 }, {}],
    ['pytest ne joue aucun cas', {}, { joues: 0 }],
    ['vitest saute un cas', { sautes: 1 }, {}],
    ['pytest saute un cas', {}, { sautes: 1 }],
    ['vitest n’écrit aucun rapport', { muet: true }, {}],
    ['pytest n’écrit aucun rapport', {}, { muet: true }],
  ])('%s : code 1, et les six étapes sont jouées', (_nom, v, p) => {
    const r = jouer([], ENV, v, p);
    expect([r.code, r.appels.map(nomDe)]).toEqual([1, TOUT]);
  });

  it.each(['scripts/fidelite-liens.ts', 'tests/a11y/check_contrast.mjs', 'scripts/verifier-corpus.ts'])('%s en échec : code 1', (script) => {
    const r = jouer([], ENV, {}, {}, { [script]: 1 });
    expect([r.code, r.appels.map(nomDe)]).toEqual([1, TOUT]);
  });

  it('--sans-base : sans base déclarée, PLAF-2 est écarté et la sortie le dit à la fin', () => {
    const r = jouer(['--sans-base'], { ...ENV, RECO_BDD_TEST_HOTE: '' });
    expect(r.code).toBe(0);
    expect(r.appels[2]!.slice(-2)).toEqual(['--exclude', '**/plafond.test.ts']);
    expect(r.sortie.split('\n').at(-1)).toBe('non joué : PLAF-2, base de test absente');
  });
});

describe('check_contrast.mjs', () => {
  const script = fileURLToPath(new URL('../a11y/check_contrast.mjs', import.meta.url));
  const jouerContraste = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('lit la source du corpus d’exemple', () => {
    const r = jouerContraste();
    expect([r.status, r.stdout.includes('source: veillees-du-phare')]).toEqual([0, true]);
  });

  it('un dossier sans aucune source est un échec nommé', () => {
    const r = jouerContraste('--sources', join(dossier, 'src', 'content'));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('aucune source à thème trouvée');
  });
});
