/**
 * La liste fermée (`schemaPublication.ts`, PR03-D7, D8) et les règles
 * bloquantes des lignes publiées (`reglesPublication.ts`, PR03-D20), sur des
 * lignes écrites à la main. Les clés de lien attendues ont été calculées hors
 * du code testé (SHA-256 du JSON canonique, en Python).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { reglesPublication, trierBloquants, trierSignalements } from '../../src/lib/catalog/reglesPublication.ts';
import { CLES_EXTERNES_OEUVRE, instantIso, problemesDeLigne } from '../../src/lib/catalog/schemaPublication.ts';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';

type Json = Record<string, unknown>;
const COULEURS = { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00' };
const SOURCE: Json = { id: 'un', title: 'Un', theme: { colors: COULEURS } };
const EPISODE: Json = { guid: 'ep-1', sourceId: 'un', title: 'Épisode 1' };
const OEUVRE: Json = { id: 'a', title: 'A', types: ['film'] };
const CITATION: Json = { id: 'ubm-1', itemId: 'a', sourceId: 'un', episodeGuid: 'ep-1', kind: 'reco', status: 'validated' };
/** `cleLien` de ces lignes, calculées en Python : sha256('["a","lien","https://x.org/1",""]')[:16]… */
const LIEN0: Json = { id: '30c2cd701d35b03b', oeuvreId: 'a', liste: 'lien', rang: 0, url: 'https://x.org/1', label: 'X' };
const LIEN1: Json = { id: '50f0685f006ac094', oeuvreId: 'a', liste: 'lien', rang: 1, url: 'https://x.org/2', label: 'X' };

const lignes = (plus: Partial<Lignes> = {}): Lignes => ({
  sources: [SOURCE], episodes: [EPISODE], oeuvres: [OEUVRE], liens: [LIEN0, LIEN1], citations: [CITATION], redirections: [], ...plus,
});
const regles = (plus: Partial<Lignes> = {}) => reglesPublication(lignes(plus), 'un');
const resume = (plus: Partial<Lignes> = {}) => regles(plus).bloquants.map((b) => `${b.regle} ${b.table}:${b.cle} ${b.champ ?? ''}`.trim());

