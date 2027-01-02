/**
 * `normaliser()` et `vueReco()` (`02` § 2, § 3, § 10, § 11) : R-V1 à R-V8,
 * les classes d'écart et leur traitement, F1, F4, F10, F11, et la vue reco
 * d'une citation sans écart, qui égale la reco d'origine.
 */
import { describe, expect, it } from 'vitest';
import type { Corpus, Entree, Json } from '../../src/lib/catalog/invariants.ts';
import { liensDeFiche } from '../../src/lib/catalog/ficheOeuvre.ts';
import { liensDeCarte } from '../../src/lib/catalog/liensOeuvre.ts';
import { champsDifferents, externalIdsReco, formeReco, vueReco } from '../../src/lib/catalog/modele.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import type { OptionsNormaliser } from '../../src/lib/catalog/normaliser.ts';
import { cheminsNull } from '../../src/lib/catalog/valeurs.ts';

const e = (chemin: string, donnees: Json): Entree => ({ chemin, donnees });

interface Cas {
  items?: Json[];
  recos?: Json[];
  mentions?: Json[];
  episodes?: Json[];
}

/** Une œuvre, une reco validée et sa mention, sans aucun écart ; `cas` ajoute ou remplace. */
function corpus(cas: Cas = {}): Corpus {
  const items = cas.items ?? [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], schemaVersion: 1 }];
  const recos = cas.recos ?? [reco('ubm-1')];
  const mentions = cas.mentions ?? [mention('ubm-1')];
  return {
    sources: [e('sources/s.json', { id: 's' })],
    episodes: (cas.episodes ?? [{ guid: 'e1', date: '2026-01-01T00:00:00Z' }]).map((x, i) => e(`episodes/s/${i}.json`, x)),
    items: items.map((x) => e(`items/s/${String(x.id)}.json`, x)),
    recos: recos.map((x) => e(`recos/s/${String(x.id)}.json`, x)),
    mentions: mentions.map((x) => e(`mentions/s/${String(x.id)}.json`, x)),
    redirections: {},
  };
}

