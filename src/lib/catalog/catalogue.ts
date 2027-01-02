/**
 * Le catalogue public d'une source (PR-03b, `05` § 4 ; plan
 * `pr-03-constructeur.md` § 6.5 et § 16) : les lignes des six tables que venus
 * enverra au site, calculées depuis le corpus et l'état de publication, et les
 * règles qui interdisent de les publier. Ce n'est ni la publication de la V1
 * par Git (`tools/publication.py`), ni ce qui est public (`publication.ts`) :
 * le module calcule et contrôle, il n'écrit rien. L'export, les lots et la
 * ligne de commande sont à PR-03c ; `construireCatalogue` sert aussi au
 * publieur (`publieur/recuperer.ts`) et au rendu en local
 * (`scripts/rendre-catalogue.ts`).
 *
 * Choix qui peuvent surprendre (décisions datées du plan, 15/11, et de PR-03b,
 * 16/11) :
 * - PR03-D21 : avant de lire, les cinq dossiers de collection, le fichier des
 *   redirections et le dossier des vignettes doivent se lire ; `lireCorpus`
 *   rendrait une collection vide en silence, et le lot suivant retirerait tout ;
 * - § 16, m1 : sans départ (`avecDepart` faux, une première publication), une
 *   collection vide parmi les épisodes, les œuvres, les mentions et les recos
 *   est bloquante ; avec un départ, la garde de vague de PR-03c (PR03-D22) la
 *   remplace, qui admet `--retraits-massifs` ;
 * - PR03-D19 et PR03-D24 : les bloquants de lecture, d'identifiant et de
 *   doublon viennent d'`analyser`, une fois chacun, un par fichier ou par
 *   identifiant ; les règles d'`analyser` sont triées par la table
 *   `REGLES_ANALYSER`, et une règle qu'elle ne connaît pas reste bloquante
 *   (décision de PR-03b, F4 : une règle ajoutée plus tard n'est jamais tue) ;
 * - § 16, N1 : les signalements de la normalisation entrent dans le rapport
 *   (dont « porte un identifiant déjà lu », qui nomme le fichier écarté), et
 *   le rapport est trié : deux ordres de fichiers donnent le même ;
 * - PR03-D23 : un écart nouveau au sens de la référence datée est bloquant, un
 *   écart disparu est signalé ;
 * - PR03-Q1, sans réponse d'Étienne : l'option A, un gel sur une citation
 *   publique est bloquant (`gel-en-attente`), puisque la publication ne peut
 *   pas porter la valeur gelée de la carte (COPIE-INTERDITE) ;
 * - PR03-D11 et M5 : une vignette n'est nommée que sur une ligne dont
 *   `youtubeUrl` et `imageUrl` passent le schéma (`vignettesCatalogue.ts`) ;
 *   `vignettes-introuvables` ne compte que les épisodes publiés qui ont une
 *   `imageUrl` : une source neuve doit avoir ses vignettes téléchargées avant
 *   sa première publication, et ce bloquant protège d'un dossier mal désigné ;
 * - PR03-D37 (revue 1 de PR-03b, 16/11) : `type-champ` est bloquante quand
 *   elle touche une entité publiée (une citation ou une œuvre du catalogue),
 *   qu'elle vienne d'`analyser` ou de la normalisation, qui absorberait la
 *   valeur avant le schéma ; un même défaut ne fait qu'un bloquant. Le
 *   blocage porte sur l'entité, pas seulement sur un champ publié : un
 *   `aliases` mal formé, jamais publié, bloque aussi son œuvre, et c'est voulu ;
 * - PR03-D38 (revue 1 de PR-03b, 16/11, amendée au tour 2) : ce que la vue des
 *   pages de la V1 montre et que le catalogue omettrait est bloquant
 *   (`citation-hors-public`, les `omises` de `citationsPubliques`), sauf pour
 *   un épisode retiré ou pas encore publié ;
 * - un identifiant externe hors des 14 de la liste n'est pas publié, comme le
 *   schéma de la V1 le retire aux pages ; il est signalé (PR-03b) ;
 * - `lignes` est toujours rendu, pour le rapport et les mesures ; `catalogue`
 *   ne l'est que sans bloquant : c'est lui seul qui se publie ;
 * - PR-SIGNALEMENTS, SIG-D1 et D4 (« SD-Q1 B » d'Étienne, 1/1/2027) : le ⚠️
 *   d'une œuvre (`creatorFlag`) est calculé ici, depuis le fichier curé et le
 *   seul créateur, jamais lu dans une fiche ; un fichier absent ou faux bloque,
 *   il ne se lit jamais comme « aucun signalement ».
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleLien, TABLES } from './empreinte.ts';
import { lireSignalements, signalementPour } from './creatorFlags.ts';
import type { CreatorFlag } from './creatorFlags.ts';
import type { Table } from './empreinte.ts';
import { estObjet } from './formes.ts';
import { adresseOeuvre, analyser, COLLECTIONS } from './invariants.ts';
import type { Corpus, Json, Rapport } from './invariants.ts';
import { indexer } from './lecture.ts';
import type { DecisionAttributLien } from './liensOeuvre.ts';
import { FICHIER_REDIRECTIONS, lireCorpus } from './lireCorpus.ts';
import type { Oeuvre } from './modele.ts';
import { estEpisodePublic, oeuvresPubliques } from './publication.ts';
import type { EtatPublication } from './publication.ts';
import { cheminReference, comparerReference, lireReference } from './reference.ts';
import type { Reference } from './reference.ts';
import { reglesPublication, trierBloquants, trierSignalements } from './reglesPublication.ts';
import type { Bloquant, Lignes } from './reglesPublication.ts';
import { champsPublies, CLES_EXTERNES_OEUVRE, FORMES_IMBRIQUEES, instantIso, problemesDeLigne, projeter, SCHEMA_DIFFUSEUR, SCHEMA_LIEN } from './schemaPublication.ts';
import { designerVignettes } from './vignettesCatalogue.ts';
import { nettoyer, nouveauJournal } from './valeurs.ts';
import type { Journal, Signalement } from './valeurs.ts';
import { citationsPubliques, normaliserCommeLesPages, refusDeLaVue } from './vuePages.ts';

export interface OptionsCatalogue {
  /** La source du catalogue (`--source`). */
  source: string;
  /** Le dossier des vignettes (`public/vignettes/` du dépôt par défaut, PR03-D35). */
  vignettes: string;
  /** La référence datée des écarts (`tools/data/divergences-connues.json` par défaut). */
  reference: string;
  /** Le fichier des créateurs signalés (`tools/data/creator-flags.json` par défaut) : exigé, aucun appelant ne construit sans (SIG-D5). */
  creatorFlags: string;
  /** Les décisions du lot 5, lues par `decisionsDuLot5` (PR03-D28). */
  decisionsLiens: ReadonlyMap<string, readonly DecisionAttributLien[]>;
  /** `RECO_ARBITRAGES` désignait-elle un dossier : le message de refus dit où chercher. */
  variablePosee: boolean;
  /** Un départ est connu, et la garde de vague de PR-03c s'applique (§ 16, m1). */
  avecDepart?: boolean;
}

