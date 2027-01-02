/**
 * L'outil du constructeur, de bout en bout, sur le corpus d'exemple (PR-03c) :
 * il n'écrit que dans des dossiers temporaires. PR sans données, tranche 6a
 * (31/12/2026) : le vrai corpus quitte Git. Les refus se jouent sur une copie
 * retouchée du corpus d'exemple.
 *
 * PR03-D28 : sans `RECO_ARBITRAGES`, un corpus dont des liens restent à
 * trancher est refusé. PR03-Q1, option A : un gel sur une citation publique est
 * bloquant.
 */
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import { empreinte, octetsExport, TABLES } from '../../src/lib/catalog/empreinte.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { appliquer, calculerLot } from '../../src/lib/catalog/lot.ts';
import { stable } from '../../src/lib/catalog/modele.ts';
import { estOeuvrePublique, etatAmorcage, oeuvresPubliques } from '../../src/lib/catalog/publication.ts';
import { normaliserCommeLesPages } from '../../src/lib/catalog/vuePages.ts';
import { lancer } from './constructeurOutil.ts';

const fixtures = (r: string): string => fileURLToPath(new URL(`../fixtures/${r}`, import.meta.url));
const CONTENU = fixtures('corpus-exemple');
const VIGNETTES = fixtures('vignettes-exemple');
const REFERENCE = fixtures('corpus-exemple/divergences-connues.json');
/** La liste inventée du corpus d'exemple : ces essais ne dépendent pas de la vraie (PR-SIGNALEMENTS). */
const SIGNALEMENTS = fixtures('corpus-exemple/creator-flags.json');
const SOURCE = 'veillees-du-phare';
const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
const temporaire = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'constructeur-exemple-'));
  dossiers.push(d);
  return d;
};
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const premiere = (contenu: string, sortie: string) =>
  lancer(['--contenu', contenu, '--source', SOURCE, '--vignettes', VIGNETTES, '--reference', REFERENCE, '--creator-flags', SIGNALEMENTS,
    '--sortie', sortie, '--complet', 'premiere', '--amorcage']);

/** Une copie du corpus d'exemple, des fichiers réécrits par `retouches` (chemin sous le corpus → champs changés). */
function copie(retouches: Record<string, Record<string, unknown>>): string {
  const contenu = join(temporaire(), 'content');
  cpSync(CONTENU, contenu, { recursive: true });
  for (const [f, champs] of Object.entries(retouches)) {
    const p = join(contenu, f);
    writeFileSync(p, JSON.stringify({ ...(JSON.parse(readFileSync(p, 'utf8')) as object), ...champs }));
  }
  return contenu;
}

describe('les refus de l’outil', () => {
  it('PR03-D28 : sans les décisions du lot 5, des liens à trancher sont refusés, et le message nomme la variable', () => {
    const lien = { label: 'Voir', url: 'https://videos.example.org/marees' };
    const contenu = copie({
      [`recos/${SOURCE}/0001.json`]: { links: [{ ...lien, kind: 'streaming' }] },
      [`recos/${SOURCE}/0016.json`]: { links: [{ ...lien, kind: 'social' }] },
    });
    const r = premiere(contenu, join(temporaire(), 's'));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/✗ vue — liens à trancher \(lot 5\) sur film-marees : .*RECO_ARBITRAGES n’est pas posée/);
  });

  it('PR03-Q1 : --complet premiere --amorcage, un créateur qui diffère sur la carte vdp-0003, est refusé par ce gel', () => {
    const r = premiere(copie({ [`recos/${SOURCE}/0003.json`]: { creator: 'Autre Plume' } }), join(temporaire(), 's'));
    expect(r.code).toBe(1);
    expect(r.err).toContain('  ✗ gel-en-attente citations vdp-0003 creator');
  });
});