function reco(id: string, plus: Json = {}): Json {
  return {
    id, sourceId: 's', episodeGuid: 'e1', title: 'Titre', creator: 'Autrice', types: ['film'], status: 'validated', kind: 'reco',
    quote: 'Q', timestamp: '00:01:00', transcriptSource: 'youtube', recommendedBy: 'Kyan', extractors: ['anthropic'],
    links: [{ label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral' }], ...plus,
  };
}

function mention(id: string, plus: Json = {}): Json {
  return {
    id, itemId: 'i1', sourceRef: { sourceId: 's', episodeGuid: 'e1', timestamp: '00:01:00', transcriptSource: 'youtube' },
    quote: 'Q', recommendedBy: 'Kyan', kind: 'reco', status: 'validated', extractors: ['anthropic'], schemaVersion: 1, ...plus,
  };
}

const ecart = (r: ReturnType<typeof normaliser>, cle: string) => r.ecarts.find((x) => x.cle === cle);
const vueDe = (r: ReturnType<typeof normaliser>, id: string, gel = true) => {
  const c = r.modele.citations.get(id)!;
  return vueReco(c, r.modele.oeuvres.get(c.itemId)!, gel ? r.modele.gels.get(id) : undefined);
};
const normaliserCas = (cas: Cas, options?: OptionsNormaliser) => normaliser(corpus(cas), options);

describe('vueReco (`02` § 11)', () => {
  it('rend, pour une citation sans écart, la reco d’origine', () => {
    const r = normaliserCas({});
    expect(r.inexpliques).toEqual([]);
    expect(r.ecarts).toEqual([]);
    expect(r.modele.gels.size).toBe(0);
    expect(r.comptes).toMatchObject({ recosValidees: 1, sansEcart: 1, changees: 0, gelees: 0 });
    expect(vueDe(r, 'ubm-1', false)).toEqual(formeReco(reco('ubm-1')));
  });

  it('ne porte aucun lien sur la citation : ils viennent de l’œuvre', () => {
    const r = normaliserCas({});
    expect(Object.keys(r.modele.citations.get('ubm-1')!)).not.toContain('links');
    expect(r.modele.oeuvres.get('i1')!.links).toEqual([{ label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral' }]);
  });

  it('rend les identifiants dans la forme des recos : tmdb en texte, les seules clés de leur schéma', () => {
    expect(externalIdsReco({ tmdb: 12, openlibrary: 'OL1W', deezer: 'https://www.deezer.com/album/1' })).toEqual({ tmdb: '12', deezer: 'https://www.deezer.com/album/1' });
    expect(externalIdsReco({ openlibrary: 'OL1W' })).toBeUndefined();
  });

  it('applique un gel, identifiant externe compris', () => {
    const r = normaliserCas({});
    const c = r.modele.citations.get('ubm-1')!;
    const o = { ...r.modele.oeuvres.get('i1')!, externalIds: { tmdb: 1 } };
    expect(vueReco(c, o, { 'externalIds.tmdb': undefined, title: 'Autre', quote: undefined })).toMatchObject({ title: 'Autre' });
    expect(vueReco(c, o, { 'externalIds.tmdb': undefined }).externalIds).toBeUndefined();
    expect(vueReco(c, o, { 'externalIds.isbn': '9' }).externalIds).toEqual({ tmdb: '1', isbn: '9' });
    expect('quote' in vueReco(c, o, { quote: undefined })).toBe(false);
  });
});

describe('R-V1 à R-V8 (`02` § 3.1, F5)', () => {
  it('R-V1 et R-V2 : un null de la V1 devient une absence, compté ; le modèle n’en a aucun', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: null, year: null, types: ['film'], externalIds: { tmdb: null, isbn: '1' } }], recos: [reco('ubm-1', { creator: undefined })] });
    expect(r.corrections['R-V2']).toBe(3);
    expect([...r.modele.oeuvres.values(), ...r.modele.citations.values()].flatMap((x) => cheminsNull(x))).toEqual([]);
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('creator');
  });

  it('R-V3 : un drapeau à false devient une absence ; vrai reste vrai', () => {
    const r = normaliserCas({ mentions: [mention('ubm-1', { guestWork: false })], recos: [reco('ubm-1', { guestWork: false })] });
    expect(r.corrections['R-V3']).toBe(2);
    expect(r.modele.citations.get('ubm-1')).not.toHaveProperty('guestWork');
    expect(r.inexpliques).toEqual([]);
    expect(r.comptes.sansEcart).toBe(1);
  });

  it('R-V4 : une liste vide équivaut à son absence, la forme canonique est l’absence', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], aliases: [] }], recos: [reco('ubm-1', { aliases: [], externalIds: {} })] });
    expect(r.corrections['R-V4']).toBe(3);
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('aliases');
    expect(r.comptes.sansEcart).toBe(1);
  });

  it('R-V5 : kind et status sont toujours écrits, et leur absence est comptée', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { kind: undefined })], mentions: [mention('ubm-1'), mention('ubm-2', { kind: undefined, status: undefined })] });
    expect(r.corrections['R-V5 kind']).toBe(2);
    expect(r.corrections['R-V5 status']).toBe(1);
    expect(r.modele.citations.get('ubm-2')).toMatchObject({ kind: 'reco', status: 'draft' });
    expect(vueDe(r, 'ubm-1').kind).toBe('reco');
  });

  it('R-V6 : une chaîne vide est signalée, jamais effacée', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: '', types: ['film'] }], recos: [reco('ubm-1', { creator: '' })] });
    expect(r.signalements.filter((s) => s.regle === 'R-V6').map((s) => s.entite)).toEqual(['ubm-1', 'i1']);
    expect(r.modele.oeuvres.get('i1')!.creator).toBe('');
  });

  it('R-V7 : tmdb est un entier dans le modèle, du texte dans la vue ; une valeur qui n’en est pas un est signalée', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { tmdb: 603 } }],
      recos: [reco('ubm-1', { externalIds: { tmdb: '603' } })],
    });
    expect(r.corrections['R-V7']).toBe(1);
    expect(r.modele.oeuvres.get('i1')!.externalIds).toEqual({ tmdb: 603 });
    expect(vueDe(r, 'ubm-1').externalIds).toEqual({ tmdb: '603' });
    expect(r.comptes.sansEcart).toBe(1);
    const t = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { tmdb: '0603' } }], recos: [reco('ubm-1', { externalIds: { tmdb: '0603' } })] });
    expect(t.signalements.filter((s) => s.regle === 'R-V7')).toHaveLength(2);
  });

  it('R-V8 : effacer, c’est retirer chez le propriétaire, sans sentinelle', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], linkOverrides: { JustWatch: '' } }] });
    expect(r.corrections['R-V8']).toBe(1);
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('linkOverrides');
    expect(vueDe(r, 'ubm-1')).not.toHaveProperty('linkOverrides');
  });
});

