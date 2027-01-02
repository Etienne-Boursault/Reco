/**
 * Le lot 5 des valeurs (`05` § 3, PR-MC-donnees) : les liens passent sur
 * l'œuvre (DV-01 A), en V2 seule.
 *
 * - `normaliser()` réunit déjà les liens des recos sur l'œuvre (R-L1, R-L2,
 *   R-L4) et passe la page TMDB « où regarder » devant la fiche TMDB
 *   (L5-TMDB A). La carte montre le premier lien de chaque plateforme (R-L3) ;
 *   la fiche les montre tous, dédoublonnés par adresse (`02` § 4.4).
 * - Les écarts C3 du lot sont des attributs (`kind`, `ethics`) qu'un même
 *   lien porte avec deux valeurs. Le fichier de décisions en tranche chacun
 *   (`02` § 3.3), avec les valeurs que l'éditeur avait sous les yeux :
 *   `normaliser()` suspend une décision dès qu'une autre valeur apparaît.
 *   « Aucun lot n'écrit tant qu'une entité n'a pas sa décision » : un écart
 *   sans décision, une décision qui ne tranche rien, ou prise sur d'autres
 *   valeurs que celles du corpus (source par source), et le lot est refusé.
 * - Rien n'est écrit dans la V1 : sa carte et sa fiche lisent les liens de
 *   chaque reco, que le lot laisse tels quels. Les pages passent sur le
 *   modèle au lot 8 ; d'ici là, le lot liste les cartes et les fiches qui
 *   changeront, et l'amorçage de la V2 (PR-IMPORT) rejoue le fichier de
 *   décisions (`decisionsLiens` de `normaliser()`).
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit et rapporte.
 */
import type { Ethics, RecoLinkKind } from '../../data/merchants.ts';
import { liensDesRecommandations, tousLesLiens, workExternalLinks } from '../work/aggregator.ts';
import type { ItemLike } from '../work/aggregator.ts';
import { problemesEnTete, selonEnTete } from './arbitrage.ts';
import { estObjet } from './formes.ts';
import type { Corpus, Json } from './invariants.ts';
import { liensDeFiche } from './ficheOeuvre.ts';
import { DEFAUTS_LIEN, ETHIQUES_LIEN, KINDS_LIEN, valeursDeSource } from './liensOeuvre.ts';
import type { Contradiction, DecisionAttributLien } from './liensOeuvre.ts';
import { stable } from './modele.ts';
import { normaliser } from './normaliser.ts';
import { REGLE_ORDRE_TMDB } from './normaliserOeuvre.ts';
import { cleAdresse, estAdresseHttp } from './plateforme.ts';

const VALEURS: Record<DecisionAttributLien['attribut'], readonly string[]> = { kind: KINDS_LIEN, ethics: ETHIQUES_LIEN };

/** Une décision, par son adresse telle que le fichier l'écrit. */
const cleDecision = (oeuvre: string, url: string, attribut: string): string => `${oeuvre} ${url} ${attribut}`;

/** Les valeurs de chaque copie, par source (un identifiant de carte, ou `oeuvre`), triées (`valeursDeSource`). */
type Copies = Map<string, string[]>;

/** Les copies telles que le fichier de décisions les écrit : une valeur seule, ou la liste quand une source en porte plusieurs. */
const commeLeFichier = (copies: ReadonlyMap<string, string[]>): string => stable(Object.fromEntries([...copies].map(([s, vs]) => [s, vs.length === 1 ? vs[0] : vs])));

/** L'en-tête et les décisions d'un fichier de décisions du lot 5 (`02` § 3.3). */
export interface DecisionsLot5 {
  /** Par œuvre, les attributs tranchés : l'option `decisionsLiens` de `normaliser()`. */
  decisions: Map<string, DecisionAttributLien[]>;
  /** Ce que l'éditeur avait sous les yeux : la valeur de chaque copie, par décision (`cleDecision`). */
  vues: Map<string, Copies>;
  problemes: string[];
  /** Le rôle qui décide (`decidePar` de l'en-tête), si l'en-tête est juste. */
  decidePar?: string;
  /** La date de la décision (`le` de l'en-tête), si elle est valide. */
  le?: string;
}

