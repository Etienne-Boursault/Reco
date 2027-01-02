/**
 * Les registres du publieur tels que le `/bord` les lit (BV-4a, T5, plan § 2 « Les preuves », 3 ; F1, F13).
 *
 * `tests/fixtures/bord/registres-publieur.json` porte, écrits par le vrai code du publieur (`ajouterPublication`,
 * `dejaPublies`, `ecrireExport`) : `deja-publies.json`, `registre/publications.jsonl` et les exports confirmés. Il porte
 * aussi ce que le publieur en conclut (`attendu` : `dejaPublies`, `dernieresParEnvoi`, `estConfirmation`), que
 * `tests/test_bord_publication.py` exige de `tools/bord_publication.py`. Une forme recopiée à la main ne prouverait rien.
 *
 * Le scénario, un cas par règle (PR07v-D45 : plusieurs lignes pour un même `envoiId`, la dernière fait foi) :
 * - n° 41, `applique` : complet, premier ; `deja-publies.json` est écrit à ce moment (jusqua 41) ;
 * - n° 42 : un `refuse`, puis un `applique` du même envoi (la reprise) : confirmé, et c'est la seconde ligne qui donne l'heure ;
 * - n° 43 : `deja-applique`, une confirmation comme une autre ;
 * - n° 44 : un `refuse` seul : pas une confirmation, et aucun export ;
 * - n° 45 : une remise `abandonnee` : pas une confirmation.
 * Les exports 42 et 43 sont au-delà de `jusqua` : le cache est périmé, l'état se complète par eux (D40).
 *
 * Les exports se comparent décompressés (le gzip de Node ne garantit pas les mêmes octets d'une version à l'autre).
 * Si la fixture manque ou a vieilli, l'échec porte le texte attendu en entier : le coller dans le fichier.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { dejaPublies } from '../../src/publieur/etatDeTravail.ts';
import { ajouterPublication, confirmees, dernieresParEnvoi, estConfirmation, lirePublications } from '../../src/publieur/registres.ts';
import type { Point } from '../../src/publieur/registres.ts';
import { citationL, episodeL, lignes, SRC } from '../catalog/lignesFixture.ts';
import { nouvelId, point } from '../bdd/aidesAppliquer.ts';

const FIXTURE = new URL('../fixtures/bord/registres-publieur.json', import.meta.url);
const CLE = 'venus-2026-12';
const IDS = { E1: nouvelId('E'), A1: nouvelId('A'), E2: nouvelId('E'), A2: nouvelId('A'), E3: nouvelId('E'), A3: nouvelId('A'), E4: nouvelId('E'), A4: nouvelId('A'), E5: nouvelId('E') };

/** Le catalogue de base plus `k` épisodes YouTube (`yt-v5`, `yt-v6`…), cités : le publieur y met 41, 42, 43. */
function catalogue(k: number): Lignes {
  const base = lignes();
  const plus = Array.from({ length: k }, (_, i) => `yt-v${i + 5}`);
  return lignes({
    episodes: [...base.episodes, ...plus.map((g) => episodeL(g))],
    citations: [...base.citations, ...plus.map((g, i) => citationL(`c${i + 5}`, 'b', g))],
  });
}

export interface RegistresBord {
  source: string;
  'deja-publies.json': string;
  'publications.jsonl': string;
  exports: Record<string, string>;
  attendu: { publies: string[]; confirmees: [number, string][]; nonConfirmees: { envoiId: string; numero: number; resultat: string; le: string }[] };
}

