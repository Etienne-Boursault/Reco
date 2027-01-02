/**
 * ORD-1 (plan PR-05 § 9.1, PR05-D40, § 20 point 5) : `comparerEpisodes`
 * range par saison (absente : 0), puis par numéro (absent : en dernier), puis
 * par GUID, explicitement, si bien que l'ordre ne dépend plus du rangement
 * des entrées. Le lecteur de l'instantané l'importe sans changer son ordre :
 * ses lignes sont déjà rangées par GUID (PR04-D61) ; c'est le cas des épisodes
 * égaux de `tests/catalog/lecteurInstantane.test.ts` (« PR04-D86 et D87 :
 * entry.id et ordre »), qui reste vert.
 */
import { describe, expect, it } from 'vitest';
import { comparerEpisodes } from '../../src/lib/catalog/ordreEpisodes';

interface E { nom: string; season?: number | null; number?: number | null; guid: string }
const parEpisode = comparerEpisodes((e: E) => ({ saison: e.season, numero: e.number, guid: e.guid }));
const ordre = (l: E[]): string[] => [...l].sort(parEpisode).map((e) => e.guid);

const EPISODES: E[] = [
  { nom: 'ep-003', season: 2, number: 1, guid: 'g-s2e1' },
  { nom: 'ep-001', season: 1, number: 2, guid: 'g-s1e2' },
  { nom: 'yt-zz', season: 1, number: null, guid: 'b-sans-numero' },
  { nom: 'ep-002', season: 1, number: 1, guid: 'g-s1e1' },
  { nom: '108b', season: 1, guid: 'a-sans-numero' },
  { nom: 'ep-000', number: 5, guid: 'g-sans-saison' },
  { nom: 'ep-009', season: 1, number: 2, guid: 'f-s1e2-bis' },
];
const ATTENDU = ['g-sans-saison', 'g-s1e1', 'f-s1e2-bis', 'g-s1e2', 'a-sans-numero', 'b-sans-numero', 'g-s2e1'];

describe('ORD-1 : comparerEpisodes', () => {
  it('saison, puis numéro (absent en dernier), puis GUID', () => {
    expect(ordre(EPISODES)).toEqual(ATTENDU);
  });

  it('le même ordre sur une liste rangée par nom de fichier et sur une liste rangée par GUID', () => {
    const parNom = [...EPISODES].sort((a, b) => (a.nom < b.nom ? -1 : 1));
    const parGuid = [...EPISODES].sort((a, b) => (a.guid < b.guid ? -1 : 1));
    expect(ordre(parNom)).toEqual(ATTENDU);
    expect(ordre(parGuid)).toEqual(ATTENDU);
    expect(ordre([...EPISODES].reverse())).toEqual(ATTENDU);
  });

  it('deux épisodes identiques s’égalent', () => {
    const e = { saison: 1, numero: 1, guid: 'x' };
    expect(comparerEpisodes((v: typeof e) => v)(e, { ...e })).toBe(0);
  });
});
