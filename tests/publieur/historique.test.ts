/**
 * La commande `historique <depuis> --source <id>` (plan PR-07b § 1.7 et § 5.7 ; PR-07b-7, tranche 7.1, 23/11 ; T-SORTIE ;
 * PR07b-D29, D32) : HISTO-1, 35 publications confirmées, dont une remise et une du poste, une refusée puis confirmée (D45) et
 * une refusée seulement : 30 lignes, la plus récente d'abord, le numéro, la date, l'appareil, le résumé ou « remise
 * automatique » ; `depuis` 30 rend les 5 suivantes ; un refus n'y est pas. Une lecture, hors de l'interrupteur (D29), par
 * `principal`, la ligne de sortie jugée par `SCHEMA_SORTIE`. Les registres s'écrivent par leurs écrivains (`deposerHistorique`),
 * chaque attendu est écrit en dur (F6).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { principal } from '../../src/publieur/principal.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { T0 } from '../bdd/aidesAppliquer.ts';
import { deposerHistorique } from './aidesRecuperer.ts';

let d: string;
beforeEach(() => {
  d = join(mkdtempSync(join(tmpdir(), 'historique-')), 'publication');
  mkdirSync(d);
});
afterEach(() => rmSync(join(d, '..'), { recursive: true, force: true }));

/** `historique <depuis>` sous publication coupée (D29 : une lecture n'y obéit pas) ; rend le code et la ligne de sortie. */
async function historique(depuis: string): Promise<{ code: number; ligne: ReturnType<typeof SCHEMA_SORTIE.parse> }> {
  const sortie: string[] = [];
  const code = await principal(['historique', depuis, '--source', 'un'], {
    env: { RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1', RECO_PUBLICATION_SORTIE: 'json' },
    sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: () => T0,
  });
  expect(sortie).toHaveLength(1);
  return { code, ligne: SCHEMA_SORTIE.parse(JSON.parse(sortie[0])) };
}
type Ligne = { numero: number; le: string; cleId: string; texte: string };
const lignes = (donnees: unknown): Ligne[] => (donnees as { lignes: Ligne[] }).lignes;

describe('HISTO-1 : 30 lignes confirmées, de la plus récente, à partir de depuis', () => {
  it('depuis 0 : les n° 75 à 46, la plus récente d’abord ; la refusée (76) n’y est pas ; la suite existe', async () => {
    deposerHistorique(d);
    const { code, ligne } = await historique('0');
    expect([code, ligne.issue, ligne.texte]).toEqual([0, 'lu', 'historique : du n° 75 au n° 46']);
    const l = lignes(ligne.donnees);
    expect(l.map((x) => x.numero)).toEqual(Array.from({ length: 30 }, (_, i) => 75 - i));
    expect(l[0]).toEqual({ numero: 75, le: '2026-11-17T13:15:00.000Z', cleId: 'venus-2026-11', texte: 'lot n° 75' });
    expect((ligne.donnees as { suite: boolean }).suite).toBe(true);
  });

  it('depuis 30 : les 5 suivantes, dont la refusée puis confirmée (une fois), la remise et celle du poste ; plus de suite', async () => {
    deposerHistorique(d);
    const { ligne } = await historique('30');
    expect(ligne.donnees).toEqual({
      lignes: [
        { numero: 45, le: '2026-11-17T12:45:00.000Z', cleId: 'venus-2026-11', texte: 'lot n° 45' },
        { numero: 44, le: '2026-11-17T12:44:00.000Z', cleId: 'venus-2026-11', texte: 'lot n° 44' },
        { numero: 43, le: '2026-11-17T12:43:00.000Z', cleId: 'venus-2026-11', texte: 'remise, sans approbation' },
        { numero: 42, le: '2026-11-17T12:42:00.000Z', cleId: 'poste-2026-11', texte: 'lot du poste n° 42' },
        { numero: 41, le: '2026-11-17T12:41:00.000Z', cleId: 'venus-2026-11', texte: 'lot n° 41' },
      ],
      suite: false,
    });
    expect(ligne.texte).toBe('historique : du n° 45 au n° 41');
  });

  it('au-delà de la dernière, ou sans registre : aucune ligne, dit ; sans approbation au registre, le motif', async () => {
    expect((await historique('0')).ligne).toMatchObject({ code: 0, issue: 'lu', texte: 'historique : aucune publication confirmée à partir du rang 0', donnees: { lignes: [], suite: false } });
    deposerHistorique(d);
    expect((await historique('35')).ligne.donnees).toEqual({ lignes: [], suite: false });
    rmSync(join(d, 'registre', 'approbations.jsonl'));
    expect(lignes((await historique('34')).ligne.donnees)).toEqual([{ numero: 41, le: '2026-11-17T12:41:00.000Z', cleId: 'venus-2026-11', texte: 'publication' }]);
  });

  it('un registre illisible : un refus qui le nomme (code 1), jamais une liste vide (F4) ; depuis hors de sa forme : usage (2)', async () => {
    mkdirSync(join(d, 'registre'));
    writeFileSync(join(d, 'registre', 'publications.jsonl'), '{\n');
    expect((await historique('0')).ligne).toMatchObject({ code: 1, issue: 'refus', texte: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' });
    for (const faux of ['-1', '01', '1.5', 'x']) expect((await historique(faux)).ligne).toMatchObject({ code: 2, issue: 'usage' });
  });
});
