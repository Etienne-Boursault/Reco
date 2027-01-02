/**
 * PR07c-D7 (24/11/2026, F1) : chaque champ corrigeable, posé puis retiré par un vrai fichier de correction, donne un plan
 * d'import écrit par le vrai `recuperer`. Ses octets sont ceux des fixtures que `tests/test_importer_poste.py` fait
 * appliquer au vrai importeur Python. Un champ ajouté à la liste sans valeur ici fait rougir ce test.
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { problemesDeLigne } from '../../src/lib/catalog/schemaPublication.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import { appliquerChamps, CHAMPS_CORRIGEABLES, decisionDuFichier, jugerChamps, lireCorrection } from '../../src/poste/correction.ts';
import type { LigneChamp } from '../../src/poste/correction.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, siteDuJournal, travailDe } from '../publieur/aidesRecuperer.ts';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'publieur');
const ENVOI = 'EplanPosteFixture0000A';
const CIBLES = { oeuvres: 'a', citations: 'c1', episodes: 'e1' } as const;
type T = keyof typeof CIBLES;

/** Une valeur légale pour chaque champ de la liste ; les quatorze identifiants externes sont tous portés. */
const POSES: Record<T, Record<string, unknown>> = {
  oeuvres: {
    title: 'Œuvre a corrigée', types: ['film', 'livre'], creator: 'Une autrice', year: 1999,
    externalIds: {
      tmdb: 123, tmdbType: 'movie', imdb: 'tt1', isbn: '9782070000000', musicbrainz: 'mb1', youtube: 'yt1', youtubeChannelId: 'UC1', instagram: 'ig1',
      tiktok: 'tk1', website: 'https://exemple.fr/site', watchPage: 'https://exemple.fr/voir', deezer: 'https://exemple.fr/deezer', spotify: 'sp1', openlibrary: 'OL1',
    },
  },
  citations: { kind: 'citation', timestamp: '00:12:34', transcriptSource: 'youtube', quote: 'Une phrase.', recommendedBy: 'Une invitée', guestWork: true, note: 'Une note.' },
  episodes: {
    number: 7, season: 2, title: 'Épisode corrigé', youtubeTitle: 'Titre YouTube', date: '2022-03-01T10:00:00.000Z', youtubeUrl: 'https://exemple.fr/video',
    imageUrl: 'https://exemple.fr/image.jpg', youtubeDuration: 3600, description: 'Une description.', guests: ['Une invitée'],
  },
};
/** Les champs que le schéma public exige : ils se corrigent, mais ne se retirent pas. */
const OBLIGATOIRES: Record<T, readonly string[]> = { oeuvres: ['title', 'types'], citations: ['kind'], episodes: ['title'] };

const ligneDe = (l: Lignes, t: T) => l[t].find((x) => x[t === 'episodes' ? 'guid' : 'id'] === CIBLES[t])!;
const tables = Object.keys(CIBLES) as T[];

/** Le fichier de correction qui mène `depart` aux valeurs voulues, tel que le poste le lit, juge et applique. */
function corriger(depart: Lignes, voulu: (t: T, champ: string) => unknown, champs: (t: T) => string[]): Lignes {
  const texte = tables.flatMap((t) => champs(t).map((champ) => JSON.stringify({ table: t, id: CIBLES[t], champ, avant: ligneDe(depart, t)[champ] ?? null, apres: voulu(t, champ) })));
  const lu = lireCorrection(Buffer.from(`${texte.join('\n')}\n`));
  if (!lu.ok) throw new Error(lu.texte);
  const lignes = lu.lignes as LigneChamp[];
  expect(decisionDuFichier(jugerChamps(lignes, depart))).toEqual({ issue: 'appliquer' });
  const arrivee = appliquerChamps(depart, lignes);
  for (const t of tables) expect(problemesDeLigne(t as Table, ligneDe(arrivee, t))).toEqual([]);
  return arrivee;
}

async function planDe(depart: Lignes, arrivee: Lignes): Promise<Buffer> {
  const d = dossierAvecC(false, undefined, depart);
  const W = structuredClone(depart);
  const t = travailDe(d, { W, ecrivain: ecrivainSur(W) });
  const site = siteDuJournal(() => [enLigne(lot(depart, arrivee, point(41, depart), [], { approbation: { methode: 'poste' } }), { envoiId: ENVOI })]);
  await recuperer(contexteDe(d, site, t));
  expect(t.appels).toEqual(['ecrire 42']);
  return readFileSync(join(d, 'imports', '42.json'));
}

const poses = () => corriger(L(0), (t, c) => POSES[t][c], (t) => [...CHAMPS_CORRIGEABLES[t]]);

/**
 * La même table de cas pour les deux langages (F2) : `oui` si le poste admet la valeur. `tests/test_importer_poste.py`
 * vérifie que l'importeur écrit, relit et rejoue exactement les `oui`, et qu'il arrête ou déforme chaque `non`.
 * `linkOverrides` n'y est plus (tranche 5d, 24/11/2026) : le poste le refuse quelle que soit sa valeur.
 */