export interface ResultatCatalogue {
  /** Les lignes calculées, toujours : à ne jamais publier quand `bloquants` n'est pas vide. */
  lignes: Lignes;
  /** Les lignes publiables : présentes seulement sans aucun bloquant. */
  catalogue?: Lignes;
  bloquants: Bloquant[];
  signalements: Signalement[];
  /** Les corrections C1 comptées (R-V2…), normalisation comprise. */
  corrections: Record<string, number>;
  comptes: Record<Table, number>;
}

/**
 * Les chemins par défaut, sous la racine du dépôt, du dossier des vignettes
 * (PR03-D35), de la référence datée des écarts et des créateurs signalés : une
 * seule définition, que lisent le constructeur
 * (`scripts/construire-publication-options.ts`), le publieur et le rendu en
 * local (revue 1 de PR-04b-1, F2). Sur venus, `tools/data` de l'image est le
 * montage en lecture seule de `donnees-outils` (`compose.yml`).
 */
export function cheminsParDefaut(racine: string): { vignettes: string; reference: string; creatorFlags: string } {
  return { vignettes: join(racine, 'public', 'vignettes'), reference: cheminReference(racine), creatorFlags: join(racine, 'tools', 'data', 'creator-flags.json') };
}

/** Ce que deviennent les règles bloquantes d'`analyser` dans une publication (PR03-D24). */
export const REGLES_ANALYSER: Readonly<Record<string, 'gardee' | 'remplacee' | 'par-construction' | 'publiee'>> = {
  lecture: 'gardee', 'sans-id': 'gardee', doublon: 'gardee', 'format-identifiant': 'gardee',
  'redirection-format': 'gardee', 'redirection-chaine': 'gardee',
  'redirection-source-vivante-avec-page': 'remplacee',
  'brouillon-public': 'par-construction', 'mention-oeuvre-absente': 'par-construction',
  'mention-episode-absent': 'par-construction', 'reco-episode-absent': 'par-construction',
  'recommendedBy-sur-oeuvre': 'par-construction', 'type-champ': 'publiee',
};
const RAISONS = {
  remplacee: 'remplacée par REDIR sur les lignes publiées',
  'par-construction': 'vraie par construction : seules les citations validées et leurs clés étrangères publiées sont publiées',
  publiee: 'sur une entité que le catalogue ne publie pas',
} as const;
/** Les entités publiées, par leur identifiant : `type-champ` y est bloquante (PR03-D37). */
export interface Publiees {
  citations: ReadonlySet<string>;
  oeuvres: ReadonlySet<string>;
}
const AUCUNE: Publiees = { citations: new Set(), oeuvres: new Set() };
const ID_ANALYSER = /^(recos|mentions|items):([^.]*)\.(.+)$/;
const COLLECTIONS_NON_VIDES = ['episodes', 'items', 'mentions', 'recos'] as const;