describe('LISTE-FERMEE : des schémas stricts à tous les niveaux (PR03-D7)', () => {
  it('les lignes de base passent, sans aucun bloquant', () => {
    expect(regles()).toEqual({ bloquants: [], signalements: [], comptes: { cles: 6, etrangeres: 4 } });
  });

  it('PR10-D1 : un nom de vignette hors de FORMAT_NOM_VIGNETTE est un bloquant LISTE-FERMEE', () => {
    const sha256 = 'a'.repeat(64);
    const episode = { ...EPISODE, vignettes: { mq: { nom: '../x.jpg', sha256 }, hq: { nom: 'yt-abcdefghijk-hq.jpg', sha256 } } };
    expect(resume({ episodes: [episode] })).toEqual(['LISTE-FERMEE episodes:ep-1 vignettes.mq.nom']);
  });

  it('CHAMP-INTERDIT : une clé inconnue est refusée à chaque niveau', () => {
    const theme = { fontBody: 'Reco Body', colors: { ...COULEURS, extra: 'x' } };
    expect(problemesDeLigne('sources', { ...SOURCE, theme, support: [{ platform: 'kofi', url: 'https://k.o', extra: 1 }] }).map((p) => p.champ).sort())
      .toEqual(['support[0].extra', 'theme.colors.extra', 'theme.fontBody']);
    const vignettes = { mq: { nom: 'yt-abcdefghijk-mq.jpg', sha256: 'a'.repeat(64), extra: 1 }, xq: {} };
    expect(problemesDeLigne('episodes', { ...EPISODE, vignettes, transcriptStatus: 'auto' }).map((p) => p.champ).sort())
      .toEqual(['transcriptStatus', 'vignettes.mq.extra', 'vignettes.xq']);
    expect(problemesDeLigne('oeuvres', { ...OEUVRE, externalIds: { inconnu: 'x' }, aliases: ['b'] }).map((p) => p.champ).sort())
      .toEqual(['aliases', 'externalIds.inconnu']);
    expect(problemesDeLigne('liens', { ...LIEN0, liste: 'diffuseur', name: 'N' }).map((p) => p.champ)).toEqual(['label']);
  });

  it('les 14 clés d’externalIds : les 13 des recos et openlibrary, tmdb entier', () => {
    expect([...CLES_EXTERNES_OEUVRE].sort()).toEqual([
      'deezer', 'imdb', 'instagram', 'isbn', 'musicbrainz', 'openlibrary', 'spotify', 'tiktok', 'tmdb', 'tmdbType', 'watchPage', 'website',
      'youtube', 'youtubeChannelId',
    ]);
    const valeur = (c: string): unknown => (c === 'tmdb' ? 12 : c === 'tmdbType' ? 'tv' : ['deezer', 'website'].includes(c) ? 'https://x.example/' : 'x');
    const ids = Object.fromEntries(CLES_EXTERNES_OEUVRE.map((c) => [c, valeur(c)]));
    expect(problemesDeLigne('oeuvres', { ...OEUVRE, externalIds: ids })).toEqual([]);
    expect(problemesDeLigne('oeuvres', { ...OEUVRE, externalIds: { tmdb: '12' } }).map((p) => p.champ)).toEqual(['externalIds.tmdb']);
  });

  it('revue 1, point 9 : externalIds suit le schéma des œuvres de la V1 (tmdbType movie ou tv, deezer et website des adresses)', () => {
    const faux = { tmdbType: 'film', deezer: 'deezer.com/album/1', website: 'exemple', watchPage: 'pas vérifiée ici' };
    expect(problemesDeLigne('oeuvres', { ...OEUVRE, externalIds: faux }).map((p) => p.champ).sort()).toEqual(['externalIds.deezer', 'externalIds.tmdbType', 'externalIds.website']);
  });

  it('revue 1, point 7 : un texte mal formé (substitution isolée) est hors schéma, à chaque niveau, clés comprises', () => {
    const isole = String.fromCharCode(0xd800);
    expect(problemesDeLigne('episodes', { ...EPISODE, title: isole, guests: ['a', isole] }).map((p) => p.champ)).toEqual(['title', 'guests[1]']);
    expect(problemesDeLigne('oeuvres', { ...OEUVRE, linkOverrides: { [isole]: 'x' } }).length).toBe(1);
    expect(problemesDeLigne('sources', { ...SOURCE, theme: { colors: { ...COULEURS, bg: isole } } }).map((p) => p.champ)).toEqual(['theme.colors.bg']);
    expect(problemesDeLigne('redirections', { de: 'a', vers: isole }).map((p) => p.champ)).toEqual(['vers']);
  });

  it('les identifiants des œuvres publiées sont ceux du schéma des fiches', () => {
    expect([...CLES_EXTERNES_OEUVRE].sort()).toEqual(Object.keys(SCHEMAS.items.shape.externalIds.unwrap().shape).sort());
  });

  it('PR03-D7 : le schéma ne fait que vérifier, aucun default, transform, preprocess, coerce ni catch (lecture du fichier)', () => {
    const texte = readFileSync(new URL('../../src/lib/catalog/schemaPublication.ts', import.meta.url), 'utf8');
    const code = texte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code.match(/\.(default|transform|preprocess|catch|pipe)\(|coerce/g)).toBeNull();
    expect(problemesDeLigne('sources', SOURCE)).toEqual([]);
  });

  it('un statut autre que validated, un minutage libre, une étoile fausse sont hors schéma', () => {
    const c = { ...CITATION, status: 'draft', timestamp: '1:02', guestWork: false };
    expect(problemesDeLigne('citations', c).map((p) => p.champ).sort()).toEqual(['guestWork', 'status', 'timestamp']);
  });
});