const U = 'https://exemple.fr/u';
const CAS: readonly (readonly [T, string, unknown, unknown, 'oui' | 'non'])[] = [
  ['oeuvres', 'title', 'Œuvre a', ' Titre ', 'oui'], ['oeuvres', 'title', 'Œuvre a', '   ', 'non'],
  ['oeuvres', 'types', ['film'], ['livre'], 'oui'], ['oeuvres', 'types', ['film'], ['film', 'livre'], 'oui'],
  ['oeuvres', 'types', ['film', 'livre'], ['livre', 'bd'], 'oui'], ['oeuvres', 'types', ['film'], ['film', 'film'], 'non'],
  ['oeuvres', 'types', ['film', 'livre'], ['livre', 'film'], 'non'], ['oeuvres', 'types', ['film', 'livre'], ['bd', 'film', 'livre'], 'non'],
  ['oeuvres', 'types', ['film'], ['bd', 'livre'], 'oui'], ['oeuvres', 'types', ['film'], ['livre', 'bd'], 'non'],
  ['oeuvres', 'creator', null, ' X ', 'oui'], ['oeuvres', 'creator', null, '', 'non'], ['oeuvres', 'creator', null, '  ', 'non'], ['oeuvres', 'creator', null, '\u001c\u0085', 'non'],
  ['oeuvres', 'year', null, 1800, 'oui'], ['oeuvres', 'year', null, 2100, 'oui'],
  ['oeuvres', 'externalIds', null, { tmdb: 1 }, 'oui'], ['oeuvres', 'externalIds', null, { isbn: ' x ' }, 'oui'], ['oeuvres', 'externalIds', null, { isbn: '' }, 'oui'],
  ['oeuvres', 'externalIds', null, { tmdbType: 'tv' }, 'oui'], ['oeuvres', 'externalIds', null, { watchPage: U }, 'oui'],
  ['oeuvres', 'externalIds', null, {}, 'non'], ['oeuvres', 'externalIds', null, { tmdb: 0 }, 'non'], ['oeuvres', 'externalIds', null, { tmdb: -1 }, 'non'],
  ['citations', 'kind', 'reco', 'citation', 'oui'], ['citations', 'timestamp', null, '99:59:59', 'oui'], ['citations', 'timestamp', null, '00:60:00', 'non'], ['citations', 'timestamp', null, '00:00:60', 'non'], ['citations', 'transcriptSource', null, 'acast', 'oui'],
  ['citations', 'quote', null, ' Q ', 'oui'], ['citations', 'quote', null, '', 'non'], ['citations', 'quote', null, '  ', 'non'],
  ['citations', 'recommendedBy', null, ' X ', 'oui'], ['citations', 'recommendedBy', null, '', 'non'], ['citations', 'recommendedBy', null, '  ', 'non'],
  ['citations', 'note', null, '', 'oui'], ['citations', 'note', null, '  ', 'oui'], ['citations', 'guestWork', null, true, 'oui'],
  ['episodes', 'number', null, 0, 'oui'], ['episodes', 'number', null, -1, 'oui'], ['episodes', 'season', null, 0, 'oui'],
  ['episodes', 'title', 'Épisode e1', '', 'oui'], ['episodes', 'title', 'Épisode e1', '  ', 'oui'], ['episodes', 'youtubeTitle', null, '', 'oui'],
  ['episodes', 'description', null, '', 'oui'], ['episodes', 'description', null, '  ', 'oui'], ['episodes', 'youtubeDuration', null, 0, 'oui'],
  ['episodes', 'youtubeDuration', null, -5, 'oui'], ['episodes', 'guests', null, [''], 'oui'], ['episodes', 'guests', null, ['A', 'A'], 'oui'],
  ['episodes', 'date', '2021-02-14T00:00:00.000Z', '2022-03-01T00:00:00.000Z', 'oui'], ['episodes', 'date', '2021-02-14T00:00:00.000Z', '2022-03-01T10:00:00.000Z', 'oui'],
  ['episodes', 'date', '2021-02-14T00:00:00.000Z', null, 'oui'],
];

describe('D7 (F1) : chaque champ corrigeable passe du fichier au plan d’import', () => {
  it('la table des valeurs porte exactement les champs de la liste', () => {
    for (const t of tables) expect(Object.keys(POSES[t]).sort()).toEqual([...CHAMPS_CORRIGEABLES[t]].sort());
  });

  it('le plan des champs posés a les octets de la fixture', async () => {
    expect((await planDe(L(0), poses())).equals(readFileSync(join(FIXTURES, 'plan-poste-poses.json')))).toBe(true);
  });

  it('le plan des champs retirés a les octets de la fixture', async () => {
    const depart = poses();
    const arrivee = corriger(depart, () => null, (t) => CHAMPS_CORRIGEABLES[t].filter((c) => !OBLIGATOIRES[t].includes(c)));
    expect((await planDe(depart, arrivee)).equals(readFileSync(join(FIXTURES, 'plan-poste-retires.json')))).toBe(true);
  });

  it('la table des valeurs : le poste admet les `oui`, refuse les `non`, et la fixture lue par Python est cette table', () => {
    for (const [table, champ, avant, apres, attendu] of CAS) {
      const lu = lireCorrection(Buffer.from(`${JSON.stringify({ table, id: CIBLES[table], champ, avant, apres })}\n`));
      expect([table, champ, apres, lu.ok ? 'oui' : 'non']).toEqual([table, champ, apres, attendu]);
    }
    const cas = CAS.map(([table, champ, avant, apres, poste]) => ({ table, cle: CIBLES[table], champ, avant, apres, poste }));
    expect(Buffer.from(`${JSON.stringify(cas)}\n`).equals(readFileSync(join(FIXTURES, 'valeurs-poste.json')))).toBe(true);
  });
});