describe('les classes d’écart (`02` § 3.2)', () => {
  it('C3 : une proposition, jamais appliquée sans décision ; la carte garde sa valeur (gel)', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { title: 'TITRE' })] });
    const t = ecart(r, 'i1|title')!;
    expect(t).toMatchObject({ classe: 'C3', proposition: 'TITRE', appliquee: false, decidee: false, lot: 4, cartesGelees: ['ubm-1'] });
    expect(r.modele.oeuvres.get('i1')!.title).toBe('Titre');
    expect(vueDe(r, 'ubm-1').title).toBe('TITRE');
    expect(r.inexpliques).toEqual([]);
  });

  it('C3 : appliquée par une décision du fichier d’arbitrage, et la carte qui change est listée', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { title: 'TITRE' })] }, { decisions: new Map([['i1|title', 'Titre']]) });
    expect(ecart(r, 'i1|title')).toMatchObject({ appliquee: true, cartesChangees: ['ubm-1'] });
    expect(vueDe(r, 'ubm-1').title).toBe('Titre');
    expect(r.comptes.changees).toBe(1);
  });

  it('C3 : la simulation applique la proposition, sans que ce soit une décision', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { title: 'TITRE' })] }, { mode: 'simulation' });
    expect(r.modele.oeuvres.get('i1')!.title).toBe('TITRE');
    expect(ecart(r, 'i1|title')!.decidee).toBe(false);
  });

  it('C3 sans proposition : une année contradictoire attend l’éditeur, même en simulation', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], year: 2001 }], recos: [reco('ubm-1', { year: 2002 })] }, { mode: 'simulation' });
    expect(ecart(r, 'i1|year')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(ecart(r, 'i1|year')).not.toHaveProperty('proposition');
    expect(r.modele.oeuvres.get('i1')!.year).toBe(2001);
  });

  it('C2 : la valeur présente est gardée, la carte qui la reçoit est listée', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], year: 2001 }] });
    expect(ecart(r, 'i1|year')).toMatchObject({ classe: 'C2', appliquee: true, decidee: true, lot: 2, cartesChangees: ['ubm-1'] });
    expect(vueDe(r, 'ubm-1').year).toBe(2001);
  });

  it('C2 : un créateur suspect venu de la fiche est signalé, pas recopié', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Netflix', types: ['film'] }], recos: [reco('ubm-1', { creator: undefined })] });
    expect(ecart(r, 'i1|creator')).toMatchObject({ classe: 'C2', appliquee: false, cartesGelees: ['ubm-1'] });
    expect(r.signalements.map((s) => s.regle)).toContain('createur-suspect');
    expect(vueDe(r, 'ubm-1')).not.toHaveProperty('creator');
  });

  it('C3 créateur : la carte par défaut (DV-03 B), la plus fréquente, puis la plus récente', () => {
    const r = normaliserCas({
      episodes: [{ guid: 'e1', date: '2026-01-01T00:00:00Z' }, { guid: 'e2', date: '2026-02-01T00:00:00Z' }],
      recos: [reco('ubm-1', { creator: 'A' }), reco('ubm-2', { creator: 'B', episodeGuid: 'e2' })],
      mentions: [mention('ubm-1'), mention('ubm-2', { sourceRef: { sourceId: 's', episodeGuid: 'e2', timestamp: '00:01:00', transcriptSource: 'youtube' } })],
    });
    expect(ecart(r, 'i1|creator')).toMatchObject({ classe: 'C3', proposition: 'B', appliquee: false });
  });

  it('E6 A et IMP-T1 (PRIMP-D4, 24/11/2026) : l’union des types ; même ensemble, l’ordre de la fiche ; appliqués sans gel', () => {
    const union = normaliserCas({ recos: [reco('ubm-1', { types: ['film', 'serie'] })] });
    expect(union.modele.oeuvres.get('i1')!.types).toEqual(['film', 'serie']);
    expect(ecart(union, 'i1|types')).toMatchObject({ classe: 'C3', decidee: true, appliquee: true, cartesGelees: [] });
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film', 'livre'] }], recos: [reco('ubm-1', { types: ['livre', 'film'] })] });
    expect(ecart(r, 'i1|types.ordre')).toMatchObject({ classe: 'C1', decidee: true, appliquee: true, cartesChangees: ['ubm-1'], cartesGelees: [] });
    expect([union.modele.gels.size, r.modele.gels.size]).toEqual([0, 0]);
    expect(vueDe(r, 'ubm-1').types).toEqual(['film', 'livre']);
  });

  it('les champs de la citation : la mention est propriétaire, la reco ne l’emporte que par une règle décidée', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { quote: 'Autre', recommendedBy: 'Navo', note: 'n' })] });
    expect(ecart(r, 'ubm-1|quote')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(ecart(r, 'ubm-1|recommendedBy')).toMatchObject({ classe: 'C3', proposition: 'Navo', appliquee: false });
    expect(ecart(r, 'ubm-1|note')).toMatchObject({ classe: 'C2', appliquee: true });
    expect(r.modele.citations.get('ubm-1')).toMatchObject({ quote: 'Q', recommendedBy: 'Kyan', note: 'n' });
    expect(vueDe(r, 'ubm-1')).toMatchObject({ quote: 'Autre', recommendedBy: 'Navo', note: 'n' });
  });

  it('hors du public : une citation non validée entre dans le modèle sans arbitrage', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { status: 'discarded', title: 'Autre' })], mentions: [mention('ubm-1', { status: 'discarded' })] });
    expect(r.ecarts).toEqual([]);
    expect(r.comptes.recosValidees).toBe(0);
    expect(r.modele.citations.get('ubm-1')!.status).toBe('discarded');
    const h = normaliserCas({ mentions: [mention('ubm-1', { status: 'draft' })] });
    expect(h.comptes.recosValideesHorsPublic).toBe(1);
  });
});