/** Écrit le scénario par le code du publieur dans un dossier neuf, et rend ce que Python doit retrouver. */
function construire(): RegistresBord {
  const d = join(mkdtempSync(join(tmpdir(), 'registres-bord-')), 'publication');
  try {
    mkdirSync(join(d, 'exports'), { recursive: true });
    const sortie = (): void => undefined;
    /** L'export du numéro `n` : le catalogue qui compte `n - 40` épisodes YouTube. */
    const exporter = (n: number): void => writeFileSync(join(d, 'exports', `${n}.export.gz`), ecrireExport(catalogue(n - 40)).compresse);
    const ligne = (n: number, o: { envoiId: string; approbationId?: string; resultat: string; le: string; type?: 'lot' | 'complet'; motif?: 'publication' | 'premiere' | 'remise'; base?: Point }): void =>
      ajouterPublication(d, {
        numero: n, type: o.type ?? 'lot', motif: o.motif ?? 'publication', base: o.base ?? point(n - 1, catalogue(n - 41)), apres: point(n, catalogue(n - 40)), envoiId: o.envoiId,
        ...(o.approbationId === undefined ? {} : { approbationId: o.approbationId }), cleId: CLE, resultat: o.resultat, dureeMs: 0, le: o.le,
      });
    // 41 : complet, premier ; le cache de `deja-publies.json` est tenu à ce moment, comme au premier `preparer`.
    exporter(41);
    ligne(41, { envoiId: IDS.E1, approbationId: IDS.A1, resultat: 'applique', le: '2026-12-01T09:00:00.000Z', type: 'complet', motif: 'premiere', base: { numero: 0, empreinte: EMPREINTE_VIDE } });
    dejaPublies(d, SRC, sortie);
    // 42 : refusé, puis repris et confirmé (même envoi : la dernière ligne fait foi).
    ligne(42, { envoiId: IDS.E2, approbationId: IDS.A2, resultat: 'refuse', le: '2026-12-03T08:00:00.000Z' });
    exporter(42);
    ligne(42, { envoiId: IDS.E2, approbationId: IDS.A2, resultat: 'applique', le: '2026-12-03T08:30:00.000Z' });
    // 43 : `deja-applique`.
    exporter(43);
    ligne(43, { envoiId: IDS.E4, approbationId: IDS.A4, resultat: 'deja-applique', le: '2026-12-04T09:00:00.000Z' });
    // 44 : refusé, jamais repris : aucune confirmation, aucun export.
    ligne(44, { envoiId: IDS.E3, approbationId: IDS.A3, resultat: 'refuse', le: '2026-12-05T08:00:00.000Z' });
    // 45 : une remise abandonnée (sans approbation).
    ligne(45, { envoiId: IDS.E5, resultat: 'abandonnee', le: '2026-12-06T08:00:00.000Z', type: 'complet', motif: 'remise' });
    const pubs = lirePublications(d);
    const exports = Object.fromEntries(readdirSync(join(d, 'exports')).sort().map((f) => [f.replace('.export.gz', ''), readFileSync(join(d, 'exports', f)).toString('base64')]));
    return {
      source: SRC,
      'deja-publies.json': readFileSync(chemins(d).dejaPublies, 'utf8'),
      'publications.jsonl': readFileSync(chemins(d).publications, 'utf8'),
      exports,
      attendu: {
        publies: dejaPublies(d, SRC, sortie, { essai: true }),
        confirmees: confirmees(pubs).map((l) => [l.numero, l.le]),
        nonConfirmees: [...dernieresParEnvoi(pubs).values()].filter((l) => !estConfirmation(l.resultat)).map((l) => ({ envoiId: l.envoiId, numero: l.numero, resultat: l.resultat, le: l.le })),
      },
    };
  } finally {
    rmSync(join(d, '..'), { recursive: true, force: true });
  }
}

/** La fixture en texte : les exports compressés par le publieur, en base64. */
const enTexte = (r: RegistresBord): string => `${JSON.stringify(r, null, 2)}\n`;
const decompresse = (b64: string): string => gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');

describe('FIXT-REGISTRES (F1, F13) : la fixture des registres du publieur est celle que le publieur écrit maintenant', () => {
  it('est à jour : mêmes registres à l\'octet, mêmes exports une fois décompressés, mêmes conclusions', () => {
    const attendu = construire();
    let lu: RegistresBord;
    try {
      lu = JSON.parse(readFileSync(FIXTURE, 'utf8')) as RegistresBord;
    } catch (e) {
      throw new Error(`fixture absente ou illisible (${(e as Error).message}) ; texte attendu :\n${enTexte(attendu)}`);
    }
    const memes =
      lu.source === attendu.source && lu['deja-publies.json'] === attendu['deja-publies.json'] && lu['publications.jsonl'] === attendu['publications.jsonl'] &&
      JSON.stringify(lu.attendu) === JSON.stringify(attendu.attendu) && JSON.stringify(Object.keys(lu.exports)) === JSON.stringify(Object.keys(attendu.exports)) &&
      Object.keys(attendu.exports).every((n) => decompresse(lu.exports[n]) === decompresse(attendu.exports[n]));
    if (!memes) throw new Error(`fixture périmée ; texte attendu :\n${enTexte(attendu)}`);
  });
});

describe('le scénario dit ce que le publieur en conclut (les règles du publieur, pas celles de Python)', () => {
  const r = construire();
  it('la dernière ligne de chaque envoi fait foi : 41, 42 (refusé puis repris) et 43 sont confirmés, 44 et 45 ne le sont pas', () => {
    expect(r.attendu.confirmees.map(([n]) => n)).toEqual([41, 42, 43]);
    expect(r.attendu.nonConfirmees.map((l) => [l.numero, l.resultat])).toEqual([[44, 'refuse'], [45, 'abandonnee']]);
  });
  it('le cache est tenu à 41 et les exports 42 et 43 le complètent : sept épisodes déjà publiés, dont les trois des exports', () => {
    expect(JSON.parse(r['deja-publies.json'])).toMatchObject({ jusqua: 41 });
    expect(r.attendu.publies).toEqual(['e1', 'e2', 'e3', 'e4', 'yt-v5', 'yt-v6', 'yt-v7']);
    expect(Object.keys(r.exports)).toEqual(['41', '42', '43']);
  });
});