/** Les valeurs de chaque copie d'une entrée, ou le problème qui les rend illisibles. */
function lireCopies(valeurs: unknown, attribut: DecisionAttributLien['attribut']): Copies | string {
  if (!Array.isArray(valeurs) || valeurs.length === 0) return 'valeurs manque : la valeur de chaque copie, telle que l’éditeur l’a vue';
  const copies: Copies = new Map();
  for (const v of valeurs) {
    // `valeur` est exigée : `null` dit une valeur absente ; une clé mal écrite ne doit pas valoir le défaut.
    // Une liste dit une source qui porte deux valeurs (deux formes d'une adresse, deux régions).
    const liste = Array.isArray(v?.valeur) ? (v.valeur as unknown[]) : [v?.valeur];
    if (!estObjet(v) || typeof v.source !== 'string' || !('valeur' in v) || liste.length === 0 || !liste.every((x) => x === null || typeof x === 'string')) {
      return 'valeurs illisibles (une liste de { source, valeur }, valeur null si absente, ou une liste de valeurs)';
    }
    const vues = (liste as (string | null)[]).map((x) => x ?? DEFAUTS_LIEN[attribut]);
    const horsListe = vues.find((x) => !VALEURS[attribut].includes(x));
    if (horsListe !== undefined) return `valeur ${JSON.stringify(horsListe)} n’est pas une valeur de ${attribut} (${VALEURS[attribut].join(', ')})`;
    // Une entrée peut regrouper les cartes d'une même valeur : « ubm-1,ubm-2 ».
    for (const brute of v.source.split(',')) {
      const s = brute.trim();
      if (s === '') return `source vide dans « ${v.source} »`;
      if (copies.has(s)) return `source ${s} citée deux fois`;
      copies.set(s, valeursDeSource(vues));
    }
  }
  return copies;
}

/**
 * Lit un fichier de décisions du lot 5 :
 * `{ lot: 5, regle?: "C3", decidePar, le, entites: [{ oeuvre, champ: "links", url, attribut, valeurs, decision }] }`.
 * `attribut` vaut `kind` ou `ethics`, `decision` une valeur de sa liste (`KINDS_LIEN`,
 * `ETHIQUES_LIEN`), et `valeurs` la valeur de chaque copie vue par l'éditeur. Le `champ`
 * d'une entrée peut venir de l'en-tête.
 */
export function lireDecisionsLot5(contenu: string): DecisionsLot5 {
  const decisions = new Map<string, DecisionAttributLien[]>();
  const vues = new Map<string, Copies>();
  const problemes: string[] = [];
  const vus = new Set<string>();
  let d: unknown;
  try {
    d = JSON.parse(contenu);
  } catch {
    return { decisions, vues, problemes: ['fichier de décisions illisible : JSON invalide'] };
  }
  if (!estObjet(d)) return { decisions, vues, problemes: ['fichier de décisions : un objet est attendu'] };
  const enTete = problemesEnTete(d, 5, 'C3');
  problemes.push(...enTete);
  if (!Array.isArray(d.entites)) return { decisions, vues, problemes: [...problemes, 'entites manque : une liste est attendue'] };
  d.entites.forEach((x, i) => {
    if (!estObjet(x)) return void problemes.push(`entrée ${i} : un objet est attendu`);
    const oeuvre = typeof x.oeuvre === 'string' && x.oeuvre !== '' ? x.oeuvre : undefined;
    if (oeuvre === undefined) return void problemes.push(`entrée ${i} : oeuvre manque`);
    const champ = x.champ ?? d.champ;
    if (champ !== 'links') return void problemes.push(`entrée ${i} (${oeuvre}) : le champ ${JSON.stringify(champ)} n’est pas celui du lot 5 (links)`);
    if (!estAdresseHttp(x.url)) return void problemes.push(`entrée ${i} (${oeuvre}) : url manque ou n’est pas une adresse http(s)`);
    const attribut = x.attribut;
    if (attribut !== 'kind' && attribut !== 'ethics') return void problemes.push(`entrée ${i} (${oeuvre}) : attribut ${JSON.stringify(attribut)}, kind ou ethics est attendu`);
    if (typeof x.decision !== 'string' || !VALEURS[attribut].includes(x.decision)) {
      return void problemes.push(`entrée ${i} (${oeuvre}) : decision ${JSON.stringify(x.decision)} n’est pas une valeur de ${attribut} (${VALEURS[attribut].join(', ')})`);
    }
    // Deux formes d'une même adresse visent le même lien : un doublon.
    const doublon = `${oeuvre}|${cleAdresse(x.url)}|${attribut}`;
    if (vus.has(doublon)) return void problemes.push(`en double : ${oeuvre} ${x.url} ${attribut}`);
    const copies = lireCopies(x.valeurs, attribut);
    if (typeof copies === 'string') return void problemes.push(`entrée ${i} (${oeuvre}) : ${copies}`);
    vus.add(doublon);
    decisions.set(oeuvre, [...(decisions.get(oeuvre) ?? []), { url: x.url, attribut, valeur: x.decision, vues: valeursDeSource([...copies.values()].flat()) }]);
    vues.set(cleDecision(oeuvre, x.url, attribut), copies);
  });
  // Un en-tête faux (lot, rôle, date) ne donne aucune décision, ni date : un appelant qui oublierait `problemes` n'appliquerait rien.
  return { ...selonEnTete(enTete, d, { decisions, vues }, { decisions: new Map(), vues: new Map() }), problemes };
}