describe('PR03-D8 : la date, une grammaire fermée (I5, m5)', () => {
  const CAS: [string, string | undefined][] = [
    ['2021-02-14', '2021-02-14T00:00:00.000Z'],
    ['2021-02-14T10:00:00Z', '2021-02-14T10:00:00.000Z'],
    ['2021-02-14T10:00:00.123Z', '2021-02-14T10:00:00.123Z'],
    ['2021-02-14T10:00:00.5Z', undefined],
    ['2021-02-14T10:00', undefined],
    ['2021-02-14T10:00:00+01:00', undefined],
    ['2021-02-30', undefined],
    ['2021-02-14T24:00:00Z', undefined],
    ['14/02/2021', undefined],
    ['0999-01-01', undefined],
    ['0050-01-01', undefined],
  ];
  it('chaque forme, et un instant hors de la grammaire refusé par le schéma', () => {
    for (const [texte, attendu] of CAS) expect(instantIso(texte), texte).toBe(attendu);
    expect(instantIso(20210214)).toBeUndefined();
    expect(problemesDeLigne('episodes', { ...EPISODE, date: '2021-02-14' }).map((p) => p.champ)).toEqual(['date']);
    expect(problemesDeLigne('episodes', { ...EPISODE, date: '2021-02-14T00:00:00.000Z' })).toEqual([]);
  });

  it('les mêmes résultats sous deux fuseaux horaires, dans un processus à part', () => {
    const module = fileURLToPath(new URL('../../src/lib/catalog/schemaPublication.ts', import.meta.url)).replace(/\\/g, '/');
    const script = `const { instantIso } = await import('file:///${module.replace(/^\//, '')}'); console.log(JSON.stringify(${JSON.stringify(CAS.map(([t]) => t))}.map((t) => instantIso(t) ?? null)));`;
    const attendu = JSON.stringify(CAS.map(([, a]) => a ?? null));
    for (const TZ of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, TZ } });
      expect(r.stderr.replace(/.*ExperimentalWarning.*\n?|.*--trace-warnings.*\n?/g, ''), TZ).toBe('');
      expect(r.stdout.trim(), TZ).toBe(attendu);
    }
  });
});

describe('FMT et SOURCE (« Identifiants et SQL », M15)', () => {
  it('une clé primaire, puis chaque clé étrangère hors format : un bloquant FMT chacun, sans le problème de schéma en double (F8)', () => {
    expect(resume({ episodes: [{ ...EPISODE, guid: 'ép 1' }], citations: [{ ...CITATION, episodeGuid: 'ép 1' }] }))
      .toEqual(['FMT episodes:ép 1 guid', 'FMT citations:ubm-1 episodeGuid']);
    expect(resume({ citations: [{ ...CITATION, itemId: 'A' }] })).toEqual(['FMT citations:ubm-1 itemId']);
    expect(resume({ liens: [{ ...LIEN0, oeuvreId: 'A' }, LIEN1] })).toEqual(['FMT liens:30c2cd701d35b03b oeuvreId', 'CLE-LIEN liens:30c2cd701d35b03b id', 'RANGS liens:a rang']);
    expect(resume({ redirections: [{ de: 'b', vers: 'B C' }] })).toEqual(['FMT redirections:b vers']);
    expect(resume({ oeuvres: [OEUVRE, { id: 3, title: 'T', types: ['film'] }] })).toEqual(['FMT oeuvres:? id']);
  });

  it('un sourceId d’une autre source : SOURCE, sur l’épisode, la citation et la ligne de la source', () => {
    expect(resume({ episodes: [{ ...EPISODE, sourceId: 'deux' }], citations: [{ ...CITATION, sourceId: 'deux' }], sources: [{ ...SOURCE, id: 'deux' }] }))
      .toEqual(['SOURCE episodes:ep-1 sourceId', 'SOURCE citations:ubm-1 sourceId', 'SOURCE sources:deux']);
  });

  it('deux GUID qui ne diffèrent que par la casse sont deux lignes ; 300 caractères passent, 301 non, sans troncature', () => {
    expect(resume({ episodes: [EPISODE, { ...EPISODE, guid: 'EP-1' }] })).toEqual([]);
    const long = 'g'.repeat(301);
    const ls = lignes({ episodes: [{ ...EPISODE, guid: 'g'.repeat(300) }, { ...EPISODE, guid: long }], citations: [] });
    expect(reglesPublication(ls, 'un').bloquants.map((b) => b.cle)).toEqual([long]);
    expect(ls.episodes[1].guid).toBe(long);
  });

  it('une œuvre de 64 caractères passe, 65 non ; un titre de 600 caractères reste entier', () => {
    const titre = 't'.repeat(600);
    const ls = lignes({ oeuvres: [OEUVRE, { id: 'o'.repeat(64), title: titre, types: ['film'] }, { id: 'o'.repeat(65), title: 'T', types: ['film'] }] });
    expect(reglesPublication(ls, 'un').bloquants.map((b) => `${b.regle} ${b.cle}`)).toEqual([`FMT ${'o'.repeat(65)}`]);
    expect(ls.oeuvres[1].title).toBe(titre);
  });

  it('CLE-DOUBLE : deux lignes de même clé', () => {
    expect(resume({ citations: [CITATION, CITATION] })).toEqual(['CLE-DOUBLE citations:ubm-1']);
  });
});

