/**
 * L'instantané du catalogue en mémoire (`03` § 8.1 ; plan PR-04 § 5.7) : les
 * lignes d'une publication, vérifiées, indexées et figées, quelle que soit
 * leur origine. La base (`lirePublication`) et la copie locale (`lireCopie`)
 * passent par `construireInstantane`, pour subir la même vérification.
 *
 * Dans l'ordre :
 * 1. l'empreinte est recalculée : `empreinteDeTextes` pour la base (une
 *    seule règle, `empreinte.ts`), celle que `lireOctetsExport` a calculée
 *    pour la copie ; `empreinte(lignes)` pour des lignes données sans elle ;
 * 2. elle doit égaler celle qui est attendue (la base ne dit pas ce qu'elle
 *    contient sinon) ;
 * 3. chaque ligne passe le schéma strict de sa table (`problemesDeLigne`),
 *    sauf pour la copie, dont `lireOctetsExport` l'a déjà fait ;
 * 4. les règles bloquantes du constructeur (`reglesPublication`) ;
 * 5. les index ; 6. le gel.
 *
 * Choix qui peuvent surprendre (PR-04b-1, 16/11) :
 * - PR04-D14 et PR04-D34 : une main dans phpMyAdmin peut changer une ligne
 *   et l'empreinte enregistrée ensemble (N-04) ; le schéma et les règles le
 *   voient, l'empreinte non ;
 * - PR04-D60 : un refus cite la table, la clé et le champ, ou la règle, jamais
 *   la valeur ni le message, qui peut la citer (le journal du serveur n'a pas
 *   à recopier une donnée) ; un champ hors de la liste fermée y est « champ
 *   inconnu », son nom étant lu dans la ligne (tour 2) ; cinq exemples au plus,
 *   puis le compte ;
 * - PR04-D61 : les lignes de chaque table sont rangées par leur clé, comme
 *   l'export (`empreinte.ts`) : la base les rend dans un ordre quelconque ;
 * - les liens de chaque œuvre et de chaque liste sont rangés par le `rang` de
 *   `donnees`, jamais par la colonne `liens.rang`, bornée (PR04-D38) ;
 * - les redirections ont la forme que lit `rediriger`
 *   (`src/server/redirections.mjs`) : chemin `/<source>/oeuvre/<de>` vers
 *   chemin, pour être servies telles quelles (PR04-D19, 04b-2) ;
 * - le gel est profond : chaque ligne, chaque liste, et les `Map` des index,
 *   qu'`Object.freeze` ne protège pas (`MapFigee` lève à toute écriture,
 *   PR04-D55) ;
 * - PR04-D68 (le coordinateur, revue 1 de PR-04b-1) : une base au numéro 0
 *   dont l'empreinte n'est pas celle du catalogue vide est refusée
 *   (`numero-zero-non-vide`) : une restauration, ou une main dans
 *   phpMyAdmin, servirait sinon un catalogue que personne n'a publié ;
 * - une exception qui n'est pas une `ErreurCatalogue` remonte : c'est un
 *   défaut du code, jamais un refus (F4). Un texte que la règle canonique
 *   refuse est une `ErreurCatalogue` d'`empreinteDeTextes` (revue 1, F5) ;
 * - PR10-D7 (24/11/2026) : l'index des vignettes, nom → SHA-256, vient
 *   d'`indexDesVignettes` ; un nom sous deux SHA-256 en sort et se nomme dans
 *   `vignettesAmbigues`, que le service journalise : l'instantané se
 *   construit quand même (un site muet pour une image serait pire), et
 *   `appliquer` en fait un 409 `vignette-ambigue` à l'étape 6.
 */
import { CLE, empreinte as empreinteDesLignes, EMPREINTE_VIDE, empreinteDeTextes, ErreurCatalogue, TABLES } from '../../lib/catalog/empreinte.ts';
import type { Table } from '../../lib/catalog/empreinte.ts';
import { FORMATS } from '../../lib/catalog/formes.ts';
import { reglesPublication } from '../../lib/catalog/reglesPublication.ts';
import type { Bloquant, Lignes } from '../../lib/catalog/reglesPublication.ts';
import { figer, MapFigee } from '../../lib/catalog/gel.ts';
import { champNomme, problemesDeLigne } from '../../lib/catalog/schemaPublication.ts';
import { indexDesVignettes } from '../../lib/catalog/vignettesPublication.ts';

