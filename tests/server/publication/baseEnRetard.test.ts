/**
 * La table de l'étape 2 bis (plan PR-07 § 4.2.2, PR07-D9, D42, D43 ;
 * `annexes/publication-site.md`, BR1 à BR5), fonction pure : RETARD-5 énumère
 * toutes les combinaisons et les juge par une table écrite ici, ligne par
 * ligne, avec les prédicats du plan écrits ici aussi (F6 : rien n'est importé
 * du code testé pour former l'attendu) ; RETARD-7, le témoin plus bas que
 * l'instantané servi ; quelques cas en dur.
 */
import { describe, expect, it } from 'vitest';
import { decider, etatDuRetard } from '../../../src/server/publication/baseEnRetard.ts';
import type { EntreesRetard, EnvoiRetard } from '../../../src/server/publication/baseEnRetard.ts';

const EB = 'b'.repeat(64);
const EX = 'e'.repeat(64);
const ENVOI_T = 'TemoinTemoinTemoinTemA';
const AUTRE = 'AutreAutreAutreAutreAA';

type T = EntreesRetard['temoin'];
type C = EntreesRetard['copie'];

/** Les prédicats du § 4.2.2, recopiés du plan (et non du code). */
function attendu(e: EntreesRetard, envoi: EnvoiRetard): string {
  const nT = e.temoin.classe === 'lu' ? e.temoin.numero : undefined;
  const nC = e.copie.classe === 'lue' ? e.copie.numero : undefined;
  const H = Math.max(e.servi, nT ?? 0, nC ?? 0);
  const contredit = e.temoin.classe === 'lu' && (e.temoin.numero > e.base.numero || (e.temoin.numero === e.base.numero && e.temoin.empreinte !== e.base.empreinte));
  const enRetard = H > e.base.numero || contredit;
  const duTemoin = e.temoin.classe === 'lu' && envoi.envoiId === e.temoin.envoiId && envoi.apres.numero === e.temoin.numero
    && envoi.apres.empreinte === e.temoin.empreinte && e.temoin.numero === H;
  // La table, ligne par ligne : [en retard, type, celui du témoin, nA > H, ligne] ; null : « sans effet ».
  const TABLE: [boolean, string | null, boolean | null, boolean | null, string][] = [
    [false, null, null, null, 'BR1'],
    [true, null, true, null, 'BR2'],
    [true, 'lot', false, null, 'BR3'],
    [true, 'complet', false, true, 'BR4'],
    [true, 'complet', false, false, 'BR5'],
  ];
  const cases = [enRetard, envoi.type, duTemoin, envoi.apres.numero > H] as const;
  const lignes = TABLE.filter((r) => r.slice(0, 4).every((v, i) => v === null || v === cases[i])).map((r) => r[4]);
  expect(lignes, 'chaque combinaison a exactement une ligne').toHaveLength(1);
  return `${lignes[0]} ${H}`;
}

