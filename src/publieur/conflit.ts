/**
 * Le conflit, champ par champ, entre une publication faite ailleurs et les données de travail de venus (plan PR-07v
 * § 4.6.3 ; `03` § 7.3 ; la table au journal du plan, § 23.1.0) : `jugerEntite`, la table d'une entité touchée, et
 * `jugerPublication`, ses verdicts pour toute une publication. Pur : il n'écrit rien et ne lit aucun fichier ; la
 * projection `W` des données de travail, leur présence (le `Depot`) et l'écriture sont à `recuperer.ts` (07v-5b,
 * tranche 2) et à l'écrivain de 07v-6.
 *
 * Choix qui peuvent surprendre :
 * - PR07v-D23 (version 2, V1-07, V1-08) : le jugement se fait **par champ** (les clés de premier niveau d'une ligne,
 *   la clé de sa table exclue, H10), sur les seuls champs que la publication change : un autre champ de la même
 *   entité, modifié sur venus, n'est pas regardé (V2-02). Une entité absente de `W` (une projection publique) se juge
 *   par sa présence dans les données de travail : présente, ses champs s'importent (C3, C8) ; absente, elle se crée
 *   depuis sa ligne publique (C4, C9), un épisode marqué finalisé sauf s'il est dans `retires` (DV-07v-3 A, 18/11 ;
 *   V2-01) ;
 * - PR07v-D43 : une reprise ne voit pas de faux conflit : un champ déjà écrit vaut `A.f` (`dejaFaits`), un champ pas
 *   encore écrit `L.f`, et un lien déjà retiré tombe en C5e ;
 * - DV-07v-5 B (Étienne, 18/11, 15 h 02) : un lien qu'un **lot du poste** retire sans événement est retiré aussi des
 *   données de travail (C5c, C5e) ; modifié sur venus, c'est un conflit (C5d) ; toute autre ligne retirée sans
 *   événement, ou un lien retiré par une publication de venus, ne retire rien (C5b) ;
 * - DV-07v-4 A (18/11) : un retour n'entre pas dans la table ; l'y envoyer lève `ErreurConflit` (F4) ;
 * - une entité sort « par un événement » selon l'état final que donne `lireEnSequence` d'`evenements.ts` (F2) : un
 *   épisode `retire`, une œuvre `supprimee` ou `fusionnee`. Une citation d'un épisode retiré, un lien d'une œuvre
 *   supprimée ne sont pas nommés par l'événement : C5b (ou C5c à C5e, pour le lien d'un lot du poste) ;
 * - PR07v-D192 (coordinateur, 19/11, revue 1 de 07v-5b, R-17) : le `rang` d'un lien se compare comme les autres champs.
 *   Quand venus a ajouté ou retiré un lien plus haut dans la liste, sans le publier, le rang d'un lien que l'éditeur
 *   n'a pas touché change : le retrait de ce lien par le poste tombe en C5d, et un autre lien dont le poste change le
 *   rang en C2. C'est voulu : l'éditeur tranche ; ignorer le rang écraserait sans le dire un ordre choisi sur venus ;
 * - PR07v-D185 (07v-5b, tranche 1, 19/11) : la forme rendue. Un champ à écrire porte `avant` et `apres` comme
 *   propriétés présentes ou absentes (absente : le champ n'existe pas de ce côté), ou `avantActuel` (C8 : l'écrivain
 *   prend la valeur actuelle) ; les impossibles (I1, I2) sont des verdicts, rendus à part avec les conflits, pour que
 *   l'import s'arrête avant toute écriture en nommant chaque entité.
 * - PR-IMPORT, R-18 (B3, 24/11 ; plan PR-IMPORT § 4.2, la table au journal du plan, « ## B2c-B3 ») : une œuvre absente
 *   des données de travail qu'un `supprimer` ou un `fusionner` pas encore envoyé a retirée ici n'est recréée ni par C4
 *   ni par C9 : C10, « retirée ici, en attente d'envoi », sans écriture ; le lot suivant de venus porte son retrait.
 * - PR-IMPORT, T1-B4 (25/11 ; journal du plan, « ## Corrections T1, lot L3 ») : R-18 vaut aussi pour ses liens (C10 : sans
 *   fiche, l'écrivain ne saurait les écrire) et ses citations : une citation créée vers une œuvre fusionnée en attente est créée
 *   vers le bout de la chaîne (`creer.itemId`, comme le poste l'avait repointée) ; vers une œuvre supprimée, C10 comme
 *   l'œuvre et ses liens (T2-N2, 25/11 : l'arrêt I3 était une impasse sous RECUPERATION-EN-ATTENTE ; le lot suivant de la V2
 *   retire la citation du site, les données de travail ne l'ayant pas).
 * - SIG-D8 (PR-SIGNALEMENTS § 4.4) : un champ calculé par le constructeur (`CHAMPS_DERIVES` : le ⚠️ d'une œuvre, tiré de
 *   la liste des créateurs signalés) ne se décide pas ici, c'est la liste de venus qui le donne : seul changé, C11 « rien
 *   à importer » ; jamais un conflit ; un champ noté au plan (`champs`, `creer`), que l'écrivain n'écrit pas et que le
 *   contrôle final ne compare pas. Le plan ne dépend pas de ce que venus calcule.
 */