describe('CLE-LIEN, RANGS et clés étrangères (`02` § 9)', () => {
  it('une clé qui n’est pas celle de sa ligne : CLE-LIEN', () => {
    expect(resume({ liens: [LIEN0, { ...LIEN1, url: 'https://x.org/3' }] })).toEqual(['CLE-LIEN liens:50f0685f006ac094 id']);
  });

  it('des rangs 0, 2, puis 0, 0 : RANGS, nommé par l’œuvre et la liste', () => {
    const r = regles({ liens: [LIEN0, { ...LIEN1, rang: 2 }] });
    expect(r.bloquants.map((b) => `${b.regle} ${b.cle} ${b.message}`)).toEqual(['RANGS a liste lien : rangs 0, 2 au lieu de 0 à 1']);
    expect(resume({ liens: [LIEN0, { ...LIEN1, rang: 0 }] })).toEqual(['RANGS liens:a rang']);
  });

  it('un rang qui n’est pas un entier, une région qui n’est pas un texte : hors schéma, sans clé ni rang calculés dessus', () => {
    expect(resume({ liens: [LIEN0, { ...LIEN1, rang: 1.5 }] })).toEqual(['LISTE-FERMEE liens:50f0685f006ac094 rang']);
    expect(resume({ liens: [LIEN0, { ...LIEN1, region: 3 }] })).toEqual(['LISTE-FERMEE liens:50f0685f006ac094 region']);
    expect(problemesDeLigne('liens', 3).map((p) => p.champ)).toEqual(['']);
  });

  it('une citation vers une œuvre ou un épisode non publiés, un lien vers une œuvre non publiée', () => {
    expect(resume({ oeuvres: [], episodes: [] })).toEqual([
      'CLE-ETRANGERE citations:ubm-1 itemId', 'CLE-ETRANGERE citations:ubm-1 episodeGuid',
      'CLE-ETRANGERE liens:30c2cd701d35b03b oeuvreId', 'CLE-ETRANGERE liens:50f0685f006ac094 oeuvreId',
    ]);
  });
});