describe('F1 : guestWork contradictoire (`02` § 10)', () => {
  const r = normaliserCas({
    recos: [reco('m1', { guestWork: true }), reco('m2'), reco('m3', { guestWork: true })],
    mentions: [mention('m1'), mention('m2', { guestWork: true }), mention('m3', { guestWork: true })],
  });
  it('M1 : C3 avec la proposition vrai, la reco fait foi (DV-04 A)', () => {
    expect(ecart(r, 'm1|guestWork')).toMatchObject({ classe: 'C3', proposition: true, decidee: true, appliquee: true, lot: 3 });
    expect(r.modele.citations.get('m1')!.guestWork).toBe(true);
  });
  it('M2 : C3 sans proposition, la carte garde son absence', () => {
    expect(ecart(r, 'm2|guestWork')).toMatchObject({ classe: 'C3', appliquee: false, cartesGelees: ['m2'] });
    expect(ecart(r, 'm2|guestWork')).not.toHaveProperty('proposition');
    expect(vueDe(r, 'm2')).not.toHaveProperty('guestWork');
  });
  it('M3 : C0, une valeur par citation', () => {
    expect(ecart(r, 'm3|guestWork')).toBeUndefined();
    expect([...r.modele.citations.values()].map((c) => c.guestWork)).toEqual([true, true, true]);
  });
});

