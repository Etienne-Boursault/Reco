/**
 * DEM-T, la totalité de la décision au démarrage (plan PR-04 § 5.5 et § 7.2 ;
 * `annexes/instantane-base.md` § 4.2 ; F3, F10) : toutes les classes de la base
 * (5), de la copie (3) et du témoin (3), et pour chaque classe présente les
 * rapports `<`, `=`, `>` entre les numéros, réalisés avec les numéros 1 à 3 et
 * les empreintes `a`, `b` et `c`. La table de l'annexe est recopiée ici en
 * données, chaque ligne avec ses conditions écrites en dur : chaque
 * combinaison tombe dans exactement une ligne (ni trou, ni chevauchement), et
 * `choisirSource` rend son servi, son état, son motif et ses causes.
 */
import { describe, expect, it } from 'vitest';
import { choisirSource } from '../../../src/server/catalogue/demarrage.ts';
import type { EntreeBase, EntreeCopie, EntreeTemoin } from '../../../src/server/catalogue/demarrage.ts';

type B = 'saine' | 'vide' | 'injoignable' | 'migration-echec' | 'invalide';
type C = 'absente' | 'illisible' | 'integre';
type T = 'absent' | 'illisible' | 'lu';
interface Cas {
  B: B; C: C; T: T;
  nB: number; eB: string; nC: number; eC: string; nT: number; eT: string;
}
interface Ligne {
  n: number;
  si: (x: Cas) => boolean;
  servi: 'base' | 'copie' | null;
  etat: 'ok' | 'degrade' | 'vide';
  motif?: string;
  /** Les causes propres à la ligne ; `copie-illisible`, `temoin-illisible` et la cause de la base s'y ajoutent par les règles de l'annexe. */
  causes: string[];
}

// Les prédicats de l'annexe, écrits ici d'après le texte, sans rien importer du code testé.
const aJourB = (x: Cas): boolean => x.nB > x.nT || (x.nB === x.nT && x.eB === x.eT);
const aJourC = (x: Cas): boolean => x.nC > x.nT || (x.nC === x.nT && x.eC === x.eT);
const conflit = (x: Cas): boolean => x.B === 'saine' && x.C === 'integre' && x.nB === x.nC && x.eB !== x.eC;
const sansCopie = (x: Cas): boolean => x.C === 'absente' || x.C === 'illisible';
const sansTemoin = (x: Cas): boolean => x.T === 'absent' || x.T === 'illisible';
const horsBase = (x: Cas): boolean => ['injoignable', 'migration-echec', 'invalide'].includes(x.B);
const dgSiCX = (x: Cas): 'ok' | 'degrade' => (x.C === 'illisible' ? 'degrade' : 'ok');
const MOTIF_B: Record<string, string> = { injoignable: 'base injoignable', 'migration-echec': 'migrations en échec', invalide: 'lecture de la base refusée', vide: 'base vide' };
const CAUSE_B: Record<string, string> = { injoignable: 'base-perdue', 'migration-echec': 'migration-echec', invalide: 'lecture-refusee', vide: 'base-vide' };

