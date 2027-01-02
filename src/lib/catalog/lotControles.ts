/**
 * Les contrôles d'un lot de valeurs (`05` § 3, PR-MC-donnees) : aucun
 * attribut de lien perdu, l'écriture fidèle d'un fichier JSON, et la preuve
 * que chaque adresse réécrite a été vérifiée dans un navigateur (R-L5).
 * Module pur, sans écriture.
 */
import type { Json } from './invariants.ts';

const estObjet = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const LISTES = ['links', 'customLinks', 'watchProviders'] as const;

/**
 * « Aucun attribut de lien perdu » : chaque liste de liens garde sa longueur,
 * chaque lien garde ses clés et, hors l'adresse et le libellé, leurs valeurs ;
 * chaque fichier garde ses clés de premier niveau, dans le même ordre, et ses
 * surcharges leur nombre.
 */
export function attributsPerdus(avant: ReadonlyMap<string, Json>, apres: ReadonlyMap<string, Json>): { liensCompares: number; perdus: string[] } {
  const perdus: string[] = [];
  let liensCompares = 0;
  for (const [chemin, b] of apres) {
    const a = avant.get(chemin);
    if (a === undefined) {
      perdus.push(`${chemin} : fichier absent avant`);
      continue;
    }
    if (Object.keys(a).join('\u0000') !== Object.keys(b).join('\u0000')) perdus.push(`${chemin} : clés de premier niveau changées`);
    for (const liste of LISTES) {
      const la = Array.isArray(a[liste]) ? (a[liste] as unknown[]) : [];
      const lb = Array.isArray(b[liste]) ? (b[liste] as unknown[]) : [];
      if (la.length !== lb.length) perdus.push(`${chemin} ${liste} : ${la.length} → ${lb.length} liens`);
      la.forEach((x, i) => {
        const y = lb[i];
        liensCompares += 1;
        if (!estObjet(x) || !estObjet(y)) {
          if (JSON.stringify(x) !== JSON.stringify(y)) perdus.push(`${chemin} ${liste}[${i}] : changé`);
          return;
        }
        if (Object.keys(x).join('\u0000') !== Object.keys(y).join('\u0000')) perdus.push(`${chemin} ${liste}[${i}] : clés changées`);
        for (const k of Object.keys(x)) {
          if (k !== 'url' && k !== 'label' && JSON.stringify(x[k]) !== JSON.stringify(y[k])) perdus.push(`${chemin} ${liste}[${i}].${k} : changé`);
        }
      });
    }
    const sa = estObjet(a.linkOverrides) ? Object.keys(a.linkOverrides).length : 0;
    const sb = estObjet(b.linkOverrides) ? Object.keys(b.linkOverrides).length : 0;
    if (sa !== sb) perdus.push(`${chemin} linkOverrides : ${sa} → ${sb} surcharges`);
  }
  return { liensCompares, perdus };
}

// --- L'écriture fidèle d'un fichier JSON ------------------------------------------------

export interface FormatJson {
  indentation: string;
  finDeLigne: '\n' | '\r\n';
  finale: boolean;
}

/** Le format d'un fichier : son indentation, ses fins de ligne, sa fin de ligne finale. */
export function formatDe(t: string): FormatJson {
  const finDeLigne = t.includes('\r\n') ? '\r\n' : '\n';
  return { indentation: t.match(/\n([ \t]+)\S/)?.[1] ?? '', finDeLigne, finale: t.endsWith(finDeLigne) };
}

const DEMI_CODET = /[\uD800-\uDFFF]/;

/** L'ordre de `sort_keys=True` des outils de la V1 (`tools/common.py`) : par point de code. */
export function parPointDeCode(a: string, b: string): number {
  // Sans demi-codet, l'ordre des unités UTF-16 est celui des points de code.
  if (!DEMI_CODET.test(a) && !DEMI_CODET.test(b)) return a < b ? -1 : a > b ? 1 : 0;
  const [x, y] = [[...a], [...b]];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    if (x[i] !== y[i]) return x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
  }
  return x.length - y.length;
}