describe('F4 : adresses concurrentes (`02` § 10, réécrit)', () => {
  const album = (n: number) => [{ label: 'Deezer', url: `https://www.deezer.com/album/${n}`, kind: 'streaming', ethics: 'neutral' }];
  const r = normaliserCas({
    items: [
      { id: 'o4', title: 'Album', creator: 'Groupe', types: ['album'] },
      { id: 'o4f', title: 'Film', creator: 'Cinéaste', types: ['film'], watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/fr/1', region: 'FR' }, { name: 'Arte', url: 'https://www.arte.tv/fr/1', region: 'BE' }] },
    ],
    recos: [
      reco('m4a', { title: 'Album', creator: 'Groupe', types: ['album'], links: album(111) }),
      reco('m4b', { title: 'Album', creator: 'Groupe', types: ['album'], links: album(222) }),
    ],
    mentions: [mention('m4a', { itemId: 'o4' }), mention('m4b', { itemId: 'o4' })],
  });
  const o4 = r.modele.oeuvres.get('o4')!;

  it('la fiche de O4 montre les deux adresses Deezer, signalées (R-L1, R-L4)', () => {
    expect(liensDeFiche(o4).map((l) => l.url)).toEqual(['https://www.deezer.com/album/111', 'https://www.deezer.com/album/222']);
    expect(r.contradictions).toEqual([{ regle: 'R-L4', oeuvre: 'o4', plateforme: 'deezer.com', label: 'Deezer', urls: ['https://www.deezer.com/album/111', 'https://www.deezer.com/album/222'] }]);
  });
  it('les cartes de M4a et M4b montrent toutes deux album/111 (R-L3), et la carte de M4b est listée comme changée', () => {
    expect(liensDeCarte(vueDe(r, 'm4a') as never).map((l) => l.url)).toEqual(['https://www.deezer.com/album/111']);
    expect(liensDeCarte(vueDe(r, 'm4b') as never).map((l) => l.url)).toEqual(['https://www.deezer.com/album/111']);
    expect([...r.liensDesCartes.keys()]).toEqual(['m4b']);
    expect(ecart(r, 'o4|links')).toMatchObject({ classe: 'C3', appliquee: true, lot: 5 });
  });
  it('si l’édition deluxe est une autre œuvre, chaque fiche et chaque carte montre son seul lien', () => {
    const s = normaliserCas({
      items: [{ id: 'o4', title: 'Album', creator: 'Groupe', types: ['album'] }, { id: 'o4d', title: 'Album', creator: 'Groupe', types: ['album'] }],
      recos: [reco('m4a', { title: 'Album', creator: 'Groupe', types: ['album'], links: album(111) }), reco('m4b', { title: 'Album', creator: 'Groupe', types: ['album'], links: album(222) })],
      mentions: [mention('m4a', { itemId: 'o4' }), mention('m4b', { itemId: 'o4d' })],
    });
    expect(liensDeFiche(s.modele.oeuvres.get('o4')!).map((l) => l.url)).toEqual(['https://www.deezer.com/album/111']);
    expect(liensDeFiche(s.modele.oeuvres.get('o4d')!).map((l) => l.url)).toEqual(['https://www.deezer.com/album/222']);
    expect([...s.liensDesCartes.keys()]).toEqual([]);
  });
  it('FR et BE restent deux entrées, et aucun attribut n’est perdu', () => {
    expect(r.modele.oeuvres.get('o4f')!.watchProviders).toEqual([
      { name: 'Arte', url: 'https://www.arte.tv/fr/1', region: 'FR' }, { name: 'Arte', url: 'https://www.arte.tv/fr/1', region: 'BE' },
    ]);
    expect(o4.links).toEqual([...album(111), ...album(222)]);
  });
});

describe('F10 et F11 par la normalisation', () => {
  it('F10 : sur une même plateforme, le lien de recherche est retiré et son retrait journalisé (R-L2)', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { links: [
      { label: 'Disney Plus', url: 'https://www.disneyplus.com/search?q=Titre', kind: 'streaming', ethics: 'neutral' },
      { label: 'Disney+', url: 'https://www.disneyplus.com/series/titre/1', kind: 'streaming', ethics: 'neutral' },
    ] })] });
    expect(r.retraitsRecherche.map((x) => x.url)).toEqual(['https://www.disneyplus.com/search?q=Titre']);
    expect(r.modele.oeuvres.get('i1')!.links!.map((l) => l.label)).toEqual(['Disney+']);
    expect(ecart(r, 'i1|links')).toMatchObject({ appliquee: true, cartesChangees: ['ubm-1'] });
  });
  it('F11 : deux libellés d’AlloCiné donnent le libellé validé de la liste (R-L6)', () => {
    const url = 'https://www.allocine.fr/series/ficheserie_gen_cserie=1.html';
    const libelles = { 'allocine.fr': { 'AlloCine (fiche serie)': 'AlloCiné — fiche série', 'Fiche série AlloCiné': 'AlloCiné — fiche série' } };
    const r = normaliserCas({
      recos: [reco('ubm-1', { links: [{ label: 'AlloCine (fiche serie)', url, kind: 'info', ethics: 'neutral' }] }), reco('ubm-2', { links: [{ label: 'Fiche série AlloCiné', url, kind: 'info', ethics: 'neutral' }] })],
      mentions: [mention('ubm-1'), mention('ubm-2')],
    }, { libelles });
    expect(r.modele.oeuvres.get('i1')!.links!.map((l) => l.label)).toEqual(['AlloCiné — fiche série']);
    expect(r.liens.libellesReecrits).toBe(2);
    expect(vueDe(r, 'ubm-2').links).toEqual([{ label: 'AlloCiné — fiche série', url, kind: 'info', ethics: 'neutral' }]);
  });
  it('sans table validée, deux libellés d’une même adresse attendent le lot 1 : les cartes gardent les leurs', () => {
    const url = 'https://www.allocine.fr/film/1.html';
    const r = normaliserCas({
      recos: [reco('ubm-1', { links: [{ label: 'AlloCiné', url, kind: 'info', ethics: 'neutral' }] }), reco('ubm-2', { links: [{ label: 'Allociné', url, kind: 'info', ethics: 'neutral' }] })],
      mentions: [mention('ubm-1'), mention('ubm-2')],
    });
    expect(ecart(r, 'i1|links')).toMatchObject({ appliquee: false, cartesGelees: ['ubm-1', 'ubm-2'] });
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('links');
    expect((vueDe(r, 'ubm-2').links as Json[])[0].label).toBe('Allociné');
  });
  it('R-L5 : avec la forme fixe, les adresses réécrites sont listées pour être vérifiées', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { links: [{ label: 'TMDB', url: 'https://www.themoviedb.org/movie/1-titre', kind: 'info', ethics: 'neutral' }] })] }, { formeFixe: true });
    expect(r.formesReecrites).toEqual([{ oeuvre: 'i1', avant: 'https://www.themoviedb.org/movie/1-titre', apres: 'https://www.themoviedb.org/movie/1' }]);
  });
});

describe('les identifiants externes (`02` § 4.6)', () => {
  it('prend la valeur présente par clé, ramène deux formes d’une adresse au C1, garde deux valeurs en C3', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { instagram: 'a', watchPage: 'https://www.themoviedb.org/movie/1-titre/watch', isbn: '1' } }],
      recos: [reco('ubm-1', { externalIds: { deezer: 'https://www.deezer.com/album/1', watchPage: 'https://www.themoviedb.org/movie/1/watch', isbn: '2' } })],
    });
    expect(ecart(r, 'i1|externalIds.deezer')).toMatchObject({ classe: 'C2', appliquee: true });
    expect(ecart(r, 'i1|externalIds.instagram')).toMatchObject({ classe: 'C2', appliquee: true, cartesChangees: ['ubm-1'] });
    expect(ecart(r, 'i1|externalIds.watchPage')).toMatchObject({ classe: 'C1', appliquee: false, proposition: 'https://www.themoviedb.org/movie/1/watch' });
    expect(ecart(r, 'i1|externalIds.isbn')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(r.modele.oeuvres.get('i1')!.externalIds).toMatchObject({ deezer: 'https://www.deezer.com/album/1', instagram: 'a', isbn: '1' });
    expect(r.inexpliques).toEqual([]);
  });
});

