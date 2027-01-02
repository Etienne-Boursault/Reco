/**
 * Les règles des liens, d'une seule source pour les deux langages (O2-6, plan
 * 2c, C11) : les constantes viennent de `regles-liens.json`, que lisent le TS
 * et `tools/liens_regles.py`, et les cas de `tests/fixtures/liens/cas.json`
 * sont joués ici et par `tests/test_liens_cas.py`. L'attendu d'un cas est le
 * comportement du TS ; un écart à la documentation y est noté (`ecart`), pas
 * corrigé (plan 2c § 8).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { adressesDuCorpus, compacter, fideliteDuCorpus, formaterFidelite, ligneFidelite } from '../../src/lib/catalog/fideliteLiens.ts';
import type { Corpus } from '../../src/lib/catalog/invariants.ts';
import { adresseLisible, canoniserUrl } from '../../src/lib/catalog/liens.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { DEFAUTS_LIEN, ETHIQUES_LIEN, fusionnerLiens, KINDS_LIEN, lireLien, ouRegarderDabord } from '../../src/lib/catalog/liensOeuvre.ts';
import { cleSure } from '../../src/lib/catalog/liensCommuns.ts';
import {
  ALIAS_PLATEFORMES, cleAdresse, estRecherche, formeFixe, libelleRegle, libelleValide, natureDeAdresse, NATURES_ADRESSE, plateforme,
  poigneeDesLiens, respecteRegleLibelle,
} from '../../src/lib/catalog/plateforme.ts';
import type { ContexteAdresse } from '../../src/lib/catalog/plateforme.ts';
import { nettoyer, nouveauJournal } from '../../src/lib/catalog/valeurs.ts';
import regles from '../../src/lib/catalog/regles-liens.json' with { type: 'json' };
import cas from '../fixtures/liens/cas.json' with { type: 'json' };
import fidelite from '../fixtures/liens/fidelite.json' with { type: 'json' };
import { construire } from './oeuvreEnMemoire.ts';
import type { OeuvreEnMemoire } from './oeuvreEnMemoire.ts';
import { adressesFautives } from './surLeCorpus.ts';

describe('C11 : regles-liens.json est la seule source des constantes des liens', () => {
  it('le TS exporte les objets mêmes du JSON, pas une copie', () => {
    expect(ALIAS_PLATEFORMES).toBe(regles.aliasPlateformes);
    expect(KINDS_LIEN).toBe(regles.kinds);
    expect(ETHIQUES_LIEN).toBe(regles.ethiques);
    expect(DEFAUTS_LIEN).toBe(regles.defautsLien);
  });
  it('les natures d’adresse sont celles du JSON, dans son ordre, leur motif compilé tel quel', () => {
    expect(NATURES_ADRESSE.map((r) => ({ ...r, chemin: r.chemin.source }))).toEqual(
      regles.naturesAdresse.map((r) => ({ ...r, chemin: new RegExp(r.chemin).source })),
    );
  });
});

// --- Le fichier de cas commun (plan 2c § 4), joué aussi par tests/test_liens_cas.py ---------

/** `undefined` du TS vaut `null` dans le fichier ; une valeur passe par JSON pour se comparer. */
const j = (v: unknown): unknown => JSON.parse(JSON.stringify(v === undefined ? null : v));
const CHAMPS_FUSION = ['liens', 'formesEquivalentes', 'formesReecrites', 'libellesReecrits', 'doublons', 'illisibles',
  'attributsIllisibles', 'retraits', 'contradictions', 'attributsDivergents', 'libellesDivergents', 'ouRegarderAvances',
  'rejetes', 'rejetsIllisibles', 'formesFixesEcartees'] as const;
/** Plan 2c-3, § 6.1 : un attendu de `fusionner` sans ces champs les a vides (même règle que pytest). */
const DEFAUTS_FUSION = { rejetes: [], rejetsIllisibles: 0, formesFixesEcartees: [] };

type Cas = { nom: string; entree: any; contexte?: ContexteAdresse; attendu: unknown; ecart?: { regle: string; decision: string } };

/**
 * Plan 2c-3, § 7.1 : une petite œuvre (sa fiche, ses mentions, ses cartes) passe
 * par la construction (`normaliser`, avec la forme fixe, comme le site) ; on lit
 * la fusion qu'elle a faite. Une œuvre sans carte prise n'en a pas (`null`). En
 * plus, la fiche du modèle doit être la liste réunie, ou la fiche telle qu'elle
 * est quand la réunion attend une décision (D27).
 */
