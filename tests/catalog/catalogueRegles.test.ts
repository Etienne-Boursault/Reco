/**
 * Les règles bloquantes du catalogue qui portent sur le corpus (PR-03b) : les
 * chemins manquants (PR03-D21), les fichiers illisibles et les doublons
 * (PR03-D19), la référence datée (PR03-D23), les règles d'`analyser` gardées
 * (PR03-D24), l'ordre des fichiers (I17, § 16 N1), les gels (PR03-Q1, option
 * A), les collections vides (§ 16 m1), la source absente (M12) et REDIR.
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { construireCatalogue, construireCatalogueDepuisCorpus, REGLES_ANALYSER, trierAnalyse } from '../../src/lib/catalog/catalogue.ts';
import type { Corpus, Entree } from '../../src/lib/catalog/invariants.ts';
import { octetsExport } from '../../src/lib/catalog/empreinte.ts';
import { corpusFixture, E1, E2, ecrireCorpus, episode, etatDe, item, mention, nettoyerDossiers, optionsFixture, reco, SOURCE } from './catalogueFixture.ts';

afterAll(nettoyerDossiers);

// M5 : si `nomVignette` levait un jour sur une ligne que le schéma accepte, le catalogue rend un bloquant.
vi.mock('../../src/utils/vignettes.ts', async (importOriginal) => {
  const vrai = await importOriginal<typeof import('../../src/utils/vignettes.ts')>();
  return {
    ...vrai,
    nomVignette: (e: { imageUrl?: string; youtubeUrl?: string }, t: 'mq' | 'hq') => {
      if (e.imageUrl?.includes('piege') === true || e.youtubeUrl?.includes('piege') === true) throw new Error('piège');
      return vrai.nomVignette(e, t);
    },
  };
});

// Revue 1, point 13 : une panne de `comparerReference` n'est pas une référence illisible ; elle remonte (F4).
vi.mock('../../src/lib/catalog/reference.ts', async (importOriginal) => {
  const vrai = await importOriginal<typeof import('../../src/lib/catalog/reference.ts')>();
  return {
    ...vrai,
    comparerReference: (ecarts: Parameters<typeof vrai.comparerReference>[0], reference: Parameters<typeof vrai.comparerReference>[1]) => {
      if (reference.some((e) => e.id === 'panne')) throw new Error('panne du cliquet');
      return vrai.comparerReference(ecarts, reference);
    },
  };
});

const construire = (c: Corpus, o = optionsFixture()) => construireCatalogueDepuisCorpus(c, etatDe(), o);
const regles = (r: { bloquants: { regle: string; cle?: string }[] }) => r.bloquants.map((b) => `${b.regle} ${b.cle ?? ''}`.trim());

describe('PR03-D21 : aucune source manquante en silence', () => {
  it('le corpus écrit en fichiers donne les mêmes lignes que le corpus en mémoire', () => {
    const o = optionsFixture();
    const r = construireCatalogue(ecrireCorpus(corpusFixture()), etatDe(), o);
    expect(r.bloquants).toEqual([]);
    expect(octetsExport(r.lignes).equals(octetsExport(construire(corpusFixture(), o).lignes))).toBe(true);
  });

  it('un dossier de collection absent, les redirections absentes, les vignettes absentes, une collection remplacée par un fichier', () => {
    const cas: [string, (racine: string) => void, string][] = [
      ['mentions absent', (r) => rmSync(join(r, 'mentions'), { recursive: true }), 'mentions'],
      ['redirections absentes', (r) => rmSync(join(r, 'redirections-oeuvres.json')), 'redirections-oeuvres.json'],
      ['recos en fichier', (r) => { rmSync(join(r, 'recos'), { recursive: true }); writeFileSync(join(r, 'recos'), '{}'); }, 'recos'],
    ];
    for (const [nom, casser, chemin] of cas) {
      const racine = ecrireCorpus(corpusFixture());
      casser(racine);
      const r = construireCatalogue(racine, etatDe(), optionsFixture());
      expect(r.bloquants.map((b) => `${b.regle} ${b.cle}`), nom).toEqual([`source-manquante ${join(racine, chemin)}`]);
      expect(r.catalogue, nom).toBeUndefined();
      expect(r.comptes.citations, nom).toBe(0);
    }
    const o = optionsFixture();
    rmSync(o.vignettes, { recursive: true });
    expect(regles(construireCatalogue(ecrireCorpus(corpusFixture()), etatDe(), o))).toEqual([`source-manquante ${o.vignettes}`]);
  });
});

describe('PR03-D19 : un fichier illisible, un identifiant en double', () => {
  it('trois fichiers illisibles dans deux collections : trois bloquants, un par fichier, une fois chacun (M1, M2, F8)', () => {
    const c = corpusFixture();
    c.items.push({ chemin: 'items/x.json', erreur: 'JSON cassé' }, { chemin: 'items/y.json', erreur: 'JSON cassé' });
    c.mentions.push({ chemin: 'mentions/z.json', erreur: 'JSON cassé' });
    const r = construire(c);
    expect(regles(r)).toEqual(['lecture items/x.json', 'lecture items/y.json', 'lecture mentions/z.json']);
    expect(r.catalogue).toBeUndefined();
  });

  it('un identifiant en double : un bloquant de doublon, et le fichier écarté nommé au rapport', () => {
    const c = corpusFixture();
    c.items.push({ chemin: 'items/zz.json', donnees: item('a', { title: 'Autre' }) });
    const r = construire(c);
    expect(regles(r)).toEqual(['doublon a']);
    expect(r.signalements).toContainEqual({ regle: 'doublon', entite: 'a', detail: 'items : items/zz.json porte un identifiant déjà lu' });
  });

  it('I17 et § 16 N1 : les deux ordres des fichiers donnent les mêmes lignes et le même rapport', () => {
    const premier: Entree = { chemin: 'items/a1.json', donnees: item('a') };
    const second: Entree = { chemin: 'items/a2.json', donnees: item('a', { title: 'Autre' }) };
    const o = optionsFixture();
    const r1 = construire({ ...corpusFixture(), items: [premier, second, ...corpusFixture().items.slice(1)] }, o);
    const r2 = construire({ ...corpusFixture(), items: [...corpusFixture().items.slice(1), second, premier] }, o);
    expect(r2.signalements).toEqual(r1.signalements);
    expect(r2.bloquants).toEqual(r1.bloquants);
    expect(octetsExport(r2.lignes).equals(octetsExport(r1.lignes))).toBe(true);
  });
});

describe('PR03-D23 : la référence datée des écarts', () => {
  const avecReference = (ecarts: unknown[] | string) => {
    const o = optionsFixture();
    writeFileSync(o.reference, typeof ecarts === 'string' ? ecarts : JSON.stringify({ schemaVersion: 1, date: '2026-11-16', ecarts }));
    return o;
  };
  const corpusAvecEcart = () => corpusFixture({ items: [item('a', { year: 2001 }), item('b')] });

  it('un écart nouveau est bloquant ; présent dans la référence, il ne l’est plus', () => {
    expect(construire(corpusAvecEcart()).bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ}`)).toEqual(['ecart-nouveau ubm-1 year', 'ecart-nouveau ubm-3 year']);
    const ref = [{ id: 'ubm-1', champ: 'year', classe: 'C2' }, { id: 'ubm-3', champ: 'year', classe: 'C2' }];
    expect(construire(corpusAvecEcart(), avecReference(ref)).bloquants).toEqual([]);
  });

  it('un écart disparu est seulement signalé ; une référence illisible est bloquante', () => {
    const r = construire(corpusFixture(), avecReference([{ id: 'ubm-9', champ: 'year', classe: 'C2' }]));
    expect(r.bloquants).toEqual([]);
    expect(r.signalements).toContainEqual({ regle: 'ecart-disparu', entite: 'ubm-9', detail: 'year (C2) : à retirer de la référence' });
    const o = avecReference('{ pas du json');
    expect(regles(construire(corpusFixture(), o))).toEqual([`reference ${o.reference}`]);
    expect(regles(construire(corpusFixture(), avecReference('{"schemaVersion":2}')))[0]).toMatch(/^reference /);
  });

  it('revue 1, point 13 : seule la lecture de la référence est un « référence illisible » ; une panne du cliquet remonte', () => {
    expect(() => construire(corpusFixture(), avecReference([{ id: 'panne', champ: 'year', classe: 'C2' }]))).toThrow('panne du cliquet');
  });
});

describe('PR03-D24 : les règles d’analyser gardées pour une publication', () => {
  it('la table : six gardées, une remplacée par REDIR, cinq vraies par construction, une bloquante sur une entité publiée (PR03-D37)', () => {
    const par = (sorte: string) => Object.keys(REGLES_ANALYSER).filter((r) => REGLES_ANALYSER[r] === sorte).sort();
    expect(par('gardee')).toEqual(['doublon', 'format-identifiant', 'lecture', 'redirection-chaine', 'redirection-format', 'sans-id']);
    expect(par('remplacee')).toEqual(['redirection-source-vivante-avec-page']);
    expect(par('par-construction')).toEqual(['brouillon-public', 'mention-episode-absent', 'mention-oeuvre-absente', 'reco-episode-absent', 'recommendedBy-sur-oeuvre']);
    expect(par('publiee')).toEqual(['type-champ']);
  });

  it('une règle qu’elle ne connaît pas reste bloquante (F4) ; un avertissement devient un signalement', () => {
    const t = trierAnalyse({
      bloquants: [
        { regle: 'nouvelle', message: 'm', ids: ['x'] }, { regle: 'brouillon-public', message: 'b', ids: ['y'] },
        { regle: 'lecture', message: 'redirections illisibles', ids: [] }, { regle: 'type-champ', message: 't', ids: [] },
      ],
      avertissements: [{ regle: 'oeuvre-sans-mention', message: 'w', ids: ['z'] }],
    });
    expect(t.bloquants).toEqual([{ regle: 'nouvelle', cle: 'x', message: 'm (règle d’analyser inconnue du constructeur : bloquante)' }, { regle: 'lecture', message: 'redirections illisibles' }]);
    expect(t.signalements.map((s) => `${s.regle} ${s.entite}`)).toEqual(['brouillon-public y', 'type-champ ', 'oeuvre-sans-mention z']);
  });

  it('PR03-D37 : type-champ d’analyser est bloquante sur une citation ou une œuvre publiée, signalée ailleurs', () => {
    const ids = ['mentions:ubm-1.guestWork', 'recos:ubm-1.title', 'items:a.year', 'items:c.year', 'mentions:ubm-9.quote'];
    const t = trierAnalyse({ bloquants: [{ regle: 'type-champ', message: 't', ids }], avertissements: [] }, { citations: new Set(['ubm-1']), oeuvres: new Set(['a']) });
    expect(t.bloquants.map((b) => `${b.table}:${b.cle} ${b.champ}`)).toEqual(['citations:ubm-1 guestWork', 'citations:ubm-1 title', 'oeuvres:a year']);
    expect(t.signalements.map((s) => s.entite)).toEqual(['items:c.year', 'mentions:ubm-9.quote']);
  });

  it('sur le corpus : les gardées bloquent, les autres sont signalées', () => {
    const cas: [string, Corpus, string[]][] = [
      ['brouillon', corpusFixture({ mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2), mention('ubm-4', 'b', E2, { status: 'draft' })] }), []],
      ['format', corpusFixture({ items: [item('a'), item('b'), item('C D')] }), ['format-identifiant C D']],
      ['type-champ', corpusFixture({ items: [item('a'), item('b'), item('c', { year: 'deux mille' })] }), []],
      ['redirection-format', corpusFixture({ redirections: { '/un/oeuvre/x': 'ailleurs' } }), ['redirection-format /un/oeuvre/x']],
      ['redirection-chaine', corpusFixture({ redirections: { '/un/oeuvre/x': '/un/oeuvre/y', '/un/oeuvre/y': '/un/oeuvre/a' } }), ['redirection-chaine x']],
      ['recommendedBy', corpusFixture({ items: [item('a'), item('b'), item('c', { recommendedBy: 'K' })] }), []],
      ['mention sans œuvre', corpusFixture({ mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2), mention('ubm-5', 'zz', E2, { status: 'discarded' })] }), []],
    ];
    for (const [nom, c, attendus] of cas) {
      const r = construire(c);
      expect(regles(r), nom).toEqual(attendus);
      if (attendus.length === 0) expect(r.signalements.length, nom).toBeGreaterThan(0);
    }
  });

  it('REDIR remplace redirection-source-vivante-avec-page : depuis une œuvre publique, bloquant ; une autre source, ignorée', () => {
    const r = construire(corpusFixture({ redirections: { '/un/oeuvre/b': '/un/oeuvre/a', '/deux/oeuvre/x': '/deux/oeuvre/y' } }));
    expect(regles(r)).toEqual(['REDIR b']);
    expect(r.signalements.map((s) => s.regle)).toContain('redirection-source-vivante-avec-page');
    expect(r.lignes.redirections).toEqual([{ de: 'b', vers: 'a' }]);
    const autre = construire(corpusFixture({ redirections: { '/un/oeuvre/x': '/deux/oeuvre/a' } }));
    expect(autre.bloquants.map((b) => b.message)).toEqual(['redirection vers une autre source (/deux/oeuvre/a)']);
    const sansPage = construire(corpusFixture({ redirections: { '/un/oeuvre/x': '/un/oeuvre/morte' } }));
    expect(sansPage.bloquants).toEqual([]);
    expect(sansPage.signalements.map((s) => s.regle)).toContain('redirection-cible-non-publiee');
  });
});

describe('PR03-Q1 (option A), § 16 m1, M12', () => {
  it('un gel sur une citation publique est bloquant, avec les champs gelés', () => {
    const c = corpusFixture({ items: [item('a'), item('b', { creator: 'Netflix' })] });
    const gels = construire(c).bloquants.filter((b) => b.regle === 'gel-en-attente');
    expect(gels.map((b) => `${b.cle} ${b.champ}`)).toEqual(['ubm-2 creator']);
  });

  it('sans départ, une collection vide parmi épisodes, œuvres, mentions et recos est bloquante ; avec un départ, non', () => {
    const c = corpusFixture({ recos: [], mentions: [] });
    expect(regles(construire(c))).toEqual(['collection-vide mentions', 'collection-vide recos']);
    expect(construireCatalogueDepuisCorpus(c, etatDe(), optionsFixture({ avecDepart: true })).bloquants).toEqual([]);
    expect(construireCatalogueDepuisCorpus(c, etatDe(), optionsFixture({ avecDepart: true })).lignes.citations).toEqual([]);
  });

  it('une source absente du corpus est bloquante, jamais un catalogue vide', () => {
    const r = construireCatalogueDepuisCorpus(corpusFixture(), etatDe(), optionsFixture({ source: 'deux' }));
    expect(regles(r)).toEqual(['source-absente deux']);
    expect(r.catalogue).toBeUndefined();
    expect(construire(corpusFixture({ sources: [] })).bloquants.map((b) => b.regle)).toEqual(['source-absente']);
  });

  it('une reco validée hors du public d’une autre source ne bloque pas ce catalogue', () => {
    const autre = mention('ubm-4', 'b', E1, { status: 'draft', sourceRef: { sourceId: 'deux', episodeGuid: E1 } });
    const c = corpusFixture({ recos: [...corpusFixture().recos.map((e) => e.donnees as Record<string, unknown>), reco('ubm-4', 'Œuvre b', E1)] });
    c.mentions.push({ chemin: 'mentions/ubm-4.json', donnees: autre });
    expect(regles(construire(c))).toEqual([]);
  });

  it('M5 : nomVignette qui lèverait sur une ligne valide donne un bloquant VIGN, jamais une exception', () => {
    const c = corpusFixture({ episodes: [episode(E1, { youtubeUrl: undefined, imageUrl: 'https://piege.example/e.png' }), episode(E2)] });
    const vign = (x: Corpus) => construire(x).bloquants.filter((b) => b.regle === 'VIGN').map((b) => `${b.cle} ${b.champ} ${b.message}`);
    expect(vign(c), 'un seul bloquant pour les deux tailles (revue 1, point 5)').toEqual([`${E1} imageUrl nom de vignette impossible : piège`]);
    const yt = corpusFixture({ episodes: [episode(E1, { youtubeUrl: 'https://www.youtube.com/watch?v=piege' }), episode(E2)] });
    expect(vign(yt), 'le champ qui fait lever est nommé').toEqual([`${E1} youtubeUrl nom de vignette impossible : piège`]);
  });

  it('un épisode d’une autre source n’est pas publié ; sa citation y renvoie : clé étrangère bloquante', () => {
    const c = corpusFixture({ episodes: [episode(E1), episode(E2, { sourceId: 'deux' })] });
    const r = construire(c);
    expect(r.lignes.episodes.map((e) => e.guid)).toEqual([E1]);
    expect(regles(r)).toEqual(['CLE-ETRANGERE ubm-3']);
    expect(reco('ubm-9', 'x', E1).sourceId).toBe(SOURCE);
  });
});

describe('Le site ne charge pas le constructeur', () => {
  it('aucun fichier de src/pages, src/components ni src/layouts n’importe catalogue, schemaPublication ni reglesPublication', () => {
    const fichiers = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(join(d, e.name)) : [join(d, e.name)]));
    const racine = new URL('../../src/', import.meta.url);
    const touches = ['pages', 'components', 'layouts'].flatMap((d) => fichiers(join(racine.pathname.replace(/^\/(\w:)/, '$1'), d)))
      .filter((f) => /catalog\/(catalogue|schemaPublication|reglesPublication)(\.ts)?['"]/.test(readFileSync(f, 'utf8')));
    expect(touches).toEqual([]);
  });
});
