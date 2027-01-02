/**
 * Le retrait renouvelé et la ligne caduque, sur les fichiers (plan PR-07v § 4.3.4 et § 18.0 ;
 * DV-07v-2 A, décidée par Étienne le 18/11 ; PR07v-D49, D111, D112) : RETOUR-T, la table R-0 à R-5
 * jouée sur chaque combinaison de bascule, `sA`, `Pg` et `retires` qui peut exister, l'impossible
 * compris ; la seconde fois, rien ; pour R-1, R-3 et R-4, le lot suivant calculé par `calculerLot`
 * (le calcul du constructeur, F2) sans bloquant. Le site de test accepte ces lots dans
 * `retourSite.test.ts` (RETOUR-V2). Les journaux s'écrivent par les commandes (`retirer`,
 * `retablir`) et la marque par `poserMarque` ; l'impossible, que les commandes refusent, à la main.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculerLot } from '../../src/lib/catalog/lot.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { etatDesRetraits, evenementsEnAttente, poserMarque, renouvelerApresRetour, retablir, retirer } from '../../src/publieur/retraits.ts';
import { L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';

const T = Date.parse('2026-11-19T03:00:00.000Z');
const LE = '2026-11-19T04:00:00.000Z';
type Pg = 'aucune' | 'retrait' | 'retablissement' | 'retablissement-retrait' | 'retrait-retablissement' | 'deux-retraits';
type Bascule = 'non-public' | 'non-hors' | 'oui-public' | 'oui-hors';
/** Le départ (l'export de C) et l'arrivée du retour, selon que e5 bascule et où. */
const BOUTS: Record<Bascule, [Lignes, Lignes]> = { 'non-public': [L(1), L(1)], 'non-hors': [L(0), L(0)], 'oui-public': [L(0), L(1)], 'oui-hors': [L(1), L(0)] };