function joueurFusionOeuvre(e: OeuvreEnMemoire): unknown {
  const { resultat, fusion: f, liensDuModele, ficheLue } = construire(e);
  expect(liensDuModele).toEqual(f === undefined || f.enAttente ? ficheLue : f.fusion.liens);
  return {
    cartesPrises: f?.cartes ?? [], youtubeChannelId: f === undefined ? null : (resultat.modele.oeuvres.get(String(e.fiche.id))?.externalIds?.youtubeChannelId ?? null),
    liens: f?.fusion.liens ?? null, enAttente: f?.enAttente ?? false, liensDeLaFiche: liensDuModele,
  };
}
const JOUEURS: Record<string, (c: Cas) => unknown> = {
  adresses: (c) => {
    const u = adresseLisible(c.entree);
    return u === null ? undefined : { hote: u.hostname, chemin: u.pathname, requete: u.search };
  },
  plateforme: (c) => plateforme(c.entree),
  estRecherche: (c) => estRecherche(c.entree),
  cleAdresse: (c) => cleAdresse(c.entree, c.contexte),
  canoniser: (c) => canoniserUrl(c.entree),
  formeFixe: (c) => formeFixe(c.entree, c.contexte),
  libelle: ({ entree: e }) => ({
    valide: libelleValide(e.libelle, e.url, e.table) ?? null, regle: libelleRegle(e.libelle, e.url, e.table), respecte: respecteRegleLibelle(e.libelle),
  }),
  nature: ({ entree: e }) => natureDeAdresse(e.url, e.nom),
  poignee: (c) => poigneeDesLiens(c.entree),
  lireLien: (c) => {
    const r = lireLien(c.entree);
    return { lien: r.lien ?? null, attributsIllisibles: r.attributsIllisibles };
  },
  ouRegarderDabord: (c) => ouRegarderDabord(c.entree),
  fusionner: ({ entree: e }) => {
    const r = fusionnerLiens(e.oeuvre, e.listes, e.options);
    return Object.fromEntries(CHAMPS_FUSION.map((k) => [k, r[k]]));
  },
  cleSure: (c) => cleSure(c.entree, c.contexte),
  nettoyer: (c) => nettoyer(c.entree, 'cas', nouveauJournal()),
  fusionOeuvre: (c) => joueurFusionOeuvre(c.entree),
};
const { description: _description, ...sections } = cas as Record<string, unknown>;

describe('le fichier de cas commun (O2-6)', () => {
  it('a une section par règle portée, et chaque section un joueur', () => {
    expect(Object.keys(sections)).toEqual(Object.keys(JOUEURS));
  });
  it('a des cas de la forme {nom, entree, contexte?, attendu, ecart?}, aux noms uniques par section', () => {
    for (const [s, liste] of Object.entries(sections) as [string, Cas[]][]) {
      expect(new Set(liste.map((c) => c.nom)).size, s).toBe(liste.length);
      for (const c of liste) {
        expect(Object.keys(c).filter((k) => !['nom', 'entree', 'contexte', 'attendu', 'ecart'].includes(k)), `${s} : ${c.nom}`).toEqual([]);
        if (c.ecart !== undefined) expect(Object.keys(c.ecart).sort(), `${s} : ${c.nom}`).toEqual(['decision', 'regle']);
        // Seules les clés et la forme fixe lisent un contexte : ailleurs, il serait ignoré sans bruit.
        if (c.contexte !== undefined) expect(['cleAdresse', 'formeFixe', 'cleSure'], `${s} : ${c.nom}`).toContain(s);
      }
    }
  });
  for (const [s, liste] of Object.entries(sections) as [string, Cas[]][]) {
    describe(s, () => {
      it.each(liste.map((c) => [c.nom, c] as const))('%s', (_nom, c) => {
        expect(j(JOUEURS[s](structuredClone(c)))).toEqual(s === 'fusionner' ? { ...DEFAUTS_FUSION, ...(c.attendu as object) } : c.attendu);
      });
    });
  }
});

// --- La fidélité sur le corpus (plan 2c § 8) ------------------------------------------------

