/**
 * Appareil et système d'après le User-Agent (BORD B, AUD-1 A et AUD-3 B,
 * 2026-12-01) : des catégories seules, jamais le modèle ni la version.
 * Les lignes d'avant écrivaient `mobile` : l'agrégat les compte à part.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { agreger } from '../../src/lib/audience/agregat';
import { appareil, evenementDeVisite, systeme } from '../../src/lib/audience/derive.mjs';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  // « Site pour ordinateur » : l'iPad se présente comme un Mac.
  ipadBureau: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  androidTel: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidTablette: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
  chromeos: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

describe('appareil', () => {
  it.each([
    ['iphone', 'telephone'],
    ['ipad', 'tablette'],
    ['androidTel', 'telephone'],
    ['androidTablette', 'tablette'],
    ['windows', 'ordinateur'],
    ['mac', 'ordinateur'],
    ['linux', 'ordinateur'],
    // shortcut : un iPad en « site pour ordinateur » est vu comme un Mac ; l'agent
    // ne permet pas de le distinguer, on l'assume (BORD B, 2026-12-01).
    ['ipadBureau', 'ordinateur'],
  ] as const)('%s -> %s', (nom, attendu) => {
    expect(appareil(UA[nom])).toBe(attendu);
  });

  it('rend inconnu sans agent', () => {
    expect(appareil('')).toBe('inconnu');
    expect(appareil(null)).toBe('inconnu');
    expect(appareil(undefined)).toBe('inconnu');
  });
});

describe('systeme', () => {
  it.each([
    ['iphone', 'ios'],
    ['ipad', 'ios'],
    ['androidTel', 'android'],
    ['androidTablette', 'android'],
    ['windows', 'windows'],
    ['mac', 'mac'],
    ['ipadBureau', 'mac'],
    ['linux', 'linux'],
    ['chromeos', 'autre'],
  ] as const)('%s -> %s', (nom, attendu) => {
    expect(systeme(UA[nom])).toBe(attendu);
  });

  it('rend inconnu sans agent, autre pour un agent non reconnu', () => {
    expect(systeme('')).toBe('inconnu');
    expect(systeme(null)).toBe('inconnu');
    expect(systeme('Quelque chose/1.0')).toBe('autre');
  });
});

describe('la ligne de visite', () => {
  it('écrit appareil et système, jamais l’agent', () => {
    const ligne = evenementDeVisite({ chemin: '/', entetes: { 'user-agent': UA.iphone } });
    expect(ligne).toMatchObject({ appareil: 'telephone', systeme: 'ios' });
    expect(JSON.stringify(ligne)).not.toMatch(/iPhone|Mozilla|17_4/);
  });
});

describe('l’agrégat sur des lignes anciennes et nouvelles', () => {
  let racine: string;
  beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-appareil-')); });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  const visite = (over: Record<string, unknown>) => ({
    ts: '2026-11-20T10:00:00.000Z', chemin: '/un-bon-moment/films', statut: 200, robot: false,
    provenance: null, langue: 'fr', pays: null, visiteur: 'aaaaaaaaaaaa', dureeMs: 20, ...over,
  });

  it('compte « mobile (avant) » à part, jamais comme téléphone, avec un système inconnu', () => {
    const dossier = path.join(racine, 'tools', 'output', 'audience', 'un-bon-moment');
    mkdirSync(dossier, { recursive: true });
    const lignes = [
      visite({ appareil: 'mobile' }),
      visite({ appareil: 'mobile' }),
      visite({ appareil: 'telephone', systeme: 'ios' }),
      visite({ appareil: 'ordinateur', systeme: 'windows' }),
      visite({ appareil: 'ordinateur', systeme: 'windows' }),
      visite({ appareil: 'ordinateur', systeme: 'windows' }),
    ];
    writeFileSync(path.join(dossier, '2026-11-20.jsonl'), lignes.map((l) => JSON.stringify(l)).join('\n') + '\n');

    const a = agreger({
      racine, sourceId: 'un-bon-moment', nbJours: 30, aujourdhui: new Date('2026-11-25T12:00:00Z'),
    });

    expect(a.appareils).toEqual([
      { cle: 'ordinateur', n: 3 },
      { cle: 'mobile (avant)', n: 2 },
      { cle: 'telephone', n: 1 },
    ]);
    expect(a.systemes).toEqual([
      { cle: 'windows', n: 3 },
      { cle: 'inconnu', n: 2 },
      { cle: 'ios', n: 1 },
    ]);
  });
});
