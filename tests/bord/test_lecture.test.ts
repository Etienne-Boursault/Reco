/**
 * Tests de `src/lib/bord/lecture.ts` : ce que les pages `/bord` lisent.
 * Racine toujours jetable : le vrai `tools/output/bord-site/` n'est jamais touché.
 * Les pannes du disque sont dans `test_lecture_panne.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ONGLETS_BORD, lireSignalementsEnAttente, lireTableau, ongletDe } from '../../src/lib/bord/lecture';

const temoin = JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8'));
const GENERE = new Date(temoin.genere);
const DEUX_H_TRENTE = 9_000_000;
let racine: string;

const dossier = () => path.join(racine, 'tools', 'output', 'bord-site');
const ecrire = (nom: string, texte: string) => {
  mkdirSync(dossier(), { recursive: true });
  writeFileSync(path.join(dossier(), nom), texte, 'utf8');
};

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'reco-lecture-'));
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

describe('lireTableau : le résumé', () => {
  it('dit « inconnu » quand rien n’a encore été reçu, jamais vide', () => {
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'absent' });
  });

  it('dit « inconnu » quand le fichier est illisible ou ne passe plus la validation', () => {
    ecrire('resume.json', '{ pas du json');
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'illisible' });
    ecrire('resume.json', JSON.stringify({ ...temoin, version: 99 }));
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'illisible' });
  });

  it('rend le résumé reçu, frais au bout de 2 h 30 pile, périmé après', () => {
    ecrire('resume.json', JSON.stringify(temoin));
    const frais = lireTableau(racine, new Date(GENERE.getTime() + DEUX_H_TRENTE)).resume;
    expect(frais).toMatchObject({ etat: 'recu', genere: temoin.genere, perime: false });
    const perime = lireTableau(racine, new Date(GENERE.getTime() + DEUX_H_TRENTE + 1)).resume;
    expect(perime).toMatchObject({ etat: 'recu', perime: true });
  });

  it('ne dit pas périmé un résumé daté du futur (horloge déréglée)', () => {
    ecrire('resume.json', JSON.stringify(temoin));
    expect(lireTableau(racine, new Date(GENERE.getTime() - 3_600_000)).resume).toMatchObject({ perime: false });
  });
});

describe('lireTableau : les clics', () => {
  it('liste vide quand le fichier est absent', () => {
    expect(lireTableau(racine).actions).toEqual({ etat: 'ok', actions: [] });
  });

  it('dit « inconnu » quand actions.json est illisible, sans le réécrire', () => {
    ecrire('actions.json', 'illisible');
    expect(lireTableau(racine).actions).toEqual({ etat: 'inconnu' });
    expect(readFileSync(path.join(dossier(), 'actions.json'), 'utf8')).toBe('illisible');
  });
});

describe('les onglets', () => {
  it('sont cinq, dans l’ordre, aux adresses des clics', () => {
    expect(ONGLETS_BORD.map((o) => o.chemin)).toEqual([
      '/bord', '/bord/audience', '/bord/a-faire', '/bord/episode', '/bord/coulisses',
    ]);
  });

  it('se retrouvent par leur adresse, et pas autrement', () => {
    expect(ongletDe(undefined)?.cle).toBe('general');
    expect(ongletDe('a-faire')?.cle).toBe('a-faire');
    expect(ongletDe('nimporte')).toBeNull();
    expect(ongletDe('audience/x')).toBeNull();
    expect(ongletDe('__proto__')).toBeNull();
    // L'ancienne adresse n'est pas un onglet : la page la redirige avant de chercher (T12).
    expect(ongletDe('marche')).toBeNull();
  });
});

describe('lireSignalementsEnAttente : le choix est celui de /api/bord', () => {
  const MEME_DATE = '2026-12-01T10:00:00.000Z';
  // Un id valide (`rep-<uuid>`, la forme que le clic accepte) : `listReports` saute les autres.
  const rep = (c: string, n = 1) => `rep-${c.repeat(8)}-4a5b-4c6d-8e7f-00000000000${n}`;
  const poser = (source: string, id: string, extra: Record<string, unknown> = {}) => {
    const d = path.join(racine, 'tools', 'output', 'reports', source);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, `${id}.json`), JSON.stringify({
      id, sourceId: source, recoId: 'r-1', category: 'error', details: 'un texte', status: 'pending', submittedAt: MEME_DATE,
      submitter: { name: 'Nom Du Visiteur', email: 'visiteur@exemple.test', wantCredit: false },
      resolvedAt: null, resolvedBy: null, notes: null, ...extra,
    }), 'utf8');
  };

  it('aucun dossier veut dire zéro lu, pas inconnu', () => {
    expect(lireSignalementsEnAttente(racine)).toEqual({ etat: 'lu', attente: 0, liste: [], reste: 0 });
  });

  it('ne compte que ceux en attente, sans nom ni adresse du visiteur', () => {
    poser('un-bon-moment', rep('1'));
    poser('un-bon-moment', rep('2'), { status: 'resolved' });
    const lu = lireSignalementsEnAttente(racine);
    expect(lu).toEqual({
      etat: 'lu', attente: 1, reste: 0,
      liste: [{ id: rep('1'), source: 'un-bon-moment', recoId: 'r-1', categorie: 'Erreur', date: '1/12 à 11 h 00', message: 'un texte' }],
    });
    expect(JSON.stringify(lu)).not.toMatch(/Nom Du Visiteur|visiteur@exemple/);
  });

  // Onze à la même date, répartis sur deux sources : un tri par date seule suit l'ordre des dossiers, ou son
  // inverse (le tri de `listReports` n'est pas stable sur une égalité). Les deux dispositions, ids dans le sens
  // des sources puis à contre-sens, rougissent chacune l'un des deux ordres ; seul l'id départage les deux.
  it.each([
    ['ids dans le sens des sources', [['a-source', 'a', 6], ['b-source', 'b', 5]],
      ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'b1', 'b2', 'b3', 'b4']],
    ['ids à contre-sens des sources', [['a-source', 'b', 6], ['b-source', 'a', 5]],
      ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'b3', 'b4', 'b5']],
  ] as const)('deux signalements de même date au bord de la coupe : les mêmes dix que /api/bord, l’id les départage (%s)', (_, sources, attendus) => {
    for (const [source, prefixe, combien] of sources) {
      for (let n = 1; n <= combien; n += 1) poser(source, rep(prefixe, n));
    }
    const lu = lireSignalementsEnAttente(racine);
    expect(lu).toMatchObject({ etat: 'lu', attente: 11, reste: 1 });
    expect(lu.etat === 'lu' && lu.liste.map((s) => s.id)).toEqual(attendus.map((a) => rep(a[0], Number(a[1]))));
  });

  it('un fichier illisible rend tout « inconnu », jamais « aucun » (F22)', () => {
    poser('un-bon-moment', rep('1'));
    writeFileSync(path.join(racine, 'tools', 'output', 'reports', 'un-bon-moment', 'rep-2.json'), '{ cassé', 'utf8');
    expect(lireSignalementsEnAttente(racine)).toEqual({ etat: 'inconnu' });
  });

  it('une catégorie ou une date que le site ne connaît pas se dit sans inventer', () => {
    poser('un-bon-moment', rep('1'), { category: 'autre', submittedAt: 'pas une date' });
    expect(lireSignalementsEnAttente(racine)).toMatchObject({ liste: [{ categorie: 'type inconnu', date: null }] });
  });
});
