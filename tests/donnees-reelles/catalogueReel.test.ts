/**
 * Le catalogue public sur le VRAI corpus (PR-03b), en lecture seule, joué par
 * `npm run controle:donnees` (PR sans données, tranche 6b). Les décisions du
 * lot 5 (`RECO_ARBITRAGES`, PR03-D28) sont exigées : sans elles ces cas
 * échouent, aucun n'est sauté. Le premier cas vérifie, lui, que le catalogue
 * n'est jamais construit sans les décisions.
 *
 * PR03-Q1, option A : un gel sur une citation publique est bloquant. Sur le
 * corpus d'aujourd'hui il n'y en a plus : les 4 ordres de types ne gèlent plus
 * (PRIMP-D4, 24/11/2026) et les 4 créateurs suspects ont quitté les fiches à la
 * source (PR Reco #212, corpus de la V1 à a2899360, 26/11/2026). Le corpus se
 * construit donc tel quel ; le refus se vérifie sur une copie où un créateur
 * est remis sur sa fiche.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { construireCatalogue, construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import type { OptionsCatalogue, ResultatCatalogue } from '../../src/lib/catalog/catalogue.ts';
import { octetsExport, TABLES } from '../../src/lib/catalog/empreinte.ts';
import type { Corpus } from '../../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { stable } from '../../src/lib/catalog/modele.ts';
import { estOeuvrePublique, etatAmorcage, oeuvresPubliques } from '../../src/lib/catalog/publication.ts';
import { reglesPublication } from '../../src/lib/catalog/reglesPublication.ts';
import { cheminsNull } from '../../src/lib/catalog/valeurs.ts';
import { decisionsDuLot5, normaliserCommeLesPages } from '../../src/lib/catalog/vuePages.ts';
import { remettreCreateur } from '../catalog/corpusSansGels.ts';
import { racineDesDonnees } from './racine.ts';

const chemin = (relatif: string): string => join(racineDesDonnees(), relatif);
const CONTENU = chemin('src/content');
const SOURCE = 'un-bon-moment';
const options = (decisions = decisionsDuLot5(process.env)): OptionsCatalogue => ({
  source: SOURCE, vignettes: chemin('public/vignettes'), reference: chemin('tools/data/divergences-connues.json'),
  creatorFlags: chemin('tools/data/creator-flags.json'), decisionsLiens: decisions, variablePosee: true,
});
const corpus: Corpus = lireCorpus(CONTENU);
const guids = corpus.episodes.map((e) => e.donnees?.guid).filter((g): g is string => typeof g === 'string');
const AMORCAGE = etatAmorcage(guids);
let memo: ResultatCatalogue | undefined;
const amorcage = (): ResultatCatalogue => (memo ??= construireCatalogue(CONTENU, AMORCAGE, options()));

/** La colonne « Jamais publiés » de PR03-D7, écrite ici en dur. */
const JAMAIS: Record<string, string[]> = {
  sources: ['siteColorAccent', 'recoPrefix', 'extractionAnchorPatterns', 'youtubeTitleSuffixPatterns', 'spotifyShowId', 'transcriptDefaultSource', 'avoidBrands', 'schemaVersion', 'lang'],
  episodes: ['audioUrl', 'audioDuration', 'youtubeUnavailable', 'guestsParsed', 'guestsExcluded', 'transcriptStatus', 'transcriptModel', 'transcriptSource', 'matchSuspect', 'matchSuspectReasons', 'matchSuspectAuditedAt'],
  oeuvres: ['aliases', 'enrichedAt', 'enrichmentSuspect', 'recommendedBy', 'links', 'customLinks', 'watchProviders', 'schemaVersion'],
  citations: ['extractionHistory', 'agentReview', 'linksRejected', 'sourceRef', 'title', 'creator', 'types', 'year', 'externalIds', 'links'],
  liens: ['title', 'creator', 'types'],
  redirections: ['title'],
};

describe('PR03-D28 : sans les décisions du lot 5', () => {
  it('le corpus réel est refusé, et le message nomme la variable (test sans condition)', () => {
    const r = construireCatalogueDepuisCorpus(corpus, AMORCAGE, { ...options(new Map()), variablePosee: false });
    expect(r.catalogue).toBeUndefined();
    expect(r.bloquants.some((b) => b.regle === 'vue' && /RECO_ARBITRAGES n.est pas posée/.test(b.message))).toBe(true);
  });
});