import { canonique } from '../lib/catalog/canonique.ts';
import { CLE } from '../lib/catalog/empreinte.ts';
import type { Table } from '../lib/catalog/empreinte.ts';
import { lireEnSequence } from '../lib/catalog/evenements.ts';
import type { Evenement } from '../lib/catalog/evenements.ts';
import { differences } from '../lib/catalog/lot.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import type { Genre } from './classer.ts';

type Json = Record<string, unknown>;

export class ErreurConflit extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurConflit';
  }
}

/** Un champ à écrire : `avant` et `apres` absents quand le champ n'existe pas de ce côté ; `avantActuel` en C8. */
export interface Champ { champ: string; avant?: unknown; apres?: unknown; avantActuel?: true }

/** Le verdict d'une entité touchée (la table du journal § 23.1.0). */
export type Verdict = { table: Table; cle: string } & (
  | { ligne: 'C1' | 'C3' | 'C8'; quoi: 'importer'; champs: Champ[]; dejaFaits: string[]; marquer: boolean }
  | { ligne: 'C4' | 'C9'; quoi: 'creer'; creer: Json; marquer: boolean }
  | { ligne: 'C5c' | 'C5e'; quoi: 'retirer-lien'; avant: Json }
  | { ligne: 'C5a'; quoi: 'evenement' }
  | { ligne: 'C5b'; quoi: 'sans-effet'; horsCorriger: boolean }
  | { ligne: 'C6' | 'C10' | 'C11'; quoi: 'rien' }
  | { ligne: 'C2' | 'C5d' | 'C7'; quoi: 'conflit'; champs: string[] }
  | { ligne: 'I1' | 'I2'; quoi: 'impossible'; raison: string }
);

export interface EntreeEntite {
  genre: Genre;
  table: Table;
  cle: string;
  /** Les lignes de l'entité dans L, dans l'arrivée A et dans la projection W ; absentes : `undefined`. */
  L?: Json;
  A?: Json;
  W?: Json;
  /** L'entité est dans les données de travail (le `Depot`), qu'elle soit projetée ou non. */
  donnees: boolean;
  /** Un événement de la publication la fait sortir (C5a). */
  sortParEvenement: boolean;
  /** Un épisode dans `retires`. */
  retire: boolean;
  /** R-18 : une œuvre qu'un `supprimer` ou un `fusionner` du journal des identifiants, pas encore envoyé, a retirée ici. */
  retireeEnAttente?: boolean;
  /** T1-B4 : une citation qui cite une œuvre retirée ici en attente d'envoi : le bout de la chaîne de fusions, `null` si elle est supprimée. */
  citeRetiree?: { vers: string | null };
}

/** La valeur d'un champ, comparable : son texte canonique, ou rien s'il manque ; la règle du conflit et du contrôle final (`controle.ts`, F2). */
export const valeur = (l: Json, f: string): string | undefined => (l[f] === undefined ? undefined : canonique(l[f]));
/** Les champs où `a` et `b` diffèrent, la clé de la table exclue, triés. */
function ecarts(t: Table, a: Json, b: Json): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => f !== CLE[t] && valeur(a, f) !== valeur(b, f)).sort();
}
/** SIG-D8 : les champs calculés, jamais écrits dans les données de travail ; leur copie Python est `DERIVES` d'`importer_publication_donnees.py`, gardée par `tests/publieur/ecrivainCles.test.ts`. */
export const CHAMPS_DERIVES: Readonly<Partial<Record<Table, readonly string[]>>> = { oeuvres: ['creatorFlag'] };
export const estDerive = (t: Table, f: string): boolean => CHAMPS_DERIVES[t]?.includes(f) === true;
const champ = (f: string, avant: Json, apres: Json): Champ => ({ champ: f, ...(avant[f] === undefined ? {} : { avant: avant[f] }), ...(apres[f] === undefined ? {} : { apres: apres[f] }) });

