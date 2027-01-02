/**
 * Ce que les lots de `lot-valeurs.ts` partagent : le type des options et les
 * gardes sur les chemins (leur lecture reste dans `lot-valeurs.ts`), la lecture
 * du fichier de décisions, la réécriture fidèle et atomique des fichiers, la
 * relecture, le fichier d'arbitrage, le rapport et le refus.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Corpus, Json } from '../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import { canonique, formatDe, reecritureFidele, serialiser } from '../src/lib/catalog/lotControles.ts';
import type { Changement } from '../src/lib/catalog/lotLiens.ts';

export interface Options {
  contenu: string;
  lot: string;
  sortie: string;
  appliquer: boolean;
  verifie?: string;
  diffuseurs?: string;
  decisions?: string;
}

/** `enfant` est-il `parent` ou à l'intérieur ? (`..x` est un nom de dossier, pas une remontée.) */
export function estDans(parent: string, enfant: string): boolean {
  const r = relative(parent, enfant);
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}

/** La racine du dépôt Git qui contient `dossier` : le premier parent qui porte un `.git`. */
export function racineGit(dossier: string): string | undefined {
  for (let d = dossier; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d;
    if (dirname(d) === d) return undefined;
  }
}

/** Écrit un fichier par un fichier temporaire voisin, renommé ensuite : jamais à moitié écrit. */
function ecrireAtomique(chemin: string, contenu: string): void {
  const temporaire = `${chemin}.lot-${process.pid}.tmp`;
  writeFileSync(temporaire, contenu, 'utf8');
  renameSync(temporaire, chemin);
}

export const compter = (cs: Changement[], cle: (c: Changement) => string): Record<string, number> =>
  cs.reduce<Record<string, number>>((a, c) => ((a[cle(c)] = (a[cle(c)] ?? 0) + 1), a), {});

export function avecApres(corpus: Corpus, apres: ReadonlyMap<string, Json>): Corpus {
  const remplacer = (es: Corpus['recos']) => es.map((e) => (apres.has(e.chemin) ? { ...e, donnees: apres.get(e.chemin) } : e));
  return { ...corpus, recos: remplacer(corpus.recos), items: remplacer(corpus.items), mentions: remplacer(corpus.mentions) };
}

/** Lit les fichiers qui changent ; rend `undefined`, après le message, si l'un ne se réécrirait pas à l'identique. */
export function textesFideles(o: Options, apres: ReadonlyMap<string, Json>): Map<string, string> | undefined {
  const textes = new Map([...apres.keys()].map((c) => [c, readFileSync(join(o.contenu, c), 'utf8')]));
  const infideles = [...textes].filter(([, t]) => !reecritureFidele(t)).map(([c]) => c);
  if (infideles.length === 0) return textes;
  console.error(`Refus : ${infideles.length} fichier(s) ne se réécriraient pas à l’identique (format inattendu) :`);
  for (const c of infideles.slice(0, 20)) console.error(`  ✗ ${c}`);
  return undefined;
}

/** Le fichier d'arbitrage d'un lot : son en-tête, puis une ligne par changement. */
export function ecrireArbitrage(o: Options, entete: Json, changements: Changement[]): void {
  mkdirSync(o.sortie, { recursive: true });
  const lignes = changements.map((c) => `    ${JSON.stringify(c)}`);
  writeFileSync(join(o.sortie, `lot${o.lot}-arbitrage.json`), `${JSON.stringify(entete, null, 2).slice(0, -2)},\n  "changements": [\n${lignes.join(',\n')}\n  ]\n}\n`);
}

/**
 * Écrit chaque fichier dans son format, atomiquement, puis relit le corpus :
 * rend ce qui est sur le disque et les fichiers relus autrement qu'écrits.
 * Chaque fichier garde l'ordre de ses clés (`rangerCles`). Un fichier est
 * « relu autrement » si ses octets ne sont pas le texte écrit, ou si ses
 * valeurs, ordre des clés mis à part, ne sont pas celles calculées : le
 * rangement ne peut rien perdre sans que la relecture le voie. `avantRelecture`
 * s'exécute entre l'écriture et la relecture (la fusion du lot 7 par le registre).
 */
export function ecrireEtRelire(o: Options, apres: ReadonlyMap<string, Json>, textes: ReadonlyMap<string, string>, avantRelecture?: () => void): { relu: Corpus; surDisque: Map<string, Json>; differents: string[] } {
  const ecrits = new Map<string, string>();
  for (const [c, d] of apres) {
    const avant = textes.get(c)!;
    const texte = serialiser(d, formatDe(avant), JSON.parse(avant));
    ecrits.set(c, texte);
    ecrireAtomique(join(o.contenu, c), texte);
  }
  avantRelecture?.();
  const relu = lireCorpus(o.contenu);
  const surDisque = new Map([...relu.recos, ...relu.items, ...relu.mentions].filter((e) => apres.has(e.chemin)).map((e) => [e.chemin, e.donnees as Json]));
  const differents = [...apres]
    .filter(([c, d]) => readFileSync(join(o.contenu, c), 'utf8') !== ecrits.get(c) || canonique(surDisque.get(c) ?? null) !== canonique(d))
    .map(([c]) => c);
  return { relu, surDisque, differents };
}

/** Le texte du fichier de décisions, lu une fois ; absent ou illisible (un dossier, par exemple), c'est un problème rapporté, pas une exception. */
export function lireFichierDecisions(o: Options): { texte?: string; probleme?: string } {
  if (o.decisions === undefined) return {};
  try {
    return { texte: readFileSync(o.decisions, 'utf8') };
  } catch (e) {
    return { probleme: existsSync(o.decisions) ? `fichier de décisions illisible : ${o.decisions} (${(e as NodeJS.ErrnoException).code ?? 'erreur'})` : `fichier de décisions absent : ${o.decisions}` };
  }
}

export const ecrireRapport = (o: Options, rapport: Json): void => writeFileSync(join(o.sortie, `lot${o.lot}-rapport.json`), `${JSON.stringify(rapport, null, 2)}\n`);

export function refuser(o: Options, rapport: Json, refus: string[]): number {
  Object.assign(rapport, { refus });
  ecrireRapport(o, rapport);
  console.error(`Refus d’écrire (${refus.length}) :`);
  for (const r of refus.slice(0, 20)) console.error(`  ✗ ${r}`);
  return 1;
}
