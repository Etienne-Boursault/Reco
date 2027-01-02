/**
 * Les liens de l'œuvre (`02` § 4) : leur fusion depuis les recos, l'ordre de la
 * carte et celui de la fiche (§ 4.4), la vérification des listes « où
 * regarder » (R-L7).
 *
 * Rien ici n'écrit. Depuis le lot 8 (`05` § 3), les pages de la V2 suivent
 * ces règles : la carte appelle `liensDeCarte`, la fiche `liensDeFiche`
 * (`ficheOeuvre.ts`). La
 * règle de la carte de la V1 (`liensDeCarteActuelle`) et la fiche de la V1
 * (`work/aggregator.ts`) restent, pour dire ce qui change d'un site à l'autre.
 */
import { isAvoidedUrl, isSafeUrl, resolveLinks } from '../../data/merchants.ts';
import type { Ethics, RecoLinkKind } from '../../data/merchants.ts';
import type { Diffuseur, Json, Lien, Oeuvre } from './modele.ts';
import { REGLES_LIENS } from './liens.ts';
import { ATTRIBUTS_LIEN as ATTRIBUTS, lireLien, ouRegarderDabord, rejeteePar, rejetsDesListes, SOURCE_OEUVRE } from './liensCommuns.ts';
import type { ListeLiens } from './liensCommuns.ts';
import { cleAdresse, estAdresseHttp, estRecherche, formeFixe, libelleRegle, plateforme } from './plateforme.ts';
import type { ContexteAdresse, TableLibelles } from './plateforme.ts';

// Sortis dans `liensCommuns.ts` en 2c-3a (§ 9 du plan 2c-3) : les appelants les lisent encore ici.
export { ETHIQUES_LIEN, KINDS_LIEN, lireLien, ouRegarderDabord, SOURCE_OEUVRE } from './liensCommuns.ts';
/**
 * Un `kind` ou un `ethics` absent vaut la valeur par défaut du schéma, que la
 * carte affiche : absent contre une autre valeur explicite, ce sont deux
 * valeurs, pas une valeur manquante à reprendre.
 */
export const DEFAUTS_LIEN: Readonly<{ kind: string; ethics: string }> = REGLES_LIENS.defautsLien;
const defaut = (a: (typeof ATTRIBUTS)[number]): string | undefined => (a === 'kind' || a === 'ethics' ? DEFAUTS_LIEN[a] : undefined);


// --- La fusion des liens des recos sur l'œuvre ---------------------------------------

/** R-L2 : un lien de recherche retiré devant un lien direct de la même plateforme, journalisé. */
export interface RetraitRecherche {
  regle: 'R-L2';
  oeuvre: string;
  plateforme: string;
  url: string;
  label: string;
  /** Le lien direct qui le rend inutile. */
  direct: string;
  /** La région du lien retiré, seulement quand il en a une (2c-3a). */
  region?: string;
}

/** R-L4 : deux adresses d'une même plateforme, sous un même libellé, portées par des recos distinctes. */
export interface Contradiction {
  regle: 'R-L4';
  oeuvre: string;
  plateforme: string;
  label: string;
  urls: string[];
}