export interface LienCourt {
  label: string;
  url: string;
  ethics?: string;
  kind?: string;
  logoUrl?: string;
}

/** Une page qui changera au lot 8 : ses liens d'aujourd'hui, ceux du modèle, et la différence. */
export interface PageLot5 {
  id: string;
  oeuvre: string;
  titre: string;
  avant: LienCourt[];
  apres: LienCourt[];
  perdus: LienCourt[];
  gagnes: LienCourt[];
  /** Les mêmes adresses, dans un autre ordre ou avec d'autres attributs. */
  memesAdresses: boolean;
}

export interface ResultatLot5 {
  /** Les écarts du lot 5, par champ, classe et état. */
  parClasse: Record<string, number>;
  /** Les écarts du lot 5 sans décision : tant qu'il en reste, le lot est refusé. */
  enAttente: { entite: string; champ: string; regle: string }[];
  /** Les décisions qui ne tranchent aucun attribut divergent : le lot est refusé. */
  decisionsSansEcart: string[];
  /** Deux décisions pour un même attribut d'un même lien, sous deux formes de son adresse : aucune ne joue, le lot est refusé. */
  decisionsEnDouble: string[];
  /** Les décisions prises sur d'autres valeurs que celles du corpus : le lot est refusé. */
  perimees: { cle: string; motif: string }[];
  attributsDecides: { oeuvre: string; url: string; attribut: string; valeurs: unknown[]; decision: unknown }[];
  /** Les cartes publiques dont les liens changeront (R-L3, L5-TMDB A, un écart appliqué). */
  cartes: PageLot5[];
  /** Les fiches d'œuvre dont les liens changeront (`02` § 4.4 : par adresse, liens réunis). */
  fiches: PageLot5[];
  contradictions: Contradiction[];
  retraitsRecherche: number;
  ouRegarderAvances: number;
  comptes: { cartesPubliques: number; fiches: number };
}

/** Ce que la carte et la fiche affichent d'un lien : libellé, adresse, bordure, pictogramme, logo. */
const court = (l: { label: string; url: string; ethics?: Ethics | string; kind?: RecoLinkKind | string; logoUrl?: string }): LienCourt => ({
  label: l.label, url: l.url, ...(l.ethics === undefined ? {} : { ethics: l.ethics }), ...(l.kind === undefined ? {} : { kind: l.kind }),
  ...(l.logoUrl === undefined ? {} : { logoUrl: l.logoUrl }),
});

/** La page qui change, ou `undefined` si ses liens restent les mêmes. */
function comparer(id: string, oeuvre: string, titre: string, avant: LienCourt[], apres: LienCourt[]): PageLot5 | undefined {
  if (stable(avant) === stable(apres)) return undefined;
  const ka = new Set(avant.map((l) => l.url));
  const kb = new Set(apres.map((l) => l.url));
  return {
    id, oeuvre, titre, avant, apres,
    perdus: avant.filter((l) => !kb.has(l.url)), gagnes: apres.filter((l) => !ka.has(l.url)),
    memesAdresses: ka.size === kb.size && [...ka].every((u) => kb.has(u)),
  };
}

