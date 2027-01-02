/**
 * Un petit corpus en mémoire, sans aucun bloquant, pour les tests du
 * catalogue public (PR-03b) : une source, deux épisodes, deux œuvres, trois
 * citations, une redirection ; et les dossiers que lit le constructeur (les
 * vignettes, la référence datée), dans un dossier temporaire.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OptionsCatalogue } from '../../src/lib/catalog/catalogue.ts';
import type { Corpus, Entree, Json } from '../../src/lib/catalog/invariants.ts';
import type { EtatPublication } from '../../src/lib/catalog/publication.ts';

export const SOURCE = 'un';
export const E1 = 'ep-1';
export const E2 = 'ep-2';
/** L'identifiant YouTube d'un épisode : 11 caractères, comme le veut `FORMAT_NOM_VIGNETTE` (PR10-D1). */
export const idYoutube = (guid: string): string => guid.padEnd(11, '_');
/** Une image PNG de huit octets d'en-tête et deux de données. */
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
/** Son SHA-256, calculé une fois hors du code testé (`sha256sum`). */
export const SHA_PNG = 'b7c23e74a00c13aa5dd34e3ec6f1999483a340aeebc4f054fad4c98bc66d3e35';

const dossiers: string[] = [];
export function nettoyerDossiers(): void {
  for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true });
}
export function dossierTemporaire(): string {
  const d = mkdtempSync(join(tmpdir(), 'catalogue-'));
  dossiers.push(d);
  return d;
}

export const source = (plus: Json = {}): Json => ({
  id: SOURCE, title: 'Un', theme: { fontBody: 'Reco Body', colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00' } },
  recoPrefix: 'ubm', ...plus,
});
export const episode = (guid: string, plus: Json = {}): Json => ({
  guid, sourceId: SOURCE, title: `Épisode ${guid}`, date: '2021-02-14', youtubeUrl: `https://www.youtube.com/watch?v=${idYoutube(guid)}`,
  transcriptStatus: 'auto', guests: [], ...plus,
});
export const item = (id: string, plus: Json = {}): Json => ({ id, title: `Œuvre ${id}`, types: ['film'], schemaVersion: 1, ...plus });
export const reco = (id: string, itemTitre: string, guid: string, plus: Json = {}): Json => ({
  id, sourceId: SOURCE, episodeGuid: guid, title: itemTitre, types: ['film'], status: 'validated', kind: 'reco', ...plus,
});
export const mention = (id: string, itemId: string, guid: string, plus: Json = {}): Json => ({
  id, itemId, status: 'validated', kind: 'reco', sourceRef: { sourceId: SOURCE, episodeGuid: guid }, ...plus,
});

const entrees = (dossier: string, ds: Json[], cle = 'id'): Entree[] => ds.map((d) => ({ chemin: `${dossier}/${String(d[cle])}.json`, donnees: d }));

export interface Morceaux {
  sources?: Json[];
  episodes?: Json[];
  items?: Json[];
  recos?: Json[];
  mentions?: Json[];
  redirections?: Record<string, unknown>;
}

/** Le corpus de base, dont chaque collection peut être remplacée. */
export function corpusFixture(m: Morceaux = {}): Corpus {
  return {
    sources: entrees('sources', m.sources ?? [source()]),
    episodes: entrees('episodes', m.episodes ?? [episode(E1), episode(E2)], 'guid'),
    items: entrees('items', m.items ?? [item('a'), item('b')]),
    recos: entrees('recos', m.recos ?? [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2)]),
    mentions: entrees('mentions', m.mentions ?? [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2)]),
    redirections: m.redirections ?? { [`/${SOURCE}/oeuvre/vieille`]: `/${SOURCE}/oeuvre/a` },
  };
}

const CAS_SIGNALEMENTS = fileURLToPath(new URL('../fixtures/creator-flags-cas.json', import.meta.url));
/** Le fichier des créateurs signalés des essais : l'exemple de la table commune, deux personnes inventées. */
export const SIGNALEMENTS = JSON.stringify((JSON.parse(readFileSync(CAS_SIGNALEMENTS, 'utf8')) as { exemple: unknown }).exemple);

/** Les options, avec un dossier de vignettes (celle de E1 en `mq`), une référence sans écart et les signalements des essais. */
export function optionsFixture(plus: Partial<OptionsCatalogue> = {}): OptionsCatalogue {
  const d = dossierTemporaire();
  mkdirSync(join(d, 'vignettes'));
  writeFileSync(join(d, 'vignettes', `yt-${idYoutube(E1)}-mq.jpg`), PNG);
  writeFileSync(join(d, 'reference.json'), JSON.stringify({ schemaVersion: 1, date: '2026-11-16', ecarts: [] }));
  writeFileSync(join(d, 'creator-flags.json'), SIGNALEMENTS);
  return {
    source: SOURCE, vignettes: join(d, 'vignettes'), reference: join(d, 'reference.json'), creatorFlags: join(d, 'creator-flags.json'),
    decisionsLiens: new Map(), variablePosee: false, ...plus,
  };
}

export const etatDe = (e: Partial<Record<keyof EtatPublication, string[]>> = {}): EtatPublication => ({
  retires: new Set(e.retires ?? []), dejaPublies: new Set(e.dejaPublies ?? [E1, E2]), finalises: new Set(e.finalises ?? []),
});

/** Écrit le corpus en fichiers, pour `construireCatalogue` (le chemin par dossier). */
export function ecrireCorpus(c: Corpus): string {
  const racine = join(dossierTemporaire(), 'content');
  for (const col of ['sources', 'episodes', 'recos', 'items', 'mentions'] as const) {
    mkdirSync(join(racine, col, SOURCE), { recursive: true });
    for (const e of c[col]) writeFileSync(join(racine, col, SOURCE, e.chemin.split('/').pop() as string), JSON.stringify(e.donnees));
  }
  writeFileSync(join(racine, 'redirections-oeuvres.json'), JSON.stringify(c.redirections));
  return racine;
}
