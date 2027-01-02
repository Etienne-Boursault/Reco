/**
 * La fidélité du portage Python des règles des liens, mesurée sur le corpus
 * (plan 2c § 8, O2-6) : pour chaque adresse distincte du corpus, ce qu'en
 * disent les règles du TS. `scripts/fidelite-liens.ts` écrit ces lignes dans
 * `tests/fixtures/liens/fidelite.json` ; `tests/test_liens_cas.py` exige que
 * Python rende les mêmes, ligne pour ligne, et `tests/catalog/liensCas.test.ts`
 * que le TS les rende encore.
 *
 * Rien ici n'est lu par le site.
 */
import type { Corpus } from './invariants.ts';
import { canoniserUrl } from './liens.ts';
import { cleSure } from './liensCommuns.ts';
import { cleAdresse, estRecherche, formeFixe, libelleRegle, natureDeAdresse, NATURES_ADRESSE, plateforme } from './plateforme.ts';

export interface LigneFidelite {
  url: string;
  plateforme: string | null;
  estRecherche: boolean;
  canoniser: string;
  cleAdresse: string;
  formeFixe: string;
  /** La clé d'un rejet (D19, plan 2c-3), sans contexte ; `null` pour une adresse vide. */
  cleSure: string | null;
  /** Par nom de plateforme des natures (`NATURES_ADRESSE`), la nature que l'adresse reçoit ; les autres noms sont omis. */
  natures: Record<string, string>;
  /** Chaque libellé porté par l'adresse dans le corpus, avec le libellé de la règle R-L6. */
  libelles: [string, string][];
}

const NOMS: readonly string[] = [...new Set(NATURES_ADRESSE.map((r) => r.nom))];

/**
 * Les adresses du corpus, avec les libellés qu'elles portent : tout objet qui a
 * une `url` textuelle (un lien, un lien personnel, un diffuseur), son `label`
 * ou son `name` s'il en a un, et toute page `watchPage`, dans toutes les
 * collections.
 */
export function adressesDuCorpus(corpus: Corpus): Map<string, Set<string>> {
  const adresses = new Map<string, Set<string>>();
  const noter = (url: string, libelle: unknown): void => {
    const libelles = adresses.get(url) ?? new Set<string>();
    if (typeof libelle === 'string') libelles.add(libelle);
    adresses.set(url, libelles);
  };
  const parcourir = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(parcourir);
      return;
    }
    if (v === null || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o.url === 'string') noter(o.url, typeof o.label === 'string' ? o.label : o.name);
    if (typeof o.watchPage === 'string') noter(o.watchPage, undefined);
    Object.values(o).forEach(parcourir);
  };
  for (const collection of [corpus.sources, corpus.episodes, corpus.recos, corpus.items, corpus.mentions]) {
    for (const e of collection) parcourir(e.donnees);
  }
  return adresses;
}

/** Ce que les règles du TS disent d'une adresse et des libellés qu'elle porte. */
export function ligneFidelite(url: string, libelles: Iterable<string>): LigneFidelite {
  const natures: Record<string, string> = {};
  for (const nom of NOMS) {
    const n = natureDeAdresse(url, nom);
    if (n !== undefined) natures[nom] = n;
  }
  return {
    url,
    plateforme: plateforme(url) ?? null,
    estRecherche: estRecherche(url),
    canoniser: canoniserUrl(url),
    cleAdresse: cleAdresse(url),
    formeFixe: formeFixe(url),
    cleSure: cleSure(url) ?? null,
    natures,
    libelles: [...libelles].sort().map((l) => [l, libelleRegle(l, url)]),
  };
}

/** Les lignes de toutes les adresses du corpus, triées par adresse. */
export function fideliteDuCorpus(corpus: Corpus): LigneFidelite[] {
  const adresses = adressesDuCorpus(corpus);
  return [...adresses.keys()].sort().map((url) => ligneFidelite(url, adresses.get(url)!));
}

/** Une ligne sans ses valeurs par défaut (l'adresse elle-même, `false`, vide) : la fixture en est deux fois plus courte. */
export type LigneCompacte = Pick<LigneFidelite, 'url' | 'plateforme'> & Partial<LigneFidelite>;

export function compacter(l: LigneFidelite): LigneCompacte {
  const c: LigneCompacte = { url: l.url, plateforme: l.plateforme };
  if (l.estRecherche) c.estRecherche = true;
  for (const k of ['canoniser', 'cleAdresse', 'formeFixe', 'cleSure'] as const) if (l[k] !== l.url) (c as Record<string, unknown>)[k] = l[k];
  if (Object.keys(l.natures).length > 0) c.natures = l.natures;
  if (l.libelles.length > 0) c.libelles = l.libelles;
  return c;
}

/** Le fichier de la fixture : une ligne compacte par adresse, pour des différences lisibles. */
export function formaterFidelite(lignes: readonly LigneFidelite[], commit: string): string {
  return `{\n  "description": ${JSON.stringify(
    'Les adresses distinctes du corpus et ce qu’en disent les règles des liens du TS (plan 2c § 8). '
      + 'Une valeur absente vaut sa valeur par défaut : l’adresse elle-même pour canoniser, cleAdresse, formeFixe et cleSure, '
      + 'false pour estRecherche, vide pour natures et libelles. '
      + 'Écrit par scripts/fidelite-liens.ts ; Python doit rendre les mêmes lignes (tests/test_liens_cas.py).',
  )},\n  "commit": ${JSON.stringify(commit)},\n  "adresses": [\n${lignes.map((l) => `    ${JSON.stringify(compacter(l))}`).join(',\n')}\n  ]\n}\n`;
}