const TABLE: Ligne[] = [
  { n: 1, si: (x) => x.B === 'saine' && x.C === 'absente' && x.T === 'absent', servi: 'base', etat: 'ok', causes: [] },
  { n: 2, si: (x) => x.B === 'saine' && x.C === 'absente' && x.T === 'illisible', servi: 'base', etat: 'degrade', motif: 'témoin illisible', causes: [] },
  { n: 3, si: (x) => x.B === 'saine' && sansCopie(x) && x.T === 'lu' && x.nB > x.nT, servi: 'base', etat: 'ok', causes: [] },
  { n: 4, si: (x) => x.B === 'saine' && sansCopie(x) && x.T === 'lu' && x.nB === x.nT && x.eB === x.eT, servi: 'base', etat: 'ok', causes: [] },
  { n: 5, si: (x) => x.B === 'saine' && sansCopie(x) && x.T === 'lu' && x.nB === x.nT && x.eB !== x.eT, servi: null, etat: 'degrade', motif: 'base de même numéro que le témoin, autre empreinte', causes: ['base-en-retard'] },
  { n: 6, si: (x) => x.B === 'saine' && sansCopie(x) && x.T === 'lu' && x.nB < x.nT, servi: null, etat: 'degrade', motif: 'base en retard sur le témoin', causes: ['base-en-retard'] },
  { n: 7, si: (x) => x.B === 'saine' && x.C === 'illisible' && sansTemoin(x), servi: 'base', etat: 'degrade', motif: 'copie illisible, sans témoin', causes: [] },
  { n: 8, si: (x) => x.B === 'saine' && x.C === 'integre' && sansTemoin(x) && x.nB > x.nC, servi: 'base', etat: 'degrade', motif: 'témoin perdu', causes: ['temoin-perdu'] },
  { n: 9, si: (x) => x.B === 'saine' && x.C === 'integre' && sansTemoin(x) && x.nB === x.nC && x.eB === x.eC, servi: 'base', etat: 'degrade', motif: 'témoin perdu', causes: ['temoin-perdu'] },
  { n: 10, si: (x) => x.B === 'saine' && x.C === 'integre' && sansTemoin(x) && x.nB === x.nC && x.eB !== x.eC, servi: null, etat: 'degrade', motif: 'deux contenus sous un même numéro, sans témoin', causes: ['deux-contenus', 'temoin-perdu'] },
  { n: 11, si: (x) => x.B === 'saine' && x.C === 'integre' && sansTemoin(x) && x.nB < x.nC, servi: null, etat: 'degrade', motif: 'copie plus récente sans témoin', causes: ['base-en-retard', 'temoin-perdu'] },
  { n: 12, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC < x.nB && x.T === 'lu' && aJourB(x), servi: 'base', etat: 'ok', causes: [] },
  { n: 13, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC < x.nB && x.T === 'lu' && !aJourB(x), servi: null, etat: 'degrade', motif: 'base en retard sur le témoin (la copie l’est aussi)', causes: ['base-en-retard'] },
  { n: 14, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC === x.nB && x.eC === x.eB && x.T === 'lu' && aJourB(x), servi: 'base', etat: 'ok', causes: [] },
  { n: 15, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC === x.nB && x.eC === x.eB && x.T === 'lu' && !aJourB(x), servi: null, etat: 'degrade', motif: 'base et copie en retard sur le témoin', causes: ['base-en-retard'] },
  { n: 16, si: (x) => conflit(x) && x.T === 'lu' && x.nT === x.nB && x.eT === x.eB, servi: 'base', etat: 'degrade', motif: 'copie d’un autre contenu au même numéro', causes: ['deux-contenus'] },
  { n: 17, si: (x) => conflit(x) && x.T === 'lu' && x.nT === x.nB && x.eT === x.eC, servi: 'copie', etat: 'degrade', motif: 'base d’un autre contenu au même numéro', causes: ['base-en-retard', 'deux-contenus', 'origine-copie'] },
  { n: 18, si: (x) => conflit(x) && x.T === 'lu' && x.nT === x.nB && x.eT !== x.eB && x.eT !== x.eC, servi: null, etat: 'degrade', motif: 'trois contenus au même numéro', causes: ['base-en-retard', 'deux-contenus'] },
  { n: 19, si: (x) => conflit(x) && x.T === 'lu' && x.nT < x.nB, servi: null, etat: 'degrade', motif: 'deux contenus sous un même numéro', causes: ['deux-contenus'] },
  { n: 20, si: (x) => conflit(x) && x.T === 'lu' && x.nT > x.nB, servi: null, etat: 'degrade', motif: 'base et copie en retard sur le témoin', causes: ['base-en-retard', 'deux-contenus'] },
  { n: 21, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC > x.nB && x.T === 'lu' && aJourC(x), servi: 'copie', etat: 'degrade', motif: 'base en retard sur la copie', causes: ['base-en-retard', 'origine-copie'] },
  { n: 22, si: (x) => x.B === 'saine' && x.C === 'integre' && x.nC > x.nB && x.T === 'lu' && !aJourC(x), servi: null, etat: 'degrade', motif: 'base et copie en retard sur le témoin', causes: ['base-en-retard'] },
  { n: 23, si: (x) => x.B === 'vide' && x.C === 'absente' && x.T === 'absent', servi: null, etat: 'vide', motif: 'aucune publication encore', causes: [] },
  { n: 24, si: (x) => x.B === 'vide' && x.C === 'absente' && (x.T === 'illisible' || x.T === 'lu'), servi: null, etat: 'degrade', motif: 'base vide, alors qu’un témoin dit qu’une publication a existé', causes: [] },
  { n: 25, si: (x) => x.B === 'vide' && x.C === 'illisible', servi: null, etat: 'degrade', motif: 'base vide, copie illisible', causes: [] },
  { n: 26, si: (x) => horsBase(x) && sansCopie(x), servi: null, etat: 'degrade', causes: [] },
  { n: 27, si: (x) => (x.B === 'vide' || horsBase(x)) && x.C === 'integre' && sansTemoin(x), servi: null, etat: 'degrade', motif: 'copie sans témoin', causes: ['temoin-perdu'] },
  { n: 28, si: (x) => (x.B === 'vide' || horsBase(x)) && x.C === 'integre' && x.T === 'lu' && aJourC(x), servi: 'copie', etat: 'degrade', causes: ['origine-copie'] },
  { n: 29, si: (x) => (x.B === 'vide' || horsBase(x)) && x.C === 'integre' && x.T === 'lu' && !aJourC(x), servi: null, etat: 'degrade', motif: 'copie en retard sur le témoin', causes: [] },
];

