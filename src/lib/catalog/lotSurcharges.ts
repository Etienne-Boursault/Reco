/**
 * Le lot 6 des valeurs (`05` § 3, PR-MC-donnees) : les surcharges de liens
 * (`linkOverrides`, un libellé → l'adresse qui remplace celle de ce lien),
 * calculées sans rien écrire.
 *
 * - La surcharge passe sur l'œuvre (DV-01 A) : par libellé, l'union des
 *   surcharges de la fiche et de ses cartes publiques (C2, « on la garde »),
 *   écrite chez le propriétaire de la V1, la fiche, puis sur chaque carte
 *   publique qui en diffère : le miroir suit le propriétaire (`02` § 8). Les
 *   recos écartées ne sont pas touchées ; celles qui porteraient, sous un
 *   libellé décidé, autre chose que la décision sont listées.
 * - Les surcharges se lisent comme le modèle les lit : une valeur vide n'en
 *   est pas une (R-V8), une valeur qui n'est pas du texte est ignorée et
 *   laissée telle quelle dans le fichier (`surchargesLues`).
 * - « Reclassées » (R2-01, D-9) : chaque surcharge d'une carte publique est
 *   classée d'après ce que la carte affiche (`liensDeCarteActuelle`) : elle
 *   remplace une adresse affichée, ou elle vise un lien sans rien changer,
 *   ou aucun lien de la carte ne porte son libellé (sans effet).
 * - Le fichier de décisions (`lireDecisionsLot6`) tranche un libellé d'une
 *   œuvre, sur les adresses que l'éditeur a vues : le retirer de la fiche et
 *   de ses cartes (R-V8), ou lui donner l'une de ces adresses (R-L4 : garder
 *   une seule adresse). Deux adresses pour un même libellé (C3) attendent une
 *   décision ; deux formes d'une même adresse relèvent du lot 1.
 * - Une carte dont les liens affichés changeraient est listée : seule une
 *   décision sur chaque libellé qui change peut le permettre.
 * - L'arbitrage a une ligne par libellé changé, avec sa règle (`02` § 3.3).
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit, écrit et rapporte.
 */
import { resolveLinks } from '../../data/merchants.ts';
import { problemesEnTete, selonEnTete } from './arbitrage.ts';
import { estObjet } from './formes.ts';
import type { Corpus, Entree, Json } from './invariants.ts';
import { liensDeCarteActuelle } from './liensOeuvre.ts';
import type { RecoPourCarte } from './liensOeuvre.ts';
import type { Changement } from './lotLiens.ts';
import { formeReco, stable } from './modele.ts';
import { surchargesLues } from './normaliserOeuvre.ts';
import { cleAdresse, estAdresseHttp } from './plateforme.ts';

export const REGLES_LOT6 = Object.freeze({
  union: 'C2 : l’union par libellé, sur la fiche (DV-01 A)',
  miroir: 'C2 : le miroir suit le propriétaire (02 § 8)',
  retrait: 'décision de l’éditeur : surcharge retirée de la fiche et de ses cartes (R-V8)',
  adresse: 'décision de l’éditeur : une seule adresse pour ce libellé (R-L4)',
  vide: 'R-V4, R-V8 : un champ de surcharges vide est retiré',
});

/**
 * Une décision : retirer le libellé de l'œuvre, ou lui donner une adresse,
 * l'une de celles que l'éditeur a vues (`vues`, R-L4 : garder une seule
 * adresse). Une adresse apparue depuis sous ce libellé suspend la décision.
 */
export type DecisionSurcharge = ({ retirer: true } | { adresse: string }) & { vues: readonly string[] };

export interface DecisionsLot6 {
  /** Par œuvre, puis par libellé. */
  decisions: Map<string, Map<string, DecisionSurcharge>>;
  /** Les décisions générales de l'en-tête (`decisions`), recopiées dans l'arbitrage. */
  references: string[];
  problemes: string[];
  le?: string;
  /** Le rôle qui décide (`decidePar` de l'en-tête), recopié dans l'arbitrage. */
  decidePar?: string;
}

/**
 * Lit un fichier de décisions du lot 6 :
 * `{ lot: 6, decidePar, le, decisions?, entites: [{ oeuvre, libelle, adresses, decision: "retirer" | "<adresse http>" }] }`.
 * `adresses` : les valeurs de ce libellé que l'éditeur avait sous les yeux (la fiche accepte un texte quelconque) ;
 * une adresse décidée en fait partie et s'écrit sur les cartes, donc en http(s). Un en-tête faux ne donne aucune décision.
 */