/** La table du conflit pour une entité (journal § 23.1.0), pure ; la première règle vraie décide. */
export function jugerEntite(e: EntreeEntite): Verdict {
  const id = { table: e.table, cle: e.cle };
  if (e.genre === 'retour') throw new ErreurConflit(`${e.table} ${e.cle} : un retour n’entre pas dans la table du conflit (DV-07v-4 A)`);
  const { L, A, W } = e;
  if (L === undefined ? A === undefined : A !== undefined && ecarts(e.table, L, A).length === 0) {
    return { ...id, ligne: 'I1', quoi: 'impossible', raison: `${e.table} ${e.cle} : non touchée par la publication (L et A égales ou absentes)` };
  }
  if (W !== undefined && !e.donnees) return { ...id, ligne: 'I2', quoi: 'impossible', raison: `${e.table} ${e.cle} : dans la projection W, absente des données de travail` };
  if (A === undefined) {
    const avant = L as Json;
    if (e.sortParEvenement) return { ...id, ligne: 'C5a', quoi: 'evenement' };
    if (e.table === 'liens' && e.genre === 'conflit-retraits') {
      if (W === undefined) return { ...id, ligne: 'C5e', quoi: 'retirer-lien', avant };
      const d = ecarts(e.table, avant, W);
      return d.length === 0 ? { ...id, ligne: 'C5c', quoi: 'retirer-lien', avant } : { ...id, ligne: 'C5d', quoi: 'conflit', champs: d };
    }
    return { ...id, ligne: 'C5b', quoi: 'sans-effet', horsCorriger: e.genre === 'conflit-retraits' };
  }
  // SIG-D8 : ici, pour qu'une œuvre absente ne soit pas recréée pour son seul ⚠️ (C4), ni dite « retirée ici » (C10).
  if (L !== undefined && ecarts(e.table, L, A).every((f) => estDerive(e.table, f))) return { ...id, ligne: 'C11', quoi: 'rien' };
  const marquer = e.table === 'episodes' && !e.retire;
  // R-18 : là où C4 et C9 la créeraient, une œuvre retirée ici en attente d'envoi ne se recrée pas (C10).
  if (e.retireeEnAttente === true && !e.donnees) return { ...id, ligne: 'C10', quoi: 'rien' };
  if (e.citeRetiree !== undefined && !e.donnees && W === undefined) {
    const { vers } = e.citeRetiree;
    if (vers === null) return { ...id, ligne: 'C10', quoi: 'rien' }; // T2-N2 : le lot suivant de la V2 la retire du site
    return { ...id, ligne: L === undefined ? 'C9' : 'C4', quoi: 'creer', creer: { ...A, itemId: vers }, marquer };
  }
  if (L === undefined) {
    if (W !== undefined) {
      const d = ecarts(e.table, A, W).filter((f) => !estDerive(e.table, f));
      return d.length === 0 ? { ...id, ligne: 'C6', quoi: 'rien' } : { ...id, ligne: 'C7', quoi: 'conflit', champs: d };
    }
    if (!e.donnees) return { ...id, ligne: 'C9', quoi: 'creer', creer: A, marquer };
    const champs = Object.keys(A).filter((f) => f !== CLE[e.table]).sort().map((f): Champ => ({ champ: f, apres: A[f], avantActuel: true }));
    return { ...id, ligne: 'C8', quoi: 'importer', champs, dejaFaits: [], marquer };
  }
  const changes = ecarts(e.table, L, A);
  if (W === undefined) {
    return e.donnees ? { ...id, ligne: 'C3', quoi: 'importer', champs: changes.map((f) => champ(f, L, A)), dejaFaits: [], marquer: false } : { ...id, ligne: 'C4', quoi: 'creer', creer: A, marquer };
  }
  const autres = changes.filter((f) => !estDerive(e.table, f) && valeur(W, f) !== valeur(L, f) && valeur(W, f) !== valeur(A, f));
  if (autres.length > 0) return { ...id, ligne: 'C2', quoi: 'conflit', champs: autres };
  const aEcrire = changes.filter((f) => estDerive(e.table, f) || valeur(W, f) === valeur(L, f));
  return { ...id, ligne: 'C1', quoi: 'importer', champs: aEcrire.map((f) => champ(f, L, A)), dejaFaits: changes.filter((f) => !aEcrire.includes(f)), marquer: false };
}

