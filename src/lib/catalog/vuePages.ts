/**
 * La vue des pages (lot 8, `05` § 3) : ce que les pages lisent des recos et
 * des œuvres, calculé par le modèle.
 *
 * - Le corpus est celui que le site charge : les entrées des collections,
 *   chacune lue depuis son fichier, puisque le modèle compare les valeurs
 *   écrites, avant les défauts du schéma. Une entrée sans fichier, construite
 *   en mémoire, est prise telle quelle.
 * - `normaliser()` le lit avec la forme fixe et les décisions du lot 5, comme
 *   l'outil du lot 5 et l'amorçage de la V2 (PR-IMPORT).
 * - Les décisions du lot 5 restent hors du dépôt (`02` § 3.3) : la variable
 *   `RECO_ARBITRAGES` désigne leur dossier (L8-3 A).
 * - Chaque citation publique reçoit sa vue (`vueReco`, `02` § 11), gels
 *   compris : la carte d'un écart encore en attente garde les valeurs de sa
 *   reco.
 *
 * La vue est refusée, et la construction s'arrête, quand une page montrerait
 * autre chose que ce que le modèle a décidé : des liens encore à trancher,
 * qui videraient la fiche de leur œuvre ; une décision périmée ou en double ;
 * un champ de vue qu'aucun écart n'explique.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Corpus, Entree, Json } from './invariants.ts';
import type { DecisionAttributLien } from './liensOeuvre.ts';
import { lireJson } from './lireCorpus.ts';
import { lireDecisionsLot5 } from './lotLiensOeuvre.ts';
import { CHAMPS_VUE_RECO, formeReco, vueReco } from './modele.ts';
import type { Citation, Gel, Oeuvre } from './modele.ts';
import { normaliser } from './normaliser.ts';
import type { ResultatNormalisation } from './normaliser.ts';
import { estCitationPublique, estEpisodePublic, etatAmorcage } from './publication.ts';
import type { EtatPublication } from './publication.ts';

/** La variable qui désigne le dossier des fichiers d'arbitrage (L8-3 A). */
export const VARIABLE_ARBITRAGES = 'RECO_ARBITRAGES';
export const FICHIER_LOT5 = /^lot5-decisions-.+\.json$/;

/** Ce que la vue lit d'une entrée de collection d'Astro. */
export interface EntreeLue {
  id: string;
  /** Le fichier de l'entrée, depuis la racine du projet ; absent pour une entrée en mémoire. */
  filePath?: string;
  data: unknown;
}

export interface CollectionsLues {
  episodes: readonly EntreeLue[];
  recos: readonly EntreeLue[];
  items: readonly EntreeLue[];
  mentions: readonly EntreeLue[];
}

export interface VuePages {
  /** La vue de chaque citation publique, dans la forme que le schéma des recos donne aux pages. */
  recos: ReadonlyMap<string, Json>;
  /** Les œuvres du modèle : la fiche y lit ses liens (`liensDeFiche`). */
  oeuvres: ReadonlyMap<string, Oeuvre>;
}

function entree(e: EntreeLue, racine: string): Entree {
  if (e.filePath === undefined) return { chemin: e.id, donnees: e.data as Json };
  return { chemin: e.filePath, ...lireJson(resolve(racine, e.filePath)) };
}

/** Le corpus du modèle, depuis les entrées que le site charge. */
export function corpusDesEntrees(c: CollectionsLues, racine: string): Corpus {
  const lire = (es: readonly EntreeLue[]) => es.map((e) => entree(e, racine));
  return { sources: [], episodes: lire(c.episodes), recos: lire(c.recos), items: lire(c.items), mentions: lire(c.mentions), redirections: {} };
}

/**
 * Les décisions du lot 5, lues dans le seul `lot5-decisions-*.json` du dossier
 * que désigne `RECO_ARBITRAGES`. Sans la variable, aucune : si le corpus en
 * demande, la vue le dit et s'arrête (`refusDeLaVue`). Un serveur qui rend des
 * recos à la demande depuis le corpus (`api/report`) la lit aussi à l'exécution.
 */