export function lireDecisionsLot6(contenu: string): DecisionsLot6 {
  const decisions = new Map<string, Map<string, DecisionSurcharge>>();
  const problemes: string[] = [];
  let d: unknown;
  try {
    d = JSON.parse(contenu);
  } catch {
    return { decisions, references: [], problemes: ['fichier de décisions illisible : JSON invalide'] };
  }
  if (!estObjet(d)) return { decisions, references: [], problemes: ['fichier de décisions : un objet est attendu'] };
  const enTete = problemesEnTete(d, 6);
  problemes.push(...enTete);
  const references = Array.isArray(d.decisions) ? d.decisions.filter((x): x is string => typeof x === 'string') : [];
  if (!Array.isArray(d.entites)) return { decisions, references, problemes: [...problemes, 'entites manque : une liste est attendue'] };
  d.entites.forEach((x, i) => {
    if (!estObjet(x) || typeof x.oeuvre !== 'string' || x.oeuvre === '' || typeof x.libelle !== 'string' || x.libelle === '') {
      return void problemes.push(`entrée ${i} : oeuvre et libelle sont attendus`);
    }
    const ici = `entrée ${i} (${x.oeuvre} « ${x.libelle} »)`;
    if (!Array.isArray(x.adresses) || x.adresses.length === 0 || !x.adresses.every((u) => typeof u === 'string' && u !== '')) {
      return void problemes.push(`${ici} : adresses manque, les valeurs que l’éditeur a vues sous ce libellé`);
    }
    const vues = x.adresses as string[];
    const decision: DecisionSurcharge | undefined = x.decision === 'retirer' ? { retirer: true, vues } : estAdresseHttp(x.decision) ? { adresse: x.decision, vues } : undefined;
    if (decision === undefined) return void problemes.push(`${ici} : decision vaut « retirer » ou une adresse http(s)`);
    if ('adresse' in decision && !vues.includes(decision.adresse)) return void problemes.push(`${ici} : l’adresse décidée n’est pas l’une des adresses vues`);
    const parLibelle = decisions.get(x.oeuvre) ?? new Map<string, DecisionSurcharge>();
    if (parLibelle.has(x.libelle)) return void problemes.push(`en double : ${x.oeuvre} « ${x.libelle} »`);
    decisions.set(x.oeuvre, parLibelle.set(x.libelle, decision));
  });
  return { ...selonEnTete(enTete, d, { decisions }, { decisions: new Map() }), references, problemes };
}

export type Effet = 'remplace' | 'vise-sans-changer' | 'sans-effet';

export interface ResultatLot6 {
  /** Une ligne par libellé changé : `champ` vaut `linkOverrides["<libellé>"]`. */
  changements: Changement[];
  /** Les fichiers qui changent : chemin (relatif au contenu) → données réécrites. */
  apres: Map<string, Json>;
  /** Un libellé à deux adresses (C3), sans décision : tant qu'il en reste, l'écriture est refusée. */
  enAttente: { oeuvre: string; libelle: string; adresses: string[] }[];
  /** Deux formes d'une même adresse sous un libellé : le lot 1 les ramène à la forme fixe, l'écriture est refusée. */
  formes: { oeuvre: string; libelle: string; adresses: string[] }[];
  /** Les décisions qui visent une œuvre inconnue, ou une adresse pour un libellé que l'œuvre ne porte pas : l'écriture est refusée. */
  decisionsSansSurcharge: string[];
  /** Un retrait dont le libellé n'est plus nulle part : déjà appliqué, le fichier se rejoue tel quel. */
  dejaAppliquees: string[];
  /** Une décision qui trouve sous son libellé une adresse que l'éditeur n'avait pas vue : suspendue, l'écriture est refusée. */
  perimees: { oeuvre: string; libelle: string; vues: readonly string[]; adresses: string[] }[];
  /** Valeurs que le schéma de la V1 refuserait sur une carte (une adresse http par libellé) : l'écriture est refusée. */
  horsSchema: { fichier: string; valeur: unknown }[];
  /** Chaque surcharge d'une carte publique, après le lot (ou telle qu'elle serait), avec son effet sur ce que la carte affiche. */
  classement: { carte: string; oeuvre: string; libelle: string; url: string; effet: Effet }[];
  effets: Partial<Record<Effet, number>>;
  /** Les cartes écrites dont les liens affichés changent, et si chaque libellé qui change sur elle est décidé. */
  cartesAffichees: { carte: string; avant: string[]; apres: string[]; decidee: boolean }[];
  /** Les recos non publiques (brouillon, écartée) qui portent, sous un libellé décidé, autre chose que la décision : une validation le ramènerait. */
  copiesRestantes: { carte: string; statut: unknown; libelle: string; valeur: string; motif: 'libellé retiré' | 'autre adresse que celle décidée' }[];
  /** Les fichiers écrits ; la fiche ne lit pas `linkOverrides` (`02` § 4.4), seules les cartes de `cartesAffichees` changent à l'écran. */
  ecrits: { fiches: string[]; cartes: string[] };
}