export interface FusionLiens {
  liens: Lien[];
  /** § 4.5 : adresses équivalentes ramenées à une seule entrée. */
  formesEquivalentes: number;
  /** R-L5 : adresses réécrites dans leur forme fixe (option `formeFixe`). */
  formesReecrites: { avant: string; apres: string; region?: string }[];
  /** R-L6 : libellés remplacés par leur libellé validé. */
  libellesReecrits: number;
  /** Même liste, même adresse, même région : le premier est gardé (`02` § 9). */
  doublons: number;
  /** Liens qui ne sont pas des objets avec une adresse et un libellé (règle C). */
  illisibles: number;
  attributsIllisibles: number;
  retraits: RetraitRecherche[];
  contradictions: Contradiction[];
  /** Un même lien avec deux valeurs d'un attribut : la première est gardée, à trancher. */
  attributsDivergents: { url: string; attribut: string; valeurs: unknown[] }[];
  /**
   * Un même lien avec deux valeurs d'un attribut, que l'éditeur a tranché (C3,
   * lot 5) : la décision est gardée. `url` est celle de la décision ; `copies`,
   * la valeur de chaque source, par défaut comprise.
   */
  attributsDecides: { url: string; attribut: string; valeurs: unknown[]; copies: Record<string, unknown>; decision: unknown }[];
  /**
   * Une décision qui trouve une valeur que l'éditeur n'avait pas vue : elle
   * n'est pas appliquée, l'attribut reste divergent, donc à trancher (`02` § 3.2).
   */
  attributsPerimes: { url: string; attribut: string; vues: readonly string[]; valeurs: unknown[] }[];
  /** Deux décisions pour un même attribut d'un même lien (deux formes d'une adresse) : aucune ne joue, l'attribut reste à trancher. */
  decisionsEnDouble: { url: string; attribut: string }[];
  /** L5-TMDB A : pages TMDB « où regarder » passées devant la fiche TMDB. */
  ouRegarderAvances: number;
  /** Un même lien sous deux libellés que la table ne réunit pas : le premier est gardé (C1, lot 1). */
  libellesDivergents: { url: string; valeurs: string[] }[];
  /** C2, D18 : un lien d'une liste qui ne passe pas, parce qu'une carte le rejette (`par`, triées), exactement ou par sa clé sûre. */
  rejetes: { source: string; url: string; par: string[] }[];
  /** Règle C : les entrées de `linksRejected` qui ne sont pas des textes non vides, et les valeurs qui ne sont pas des listes. */
  rejetsIllisibles: number;
  /** B1 (D18) : une forme fixe non écrite, parce qu'elle retomberait sur une adresse exactement rejetée par `par`. */
  formesFixesEcartees: { url: string; fixe: string; par: string[] }[];
}

/**
 * Les valeurs d'un attribut qu'une source porte, triées et sans doublon : une seule d'ordinaire,
 * plusieurs quand la source a deux formes d'une même adresse, ou deux régions, notées autrement.
 * Le fichier de décisions du lot 5 les écrit de même (une valeur, ou une liste) ; on les compare avec `stable`.
 */
export const valeursDeSource = (vs: Iterable<string>): string[] => [...new Set(vs)].sort();

/**
 * Une décision de l'éditeur sur un attribut d'un lien de l'œuvre (C3, lot 5) ;
 * l'adresse se compare par sa clé (§ 4.5), avec le contexte de l'œuvre.
 * `vues` : les valeurs que l'éditeur avait sous les yeux, par défaut comprise ;
 * une autre valeur apparue depuis suspend la décision.
 */
export interface DecisionAttributLien {
  url: string;
  attribut: 'kind' | 'ethics';
  valeur: string;
  vues: readonly string[];
}

export interface OptionsFusion {
  contexte?: ContexteAdresse;
  formeFixe?: boolean;
  libelles?: TableLibelles;
  /** Les attributs tranchés par l'éditeur pour cette œuvre : chacun ne joue que sur un attribut divergent. */
  decisionsAttributs?: readonly DecisionAttributLien[];
}

interface Entree {
  lien: Lien;
  cle: string;
  formes: Set<string>;
  sources: Set<string>;
  libelles: Set<string>;
}

/**
 * Réunit sur l'œuvre les liens de ses recos, dans l'ordre des listes reçues :
 * - § 4.5 : deux adresses équivalentes donnent un seul lien, sous la première
 *   forme, ou sous la forme fixe avec `formeFixe` (R-L5) ;
 * - R-L1 : deux liens directs vers la même plateforme restent tous les deux ;
 * - R-L2 : un lien de recherche part devant un lien direct de sa plateforme ;
 * - R-L4 : deux adresses d'une plateforme sous un même libellé, venues de
 *   recos distinctes, restent toutes deux et sont signalées ;
 * - R-L6 : un libellé connu de la table validée prend sa forme validée, puis
 *   la nature déduite de l'adresse s'il n'est que le nom de la plateforme
 *   (`libelleRegle`, décision L-01 B).
 * Aucun attribut n'est perdu : un attribut absent du premier est pris au suivant.
 * Deux valeurs d'un même attribut restent à trancher, sauf si l'éditeur l'a
 * fait (`decisionsAttributs`). Enfin, la page TMDB « où regarder » passe
 * devant la fiche TMDB (`ouRegarderDabord`, L5-TMDB A).
 *
 * 2c-3a (plan 2c-3, 14/11) : une liste peut porter les rejets de sa carte
 * (`rejets`) ; un lien qu'une carte rejette, exactement ou par sa clé sûre,
 * n'entre pas et se rend dans `rejetes`, sauf contre la carte qui garde
 * elle-même une forme équivalente à son rejet (C2, D18, D19) ; la forme fixe
 * ne retombe jamais sur une adresse exactement rejetée (B1) ; la fiche
 * (`SOURCE_OEUVRE`) ne compte pas dans le test de R-L4 (C3).
 */