/** Le gel est celui de `gel.ts`, partagé avec le lecteur des pages (revue 1 de PR-04c, F11). */
export { MapFigee };

type Json = Record<string, unknown>;
export type Origine = 'base' | 'copie';
/** Ce que la source dit d'elle-même : la base sa ligne d'état, la copie son en-tête. */
export interface Attendu {
  source: string;
  numero: number;
  empreinte: string;
}
export type Contenu = { textes: Readonly<Partial<Record<Table, readonly string[]>>> } | { lignes: Lignes; empreinte?: string };

export const LISTES = ['lien', 'perso', 'diffuseur'] as const;
export type Liste = (typeof LISTES)[number];

export interface Index {
  sources: ReadonlyMap<string, Json>;
  episodes: ReadonlyMap<string, Json>;
  oeuvres: ReadonlyMap<string, Json>;
  citations: ReadonlyMap<string, Json>;
  citationsParEpisode: ReadonlyMap<string, readonly Json[]>;
  citationsParOeuvre: ReadonlyMap<string, readonly Json[]>;
  liensParOeuvre: ReadonlyMap<string, Readonly<Record<Liste, readonly Json[]>>>;
  /** `/<source>/oeuvre/<de>` → `/<source>/oeuvre/<vers>`, la forme que lit `rediriger`. */
  redirections: ReadonlyMap<string, string>;
  /** Le nom d'une vignette → le SHA-256 de son fichier, sans les noms ambigus (PR10-D7). */
  vignettes: ReadonlyMap<string, string>;
}

export interface Instantane {
  readonly source: string;
  readonly numero: number;
  readonly empreinte: string;
  readonly origine: Origine;
  readonly chargeLe: number;
  /**
   * La date de la publication, en ISO UTC (`publication_etat.mis_a_jour`, PR06-D2, D3) : donnée
   * par la base (`lireBase`), ou par l'en-tête `v: 2` de la copie, qui la recopie (PR07-D16,
   * PR-07-3b) ; `null` pour une copie `v: 1`, sans date. L'instant des pages la lit
   * (`instantDeLaPublication`).
   */
  readonly publieLe: string | null;
  readonly lignes: Readonly<Record<Table, readonly Json[]>>;
  readonly index: Index;
  /** Les noms de vignette sous plusieurs SHA-256, hors de `index.vignettes` (PR10-D7). */
  readonly vignettesAmbigues: readonly string[];
}

export type MotifRefus = 'lignes-illisibles' | 'empreinte' | 'numero-zero-non-vide' | 'schema' | 'regles';
export type Construction =
  | { statut: 'construit'; instantane: Instantane }
  | { statut: 'refuse'; motif: MotifRefus; detail: string };

const cleDe = (table: Table, l: Json): string => l[CLE[table]] as string;
const parCle = (table: Table) => (a: Json, b: Json): number => (cleDe(table, a) < cleDe(table, b) ? -1 : 1);
/** Au plus cinq exemples, puis le compte : un journal lisible même sur un catalogue entier refusé. */
const resumer = (items: string[]): string => `${items.slice(0, 5).join(' ; ')}${items.length > 5 ? ` ; et ${items.length - 5} de plus` : ''}`;
/** Les bloquants par leur règle, leur table, leur clé et leur champ, jamais leur message, qui peut citer une valeur. */
export const nommerBloquants = (bloquants: readonly Bloquant[]): string =>
  resumer(bloquants.map((b) => [b.regle, b.table, b.cle, champNomme(b)].filter((x) => x !== undefined).join(' ')));

function grouper(lignes: readonly Json[], champ: string): Map<string, Json[]> {
  const m = new Map<string, Json[]>();
  for (const l of lignes) {
    const liste = m.get(l[champ] as string);
    if (liste === undefined) m.set(l[champ] as string, [l]);
    else liste.push(l);
  }
  return m;
}