/** Une valeur sous une forme qui ne dépend pas de l'ordre de ses clés. */
export const canonique = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (estObjet(x) ? Object.fromEntries(Object.keys(x).sort(parPointDeCode).map((k) => [k, x[k]])) : x));

/**
 * Ce que l'ordre d'un objet dit de son fichier : `false` s'il n'est pas trié,
 * `true` s'il l'est sur trois clés au moins, `undefined` sinon (deux clés
 * tombent dans l'ordre une fois sur deux par hasard).
 */
const trie = (o: Json): boolean | undefined => {
  const ks = Object.keys(o);
  if (ks.length < 2) return undefined;
  if (!ks.every((k, i) => i === 0 || parPointDeCode(ks[i - 1]!, k) < 0)) return false;
  return ks.length >= 3 ? true : undefined;
};

const memesCles = (a: Json, b: Json): boolean => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k));

/**
 * Le modèle d'un élément de liste : lui-même s'il n'a pas changé, retrouvé
 * par son contenu où qu'il soit (un retrait décale les suivants) ; sinon
 * l'objet d'avant à la même place s'il a les mêmes clés (le même lien, dont
 * une valeur a changé) ; sinon l'objet d'avant à l'ordre de clés le plus
 * fréquent de la liste.
 */
function modeleDansLaListe(avant: readonly unknown[]): (x: unknown, i: number) => unknown {
  const parContenu = new Map(avant.map((a) => [canonique(a), a]));
  const ordres = new Map<string, { n: number; objet: Json }>();
  for (const a of avant.filter(estObjet)) {
    const ordre = Object.keys(a).join('\u0000');
    ordres.set(ordre, { n: (ordres.get(ordre)?.n ?? 0) + 1, objet: ordres.get(ordre)?.objet ?? a });
  }
  const courant = [...ordres.values()].reduce<{ n: number; objet: Json } | undefined>((m, o) => (m === undefined || o.n > m.n ? o : m), undefined)?.objet;
  return (x, i) => {
    const place = avant[i];
    if (parContenu.has(canonique(x))) return parContenu.get(canonique(x));
    if (Array.isArray(x)) return Array.isArray(place) ? place : avant.find((a) => Array.isArray(a));
    return estObjet(x) && estObjet(place) && memesCles(x, place) ? place : courant;
  };
}

/**
 * Range les clés de `v` sur le fichier d'avant, objet par objet. Le modèle
 * d'un objet est l'objet d'avant à la même clé ou, dans une liste, celui de
 * `modeleDansLaListe`. Un modèle trié : l'objet est trié, clés neuves
 * comprises. Un modèle qui ne l'est pas : l'objet suit son ordre, clés neuves
 * à la fin. Sans modèle, ou si son ordre ne dit rien : l'objet suit l'objet
 * qui le contient. Un objet inchangé garde donc son ordre, et une valeur
 * neuve (un diffuseur du lot 2) ne prend pas l'ordre de l'outil, que la
 * prochaine écriture de la V1 déferait. Limite : un objet JavaScript range
 * toujours en tête les clés de forme entière (« 2 », « 10 ») ; le corpus
 * n'en a aucune.
 */
export function rangerCles(v: unknown, ancien: unknown, parDefaut: boolean): unknown {
  if (Array.isArray(v)) {
    const modele = modeleDansLaListe(Array.isArray(ancien) ? ancien : []);
    return v.map((x, i) => rangerCles(x, modele(x, i), parDefaut));
  }
  if (!estObjet(v)) return v;
  const modele = estObjet(ancien) ? ancien : undefined;
  const style = modele === undefined ? undefined : trie(modele);
  const local = style ?? parDefaut;
  const cles =
    style === false
      ? [...Object.keys(modele!).filter((k) => Object.hasOwn(v, k)), ...Object.keys(v).filter((k) => !Object.hasOwn(modele!, k))]
      : local
        ? Object.keys(v).sort(parPointDeCode)
        : Object.keys(v);
  return Object.fromEntries(cles.map((k) => [k, rangerCles(v[k], modele?.[k], local)]));
}