export function fusionnerLiens(oeuvre: string, listes: readonly ListeLiens[], options: OptionsFusion = {}): FusionLiens {
  const { contexte = {}, libelles } = options;
  const res: FusionLiens = {
    liens: [], formesEquivalentes: 0, formesReecrites: [], libellesReecrits: 0, doublons: 0, illisibles: 0,
    attributsIllisibles: 0, retraits: [], contradictions: [], attributsDivergents: [], attributsDecides: [], attributsPerimes: [], decisionsEnDouble: [], libellesDivergents: [],
    ouRegarderAvances: 0, rejetes: [], rejetsIllisibles: 0, formesFixesEcartees: [],
  };
  // C2, D18 : les rejets des cartes, dans le contexte de l'œuvre, avant toute lecture (`liensCommuns.ts`).
  const rejets = rejetsDesListes(listes, contexte);
  res.rejetsIllisibles = rejets.illisibles;
  // Les décisions par clé d'adresse, dans le contexte de l'œuvre (§ 4.5) ; deux pour une même clé s'annulent.
  const decides = new Map<string, DecisionAttributLien>();
  const enDouble = new Set<string>();
  for (const d of options.decisionsAttributs ?? []) {
    const k = `${cleAdresse(d.url, contexte)}\u0000${d.attribut}`;
    if (decides.has(k) || enDouble.has(k)) {
      if (!enDouble.has(k)) res.decisionsEnDouble.push({ url: decides.get(k)!.url, attribut: d.attribut });
      res.decisionsEnDouble.push({ url: d.url, attribut: d.attribut });
      enDouble.add(k);
      decides.delete(k);
    } else decides.set(k, d);
  }
  // Un attribut divergent qu'une décision vise : la décision ne joue qu'à la fin, toutes les valeurs connues.
  // Elle vaut pour l'adresse, donc pour toutes ses régions : les clés ci-dessous sont `adresse + attribut`.
  const tranches = new Map<string, DecisionAttributLien>();
  // Les valeurs de chaque copie d'un attribut décidé, par source : une source peut en porter deux (deux formes d'une adresse, deux régions).
  const copies = new Map<string, Map<string, Set<string>>>();
  // Et toutes les valeurs des copies retenues, toutes régions et formes comprises
  // (un doublon exact d'une même liste est écarté avant, le premier gardé : `02` § 9).
  const toutes = new Map<string, Set<string>>();
  const noter = (adresse: string, source: string, l: Lien): void => {
    for (const a of ['kind', 'ethics'] as const) {
      const k = `${adresse}\u0000${a}`;
      if (!decides.has(k)) continue;
      const v = l[a] ?? DEFAUTS_LIEN[a];
      const parSource = copies.get(k) ?? new Map<string, Set<string>>();
      parSource.set(source, (parSource.get(source) ?? new Set()).add(v));
      copies.set(k, parSource);
      toutes.set(k, (toutes.get(k) ?? new Set()).add(v));
    }
  };
  const parCle = new Map<string, Entree>();
  for (const { source, liens } of listes) {
    if (liens === undefined || liens === null) continue;
    if (!Array.isArray(liens)) {
      res.illisibles += 1;
      continue;
    }
    const vusIci = new Set<string>();
    for (const brut of liens) {
      const { lien, attributsIllisibles } = lireLien(brut);
      res.attributsIllisibles += attributsIllisibles;
      if (lien === undefined) {
        res.illisibles += 1;
        continue;
      }
      const par = rejeteePar(lien.url, rejets, contexte);
      if (par.length > 0) {
        res.rejetes.push({ source, url: lien.url, par });
        continue;
      }
      const ici = `${lien.url}\u0000${lien.region ?? ''}`;
      if (vusIci.has(ici)) {
        res.doublons += 1;
        continue;
      }
      vusIci.add(ici);
      const label = libelleRegle(lien.label, lien.url, libelles);
      if (label !== lien.label) res.libellesReecrits += 1;
      // La région fait partie de la clé d'un lien (`02` § 4.7, § 9) : deux liens
      // qui ne diffèrent que par elle restent deux entrées.
      const adresse = cleAdresse(lien.url, contexte);
      const cle = `${adresse}\u0000${lien.region ?? ''}`;
      const deja = parCle.get(cle);
      noter(adresse, source, lien);
      if (deja === undefined) {
        parCle.set(cle, { lien: { ...lien, label }, cle: adresse, formes: new Set([lien.url]), sources: new Set([source]), libelles: new Set([label]) });
        continue;
      }
      deja.formes.add(lien.url);
      deja.sources.add(source);
      deja.libelles.add(label);
      for (const a of ATTRIBUTS) {
        const ancien = deja.lien[a] ?? defaut(a);
        const nouveau = lien[a] ?? defaut(a);
        if (nouveau === undefined || lien[a] === deja.lien[a]) continue;
        if (ancien === undefined || (deja.lien[a] === undefined && nouveau === ancien)) (deja.lien as unknown as Json)[a] = lien[a];
        else if (ancien !== nouveau) {
          const d = decides.get(`${adresse}\u0000${a}`);
          if (d === undefined) {
            res.attributsDivergents.push({ url: deja.lien.url, attribut: a, valeurs: [deja.lien[a], lien[a]] });
            continue;
          }
          // La fusion continue comme sans décision ; la décision ne joue qu'à la fin.
          tranches.set(`${adresse}\u0000${a}`, d);
        }
      }
    }
  }
  // Une décision ne vaut que pour les valeurs que l'éditeur a vues (`02` § 3.2,
  // « jamais appliqué sans ta décision ») : une valeur apparue depuis la
  // suspend, et l'attribut redevient divergent, gelé jusqu'à une décision.
  // Sauf la valeur décidée elle-même (PRIMP-D24, 24/11/2026) : une fiche amorcée
  // la porte déjà, et l'appliquer rend la même valeur, donc rien n'est caché à l'éditeur.
  for (const [k, d] of tranches) {
    const adresse = k.slice(0, k.lastIndexOf('\u0000'));
    // Toutes les régions de l'adresse : la décision les couvre toutes, même celles où l'attribut ne diverge pas.
    const visees = [...parCle.values()].filter((e) => e.cle === adresse);
    const parSource = Object.fromEntries([...(copies.get(k) ?? [])].map(([s, vs]) => [s, valeursDeSource(vs)]));
    const valeurs = [...(toutes.get(k) ?? [])];
    if (valeurs.every((v) => v === d.valeur || d.vues.includes(v))) {
      for (const e of visees) (e.lien as unknown as Json)[d.attribut] = d.valeur;
      res.attributsDecides.push({ url: d.url, attribut: d.attribut, valeurs, copies: parSource, decision: d.valeur });
      continue;
    }
    res.attributsDivergents.push({ url: visees[0].lien.url, attribut: d.attribut, valeurs });
    res.attributsPerimes.push({ url: d.url, attribut: d.attribut, vues: d.vues, valeurs });
  }
  const entrees = [...parCle.values()];
  for (const e of entrees) {
    if (e.formes.size > 1) res.formesEquivalentes += e.formes.size - 1;
    if (e.libelles.size > 1) res.libellesDivergents.push({ url: e.lien.url, valeurs: [...e.libelles] });
    if (options.formeFixe) {
      const fixe = formeFixe(e.lien.url, contexte);
      // B1 (D18, option (a) du 14/11) : jamais la forme fixe sur une adresse que l'éditeur a retirée.
      const ecartee = rejets.parAdresse.get(fixe);
      if (fixe !== e.lien.url && ecartee !== undefined) res.formesFixesEcartees.push({ url: e.lien.url, fixe, par: [...ecartee].sort() });
      else if (fixe !== e.lien.url) {
        res.formesReecrites.push({ avant: e.lien.url, apres: fixe, ...(e.lien.region === undefined ? {} : { region: e.lien.region }) });
        e.lien.url = fixe;
      }
    }
  }
  // R-L2.
  const directs = new Map<string, string>();
  for (const e of entrees) {
    const p = plateforme(e.lien.url);
    if (p !== undefined && !estRecherche(e.lien.url) && !directs.has(p)) directs.set(p, e.lien.url);
  }
  const gardees = entrees.filter((e) => {
    const p = plateforme(e.lien.url);
    const direct = p === undefined ? undefined : directs.get(p);
    if (direct === undefined || !estRecherche(e.lien.url)) return true;
    res.retraits.push({ regle: 'R-L2', oeuvre, plateforme: p as string, url: e.lien.url, label: e.lien.label, direct, ...(e.lien.region === undefined ? {} : { region: e.lien.region }) });
    return false;
  });
  // R-L4.
  const groupes = new Map<string, Entree[]>();
  for (const e of gardees) {
    const p = plateforme(e.lien.url);
    if (p === undefined || estRecherche(e.lien.url)) continue;
    const k = `${p}\u0000${e.lien.label.toLocaleLowerCase('fr')}`;
    groupes.set(k, [...(groupes.get(k) ?? []), e]);
  }
  // C3 (plan 2c, corrigé en 2c-3a, 14/11) : la fiche ne compte pas, sans quoi, une fois les deux
  // adresses réunies sur elle, le signalement s'éteindrait pour toujours (R-L4).
  const cartes = (e: Entree): string[] => [...e.sources].filter((s) => s !== SOURCE_OEUVRE);
  for (const [k, groupe] of groupes) {
    // Deux objets : deux adresses non équivalentes, venues de cartes dont aucune ne porte les deux.
    const disjointes = groupe.some((a, i) =>
      groupe.slice(i + 1).some((b) => a.cle !== b.cle && !cartes(a).some((s) => b.sources.has(s))));
    if (disjointes) {
      const urls = [...new Set(groupe.map((e) => e.lien.url))];
      res.contradictions.push({ regle: 'R-L4', oeuvre, plateforme: k.split('\u0000')[0], label: groupe[0].lien.label, urls });
    }
  }
  const ordre = ouRegarderDabord(gardees.map((e) => e.lien));
  res.ouRegarderAvances = ordre.avances;
  res.liens = ordre.liens;
  return res;
}