describe('les liens personnels et les surcharges', () => {
  it('réunit customLinks par adresse et linkOverrides par libellé ; une contradiction attend l’éditeur', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], customLinks: [{ label: 'Site', url: 'https://site.fr' }], linkOverrides: { JustWatch: 'https://a.fr/1' } }],
      recos: [reco('ubm-1', { customLinks: [{ label: 'Site', url: 'https://site.fr', logoUrl: 'https://site.fr/l.png' }], linkOverrides: { JustWatch: 'https://b.fr/2' } })],
    });
    expect(ecart(r, 'i1|customLinks')).toMatchObject({ classe: 'C2', appliquee: true });
    expect(r.modele.oeuvres.get('i1')!.customLinks).toEqual([{ label: 'Site', url: 'https://site.fr', logoUrl: 'https://site.fr/l.png' }]);
    expect(ecart(r, 'i1|linkOverrides')).toMatchObject({ classe: 'C3', appliquee: false, cartesGelees: ['ubm-1'] });
  });
});

describe('règle C : des valeurs du mauvais type sont rapportées, sans arrêter la normalisation', () => {
  const HOSTILES: unknown[] = [3, 'texte', [], [1, null], {}, true, null];
  for (const champ of ['title', 'creator', 'types', 'year', 'links', 'externalIds', 'customLinks', 'linkOverrides', 'aliases', 'quote', 'kind', 'status', 'guestWork', 'extractors']) {
    it(`reco.${champ}`, () => {
      for (const v of HOSTILES) {
        const r = normaliserCas({ recos: [reco('ubm-1', { [champ]: v })] });
        expect(r.modele.citations.has('ubm-1')).toBe(true);
        expect([...r.modele.oeuvres.values()].flatMap((x) => cheminsNull(x))).toEqual([]);
      }
    });
  }
  for (const champ of ['title', 'types', 'creator', 'year', 'externalIds', 'watchProviders', 'customLinks', 'linkOverrides']) {
    it(`item.${champ}`, () => {
      for (const v of HOSTILES) {
        const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], [champ]: v }] });
        expect(r.modele.oeuvres.has('i1')).toBe(true);
      }
    });
  }
  it('signale le mauvais type, et une mention incomplète reste hors du modèle', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { title: 3 })], mentions: [mention('ubm-1'), { id: 'ubm-9', itemId: 3, sourceRef: 'x' }] });
    expect(r.signalements.map((s) => s.regle)).toEqual(expect.arrayContaining(['type-champ', 'citation-incomplete']));
    expect(r.modele.citations.has('ubm-9')).toBe(false);
  });
  it('signale un fichier illisible, sans identifiant ou en double, une reco sans mention et un recommendedBy sur l’œuvre', () => {
    const c = corpus({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], recommendedBy: 'X' }], recos: [reco('ubm-1'), reco('ubm-7')] });
    c.recos.push({ chemin: 'recos/s/z.json', erreur: 'JSON invalide' }, e('recos/s/zz.json', { title: 'sans id' }), e('recos/s/zzz.json', reco('ubm-1')));
    const r = normaliser(c);
    expect(r.signalements.map((s) => s.regle)).toEqual(expect.arrayContaining(['lecture', 'sans-id', 'doublon', 'reco-validee-sans-mention', 'recommendedBy-sur-oeuvre']));
    expect(r.comptes.recosSansMention).toBe(1);
  });
  it('une mention validée sans reco, ou sans œuvre, est comptée ou signalée', () => {
    const r = normaliserCas({ recos: [], mentions: [mention('ubm-1')] });
    expect(r.comptes.mentionsValideesSansReco).toBe(1);
    const s = normaliserCas({ items: [], mentions: [mention('ubm-1')] });
    expect(s.signalements.map((x) => x.regle)).toContain('mention-oeuvre-absente');
  });
});

describe('formeReco et champsDifferents', () => {
  it('donne aux liens les valeurs par défaut du schéma, et retire les clés inconnues', () => {
    const f = formeReco({ id: 'x', links: [{ label: 'A', url: 'https://a.fr', autre: 1 }, 3], externalIds: { tmdb: '1', inconnu: 'x' }, agentReview: {} });
    expect(f.links).toEqual([{ label: 'A', url: 'https://a.fr', kind: 'info', ethics: 'neutral' }, { kind: 'info', ethics: 'neutral' }]);
    expect(f.externalIds).toEqual({ tmdb: '1' });
    expect(f).not.toHaveProperty('agentReview');
    expect(f).toMatchObject({ kind: 'reco', status: 'draft' });
  });
  it('tient pour égales les seules absences de représentation (R-V2, R-V3, R-V4)', () => {
    expect(champsDifferents({ guestWork: false, aliases: [], externalIds: {} }, {})).toEqual([]);
    expect(champsDifferents({ title: 'a' }, { title: 'b' })).toEqual(['title']);
    expect(champsDifferents({ externalIds: { tmdb: '1' } }, { externalIds: { tmdb: '2', isbn: '3' } })).toEqual(['externalIds.isbn', 'externalIds.tmdb']);
  });
});

