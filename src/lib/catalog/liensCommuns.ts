/**
 * Ce que la fusion des liens de l'œuvre (`liensOeuvre.ts`) partage avec ses
 * rejets : la lecture d'un lien (règle C), l'ordre « où regarder » d'abord
 * (L5-TMDB A), et les rejets d'une œuvre par clé sûre (C2, D18, D19).
 *
 * Sorti de `liensOeuvre.ts` en 2c-3a (plan `plans/2c-3-reunion.md`, § 9, 14/11) :
 * la fusion y aurait dépassé 500 lignes. `liensOeuvre.ts` réexporte ces noms,
 * et les appelants n'ont pas changé. Chaque fonction a sa jumelle en Python
 * (`tools/liens_fusion.py`), jouée par les mêmes cas (`tests/fixtures/liens/cas.json`).
 *
 * D19 (14/11) : un rejet se compare par `cleSure`, pas par `cleAdresse`. Sinon,
 * un rejet illisible écrit comme une clé YouTube (`youtube:@x`) effacerait la
 * vraie adresse (P9), et un rejet de `instagram.com/123` effacerait
 * `help.instagram.com/123` (D5).
 *
 * D18 (14/11) : une carte ne rejette pas une forme qu'elle garde elle-même,
 * équivalente à son rejet (l'éditeur l'a vue et gardée : D14) ; une adresse
 * exactement rejetée sort toujours (D15 a), et la forme fixe ne retombe jamais
 * sur elle (B1, option (a) du coordinateur, appliquée par `fusionnerLiens`).
 */
import { estObjet } from './formes.ts';
import { adresseLisible, REGLES_LIENS, sansParametresRetires } from './liens.ts';
import type { Json, Lien } from './modele.ts';
import { cleAdresse, formeFixe, plateforme } from './plateforme.ts';
import type { ContexteAdresse } from './plateforme.ts';

/**
 * Reprises du schéma (`link` de `src/lib/catalog/schemas.ts`) ; un test vérifie qu'elles disent la même chose.
 * Lues dans `regles-liens.json`, comme côté Python (C11).
 */
export const KINDS_LIEN: readonly string[] = REGLES_LIENS.kinds;
export const ETHIQUES_LIEN: readonly string[] = REGLES_LIENS.ethiques;
export const ATTRIBUTS_LIEN = ['kind', 'ethics', 'logoUrl', 'region'] as const;

/** La source des liens que porte déjà la fiche, en tête de la fusion (`arbitrerLiens`) ; jumelle en Python. */
export const SOURCE_OEUVRE = 'oeuvre';

const texteNonVide = (v: unknown): v is string => typeof v === 'string' && v !== '';

/**
 * Un lien bien formé, ou `undefined` (règle C : l'appelant compte les autres).
 * Un `kind` ou un `ethics` hors de leur liste, ou un attribut qui n'est pas du
 * texte, est retiré : il est compté dans `attributsIllisibles`.
 */
export function lireLien(v: unknown): { lien?: Lien; attributsIllisibles: number } {
  if (!estObjet(v) || !texteNonVide(v.url) || typeof v.label !== 'string') return { attributsIllisibles: 0 };
  const lien: Lien = { url: v.url, label: v.label };
  let illisibles = 0;
  for (const a of ATTRIBUTS_LIEN) {
    const x = v[a];
    if (x === undefined || x === null) continue;
    const valide =
      a === 'kind' ? (KINDS_LIEN as readonly unknown[]).includes(x) : a === 'ethics' ? (ETHIQUES_LIEN as readonly unknown[]).includes(x) : texteNonVide(x);
    if (valide) (lien as unknown as Json)[a] = x;
    else illisibles += 1;
  }
  return { lien, attributsIllisibles: illisibles };
}

// --- La page « où regarder » d'abord (L5-TMDB A) ------------------------------------------

/**
 * L'objet TMDB, `movie/<n>` ou `tv/<n>`, d'une fiche (`/<type>/<n>[-<nom>]`, sans
 * suite) ou d'une page « où regarder » (la même, suivie de `/watch`) ; `undefined`
 * pour toute autre page, une saison ou une distribution par exemple.
 */
function objetTmdb(url: string, page: 'fiche' | 'ouRegarder'): string | undefined {
  if (plateforme(url) !== 'themoviedb.org') return undefined;
  // Une plateforme connue vient d'une adresse lisible (`adresseLisible`, C11) : le chemin se lit sans erreur.
  const m = adresseLisible(url)!.pathname.match(page === 'fiche' ? /^\/(movie|tv)\/(\d+)(?:-[^/]*)?\/?$/ : /^\/(movie|tv)\/(\d+)(?:-[^/]*)?\/watch\/?$/);
  return m === null ? undefined : `${m[1]}/${m[2]}`;
}

/**
 * L5-TMDB A (9 novembre 2026) : dans l'ordre de l'œuvre, la page TMDB « où
 * regarder » passe devant la fiche TMDB du même objet (même type, même
 * numéro). La carte, qui garde le premier lien de chaque plateforme (R-L3),
 * montre ainsi où voir l'œuvre ; la fiche TMDB reste sur la fiche de l'œuvre.
 * Plusieurs pages d'un même objet gardent leur ordre ; la page d'un autre
 * objet (le film tiré d'une série) et les autres liens ne bougent pas.
 * `avances` compte les pages déplacées.
 */