export function decisionsDuLot5(env: Readonly<Record<string, string | undefined>>, lire: (chemin: string) => Buffer = readFileSync): ReadonlyMap<string, readonly DecisionAttributLien[]> {
  const dossier = env[VARIABLE_ARBITRAGES];
  if (dossier === undefined || dossier === '') return new Map();
  let noms: string[];
  try {
    noms = readdirSync(dossier).filter((n) => FICHIER_LOT5.test(n));
  } catch (err) {
    throw new ErreurDecisionsLot5(`${VARIABLE_ARBITRAGES} (${dossier}) : dossier illisible, ${(err as Error).message}`);
  }
  if (noms.length !== 1) {
    throw new ErreurDecisionsLot5(`${VARIABLE_ARBITRAGES} (${dossier}) : un seul fichier lot5-decisions-*.json est attendu, ${noms.length} trouvé(s)`);
  }
  let texte: string;
  try {
    texte = lire(join(dossier, noms[0])).toString('utf8');
  } catch (err) {
    throw new ErreurDecisionsLot5(`${join(dossier, noms[0])} : illisible, ${(err as Error).message}`);
  }
  const lues = lireDecisionsLot5(texte);
  if (lues.problemes.length > 0) throw new ErreurDecisionsLot5(`${join(dossier, noms[0])} : ${lues.problemes.join(' ; ')}`);
  return lues.decisions;
}

/**
 * La règle des arbitrages, écrite une fois (PR-07v-5b, revue 1, R-3, F2) : `--arbitrages` l'emporte sur la variable
 * `RECO_ARBITRAGES` ; rend les décisions et dit si le dossier est posé (`variablePosee`). Le constructeur
 * (`scripts/construire-publication.ts`) et la vue de l'import (`vueDuCorpus`) l'appellent tous deux ; une
 * configuration illisible lève `ErreurDecisionsLot5`, que chacun rend à sa façon. `lire` (facultatif, N2-4) : celui qui
 * veut les octets jugés (l'amorçage les hache) les reçoit de la lecture même, sans relire le fichier.
 */
export function arbitragesDe(option: string | undefined, env: Readonly<Record<string, string | undefined>>, lire?: (chemin: string) => Buffer): { decisionsLiens: ReturnType<typeof decisionsDuLot5>; variablePosee: boolean } {
  const variable = option === undefined ? env : { [VARIABLE_ARBITRAGES]: option };
  return { decisionsLiens: decisionsDuLot5(variable, lire), variablePosee: (variable[VARIABLE_ARBITRAGES] ?? '') !== '' };
}

/**
 * Une configuration des décisions du lot 5 illisible : la seule erreur que
 * `decisionsDuLot5` lève exprès. Le constructeur la rend en erreur de
 * configuration (code 2), et laisse remonter toute autre (revue 1 de PR-03c, F6).
 */
export class ErreurDecisionsLot5 extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurDecisionsLot5';
  }
}

/**
 * Ce qui, dans le modèle, interdit de montrer la vue ; `variablePosee` dit si
 * `RECO_ARBITRAGES` désignait un dossier, pour dire où chercher.
 */
export function refusDeLaVue(n: ResultatNormalisation, variablePosee: boolean): string[] {
  const refus: string[] = [];
  const aTrancher = n.ecarts.filter((e) => e.lot === 5 && e.champ === 'links' && !e.appliquee).map((e) => e.entite);
  if (aTrancher.length > 0) {
    const ou = variablePosee ? 'le fichier de décisions du lot 5 ne les tranche pas' : `${VARIABLE_ARBITRAGES} n’est pas posée`;
    refus.push(`liens à trancher (lot 5) sur ${aTrancher.join(', ')} : sans décision, leurs fiches perdraient leurs liens ; ${ou}`);
  }
  // La source d'une reco reste celle que le schéma a lue, une référence : une vue qui la change ne s'afficherait pas.
  for (const e of n.ecarts) {
    if (e.champ === 'sourceId' && e.appliquee) refus.push(`source changée par un écart appliqué : ${e.entite} (la page la garderait sous l’ancienne)`);
  }
  for (const a of n.attributsLiensPerimes) refus.push(`décision du lot 5 prise sur d’autres valeurs que celles du corpus : ${a.oeuvre} ${a.attribut}`);
  for (const a of n.decisionsLiensEnDouble) refus.push(`décision du lot 5 en double : ${a.oeuvre} ${a.attribut}`);
  for (const x of n.inexpliques) refus.push(`champ de vue sans écart pour l’expliquer : ${x.id} ${x.champ}`);
  return refus;
}

/** La normalisation que lisent les pages : la forme fixe et les décisions du lot 5 (le constructeur la reprend, F2). */
export function normaliserCommeLesPages(corpus: Corpus, decisions: ReadonlyMap<string, readonly DecisionAttributLien[]>): ResultatNormalisation {
  return normaliser(corpus, { decisionsLiens: decisions, formeFixe: true });
}