export function calculerLot5(corpus: Corpus, lues: Pick<DecisionsLot5, 'decisions' | 'vues'> = { decisions: new Map(), vues: new Map() }): ResultatLot5 {
  // La forme fixe, comme l'amorçage (R-L5 « partout ») : une forme nouvelle depuis le lot 1 n'y est pas un écart en attente.
  const n = normaliser(corpus, { decisionsLiens: lues.decisions, formeFixe: true });
  const lot = n.ecarts.filter((e) => e.lot === 5);
  const parClasse: Record<string, number> = {};
  for (const e of lot) {
    // Un écart où seul l'ordre change (L5-TMDB A) est compté à part des équivalences d'adresses.
    const k = `${e.champ} ${e.classe}${e.regle.startsWith(REGLE_ORDRE_TMDB) ? ' (ordre TMDB)' : ''} ${e.appliquee ? 'appliqué' : 'en attente'}`;
    parClasse[k] = (parClasse[k] ?? 0) + 1;
  }
  const enAttente = lot.filter((e) => !e.appliquee).map((e) => ({ entite: e.entite, champ: e.champ, regle: e.regle }));

  // Chaque décision doit avoir tranché un attribut divergent, sur les valeurs que l'éditeur a vues,
  // source par source : `normaliser()` la retrouve par la clé de l'adresse, dans le contexte de l'œuvre.
  // Une décision peut trancher le même lien dans plusieurs régions : ses tranches sont réunies.
  const parCle = <T extends { oeuvre: string; url: string; attribut: string }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const a of xs) {
      const k = cleDecision(a.oeuvre, a.url, a.attribut);
      const l = m.get(k);
      if (l === undefined) m.set(k, [a]);
      else l.push(a);
    }
    return m;
  };
  const tranchees = parCle(n.attributsLiensDecides);
  const suspendues = parCle(n.attributsLiensPerimes);
  const enDouble = new Set(n.decisionsLiensEnDouble.map((a) => cleDecision(a.oeuvre, a.url, a.attribut)));
  const decisionsSansEcart: string[] = [];
  const decisionsEnDouble: string[] = [];
  const perimees: ResultatLot5['perimees'] = [];
  for (const [oeuvre, ds] of lues.decisions) {
    for (const d of ds) {
      const cle = cleDecision(oeuvre, d.url, d.attribut);
      const suspendue = suspendues.get(cle);
      const tranchee = tranchees.get(cle);
      if (enDouble.has(cle)) decisionsEnDouble.push(cle);
      else if (suspendue !== undefined) perimees.push({ cle, motif: `vu ${stable(d.vues)}, corpus ${stable([...new Set(suspendue.flatMap((s) => s.valeurs))])}` });
      else if (tranchee === undefined) decisionsSansEcart.push(cle);
      else {
        // Source par source, toutes régions réunies : une source garde toutes ses valeurs (`valeursDeSource`), que la vue doit dire.
        // Le motif s'écrit comme le fichier : l'éditeur peut le recopier tel quel.
        const vue: Copies = lues.vues.get(cle) ?? new Map();
        const copies: Copies = new Map();
        for (const [s, vs] of tranchee.flatMap((x) => Object.entries(x.copies) as [string, string[]][])) copies.set(s, valeursDeSource([...(copies.get(s) ?? []), ...vs]));
        if (copies.size !== vue.size || [...vue].some(([s, vs]) => stable(copies.get(s)) !== stable(vs))) {
          perimees.push({ cle, motif: `vu ${commeLeFichier(vue)}, corpus ${commeLeFichier(copies)}` });
        }
      }
    }
  }

  // Les cartes : la carte de la V1 (`liensDeCarteActuelle`) face à celle du modèle, telles que `normaliser()` les a comparées.
  const brutes = new Map<string, Json>();
  for (const e of corpus.recos) if (e.donnees && typeof e.donnees.id === 'string') brutes.set(e.donnees.id, e.donnees);
  const cartes: PageLot5[] = [];
  for (const [id, { avant, apres }] of n.liensDesCartes) {
    const o = n.modele.oeuvres.get(n.modele.citations.get(id)?.itemId ?? '');
    const p = o === undefined ? undefined : comparer(id, o.id, o.title, avant.map(court), apres.map(court));
    if (p !== undefined) cartes.push(p);
  }

  // Les fiches : celles qui ont une page (une mention non écartée, `buildWorkIndex`),
  // la fiche de la V1 (`workExternalLinks`, celle de `[itemId].astro` dans Reco) face à `liensDeFiche`.
  const items = new Map<string, Json>();
  for (const e of corpus.items) if (e.donnees && typeof e.donnees.id === 'string') items.set(e.donnees.id, e.donnees);
  const visibles = new Map<string, string[]>();
  for (const e of corpus.mentions) {
    const m = e.donnees;
    if (!m || m.status === 'discarded' || typeof m.itemId !== 'string' || typeof m.id !== 'string' || !items.has(m.itemId)) continue;
    visibles.set(m.itemId, [...(visibles.get(m.itemId) ?? []), m.id]);
  }
  const fiches: PageLot5[] = [];
  for (const [itemId, mentions] of [...visibles].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const o = n.modele.oeuvres.get(itemId);
    if (o === undefined) continue;
    const liensRecos = liensDesRecommandations(mentions.map((id) => (Array.isArray(brutes.get(id)?.links) ? (brutes.get(id)?.links as Json[]) : [])));
    const avant = tousLesLiens(workExternalLinks(items.get(itemId) as unknown as ItemLike), liensRecos).map(court);
    const p = comparer(itemId, itemId, o.title, avant, liensDeFiche(o).map(court));
    if (p !== undefined) fiches.push(p);
  }

  return {
    parClasse, enAttente, decisionsSansEcart, decisionsEnDouble, perimees,
    attributsDecides: n.attributsLiensDecides.map(({ oeuvre, url, attribut, valeurs, decision }) => ({ oeuvre, url, attribut, valeurs, decision })),
    cartes, fiches, contradictions: n.contradictions, retraitsRecherche: n.retraitsRecherche.length, ouRegarderAvances: n.liens.ouRegarderAvances,
    comptes: { cartesPubliques: n.comptes.recosValidees, fiches: visibles.size },
  };
}