export function ouRegarderDabord<T extends { url: string }>(liens: readonly T[]): { liens: T[]; avances: number } {
  const out = [...liens];
  let avances = 0;
  for (const l of liens) {
    const objet = objetTmdb(l.url, 'ouRegarder');
    if (objet === undefined) continue;
    const i = out.indexOf(l);
    const fiche = out.findIndex((x) => objetTmdb(x.url, 'fiche') === objet);
    if (fiche === -1 || fiche > i) continue;
    out.splice(i, 1);
    out.splice(fiche, 0, l);
    avances += 1;
  }
  return { liens: out, avances };
}

// --- Les rejets par clé sûre (C2, D18, D19) -----------------------------------------------

/**
 * La clé d'équivalence d'une adresse, sans confiance dans sa forme (D19,
 * jumelle de `cle_sure`) : `undefined` pour ce qui n'est pas un texte non vide ;
 * `\u0000` suivi de l'adresse si elle est illisible (P9) ; l'adresse sans les
 * paramètres retirés si la forme fixe changerait de plateforme (D5) ; sinon
 * `cleAdresse`.
 */
export function cleSure(url: unknown, contexte: ContexteAdresse = {}): string | undefined {
  if (!texteNonVide(url)) return undefined;
  if (adresseLisible(url) === null) return `\u0000${url}`;
  if (plateforme(formeFixe(url, contexte)) !== plateforme(url)) return sansParametresRetires(url);
  return cleAdresse(url, contexte);
}

/**
 * Les clés des rejets bruts (`linksRejected`), et le nombre d'entrées ignorées
 * (règle C) : une valeur qui n'est pas une liste compte pour une, sauf
 * `undefined` et `null` ; une entrée qui n'est pas un texte non vide aussi.
 * Seul endroit qui lit des rejets bruts (C2, jumelle de `rejets_de`).
 */
export function rejetsDe(valeurs: unknown, contexte: ContexteAdresse = {}): { cles: Set<string>; ignores: number } {
  if (valeurs === undefined || valeurs === null) return { cles: new Set(), ignores: 0 };
  if (!Array.isArray(valeurs)) return { cles: new Set(), ignores: 1 };
  const cles = valeurs.map((v) => cleSure(v, contexte));
  return { cles: new Set(cles.filter((c): c is string => c !== undefined)), ignores: cles.filter((c) => c === undefined).length };
}

/** Une liste de la fusion : sa source, ses liens bruts, et, pour une carte, ses rejets bruts. */
export interface ListeLiens {
  source: string;
  liens: unknown;
  rejets?: unknown;
}

/** Les rejets d'une œuvre : par clé, puis par adresse exacte, les sources qui les portent ; et les entrées ignorées. */
export interface RejetsOeuvre {
  parCle: Map<string, Set<string>>;
  parAdresse: Map<string, Set<string>>;
  illisibles: number;
}

const ajouter = (m: Map<string, Set<string>>, k: string, s: string): void => {
  m.set(k, (m.get(k) ?? new Set()).add(s));
};

/**
 * Les rejets de toutes les listes (D18) : pour chaque liste qui en porte, les
 * clés de ses rejets, moins celles de ses propres liens lisibles dont
 * l'adresse n'est pas exactement rejetée par elle ; et chaque adresse
 * exactement rejetée, qui sort toujours, d'où qu'elle vienne (D15 a).
 */
export function rejetsDesListes(listes: readonly ListeLiens[], contexte: ContexteAdresse = {}): RejetsOeuvre {
  const res: RejetsOeuvre = { parCle: new Map(), parAdresse: new Map(), illisibles: 0 };
  for (const { source, liens, rejets } of listes) {
    if (rejets === undefined || rejets === null) continue;
    const { cles, ignores } = rejetsDe(rejets, contexte);
    res.illisibles += ignores;
    const exactes = new Set(Array.isArray(rejets) ? rejets.filter(texteNonVide) : []);
    const propres = new Set<string | undefined>();
    for (const brut of Array.isArray(liens) ? liens : []) {
      const { lien } = lireLien(brut);
      if (lien !== undefined && !exactes.has(lien.url)) propres.add(cleSure(lien.url, contexte));
    }
    for (const k of cles) if (!propres.has(k)) ajouter(res.parCle, k, source);
    for (const a of exactes) ajouter(res.parAdresse, a, source);
  }
  return res;
}

/** Les sources qui rejettent cette adresse, exactement ou par sa clé, triées ; vide si aucune. */
export function rejeteePar(url: string, rejets: RejetsOeuvre, contexte: ContexteAdresse = {}): string[] {
  // `url` vient d'un lien lu (`lireLien`) : un texte non vide, dont la clé existe toujours.
  const par = new Set([...(rejets.parAdresse.get(url) ?? []), ...(rejets.parCle.get(cleSure(url, contexte)!) ?? [])]);
  return [...par].sort();
}
