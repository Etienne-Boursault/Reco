/**
 * Le gel des données servies (plan PR-04 § 5.7 et § 5.10) : l'instantané
 * (`src/server/catalogue/instantane.ts`) et les entrées du lecteur des pages
 * (`lecteurInstantane.ts`) sont figés par la même fonction (revue 1 de
 * PR-04c, F11 : une seule copie de la règle, F2).
 *
 * - `figer` fige en profondeur un objet, ses listes et ses objets imbriqués,
 *   et les valeurs d'une `Map` ; une `Map` elle-même ne se fige pas par
 *   `Object.freeze` : `MapFigee` lève à toute écriture (PR04-D55).
 * - `DateFigee` (revue 1 de PR-04c, F10) : une `Date` figée par
 *   `Object.freeze` garde ses méthodes `set*`, qui écrivent dans son état
 *   interne ; celles de `DateFigee` lèvent. Elle reste une `Date`
 *   (`instanceof`, `getTime`, `toISOString`, `JSON.stringify`, les comparaisons).
 *
 * Ces gardes valent contre une écriture par erreur, pas contre un
 * contournement voulu (`Map.prototype.set.call`, `Date.prototype.setTime.call`).
 * Le module n'importe rien : le serveur et le paquet des pages le chargent.
 */

const ECRITURE_MAP = 'instantané figé : une Map de l’index ne s’écrit pas';

/** Une `Map` dont `set`, `delete` et `clear` lèvent. */
export class MapFigee<K, V> extends Map<K, V> {
  constructor(entrees: Iterable<readonly [K, V]>) {
    super();
    for (const [k, v] of entrees) Map.prototype.set.call(this, k, v);
    Object.freeze(this);
  }

  override set(): never {
    throw new TypeError(ECRITURE_MAP);
  }

  override delete(): never {
    throw new TypeError(ECRITURE_MAP);
  }

  override clear(): never {
    throw new TypeError(ECRITURE_MAP);
  }
}

/** Une `Date` dont chaque méthode `set*` lève. */
export class DateFigee extends Date {}
function refuser(): never {
  throw new TypeError('date figée : elle ne s’écrit pas');
}
for (const nom of Object.getOwnPropertyNames(Date.prototype)) {
  if (nom.startsWith('set')) Object.defineProperty(DateFigee.prototype, nom, { value: refuser });
}
Object.freeze(DateFigee.prototype);

/** Fige en profondeur et rend la valeur reçue ; les objets reçus sont figés sur place. */
export function figer<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  const enfants = v instanceof Map ? [...v.values()] : Object.values(v);
  if (!(v instanceof Map)) Object.freeze(v);
  for (const x of enfants) figer(x);
  return v;
}