describe('le corpus d’exemple tel quel', () => {
  it('code 0, deux constructions identiques octet pour octet, une ligne d’épisode par fichier de la source', () => {
    const d = temporaire();
    for (const n of ['a', 'b']) expect(premiere(CONTENU, join(d, n)).code).toBe(0);
    for (const f of ['export.gz', 'complet.json', 'complet.lotSha256']) expect(sha(join(d, 'b', f))).toBe(sha(join(d, 'a', f)));
    const rapport = JSON.parse(readFileSync(join(d, 'a', 'rapport.json'), 'utf8')) as { comptes: Record<string, number> };
    // Le nombre d'épisodes se lit dans la source (un fichier par épisode), jamais recopié du code testé (F6).
    expect(rapport.comptes).toMatchObject({ sources: 1, episodes: readdirSync(join(CONTENU, 'episodes', SOURCE)).length });
  });

  it('un lot d’épisode : le départ sans l’épisode, plus le lot, redonne l’arrivée (même empreinte)', () => {
    const corpus = lireCorpus(CONTENU);
    const guids = corpus.episodes.map((e) => e.donnees?.guid).filter((g): g is string => typeof g === 'string');
    const options = { source: SOURCE, vignettes: VIGNETTES, reference: REFERENCE, creatorFlags: SIGNALEMENTS, decisionsLiens: new Map(), variablePosee: false };
    // `veillee-03` porte les deux seules citations de « Ressac à minuit » et de « Brisants » : le lot les apporte.
    const ajoute = 'veillee-03';
    const autres = guids.filter((g) => g !== ajoute);
    const etat = { ...etatAmorcage(autres), finalises: new Set([ajoute]) };
    const depart = construireCatalogueDepuisCorpus(corpus, etatAmorcage(autres), options).lignes;
    const arrivee = construireCatalogueDepuisCorpus(corpus, etat, options).lignes;
    const r = calculerLot({ depart, arrivee, etat, evenements: [], base: { numero: 1, empreinte: empreinte(depart) }, source: SOURCE });
    expect(r.bloquants).toEqual([]);
    expect(r.corps?.resume.retraits).toBe(0);
    expect(arrivee.citations.length - depart.citations.length).toBe(2);
    expect(empreinte(appliquer(depart, r.corps?.changements ?? []))).toBe(empreinte(arrivee));
  });
});

/**
 * PR sans données, tranche 6c (31/12/2026) : ce que seul le contrôle des vraies
 * données (`tests/donnees-reelles/catalogueReel.test.ts`) vérifiait encore.
 */
describe('le corpus d’exemple : ordre, forme stable, sélection', () => {
  const corpus = lireCorpus(CONTENU);
  const guids = corpus.episodes.map((e) => e.donnees?.guid).filter((g): g is string => typeof g === 'string');
  const options = { source: SOURCE, vignettes: VIGNETTES, reference: REFERENCE, creatorFlags: SIGNALEMENTS, decisionsLiens: new Map(), variablePosee: false };

  it('I17 : chaque collection et les redirections lues à l’envers, mêmes octets d’export, même rapport', () => {
    // Un doublon rend l'ordre de lecture visible : le premier chemin l'emporte, quel que soit cet ordre.
    const [m] = corpus.mentions;
    const double = { ...m, chemin: `${m.chemin}~`, donnees: { ...m.donnees, quote: 'Un autre extrait.' } };
    const lu = { ...corpus, mentions: [...corpus.mentions, double] };
    const inverse = {
      ...lu, sources: [...lu.sources].reverse(), episodes: [...lu.episodes].reverse(), recos: [...lu.recos].reverse(),
      items: [...lu.items].reverse(), mentions: [...lu.mentions].reverse(),
      redirections: Object.fromEntries(Object.entries(lu.redirections).reverse()),
    };
    const droit = construireCatalogueDepuisCorpus(lu, etatAmorcage(guids), options);
    const envers = construireCatalogueDepuisCorpus(inverse, etatAmorcage(guids), options);
    expect(droit.comptes.citations).toBe(17);
    expect(octetsExport(envers.lignes).equals(octetsExport(droit.lignes))).toBe(true);
    expect([envers.bloquants, envers.signalements, envers.comptes]).toEqual([droit.bloquants, droit.signalements, droit.comptes]);
  });

  it('F2 : stable et canonique rendent le même texte pour chaque ligne des six tables', () => {
    const { lignes } = construireCatalogueDepuisCorpus(corpus, etatAmorcage(guids), options);
    for (const table of TABLES) {
      expect(lignes[table].length, table).toBeGreaterThan(0);
      for (const l of lignes[table]) expect(stable(l)).toBe(canonique(l));
    }
  });

  it('F2 : oeuvresPubliques et estOeuvrePublique disent la même chose, œuvre par œuvre, un épisode retiré', () => {
    const { modele } = normaliserCommeLesPages(corpus, new Map());
    const citations = [...modele.citations.values()];
    // Sur 16 fiches, restent hors du public : l'article en brouillon, et les deux œuvres que seul `veillee-03` cite.
    const etat = { ...etatAmorcage(guids), retires: new Set(['veillee-03']) };
    const ensemble = [...oeuvresPubliques(citations, etat)].sort();
    expect([...modele.oeuvres.keys()].filter((id) => estOeuvrePublique({ id }, citations, etat)).sort()).toEqual(ensemble);
    expect(ensemble).toHaveLength(13);
  });
});