/** Un dossier `publication/` où e5 a `pg` en attente, et est (`retire`) ou non dans `retires` par une ligne déjà publiée. */
function dossier(pg: Pg, retireAvant: boolean): string {
  const d = join(mkdtempSync(join(tmpdir(), 'retour-')), 'publication');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{},"jusqua":0,"source":"${SRC}","v":1}\n`);
  if (retireAvant) retirer(d, SRC, 'e5', 'publié avant', T);
  // Une autre ligne, publiée, pour que la marque ne soit pas nulle.
  retirer(d, SRC, 'e9', 'autre', T);
  poserMarque(d, { envoiId: nouvelId('M'), numero: 42, episodes: retireAvant ? 2 : 1, identifiants: 0 });
  if (pg === 'retrait' || pg === 'retrait-retablissement') retirer(d, SRC, 'e5', 'en attente', T);
  if (pg === 'retrait-retablissement') retablir(d, SRC, 'e5', T);
  if (pg === 'retablissement' || pg === 'retablissement-retrait') retablir(d, SRC, 'e5', T);
  if (pg === 'retablissement-retrait') retirer(d, SRC, 'e5', 'de nouveau', T);
  if (pg === 'deux-retraits') {
    const l = `{"guid":"e5","le":"${new Date(T).toISOString()}","motif":"x","type":"retirerEpisode"}\n`;
    appendFileSync(join(d, 'evenements-episodes.jsonl'), l + l);
  }
  return d;
}
const journal = (d: string): string => readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8');
const lignes = (d: string): Record<string, unknown>[] => journal(d).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

/**
 * Les combinaisons qui existent : le dossier (`Pg`, e5 retiré par une ligne déjà publiée ou non), puis
 * l'état réel de e5 dans `retires` après toutes les lignes (R-15 de la revue 1 de 07v-3b : le nom dit
 * cet état, que le test vérifie, et non `retireAvant`).
 */
const COMBINAISONS: [Pg, boolean, boolean][] = [
  ['aucune', true, true], ['aucune', false, false], ['retrait', false, true], ['retablissement', true, false],
  ['retablissement-retrait', true, true], ['retrait-retablissement', false, false], ['deux-retraits', false, true],
];
/** La ligne attendue de la table pour e5 qui revient : R-1, R-2, R-3, R-4, ou l'impossible. */
function attendu(pg: Pg, retireAvant: boolean): { ligne: string; ecrit?: Record<string, unknown> | 'impossible' } {
  if (pg === 'deux-retraits') return { ligne: 'impossible', ecrit: 'impossible' };
  if (pg === 'aucune') return retireAvant
    ? { ligne: 'R-1', ecrit: { guid: 'e5', le: LE, motif: 'retrait renouvelé après le retour n° 43', renouvele: 43, type: 'retirerEpisode' } }
    : { ligne: 'R-2' };
  if (pg === 'retrait' || pg === 'retrait-retablissement') return { ligne: 'R-3' };
  // Le rétablissement en attente est au rang 2 (après e5 publié avant et e9).
  return { ligne: 'R-4', ecrit: { guid: 'e5', le: LE, motif: 'rendu sans objet par le retour n° 43', rang: 2, renouvele: 43, type: 'caduque' } };
}

describe('RETOUR-T (§ 4.3.4, PR07v-D49) : chaque combinaison de bascule, sA, Pg et retires a sa ligne', () => {
  for (const bascule of Object.keys(BOUTS) as Bascule[]) {
    for (const [pg, retireAvant, dansRetires] of COMBINAISONS) {
      const a = bascule === 'oui-public' ? attendu(pg, retireAvant) : { ligne: bascule === 'oui-hors' ? 'R-5' : 'R-0' };
      it(`RETOUR-T : bascule ${bascule}, Pg ${pg}, ${dansRetires ? 'dans' : 'hors de'} retires : ${a.ligne}`, () => {
        const d = dossier(pg, retireAvant);
        expect(etatDesRetraits(d, SRC).episodes.e5?.etat === 'retire', 'l’état que dit le nom').toBe(dansRetires);
        const avant = journal(d);
        const [depart, arrivee] = BOUTS[bascule];
        if (a.ecrit === 'impossible') {
          expect(() => renouvelerApresRetour(d, SRC, depart, arrivee, 43, LE)).toThrow(/épisode e5, deux lignes retirerEpisode de suite en attente \(rang 2\) : impossible/);
          expect(journal(d)).toBe(avant);
          return;
        }
        const ecrites = renouvelerApresRetour(d, SRC, depart, arrivee, 43, LE);
        expect(ecrites).toEqual(a.ecrit === undefined ? [] : [a.ecrit]);
        expect(lignes(d).slice(avant.trim().split('\n').length)).toEqual(a.ecrit === undefined ? [] : [a.ecrit]);
        // La seconde fois, rien (R-2, R-3 : V2-03, cas 8d).
        const apres = journal(d);
        expect(renouvelerApresRetour(d, SRC, depart, arrivee, 43, LE)).toEqual([]);
        expect(journal(d)).toBe(apres);
      });
    }
  }
});

describe('RETOUR-T : le lot suivant, après R-1, R-3 et R-4, se calcule sans bloquant (calculerLot)', () => {
  /** Le lot de l'arrivée du retour (L(1), e5 public) vers `vers`, avec les événements en attente et l'état des retraits. */
  function lotSuivant(d: string, vers: Lignes) {
    const { evenements } = evenementsEnAttente(d, join(d, 'identifiants.jsonl'));
    const ep = etatDesRetraits(d, SRC).episodes;
    const retires = new Set(Object.keys(ep).filter((g) => ep[g].etat === 'retire'));
    return { evenements, r: calculerLot({ depart: L(1), arrivee: vers, etat: { retires, dejaPublies: new Set(), finalises: new Set() }, evenements, base: point(43, L(1)), source: SRC }) };
  }

  it('R-1 : le retrait renouvelé seul, e5 sort : accepté ; l’état reste celui d’avant (D111)', () => {
    const d = dossier('aucune', true);
    renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE);
    expect(etatDesRetraits(d, SRC).episodes.e5).toEqual({ etat: 'retire', le: new Date(T).toISOString(), motif: 'publié avant' });
    const { evenements, r } = lotSuivant(d, L(0));
    expect([evenements, r.bloquants]).toEqual([[{ rang: 0, type: 'retirerEpisode', guid: 'e5' }], []]);
  });

  it('R-3 : le retrait déjà en attente, seul (jamais deux retraits de suite)', () => {
    const d = dossier('retrait', false);
    renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE);
    const { evenements, r } = lotSuivant(d, L(0));
    expect([evenements, r.bloquants]).toEqual([[{ rang: 0, type: 'retirerEpisode', guid: 'e5' }], []]);
  });

  it('R-4 : le rétablissement en attente sauté ; seul, aucun événement, e5 reste public ; suivi d’un retrait, le retrait seul ; caduques nommées', () => {
    const d = dossier('retablissement', true);
    renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE);
    const seul = lotSuivant(d, L(1));
    expect([seul.evenements, seul.r.bloquants, evenementsEnAttente(d, join(d, 'x')).caduques]).toEqual([[], [], [{ rang: 2, guid: 'e5', retour: 43 }]]);
    const d2 = dossier('retablissement-retrait', true);
    renouvelerApresRetour(d2, SRC, L(0), L(1), 43, LE);
    const suivi = lotSuivant(d2, L(0));
    expect([suivi.evenements, suivi.r.bloquants]).toEqual([[{ rang: 0, type: 'retirerEpisode', guid: 'e5' }], []]);
  });

  it('R-4 : sans la ligne caduque, le lot suivant porterait retablirEpisode depuis public : le calcul le refuse (la mutation du plan)', () => {
    const d = dossier('retablissement', true);
    const { r } = lotSuivant(d, L(1));
    expect(r.bloquants.length).toBeGreaterThan(0);
  });
});

describe('Le renouvellement en essai, et une ligne coupée (F17, D112)', () => {
  it('F17-R1 : en essai, rien n’est écrit ; une ligne coupée au bout du journal arrête, avec son remède, s’il y a une ligne à écrire', () => {
    const d = dossier('aucune', true);
    const avant = journal(d);
    expect(renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE, { essai: true })).toHaveLength(1);
    expect(journal(d)).toBe(avant);
    appendFileSync(join(d, 'evenements-episodes.jsonl'), '{"guid":"e7","le');
    // Avant le marquage, aucune reprise : la commande se relance, `preparer` comme `publier` (R-14 de la revue 1, T2-1 de la revue 2 de 07v-3b).
    expect(() => renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE, { essai: true })).toThrow(new ErreurDossier(
      'evenements-episodes.jsonl : la dernière ligne n’est pas finie : la retirer, elle seule (un retirer-episode arrêté pendant son ajout), puis relancer la commande : rien n’est écrit, et une approbation reste approuvée',
    ));
    // Rien à écrire : la ligne coupée n'arrête pas l'essai (R-2).
    expect(renouvelerApresRetour(d, SRC, L(1), L(1), 43, LE, { essai: true })).toEqual([]);
  });

  it('R-2 (revue 1 de 07v-3b) : une ligne à écrire hors de son schéma (un le faux) : l’essai l’arrête comme l’écriture, un arrêt nommé, rien n’est écrit', () => {
    const d = dossier('aucune', true);
    const avant = journal(d);
    for (const essai of [true, false]) {
      expect(() => renouvelerApresRetour(d, SRC, L(0), L(1), 43, 'pas une heure', { essai }), String(essai))
        .toThrow(new ErreurDossier('evenements-episodes.jsonl : la ligne retirerEpisode de e5 ne passerait pas son schéma (le) : rien n’est écrit'));
    }
    expect(journal(d)).toBe(avant);
  });

  it('D112 : la ligne renouvelée coupée par un arrêt pendant son ajout se finit à l’identique à la reprise ; une autre ligne coupée arrête, avec son remède', () => {
    const d = dossier('aucune', true);
    const avant = journal(d);
    const ligne = '{"guid":"e5","le":"2026-11-19T04:00:00.000Z","motif":"retrait renouvelé après le retour n° 43","renouvele":43,"type":"retirerEpisode"}\n';
    appendFileSync(join(d, 'evenements-episodes.jsonl'), ligne.slice(0, 40));
    renouvelerApresRetour(d, SRC, L(0), L(1), 43, LE);
    expect(journal(d)).toBe(avant + ligne);
    const d2 = dossier('aucune', true);
    appendFileSync(join(d2, 'evenements-episodes.jsonl'), '{"guid":"e7","le');
    expect(() => renouvelerApresRetour(d2, SRC, L(0), L(1), 43, LE)).toThrow(/la dernière ligne n’est pas finie .*: la retirer, elle seule/);
  });
});
