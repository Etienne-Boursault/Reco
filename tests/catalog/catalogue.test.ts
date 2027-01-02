/**
 * Le catalogue public (PR-03b) sur un petit corpus en mémoire : ce qui est
 * public (PUB-1 à PUB-4, `02` § 6), la sélection commune avec la vue des
 * pages (PR03-D25), la liste fermée telle que le constructeur la projette
 * (PR03-D7), les liens et les vignettes (PR03-D11, M5). La règle C (F5) est
 * dans `catalogueHostiles.test.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { nommerVignette } from '../../src/lib/catalog/vignettesCatalogue.ts';
import type { OptionsCatalogue } from '../../src/lib/catalog/catalogue.ts';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { etatAmorcage } from '../../src/lib/catalog/publication.ts';
import { problemesDeLigne } from '../../src/lib/catalog/schemaPublication.ts';
import { appliquerVue, calculerVuePages } from '../../src/lib/catalog/vuePages.ts';
import {
  corpusFixture, dossierTemporaire, E1, E2, episode, etatDe, idYoutube, item, mention, nettoyerDossiers, optionsFixture, PNG, reco, SHA_PNG, source,
} from './catalogueFixture.ts';
import { HOSTILES } from './hostiles.ts';

afterAll(nettoyerDossiers);

const construire = (c: Corpus = corpusFixture(), etat = etatDe(), o: Partial<OptionsCatalogue> = {}) =>
  construireCatalogueDepuisCorpus(c, etat, optionsFixture(o));
const ids = (ls: Json[], cle = 'id'): unknown[] => ls.map((l) => l[cle]);

const LIENS = {
  links: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'neutral' }, { label: 'Site officiel', url: 'https://exemple.org/b', kind: 'official', ethics: 'neutral' }],
  customLinks: [{ label: 'Perso', url: 'https://perso.example/b' }],
};
const avecLiens = (): Corpus => corpusFixture({
  items: [item('a'), item('b', { ...LIENS, watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/fr/videos/1/', region: 'FR' }] })],
  recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1, LIENS), reco('ubm-3', 'Œuvre a', E2)],
});

describe('PR-SIGNALEMENTS, SIG-D1 : le signalement d’un créateur n’est jamais lu dans une fiche ni dans une carte', () => {
  const MAIN = { creator: 'Nom Inventé', creatorFlag: { situation: 'Écrit à la main.', source: 'https://exemple.fr/main', severity: 'condamnation' } };
  const corpus = (plus: Json): Corpus => corpusFixture({
    items: [item('a', plus), item('b')],
    recos: [reco('ubm-1', 'Œuvre a', E1, plus), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2, plus)],
  });

  it('rien n’en est publié, et les œuvres sans signalement gardent les mêmes octets et la même empreinte qu’avant le champ', () => {
    const r = construire(corpus(MAIN));
    expect(r.bloquants).toEqual([]);
    expect(r.lignes.oeuvres.map((o) => JSON.stringify(o))).toEqual([
      '{"id":"a","title":"Œuvre a","types":["film"],"creator":"Nom Inventé"}',
      '{"id":"b","title":"Œuvre b","types":["film"]}',
    ]);
    // Relevée sur `2e9457f7`, avant l'ajout du champ.
    expect(empreinte(r.lignes)).toBe('3f7eec2fc5fbc3970c5a79b914884dc5348a19b04cd24ed26b64f8b7001b4223');
  });

  it('la page ne le montre pas non plus : la vue le retire de la carte lue', () => {
    const vue = calculerVuePages(corpus(MAIN), new Map(), false);
    expect(vue.oeuvres.get('a')).not.toHaveProperty('creatorFlag');
    expect(appliquerVue({ ...MAIN, id: 'ubm-1' }, vue.recos.get('ubm-1') as Json)).not.toHaveProperty('creatorFlag');
  });
});

describe('PR-SIGNALEMENTS, SIG-D1 et D4 : le constructeur pose le signalement du créateur sur son œuvre', () => {
  // Les deux personnes inventées d'`optionsFixture` : l'entrée 1 (accusation, trois orthographes), l'entrée 2 (condamnation).
  const ACCUSATION = { situation: 'Visé par une accusation inventée pour les essais.', source: 'https://exemple.test/accusation', severity: 'accusation' };
  const CONDAMNATION = { situation: 'Condamnée dans une affaire inventée pour les essais.', source: 'https://exemple.test/condamnation', severity: 'condamnation' };
  const corpus = (a: Json, b: Json = {}, titreB = 'Œuvre b'): Corpus => corpusFixture({
    items: [item('a', a), item('b', { title: titreB, ...b })],
    recos: [reco('ubm-1', 'Œuvre a', E1, a), reco('ubm-2', titreB, E1, b), reco('ubm-3', 'Œuvre a', E2, a)],
  });
  const remarques = (c: Corpus): unknown[] => construire(c).signalements.filter((s) => s.regle === 'signalement-sans-oeuvre');

  it('casse, accents et autres orthographes comparés ; le champ publié n’a pas les noms', () => {
    const r = construire(corpus({ creator: 'ROSALIE FICTIVE' }, { creator: 'lefauxpseudo' }));
    expect(r.bloquants).toEqual([]);
    expect(r.catalogue?.oeuvres.map((o) => o.creatorFlag)).toEqual([CONDAMNATION, ACCUSATION]);
  });

  it('un créateur composé ne reçoit pas le ⚠️, ni une œuvre dont seul le titre est un nom signalé', () => {
    const r = construire(corpus({ creator: 'Rosalie Fictive et Autre Personne' }, {}, 'Rosalie Fictive'));
    expect(r.bloquants).toEqual([]);
    expect(r.lignes.oeuvres.map((o) => [o.title, 'creatorFlag' in o])).toEqual([['Œuvre a', false], ['Rosalie Fictive', false]]);
  });

  it('la valeur vient du fichier curé, même quand la fiche en écrit une autre à la main', () => {
    const r = construire(corpus({ creator: 'Rosalie Fictive', creatorFlag: ACCUSATION }));
    expect(r.lignes.oeuvres[0].creatorFlag).toEqual(CONDAMNATION);
  });

  it('une entrée sans œuvre publiée est une remarque du rapport, par son rang, pas un bloquant', () => {
    const c = corpus({ creator: 'Célestin Inventé' });
    // Une œuvre que personne ne cite n'est pas publiée : elle ne compte pas.
    c.items.push({ chemin: 'items/c.json', donnees: item('c', { creator: 'Rosalie Fictive' }) });
    expect(construire(c).bloquants).toEqual([]);
    expect(remarques(c)).toEqual([{ regle: 'signalement-sans-oeuvre', entite: 'entrée 2', detail: 'aucune œuvre publiée de la source n’a ce créateur' }]);
    expect(remarques(corpus({ creator: 'Celestin Invente' }, { creator: 'Rosalie Fictive' }))).toEqual([]);
  });

  it.each([
    ['absent', null, ['fichier absent ou illisible (ENOENT)']],
    ['illisible', '{', ['fichier absent ou illisible (JSON invalide)']],
    ['à deux fautes', '{"flags":[{"names":["Rosalie Fictive"],"situation":"","source":"http://exemple.test","severity":"accusation"}]}',
      ['entrée 1 : `situation` vide ou absente', 'entrée 1 : `source` absente ou non https']],
  ])('fichier %s : un bloquant `signalements` par problème, qui nomme le fichier, et aucun catalogue', (_cas, texte, messages) => {
    const chemin = join(dossierTemporaire(), 'creator-flags.json');
    if (texte !== null) writeFileSync(chemin, texte);
    const r = construire(corpusFixture(), etatDe(), { creatorFlags: chemin });
    expect(r.bloquants).toEqual(messages.map((message) => ({ regle: 'signalements', cle: chemin, message })));
    expect(r.catalogue).toBeUndefined();
  });
});

describe('PUB-1 à PUB-4 : ce qui est public (`02` § 6)', () => {
  it('le corpus de base : aucun bloquant, et le catalogue rendu est celui des lignes', () => {
    const r = construire();
    expect(r.bloquants).toEqual([]);
    expect(r.catalogue).toBe(r.lignes);
    expect(r.comptes).toEqual({ sources: 1, episodes: 2, oeuvres: 2, liens: 0, citations: 3, redirections: 1 });
  });

  it('PUB-2 : un épisode retiré emporte sa ligne, ses citations, les œuvres sans autre citation publique et leurs liens', () => {
    const r = construireCatalogueDepuisCorpus(avecLiens(), etatDe({ retires: [E1] }), optionsFixture());
    expect(ids(r.lignes.episodes, 'guid')).toEqual([E2]);
    expect(ids(r.lignes.citations)).toEqual(['ubm-3']);
    expect(ids(r.lignes.oeuvres)).toEqual(['a']);
    expect(r.lignes.liens).toEqual([]);
    expect(ids(construire(corpusFixture(), etatDe({ retires: [E2] })).lignes.oeuvres)).toEqual(['a', 'b']);
  });

  it('PUB-2 : retiré puis finalisé de nouveau reste absent ; rétabli, il revient', () => {
    expect(ids(construire(undefined, etatDe({ retires: [E2], finalises: [E2] })).lignes.episodes, 'guid')).toEqual([E1]);
    expect(ids(construire(undefined, etatDe({ dejaPublies: [E1], finalises: [E2] })).lignes.episodes, 'guid')).toEqual([E1, E2]);
  });

  it('PUB, ensuite : finalisé sans être déjà publié est public ; ni l’un ni l’autre, non', () => {
    expect(ids(construire(undefined, etatDe({ dejaPublies: [], finalises: [E1] })).lignes.episodes, 'guid')).toEqual([E1]);
    expect(ids(construire(undefined, etatDe({ dejaPublies: [E1] })).lignes.citations)).toEqual(['ubm-1', 'ubm-2']);
  });
});

describe('PR03-D25 : une seule sélection, jouée par la vue et par le constructeur', () => {
  const CAS: [string, Partial<{ reco: Json; mention: Json; item: boolean; episode: boolean; retire: boolean }>, boolean | 'refus', boolean][] = [
    ['citation et reco validées', {}, true, true],
    ['épisode retiré', { retire: true }, true, false],
    ['mention et reco en brouillon', { reco: { status: 'draft' }, mention: { status: 'draft' } }, false, false],
    ['citation écartée', { reco: { status: 'discarded' }, mention: { status: 'discarded' } }, false, false],
    ['reco écartée, mention validée', { reco: { status: 'discarded' } }, false, false],
    ['œuvre absente du modèle (la vue refuse, § 16 I3)', { item: false }, 'refus', false],
    ['épisode orphelin', { episode: false }, true, false],
  ];
  for (const [nom, cas, vue, constructeur] of CAS) {
    it(`${nom} : vue ${vue === 'refus' ? 'refusée' : vue ? 'oui' : 'non'}, constructeur ${constructeur ? 'oui' : 'non'}`, () => {
      const c = corpusFixture({
        episodes: cas.episode === false ? [] : [episode(E1)],
        items: cas.item === false ? [] : [item('a')],
        recos: [reco('ubm-1', 'Œuvre a', E1, cas.reco)],
        mentions: [mention('ubm-1', 'a', E1, cas.mention)],
        redirections: {},
      });
      if (vue === 'refus') expect(() => calculerVuePages(c, new Map(), false)).toThrow(/reco validée hors du public du modèle : ubm-1/);
      else expect(calculerVuePages(c, new Map(), false).recos.has('ubm-1')).toBe(vue);
      const etat = cas.retire === true ? etatDe({ retires: [E1] }) : etatAmorcage(cas.episode === false ? [] : [E1]);
      expect(ids(construireCatalogueDepuisCorpus(c, etat, optionsFixture({ avecDepart: true })).lignes.citations)).toEqual(constructeur ? ['ubm-1'] : []);
    });
  }

  it('§ 16, I3 : une reco validée dont la mention ne l’est pas est refusée par la vue et bloquée par le constructeur', () => {
    const c = corpusFixture({ mentions: [mention('ubm-1', 'a', E1, { status: 'draft' }), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2)] });
    expect(() => calculerVuePages(c, new Map(), false)).toThrow(/reco validée hors du public du modèle : ubm-1/);
    const r = construireCatalogueDepuisCorpus(c, etatDe(), optionsFixture());
    expect(r.bloquants.map((b) => `${b.regle} ${b.cle}`)).toEqual(['citation-hors-public ubm-1']);
    expect(r.catalogue).toBeUndefined();
  });
});

describe('LISTE-FERMEE et CHAMP-INTERDIT, par la projection', () => {
  const PUBLIES_EPISODE = {
    number: 3, season: 2, youtubeTitle: 'YT', imageUrl: 'https://img.example/e.png', youtubeDuration: 60, description: 'D', guests: ['G'],
  };
  const PRIVES_EPISODE = {
    audioUrl: 'https://a.example/e.mp3', audioDuration: 60, youtubeUnavailable: true, guestsParsed: ['G'], guestsExcluded: ['H'],
    transcriptStatus: 'auto', transcriptModel: 'large-v3', transcriptSource: 'youtube', matchSuspect: true,
    matchSuspectReasons: [{ kind: 'k', detail: 'd', severity: 'info' }], matchSuspectAuditedAt: '2026-01-01', vignettes: { mq: { nom: 'faux.jpg' } },
  };
  const PUBLIES_SOURCE = {
    tagline: 'T', hosts: ['K'], description: 'D', rssUrl: 'https://r.example/f', youtubeChannel: 'https://www.youtube.com/@x',
    website: 'https://w.example', support: [{ platform: 'kofi', url: 'https://ko-fi.com/x', label: 'Ko-fi' }], enabled: false,
  };
  const PRIVES_SOURCE = {
    siteColorAccent: '#ffd23f', extractionAnchorPatterns: ['ta reco'], youtubeTitleSuffixPatterns: ['x'], spotifyShowId: 's',
    transcriptDefaultSource: 'youtube', avoidBrands: ['Amazon'], schemaVersion: 1, lang: 'fr',
  };
  const PUBLIES_CITATION = { quote: 'Q', recommendedBy: 'Kyan', note: 'N', guestWork: true, extractors: ['anthropic'] };
  const sourceRef = { sourceId: 'un', episodeGuid: E1, timestamp: '00:01:02', transcriptSource: 'youtube' };

  it('chaque champ publié arrive dans sa ligne, chaque champ privé en est absent, à chaque niveau', () => {
    const c = corpusFixture({
      sources: [source({ ...PUBLIES_SOURCE, ...PRIVES_SOURCE, support: [{ ...PUBLIES_SOURCE.support[0], extra: 1 }] })],
      episodes: [episode(E1, { ...PUBLIES_EPISODE, ...PRIVES_EPISODE }), episode(E2)],
      recos: [reco('ubm-1', 'Œuvre a', E1, { ...PUBLIES_CITATION, timestamp: '00:01:02', transcriptSource: 'youtube' }), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2)],
      mentions: [mention('ubm-1', 'a', E1, { ...PUBLIES_CITATION, sourceRef, extractionHistory: [] }), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2)],
    });
    const r = construire(c);
    expect(r.lignes.sources[0]).toEqual({
      id: 'un', title: 'Un', theme: { colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00' } }, ...PUBLIES_SOURCE,
    });
    const { vignettes, ...e1 } = r.lignes.episodes[0];
    expect(e1).toEqual({ guid: E1, sourceId: 'un', title: `Épisode ${E1}`, date: '2021-02-14T00:00:00.000Z', youtubeUrl: `https://www.youtube.com/watch?v=${idYoutube(E1)}`, ...PUBLIES_EPISODE });
    expect(vignettes).toEqual({ mq: { nom: `yt-${idYoutube(E1)}-mq.jpg`, sha256: SHA_PNG } });
    expect(r.lignes.citations[0]).toEqual({
      id: 'ubm-1', itemId: 'a', sourceId: 'un', episodeGuid: E1, kind: 'reco', status: 'validated', timestamp: '00:01:02', transcriptSource: 'youtube', ...PUBLIES_CITATION,
    });
  });

  it('l’œuvre : titre, types, créateur, année, les 14 identifiants, les surcharges ; ni alias, ni enrichissement, ni liens', () => {
    const ids14 = { tmdb: 12, tmdbType: 'movie', imdb: 'tt1', isbn: '9', musicbrainz: 'm', youtube: 'y', youtubeChannelId: 'UC', instagram: 'i', tiktok: 't', website: 'https://w.example', watchPage: 'https://wp.example', deezer: 'https://d.example', spotify: 'https://s.example', openlibrary: 'OL1W' };
    const fiche = { creator: 'C', year: 2001, externalIds: { ...ids14, inconnu: 'x' }, linkOverrides: { Deezer: 'https://d.example/1' }, aliases: ['B'], enrichedAt: { x: '2026' }, enrichmentSuspect: true };
    const r = construire(corpusFixture({ items: [item('a', fiche), item('b')] }));
    expect(r.lignes.oeuvres[0]).toEqual({ id: 'a', title: 'Œuvre a', types: ['film'], creator: 'C', year: 2001, externalIds: ids14, linkOverrides: { Deezer: 'https://d.example/1' } });
    expect(r.signalements).toContainEqual({ regle: 'identifiant-non-publie', entite: 'a', detail: 'externalIds.inconnu : hors des 14 clés publiées' });
    const seul = construire(corpusFixture({ items: [item('a', { externalIds: { inconnu: 'x' } }), item('b')] }));
    expect(seul.lignes.oeuvres[0]).toEqual({ id: 'a', title: 'Œuvre a', types: ['film'] });
  });

  // ISBN-MULTI A (14/12/2026), `02` § 4.6 : une deuxième édition du même livre porte son ISBN et la liste ; la fiche n'en garde qu'un.
  // La référence de la fixture n'a aucun écart d'ISBN : un écart ici bloquerait la publication (`ecart-nouveau`).
  it('ISBN-MULTI : une carte d’une deuxième édition, dont la liste contient l’ISBN de la fiche, ne bloque pas et ne publie pas la liste', () => {
    const X = '9780306406157';
    const Y = '9780470059029';
    const c = corpusFixture({
      items: [item('a', { externalIds: { isbn: X } }), item('b')],
      recos: [
        reco('ubm-1', 'Œuvre a', E1, { externalIds: { isbn: X } }),
        reco('ubm-2', 'Œuvre b', E1),
        reco('ubm-3', 'Œuvre a', E2, { externalIds: { isbn: Y, isbns: `${Y} ${X}` } }),
      ],
    });
    const r = construire(c);
    expect(r.bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ ?? ''}`)).toEqual([]);
    expect(r.signalements.filter((s) => s.regle === 'identifiant-non-publie')).toEqual([]);
    expect(r.lignes.oeuvres[0]).toEqual({ id: 'a', title: 'Œuvre a', types: ['film'], externalIds: { isbn: X } });
  });

  it('R-V1 et R-V2 : un null de la V1 n’arrive jamais dans une ligne, il est retiré et compté', () => {
    const r = construire(corpusFixture({ episodes: [episode(E1, { description: null, season: null }), episode(E2)] }));
    expect(r.lignes.episodes[0]).not.toHaveProperty('description');
    expect(r.corrections['R-V2']).toBe(2);
    expect(r.bloquants).toEqual([]);
  });
});

describe('CLE-LIEN et RANGS : les trois listes d’une œuvre', () => {
  it('lien, perso et diffuseur, rangés 0, 1… dans chaque liste, avec la clé de `02` § 9 (calculée en Python)', () => {
    const r = construire(avecLiens());
    expect(r.lignes.liens.map((l) => [l.liste, l.rang, l.id])).toEqual([
      ['lien', 0, '73e7e420e185ae00'], ['lien', 1, '59ad23201ca12044'], ['perso', 0, '7f87048c5de21d39'], ['diffuseur', 0, 'f72964a296a35258'],
    ]);
    expect(r.lignes.liens[3]).toEqual({ id: 'f72964a296a35258', oeuvreId: 'b', liste: 'diffuseur', rang: 0, url: 'https://www.arte.tv/fr/videos/1/', region: 'FR', name: 'Arte' });
    expect(r.lignes.oeuvres[1]).not.toHaveProperty('links');
    expect(r.bloquants).toEqual([]);
  });
});

describe('PR03-D11 : les vignettes, désignées par leur nom et leurs octets', () => {
  const avecFichier = (nom: string, contenu: Buffer | 'dossier') => {
    const o = optionsFixture();
    if (contenu === 'dossier') mkdirSync(join(o.vignettes, nom));
    else writeFileSync(join(o.vignettes, nom), contenu);
    return construireCatalogueDepuisCorpus(corpusFixture(), etatDe(), o);
  };
  const vignetteDe = (r: ReturnType<typeof construire>, guid: string) => r.lignes.episodes.find((e) => e.guid === guid)?.vignettes;

  it('présente : { nom, sha256 } des octets ; absente : pas de champ', () => {
    const r = construire();
    expect(vignetteDe(r, E1)).toEqual({ mq: { nom: `yt-${idYoutube(E1)}-mq.jpg`, sha256: SHA_PNG } });
    expect(vignetteDe(r, E2)).toBeUndefined();
  });

  it('un dossier à la place du fichier, un fichier de 2 Mio + 1 octet, un texte nommé .jpg : bloquants nommés', () => {
    const regles = (r: ReturnType<typeof construire>) => r.bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ}`);
    expect(regles(avecFichier(`yt-${idYoutube(E2)}-hq.jpg`, 'dossier'))).toEqual([`VIGN ${E2} vignettes.hq`]);
    const gros = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1 - PNG.length)]);
    const r = avecFichier(`yt-${idYoutube(E2)}-hq.jpg`, gros);
    expect(r.bloquants[0].message).toBe(`yt-${idYoutube(E2)}-hq.jpg : 2097153 octets, au-delà de 2097152`);
    const juste = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length)]);
    expect(vignetteDe(avecFichier(`yt-${idYoutube(E2)}-hq.jpg`, juste), E2), '2 Mio tout juste : admis').toHaveProperty('hq');
    expect(regles(avecFichier(`yt-${idYoutube(E2)}-hq.jpg`, Buffer.from('pas une image')))).toEqual([`VIGN ${E2} vignettes.hq`]);
    for (const [nom, octets] of [['jpeg', [0xff, 0xd8, 0xff, 0]], ['webp', [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')]]] as const) {
      expect(vignetteDe(avecFichier(`yt-${idYoutube(E2)}-hq.jpg`, Buffer.from(octets)), E2), nom).toHaveProperty('hq');
    }
  });

  const IMG = 'https://img.example/e1.png';
  const avecImages = (): Corpus => corpusFixture({ episodes: [episode(E1, { imageUrl: IMG }), episode(E2, { imageUrl: 'https://img.example/e2.png' })] });

  it('§ 16, m1 : aucun épisode publié qui a une imageUrl n’a de vignette dans le dossier : bloquant', () => {
    const o = optionsFixture();
    const vide = join(o.vignettes, 'vide');
    mkdirSync(vide);
    const r = construireCatalogueDepuisCorpus(avecImages(), etatDe(), { ...o, vignettes: vide });
    expect(r.bloquants.map((b) => `${b.regle} ${b.message}`)).toEqual(['vignettes-introuvables aucun des 2 épisodes publiés qui ont une imageUrl n’a de vignette dans ce dossier']);
    expect(construire(corpusFixture(), etatDe(), { vignettes: vide }).bloquants, 'sans imageUrl, rien à chercher').toEqual([]);
  });

  it('§ 16, m1 : l’épisode retiré était le seul à avoir sa vignette ; les épisodes publiés n’en ont aucune : bloquant', () => {
    const o = optionsFixture();
    expect(construireCatalogueDepuisCorpus(avecImages(), etatDe(), o).bloquants).toEqual([]);
    const r = construireCatalogueDepuisCorpus(avecImages(), etatDe({ retires: [E1] }), o);
    expect(r.bloquants.map((b) => b.regle)).toEqual(['vignettes-introuvables']);
  });

  it('M5 : nommerVignette rend l’erreur de nomVignette au lieu de la lever, et rien sans adresse', () => {
    expect(nommerVignette({ imageUrl: 'pas une adresse' }, 'mq').erreur).toMatch(/Invalid URL/);
    expect(nommerVignette({}, 'hq')).toEqual({ nom: undefined });
    expect(nommerVignette({ imageUrl: 'https://img.example/e.webp' }, 'hq').nom).toMatch(/^ep-[0-9a-f]{12}\.webp$/);
  });

  it('M5 : « pas une adresse » sur imageUrl, 3 sur youtubeUrl : le seul bloquant est celui du schéma, aucun VIGN', () => {
    for (const [champ, h] of [['imageUrl', 'pas une adresse'], ['youtubeUrl', 3]] as const) {
      const c = corpusFixture({ episodes: [episode(E1, { youtubeUrl: undefined, [champ]: h }), episode(E2)] });
      expect(construire(c).bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ}`), champ).toEqual([`LISTE-FERMEE ${E1} ${champ}`]);
    }
  });

  it('M5 : HOSTILES et « pas une adresse » sur imageUrl et youtubeUrl, jamais d’exception, un bloquant qui nomme le champ', () => {
    for (const champ of ['imageUrl', 'youtubeUrl']) {
      for (const h of [...HOSTILES, 'pas une adresse']) {
        const c = corpusFixture({ episodes: [episode(E1, { youtubeUrl: undefined, [champ]: h }), episode(E2)] });
        const r = construire(c);
        const ligne = r.lignes.episodes[0];
        const nomme = r.bloquants.some((b) => b.cle === E1 && b.champ === champ);
        expect(nomme || problemesDeLigne('episodes', ligne).length === 0, `${champ} = ${JSON.stringify(h)}`).toBe(true);
      }
    }
  });
});
