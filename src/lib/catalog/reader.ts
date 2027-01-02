/**
 * Port de lecture du catalogue : la seule porte d'entrée des pages vers les données.
 *
 * Le site sert le catalogue depuis une publication, sans reconstruction : chaque
 * requête lit un seul instantané de cette publication (ADR 0058). Les pages, les
 * composants et les endpoints passent tous par `lecteur(contexte)`, et un test
 * interdit à `src/` d'importer `astro:content`.
 *
 * `lecteur(contexte)` rend le lecteur de l'instantané capturé pour la requête
 * (`locals.catalogue`, `lecteurInstantane.ts`), et lève sans lui (PR05-D5) :
 * jamais de repli, ce serait servir autre chose que la publication (N-01 A), ou
 * un catalogue vide (I-8).
 *
 * `instantFixe()` (PR06-D4) dit l'instant que les pages montrent : celui de la
 * publication servie (`instantDeLaPublication`) ; `instantDuLecteur`
 * (`lib/temps.ts`) est la seule porte des pages vers l'instant.
 *
 * `version()` (PR05-D32) dit la version du contenu d'un lecteur : c'est la clé
 * de `memoParLecteur` (`src/lib/pages/parametres.ts`), qui garde les calculs
 * lourds des pages (l'index des fiches, les cartes de partage) d'une page à
 * l'autre ; pour un instantané, son numéro et son empreinte.
 */
import type { Entree, NomCollection } from './schemas.ts';
import type { Oeuvre } from './modele';
import { lecteurDeLInstantane } from './lecteurInstantane';
import type { Instantane } from '../../server/catalogue/instantane.ts';

/** Lecture du catalogue public. */
export interface CatalogReader {
  /**
   * Toutes les entrées d'une collection, telles que la publication les range : une reco
   * publique porte les valeurs de sa vue, une fiche l'année de l'œuvre du modèle, et une
   * mention l'étoile « leur œuvre » de sa reco.
   */
  collection<C extends NomCollection>(nom: C): Promise<Entree<C>[]>;
  /** Les œuvres du modèle, par identifiant : la fiche y lit ses liens (`liensDeFiche`). */
  oeuvres(): Promise<ReadonlyMap<string, Oeuvre>>;
  /**
   * La version du contenu lu : deux appels qui rendent la même chaîne lisent
   * le même contenu (la clé de `memoParLecteur`, PR05-D32).
   */
  version(): Promise<string>;
  /**
   * L'instant que montrent les pages et les projections de ce lecteur (PR06-D2, D4), en ISO :
   * celui de la publication, jamais `null` pour un instantané. Les pages le lisent par
   * `instantDuLecteur`.
   */
  instantFixe(): string | null;
}

/** Contexte d'une requête : `Astro` dans une page, le contexte d'un endpoint. */
export interface ContexteDeLecture {
  locals?: unknown;
}

/** Lève quand une page est rendue sans instantané capturé (PR05-D5). */
export class ErreurLecteur extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurLecteur';
  }
}

/** Un lecteur par instantané, relâché avec lui (PR05-D17). */
const parInstantane = new WeakMap<Instantane, CatalogReader>();

const estInstantane = (v: unknown): v is Instantane => typeof v === 'object' && v !== null && 'lignes' in v && 'index' in v;

/**
 * Le lecteur d'une requête (plan PR-05 § 5.2) : celui de l'instantané que
 * `traiter` a capturé (`locals.catalogue`, I-1), le même objet pour chaque
 * appel sur le même instantané ; sans lui, `ErreurLecteur`.
 */
export function lecteur(contexte?: ContexteDeLecture): CatalogReader {
  const instantane = (contexte?.locals as { catalogue?: unknown } | undefined)?.catalogue;
  if (!estInstantane(instantane)) throw new ErreurLecteur('aucun instantané capturé : build de la V2 servi sans catalogue');
  let l = parInstantane.get(instantane);
  if (l === undefined) {
    l = lecteurDeLInstantane(instantane);
    parInstantane.set(instantane, l);
  }
  return l;
}

/** Le `p` de la publication servie (`locals.publication`, que pose le serveur par `pDe`, PR06-D21). */
export function publicationDe(contexte?: ContexteDeLecture): string | undefined {
  const p = (contexte?.locals as { publication?: unknown } | undefined)?.publication;
  return typeof p === 'string' ? p : undefined;
}
