/**
 * Le lot 2 (`src/lib/catalog/lotC2.ts`) et son outil (`scripts/lot-valeurs.ts
 * --lot 2`) sur un petit corpus : la valeur présente écrite chez le
 * propriétaire et sur les miroirs, SCHÉMA A, le créateur suspect, R-L7 avec
 * les verdicts de la passe Chrome, le rejeu, et les refus.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { calculerLot2, HORS_V1, lireVerdicts, refuseeParLaV1 } from '../../src/lib/catalog/lotC2.ts';
import { ligneCsv, serialiser } from '../../src/lib/catalog/lotControles.ts';
import { nettoyer } from './lotFixture.ts';

const NETFLIX = 'https://www.netflix.com/search?q=Vice';
const NETFLIX2 = 'https://www.netflix.com/search?q=Vice%202018';
const CANAL = 'https://www.canalplus.com/recherche?query=Vice';
const MUBI = 'https://mubi.com/fr/films?q=Vice';
const DIRECT = 'https://www.netflix.com/title/80000001';

const mention = (id: string, itemId: string, plus: Json = {}): Json => ({ id, status: 'validated', itemId, sourceRef: { episodeGuid: 'e1', sourceId: 's' }, ...plus });
const reco = (id: string, plus: Json): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', types: ['film'], ...plus });

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  'items/s/a.json': { id: 'a', title: 'Vice', types: ['film'], creator: 'Adam McKay' },
  'items/s/b.json': { id: 'b', title: 'Sunderland', types: ['serie'], creator: 'Netflix' },
  'recos/s/1.json': reco('ubm-1', {
    title: 'Vice', year: 2018, recommendedBy: 'Kyan', timestamp: '00:12:30',
    externalIds: { tmdb: '429197', tmdbType: 'movie', deezer: 'https://www.deezer.com/album/1' },
    // Deux recherches qui mènent au même lien direct ; un diffuseur sans libellé, que R-L7 ne lit pas.
    watchProviders: [
      { label: 'Netflix', url: NETFLIX }, { label: 'Netflix', url: NETFLIX2 }, { label: 'Canal VOD', url: CANAL }, { label: 'MUBI', url: MUBI },
      'pas un diffuseur', { url: CANAL },
    ],
  }),
  // Un titre qui diffère est un C3 du lot 4 : le lot 2 ne l'écrit pas.
  'recos/s/2.json': reco('ubm-2', { title: 'Sunderland Till I Die', types: ['serie'], watchProviders: ['pas un diffuseur'] }),
  // Une reco en brouillon ne fait pas foi : rien n'en est recopié.
  'recos/s/3.json': reco('ubm-3', { status: 'draft', title: 'Vice', creator: 'Autre' }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'a'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'b'),
  'mentions/s/ubm-3.json': mention('ubm-3', 'a'),
};

function enMemoire(fichiers: Record<string, Json> = FICHIERS): Corpus {
  const entrees = (c: string) => Object.entries(fichiers).filter(([k]) => k.startsWith(`${c}/`)).map(([chemin, d]) => ({ chemin, donnees: structuredClone(d) }));
  return { sources: [], episodes: entrees('episodes'), recos: entrees('recos'), items: entrees('items'), mentions: entrees('mentions'), redirections: {} };
}

const CSV = [
  ligneCsv(['adresse', 'plateformes', 'oeuvres', 'titre', 'verdict', 'adresse_directe', 'constat']),
  ligneCsv([NETFLIX, 'Netflix', 'a', 'Vice', 'remplace', DIRECT, 'bon titre']),
  ligneCsv([NETFLIX2, 'Netflix', 'a', 'Vice', 'remplace', DIRECT, 'bon titre']),
  ligneCsv([CANAL, 'Canal VOD', 'a', 'Vice', 'absent', '', 'absent du catalogue']),
  ligneCsv([MUBI, 'MUBI', 'a', 'Vice', 'sans-compte', '', 'abonnement absent']),
].join('\n') + '\n';

const appliquer = (corpus: Corpus, apres: ReadonlyMap<string, Json>): Corpus => {
  const remplacer = (es: Corpus['recos']) => es.map((e) => (apres.has(e.chemin) ? { ...e, donnees: apres.get(e.chemin) } : e));
  return { ...corpus, recos: remplacer(corpus.recos), items: remplacer(corpus.items), mentions: remplacer(corpus.mentions) };
};

describe('calculerLot2', () => {
  const { verdicts, problemes } = lireVerdicts(CSV);
  const corpus = enMemoire();
  const lot = calculerLot2(corpus, verdicts);
  const apres = (chemin: string) => lot.apres.get(chemin)!;

  it('écrit la valeur présente chez le propriétaire, tmdb en entier sur la fiche', () => {
    expect(problemes).toEqual([]);
    const a = apres('items/s/a.json');
    expect(a.year).toBe(2018);
    expect(a.externalIds).toEqual({ tmdb: 429197, tmdbType: 'movie' });
  });

  it('écrit sur la mention ce que la reco portait seule, le minutage dans sourceRef, et sur la reco (le miroir) ce que la fiche portait seule', () => {
    const m = apres('mentions/s/ubm-1.json');
    expect(m.recommendedBy).toBe('Kyan');
    expect(m.sourceRef).toEqual({ episodeGuid: 'e1', sourceId: 's', timestamp: '00:12:30' });
    expect(m.timestamp).toBeUndefined();
    const r = apres('recos/s/1.json');
    expect(r.creator).toBe('Adam McKay');
    expect(r.externalIds).toEqual({ tmdb: '429197', tmdbType: 'movie', deezer: 'https://www.deezer.com/album/1' });
    expect(lot.apres.has('recos/s/3.json')).toBe(false);
  });

  it('SCHÉMA A : deezer reste en V2 seule, rien n’est écrit sur la fiche ; un créateur suspect n’est pas recopié', () => {
    expect(HORS_V1.has('externalIds.deezer')).toBe(true);
    expect(lot.horsV1).toEqual([{ entite: 'a', champ: 'externalIds.deezer' }]);
    expect(lot.nonAppliques).toEqual([expect.objectContaining({ entite: 'b', champ: 'creator' })]);
    expect(lot.apres.has('recos/s/2.json')).toBe(false);
    expect(lot.apres.has('items/s/b.json')).toBe(false);
  });

  it('R-L7 : la fiche reçoit le lien direct, une seule fois ; sur la reco, la recherche est remplacée, l’absente retirée, la sans-compte gardée', () => {
    expect(apres('items/s/a.json').watchProviders).toEqual([{ name: 'Netflix', url: DIRECT }]);
    expect(apres('recos/s/1.json').watchProviders).toEqual([
      { label: 'Netflix', url: DIRECT }, { label: 'Netflix', url: DIRECT }, { label: 'MUBI', url: MUBI }, 'pas un diffuseur', { url: CANAL },
    ]);
    expect(lot.diffuseursSansVerdict).toBe(0);
    expect(lot.verdictsSansDiffuseur).toEqual([]);
    expect(lot.changements.filter((c) => c.champ.startsWith('watchProviders'))).toHaveLength(4);
  });

  it('liste les pages qui changent : la fiche, et la carte par ses champs affichés', () => {
    expect(lot.pages).toEqual({ fiches: ['a'], cartes: ['ubm-1'] });
  });

  it('refuse un verdict qu’aucune carte publique ne porte', () => {
    const egare = lireVerdicts(`${CSV}${ligneCsv(['https://www.netflix.com/search?q=Autre', 'Netflix', 'a', 'Vice', 'absent', '', ''])}\n`).verdicts;
    expect(calculerLot2(enMemoire(), egare).verdictsSansDiffuseur).toEqual(['https://www.netflix.com/search?q=Autre']);
  });

  it('rejoué sur le corpus écrit, ne trouve plus rien à changer', () => {
    expect(calculerLot2(appliquer(corpus, lot.apres), verdicts).changements).toEqual([]);
  });

  it('sans verdict, ne publie aucun diffuseur et compte ceux qui restent à vérifier', () => {
    const sans = calculerLot2(enMemoire());
    expect(sans.diffuseursSansVerdict).toBe(4);
    expect(sans.apres.get('items/s/a.json')?.watchProviders).toBeUndefined();
  });

  it('signale un verdict lu pour une adresse qu’une autre œuvre publique porte', () => {
    const autre = lireVerdicts(CSV.replace(`${NETFLIX},Netflix,a,`, `${NETFLIX},Netflix,z,`)).verdicts;
    expect(calculerLot2(enMemoire(), autre).verdictsAmbigus).toEqual([{ adresse: NETFLIX, oeuvre: 'a' }]);
  });

  it('refuse une année que le schéma des œuvres de la V1 rejetterait', () => {
    const f = structuredClone(FICHIERS);
    (f['recos/s/1.json'] as Json).year = 1700;
    expect(calculerLot2(enMemoire(f), verdicts).horsSchema).toEqual([{ fichier: 'items/s/a.json', champ: 'year', valeur: 1700 }]);
  });

  it('suit le schéma des œuvres de la V1, champ par champ, et refuse une clé qu’il n’a pas', () => {
    const o = (champ: string, v: unknown) => refuseeParLaV1('oeuvre', champ, v);
    expect([o('year', 2018), o('year', 2101), o('year', 2018.5)]).toEqual([false, true, true]);
    expect([o('externalIds.tmdb', 429197), o('externalIds.tmdb', '429197')]).toEqual([false, true]);
    expect([o('externalIds.tmdbType', 'tv'), o('externalIds.tmdbType', 'film')]).toEqual([false, true]);
    expect([o('externalIds.isbn', '978'), o('externalIds.isbn', 978), o('externalIds.website', 'https://x.fr/')]).toEqual([false, true, true]);
    expect([o('aliases', ['Ego']), o('aliases', 'Ego'), o('aliases', [1])]).toEqual([false, true, true]);
    expect([o('creator', 'Adam McKay'), o('creator', 5), o('title', 'Vice')]).toEqual([false, true, true]);
  });

  it('suit le schéma des mentions de la V1, champ par champ', () => {
    const m = (champ: string, v: unknown) => refuseeParLaV1('citation', champ, v);
    expect([m('timestamp', '00:12:30'), m('timestamp', '12:30'), m('timestamp', 5)]).toEqual([false, true, true]);
    expect([m('transcriptSource', 'acast'), m('transcriptSource', 'whisper')]).toEqual([false, true]);
    expect([m('extractors', ['opus']), m('extractors', 'opus')]).toEqual([false, true]);
    expect([m('quote', 'Bien vu'), m('quote', 5), m('recommendedBy', 'Kyan'), m('guestWork', true), m('externalIds.tmdb', 1)]).toEqual([false, true, false, true, true]);
  });
});

describe('lireVerdicts', () => {
  it('rend les problèmes de forme : colonnes, doublon, verdict inconnu, remplacement sans adresse, ligne sans œuvre', () => {
    expect(lireVerdicts('').problemes).toEqual(['fichier des diffuseurs vide']);
    expect(lireVerdicts('a,b\n').problemes).toEqual(['colonnes attendues : adresse, oeuvres, verdict, adresse_directe']);
    const t = [
      ligneCsv(['adresse', 'oeuvres', 'verdict', 'adresse_directe']),
      ligneCsv(['u1', 'a', 'peut-être', '']), ligneCsv(['u2', 'a', 'remplace', '']), ligneCsv(['u3', '', 'absent', '']),
      ligneCsv(['u4', 'a; b', 'absent', '']), ligneCsv(['u4 ', 'a', 'absent', '']), ligneCsv(['u5']),
      ligneCsv(['u6', 'a', 'remplace', 'vod.arte.tv/detail/x']), ligneCsv(['u7', 'a', 'remplace', 'https://www.netflix.com/search?q=x']),
    ].join('\n');
    const lu = lireVerdicts(t);
    expect(lu.problemes).toEqual([
      'verdict inconnu « peut-être » : u1', 'remplacée sans adresse directe valable : u2 → «  »', 'sans œuvre : u3', 'en double : u4', 'verdict inconnu «  » : u5',
      'remplacée sans adresse directe valable : u6 → « vod.arte.tv/detail/x »', 'remplacée sans adresse directe valable : u7 → « https://www.netflix.com/search?q=x »',
    ]);
    expect([...lu.verdicts.get('u4')!.oeuvres]).toEqual(['a', 'b']);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

/** Le premier niveau trié, les objets imbriqués tels quels : `externalIds` de `ubm-1` ne l'est pas (`deezer` en dernier). */
const trierLeHaut = (d: Json): Json => Object.fromEntries(Object.keys(d).sort().map((k) => [k, d[k]]));
const enOrdre = (ks: string[]): boolean => ks.every((k, i) => i === 0 || ks[i - 1]! < k);

