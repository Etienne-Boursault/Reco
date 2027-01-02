/**
 * Les règles de représentation des valeurs, R-V1 à R-V8 (`02` § 3.1), telles
 * que la normalisation les applique à une donnée de la V1 avant de la ranger
 * dans le modèle. Chaque correction est comptée sous le nom de sa règle ;
 * chaque valeur qui ne se corrige pas seule est signalée, jamais effacée.
 */
import { estObjet } from './formes.ts';
import type { Json } from './modele.ts';

/** Un constat de la normalisation, rapporté sans arrêter le travail (règle C). */
export interface Signalement {
  regle: string;
  entite: string;
  detail: string;
}

export interface Journal {
  /** Corrections C1 comptées, par règle (`02` § 3.2 : « correction automatique et comptée »). */
  corrections: Record<string, number>;
  signalements: Signalement[];
}

export const nouveauJournal = (): Journal => ({ corrections: {}, signalements: [] });

export function compter(journal: Journal, regle: string, n = 1): void {
  if (n > 0) journal.corrections[regle] = (journal.corrections[regle] ?? 0) + n;
}

export function signaler(journal: Journal, regle: string, entite: string, detail: string): void {
  journal.signalements.push({ regle, entite, detail });
}

/** R-V3 : les drapeaux dont l'absence vaut faux. */
export const DRAPEAUX = ['guestWork', 'youtubeUnavailable', 'matchSuspect', 'enrichmentSuspect'] as const;
const estDrapeau = (cle: string): boolean => (DRAPEAUX as readonly string[]).includes(cle);

/**
 * Nettoie une donnée de la V1, en profondeur :
 * - R-V2 : un `null` devient une absence ;
 * - R-V3 : un drapeau à `false` devient une absence ;
 * - R-V4 : une liste vide, ou un objet vide sous la racine, devient une absence ;
 * - R-V8 : une surcharge de lien vide (`linkOverrides`, « valeur vide = pas
 *   d'override ») est une valeur sentinelle : elle est retirée ;
 * - R-V6 : une chaîne vide reste, et elle est signalée.
 * La donnée reçue n'est pas modifiée.
 */
export function nettoyer(d: Json, entite: string, journal: Journal): Json {
  const visiter = (v: unknown, chemin: string, cle: string, parent: string): unknown => {
    if (v === null) {
      compter(journal, 'R-V2');
      return undefined;
    }
    if (v === false && estDrapeau(cle)) {
      compter(journal, 'R-V3');
      return undefined;
    }
    if (v === '') {
      if (parent === 'linkOverrides') {
        compter(journal, 'R-V8');
        return undefined;
      }
      signaler(journal, 'R-V6', entite, `${chemin} : chaîne vide, gardée`);
      return v;
    }
    if (Array.isArray(v)) {
      const elements = v.map((x, i) => visiter(x, `${chemin}[${i}]`, '', '')).filter((x) => x !== undefined);
      if (elements.length === 0) {
        compter(journal, 'R-V4');
        return undefined;
      }
      return elements;
    }
    if (estObjet(v)) {
      const sortie: Json = {};
      for (const [k, x] of Object.entries(v)) {
        const y = visiter(x, chemin === '' ? k : `${chemin}.${k}`, k, cle);
        if (y !== undefined) sortie[k] = y;
      }
      if (chemin !== '' && Object.keys(sortie).length === 0) {
        compter(journal, 'R-V4');
        return undefined;
      }
      return sortie;
    }
    return v;
  };
  return visiter(d, '', '', '') as Json;
}

/**
 * R-V7 : `externalIds.tmdb` est un entier. Un texte de chiffres sans zéro de
 * tête devient le nombre, et la correction est comptée ; toute autre valeur
 * est signalée et gardée telle quelle.
 */
export function tmdbEntier(v: unknown, entite: string, journal: Journal): unknown {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
  if (typeof v === 'string' && /^(?:0|[1-9]\d{0,15})$/.test(v) && Number.isSafeInteger(Number(v))) {
    compter(journal, 'R-V7');
    return Number(v);
  }
  if (v !== undefined) signaler(journal, 'R-V7', entite, `externalIds.tmdb : ${JSON.stringify(v)} n'est pas un entier`);
  return v;
}

/** R-V1 : les chemins d'une valeur où se trouve encore un `null`. */
export function cheminsNull(v: unknown, chemin = ''): string[] {
  if (v === null) return [chemin];
  if (Array.isArray(v)) return v.flatMap((x, i) => cheminsNull(x, `${chemin}[${i}]`));
  if (estObjet(v)) return Object.entries(v).flatMap(([k, x]) => cheminsNull(x, chemin === '' ? k : `${chemin}.${k}`));
  return [];
}
