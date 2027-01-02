/**
 * Le lot 4 des valeurs (`05` § 3, PR-MC-donnees) : les écarts C3, où deux
 * copies portent des valeurs différentes, calculés sans rien écrire.
 *
 * - C3 (`02` § 3.2) : « toujours décidé par toi ; un défaut peut être proposé,
 *   jamais appliqué sans ta décision ». Le lot lit un fichier d'arbitrage
 *   (`02` § 3.3), une entrée par œuvre ou par citation et par champ, et
 *   `normaliser()` applique chaque décision. Le lot l'écrit chez le
 *   propriétaire de la V1 (la fiche d'œuvre ou la mention), puis sur chaque
 *   carte publique dont la vue change : ce sont les miroirs (`02` § 8).
 * - Une reco écartée n'est pas touchée, comme aux lots 2 et 3 et comme dans
 *   les outils d'alignement de la V1 : elle ne s'affiche nulle part, et elle
 *   est souvent écartée parce que sa mention désigne une autre œuvre (C4) ;
 *   la réécrire effacerait ce que l'épisode citait.
 * - Un écart du lot 4 dont la règle est déjà décidée (E6 A, l'union des types)
 *   s'applique sans entrée dans le fichier. Une carte dont le premier type (son
 *   icône) change est listée.
 * - Un écart sans décision est listé en attente : l'outil refuse alors
 *   d'écrire (« aucun lot n'écrit tant qu'une entité n'a pas sa décision »).
 *   Sont refusées aussi : une décision qui ne vise aucun écart du lot 4 (une
 *   faute de frappe dans un identifiant), une décision prise sur d'autres
 *   valeurs que celles du corpus (une carte ajoutée, une fiche changée
 *   depuis), et une valeur que le schéma de la V1 rejetterait, sur la fiche
 *   comme sur une carte.
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit, écrit et rapporte.
 */
import { problemesRoleEtDate, selonEnTete } from './arbitrage.ts';
import { estObjet } from './formes.ts';
import type { Corpus, Entree, Json } from './invariants.ts';
import { montrer, poser, refuseeParLaV1 } from './lotC2.ts';
import type { Sorte } from './lotC2.ts';
import type { Changement } from './lotLiens.ts';
import { stable, valeurDe, vueReco } from './modele.ts';
import { normaliser } from './normaliser.ts';
import { ITEM_TYPES, recoType } from './schemas.ts';

export const REGLES_LOT4 = Object.freeze({
  decision: 'C3 : décision de l’éditeur (02 § 3.2)',
  miroir: 'C3 : le miroir suit le propriétaire (02 § 8)',
});

/** Les types d'une carte et d'une fiche, ceux du schéma de reco-v2 (F2) ; le corpus cible est comparé par `typesDuSchema`. */
export const TYPES_CARTE_V1 = recoType.options;
export const TYPES_FICHE_V1 = ITEM_TYPES;
const CARTE = new Set<string>(TYPES_CARTE_V1);
const FICHE = new Set<string>(TYPES_FICHE_V1);