/**
 * Le compte rendu du lot 5 pour l'outil : le rapport, les lignes à afficher et
 * les refus (décision illisible, écart sans décision, décision sans écart ou
 * périmée). `problemes` vient de la lecture du fichier de décisions.
 */
export function rapportLot5(corpus: Corpus, lues: DecisionsLot5, contenu: string): { rapport: Json; lignes: string[]; refus: string[] } {
  const lot = calculerLot5(corpus, lues);
  const refus = [
    ...lues.problemes,
    ...lot.enAttente.map((x) => `sans décision : ${x.entite}|${x.champ} (${x.regle})`),
    ...lot.decisionsSansEcart.map((k) => `décision qui ne tranche aucun attribut divergent : ${k}`),
    ...lot.decisionsEnDouble.map((k) => `deux décisions pour un même lien, sous deux formes de son adresse : ${k}`),
    ...lot.perimees.map((x) => `décision prise sur un autre état du corpus : ${x.cle} (${x.motif})`),
  ];
  const rapport: Json = {
    lot: 5, mode: 'contrôle (V2 seule, rien d’écrit)', contenu, ...(lues.le === undefined ? {} : { decide: lues.le }), calcule: new Date().toISOString(),
    comptes: lot.comptes, ecarts: lot.parClasse, enAttente: lot.enAttente, decisionsSansEcart: lot.decisionsSansEcart, decisionsEnDouble: lot.decisionsEnDouble, perimees: lot.perimees,
    attributsDecides: lot.attributsDecides, ouRegarderAvances: lot.ouRegarderAvances, contradictions: lot.contradictions, retraitsRecherche: lot.retraitsRecherche,
    pages: { cartes: lot.cartes.length, fiches: lot.fiches.length }, cartes: lot.cartes, fiches: lot.fiches,
  };
  const lignes = [
    `Lot 5 (contrôle, V2 seule) : écarts ${JSON.stringify(lot.parClasse)}`,
    `En attente d’une décision : ${lot.enAttente.length} · décisions sans écart : ${lot.decisionsSansEcart.length} · en double : ${lot.decisionsEnDouble.length} · prises sur un autre état du corpus : ${lot.perimees.length}`,
    `Attributs tranchés : ${lot.attributsDecides.length} · « où regarder » passés devant la fiche TMDB : ${lot.ouRegarderAvances} · contradictions R-L4 : ${lot.contradictions.length} · retraits R-L2 : ${lot.retraitsRecherche}`,
    `Pages qui changeront au lot 8 : ${lot.cartes.length} carte(s) sur ${lot.comptes.cartesPubliques}, ${lot.fiches.length} fiche(s) sur ${lot.comptes.fiches}`,
  ];
  return { rapport, lignes, refus };
}