// --- La carte (§ 4.4) ------------------------------------------------------------------

/** Ce que la carte lit de la vue reco. */
export interface RecoPourCarte {
  title: string;
  creator?: string;
  types: string[];
  externalIds?: Record<string, string | undefined>;
  links?: { label: string; url: string; kind?: RecoLinkKind; ethics?: Ethics }[];
  linkOverrides?: Record<string, string>;
  customLinks?: { label: string; url: string; logoUrl?: string }[];
}

export interface LienDeCarte {
  label: string;
  url: string;
  kind?: RecoLinkKind;
  ethics?: Ethics;
  logoUrl?: string;
}

/** Six liens au plus sur une carte, comme aujourd'hui [V `RecoCard.astro:202`]. */
export const LIENS_PAR_CARTE = 6;

/**
 * Les liens de la carte d'une citation (`02` § 4.4) :
 * 1. la base est `links`, ou les liens dérivés (`resolveLinks`) si elle est vide ;
 * 2. `linkOverrides` remplace une adresse par libellé ;
 * 3. `customLinks` passe devant ;
 * 4. un seul lien par plateforme, le premier (R-L3) ;
 * 5. comme aujourd'hui : `isSafeUrl`, le marquage `avoid`, six liens au plus.
 * Le filtre `isSafeUrl` joue avant le choix du premier lien, comme dans la
 * carte de la V1 : une adresse refusée ne cache pas la suivante.
 */