const vides = (): Lignes => Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes;
const compter = (l: Lignes): Record<Table, number> => Object.fromEntries(TABLES.map((t) => [t, l[t].length])) as Record<Table, number>;

/** PR03-D21 : chaque dossier et fichier dont le catalogue dépend se lit ; sinon un bloquant par chemin. */
function cheminsIllisibles(contenu: string, vignettes: string): Bloquant[] {
  const bloquants: Bloquant[] = [];
  const essayer = (chemin: string, lire: (p: string) => unknown): void => {
    try {
      lire(chemin);
    } catch (e) {
      bloquants.push({ regle: 'source-manquante', cle: chemin, message: `illisible : ${(e as Error).message}` });
    }
  };
  for (const c of COLLECTIONS) essayer(join(contenu, c), readdirSync);
  essayer(join(contenu, FICHIER_REDIRECTIONS), readFileSync);
  essayer(vignettes, readdirSync);
  return bloquants;
}

/**
 * Le catalogue depuis un dossier de contenu ; s'arrête avant de lire si un
 * chemin manque (PR03-D21). L'état peut se tirer du corpus lu (PR-03c, 16/11 :
 * `--amorcage` publie tous ses épisodes, sans lire le corpus deux fois).
 */
export function construireCatalogue(contenu: string, etat: EtatPublication | ((corpus: Corpus) => EtatPublication), options: OptionsCatalogue): ResultatCatalogue {
  const manquants = cheminsIllisibles(contenu, options.vignettes);
  if (manquants.length > 0) return { lignes: vides(), bloquants: manquants, signalements: [], corrections: {}, comptes: compter(vides()) };
  const corpus = lireCorpus(contenu);
  return construireCatalogueDepuisCorpus(corpus, typeof etat === 'function' ? etat(corpus) : etat, options);
}

