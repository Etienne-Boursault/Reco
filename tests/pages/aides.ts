/**
 * Un faux lecteur pour les tests des pages sans props (plan PR-05 § 9.1) :
 * des collections données en dur, et une version qu'un test peut changer.
 * Ce n'est pas une suite de tests (pas de suffixe `.test.ts`).
 */
import type { CatalogReader } from '../../src/lib/catalog/reader';

export interface Entree {
  id: string;
  data: Record<string, unknown>;
}

export type Collections = Partial<Record<'sources' | 'episodes' | 'recos' | 'items' | 'mentions', Entree[]>>;

export interface FauxLecteur extends CatalogReader {
  /** Le nombre d'appels de `collection`, par nom. */
  lectures: Record<string, number>;
  /** Change la version rendue par `version()`. */
  versionner(v: string): void;
  /** Change l'instant rendu par `instantFixe()` (PR06-D4) ; `null` au départ, comme les collections sans variable. */
  fixer(instant: string | null): void;
}

let compteur = 0;

/** Un lecteur sur `collections`, avec une version propre à ce lecteur. */
export function fauxLecteur(collections: Collections, oeuvres: Map<string, unknown> = new Map()): FauxLecteur {
  let version = `faux-${++compteur}`;
  let instant: string | null = null;
  const lectures: Record<string, number> = {};
  return {
    lectures,
    versionner: (v) => { version = v; },
    fixer: (i) => { instant = i; },
    collection: (async (nom: string) => {
      lectures[nom] = (lectures[nom] ?? 0) + 1;
      return [...(collections[nom as keyof Collections] ?? [])];
    }) as CatalogReader['collection'],
    oeuvres: async () => oeuvres as never,
    version: async () => version,
    instantFixe: () => instant,
  };
}

/** Une source de fixture. */
export function source(id: string, plus: Record<string, unknown> = {}): Entree {
  return { id, data: { id, title: `Titre ${id}`, hosts: [], ...plus } };
}
