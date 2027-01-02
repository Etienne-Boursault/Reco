/**
 * PAGE-1, PAGE-2 et PAGE-3 (plan PR-05 § 9.1) pour les fiches, les épisodes,
 * les invités et les formulaires de signalement : les paramètres sont ceux
 * qu'énumérait l'ancien `getStaticPaths` (attendus en dur), les données celles
 * de ses props, et un paramètre inconnu, hostile ou connu mais filtré rend
 * `null`. Fixture à deux sources (`fixturePages.ts`), lecteur simulé, instant
 * fixé sur le lecteur (`fixer`, PR06-D4 ; F15).
 */
import { describe, expect, it } from 'vitest';
import { donneesDEpisode, parametresDEpisode } from '../../src/lib/pages/episode';
import { donneesDeFiche, parametresDeFiche } from '../../src/lib/pages/fiche';
import { donneesDInvite, parametresDInvite } from '../../src/lib/pages/invite';
import { donneesDeSignalement } from '../../src/lib/pages/signalement';
import { fauxLecteur } from './aides';
import { deuxSources, episode, item } from './fixturePages';

const HOSTILES = ['%', '%2e%2e', '..', '\u0000', 'x'.repeat(10_000), 'constructor', '__proto__'];
const OEUVRES = new Map([['a', { id: 'a', title: 'A', types: ['film'] }]]);
/** Un lecteur à l'instant du 1er juillet 2020, sauf `instant` donné (`null` : l'horloge). */
const lecteur = (instant: string | null = '2020-07-01T00:00:00Z') => {
  const l = fauxLecteur(deuxSources(), OEUVRES);
  l.fixer(instant);
  return l;
};

describe('les fiches d’œuvre', () => {
  it('PAGE-1 : une fiche par œuvre à mention visible, source par source', async () => {
    expect(await parametresDeFiche(lecteur())).toEqual([
      { params: { source: 'un', itemId: 'a' } },
      { params: { source: 'un', itemId: 'j' } },
      { params: { source: 'deux', itemId: 'a' } },
      { params: { source: 'deux', itemId: 'k' } },
    ]);
  });

  it('PAGE-2 : l’œuvre, ses mentions de sa source seule, la tendance à l’instant injecté', async () => {
    const d = (await donneesDeFiche(lecteur(), { source: 'un', itemId: 'a' }))!;
    expect(d.source.id).toBe('un');
    expect(d.work.item).toMatchObject({ id: 'a', title: 'Œuvre a de un', creator: null, year: null, externalIds: {}, customLinks: [], watchProviders: [] });
    expect(d.work.mentions.map((m) => m.mention.id)).toEqual(['m2', 'm1']);
    expect(d.work.mentionCount).toBe(2);
    expect(d.work.recentCount).toBe(2);
    expect(d.work.trending).toBe(true);
    expect(d.similar).toEqual([]);
    expect(d.liens).toEqual([]);
  });

  it('D49 : sur un même lecteur, un autre instant fixé recalcule la tendance', async () => {
    const l = lecteur();
    expect((await donneesDeFiche(l, { source: 'un', itemId: 'a' }))!.work.recentCount).toBe(2);
    l.fixer('2030-01-01T00:00:00Z');
    const plusTard = (await donneesDeFiche(l, { source: 'un', itemId: 'a' }))!;
    expect(plusTard.work.recentCount).toBe(0);
    expect(plusTard.work.trending).toBe(false);
  });

  it('PAGE-2 : l’autre source a sa propre œuvre a', async () => {
    const d = (await donneesDeFiche(lecteur(), { source: 'deux', itemId: 'a' }))!;
    expect(d.work.item.title).toBe('Autre a');
    expect(d.work.mentions.map((m) => m.mention.id)).toEqual(['m5']);
    expect(d.work.mentions[0].mention).toMatchObject({ quote: 'Q', guestWork: false, sourceRef: { timestamp: '00:02:00', transcriptSource: 'youtube' } });
  });

  it('PAGE-3 : œuvre sans mention visible, sans mention, d’une autre source, inconnue ou hostile : null', async () => {
    const l = lecteur();
    for (const params of [
      { source: 'un', itemId: 'b' }, { source: 'un', itemId: 'c' }, { source: 'deux', itemId: 'j' },
      { source: 'trois', itemId: 'a' }, { source: 'un' }, {}, ...HOSTILES.map((itemId) => ({ source: 'un', itemId })),
    ]) {
      expect(await donneesDeFiche(l, params)).toBeNull();
    }
  });

  it('sans instant fixé, la fiche se calcule sur l’horloge (rien n’en dépend ici)', async () => {
    expect((await donneesDeFiche(lecteur(null), { source: 'un', itemId: 'a' }))?.work.mentionCount).toBe(2);
  });

  it('une œuvre à page absente du modèle lève : un défaut, pas un 404', async () => {
    await expect(donneesDeFiche(fauxLecteur(deuxSources()), { source: 'un', itemId: 'a' })).rejects.toThrow('absente du modèle');
  });

  it('SIG-D9 : le signalement suit l’œuvre et les œuvres du même créateur, `null` sans signalement', async () => {
    const SIGNALEMENT = { situation: 'Situation inventée.', source: 'https://exemple.test/s', severity: 'accusation' };
    const c = deuxSources();
    // `a` et `j` : le même créateur inventé ; seule `a` porte le signalement, pour voir que rien ne se propage.
    c.items = [
      item('a', 'un', { creator: 'Nom Inventé', creatorFlag: SIGNALEMENT }),
      item('j', 'un', { types: ['jeu'], creator: 'Nom Inventé' }),
    ];
    const l = fauxLecteur(c, OEUVRES);
    l.fixer('2020-07-01T00:00:00Z');
    const signalee = (await donneesDeFiche(l, { source: 'un', itemId: 'a' }))!;
    expect(signalee.work.item.creatorFlag).toEqual(SIGNALEMENT);
    expect(signalee.similar.map((s) => [s.id, s.creatorFlag])).toEqual([['j', null]]);
    const autre = (await donneesDeFiche(fauxLecteur(c, new Map([['j', { id: 'j', title: 'J', types: ['jeu'] }]])), { source: 'un', itemId: 'j' }))!;
    expect(autre.work.item.creatorFlag).toBeNull();
    expect(autre.similar.map((s) => [s.id, s.creatorFlag])).toEqual([['a', SIGNALEMENT]]);
  });
});