/** Le catalogue depuis un corpus déjà lu (§ 16, N1 : le test de l'ordre inversé le lui passe). */
export function construireCatalogueDepuisCorpus(corpus: Corpus, etat: EtatPublication, options: OptionsCatalogue): ResultatCatalogue {
  const { source } = options;
  const bloquants: Bloquant[] = [];
  const journal = nouveauJournal();
  const lignes = vides();

  const n = normaliserCommeLesPages(corpus, options.decisionsLiens);
  journal.signalements.push(...n.signalements);
  for (const r of refusDeLaVue(n, options.variablePosee)) bloquants.push({ regle: 'vue', message: r });

  const { publiques, omises } = citationsPubliques(n, corpus, etat);
  const deLaSource = publiques.filter((p) => p.citation.sourceId === source);
  for (const o of omises) {
    if (o.sourceId === source) bloquants.push({ regle: 'citation-hors-public', table: 'citations', cle: o.id, message: `${o.motif} (PR03-D38)` });
  }
  for (const p of deLaSource) {
    lignes.citations.push(projeter(p.citation as unknown as Json, champsPublies('citations')));
    if (p.gel === undefined) continue;
    bloquants.push({
      regle: 'gel-en-attente', table: 'citations', cle: p.citation.id, champ: Object.keys(p.gel).sort().join(', '),
      message: 'la carte garde une valeur de la reco en attente de décision (PR03-Q1) : la publication ne peut pas la porter',
    });
  }
  const oeuvres = [...oeuvresPubliques(deLaSource.map((p) => p.citation), etat)].sort();
  const signales = createursSignales(options.creatorFlags, bloquants);
  const portes = new Set(oeuvres.map((id) => ajouterOeuvre(n.modele.oeuvres.get(id) as Oeuvre, lignes, journal, signales)));
  signalerSansOeuvre(signales, portes, journal);
  const publiees: Publiees = { citations: new Set(deLaSource.map((p) => p.citation.id)), oeuvres: new Set(oeuvres) };
  controlerCorpus(corpus, options, bloquants, journal, publiees);
  bloquants.push(...typeChampAbsorbe(n.signalements, publiees, bloquants, deLaSource.map((p) => p.citation)));
  ajouterEpisodes(corpus, etat, options, lignes, bloquants, journal);
  ajouterSource(corpus, source, lignes, bloquants, journal);
  for (const [de, vers] of Object.entries(corpus.redirections).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const a = adresseOeuvre(de);
    const b = adresseOeuvre(vers);
    // Un format invalide est déjà bloqué par `redirection-format`, gardée.
    if (a === null || b === null || a.source !== source) continue;
    if (b.source !== source) bloquants.push({ regle: 'REDIR', table: 'redirections', cle: a.oeuvre, message: `redirection vers une autre source (${vers})` });
    else lignes.redirections.push({ de: a.oeuvre, vers: b.oeuvre });
  }

  const regles = reglesPublication(lignes, source);
  bloquants.push(...regles.bloquants);
  journal.signalements.push(...regles.signalements);
  const corrections = { ...n.corrections };
  for (const [r, k] of Object.entries(journal.corrections)) corrections[r] = (corrections[r] ?? 0) + k;
  const resultat: ResultatCatalogue = {
    lignes, bloquants: trierBloquants(bloquants), signalements: trierSignalements(journal.signalements), corrections, comptes: compter(lignes),
  };
  if (bloquants.length === 0) resultat.catalogue = lignes;
  return resultat;
}

/** PR03-D19 et D24 : les violations d'`analyser`, une par identifiant, en bloquants (règles gardées ou inconnues) ou en signalements. */
export function trierAnalyse(
  a: Pick<Rapport, 'bloquants' | 'avertissements'>, publiees: Publiees = AUCUNE,
): { bloquants: Bloquant[]; signalements: Signalement[] } {
  const bloquants: Bloquant[] = [];
  const signalements: Signalement[] = [];
  for (const v of a.bloquants) {
    const sort = Object.hasOwn(REGLES_ANALYSER, v.regle) ? REGLES_ANALYSER[v.regle] : undefined;
    for (const id of v.ids.length > 0 ? v.ids : [undefined]) {
      const m = sort === 'publiee' ? ID_ANALYSER.exec(id ?? '') : null;
      const table = m === null ? undefined : m[1] === 'items' ? 'oeuvres' : 'citations';
      if (m !== null && table !== undefined && publiees[table].has(m[2])) {
        bloquants.push({ regle: v.regle, table, cle: m[2], champ: m[3], message: `${v.message} : la normalisation absorberait la valeur (PR03-D37)` });
      } else if (sort === 'gardee' || sort === undefined) {
        const message = sort === undefined ? `${v.message} (règle d’analyser inconnue du constructeur : bloquante)` : v.message;
        bloquants.push(id === undefined ? { regle: v.regle, message } : { regle: v.regle, cle: id, message });
      } else {
        signalements.push({ regle: v.regle, entite: id ?? '', detail: `${v.message} (${RAISONS[sort]})` });
      }
    }
  }
  for (const v of a.avertissements) for (const id of v.ids) signalements.push({ regle: v.regle, entite: id, detail: v.message });
  return { bloquants, signalements };
}

/**
 * PR03-D37 : les `type-champ` de la normalisation (lecteur de `lecture.ts`) sur
 * une entité publiée, sauf celles qu'`analyser` a déjà bloquées sur le même
 * champ : un défaut, un bloquant (F8). Une œuvre n'est pas bloquée sur un champ
 * quand une citation publiée qui la cite l'est déjà : le lien illisible d'une
 * reco se voit sur la reco et sur la fusion de l'œuvre (tour 2 de la revue).
 */
