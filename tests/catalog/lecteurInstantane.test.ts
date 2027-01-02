/**
 * Le lecteur des pages sur un instantané (PR-04c, plan PR-04 § 5.10 et
 * § 7.4) : LECT-1 (les défauts, contre `annexes/liste-fermee-champs.md` § 3,
 * écrits en dur), LECT-2 (la concordance avec la liste fermée), LECT-4 (le
 * gel), LECT-5 (`oeuvres()` contre `calculerVuePages`), et l'ordre de
 * PR04-D87. La parité sur le corpus d'exemple est dans `lecteurInstantaneExemple.test.ts`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import { cleLien, empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { CHAMPS_LUS, COLLECTIONS_LECTEUR, entreesDe, lecteurDeLInstantane, oeuvresDe, parId, TECHNIQUES_LIEN } from '../../src/lib/catalog/lecteurInstantane.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { champsPublies, SCHEMA_DIFFUSEUR, SCHEMA_LIEN } from '../../src/lib/catalog/schemaPublication.ts';
import { calculerVuePages } from '../../src/lib/catalog/vuePages.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { corpusFixture, E1, etatDe, item, nettoyerDossiers, optionsFixture, SOURCE } from './catalogueFixture.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL, sourceL, SRC } from './lignesFixture.ts';

afterAll(nettoyerDossiers);

function instantane(l: Lignes, source = SRC): Instantane {
  const r = construireInstantane('copie', { source, numero: 0, empreinte: empreinte(l) }, { lignes: l });
  if (r.statut !== 'construit') throw new Error(`fixture refusée : ${r.motif} ${r.detail}`);
  return r.instantane;
}
const REF = { id: SRC, collection: 'sources' };
const diffuseur = (oeuvreId: string, rang: number, url: string, plus: Json = {}): Json => ({
  ...lienL(oeuvreId, rang, url), id: cleLien({ oeuvreId, liste: 'diffuseur', url }), liste: 'diffuseur', label: undefined, name: `D${rang}`, ...plus,
});
const sans = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Une fixture où chaque défaut a un cas absent et un cas présent. */
function fixture(): Lignes {
  return lignes({
    sources: [sourceL({ hosts: ['Kyan'] })],
    episodes: [episodeL('e1'), episodeL('e2', { guests: ['Navo'], season: 2, number: 1 }), episodeL('e3', { date: undefined }), episodeL('e4', { season: 1, number: 3 })]
      .map(sans),
    liens: [
      lienL('a', 0, 'https://exemple.fr/1'),
      { ...lienL('a', 1, 'https://exemple.fr/2'), kind: 'buy', ethics: 'indie', logoUrl: 'https://exemple.fr/logo.png' },
      sans(diffuseur('b', 0, 'https://exemple.fr/d')),
    ],
    citations: [
      citationL('ubm-0042', 'a', 'e1', { timestamp: '00:01:02', transcriptSource: 'youtube', quote: 'Q', recommendedBy: 'Kyan' }),
      citationL('c2', 'b', 'e2', { kind: 'citation' }),
      citationL('c3', 'c', 'e3'),
      citationL('c4', 'd', 'e4'),
    ],
  });
}

