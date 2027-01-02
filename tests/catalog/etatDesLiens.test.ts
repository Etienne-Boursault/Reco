/**
 * IMP-T3, côté TS : `etatDesLiens` (PRIMP-D6, 24/11/2026). Les lignes viennent de
 * `tests/fixtures/amorcage/journaux.json`, écrite par `tools/liens_journaux_json.py`
 * (`tests/test_liens_journaux_json.py`, F1) ; le corpus est celui du scénario de ce test.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contexteDeCarte, etatDesLiens } from '../../src/lib/catalog/etatDesLiens.ts';
import type { LigneAdresse } from '../../src/lib/catalog/etatDesLiens.ts';
import type { Corpus, Entree, Json } from '../../src/lib/catalog/invariants.ts';
import { normaliserCommeLesPages } from '../../src/lib/catalog/vuePages.ts';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/amorcage/journaux.json', import.meta.url), 'utf8')) as { lignes: LigneAdresse[]; sautees: number };
const UC = 'UCabcdefghijklmnopqrstuv';
const CH = `https://www.youtube.com/channel/${UC}`;
const AR = 'https://www.youtube.com/@Chaine';
const TMDB = 'https://www.themoviedb.org/movie/1/watch';
const le = (s: number): string => `2026-11-20T10:00:0${s}.000Z`;

const e = (chemin: string, donnees: Json): Entree => ({ chemin, donnees });
const fiche = (id: string, plus: Json = {}): Json => ({ id, title: `Titre ${id}`, creator: 'Autrice', types: ['film'], schemaVersion: 1, ...plus });
const yt = (url: string): Json => ({ label: 'YouTube', url, kind: 'official', ethics: 'neutral' });
const tmdb = (region: string): Json => ({ label: 'TMDB — où regarder', url: TMDB, kind: 'streaming', ethics: 'neutral', region });
const carte = (id: string, oeuvre: string, plus: Json): Json => ({
  id, sourceId: 's', episodeGuid: 'e1', title: `Titre ${oeuvre}`, creator: 'Autrice', types: ['film'], status: 'validated', kind: 'reco',
  quote: 'Q', timestamp: '00:01:00', transcriptSource: 'youtube', recommendedBy: 'Kyan', extractors: ['anthropic'], ...plus,
});
const mention = (id: string, itemId: string): Json => ({
  id, itemId, sourceRef: { sourceId: 's', episodeGuid: 'e1', timestamp: '00:01:00', transcriptSource: 'youtube' },
  quote: 'Q', recommendedBy: 'Kyan', kind: 'reco', status: 'validated', extractors: ['anthropic'], schemaVersion: 1,
});

/**
 * i1 : la fiche porte la chaîne `/channel/UC…` ; ubm-1 (qui connaît `UC…`) porte `@Chaine`, ubm-3 `@Autre`.
 * Deux poignées : l'œuvre n'a pas de contexte, la chaîne y garde sa clé `youtube:channel:UC…` ; dans le
 * contexte de ubm-1, la chaîne et `@Chaine` ont la même clé `youtube:@chaine`. i2 : TMDB en FR et en BE (ubm-2).
 * i3 : une fiche sans carte.
 */
function corpus(): Corpus {
  const cartes = [
    carte('ubm-1', 'i1', { externalIds: { youtubeChannelId: UC }, links: [yt(AR)] }),
    carte('ubm-2', 'i2', { links: [tmdb('FR'), tmdb('BE')] }),
    carte('ubm-3', 'i1', { links: [yt('https://www.youtube.com/@Autre')] }),
    carte('ubm-4', 'i1', { links: [] }),
  ];
  const oeuvreDe: Record<string, string> = { 'ubm-1': 'i1', 'ubm-2': 'i2', 'ubm-3': 'i1' };
  return {
    sources: [e('sources/s.json', { id: 's' })],
    episodes: [e('episodes/s/e1.json', { guid: 'e1', date: '2026-01-01T00:00:00Z' })],
    items: [e('items/s/i1.json', fiche('i1', { links: [yt(CH)] })), e('items/s/i2.json', fiche('i2')), e('items/s/i3.json', fiche('i3', { links: [tmdb('FR')] }))],
    recos: cartes.map((c) => e(`recos/s/${String(c.id)}.json`, c)),
    // ubm-4 n'a pas de mention : sa carte n'est rapportée à aucune œuvre.
    mentions: Object.entries(oeuvreDe).map(([r, o]) => e(`mentions/s/${r}.json`, mention(r, o))),
    redirections: {},
  };
}

