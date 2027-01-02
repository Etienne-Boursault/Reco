/**
 * Le JSON canonique (JC) et le contrôle du corps reçu (CORPS), `03` § 2.1 :
 * une seule implémentation, en TypeScript, pour le constructeur des
 * publications, le site, le publieur de venus et l'outil du poste (ADR 0061).
 * Ses résultats sont figés par les vecteurs de
 * `annexes/vecteurs-json-canonique.md`, copiés dans `vecteurs-canonique.json`
 * et rejoués au démarrage (`vecteurs.ts`).
 *
 * La base est la RFC 8785 : clés triées par unités de code UTF-16 (le tri par
 * défaut de JavaScript, jamais `localeCompare` : PR03-D18), aucun espace,
 * l'échappement de `JSON.stringify`, aucune normalisation Unicode. Des entiers
 * seulement, de valeur absolue au plus 2⁵³ − 1 ; une substitution isolée est
 * refusée, en clé comme en valeur ; 32 niveaux de listes ou d'objets au plus.
 *
 * Le canonicaliseur est générique : il écrit `null`, `false` et les listes
 * vides ; c'est le schéma des données publiques qui les interdit (`02` § 3.1).
 *
 * Choix qui peuvent surprendre :
 * - la profondeur se contrôle avant de descendre : un corps de 100 000
 *   crochets rend `PROFONDEUR`, jamais un débordement de pile ;
 * - `VALEUR_NON_JSON` (PR-03a, 15/11, M8) refuse ce que `JSON.stringify`
 *   écrirait de façon trompeuse : une date devient une chaîne, une `Map` un
 *   objet vide, un `undefined` disparaît. Seuls les listes et les objets
 *   simples (prototype `Object.prototype` ou aucun) sont des conteneurs ;
 * - `ErreurCanonique` est la seule exception levée ici : toute autre est un
 *   défaut du code. Son `detail` dit, pour un corps refusé, à quelle étape :
 *   le décodage UTF-8, la lecture JSON ou la comparaison des octets.
 *
 * - PR07-D5 (17/11) : la profondeur est une option (`profondeurMax`, 32 par
 *   défaut), passée par `verifierCorps` : l'enveloppe d'un envoi, qui en a 4
 *   au plus (`03` § 3.3, étape 1), passe par la même règle que le corps.
 *
 * Aucun module virtuel `astro:*`, aucune syntaxe que Node ne sait pas effacer :
 * le site l'importe tel quel à l'exécution (le guichet, PR-07-1).
 */
import { Buffer } from 'node:buffer';

export type CodeCanonique =
  | 'CHAINE_INVALIDE'
  | 'NOMBRE_HORS_PLAGE'
  | 'NOMBRE_NON_ENTIER'
  | 'PROFONDEUR'
  | 'CORPS_NON_CANONIQUE'
  | 'VALEUR_NON_JSON';

/** L'étape où un corps reçu a été refusé (`CORPS_NON_CANONIQUE`). */
export type EtapeCorps = 'utf8' | 'json' | 'octets';

export class ErreurCanonique extends Error {
  readonly code: CodeCanonique;
  readonly detail: EtapeCorps | undefined;

  constructor(code: CodeCanonique, detail?: EtapeCorps) {
    super(code);
    this.name = 'ErreurCanonique';
    this.code = code;
    this.detail = detail;
  }
}

/** Le plafond de profondeur de `03` § 3.4 [P], repris par `plafonds.ts`. */
export const PROFONDEUR_MAX = 32;

function chaine(texte: string): string {
  if (!texte.isWellFormed()) throw new ErreurCanonique('CHAINE_INVALIDE');
  return JSON.stringify(texte);
}

function estObjetSimple(v: object): boolean {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Les options du canonique : la profondeur au plus (32 par défaut). */
export interface OptionsCanonique {
  profondeurMax?: number;
}

function ecrire(v: unknown, profondeur: number, max: number): string {
  if (v === null) return 'null';
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new ErreurCanonique('NOMBRE_NON_ENTIER');
    if (Math.abs(v) > Number.MAX_SAFE_INTEGER) throw new ErreurCanonique('NOMBRE_HORS_PLAGE');
    return JSON.stringify(v); // −0 s'écrit « 0 »
  }
  if (typeof v === 'string') return chaine(v);
  if (typeof v !== 'object' || !(Array.isArray(v) || estObjetSimple(v))) throw new ErreurCanonique('VALEUR_NON_JSON');
  if (profondeur + 1 > max) throw new ErreurCanonique('PROFONDEUR');
  // `Array.from` lit un trou comme `undefined`, que `ecrire` refuse ; `map` le sauterait et
  // écrirait `[1,,2]` (revue 1 de PR-03a, F1, 16/11).
  if (Array.isArray(v)) return `[${Array.from(v, (x) => ecrire(x, profondeur + 1, max)).join(',')}]`;
  const o = v as Record<string, unknown>;
  const cles = Object.keys(o);
  cles.forEach(chaine);
  cles.sort(); // le tri par défaut compare les unités de code UTF-16
  return `{${cles.map((k) => `${chaine(k)}:${ecrire(o[k], profondeur + 1, max)}`).join(',')}}`;
}

/** Le texte canonique de `valeur` ; lève `ErreurCanonique` sur ce que la règle refuse. */
export function canonique(valeur: unknown, options: OptionsCanonique = {}): string {
  return ecrire(valeur, 0, options.profondeurMax ?? PROFONDEUR_MAX);
}

/** Une valeur sur une seule ligne, sans rien qui commande un terminal ni n'inverse le sens du texte (poste, publieur). */
export const visible = (v: unknown): string =>
  (typeof v === 'string' ? v : canonique(v)).replace(/[\p{C}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/**
 * Un corps reçu doit être exactement sa propre forme canonique : UTF-8 strict,
 * JSON lisible, et `canonique(JSON.parse(texte))` égal aux octets reçus. Rend
 * la valeur lue ; lève `CORPS_NON_CANONIQUE`, ou le code du canonique.
 */
export function verifierCorps(octets: Uint8Array, options: OptionsCanonique = {}): unknown {
  let texte: string;
  try {
    texte = new TextDecoder('utf-8', { fatal: true }).decode(octets);
  } catch {
    throw new ErreurCanonique('CORPS_NON_CANONIQUE', 'utf8');
  }
  let valeur: unknown;
  try {
    valeur = JSON.parse(texte);
  } catch {
    throw new ErreurCanonique('CORPS_NON_CANONIQUE', 'json');
  }
  if (!Buffer.from(canonique(valeur, options), 'utf8').equals(octets)) throw new ErreurCanonique('CORPS_NON_CANONIQUE', 'octets');
  return valeur;
}