describe('LECT-1 : les défauts de l’annexe, collection par collection', () => {
  const inst = instantane(fixture());
  const data = (nom: (typeof COLLECTIONS_LECTEUR)[number], id: string): Json => entreesDe(inst, nom).find((e) => e.id === id)?.data as Json;

  it('sources : hosts, fontDisplay, fontBody, accentText', () => {
    const sansHotes = instantane(lignes({ sources: [sourceL({ theme: { colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00', accentText: '#000' } } })] }));
    expect(entreesDe(sansHotes, 'sources')).toEqual([{ id: 'un', collection: 'sources', data: {
      id: 'un', title: 'Un', hosts: [],
      theme: { fontDisplay: 'Reco Display', fontBody: 'Reco Body', colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00', accentText: '#000' } },
    } }]);
    expect(data('sources', 'un')).toMatchObject({ hosts: ['Kyan'], theme: { colors: { accentText: '#ffffff' } } });
  });

  it('episodes : sourceId en référence, date en Date, guests, et les non publiés guestsParsed, guestsExcluded, transcriptStatus', () => {
    expect(data('episodes', 'un/e1')).toEqual({
      guid: 'e1', sourceId: REF, title: 'Épisode e1', date: new Date('2021-02-14T00:00:00.000Z'),
      guests: [], guestsParsed: [], guestsExcluded: [], transcriptStatus: 'none',
    });
    expect(data('episodes', 'un/e2')).toMatchObject({ guests: ['Navo'] });
    expect(data('episodes', 'un/e3')).not.toHaveProperty('date');
    expect(data('episodes', 'un/e1').date).toBeInstanceOf(Date);
  });

  it('recos : la vue du modèle, sourceId en référence, links → [], kind et ethics de chaque lien, status, kind', () => {
    expect(data('recos', 'un/0042')).toEqual({
      id: 'ubm-0042', sourceId: REF, episodeGuid: 'e1', timestamp: '00:01:02', quote: 'Q', recommendedBy: 'Kyan', kind: 'reco',
      status: 'validated', transcriptSource: 'youtube', title: 'Œuvre a', types: ['film'],
      links: [
        { label: 'L0', url: 'https://exemple.fr/1', kind: 'info', ethics: 'neutral' },
        { label: 'L1', url: 'https://exemple.fr/2', kind: 'buy', ethics: 'indie' },
      ],
    });
    expect(data('recos', 'un/c2')).toMatchObject({ kind: 'citation', links: [] });
  });

  it('items : schemaVersion 1, et les listes rebâties par liste, sans les clés techniques', () => {
    expect(data('items', 'un/a')).toEqual({
      id: 'a', title: 'Œuvre a', types: ['film'], schemaVersion: 1,
      links: [{ label: 'L0', url: 'https://exemple.fr/1' }, { label: 'L1', url: 'https://exemple.fr/2', kind: 'buy', ethics: 'indie', logoUrl: 'https://exemple.fr/logo.png' }],
    });
    expect(data('items', 'un/b')).toEqual({ id: 'b', title: 'Œuvre b', types: ['film'], schemaVersion: 1, watchProviders: [{ name: 'D0', url: 'https://exemple.fr/d' }] });
    expect(data('items', 'un/c')).toEqual({ id: 'c', title: 'Œuvre c', types: ['film'], schemaVersion: 1 });
  });

  it('R4 B (27/11) : la date de sortie de l’œuvre est relue sur l’œuvre et sur ses recos, et une œuvre sans date n’en a pas', () => {
    const i = instantane(lignes({ oeuvres: [oeuvreL('a', { releaseDate: '2026-12-07' }), oeuvreL('b')], citations: [citationL('ubm-0001', 'a', 'e1'), citationL('ubm-0002', 'b', 'e2')] }));
    const de = (nom: (typeof COLLECTIONS_LECTEUR)[number], id: string): Json => entreesDe(i, nom).find((e) => e.id === id)?.data as Json;
    expect(de('items', 'un/a').releaseDate).toBe('2026-12-07');
    expect(de('recos', 'un/0001').releaseDate).toBe('2026-12-07');
    expect(de('items', 'un/b')).not.toHaveProperty('releaseDate');
    expect(de('recos', 'un/0002')).not.toHaveProperty('releaseDate');
  });

  it('PR-SIGNALEMENTS, SIG-D1 : le signalement de l’œuvre est relu sur l’œuvre et sur ses recos, jamais sur une autre', async () => {
    const creatorFlag = { situation: 'Situation inventée.', source: 'https://exemple.fr/s', severity: 'accusation' };
    const i = instantane(lignes({ oeuvres: [oeuvreL('a', { creatorFlag }), oeuvreL('b')], citations: [citationL('ubm-0001', 'a', 'e1'), citationL('ubm-0002', 'b', 'e2')] }));
    const de = (nom: (typeof COLLECTIONS_LECTEUR)[number], id: string): Json => entreesDe(i, nom).find((e) => e.id === id)?.data as Json;
    expect(de('items', 'un/a').creatorFlag).toEqual(creatorFlag);
    expect(de('recos', 'un/0001').creatorFlag).toEqual(creatorFlag);
    expect(oeuvresDe(i).get('a')?.creatorFlag).toEqual(creatorFlag);
    expect(de('items', 'un/b')).not.toHaveProperty('creatorFlag');
    expect(de('recos', 'un/0002')).not.toHaveProperty('creatorFlag');
  });

  it('mentions : sourceRef imbriqué, kind, status, schemaVersion', () => {
    expect(data('mentions', 'un/ubm-0042')).toEqual({
      id: 'ubm-0042', itemId: 'a', kind: 'reco', status: 'validated', quote: 'Q', recommendedBy: 'Kyan', schemaVersion: 1,
      sourceRef: { sourceId: SRC, episodeGuid: 'e1', timestamp: '00:01:02', transcriptSource: 'youtube' },
    });
    expect(data('mentions', 'un/c2')).toEqual({ id: 'c2', itemId: 'b', kind: 'citation', status: 'validated', schemaVersion: 1, sourceRef: { sourceId: SRC, episodeGuid: 'e2' } });
  });

  it('une collection inconnue lève, sans rendre de liste vide', () => {
    expect(() => entreesDe(inst, 'autres' as never)).toThrow('collection inconnue « autres »');
  });
});

describe('PR04-D86 et D87 : entry.id et ordre', () => {
  it('les identifiants suivent la règle du chargeur glob, rangés par entry.id ; les épisodes par saison, numéro, GUID', () => {
    const inst = instantane(fixture());
    const ids = (nom: (typeof COLLECTIONS_LECTEUR)[number]) => entreesDe(inst, nom).map((e) => e.id);
    expect(ids('sources')).toEqual(['un']);
    expect(ids('recos')).toEqual(['un/0042', 'un/c2', 'un/c3', 'un/c4']);
    expect(ids('mentions')).toEqual(['un/c2', 'un/c3', 'un/c4', 'un/ubm-0042']);
    expect(ids('items')).toEqual(['un/a', 'un/b', 'un/c', 'un/d']);
    // e1 et e3 sans saison ni numéro : départagés par le GUID ; puis saison 1, saison 2.
    expect(ids('episodes')).toEqual(['un/e1', 'un/e3', 'un/e4', 'un/e2']);
    const egaux = instantane(lignes({ episodes: ['e4', 'e3', 'e2', 'e1'].map((g) => episodeL(g, { season: 1, number: 1 })) }));
    expect(entreesDe(egaux, 'episodes').map((e) => e.id)).toEqual(['un/e1', 'un/e2', 'un/e3', 'un/e4']);
  });
});

describe('PR05-D32 : version() du lecteur, la clé de memoParLecteur', () => {
  it('le numéro et l’empreinte : la même chaîne pour le même couple, une autre sinon', async () => {
    const l = fixture();
    const autreNumero = construireInstantane('copie',{ source: SRC, numero: 7, empreinte: empreinte(l) }, { lignes: l });
    if (autreNumero.statut !== 'construit') throw new Error('fixture refusée');
    const v = (i: Instantane) => lecteurDeLInstantane(i).version();
    expect(await v(instantane(l))).toBe(`0-${empreinte(l)}`);
    expect(await v(instantane(l))).toBe(await v(instantane(fixture())));
    expect(await v(autreNumero.instantane)).toBe(`7-${empreinte(l)}`);
    expect(await v(instantane(lignes({})))).not.toBe(await v(instantane(l)));
  });
});

describe('PR04-D86, revue 1 de PR-04c (F8) : deux recos de même entry.id', () => {
  it('se rangent par l’identifiant de leur citation, et le comparateur est antisymétrique', () => {
    const inst = instantane(lignes({ citations: [citationL('xyz-0006', 'b', 'e2'), citationL('ubm-0006', 'a', 'e1'), citationL('c3', 'c', 'e3'), citationL('c4', 'd', 'e4')] }));
    const recos = entreesDe(inst, 'recos');
    expect(recos.map((e) => [e.id, e.data.id])).toEqual([['un/0006', 'ubm-0006'], ['un/0006', 'xyz-0006'], ['un/c3', 'c3'], ['un/c4', 'c4']]);
    const [a, b] = recos;
    expect([parId(a, b), parId(b, a)]).toEqual([-1, 1]);
  });
});

describe('LECT-2 : la concordance avec la liste fermée', () => {
  it('les champs lus égalent ceux des schémas publiés, table par table et liste par liste', () => {
    for (const t of ['sources', 'episodes', 'oeuvres', 'citations'] as const) expect([...CHAMPS_LUS[t]].sort(), t).toEqual(champsPublies(t).sort());
    const cles = (s: { shape: Record<string, unknown> }) => Object.keys(s.shape).filter((k) => !(TECHNIQUES_LIEN as readonly string[]).includes(k)).sort();
    expect([...CHAMPS_LUS.lien].sort()).toEqual(cles(SCHEMA_LIEN));
    expect([...CHAMPS_LUS.diffuseur].sort()).toEqual(cles(SCHEMA_DIFFUSEUR));
    // Les clés techniques sont bien celles du schéma des liens, pas une liste inventée.
    for (const k of TECHNIQUES_LIEN) expect(Object.keys(SCHEMA_LIEN.shape)).toContain(k);
  });
});

describe('LECT-4 : des entrées figées, une liste neuve à chaque appel', () => {
  it('une écriture lève ; deux appels, deux listes des mêmes entrées ; deux instantanés, des entrées distinctes', async () => {
    const l = fixture();
    const inst = instantane(l);
    const lecteur = lecteurDeLInstantane(inst);
    for (const nom of COLLECTIONS_LECTEUR) {
      const [un, deux] = [await lecteur.collection(nom), await lecteur.collection(nom)];
      expect(un).not.toBe(deux);
      un.forEach((e, i) => expect(e).toBe(deux[i]));
      expect(() => {
        (un[0].data as Json).titre = 'x';
      }, nom).toThrow(TypeError);
    }
    const ep = (await lecteur.collection('episodes'))[0].data as Json;
    expect(() => (ep.guests as string[]).push('x')).toThrow(TypeError);
    // Revue 1 de PR-04c, F10 : la date se lit comme une Date, et aucune méthode set* ne l'écrit.
    const date = ep.date as Date;
    expect(date).toBeInstanceOf(Date);
    expect([date.toISOString(), date.getTime(), JSON.stringify(date), +date > +new Date(0)]).toEqual(['2021-02-14T00:00:00.000Z', Date.UTC(2021, 1, 14), '"2021-02-14T00:00:00.000Z"', true]);
    for (const m of ['setTime', 'setHours', 'setFullYear', 'setUTCDate', 'setMilliseconds']) {
      expect(() => (date as unknown as Record<string, (n: number) => number>)[m](0), m).toThrow(TypeError);
    }
    expect(date.getTime()).toBe(Date.UTC(2021, 1, 14));
    expect(() => (ep.sourceId as Json).id = 'x').toThrow(TypeError);
    const autre = lecteurDeLInstantane(instantane(l));
    expect((await autre.collection('sources'))[0]).not.toBe((await lecteur.collection('sources'))[0]);
    expect(await autre.collection('sources')).toEqual(await lecteur.collection('sources'));
    const oeuvres = await lecteur.oeuvres();
    expect(oeuvres).toBe(await lecteur.oeuvres());
    expect(() => (oeuvres as Map<string, unknown>).set('z', {})).toThrow(TypeError);
    expect(() => {
      (oeuvres.get('a') as unknown as Json).title = 'x';
    }).toThrow(TypeError);
  });
});

describe('LECT-5 : oeuvres(), la même Map que calculerVuePages', () => {
  it('rebâtie des lignes oeuvres et liens, chaque liste rangée par rang', () => {
    const plus = {
      links: [{ label: 'A', url: 'https://a.exemple.fr/', kind: 'buy' }, { label: 'Z', url: 'https://z.exemple.fr/' }],
      customLinks: [{ label: 'Perso', url: 'https://perso.exemple.fr/' }],
      watchProviders: [{ name: 'Canal', url: 'https://canal.exemple.fr/', region: 'FR' }, { name: 'Arte', url: 'https://arte.exemple.fr/' }],
    };
    const corpus = corpusFixture({ items: [item('a', plus), item('b')] });
    const r = construireCatalogueDepuisCorpus(corpus, etatDe(), optionsFixture());
    expect(r.bloquants).toEqual([]);
    const l = r.catalogue as Lignes;
    const inst = instantane(l, SOURCE);
    // La fixture n'a de sens que si l'ordre des clés (celui des lignes de l'instantané) n'est pas celui des rangs.
    expect(inst.lignes.liens.filter((x) => x.oeuvreId === 'a' && x.liste === 'lien').map((x) => x.rang)).toEqual([1, 0]);
    const vue = calculerVuePages(corpus, new Map(), false).oeuvres;
    const attendues = Object.fromEntries([...vue].filter(([id]) => inst.index.oeuvres.has(id)).map(([id, o]) => [id, o]));
    expect(Object.fromEntries(oeuvresDe(inst))).toEqual(attendues);
    expect(entreesDe(inst, 'recos').filter((e) => e.data.episodeGuid === E1)).toHaveLength(2);
  });
});