export function liensDeCarte(reco: RecoPourCarte): LienDeCarte[] {
  const base: LienDeCarte[] = reco.links && reco.links.length > 0 ? reco.links : resolveLinks(reco);
  const surcharges = reco.linkOverrides ?? {};
  const surchargees = base.map((l) => (Object.hasOwn(surcharges, l.label) && surcharges[l.label] ? { ...l, url: surcharges[l.label] } : l));
  const perso: LienDeCarte[] = (reco.customLinks ?? []).map((l) => ({ label: l.label, url: l.url, ethics: 'neutral', logoUrl: l.logoUrl }));
  const surs = [...perso, ...surchargees]
    .filter((l) => isSafeUrl(l.url))
    .map((l) => (isAvoidedUrl(l.url) ? { ...l, ethics: 'avoid' as const } : l));
  const vues = new Set<string>();
  const premiers = surs.filter((l) => {
    const p = plateforme(l.url) ?? l.url;
    if (vues.has(p)) return false;
    vues.add(p);
    return true;
  });
  return premiers.slice(0, LIENS_PAR_CARTE);
}

/**
 * La carte de la V1 [V `RecoCard.astro` de Reco], reprise telle quelle pour
 * que la liste des cartes qui changent (lots 5 et 8) la compare au modèle :
 * liens ou liens dérivés, surcharges par libellé, `customLinks`
 * devant, `isSafeUrl`, marquage `avoid`, dédoublonnage par libellé (casse
 * ignorée) ET par adresse, six liens au plus. La surcharge se lit sans
 * `Object.hasOwn`, comme dans le composant.
 */