describe('les autres écarts de la citation et de l’œuvre', () => {
  it('kind et status : deux valeurs, une requalification, décision de l’éditeur', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { kind: 'citation' })] });
    expect(ecart(r, 'ubm-1|kind')).toMatchObject({ classe: 'C3', appliquee: false, cartesGelees: ['ubm-1'] });
    expect(r.modele.citations.get('ubm-1')!.kind).toBe('reco');
    const s = normaliserCas({ recos: [reco('ubm-1', { status: 'draft' })] });
    expect(ecart(s, 'ubm-1|status')).toMatchObject({ classe: 'C3', appliquee: false });
    expect(s.comptes.recosValidees).toBe(0);
  });

  it('un créateur de fiche contredit par une carte et absent d’une autre : la carte présente par défaut', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', creator: 'TF1', types: ['film'] }],
      recos: [reco('ubm-1', { creator: 'A' }), reco('ubm-2', { creator: undefined })],
      mentions: [mention('ubm-1'), mention('ubm-2')],
    });
    expect(ecart(r, 'i1|creator')).toMatchObject({ classe: 'C3', proposition: 'A' });
    expect(r.signalements.filter((s) => s.regle === 'createur-suspect')).toHaveLength(1);
  });

  it('R-L7 : un diffuseur de carte vérifié rejoint l’œuvre, les autres restent à vérifier', () => {
    const watchProviders = [{ label: 'Arte', url: 'https://www.arte.tv/fr/1' }, { label: 'Netflix', url: 'https://www.netflix.com/search?q=x' }];
    const r = normaliserCas({ recos: [reco('ubm-1', { watchProviders })] }, { verdictsDiffuseurs: new Map([['https://www.arte.tv/fr/1', { etat: 'direct' as const }]]) });
    expect(r.modele.oeuvres.get('i1')!.watchProviders).toEqual([{ name: 'Arte', url: 'https://www.arte.tv/fr/1' }]);
    expect(ecart(r, 'i1|watchProviders')).toMatchObject({ classe: 'C2', appliquee: true, lot: 2 });
    expect(r.comptes.diffuseursAVerifier).toBe(1);
    expect(normaliserCas({ recos: [reco('ubm-1', { watchProviders })] }).modele.oeuvres.get('i1')).not.toHaveProperty('watchProviders');
  });

  it('linkOverrides : deux formes d’une adresse attendent le lot 1 ; une décision peut les retirer', () => {
    const items = [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], linkOverrides: { Deezer: 'https://www.deezer.com/fr/album/1' } }];
    const recos = [reco('ubm-1', { linkOverrides: { Deezer: 'https://www.deezer.com/album/1' } })];
    const r = normaliserCas({ items, recos });
    expect(ecart(r, 'i1|linkOverrides')).toMatchObject({ classe: 'C1', lot: 1, appliquee: false });
    const d = normaliserCas({ items, recos }, { decisions: new Map([['i1|linkOverrides', {}]]) });
    expect(d.modele.oeuvres.get('i1')).not.toHaveProperty('linkOverrides');
  });

  it('des identifiants tous illisibles ne laissent pas d’objet vide', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { isbn: true } }], recos: [reco('ubm-1', { externalIds: { isbn: ['x'] } })] });
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('externalIds');
  });

  it('une décision peut retirer les liens de l’œuvre', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { title: 'T' }), reco('ubm-2', { links: [] })], mentions: [mention('ubm-1'), mention('ubm-2')] }, { decisions: new Map([['i1|links', []]]) });
    expect(r.modele.oeuvres.get('i1')).not.toHaveProperty('links');
  });
});