const etats = (lignes: readonly LigneAdresse[]) => {
  const c = corpus();
  return etatDesLiens(lignes, c, normaliserCommeLesPages(c, new Map()));
};

describe('IMP-T3 : etatDesLiens, sur les lignes écrites par liens_journaux_json.py', () => {
  const r = etats(FIXTURE.lignes);
  const i1 = r.liens.get('i1') ?? [];
  const i2 = r.liens.get('i2') ?? [];

  it('le dernier événement fait etat ; un non-verifie après un ok garde le verifieLe de l’ok', () => {
    expect(i2[0]).toMatchObject({ region: 'FR', etat: 'non-verifie', verifieLe: le(1) });
  });

  it('une ligne de carte est rapportée à l’œuvre de sa mention, et la région distingue deux liens de même adresse', () => {
    expect(i2[1]).toMatchObject({ region: 'BE', etat: 'mort', verifieLe: le(3) });
  });

  it('une adresse vue dans deux contextes : la clé du lien de l’œuvre se calcule dans le contexte du porteur de la ligne', () => {
    // La ligne de l'œuvre (ok, clé youtube:channel) puis celle de ubm-1 (douteux, clé youtube:@chaine dans son contexte).
    expect(i1[0]).toEqual({ ...yt(CH), label: 'YouTube — chaîne', etat: 'douteux', verifieLe: le(5) });
    expect(i1[1]).toEqual({ ...yt(AR), label: 'YouTube — chaîne', etat: 'douteux', verifieLe: le(5) });
  });

  it('un lien sans événement n’a ni etat ni verifieLe ; une clé qui n’est plus sur l’œuvre est ignorée et comptée', () => {
    expect(i1[2]).toEqual({ ...yt('https://www.youtube.com/@Autre'), label: 'YouTube — chaîne' });
    expect(r.ignorees).toBe(1);
    expect([...r.liens.keys()].sort()).toEqual(['i1', 'i2']);
  });
});

describe('etatDesLiens : les porteurs sans œuvre et l’œuvre sans carte', () => {
  const ligne = (porteur: 'carte' | 'oeuvre', qui: string, etat: LigneAdresse['etat']): LigneAdresse =>
    ({ etape: 'reunion', sourceId: 's', [porteur]: qui, cle: TMDB, url: TMDB, etat, region: 'FR', le: le(8) }) as LigneAdresse;

  it('une carte sans mention, une œuvre inconnue : ignorées et comptées', () => {
    const r = etats([ligne('carte', 'ubm-4', 'ok'), ligne('carte', 'ubm-9', 'ok'), ligne('oeuvre', 'i9', 'ok')]);
    expect(r.liens.size).toBe(0);
    expect(r.ignorees).toBe(3);
  });

  it('une œuvre sans carte : sa clé dans un contexte vide ; un non-verifie seul n’a pas de verifieLe', () => {
    const r = etats([ligne('oeuvre', 'i3', 'non-verifie')]);
    expect(r.liens.get('i3')).toEqual([{ ...tmdb('FR'), etat: 'non-verifie' }]);
    expect(r.ignorees).toBe(0);
  });
});

/** T1-4, F2 : la même table que `tests/test_liens_brouillon.py` (`contexte_de_carte`), jouée côté TS. */
describe('contexteDeCarte : la table commune avec Python', () => {
  const table = JSON.parse(readFileSync(new URL('../fixtures/liens/contextes-de-carte.json', import.meta.url), 'utf8')) as { nom: string; carte: Json; poignee: string | null }[];
  it.each(table)('$nom', ({ carte: c, poignee }) => {
    expect(contexteDeCarte(c).poignee).toBe(poignee ?? undefined);
  });
});