function typeChampAbsorbe(
  signalements: readonly Signalement[], publiees: Publiees, deja: readonly Bloquant[], citations: readonly { id: string; itemId: string }[],
): Bloquant[] {
  const cle = (id: string, champ: string): string => `${id}|${champ.split('.')[0]}`;
  const vus = new Set(deja.filter((b) => b.regle === 'type-champ').map((b) => cle(b.cle as string, b.champ as string)));
  const bloquants: Bloquant[] = [];
  const parCitation = (oeuvre: string, champ: string): boolean => citations.some((c) => c.itemId === oeuvre && vus.has(cle(c.id, champ)));
  for (const s of signalements) {
    if (s.regle !== 'type-champ') continue;
    const table = publiees.citations.has(s.entite) ? 'citations' : publiees.oeuvres.has(s.entite) ? 'oeuvres' : undefined;
    const champ = s.detail.replace(/^reco : /, '').split(' ')[0];
    if (table === undefined || vus.has(cle(s.entite, champ)) || (table === 'oeuvres' && parCitation(s.entite, champ))) continue;
    vus.add(cle(s.entite, champ));
    bloquants.push({ regle: 'type-champ', table, cle: s.entite, champ, message: `${s.detail} : la valeur serait absorbée par la normalisation (PR03-D37)` });
  }
  return bloquants;
}

/** PR03-D19, D23, D24 et § 16 m1 : les règles d'`analyser` gardées, la référence datée, les collections vides. */
function controlerCorpus(corpus: Corpus, options: OptionsCatalogue, bloquants: Bloquant[], journal: Journal, publiees: Publiees): void {
  const a = analyser(corpus);
  const trie = trierAnalyse(a, publiees);
  bloquants.push(...trie.bloquants);
  journal.signalements.push(...trie.signalements);
  // Revue 1, point 13 : seule la lecture fait une « référence illisible » ; une panne du cliquet remonte (F4).
  let reference: Reference | undefined;
  try {
    reference = lireReference(readFileSync(options.reference, 'utf8'));
  } catch (e) {
    bloquants.push({ regle: 'reference', cle: options.reference, message: `référence illisible : ${(e as Error).message}` });
  }
  if (reference !== undefined) {
    const { nouveaux, disparus } = comparerReference(a.ecarts, reference.ecarts);
    for (const e of nouveaux) bloquants.push({ regle: 'ecart-nouveau', cle: e.id, champ: e.champ, message: `écart ${e.classe} absent de la référence datée` });
    for (const e of disparus) journal.signalements.push({ regle: 'ecart-disparu', entite: e.id, detail: `${e.champ} (${e.classe}) : à retirer de la référence` });
  }
  if (options.avecDepart === true) return;
  for (const c of COLLECTIONS_NON_VIDES) {
    if (corpus[c].length === 0) bloquants.push({ regle: 'collection-vide', cle: c, message: 'collection vide, sans départ pour la garde de vague' });
  }
}

/** SIG-D4 : les créateurs signalés, par nom normalisé ; un fichier faux rend un bloquant par problème et aucun nom. */
function createursSignales(chemin: string, bloquants: Bloquant[]): ReadonlyMap<string, CreatorFlag> {
  const lu = lireSignalements(chemin);
  if (lu.ok) return lu.index;
  for (const message of lu.problemes) bloquants.push({ regle: 'signalements', cle: chemin, message });
  return new Map();
}

/** Une entrée du fichier qu'aucune œuvre publiée ne porte est une remarque, par son rang, sans nom (SIG-D4). */
function signalerSansOeuvre(signales: ReadonlyMap<string, CreatorFlag>, portes: ReadonlySet<CreatorFlag | null>, journal: Journal): void {
  // L'index garde l'ordre du fichier, et les orthographes d'une entrée désignent le même objet.
  [...new Set(signales.values())].forEach((entree, i) => {
    if (portes.has(entree)) return;
    journal.signalements.push({ regle: 'signalement-sans-oeuvre', entite: `entrée ${i + 1}`, detail: 'aucune œuvre publiée de la source n’a ce créateur' });
  });
}