/** Une table libellé → valeur, sans prototype : un libellé « __proto__ » ou « constructor » reste une clé comme une autre. */
const table = <T>(entrees: Iterable<[string, T]>): Record<string, T> => {
  const t = Object.create(null) as Record<string, T>;
  for (const [k, v] of entrees) t[k] = v;
  return t;
};

/** La table brute d'un fichier, sans prototype ; vide si le champ manque. */
const brutes = (d: Json | undefined): Record<string, unknown> => table(Object.entries(estObjet(d?.linkOverrides) ? d.linkOverrides : {}));

/** Les surcharges lues comme le modèle : R-V8, une valeur vide n'est pas une surcharge (`nettoyer`), puis `surchargesLues`. */
const surcharges = (d: Json | undefined): Record<string, string> =>
  table(Object.entries(surchargesLues(table(Object.entries(brutes(d)).filter(([, u]) => u !== ''))) ?? {}));

const affiches = (r: Json): string[] => liensDeCarteActuelle(formeReco(r) as unknown as RecoPourCarte).map((l) => `${l.label} ${l.url}`);

/** Une valeur brute de surcharge telle que l'arbitrage la montre : le texte, `""` pour une valeur vide, le JSON sinon. */
const montrerBrute = (u: unknown): string => (u === undefined ? '(absent)' : typeof u === 'string' && u !== '' ? u : JSON.stringify(u));

/**
 * L'effet d'une surcharge sur la carte : ce qu'elle affiche (`affichee`, calculé une fois par carte) face à
 * ce qu'elle afficherait sans cette seule clé. `sans` est un objet ordinaire, comme celui que lit la carte de
 * la V1 (`RecoCard.astro` de Reco, `overrides[label]`) : les deux affichages se calculent sur la même base,
 * entrées non textuelles comprises.
 */
function effet(r: Json, libelle: string, affichee: string[]): Effet {
  const sans = { ...r, linkOverrides: Object.fromEntries(Object.entries(estObjet(r.linkOverrides) ? r.linkOverrides : {}).filter(([k]) => k !== libelle)) };
  if (stable(affichee) !== stable(affiches(sans))) return 'remplace';
  const forme = formeReco(r) as unknown as RecoPourCarte;
  const base = forme.links && forme.links.length > 0 ? forme.links : resolveLinks(forme);
  return base.some((l) => l.label === libelle) ? 'vise-sans-changer' : 'sans-effet';
}

/**
 * La donnée avec ses surcharges remplacées par `valeur` : les entrées non lues (non textuelles) restent,
 * sauf sous un libellé que l'union porte ; les valeurs vides partent (R-V8) ; un champ vidé est retiré (R-V4).
 * `brut` et `lues` sont la table brute et les surcharges lues de `d`, calculées une fois par l'appelant.
 */
function avecSurcharges(d: Json, brut: Record<string, unknown>, lues: Record<string, string>, valeur: Record<string, string>): Json {
  const copie = structuredClone(d);
  const gardees = Object.entries(brut).filter(([k, u]) => !Object.hasOwn(lues, k) && !Object.hasOwn(valeur, k) && u !== '');
  // `Object.fromEntries` crée chaque clé comme une propriété propre, « __proto__ » comprise.
  const entrees = [...gardees, ...Object.entries(valeur)];
  if (entrees.length > 0) copie.linkOverrides = Object.fromEntries(entrees);
  else delete copie.linkOverrides;
  return copie;
}

/** Le champ ne porte que des valeurs vides, ou rien : sa forme canonique est l'absence (R-V4, R-V8). */
const videSeulement = (d: Json): boolean => estObjet(d.linkOverrides) && Object.values(d.linkOverrides).every((u) => u === '');