describe('la fidélité sur le corpus (plan 2c § 8)', () => {
  const deezer = 'https://www.deezer.com/fr/artist/1?utm_source=x';
  const corpus = {
    sources: [{ chemin: 's', donnees: { rssUrl: 'https://flux.example/rss' } }],
    episodes: [],
    recos: [{ chemin: 'r', donnees: { links: [{ url: deezer, label: 'Deezer' }, { url: deezer, label: 'Page' }, { url: 3 }], externalIds: { watchPage: 'https://www.themoviedb.org/movie/12-nemo/watch' } } }],
    items: [{ chemin: 'i', donnees: { watchProviders: [{ name: 'Netflix', url: 'https://www.netflix.com/search?q=x' }], customLinks: [[{ url: 'pas une url' }]] } }],
    mentions: [{ chemin: 'm', erreur: 'illisible' }],
    redirections: {},
  } as unknown as Corpus;
  it('relève chaque adresse de toutes les collections, avec ses libellés (label ou name), et la page watchPage', () => {
    expect(fideliteDuCorpus(corpus).map((l) => [l.url, l.libelles])).toEqual([
      ['https://www.deezer.com/fr/artist/1?utm_source=x', [['Deezer', 'Deezer — page artiste'], ['Page', 'Page']]],
      ['https://www.netflix.com/search?q=x', [['Netflix', 'Netflix']]],
      ['https://www.themoviedb.org/movie/12-nemo/watch', []],
      ['pas une url', []],
    ]);
  });
  it('dit pour une adresse sa plateforme, sa recherche, ses formes et ses natures', () => {
    expect(ligneFidelite(deezer, [])).toEqual({
      url: deezer, plateforme: 'deezer.com', estRecherche: false, canoniser: 'https://www.deezer.com/artist/1',
      cleAdresse: 'https://www.deezer.com/artist/1', formeFixe: 'https://www.deezer.com/artist/1', cleSure: 'https://www.deezer.com/artist/1',
      natures: { Deezer: 'page artiste' }, libelles: [],
    });
    expect(ligneFidelite('pas une url', ['x'])).toEqual({
      url: 'pas une url', plateforme: null, estRecherche: false, canoniser: 'pas une url', cleAdresse: 'pas une url', formeFixe: 'pas une url',
      cleSure: '\u0000pas une url', natures: {}, libelles: [['x', 'x']],
    });
    expect(compacter(ligneFidelite('pas une url', []))).toEqual({ url: 'pas une url', plateforme: null, cleSure: '\u0000pas une url' });
    expect(ligneFidelite('', []).cleSure).toBeNull();
  });
  it('s’écrit une ligne par adresse, et se relit', () => {
    const texte = formaterFidelite(fideliteDuCorpus(corpus), 'abc');
    expect(texte.split('\n')).toHaveLength(4 + 4 + 2 + 1); // en-tête, adresses, fermeture, fin de ligne
    expect(JSON.parse(texte)).toMatchObject({ commit: 'abc', adresses: fideliteDuCorpus(corpus).map(compacter) });
    expect(JSON.parse(texte).adresses[1]).toEqual({ url: 'https://www.netflix.com/search?q=x', plateforme: 'netflix.com', estRecherche: true, libelles: [['Netflix', 'Netflix']] });
  });
  it('la fixture écrite par scripts/fidelite-liens.ts dit encore ce que fait le TS, ligne pour ligne', () => {
    // Fixture écrite sur le corpus d'exemple ; les milliers d'adresses réelles sont jugées par `controle:donnees`.
    expect(fidelite.adresses).toHaveLength(2);
    const differentes = fidelite.adresses.filter((l) => JSON.stringify(compacter(ligneFidelite(l.url, (l.libelles ?? []).map(([x]) => x)))) !== JSON.stringify(l));
    expect(differentes.map((l) => l.url)).toEqual([]);
  });
  // Revue 1 de 2c-1 : la promesse « chaque adresse du corpus » (decisions.md, OUTILS2) ne tient que si la
  // fixture suit le corpus. Un rouge à chaque import de contenu qui apporte une adresse ou un libellé neuf est voulu.
  it('C6 : relève les adresses illisibles et les url de links qui ne sont pas du texte', () => {
    expect(adressesFautives(corpus)).toEqual(['pas une url', 'r.links[2]']);
  });
  it('la fixture couvre chaque adresse du corpus actuel, et chaque libellé qu’elle porte', () => {
    const connus = new Map(fidelite.adresses.map((l) => [l.url, new Set((l.libelles ?? []).map(([x]) => x))]));
    const lu = lireCorpus(fileURLToPath(new URL('../fixtures/corpus-exemple', import.meta.url)));
    const corpus = adressesDuCorpus(lu);
    const manquantes = [...corpus.keys()].filter((url) => !connus.has(url));
    const libelles = [...corpus].flatMap(([url, ls]) => [...ls].filter((l) => connus.has(url) && !connus.get(url)!.has(l)).map((l) => `${url} « ${l} »`));
    const message = (n: number, quoi: string, exemples: string[]): string =>
      `${n} ${quoi} du corpus absent(s) de tests/fixtures/liens/fidelite.json, par exemple ${exemples.slice(0, 5).join(', ')} : `
      + 'relancer node scripts/fidelite-liens.ts, relire la fixture, puis pytest tests/test_liens_cas.py';
    expect(manquantes.length, message(manquantes.length, 'adresse(s)', manquantes)).toBe(0);
    expect(libelles.length, message(libelles.length, 'libellé(s)', libelles)).toBe(0);
    const fautives = adressesFautives(lu);
    expect(fautives.length, `${fautives.length} adresse(s) illisible(s) ou url non textuelle(s) dans le corpus, par exemple `
      + `${fautives.slice(0, 5).join(', ')} : corriger la donnée, la fixture n’y peut rien`).toBe(0);
  });
});