describe('les constats de la relecture de PR-MC', () => {
  it('les liens de la fiche passent d’abord, dans leur ordre, sans perdre un attribut', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], links: [
        { label: 'IMDb', url: 'https://www.imdb.com/title/tt1', kind: 'info' },
        { label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral' },
      ] }],
      recos: [reco('ubm-1', { links: [{ label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral', logoUrl: 'https://x.fr/l.png' }] })],
    });
    expect(r.modele.oeuvres.get('i1')!.links).toEqual([
      { label: 'IMDb', url: 'https://www.imdb.com/title/tt1', kind: 'info' },
      { label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/movie/1/watch', kind: 'streaming', ethics: 'neutral', logoUrl: 'https://x.fr/l.png' },
    ]);
    expect(ecart(r, 'i1|links')).toMatchObject({ appliquee: true, cartesChangees: ['ubm-1'] });
    expect(r.inexpliques).toEqual([]);
  });

  it('une fiche qui porte déjà ses liens, égaux à ceux des cartes, ne change pas', () => {
    const liens = reco('ubm-1').links as Json[];
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], links: liens }] });
    expect(ecart(r, 'i1|links')).toBeUndefined();
    expect(r.modele.oeuvres.get('i1')!.links).toEqual(liens);
    expect(r.oeuvresChangees).toEqual([]);
  });

  it('liste la carte qui change seulement parce que la règle de la carte change (R-L3), sans aucun écart', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { links: [
      { label: 'Deezer — album', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'neutral' },
      { label: 'Deezer — artiste', url: 'https://www.deezer.com/artist/2', kind: 'streaming', ethics: 'neutral' },
    ] })] });
    expect(r.ecarts).toEqual([]);
    expect([...r.liensDesCartes.keys()]).toEqual(['ubm-1']);
    expect([...normaliserCas({}).liensDesCartes.keys()]).toEqual([]);
  });

  it('une mention validée dont la reco ne l’est pas : rien n’est recopié, le statut est un C3 sans proposition', () => {
    const r = normaliserCas({ recos: [reco('ubm-1', { status: 'draft', guestWork: true, quote: 'Autre' })] });
    expect(r.modele.citations.get('ubm-1')).not.toHaveProperty('guestWork');
    expect(r.modele.citations.get('ubm-1')!.quote).toBe('Q');
    expect(ecart(r, 'ubm-1|status')).toMatchObject({ classe: 'C3', appliquee: false, proprietaireChange: false });
    expect(ecart(r, 'ubm-1|guestWork')).toBeUndefined();
    expect(r.comptes.mentionsValideesRecoNonValidee).toBe(1);
    expect(r.signalements.map((s) => s.regle)).toContain('ecart-statut');
  });

  it('liste chaque citation publique et chaque fiche que le modèle change', () => {
    const r = normaliserCas({
      items: [{ id: 'i1', title: 'Titre', types: ['film'] }],
      recos: [reco('ubm-1', { guestWork: true })],
    });
    expect(r.citationsChangees).toEqual(['ubm-1']);
    expect(r.oeuvresChangees).toEqual(['i1']);
    expect(normaliserCas({}).citationsChangees).toEqual([]);
  });

  it('un identifiant de l’œuvre que le schéma des recos refuse reste hors de la vue, signalé', () => {
    const r = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { spotify: 'sp', youtubeChannelId: 'UCcourt', isbn: '1' } }] });
    expect(vueDe(r, 'ubm-1').externalIds).toEqual({ isbn: '1' });
    expect(r.signalements.filter((s) => s.regle === 'identifiant-hors-schema-reco').map((s) => s.detail.split(' ')[0])).toEqual(['externalIds.youtubeChannelId', 'externalIds.spotify']);
    expect(r.inexpliques).toEqual([]);
  });

  it('une fiche sans titre, ou au titre vide, prend la valeur présente des cartes (C2), et le vide est signalé (R-V6)', () => {
    for (const title of [undefined, '']) {
      const r = normaliserCas({ items: [{ id: 'i1', title, creator: 'Autrice', types: ['film'] }] });
      expect(ecart(r, 'i1|title')).toMatchObject({ classe: 'C2', appliquee: true, proposition: 'Titre' });
      expect(r.modele.oeuvres.get('i1')!.title).toBe('Titre');
    }
    const v = normaliserCas({ items: [{ id: 'i1', title: '', creator: 'Autrice', types: ['film'] }] });
    expect(v.signalements.map((s) => s.regle)).toContain('R-V6');
  });

  it('avec la forme fixe, les C1 des surcharges s’appliquent comme ceux des identifiants (R-L5)', () => {
    const items = [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], linkOverrides: { Deezer: 'https://www.deezer.com/fr/album/1' } }];
    const recos = [reco('ubm-1', { linkOverrides: { Deezer: 'https://www.deezer.com/album/1' } })];
    const r = normaliserCas({ items, recos }, { formeFixe: true });
    expect(ecart(r, 'i1|linkOverrides')).toMatchObject({ classe: 'C1', appliquee: true });
    expect(r.modele.oeuvres.get('i1')!.linkOverrides).toEqual({ Deezer: 'https://www.deezer.com/album/1' });
    const seule = normaliserCas({ items: [{ ...items[0] }], recos: [reco('ubm-1', { linkOverrides: { Deezer: 'https://www.deezer.com/fr/album/1' } })] }, { formeFixe: true });
    expect(seule.modele.oeuvres.get('i1')!.linkOverrides).toEqual({ Deezer: 'https://www.deezer.com/album/1' });
    const ids = normaliserCas({ items: [{ id: 'i1', title: 'Titre', creator: 'Autrice', types: ['film'], externalIds: { watchPage: 'https://www.themoviedb.org/movie/1-titre/watch' } }] }, { formeFixe: true });
    expect(ids.modele.oeuvres.get('i1')!.externalIds).toEqual({ watchPage: 'https://www.themoviedb.org/movie/1/watch' });
  });
});