describe('COPIE-INTERDITE, R-V1 et REDIR', () => {
  it('aucun champ de l’œuvre hors de l’œuvre, aucun lien sur l’œuvre ; le titre d’un épisode reste le sien', () => {
    const r = resume({ citations: [{ ...CITATION, title: 'A', creator: 'X', types: ['film'] }], oeuvres: [{ ...OEUVRE, links: [] }] });
    expect(r, 'la liste entière : COPIE-INTERDITE seule, sans le LISTE-FERMEE du même champ (F8)').toEqual([
      'COPIE-INTERDITE oeuvres:a links', 'COPIE-INTERDITE citations:ubm-1 title', 'COPIE-INTERDITE citations:ubm-1 creator', 'COPIE-INTERDITE citations:ubm-1 types',
    ]);
    expect(resume()).toEqual([]);
  });

  it('R4 B (27/11) : la date de sortie est de l’œuvre ; une date fausse est refusée, et sur toute autre table, interdite', () => {
    expect(resume({ oeuvres: [{ ...OEUVRE, releaseDate: '2026-12-07' }] })).toEqual([]);
    expect(resume({ oeuvres: [{ ...OEUVRE, releaseDate: '2026-02-30' }] })).toEqual(['LISTE-FERMEE oeuvres:a releaseDate']);
    expect(resume({ episodes: [{ ...EPISODE, releaseDate: '2026-12-07' }] })).toEqual(['COPIE-INTERDITE episodes:ep-1 releaseDate']);
    expect(resume({ citations: [{ ...CITATION, releaseDate: '2026-12-07' }] })).toEqual(['COPIE-INTERDITE citations:ubm-1 releaseDate']);
  });

  it('PR-SIGNALEMENTS, SIG-D1 : le signalement est de l’œuvre ; source https, situation et gravité obligatoires, aucun nom ; interdit ailleurs', () => {
    const FLAG = { situation: 'Situation inventée.', source: 'https://exemple.fr/s', severity: 'accusation' };
    const de = (creatorFlag: unknown) => resume({ oeuvres: [{ ...OEUVRE, creatorFlag }] });
    expect(de(FLAG)).toEqual([]);
    expect(de({ ...FLAG, severity: 'condamnation' })).toEqual([]);
    for (const [champ, faux] of [
      ['severity', { ...FLAG, severity: undefined }], ['severity', { ...FLAG, severity: 'rumeur' }],
      ['source', { ...FLAG, source: 'http://exemple.fr/s' }], ['source', { ...FLAG, source: undefined }],
      ['situation', { ...FLAG, situation: '  ' }], ['situation', { ...FLAG, situation: undefined }],
      ['names', { ...FLAG, names: ['Nom Inventé'] }],
    ] as const) {
      expect(de(faux), champ).toEqual([`LISTE-FERMEE oeuvres:a creatorFlag.${champ}`]);
    }
    expect(resume({ episodes: [{ ...EPISODE, creatorFlag: FLAG }] })).toEqual(['COPIE-INTERDITE episodes:ep-1 creatorFlag']);
    expect(resume({ citations: [{ ...CITATION, creatorFlag: FLAG }] })).toEqual(['COPIE-INTERDITE citations:ubm-1 creatorFlag']);
  });

  it('R-V1 : un null est un bloquant, une fois, sans son problème de schéma', () => {
    expect(resume({ citations: [{ ...CITATION, quote: null }] })).toEqual(['R-V1 citations:ubm-1 quote']);
  });

  it('REDIR : une redirection depuis une œuvre publiée est bloquante ; une cible sans page est signalée', () => {
    const r = regles({ redirections: [{ de: 'a', vers: 'b' }] });
    expect(r.bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ}`)).toEqual(['REDIR a de']);
    expect(r.signalements).toEqual([{ regle: 'redirection-cible-non-publiee', entite: 'a', detail: 'vers b, qui n’a pas de page (404)' }]);
    expect(regles({ redirections: [{ de: 'b', vers: 'a' }] })).toMatchObject({ bloquants: [], signalements: [] });
  });

  it('le rapport est trié : table, clé, règle, champ, message ; signalements par règle, entité, détail', () => {
    const b = [{ regle: 'B', message: 'm' }, { regle: 'A', table: 'oeuvres' as const, cle: 'b', message: 'm' }, { regle: 'A', table: 'oeuvres' as const, cle: 'a', message: 'n' }, { regle: 'A', table: 'oeuvres' as const, cle: 'a', champ: 'x', message: 'm' }];
    expect(trierBloquants(b).map((x) => `${x.table ?? ''}${x.cle ?? ''}${x.champ ?? ''}${x.message}`)).toEqual(['m', 'oeuvresan', 'oeuvresaxm', 'oeuvresbm']);
    expect(trierSignalements([{ regle: 'b', entite: 'a', detail: '' }, { regle: 'a', entite: 'b', detail: '2' }, { regle: 'a', entite: 'b', detail: '1' }]).map((s) => s.regle + s.detail))
      .toEqual(['a1', 'a2', 'b']);
  });
});
