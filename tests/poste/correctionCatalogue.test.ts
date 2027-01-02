/**
 * PR07c-D23 (24/11/2026), tranche 5b : chaque valeur que le poste admet ressort du catalogue telle quelle. La table est
 * celle que jouent le poste et l'importeur (`valeurs-poste.json`, F2) ; ses cas admis passent par un vrai fichier de
 * correction, le vrai importeur (le banc RECUP-E) et la vraie vue (`construireCatalogue`). Une valeur qui en ressortirait
 * autrement ferait voir une différence fantôme à la publication suivante.
 *
 * Les cas admis sont joués par tours : un tour porte au plus un cas par champ, pour ne lancer que cinq fois Python.
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { appliquerChamps, decisionDuFichier, jugerChamps, lireCorrection } from '../../src/poste/correction.ts';
import type { LigneChamp } from '../../src/poste/correction.ts';
import { lot, point } from '../bdd/aidesAppliquer.ts';
import { E1, E2, item, nettoyerDossiers, reco } from '../catalog/catalogueFixture.ts';
import { arbre } from '../catalog/constructeurOutil.ts';
import { enLigne } from '../publieur/aidesRecuperer.ts';
import { banc, blocages, LIEN, lancer, POSTE, resultats } from '../publieur/aidesEcrivainReel.ts';

afterAll(nettoyerDossiers);
type Cas = { table: 'oeuvres' | 'citations' | 'episodes'; champ: string; avant: unknown; apres: unknown; poste: 'oui' | 'non' };
const CAS = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'publieur', 'valeurs-poste.json'), 'utf8')) as Cas[];
const CIBLES = { oeuvres: 'a', citations: 'ubm-1', episodes: E1 } as const;
const cle = (t: Cas['table']) => (t === 'episodes' ? 'guid' : 'id');

/** Les cas admis, en tours : le n-ième cas de chaque champ va au tour n. */
const TOURS = CAS.filter((c) => c.poste === 'oui').reduce<Cas[][]>((tours, c) => {
  const n = tours.findIndex((t) => !t.some((x) => x.table === c.table && x.champ === c.champ));
  (n === -1 ? tours[tours.push([]) - 1] : tours[n]).push(c);
  return tours;
}, []);

/** Le corpus de départ d'un tour : les types de l'œuvre `a` et de ses cartes sont l'avant du cas (leur ordre compte). */
function departDe(tour: readonly Cas[]) {
  const types = (tour.find((c) => c.champ === 'types')?.avant ?? ['film']) as string[];
  return banc({
    items: [item('a', { links: [LIEN], types }), item('b')],
    recos: [reco('ubm-1', 'Œuvre a', E1, { types }), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2, { types })],
  });
}

/** Le fichier de correction d'un tour, depuis C, tel que le poste le lit, le juge et l'applique. */
function corriger(C: Lignes, tour: readonly Cas[]): Lignes {
  const texte = tour.map(({ table, champ, apres }) => {
    const ligne = C[table].find((x) => x[cle(table)] === CIBLES[table])!;
    return JSON.stringify({ table, id: CIBLES[table], champ, avant: ligne[champ] ?? null, apres });
  });
  const lu = lireCorrection(Buffer.from(`${texte.join('\n')}\n`));
  if (!lu.ok) throw new Error(lu.texte);
  const lignes = lu.lignes as LigneChamp[];
  expect(decisionDuFichier(jugerChamps(lignes, C))).toEqual({ issue: 'appliquer' });
  return appliquerChamps(C, lignes);
}

describe('D23 : une valeur admise par le poste ressort du catalogue sans écart', { timeout: 60_000 }, () => {
  it('les tours portent tous les cas admis de la table, et chacun au plus une fois par champ', () => {
    expect([TOURS.length, TOURS.flat().length]).toEqual([5, 36]); // 38 avant la tranche 5d : les deux `linkOverrides` admis
  });

  it.each(TOURS.map((t, i) => [i + 1, t] as const))('tour %i : importé, la vue redonne l’arrivée, un rejeu ne change aucun octet', async (_n, tour) => {
    const b = departDe(tour);
    expect(b.C.oeuvres[0].types).toEqual(tour.find((c) => c.champ === 'types')?.avant ?? ['film']);
    const A = corriger(b.C, tour);
    const { r } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
    expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique', '42 applique importee'], []]);
    const W = b.W();
    for (const { table, champ } of tour) {
      const vue = (l: Lignes) => l[table].find((x) => x[cle(table)] === CIBLES[table])![champ];
      expect([table, champ, vue(W)]).toEqual([table, champ, vue(A)]);
    }
    expect(point(42, W).empreinte).toBe(point(42, A).empreinte);
    const avant = arbre(b.c.contenu);
    const rejeu = b.travail.ecrivain.ecrire(JSON.parse(readFileSync(join(b.d, 'imports', '42.json'), 'utf8')));
    expect([rejeu.texte.includes('rien à écrire'), arbre(b.c.contenu)]).toEqual([true, avant]);
  });
});