describe('les épisodes', () => {
  it('PR05-D54 levée en 05b : à saison et numéro égaux, le GUID départage, pas l’ordre de la collection (comparerEpisodes)', async () => {
    const memes = { sources: deuxSources().sources, episodes: [episode('zz', 'un', { season: 1, number: 1 }), episode('aa', 'un', { season: 1, number: 1 })] };
    expect((await parametresDEpisode(fauxLecteur(memes))).map((p) => p.params.guid)).toEqual(['aa', 'zz']);
  });

  it('PAGE-1 : tous les épisodes de chaque source, par saison puis numéro (absent : en dernier)', async () => {
    expect(await parametresDEpisode(lecteur())).toEqual([
      { params: { source: 'un', guid: 'e1' } },
      { params: { source: 'un', guid: 'e2' } },
      { params: { source: 'un', guid: 'e3' } },
      { params: { source: 'deux', guid: 'd2' } },
      { params: { source: 'deux', guid: 'd4' } },
      { params: { source: 'deux', guid: 'd3' } },
      { params: { source: 'deux', guid: 'd1' } },
    ]);
  });

  it('PAGE-2 : le précédent, le suivant, les recos publiées de l’épisode dans l’ordre prononcé', async () => {
    const d = (await donneesDEpisode(lecteur(), { source: 'un', guid: 'e1' }))!;
    expect(d.source.id).toBe('un');
    expect(d.episode.guid).toBe('e1');
    expect([d.prevGuid, d.nextGuid]).toEqual([null, 'e2']);
    expect(d.recos.map((r) => r.id)).toEqual(['r1', 'r2']);
    const fin = (await donneesDEpisode(lecteur(), { source: 'un', guid: 'e3' }))!;
    expect([fin.prevGuid, fin.nextGuid, fin.recos]).toEqual(['e2', null, []]);
    expect((await donneesDEpisode(lecteur(), { source: 'deux', guid: 'd1' }))!.recos.map((r) => r.id)).toEqual(['r5']);
  });

  it('PAGE-3 : GUID inconnu, d’une autre source, source inconnue ou hostile : null', async () => {
    const l = lecteur();
    for (const params of [{ source: 'un', guid: 'd1' }, { source: 'deux', guid: 'e1' }, { source: 'trois', guid: 'e1' }, { source: 'un' }, ...HOSTILES.map((guid) => ({ source: 'un', guid }))]) {
      expect(await donneesDEpisode(l, params)).toBeNull();
    }
  });
});

describe('les invités', () => {
  it('PAGE-1 : les invités de chaque source, animateurs et mentions écartées exclus', async () => {
    expect(await parametresDInvite(lecteur())).toEqual([
      { params: { source: 'un', name: 'navo' } },
      { params: { source: 'deux', name: 'carla' } },
    ]);
  });

  it('PAGE-2 et PAGE-3 : le nom retrouvé depuis l’adresse ; inconnu, animateur, écarté ou hostile : null', async () => {
    const l = lecteur();
    expect(await donneesDInvite(l, { source: 'un', name: 'navo' })).toMatchObject({ source: { id: 'un' }, guestName: 'Navo' });
    for (const params of [{ source: 'un', name: 'kyan' }, { source: 'un', name: 'fantome' }, { source: 'un', name: 'carla' }, { source: 'trois', name: 'navo' }, { source: 'un' }, ...HOSTILES.map((name) => ({ source: 'un', name }))]) {
      expect(await donneesDInvite(l, params)).toBeNull();
    }
  });
});

describe('les formulaires de signalement', () => {
  it('PAGE-1 : un formulaire pour chaque reco publiée d’une source connue', async () => {
    const l = lecteur();
    for (const [source, recoId] of [['un', 'r2'], ['un', 'r1'], ['un', 'r4'], ['deux', 'r5']]) {
      expect((await donneesDeSignalement(l, { source, recoId }))?.reco.data.id).toBe(recoId);
    }
  });

  it('PAGE-2 : le retour mène à l’épisode quand sa page existe, au catalogue sinon', async () => {
    const l = lecteur();
    expect(await donneesDeSignalement(l, { source: 'un', recoId: 'r1' })).toMatchObject({
      source: { id: 'un' }, reco: { data: { id: 'r1' } }, backHref: '/un/episode/e1', backToEpisode: true,
    });
    expect(await donneesDeSignalement(l, { source: 'un', recoId: 'r4' })).toMatchObject({ backHref: '/un', backToEpisode: false });
  });

  it('PAGE-3 : brouillon, autre source, source inconnue ou hostile : null', async () => {
    const l = lecteur();
    for (const params of [{ source: 'un', recoId: 'r3' }, { source: 'un', recoId: 'r5' }, { source: 'trois', recoId: 'r6' }, { source: 'un' }, ...HOSTILES.map((recoId) => ({ source: 'un', recoId }))]) {
      expect(await donneesDeSignalement(l, params)).toBeNull();
    }
  });
});