export function liensDeCarteActuelle(reco: RecoPourCarte): LienDeCarte[] {
  const autoLinks: LienDeCarte[] = reco.links && reco.links.length > 0 ? reco.links : resolveLinks(reco);
  const overrides = reco.linkOverrides ?? {};
  const rawLinks = autoLinks.map((l) => (overrides[l.label] ? { ...l, url: overrides[l.label] } : l));
  const customLinks: LienDeCarte[] = (reco.customLinks ?? []).map((l) => ({ label: l.label, url: l.url, ethics: 'neutral' as const, logoUrl: l.logoUrl }));
  const mergedLinks = [...customLinks, ...rawLinks]
    .filter((l) => isSafeUrl(l.url))
    .map((l) => (isAvoidedUrl(l.url) ? { ...l, ethics: 'avoid' as const } : l));
  const linkSeen = new Map<string, LienDeCarte>();
  const urlsVues = new Set<string>();
  for (const l of mergedLinks) {
    const k = l.label.toLowerCase();
    if (linkSeen.has(k) || urlsVues.has(l.url)) continue;
    linkSeen.set(k, l);
    urlsVues.add(l.url);
  }
  return Array.from(linkSeen.values()).slice(0, LIENS_PAR_CARTE);
}

// --- Les listes « où regarder » (R-L7) ---------------------------------------------------

/**
 * Le verdict de la vérification dans le Chrome de l'éditeur, avec ses comptes
 * (R-L7, lot 2) : lien direct qui mène à la bonne œuvre ; lien de recherche
 * remplacé par le lien direct ; plateforme qui n'a pas l'œuvre ; plateforme
 * sans compte de l'éditeur.
 */
export type VerdictDiffuseur =
  | { etat: 'direct' }
  | { etat: 'remplace'; url: string }
  | { etat: 'absent' }
  | { etat: 'sans-compte' };

/**
 * R-L7 : seuls les diffuseurs vérifiés sont publiés. Sans verdict, un diffuseur
 * reste à vérifier ; sans compte, il reste de côté. Aucun n'est publié par défaut.
 */
export function diffuseursVerifies(
  candidats: readonly Diffuseur[],
  verdicts: ReadonlyMap<string, VerdictDiffuseur>,
): { publies: Diffuseur[]; deCote: Diffuseur[]; aVerifier: Diffuseur[]; supprimes: Diffuseur[] } {
  const res = { publies: [] as Diffuseur[], deCote: [] as Diffuseur[], aVerifier: [] as Diffuseur[], supprimes: [] as Diffuseur[] };
  for (const d of candidats) {
    const v = verdicts.get(d.url);
    if (v === undefined) res.aVerifier.push(d);
    else if (v.etat === 'direct' && !estRecherche(d.url)) res.publies.push(d);
    else if (v.etat === 'remplace' && estAdresseHttp(v.url) && !estRecherche(v.url)) res.publies.push({ ...d, url: v.url });
    else if (v.etat === 'sans-compte') res.deCote.push(d);
    else if (v.etat === 'absent') res.supprimes.push(d);
    else res.aVerifier.push(d);
  }
  return res;
}