/** La ligne de l'œuvre et ses liens, rangés 0, 1, 2… dans chaque liste (PR03-D8) ; rend le signalement qu'elle porte. */
function ajouterOeuvre(o: Oeuvre, lignes: Lignes, journal: Journal, signales: ReadonlyMap<string, CreatorFlag>): CreatorFlag | null {
  const ligne = projeter(o as unknown as Json, champsPublies('oeuvres'));
  // Les trois champs un à un : `names`, les orthographes de la personne, ne se publie pas. Sans signalement, aucun champ.
  const signale = signalementPour(signales, o.creator);
  if (signale !== null) ligne.creatorFlag = { situation: signale.situation, source: signale.source, severity: signale.severity };
  if (estObjet(o.externalIds)) {
    const ids = projeter(o.externalIds, CLES_EXTERNES_OEUVRE);
    for (const cle of Object.keys(o.externalIds)) {
      if (!(cle in ids)) journal.signalements.push({ regle: 'identifiant-non-publie', entite: o.id, detail: `externalIds.${cle} : hors des 14 clés publiées` });
    }
    if (Object.keys(ids).length > 0) ligne.externalIds = ids;
    else delete ligne.externalIds;
  }
  lignes.oeuvres.push(ligne);
  lignes.liens.push(...liensDe(o));
  return signale;
}

/**
 * Les lignes des liens d'une œuvre, rangés 0, 1, 2… dans chaque liste (PR03-D8). Exportée pour la présence d'un lien
 * dans les données de travail de venus (PR-07v-5b, PR07v-D186) : une seule règle de la clé d'un lien (F2).
 */
export function liensDe(o: Oeuvre): Json[] {
  const listes = [['lien', o.links, SCHEMA_LIEN], ['perso', o.customLinks, SCHEMA_LIEN], ['diffuseur', o.watchProviders, SCHEMA_DIFFUSEUR]] as const;
  return listes.flatMap(([liste, liens, schema]) => (liens ?? []).map((l, rang) => {
    const region = typeof l.region === 'string' ? l.region : undefined;
    const id = cleLien({ oeuvreId: o.id, liste, url: l.url, region });
    return projeter({ ...(l as unknown as Json), id, oeuvreId: o.id, liste, rang }, Object.keys(schema.shape));
  }));
}

/** Les épisodes publics de la source, nettoyés, leur date en instant, leurs vignettes désignées. */
function ajouterEpisodes(corpus: Corpus, etat: EtatPublication, options: OptionsCatalogue, lignes: Lignes, bloquants: Bloquant[], journal: Journal): void {
  // Le journal d'`indexer` est écarté : `analyser` et la normalisation portent déjà ces faits (M1).
  let avecImage = 0;
  let trouvees = 0;
  for (const [guid, brute] of indexer(corpus.episodes, 'guid', 'episodes', nouveauJournal())) {
    if (brute.sourceId !== options.source || !estEpisodePublic({ guid }, etat)) continue;
    const e = nettoyer(brute, guid, journal);
    const ligne = projeter(e, champsPublies('episodes'));
    delete ligne.vignettes;
    if (e.date !== undefined) ligne.date = instantIso(e.date) ?? e.date;
    lignes.episodes.push(ligne);
    if (problemesDeLigne('episodes', ligne).some((p) => p.champ === 'youtubeUrl' || p.champ === 'imageUrl')) continue;
    const { vignettes, trouvee } = designerVignettes(ligne, guid, options.vignettes, bloquants);
    if (vignettes !== undefined) ligne.vignettes = vignettes;
    if (typeof ligne.imageUrl !== 'string') continue;
    avecImage += 1;
    if (trouvee) trouvees += 1;
  }
  if (avecImage > 0 && trouvees === 0) {
    bloquants.push({ regle: 'vignettes-introuvables', cle: options.vignettes, message: `aucun des ${avecImage} épisodes publiés qui ont une imageUrl n’a de vignette dans ce dossier` });
  }
}

/** La ligne de la seule source du catalogue (PR03-D35 : absente, elle est bloquante). */
function ajouterSource(corpus: Corpus, source: string, lignes: Lignes, bloquants: Bloquant[], journal: Journal): void {
  const brute = indexer(corpus.sources, 'id', 'sources', nouveauJournal()).get(source);
  if (brute === undefined) {
    bloquants.push({ regle: 'source-absente', table: 'sources', cle: source, message: 'source absente du corpus : aucun catalogue vide' });
    return;
  }
  const d = nettoyer(brute, source, journal);
  const ligne = projeter(d, champsPublies('sources'));
  if (estObjet(d.theme)) {
    const { colors } = d.theme;
    ligne.theme = projeter({ colors: estObjet(colors) ? projeter(colors, Object.keys(FORMES_IMBRIQUEES.couleurs.shape)) : colors }, ['colors']);
  }
  if (Array.isArray(d.support)) {
    ligne.support = d.support.map((x) => (estObjet(x) ? projeter(x, Object.keys(FORMES_IMBRIQUEES.soutien.shape)) : x));
  }
  lignes.sources.push(ligne);
}