describe('le corpus réel, avec les décisions du lot 5', () => {
  it('PR03-Q1, option A : le corpus tel quel n’a plus aucun gel (créateurs retirés à la source, types décidés) : aucun bloquant, catalogue construit', () => {
    expect(amorcage().bloquants).toEqual([]);
    expect(amorcage().catalogue).toBeDefined();
  });

  it('PR03-Q1, option A : un créateur remis sur la fiche de ubm-0294 (la carte ne l’a pas) fait redevenir bloquant le gel de cette citation, et refuse le catalogue', () => {
    const dossier = mkdtempSync(join(tmpdir(), 'catalogue-gel-'));
    try {
      const r = construireCatalogue(remettreCreateur(CONTENU, dossier, 'ubm-0294', 'TF1'), AMORCAGE, options());
      expect(r.bloquants.map((b) => `${b.regle} ${b.cle} ${b.champ}`)).toContain('gel-en-attente ubm-0294 creator');
      expect(r.catalogue).toBeUndefined();
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it('PUB-1 : à l’amorçage, tous les épisodes de la source sont publics', () => {
    const deLaSource = corpus.episodes.filter((e) => e.donnees?.sourceId === SOURCE).length;
    expect(amorcage().comptes.episodes).toBe(deLaSource);
    console.log(`[PR-03b] lignes du corpus réel : ${JSON.stringify(amorcage().comptes)}`);
  });

  it('R-V1, CHAMP-INTERDIT, COPIE-INTERDITE : aucun null, aucun champ de la colonne « Jamais publiés »', () => {
    for (const table of TABLES) {
      for (const l of amorcage().lignes[table]) {
        expect(cheminsNull(l)).toEqual([]);
        for (const champ of JAMAIS[table]) expect(l, `${table} ${champ}`).not.toHaveProperty(champ);
      }
    }
  });

  it('FMT : chaque clé de chaque table est vérifiée, autant que de lignes, et toutes passent', () => {
    const r = reglesPublication(amorcage().lignes, SOURCE);
    expect(r.bloquants).toEqual([]);
    expect(r.comptes.cles).toBe(TABLES.reduce((n, t) => n + amorcage().lignes[t].length, 0));
  });

  it('PUB-2 : un vrai épisode retiré emporte sa ligne, ses citations, et les œuvres sans autre citation publique', () => {
    const base = amorcage().lignes;
    const g = guids.find((x) => base.citations.filter((c) => c.episodeGuid === x).length >= 3) as string;
    const r = construireCatalogueDepuisCorpus(corpus, { ...AMORCAGE, retires: new Set([g]) }, options());
    expect(r.lignes.episodes.map((e) => e.guid)).not.toContain(g);
    expect(r.lignes.citations.filter((c) => c.episodeGuid === g)).toEqual([]);
    const ailleurs = new Set(base.citations.filter((c) => c.episodeGuid !== g).map((c) => c.itemId));
    expect(r.lignes.oeuvres.map((o) => o.id)).toEqual(base.oeuvres.map((o) => o.id).filter((id) => ailleurs.has(id)));
    const restantes = new Set(r.lignes.oeuvres.map((o) => o.id));
    expect(r.lignes.liens).toEqual(base.liens.filter((l) => restantes.has(l.oeuvreId as string)));
    expect(r.lignes.oeuvres.length).toBeLessThan(base.oeuvres.length);
  });

  it('déterminisme et ordre inversé (I17) : mêmes octets d’export, même rapport', () => {
    const inverse: Corpus = {
      ...corpus, sources: [...corpus.sources].reverse(), episodes: [...corpus.episodes].reverse(), recos: [...corpus.recos].reverse(),
      items: [...corpus.items].reverse(), mentions: [...corpus.mentions].reverse(),
      redirections: Object.fromEntries(Object.entries(corpus.redirections).reverse()),
    };
    const r = construireCatalogueDepuisCorpus(inverse, AMORCAGE, options());
    expect(octetsExport(r.lignes).equals(octetsExport(amorcage().lignes))).toBe(true);
    expect({ b: r.bloquants, s: r.signalements, c: r.comptes }).toEqual({ b: amorcage().bloquants, s: amorcage().signalements, c: amorcage().comptes });
    const deux = construireCatalogue(CONTENU, AMORCAGE, options());
    expect(octetsExport(deux.lignes).equals(octetsExport(amorcage().lignes))).toBe(true);
  });

  it('F2 : stable et canonique rendent le même texte pour chaque ligne', () => {
    for (const t of TABLES) for (const l of amorcage().lignes[t]) expect(stable(l)).toBe(canonique(l));
  });
});

describe('F2 : oeuvresPubliques et estOeuvrePublique disent la même chose, œuvre par œuvre', () => {
  it('sur le modèle du corpus réel, à l’amorçage', () => {
    const n = normaliserCommeLesPages(corpus, new Map());
    const citations = [...n.modele.citations.values()];
    const ensemble = oeuvresPubliques(citations, AMORCAGE);
    const une = [...n.modele.oeuvres.keys()].filter((id) => estOeuvrePublique({ id }, citations, AMORCAGE));
    expect([...ensemble].sort()).toEqual(une.sort());
    expect(ensemble.size).toBeGreaterThan(1000);
  });
});