/** L'état des lignes 3 et 4 dépend de la copie (« ok, degrade si copie illisible »). */
const etatDe = (l: Ligne, x: Cas): string => ([3, 4].includes(l.n) ? dgSiCX(x) : l.etat);
/** Le motif « selon B » des lignes 26 et 28. */
const motifDe = (l: Ligne, x: Cas): string | undefined => (l.n === 26 ? `${MOTIF_B[x.B]}, copie ${x.C}` : l.n === 28 ? MOTIF_B[x.B] : l.motif);
const ORDRE = ['base-perdue', 'migration-echec', 'lecture-refusee', 'base-vide', 'base-en-retard', 'deux-contenus', 'temoin-illisible', 'temoin-perdu', 'copie-illisible', 'origine-copie'];
/** Les causes de la ligne, plus les règles de l'annexe : la cause de la base hors de la ligne 23, la copie et le témoin illisibles. */
function causesDe(l: Ligne, x: Cas): string[] {
  const c = [...l.causes];
  if (x.B !== 'saine' && l.n !== 23) c.push(CAUSE_B[x.B]);
  if (x.C === 'illisible') c.push('copie-illisible');
  if (x.T === 'illisible') c.push('temoin-illisible');
  return c.sort((a, b) => ORDRE.indexOf(a) - ORDRE.indexOf(b));
}

/** Toutes les combinaisons : chaque classe, et pour les classes qui portent un couple, les numéros 1 à 3 et les empreintes a à c. */
function combinaisons(): Cas[] {
  const couples = [1, 2, 3].flatMap((n) => ['a', 'b', 'c'].map((e) => [n, e] as const));
  const sans = [[0, ''] as const];
  const cas: Cas[] = [];
  for (const B of ['saine', 'vide', 'injoignable', 'migration-echec', 'invalide'] as B[]) {
    for (const [nB, eB] of B === 'saine' ? couples : sans) {
      for (const C of ['absente', 'illisible', 'integre'] as C[]) {
        for (const [nC, eC] of C === 'integre' ? couples : sans) {
          for (const T of ['absent', 'illisible', 'lu'] as T[]) {
            for (const [nT, eT] of T === 'lu' ? couples : sans) cas.push({ B, C, T, nB, eB, nC, eC, nT, eT });
          }
        }
      }
    }
  }
  return cas;
}

function entrees(x: Cas): { base: EntreeBase; copie: EntreeCopie; temoin: EntreeTemoin } {
  const base: EntreeBase = x.B === 'saine' ? { classe: 'saine', numero: x.nB, empreinte: x.eB } : x.B === 'vide' ? { classe: 'vide' } : { classe: x.B, motif: 'm' };
  const copie: EntreeCopie = x.C === 'integre' ? { classe: 'integre', numero: x.nC, empreinte: x.eC } : x.C === 'illisible' ? { classe: 'illisible', motif: 'm' } : { classe: 'absente' };
  const temoin: EntreeTemoin = x.T === 'lu' ? { classe: 'lu', numero: x.nT, empreinte: x.eT } : x.T === 'illisible' ? { classe: 'illisible', motif: 'm' } : { classe: 'absent' };
  return { base, copie, temoin };
}

const nom = (x: Cas): string => `B ${x.B}${x.B === 'saine' ? ` ${x.nB}${x.eB}` : ''}, C ${x.C}${x.C === 'integre' ? ` ${x.nC}${x.eC}` : ''}, T ${x.T}${x.T === 'lu' ? ` ${x.nT}${x.eT}` : ''}`;

describe('DEM-T : la table de démarrage est totale, et choisirSource la suit', () => {
  const tous = combinaisons();

  it('DEM-T : les combinaisons couvrent les cinq classes de la base, les trois de la copie et les trois du témoin', () => {
    // (9 + 4) × (9 + 2) × (9 + 2) : neuf couples pour chaque classe qui en porte un.
    expect(tous).toHaveLength(13 * 11 * 11);
  });

  it('DEM-T : chaque combinaison tombe dans exactement une ligne de la table (ni trou, ni chevauchement)', () => {
    const fautes = tous.flatMap((x) => {
      const lignes = TABLE.filter((l) => l.si(x)).map((l) => l.n);
      return lignes.length === 1 ? [] : [`${nom(x)} : lignes [${lignes.join(', ')}]`];
    });
    expect(fautes).toEqual([]);
    expect(new Set(tous.map((x) => TABLE.find((l) => l.si(x))?.n)).size).toBe(29);
  });

  it('DEM-T : pour chaque combinaison, choisirSource rend la ligne, le servi, l’état, le motif et les causes de la table', () => {
    const fautes = tous.flatMap((x) => {
      const l = TABLE.find((t) => t.si(x));
      if (l === undefined) return [`${nom(x)} : aucune ligne`];
      const d = choisirSource({ source: 'base', ...entrees(x) });
      const recu = [d.ligne, d.servi, d.etat, d.motif, d.causes.map((c) => c.cause)];
      const attendu = [l.n, l.servi, etatDe(l, x), motifDe(l, x), causesDe(l, x)];
      return JSON.stringify(recu) === JSON.stringify(attendu) ? [] : [`${nom(x)} : reçu ${JSON.stringify(recu)}, attendu ${JSON.stringify(attendu)}`];
    });
    expect(fautes.slice(0, 10)).toEqual([]);
  });

  it('DEM-T (I-8) : un 503 n’est jamais ok', () => {
    const decisions = tous.map((x) => choisirSource({ source: 'base', ...entrees(x) }));
    expect(decisions.filter((d) => d.servi === null && d.etat === 'ok')).toEqual([]);
  });
});