function indexer(source: string, l: Record<Table, Json[]>, vignettes: Map<string, string>): Index {
  const parId = (t: Table): MapFigee<string, Json> => new MapFigee(l[t].map((x) => [cleDe(t, x), x] as const));
  const liens = new Map<string, Record<Liste, Json[]>>();
  for (const lien of l.liens) {
    const oeuvre = lien.oeuvreId as string;
    const listes = liens.get(oeuvre) ?? { lien: [], perso: [], diffuseur: [] };
    listes[lien.liste as Liste].push(lien);
    liens.set(oeuvre, listes);
  }
  for (const listes of liens.values()) for (const liste of LISTES) listes[liste].sort((a, b) => (a.rang as number) - (b.rang as number));
  const chemin = (id: unknown): string => `/${source}/oeuvre/${id as string}`;
  return {
    sources: parId('sources'),
    episodes: parId('episodes'),
    oeuvres: parId('oeuvres'),
    citations: parId('citations'),
    citationsParEpisode: new MapFigee(grouper(l.citations, 'episodeGuid')),
    citationsParOeuvre: new MapFigee(grouper(l.citations, 'itemId')),
    liensParOeuvre: new MapFigee(liens),
    redirections: new MapFigee(l.redirections.map((r) => [chemin(r.de), chemin(r.vers)] as const)),
    vignettes: new MapFigee(vignettes),
  };
}

function exigerAttendu(a: Attendu): void {
  const ok = typeof a.source === 'string' && FORMATS.source.test(a.source) && Number.isSafeInteger(a.numero) && a.numero >= 0
    && typeof a.empreinte === 'string' && /^[0-9a-f]{64}$/.test(a.empreinte);
  if (!ok) throw new TypeError('construireInstantane : l’attendu n’a pas une source, un numéro ≥ 0 et une empreinte bien formés');
}

/** Vérifie, indexe et fige une publication ; rend le refus, nommé, au lieu de lever. */
export function construireInstantane(
  origine: Origine, attendu: Attendu, contenu: Contenu, options: { maintenant?: () => number; publieLe?: string } = {},
): Construction {
  exigerAttendu(attendu);
  const refus = (motif: MotifRefus, detail: string): Construction => ({ statut: 'refuse', motif, detail });
  let lignes: Record<Table, Json[]>;
  let calculee: string;
  try {
    if ('textes' in contenu) {
      calculee = empreinteDeTextes(contenu.textes);
      // `empreinteDeTextes` a déjà relu chaque texte : ici, aucun ne peut plus lever.
      lignes = Object.fromEntries(TABLES.map((t) => [t, (contenu.textes[t] ?? []).map((x) => JSON.parse(x) as Json)])) as Record<Table, Json[]>;
    } else {
      calculee = contenu.empreinte ?? empreinteDesLignes(contenu.lignes);
      lignes = Object.fromEntries(TABLES.map((t) => [t, [...contenu.lignes[t]]])) as Record<Table, Json[]>;
    }
  } catch (e) {
    if (!(e instanceof ErreurCatalogue)) throw e;
    return refus('lignes-illisibles', e.message);
  }
  if (calculee !== attendu.empreinte) return refus('empreinte', `empreinte recalculée ${calculee}, attendue ${attendu.empreinte}`);
  if (origine === 'base' && attendu.numero === 0 && calculee !== EMPREINTE_VIDE) {
    return refus('numero-zero-non-vide', `numéro 0 et empreinte ${calculee}, qui n’est pas celle du catalogue vide`);
  }
  for (const t of TABLES) lignes[t].sort(parCle(t));

  if (origine !== 'copie') {
    const problemes = TABLES.flatMap((t) => lignes[t].flatMap((l) => problemesDeLigne(t, l).map((p) => `${t} ${cleDe(t, l)} ${champNomme(p)}`)));
    if (problemes.length > 0) return refus('schema', resumer(problemes));
  }
  const { bloquants } = reglesPublication(lignes, attendu.source);
  if (bloquants.length > 0) return refus('regles', nommerBloquants(bloquants));
  const vignettes = indexDesVignettes(lignes as unknown as Lignes);

  const instantane: Instantane = {
    source: attendu.source,
    numero: attendu.numero,
    empreinte: calculee,
    origine,
    chargeLe: (options.maintenant ?? Date.now)(),
    publieLe: options.publieLe ?? null,
    lignes: figer(lignes),
    index: figer(indexer(attendu.source, lignes, vignettes.index)),
    vignettesAmbigues: Object.freeze(vignettes.ambigus.map((a) => a.nom)),
  };
  return { statut: 'construit', instantane: Object.freeze(instantane) };
}