/** Une citation publique, son œuvre au modèle et son gel éventuel. */
export interface CitationPublique {
  citation: Citation;
  oeuvre: Oeuvre;
  gel?: Gel;
}

/**
 * La sélection des citations publiques, une seule pour la vue des pages et
 * pour le constructeur (PR03-D25 ; § 16 du plan, I3 et m6 ; PR-03b, 16/11) :
 * la mention et la reco validées, l'œuvre au modèle, et
 * `estCitationPublique(c, etat)`. Dans l'ordre des citations du modèle.
 *
 * `horsPublic` : les recos validées dont la citation est au modèle mais qu'une
 * autre condition que l'état écarte (la mention n'est pas validée, l'œuvre
 * manque). La page les montrerait avec leurs valeurs de la V1 : la vue les
 * refuse, le constructeur les bloque (`citation-hors-public`). L'état n'y
 * entre pas : une citation d'un épisode retiré n'est pas une anomalie.
 *
 * `omises` (PR03-D38, revue 1 de PR-03b, 16/11) : tout ce que la vue des pages
 * de la V1 montre et que la sélection laisse de côté pour une autre raison que
 * l'état, que le constructeur bloque : `horsPublic` ; une reco validée sans
 * citation au modèle (sans mention, ou une mention sans `itemId`, sans
 * `sourceRef.episodeGuid` ou sans `sourceRef.sourceId`) ; une citation admise
 * dont l'épisode est vide ou manque au corpus, et que l'état ne publie pas ;
 * une mention validée dont la reco est écartée ou absente, que la fiche de la
 * V1 montre (`isVisibleMention`). La vue n'en refuse que `horsPublic`.
 * Amendement (tour 2 de la revue) : un épisode retiré ou pas encore publié ne
 * bloque pas les cas de la reco validée sans citation et de la mention validée
 * sans reco validée ; un épisode public, sans GUID lisible ou absent du corpus,
 * oui.
 */
export function citationsPubliques(
  n: ResultatNormalisation, corpus: Corpus, etat: EtatPublication,
): { publiques: CitationPublique[]; horsPublic: string[]; omises: Omission[] } {
  const recosValidees = new Map<string, unknown>();
  for (const e of corpus.recos) if (e.donnees?.status === 'validated' && typeof e.donnees.id === 'string') recosValidees.set(e.donnees.id, e.donnees.sourceId);
  const guids = new Set(corpus.episodes.map((e) => e.donnees?.guid));
  // Amendement de PR03-D38 (tour 2 de la revue de PR-03b, 16/11) : (a) et (c) ne
  // bloquent que pour un épisode public, sans GUID lisible ou absent du corpus
  // (tour 3) ; un épisode retiré ou pas encore publié ne bloque pas toute la
  // source (un retrait urgent passe).
  const bloque = (guid: unknown): boolean => typeof guid !== 'string' || guid === '' || !guids.has(guid) || estEpisodePublic({ guid }, etat);
  const episodeDeReco = new Map<string, unknown>();
  for (const e of corpus.recos) if (typeof e.donnees?.id === 'string') episodeDeReco.set(e.donnees.id, e.donnees.episodeGuid);
  const publiques: CitationPublique[] = [];
  const admises = new Set<string>();
  const omises: Omission[] = [];
  for (const [id, c] of n.modele.citations) {
    const o = n.modele.oeuvres.get(c.itemId);
    if (c.status === 'validated' && o !== undefined && !recosValidees.has(id) && bloque(c.episodeGuid)) {
      omises.push({ id, sourceId: c.sourceId, motif: 'mention validée dont la reco n’est pas validée ou manque : la fiche de la V1 la montre' });
    }
    if (c.status !== 'validated' || !recosValidees.has(id) || o === undefined) continue;
    admises.add(id);
    if (!estCitationPublique(c, etat)) {
      if (c.episodeGuid === '' || !guids.has(c.episodeGuid)) omises.push({ id, sourceId: c.sourceId, motif: 'épisode vide ou absent du corpus : la vue des pages la montre' });
      continue;
    }
    const gel = n.modele.gels.get(id);
    publiques.push(gel === undefined ? { citation: c, oeuvre: o } : { citation: c, oeuvre: o, gel });
  }
  // Une reco validée sans mention reste la carte de la V1 : l'invariant l'avertit
  // seulement (« la carte existe, la fiche ne la compte pas »), le modèle n'en a rien.
  const horsPublic = [...recosValidees.keys()].filter((id) => n.modele.citations.has(id) && !admises.has(id));
  for (const id of horsPublic) omises.push({ id, sourceId: n.modele.citations.get(id)?.sourceId, motif: 'reco validée dont la mention n’est pas validée ou dont l’œuvre manque' });
  for (const [id, sourceId] of recosValidees) {
    if (!n.modele.citations.has(id) && bloque(episodeDeReco.get(id))) omises.push({ id, sourceId, motif: 'reco validée sans citation au modèle (mention absente, ou sans œuvre, épisode ou source)' });
  }
  return { publiques, horsPublic, omises };
}