export interface EntreePublication {
  genre: Genre;
  /** L (les lignes avant la publication) et son arrivée A : `depart.lignes` et `arrivee.lignes` d'une `PublicationLue`. */
  depart: Lignes;
  arrivee: Lignes;
  /** Les événements de son corps (un lot), aucun pour un renvoi complet. */
  evenements: readonly Evenement[];
  /** La projection des données de travail, tenue à jour par les imports précédents. */
  W: Lignes;
  /** La présence d'une entité dans les données de travail ; appelée pour chaque entité touchée. */
  presente: (table: Table, cle: string) => boolean;
  retires: ReadonlySet<string>;
  /** R-18 : les œuvres retirées ici, en attente d'envoi (`oeuvresRetireesEnAttente`, `retraits.ts`) ; absent : aucune. */
  retireesEnAttente?: ReadonlyMap<string, string | null>;
}

/** Les verdicts de chaque entité touchée, dans l'ordre de `differences` ; les conflits et les impossibles à part. */
export interface Jugement { verdicts: Verdict[]; conflits: Verdict[]; impossibles: Verdict[] }

/** La ligne d'une entité dans `l`, chaque table indexée une seule fois (F2 : le jugement et `valeursDuConflit`). */
export function lecteurDeLignes(l: Lignes): (t: Table, cle: string) => Json | undefined {
  const index = new Map<Table, Map<string, Json>>();
  return (t, cle) => {
    const m = index.get(t) ?? new Map(l[t].map((x) => [x[CLE[t]] as string, x]));
    index.set(t, m);
    return m.get(cle);
  };
}

/** Le conflit d'une publication entière (§ 4.6.4, étape 1), pur. Un retour lève (DV-07v-4 A). */
export function jugerPublication(p: EntreePublication): Jugement {
  if (p.genre === 'retour') throw new ErreurConflit('un retour n’entre pas dans la table du conflit (DV-07v-4 A)');
  const sequence = lireEnSequence(p.evenements, p.depart, p.arrivee);
  const sort = (t: Table, cle: string): boolean => {
    if (t === 'episodes') return sequence.episodes.get(cle) === 'retire';
    const etat = t === 'oeuvres' ? sequence.oeuvres.get(cle)?.etat : undefined;
    return etat === 'supprimee' || etat === 'fusionnee';
  };
  const [deL, deA, deW] = [lecteurDeLignes(p.depart), lecteurDeLignes(p.arrivee), lecteurDeLignes(p.W)];
  const verdicts = differences(p.depart, p.arrivee).changements.map((c) => {
    const cle = c.op === 'retirer' ? c.cle : (c.donnees[CLE[c.table]] as string);
    const [l, a] = [deL(c.table, cle), deA(c.table, cle)];
    // T1-B4 : l'œuvre d'un lien, d'une citation : celle de sa ligne d'arrivée (A) ; un lien ou une citation retirés ne créent rien.
    const oeuvre = c.table === 'liens' ? a?.oeuvreId : c.table === 'citations' ? a?.itemId : c.table === 'oeuvres' ? cle : undefined;
    const enAttente = typeof oeuvre === 'string' && p.retireesEnAttente?.has(oeuvre) === true;
    return jugerEntite({
      genre: p.genre, table: c.table, cle, L: l, A: a, W: deW(c.table, cle),
      donnees: p.presente(c.table, cle), sortParEvenement: sort(c.table, cle), retire: c.table === 'episodes' && p.retires.has(cle),
      retireeEnAttente: enAttente && c.table !== 'citations',
      ...(enAttente && c.table === 'citations' ? { citeRetiree: { vers: p.retireesEnAttente?.get(oeuvre as string) ?? null } } : {}),
    });
  });
  return { verdicts, conflits: verdicts.filter((v) => v.quoi === 'conflit'), impossibles: verdicts.filter((v) => v.quoi === 'impossible') };
}