function surDisque(trier = false): { racine: string; contenu: string; sortie: string; diffuseurs: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot2-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(FICHIERS)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(trier ? trierLeHaut(d) : d, { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  }
  const diffuseurs = join(racine, 'passe.csv');
  writeFileSync(diffuseurs, CSV);
  return { racine, contenu: join(racine, 'content'), sortie: join(racine, 'sortie'), diffuseurs };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '2', '--sortie', sortie, ...args], { encoding: 'utf8' });

describe('scripts/lot-valeurs.ts --lot 2', () => {
  it('simule par défaut : rapports écrits, corpus intact', () => {
    const { contenu, sortie, diffuseurs } = surDisque();
    const avant = readFileSync(join(contenu, 'items/s/a.json'), 'utf8');
    const r = lancer(contenu, sortie, '--diffuseurs', diffuseurs);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Lot 2 (simulation)');
    expect(r.stdout).toContain('Gardés en V2 seule (SCHÉMA A) : 1 · non appliqués : 1 · diffuseurs sans verdict : 0');
    expect(r.stdout).toContain('Pages qui changent : 1 fiche(s) d’œuvre, 1 carte(s)');
    expect(JSON.parse(readFileSync(join(sortie, 'lot2-rapport.json'), 'utf8')).pages).toEqual({ fiches: ['a'], cartes: ['ubm-1'] });
    expect(readdirSync(sortie).sort()).toEqual(['lot2-arbitrage.json', 'lot2-rapport.json']);
    expect(readFileSync(join(contenu, 'items/s/a.json'), 'utf8')).toBe(avant);
  });

  it('refuse --apply sans la passe Chrome, et --verifie, qui ne sert qu’au lot 1', () => {
    const { contenu, sortie } = surDisque();
    const sans = lancer(contenu, sortie, '--apply');
    expect(sans.status).toBe(1);
    expect(sans.stderr).toContain('--diffuseurs <csv> est exigé');
    expect(lancer(contenu, sortie, '--verifie', 'x.csv').status).toBe(2);
  });

  it('applique dans le format de chaque fichier, relit, et le rejeu ne trouve plus rien', () => {
    const { contenu, sortie, diffuseurs } = surDisque();
    const r = lancer(contenu, sortie, '--apply', '--diffuseurs', diffuseurs);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('relus différents : 0 ; rejeu : 0 changement(s)');
    const fiche = readFileSync(join(contenu, 'items/s/a.json'), 'utf8');
    expect(fiche).toContain('\r\n  "year": 2018');
    expect(JSON.parse(fiche).watchProviders).toEqual([{ name: 'Netflix', url: DIRECT }]);
  });

  it('range les clés neuves à leur place dans un objet trié, et laisse dans son ordre celui qui ne l’est pas', () => {
    const { contenu, sortie, diffuseurs } = surDisque(true);
    const r = lancer(contenu, sortie, '--apply', '--diffuseurs', diffuseurs);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('relus différents : 0 ; rejeu : 0 changement(s)');
    const fiche = JSON.parse(readFileSync(join(contenu, 'items/s/a.json'), 'utf8')) as Json;
    const carte = JSON.parse(readFileSync(join(contenu, 'recos/s/1.json'), 'utf8')) as Json;
    expect(Object.keys(fiche)).toEqual(['creator', 'externalIds', 'id', 'title', 'types', 'watchProviders', 'year']);
    expect(Object.keys(carte).includes('creator') && enOrdre(Object.keys(carte))).toBe(true);
    expect(Object.keys(carte.externalIds as Json)).toEqual(['tmdb', 'tmdbType', 'deezer']);
  });
});