/** Une citation que la vue de la V1 montre et que la sélection laisse de côté (PR03-D38). */
export interface Omission {
  id: string;
  sourceId: unknown;
  motif: string;
}

/**
 * La vue des pages, ou une erreur qui dit pourquoi aucune page ne doit la
 * montrer. Outre `refusDeLaVue` : un fichier du corpus illisible, dont la vue
 * serait faite sans lui ; une reco validée dont la mention ne l'est pas, que
 * le modèle laisse hors du public et que la page montrerait avec ses valeurs
 * de la V1.
 *
 * L'état est « tout est public » (PR03-D25) : `etatAmorcage` des épisodes du
 * corpus et des épisodes de toutes les citations, ce qui garde la sélection
 * d'avant PR-03b, même pour une citation dont l'épisode manquerait (un
 * orphelin, qu'`analyser` bloque dans la CI). Seule différence possible : une
 * citation d'`episodeGuid` vide n'est plus publique ; `analyser` la bloque
 * déjà (`mention-episode-absent`), et le corpus n'en a aucune.
 */
export function calculerVuePages(
  corpus: Corpus, decisions: ReadonlyMap<string, readonly DecisionAttributLien[]>, variablePosee: boolean,
): VuePages {
  const n = normaliserCommeLesPages(corpus, decisions);
  const illisibles = [corpus.episodes, corpus.recos, corpus.items, corpus.mentions].flat().filter((e) => e.erreur !== undefined);
  const refus = [...illisibles.map((e) => `fichier illisible : ${e.chemin} (${e.erreur})`), ...refusDeLaVue(n, variablePosee)];
  const guids = [...corpus.episodes.map((e) => e.donnees?.guid), ...[...n.modele.citations.values()].map((c) => c.episodeGuid)];
  const etat = etatAmorcage(guids.filter((g): g is string => typeof g === 'string'));
  const { publiques, horsPublic } = citationsPubliques(n, corpus, etat);
  const recos = new Map<string, Json>();
  for (const p of publiques) recos.set(p.citation.id, formeReco(vueReco(p.citation, p.oeuvre, p.gel)));
  if (horsPublic.length > 0) refus.push(`reco validée hors du public du modèle : ${horsPublic.join(', ')}`);
  if (refus.length > 0) throw new Error(`Vue des pages refusée : ${refus.join(' ; ')}`);
  return { recos, oeuvres: n.modele.oeuvres };
}

/** L'œuvre du modèle d'une fiche, ou une erreur qui la nomme. */
export function oeuvreDuModele(oeuvres: ReadonlyMap<string, Oeuvre>, id: string): Oeuvre {
  const o = oeuvres.get(id);
  if (o === undefined) throw new Error(`œuvre ${id} absente du modèle : sa fiche ne peut pas montrer ses liens`);
  return o;
}

/**
 * L'identité d'une reco : elle reste celle que le schéma a lue. `sourceId` y
 * est une référence ; `refusDeLaVue` garde qu'aucun écart ne la change.
 */
const IDENTITE = new Set(['id', 'sourceId']);
// R4 B (27/11) : `releaseDate` n'est pas un champ de la vue comparé (`CHAMPS_VUE_RECO`), mais la page statique
// doit dire la date de la fiche, comme l'instantané, et non le miroir de la carte (PR05-D27) ; absente de la vue, elle est retirée.
// SIG-D1 : de même `creatorFlag`, calculé : celui qu'une carte porterait est retiré.
const CHAMPS_REMPLACES = [...CHAMPS_VUE_RECO.filter((c) => !IDENTITE.has(c)), 'releaseDate', 'creatorFlag'];

/** Les données d'une reco, lues par le schéma, avec les champs de sa vue ; les autres restent. */
export function appliquerVue<T extends object>(data: T, vue: Json): T {
  const sortie: Json = { ...(data as Json) };
  for (const champ of CHAMPS_REMPLACES) {
    if (vue[champ] === undefined) delete sortie[champ];
    else sortie[champ] = vue[champ];
  }
  return sortie as T;
}