export function calculerLot6(corpus: Corpus, lues: Pick<DecisionsLot6, 'decisions'> = { decisions: new Map() }): ResultatLot6 {
  const res: ResultatLot6 = {
    changements: [], apres: new Map(), enAttente: [], formes: [], decisionsSansSurcharge: [], dejaAppliquees: [], perimees: [], horsSchema: [],
    classement: [], effets: {}, cartesAffichees: [], copiesRestantes: [], ecrits: { fiches: [], cartes: [] },
  };
  // L'appelant a passé `problemesDeForme` : un identifiant par fichier.
  const index = (es: Entree[]) => new Map(es.filter((e) => e.donnees !== undefined).map((e): [string, Entree] => [String(e.donnees!.id), e]));
  const items = index(corpus.items);
  const recos = index(corpus.recos);
  // Les cartes publiques de chaque œuvre (mention et reco validées), et les autres recos citées.
  const cartes = new Map<string, Entree[]>();
  const autres = new Map<string, Entree[]>();
  for (const m of corpus.mentions) {
    const d = m.donnees;
    const r = typeof d?.id === 'string' ? recos.get(d.id) : undefined;
    if (r === undefined || typeof d?.itemId !== 'string' || !items.has(d.itemId)) continue;
    const publique = d.status === 'validated' && r.donnees?.status === 'validated';
    const cible = publique ? cartes : autres;
    cible.set(d.itemId, [...(cible.get(d.itemId) ?? []), r]);
  }

  const copies = new Map<string, Json>();
  /**
   * Écrit la table si elle change, une ligne d'arbitrage par clé brute qui change ou disparaît, avec sa
   * règle : la décision de l'éditeur sur ce libellé, R-V8 pour une valeur vide retirée, sinon l'union ou le
   * miroir ; et une ligne pour un champ vidé qui disparaît (R-V4). Rend la donnée telle qu'elle serait après
   * le lot, et les libellés dont la surcharge lue change (ceux qui peuvent changer l'affichage).
   */
  const ecrire = (e: Entree, valeur: Record<string, string>, base: string, decisions: ReadonlyMap<string, DecisionSurcharge>): { apres: Json; changes: string[] } => {
    const brut = brutes(e.donnees);
    const avant = surcharges(e.donnees);
    const changes = [...new Set([...Object.keys(avant), ...Object.keys(valeur)])].filter((k) => avant[k] !== valeur[k]).sort();
    const apres = avecSurcharges(e.donnees!, brut, avant, valeur);
    const brutApres = brutes(apres);
    const cles = [...new Set([...Object.keys(brut), ...Object.keys(brutApres)])].filter((k) => stable(brut[k]) !== stable(brutApres[k])).sort();
    const champVide = cles.length === 0 && e.donnees!.linkOverrides !== undefined && apres.linkOverrides === undefined;
    if (cles.length === 0 && !champVide) return { apres: e.donnees!, changes };
    if (e.chemin.startsWith('recos/') && Object.values(valeur).some((u) => !estAdresseHttp(u))) {
      res.horsSchema.push({ fichier: e.chemin, valeur });
      return { apres, changes: [] };
    }
    copies.set(e.chemin, apres);
    if (champVide) res.changements.push({ fichier: e.chemin, champ: 'linkOverrides', avant: JSON.stringify(e.donnees!.linkOverrides), apres: '(absent)', regle: REGLES_LOT6.vide });
    for (const k of cles) {
      const d = decisions.get(k);
      const regle = d !== undefined ? ('retirer' in d ? REGLES_LOT6.retrait : REGLES_LOT6.adresse) : brut[k] === '' && !Object.hasOwn(valeur, k) ? REGLES_LOT6.vide : base;
      res.changements.push({ fichier: e.chemin, champ: `linkOverrides[${JSON.stringify(k)}]`, avant: montrerBrute(brut[k]), apres: montrerBrute(brutApres[k]), regle });
    }
    return { apres, changes };
  };
  const classer = (r: Entree, oeuvre: string, apres: Json): void => {
    const affichee = affiches(apres);
    for (const [libelle, url] of Object.entries(surcharges(apres))) res.classement.push({ carte: String(r.donnees!.id), oeuvre, libelle, url, effet: effet(apres, libelle, affichee) });
  };

  for (const oeuvre of lues.decisions.keys()) if (!items.has(oeuvre)) res.decisionsSansSurcharge.push(`${oeuvre} : œuvre inconnue`);
  for (const [oeuvre, fiche] of [...items].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const siennes = cartes.get(oeuvre) ?? [];
    const decisions = lues.decisions.get(oeuvre) ?? new Map<string, DecisionSurcharge>();
    const parLibelle = new Map<string, string[]>();
    for (const s of [surcharges(fiche.donnees), ...siennes.map((r) => surcharges(r.donnees))]) {
      for (const [libelle, url] of Object.entries(s)) parLibelle.set(libelle, [...(parLibelle.get(libelle) ?? []), url]);
    }
    for (const [libelle, d] of decisions) {
      if (parLibelle.has(libelle)) continue;
      if ('retirer' in d) res.dejaAppliquees.push(`${oeuvre} « ${libelle} »`);
      else res.decisionsSansSurcharge.push(`${oeuvre} « ${libelle} »`);
    }
    // Les recos non publiques qui portent encore autre chose que la décision, sous un libellé décidé : une validation le ramènerait.
    // Listées avant tout le reste, même quand l'œuvre est déjà propre ou bloquée.
    for (const r of autres.get(oeuvre) ?? []) {
      const s = surcharges(r.donnees);
      for (const [libelle, d] of decisions) {
        if (!Object.hasOwn(s, libelle)) continue;
        // Une forme équivalente de l'adresse décidée (§ 4.5) n'est pas une autre adresse.
        if ('retirer' in d) res.copiesRestantes.push({ carte: String(r.donnees!.id), statut: r.donnees!.status, libelle, valeur: s[libelle], motif: 'libellé retiré' });
        else if (cleAdresse(s[libelle]) !== cleAdresse(d.adresse)) res.copiesRestantes.push({ carte: String(r.donnees!.id), statut: r.donnees!.status, libelle, valeur: s[libelle], motif: 'autre adresse que celle décidée' });
      }
    }
    if (parLibelle.size === 0 && ![fiche, ...siennes].some((e) => videSeulement(e.donnees!))) continue;
    const union = new Map<string, string>();
    let bloquee = false;
    for (const [libelle, urls] of parLibelle) {
      const d = decisions.get(libelle);
      const distinctes = [...new Set(urls)];
      if (d !== undefined) {
        if (distinctes.some((u) => !d.vues.includes(u))) {
          res.perimees.push({ oeuvre, libelle, vues: d.vues, adresses: distinctes });
          bloquee = true;
        } else if ('adresse' in d) union.set(libelle, d.adresse);
        continue;
      }
      if (new Set(distinctes.map((u) => cleAdresse(u))).size > 1) {
        res.enAttente.push({ oeuvre, libelle, adresses: distinctes });
        bloquee = true;
      } else if (distinctes.length > 1) {
        res.formes.push({ oeuvre, libelle, adresses: distinctes });
        bloquee = true;
      } else union.set(libelle, distinctes[0]);
    }
    // Une œuvre bloquée est classée telle qu'elle est : l'éditeur voit ce que font les surcharges à trancher.
    if (bloquee) {
      for (const r of siennes) classer(r, oeuvre, r.donnees!);
      continue;
    }
    const valeur = table(union);
    ecrire(fiche, valeur, REGLES_LOT6.union, decisions);
    for (const r of siennes) {
      const { apres, changes } = ecrire(r, valeur, REGLES_LOT6.miroir, decisions);
      classer(r, oeuvre, apres);
      if (changes.length === 0) continue;
      const avant = affiches(r.donnees!);
      const ensuite = affiches(apres);
      // Couverte seulement si chaque libellé qui change sur la carte a sa propre décision (R-L4).
      if (stable(avant) !== stable(ensuite)) res.cartesAffichees.push({ carte: String(r.donnees!.id), avant, apres: ensuite, decidee: changes.every((k) => decisions.has(k)) });
    }
  }

  res.classement.sort((a, b) => (a.carte < b.carte ? -1 : a.carte > b.carte ? 1 : a.libelle < b.libelle ? -1 : 1));
  for (const c of res.classement) res.effets[c.effet] = (res.effets[c.effet] ?? 0) + 1;
  res.apres = copies;
  const ids = (prefixe: string) => [...new Set(res.changements.filter((c) => c.fichier.startsWith(prefixe)).map((c) => String(copies.get(c.fichier)!.id)))].sort();
  res.ecrits = { fiches: ids('items/'), cartes: ids('recos/') };
  return res;
}