/** Sérialise dans le format `f` ; avec `ancien`, le contenu d'avant du fichier, ses clés sont rangées comme lui (`rangerCles`). */
export function serialiser(d: unknown, f: FormatJson, ancien?: unknown): string {
  const s = JSON.stringify(ancien === undefined ? d : rangerCles(d, ancien, false), null, f.indentation);
  return (f.finDeLigne === '\n' ? s : s.replace(/\n/g, '\r\n')) + (f.finale ? f.finDeLigne : '');
}

/** Le fichier se réécrit-il à l'octet près, une fois relu ? Sinon, l'écrire changerait plus que les valeurs du lot. */
export function reecritureFidele(t: string): boolean {
  try {
    return serialiser(JSON.parse(t), formatDe(t)) === t;
  } catch {
    return false;
  }
}

// --- La vérification des adresses dans un navigateur (R-L5) -------------------------------

/** Une ligne CSV, guillemets doublés. */
export const ligneCsv = (cellules: (string | number)[]): string =>
  cellules.map((c) => (/[",\n\r]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',');

/** Lit un CSV (RFC 4180 : guillemets doublés, retours à la ligne entre guillemets, CRLF ou LF). */
export function lireCsv(t: string): string[][] {
  const lignes: string[][] = [];
  let ligne: string[] = [];
  let cellule = '';
  let guillemets = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (guillemets) {
      if (c === '"' && t[i + 1] === '"') {
        cellule += '"';
        i += 1;
      } else if (c === '"') guillemets = false;
      else cellule += c;
    } else if (c === '"') guillemets = true;
    else if (c === ',') {
      ligne.push(cellule);
      cellule = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      ligne.push(cellule);
      lignes.push(ligne);
      ligne = [];
      cellule = '';
    } else cellule += c;
  }
  if (cellule !== '' || ligne.length > 0) lignes.push([...ligne, cellule]);
  return lignes.filter((l) => !(l.length === 1 && l[0] === ''));
}

/** La valeur de la colonne `résultat` qui atteste qu'une adresse réécrite mène au bon objet. */
export const RESULTAT_BON = 'bon';

/**
 * Compare la liste vérifiée dans un navigateur à la liste calculée : mêmes
 * couples avant/après, chacun marqué « bon ». Rend les problèmes, vide si
 * l'écriture peut se faire.
 */
export function problemesDeVerification(csv: string, attendus: readonly { avant: string; apres: string }[]): string[] {
  const [entete, ...lignes] = lireCsv(csv);
  if (entete === undefined) return ['fichier de vérification vide'];
  const col = (nom: string) => entete.indexOf(nom);
  const [iA, iB, iR] = [col('avant'), col('après'), col('résultat')];
  if (iA < 0 || iB < 0 || iR < 0) return ['colonnes attendues : avant, après, résultat'];
  const cle = (a: string, b: string) => `${a}\u0000${b}`;
  const vus = new Map<string, string>();
  const problemes: string[] = [];
  for (const l of lignes) {
    const k = cle(l[iA] ?? '', l[iB] ?? '');
    if (vus.has(k)) problemes.push(`en double : ${l[iA]} → ${l[iB]}`);
    vus.set(k, (l[iR] ?? '').trim());
  }
  const calcules = new Set(attendus.map((x) => cle(x.avant, x.apres)));
  for (const x of attendus) {
    const r = vus.get(cle(x.avant, x.apres));
    if (r === undefined) problemes.push(`non vérifiée : ${x.avant} → ${x.apres}`);
    else if (r !== RESULTAT_BON) problemes.push(`marquée « ${r || 'vide'} » : ${x.avant} → ${x.apres}`);
  }
  for (const k of vus.keys()) if (!calcules.has(k)) problemes.push(`absente du lot : ${k.replace('\u0000', ' → ')}`);
  return problemes;
}
