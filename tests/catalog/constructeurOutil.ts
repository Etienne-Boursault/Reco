/**
 * L'outil `scripts/construire-publication.ts` lancé dans le processus des
 * tests (`principal`, pour la couverture et l'injection des pannes), sur le
 * petit corpus de `catalogueFixture.ts` écrit dans un dossier temporaire.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { Morceaux } from './catalogueFixture.ts';
import { corpusFixture, dossierTemporaire, E1, E2, ecrireCorpus, item, mention, optionsFixture, reco, SOURCE } from './catalogueFixture.ts';
import { principal } from '../../scripts/construire-publication.ts';
import type { Dependances } from '../../scripts/construire-publication.ts';

export const E3 = 'ep-3';

export interface Lancement {
  code: number;
  out: string;
  err: string;
}

/** Lance l'outil sans `RECO_ARBITRAGES` (le petit corpus n'a aucun lien du lot 5). */
export function lancer(args: string[], dep: Dependances = {}): Lancement {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...m: unknown[]) => void out.push(m.join(' ')));
  const erreur = vi.spyOn(console, 'error').mockImplementation((...m: unknown[]) => void err.push(m.join(' ')));
  try {
    return { code: principal(args, { env: {}, ...dep }), out: out.join('\n'), err: err.join('\n') };
  } finally {
    log.mockRestore();
    erreur.mockRestore();
  }
}

/** Un corpus sur le disque, ses vignettes et sa référence, et les options communes. */
export function surDisque(m: Morceaux = {}): { racine: string; contenu: string; communes: string[] } {
  const o = optionsFixture();
  const contenu = ecrireCorpus(corpusFixture(m));
  return { racine: dossierTemporaire(), contenu, communes: ['--contenu', contenu, '--source', SOURCE, '--vignettes', o.vignettes, '--reference', o.reference, '--creator-flags', o.creatorFlags] };
}

/** Le corpus de base, plus un troisième épisode, sa reco, sa mention et son œuvre neuve. */
export const avecE3 = (): Morceaux => {
  const c = corpusFixture();
  return {
    episodes: [...c.episodes.map((e) => e.donnees as Record<string, unknown>), { guid: E3, sourceId: SOURCE, title: 'Épisode 3', date: '2021-03-01' }],
    items: [item('a'), item('b'), item('c')],
    recos: [...c.recos.map((e) => e.donnees as Record<string, unknown>), reco('ubm-4', 'Œuvre c', E3)],
    mentions: [...c.mentions.map((e) => e.donnees as Record<string, unknown>), mention('ubm-4', 'c', E3)],
  };
};

/** Écrit un fichier JSON dans `dossier` ; rend son chemin. */
export function fichier(dossier: string, nom: string, valeur: unknown): string {
  const p = join(dossier, nom);
  writeFileSync(p, typeof valeur === 'string' || Buffer.isBuffer(valeur) ? valeur : JSON.stringify(valeur));
  return p;
}

export const etatPublie = (dossier: string, finalises: string[] = []): string => fichier(dossier, 'etat.json', { retires: [], dejaPublies: [E1, E2], finalises });

/** Une première publication du corpus de base, dans `<racine>/premiere` : son export sert de départ. */
export function premiere(racine: string, communes: string[]): string {
  const sortie = join(racine, 'premiere');
  const r = lancer([...communes, '--sortie', sortie, '--complet', 'premiere', '--amorcage']);
  if (r.code !== 0) throw new Error(`première publication refusée : ${r.err}`);
  return join(sortie, 'export.gz');
}

/** L'arbre d'un dossier : chaque fichier et le SHA-256 de ses octets. */
export function arbre(dossier: string): Record<string, string> {
  const r: Record<string, string> = {};
  const parcourir = (d: string, prefixe: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) parcourir(p, `${prefixe}${n}/`);
      else r[`${prefixe}${n}`] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  if (existsSync(dossier)) parcourir(dossier, '');
  return r;
}