describe('RETARD-5 : la totalité de la table de l’étape 2 bis', () => {
  it('RETARD-5 : chaque combinaison a une ligne et une seule, celle de decider, et aDepasser vaut H', () => {
    let n = 0;
    const vus = new Set<string>();
    for (const nB of [0, 5]) {
      const base = { numero: nB, empreinte: EB };
      const temoins: T[] = [{ classe: 'absent' }, { classe: 'illisible', motif: 'm' }];
      for (const nT of [nB - 1, nB, nB + 1]) for (const eT of [EB, EX]) if (nT >= 1) temoins.push({ classe: 'lu', numero: nT, empreinte: eT, envoiId: ENVOI_T });
      const copies: C[] = [{ classe: 'absente' }, { classe: 'illisible', motif: 'm' }];
      for (const nC of [nB - 1, nB, nB + 1]) if (nC >= 1) copies.push({ classe: 'lue', numero: nC, empreinte: EX });
      for (const temoin of temoins) for (const copie of copies) {
        const pivot = temoin.classe === 'lu' ? temoin.numero : nB;
        for (const servi of [pivot - 1, pivot, pivot + 1].filter((s) => s >= 0)) {
          const e: EntreesRetard = { base, temoin, copie, servi };
          const H = Math.max(servi, temoin.classe === 'lu' ? temoin.numero : 0, copie.classe === 'lue' ? copie.numero : 0);
          const arrivees = [H - 1, H, H + 1, temoin.classe === 'lu' ? temoin.numero : H].filter((a) => a >= 1);
          for (const type of ['lot', 'complet'] as const) for (const envoiId of [ENVOI_T, AUTRE]) for (const nA of arrivees) for (const eA of [EB, EX]) {
            const envoi: EnvoiRetard = { type, envoiId, apres: { numero: nA, empreinte: eA } };
            const r = decider(e, envoi);
            const [ligne, h] = attendu(e, envoi).split(' ');
            expect(`${r.ligne} ${r.aDepasser}`, JSON.stringify({ e, envoi })).toBe(`${ligne} ${h}`);
            expect(etatDuRetard(e)).toEqual({ enRetard: ligne !== 'BR1', aDepasser: Number(h) });
            // La garantie : jamais une arrivée ≤ H acceptée hors de BR2 (BR1 : H ≤ nB, l'étape 4 exige nA > nB).
            if (ligne === 'BR4') expect(nA).toBeGreaterThan(Number(h));
            if (ligne === 'BR1') expect(Number(h)).toBeLessThanOrEqual(nB);
            vus.add(ligne);
            n += 1;
          }
        }
      }
    }
    expect([...vus].sort()).toEqual(['BR1', 'BR2', 'BR3', 'BR4', 'BR5']);
    expect(n).toBeGreaterThan(4_000);
  });

  it('RETARD-5 : un témoin illisible ne compte pour rien, même sur une base à 0 d’empreinte non vide (M12)', () => {
    const e: EntreesRetard = { base: { numero: 0, empreinte: EB }, temoin: { classe: 'illisible', motif: 'm' }, copie: { classe: 'absente' }, servi: 0 };
    expect(decider(e, { type: 'lot', envoiId: AUTRE, apres: { numero: 1, empreinte: EX } })).toEqual({ ligne: 'BR1', enRetard: false, aDepasser: 0 });
  });

  it('RETARD-5 : base pas en retard, un renvoi complet de numéro ≤ H va à l’étape 3 (BR1), pas en 409 (le défaut de la v1)', () => {
    const e: EntreesRetard = { base: { numero: 42, empreinte: EB }, temoin: { classe: 'lu', numero: 42, empreinte: EB, envoiId: AUTRE }, copie: { classe: 'lue', numero: 42, empreinte: EB }, servi: 42 };
    expect(decider(e, { type: 'complet', envoiId: AUTRE, apres: { numero: 42, empreinte: EB } }).ligne).toBe('BR1');
  });
});

describe('RETARD-7 : un témoin plus bas que l’instantané servi ne se réécrit jamais', () => {
  it('RETARD-7 : témoin (41, envoi A), servi 42, base 40 : le renvoi de A : 409 base-en-retard, aDepasser 42 (BR3)', () => {
    const e: EntreesRetard = { base: { numero: 40, empreinte: EB }, temoin: { classe: 'lu', numero: 41, empreinte: EX, envoiId: ENVOI_T }, copie: { classe: 'absente' }, servi: 42 };
    expect(decider(e, { type: 'lot', envoiId: ENVOI_T, apres: { numero: 41, empreinte: EX } })).toEqual({ ligne: 'BR3', enRetard: true, aDepasser: 42 });
    expect(decider(e, { type: 'complet', envoiId: ENVOI_T, apres: { numero: 41, empreinte: EX } }).ligne).toBe('BR5');
    expect(decider({ ...e, servi: 41 }, { type: 'lot', envoiId: ENVOI_T, apres: { numero: 41, empreinte: EX } }).ligne).toBe('BR2');
  });
});