/** Lit les deux listes de types dans le texte d'un schéma (`schemas.ts`, ou le `content.config.ts` de la V1) ; `undefined` si l'une manque. */
export function typesDuSchema(schema: string): { carte: string[]; fiche: string[] } | undefined {
  const liste = (motif: RegExp) => {
    const m = schema.match(motif);
    return m === null ? undefined : [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  const carte = liste(/const recoType = z\.enum\(\[([\s\S]*?)\]\)/);
  const fiche = liste(/const ITEM_TYPES = \[([\s\S]*?)\] as const/);
  return carte === undefined || fiche === undefined ? undefined : { carte, fiche };
}

const CHAMPS_OEUVRE = new Set(['title', 'creator', 'types']);
const CHAMPS_CITATION = new Set(['recommendedBy']);
const texte = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '' && v === v.trim();
/** Une liste de types que la fiche ET ses cartes acceptent : la fiche la recopie sur ses cartes. */
const typesValides = (v: unknown): boolean => Array.isArray(v) && v.length > 0 && v.every((t) => typeof t === 'string' && FICHE.has(t) && CARTE.has(t));

/** Les valeurs de chaque copie, par source (`oeuvre`, `mention`, `reco` ou un identifiant de carte), en texte stable. */
type Copies = Map<string, string>;
function copiesDe(valeurs: unknown): Copies | undefined {
  if (!Array.isArray(valeurs)) return undefined;
  const m: Copies = new Map();
  for (const v of valeurs) {
    if (!estObjet(v) || typeof v.source !== 'string') return undefined;
    // Une entrée peut regrouper les cartes d'une même valeur : « ubm-1,ubm-2 ».
    for (const s of v.source.split(',')) m.set(s.trim(), stable(v.valeur ?? null));
  }
  return m;
}

/** L'en-tête et les décisions d'un fichier d'arbitrage du lot 4 (`02` § 3.3). */
export interface DecisionsLues {
  decisions: Map<string, unknown>;
  /** Ce que l'éditeur avait sous les yeux, quand l'entrée le porte : la proposition et les valeurs de chaque copie. */
  vues: Map<string, { proposition?: unknown; copies?: Copies }>;
  problemes: string[];
  /** La date de la décision (`le` de l'en-tête), si elle est valide. */
  le?: string;
}

/**
 * Lit un fichier d'arbitrage : `{ lot, regle?, decidePar, le, entites: [{ oeuvre | citation, champ, valeurs?, proposition?, decision }] }`.
 * `lot` vaut 4, ou un identifiant de lot en texte ; `regle`, s'il est là, vaut « C3 » (la forme de
 * `02` § 3.3). Le `champ` d'une entrée peut venir de l'en-tête. Rend les décisions par clé d'écart
 * (`<entité>|<champ>`), ce que l'éditeur avait vu, et les problèmes de forme.
 */
export function lireDecisions(contenu: string): DecisionsLues {
  const decisions = new Map<string, unknown>();
  const vues: DecisionsLues['vues'] = new Map();
  const problemes: string[] = [];
  let d: unknown;
  try {
    d = JSON.parse(contenu);
  } catch {
    return { decisions, vues, problemes: ['fichier d’arbitrage illisible : JSON invalide'] };
  }
  if (!estObjet(d)) return { decisions, vues, problemes: ['fichier d’arbitrage : un objet est attendu'] };
  if (d.lot !== 4 && !(typeof d.lot === 'string' && d.lot !== '')) problemes.push(`fichier d’arbitrage du lot ${JSON.stringify(d.lot)} : le lot 4, ou un lot en texte, est attendu`);
  if (d.regle !== undefined && d.regle !== 'C3') problemes.push(`regle ${JSON.stringify(d.regle)} : le lot 4 règle des écarts C3`);
  // Le lot 4 accepte aussi un lot en texte (la forme de `02` § 3.3) : son contrôle du lot reste le sien ; le rôle et la date sont communs.
  problemes.push(...problemesRoleEtDate(d));
  const enTete = [...problemes];
  if (!Array.isArray(d.entites)) return { decisions, vues, problemes: [...problemes, 'entites manque : une liste est attendue'] };
  d.entites.forEach((x, i) => {
    if (!estObjet(x)) return void problemes.push(`entrée ${i} : un objet est attendu`);
    if (x.oeuvre !== undefined && x.citation !== undefined) return void problemes.push(`entrée ${i} : oeuvre et citation à la fois`);
    const id = typeof x.oeuvre === 'string' ? x.oeuvre : typeof x.citation === 'string' ? x.citation : undefined;
    const champ = typeof x.champ === 'string' ? x.champ : typeof d.champ === 'string' ? d.champ : undefined;
    if (id === undefined) return void problemes.push(`entrée ${i} : ni oeuvre ni citation`);
    if (champ === undefined) return void problemes.push(`entrée ${i} (${id}) : champ manque`);
    if (typeof x.oeuvre === 'string' ? !CHAMPS_OEUVRE.has(champ) : !CHAMPS_CITATION.has(champ)) {
      return void problemes.push(`entrée ${i} (${id}) : le champ ${champ} n’est pas un champ du lot 4 pour cette sorte`);
    }
    if (!('decision' in x)) return void problemes.push(`entrée ${i} (${id}|${champ}) : decision manque`);
    const forme = champ === 'types' ? typesValides(x.decision) : texte(x.decision);
    if (!forme) return void problemes.push(`entrée ${i} (${id}|${champ}) : decision ${JSON.stringify(x.decision)} n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)`);
    const copies = 'valeurs' in x ? copiesDe(x.valeurs) : undefined;
    if ('valeurs' in x && copies === undefined) return void problemes.push(`entrée ${i} (${id}|${champ}) : valeurs illisibles (une liste de { source, valeur })`);
    const cle = `${id}|${champ}`;
    if (decisions.has(cle)) return void problemes.push(`en double : ${cle}`);
    decisions.set(cle, x.decision);
    vues.set(cle, { ...('proposition' in x ? { proposition: x.proposition } : {}), ...(copies === undefined ? {} : { copies }) });
  });
  return { ...selonEnTete(enTete, d, { decisions, vues }, { decisions: new Map(), vues: new Map() }), problemes };
}

export interface ResultatLot4 {
  changements: Changement[];
  /** Les fichiers qui changent : chemin (relatif au contenu) → données réécrites. */
  apres: Map<string, Json>;
  /** Les écarts du lot 4 sans décision : tant qu'il en reste, l'écriture est refusée. */
  enAttente: { entite: string; champ: string; proposition?: unknown }[];
  /** Les décisions qui ne visent aucun écart du lot 4 : l'écriture est refusée. */
  decisionsSansEcart: string[];
  /** Les décisions prises sur d'autres valeurs ou une autre proposition que celles du corpus : l'écriture est refusée. */
  perimees: { cle: string; motif: string }[];
  /** Valeurs que le schéma de la V1 refuserait, sur la fiche, la mention ou une carte : l'écriture est refusée. */
  horsSchema: { fichier: string; champ: string; valeur: unknown }[];
  /** Les cartes publiques écrites dont le premier type, donc l'icône, change. */
  typePrincipal: { carte: string; avant: unknown; apres: unknown }[];
  /** Les champs écrits par une décision de l'éditeur, et si l'union des types (E6 A) a été appliquée. */
  regles: { champsDecides: string[]; union: boolean };
  /**
   * Les fiches d'œuvre et les cartes publiques écrites. La différence de `dist/`
   * en montre davantage : les pages d'épisode qui portent ces cartes, les pages
   * d'invité, « Du même créateur », la recherche, les images de partage.
   */
  pages: { fiches: string[]; cartes: string[] };
}

/** Le schéma de la V1 (`content.config.ts`) pour les champs que le lot 4 écrit. */
function refuseeAuLot4(sorte: Sorte, champ: string, v: unknown): boolean {
  if (champ === 'title') return !texte(v);
  if (champ === 'types') return !typesValides(v);
  if (sorte === 'reco') return champ === 'creator' ? !texte(v) : champ === 'recommendedBy' ? v !== undefined && typeof v !== 'string' : false;
  return refuseeParLaV1(sorte, champ, v);
}

/** Les valeurs de chaque copie d'un écart, en texte stable, comme `copiesDe()` les lit dans le fichier. */
const copiesDeLEcart = (valeurs: { source: string; valeur: unknown }[]): Copies => new Map(valeurs.map((v) => [v.source, stable(v.valeur ?? null)]));
const memesCopies = (a: Copies, b: Copies): boolean => a.size === b.size && [...a].every(([s, v]) => b.get(s) === v);

export function calculerLot4(corpus: Corpus, decisions: ReadonlyMap<string, unknown> = new Map(), vues: DecisionsLues['vues'] = new Map()): ResultatLot4 {
  const res: ResultatLot4 = {
    changements: [], apres: new Map(), enAttente: [], decisionsSansEcart: [], perimees: [], horsSchema: [], typePrincipal: [],
    regles: { champsDecides: [], union: false }, pages: { fiches: [], cartes: [] },
  };
  // L'appelant a passé `problemesDeForme` : un identifiant par fichier.
  const index = (es: Entree[]) => new Map(es.filter((e) => e.donnees !== undefined).map((e): [string, Entree] => [String(e.donnees!.id), e]));
  const items = index(corpus.items);
  const mentions = index(corpus.mentions);
  const recos = index(corpus.recos);
  const n = normaliser(corpus, { decisions });

  const copies = new Map<string, Json>();
  /** Écrit la valeur, sauf si le schéma de la V1 la refuse ; rend `true` si elle est écrite. */
  const ecrire = (e: Entree, sorte: Sorte, champ: string, valeur: unknown, regle: string, rapportee: unknown = valeur): boolean => {
    if (refuseeAuLot4(sorte, champ, valeur)) {
      res.horsSchema.push({ fichier: e.chemin, champ, valeur: rapportee });
      return false;
    }
    if (!copies.has(e.chemin)) copies.set(e.chemin, structuredClone(e.donnees!));
    const avant = poser(copies.get(e.chemin)!, sorte, champ, valeur);
    res.changements.push({ fichier: e.chemin, champ, avant: montrer(avant), apres: montrer(valeur), regle });
    return true;
  };

  const vus = new Set<string>();
  const cartes = new Set<string>();
  const champsDecides = new Set<string>();
  for (const e of n.ecarts) {
    if (e.lot !== 4) continue;
    vus.add(e.cle);
    const vue = vues.get(e.cle);
    if (vue?.proposition !== undefined && stable(vue.proposition) !== stable(e.proposition)) {
      res.perimees.push({ cle: e.cle, motif: `proposition lue ${JSON.stringify(vue.proposition)}, actuelle ${JSON.stringify(e.proposition)}` });
    } else if (vue?.copies !== undefined && !memesCopies(vue.copies, copiesDeLEcart(e.valeurs))) {
      res.perimees.push({ cle: e.cle, motif: 'les valeurs des copies ont changé depuis la décision' });
    }
    if (!e.appliquee) {
      res.enAttente.push({ entite: e.entite, champ: e.champ, ...(e.proposition === undefined ? {} : { proposition: e.proposition }) });
      continue;
    }
    const decidee = decisions.has(e.cle);
    const regle = decidee ? REGLES_LOT4.decision : e.regle;
    if (e.proprietaireChange) {
      const proprio = (e.sorte === 'oeuvre' ? items : mentions).get(e.entite)!;
      const valeur = e.sorte === 'oeuvre'
        ? valeurDe(n.modele.oeuvres.get(e.entite) as unknown as Json, e.champ)
        : (n.modele.citations.get(e.entite) as unknown as Json)[e.champ];
      // Le modèle retire une valeur mal formée : le rapport montre celle qui a été décidée.
      if (!ecrire(proprio, e.sorte, e.champ, valeur, regle, decidee ? decisions.get(e.cle) : valeur)) continue;
    }
    if (decidee) champsDecides.add(e.champ);
    else if (e.champ === 'types') res.regles.union = true;
    // Une carte changée est une reco publique : sa citation et son œuvre sont dans le modèle.
    for (const id of e.cartesChangees) {
      const c = n.modele.citations.get(id)!;
      const valeur = valeurDe(vueReco(c, n.modele.oeuvres.get(c.itemId)!), e.champ);
      const avant = e.champ === 'types' ? (recos.get(id)!.donnees!.types as unknown[] | undefined)?.[0] : undefined;
      if (!ecrire(recos.get(id)!, 'reco', e.champ, valeur, REGLES_LOT4.miroir)) continue;
      cartes.add(id);
      if (e.champ === 'types' && avant !== (valeur as unknown[])[0]) res.typePrincipal.push({ carte: id, avant, apres: (valeur as unknown[])[0] });
    }
  }
  res.decisionsSansEcart = [...decisions.keys()].filter((k) => !vus.has(k)).sort();
  res.typePrincipal.sort((a, b) => (a.carte < b.carte ? -1 : 1));
  res.regles.champsDecides = [...champsDecides].sort();

  res.apres = copies;
  res.pages = {
    fiches: [...new Set(res.changements.filter((c) => c.fichier.startsWith('items/')).map((c) => String(copies.get(c.fichier)!.id)))].sort(),
    cartes: [...cartes].sort(),
  };
  return res;
}
