/**
 * Le lot 7 des valeurs (`05` § 3, PR-MC-donnees) : les redirections qui
 * partent d'une fiche vivante (`02` § 7.4), calculées sans rien écrire.
 *
 * - Une redirection `/<source>/oeuvre/<a>` → `/<source>/oeuvre/<b>` dont la
 *   fiche `a` existe encore attend une décision (`lireDecisionsLot7`) : la
 *   fusionner dans une fiche vivante de la même source (R-ID-5). Ses
 *   citations sont repointées, son titre et ses autres noms deviennent des
 *   noms de la fiche gardée (comme `fusion_items_doublons.fusionner` de la V1,
 *   pour la recherche). La fusion elle-même, redirection puis suppression du
 *   fichier, reste au registre (R-ID-8, `tools/fusionner_fiche.py`) : ce module
 *   calcule la table qu'elle laissera, chaînes raccourcies (ADR 0053), pour la
 *   simulation et pour contrôler la table relue.
 * - Seuls les noms passent : la fiche gardée garde ses propres valeurs. Une
 *   fusion est refusée si elle demanderait de décider d'une valeur : fiche
 *   perdante qui porte autre chose que son titre, ses noms et ses types, noms
 *   de la fiche gardée qui ne sont pas une liste de textes, citation publique
 *   ou qui a une carte (miroir = propriétaire).
 * - Un fichier lu du corpus qui nomme encore la fiche perdante, citations
 *   comprises hors de `itemId`, est refusé : il viserait une fiche absente.
 * - Une table illisible, une entrée hors du format fermé, une redirection en
 *   double : rien n'est calculé, l'écriture est refusée (`tableInvalide`). Le
 *   registre désigne une fiche par son nom de fichier et sa source par son
 *   dossier : une fiche dont le fichier ne porte pas son identifiant, ou dont
 *   la redirection nomme une autre source, est refusée.
 * - Un nom qui passe à la gardée et qu'une autre fiche porte aussi, comparé
 *   comme le registre compare les noms, est signalé (`nomsPartages`) : la
 *   perdante le partageait déjà.
 * - Aucune page ne change (`pages`) : seule l'adresse de la perdante change de
 *   destination (`adressesRedirigees`).
 * - L'arbitrage a une ligne par valeur changée, avec sa règle (`02` § 3.3).
 *
 * Le module est pur : l'outil `scripts/lot-redirection.ts` lit, écrit et rapporte.
 */
import { problemesEnTete, selonEnTete } from './arbitrage.ts';
import { estObjet } from './formes.ts';
import { adresseOeuvre, FORMATS, statutDe, type Corpus, type Entree, type Json } from './invariants.ts';
import { FICHIER_REDIRECTIONS } from './lireCorpus.ts';
import type { Changement } from './lotLiens.ts';

export const REGLES_LOT7 = {
  citation: 'R-ID-5 (citation repointée vers la fiche gardée)',
  nom: 'R-ID-5 (le titre de la fiche fusionnée devient un nom de la fiche gardée)',
  suppression: 'R-ID-5 (fiche fusionnée, fichier supprimé)',
  redirection: 'R-ID-5 (redirection vers la fiche gardée)',
  chaine: 'ADR 0053 (chaîne raccourcie)',
} as const;

/** Les champs qu'une fiche fusionnée peut porter sans qu'une valeur se perde : `types` n'est pas repris, la fiche gardée garde les siens. */
const CHAMPS_ADMIS = new Set(['id', 'schemaVersion', 'title', 'aliases', 'types']);

export interface DecisionsLot7 {
  /** Fiche source de la redirection → fiche gardée. */
  decisions: Map<string, string>;
  references: string[];
  problemes: string[];
  le?: string;
  decidePar?: string;
}

/** `{ lot: 7, decidePar, le, decisions: [texte…], entites: [{ oeuvre, decision: "fusionner", vers }] }`. */
export function lireDecisionsLot7(contenu: string): DecisionsLot7 {
  const decisions = new Map<string, string>();
  const problemes: string[] = [];
  let d: unknown;
  try {
    d = JSON.parse(contenu);
  } catch {
    return { decisions, references: [], problemes: ['fichier de décisions illisible : JSON invalide'] };
  }
  if (!estObjet(d)) return { decisions, references: [], problemes: ['fichier de décisions : un objet est attendu'] };
  const enTete = problemesEnTete(d, 7);
  problemes.push(...enTete);
  const references = Array.isArray(d.decisions) ? d.decisions.filter((x): x is string => typeof x === 'string') : [];
  if (!Array.isArray(d.entites)) return { decisions, references, problemes: [...problemes, 'entites manque : une liste est attendue'] };
  d.entites.forEach((x, i) => {
    if (!estObjet(x) || typeof x.oeuvre !== 'string' || !FORMATS.oeuvre.test(x.oeuvre)) return void problemes.push(`entrée ${i} : oeuvre est attendue, un identifiant d’œuvre au format fermé`);
    if (x.decision !== 'fusionner' || typeof x.vers !== 'string' || !FORMATS.oeuvre.test(x.vers) || x.vers === x.oeuvre) {
      return void problemes.push(`entrée ${i} (${x.oeuvre}) : decision vaut « fusionner », avec vers, l’identifiant d’une autre fiche`);
    }
    if (decisions.has(x.oeuvre)) return void problemes.push(`en double : ${x.oeuvre}`);
    decisions.set(x.oeuvre, x.vers);
  });
  return { ...selonEnTete(enTete, d, { decisions }, { decisions: new Map() }), references, problemes };
}

export interface Fusion {
  /** La fiche perdante (chemin relatif au contenu) et l'identifiant de la gardée. */
  perdante: string;
  vers: string;
}

export interface ResultatLot7 {
  changements: Changement[];
  /** Les citations et fiches gardées réécrites : chemin (relatif au contenu) → données. */
  apres: Map<string, Json>;
  /** Les fusions que le registre fera, après l'écriture de `apres`. */
  fusions: Fusion[];
  /** La table des redirections que les fusions laisseront, si elle change. */
  redirections?: Record<string, string>;
  /** Les fiches vivantes d'où part une redirection, avant le lot. */
  sources: string[];
  /** La table ou le corpus ne se lisent pas sans ambiguïté : rien n'est calculé. */
  tableInvalide: string[];
  /** Une source sans décision : l'écriture est refusée. */
  enAttente: string[];
  /** Une décision qui ne s'applique pas, avec sa raison : l'écriture est refusée. */
  refus: string[];
  /** Une décision dont l'effet est déjà dans le corpus : le rejeu n'a rien à écrire. */
  dejaAppliquees: string[];
  /** Une décision qui ne vise aucune source, ni appliquée : l'écriture est refusée. */
  perimees: string[];
  /** Un nom de la gardée qu'une autre fiche vivante porte aussi (`nomsPartages`) : signalé. */
  nomsPartages: string[];
  /**
   * Les pages qui changent, la preuve de `05` § 3 face à la différence de `dist/` : aucune par
   * construction. La perdante n'a pas de page (sinon, refusée), la citation repointée est écartée,
   * et les noms (`aliases`) ne s'affichent nulle part ; la liste vide se compare au `dist/` construit.
   */
  pages: string[];
  /** Les adresses dont la redirection change, servies par le serveur et non par `dist/`. */
  adressesRedirigees: string[];
}

interface Redirection {
  cle: string;
  source: string;
  vers: string;
}

/** L'identifiant apparaît comme un mot entier : ni « zzp1zz » pour p1, ni un bout d'empreinte. */
const nomme = (texte: string, id: string): boolean =>
  new RegExp(`(?:^|[^a-z0-9-])${id.replace(/[-]/g, '\\-')}(?:$|[^a-z0-9-])`).test(texte);

/** Un nom comme le registre le compare (`identity._normalize_text`) : sans accents ni ponctuation, en minuscules. */
export const normaliserNom = (n: unknown): string =>
  typeof n === 'string'
    ? n.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';

const idDe = (e: Entree): string | undefined => (typeof e.donnees?.id === 'string' ? e.donnees.id : undefined);
const dossierDe = (chemin: string): string => chemin.slice(0, chemin.lastIndexOf('/'));

/**
 * Les fiches et la table, refusées dès qu'une redirection est en double ou sort du format.
 * Une fiche en double est refusée avant, par `problemesDeForme` de l'outil.
 */
function lire(corpus: Corpus): { fiches: Map<string, Entree>; adresses: Map<string, Redirection>; invalides: string[] } {
  const fiches = new Map(corpus.items.filter((e) => idDe(e) !== undefined).map((e) => [idDe(e)!, e]));
  const adresses = new Map<string, Redirection>();
  const invalides: string[] = corpus.erreurRedirections === undefined ? [] : [`table des redirections illisible : ${corpus.erreurRedirections}`];
  for (const [cle, cible] of Object.entries(corpus.redirections)) {
    const a = adresseOeuvre(cle);
    const b = adresseOeuvre(cible);
    if (a === null || b === null) {
      invalides.push(`redirection hors du format fermé : ${JSON.stringify(cle)} → ${JSON.stringify(cible)}`);
      continue;
    }
    if (adresses.has(a.oeuvre)) invalides.push(`redirection en double depuis ${a.oeuvre} : ${adresses.get(a.oeuvre)!.cle}, ${cle}`);
    adresses.set(a.oeuvre, { cle, source: a.source, vers: b.oeuvre });
  }
  return { fiches, adresses, invalides };
}

export function calculerLot7(corpus: Corpus, lues: Pick<DecisionsLot7, 'decisions'>): ResultatLot7 {
  const { fiches, adresses, invalides } = lire(corpus);
  const sources = invalides.length > 0 ? [] : [...adresses.keys()].filter((id) => fiches.has(id)).sort();
  const r: ResultatLot7 = {
    changements: [], apres: new Map(), fusions: [], sources, tableInvalide: invalides, enAttente: [], refus: [], dejaAppliquees: [], perimees: [], nomsPartages: [],
    pages: [], adressesRedirigees: [],
  };
  if (invalides.length > 0) return r;
  const nouvelle = { ...(corpus.redirections as Record<string, string>) };
  for (const id of sources) {
    const vers = lues.decisions.get(id);
    if (vers === undefined) {
      r.enAttente.push(id);
      continue;
    }
    const raison = refusDeFusion(corpus, fiches, adresses, id, vers);
    if (raison !== undefined) {
      r.refus.push(`${id} → ${vers} : ${raison}`);
      continue;
    }
    fusionner(corpus, r, fiches.get(id)!, fiches.get(vers)!, id, vers);
    r.nomsPartages.push(...nomsPartages(fiches, fiches.get(id)!.donnees!, id, vers));
    const { cle, source, vers: avant } = adresses.get(id)!;
    const cible = `/${source}/oeuvre/${vers}`;
    for (const [k, v] of Object.entries(nouvelle)) {
      if (v === `/${source}/oeuvre/${id}` && k !== cle) {
        nouvelle[k] = cible;
        r.changements.push({ fichier: FICHIER_REDIRECTIONS, champ: k, avant: v, apres: cible, regle: REGLES_LOT7.chaine });
      }
    }
    nouvelle[cle] = cible;
    // Après une panne où le registre a déjà écrit la redirection, elle mène déjà à la gardée : rien à inscrire.
    if (avant !== vers) r.changements.push({ fichier: FICHIER_REDIRECTIONS, champ: cle, avant: `/${source}/oeuvre/${avant}`, apres: cible, regle: REGLES_LOT7.redirection });
  }
  for (const [id, vers] of [...lues.decisions].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (sources.includes(id)) continue;
    // Appliquée : la fiche n'est plus là et son adresse mène à la gardée, ou là où la gardée a été fusionnée depuis.
    const cible = adresses.get(id)?.vers;
    const applique = !fiches.has(id) && cible !== undefined && (cible === vers || (!fiches.has(vers) && adresses.get(vers)?.vers === cible));
    (applique ? r.dejaAppliquees : r.perimees).push(id);
  }
  if (r.fusions.length > 0) r.redirections = nouvelle;
  r.adressesRedirigees = [...new Set(r.changements.filter((c) => c.fichier === FICHIER_REDIRECTIONS).map((c) => c.champ))].sort();
  return r;
}

function refusDeFusion(corpus: Corpus, fiches: Map<string, Entree>, adresses: Map<string, Redirection>, id: string, vers: string): string | undefined {
  const gardee = fiches.get(vers);
  const perdue = fiches.get(id)!;
  if (gardee === undefined) return 'la fiche gardée n’existe pas';
  if (dossierDe(gardee.chemin) !== dossierDe(perdue.chemin)) return `la fiche gardée est dans une autre source (${gardee.chemin})`;
  // Le registre désigne une fiche par son nom de fichier, et déduit la source de son dossier.
  for (const [e, attendu] of [[perdue, id], [gardee, vers]] as const) {
    if (!e.chemin.endsWith(`/${attendu}.json`)) return `${e.chemin} ne porte pas le nom de son identifiant (${attendu}.json)`;
  }
  const source = adresses.get(id)!.source;
  if (dossierDe(perdue.chemin) !== `items/${source}`) return `la redirection part de la source ${source}, la fiche est dans ${dossierDe(perdue.chemin)}`;
  if (adresses.has(vers)) return 'la fiche gardée est elle-même redirigée';
  const enTrop = Object.keys(perdue.donnees!).filter((k) => !CHAMPS_ADMIS.has(k));
  if (enTrop.length > 0) return `la fiche porte ${enTrop.join(', ')}, des valeurs que la fusion devrait décider`;
  const noms = (d: Json) => d.aliases === undefined || (Array.isArray(d.aliases) && d.aliases.every((a) => typeof a === 'string'));
  if (!noms(perdue.donnees!) || !noms(gardee.donnees!)) return 'des noms (aliases) qui ne sont pas une liste de textes';
  const citations = corpus.mentions.filter((m) => m.donnees?.itemId === id);
  const publiques = citations.filter((m) => statutDe(m.donnees!) !== 'discarded').map(idDe);
  if (publiques.length > 0) return `citation non écartée : ${publiques.join(', ')} (la fiche a une page)`;
  const cartes = new Set(corpus.recos.map(idDe));
  const avecCarte = citations.map(idDe).filter((c) => c !== undefined && cartes.has(c));
  if (avecCarte.length > 0) return `citation qui a une carte : ${avecCarte.join(', ')}`;
  // Toute autre mention de l'identifiant, dans les citations repointées (hors `itemId`) comme ailleurs.
  const sansItemId = (e: Entree): Json => (citations.includes(e) ? { ...e.donnees!, itemId: null } : e.donnees!);
  const autres = [...corpus.sources, ...corpus.episodes, ...corpus.recos, ...corpus.items, ...corpus.mentions]
    .filter((e) => e.donnees !== undefined && e !== perdue && nomme(JSON.stringify(sansItemId(e)), id))
    .map((e) => e.chemin);
  if (autres.length > 0) return `nommée ailleurs : ${autres.join(', ')}`;
  return undefined;
}

/**
 * Les noms qui passent à la gardée et qu'une autre fiche vivante porte aussi (R-ID-3) : le
 * partage existait déjà avec la perdante, la fusion le déplace sans le créer. Signalés, pas refusés.
 */
function nomsPartages(fiches: Map<string, Entree>, perdue: Json, id: string, vers: string): string[] {
  const nomsDe = (d: Json) => [d.title, ...(Array.isArray(d.aliases) ? d.aliases : [])].map(normaliserNom).filter((n) => n !== '');
  const passent = new Set(nomsDe(perdue));
  return [...fiches]
    .filter(([autre]) => autre !== id && autre !== vers)
    .flatMap(([autre, e]) => nomsDe(e.donnees!).filter((n) => passent.has(n)).map((n) => `« ${n} » : ${vers} (venu de ${id}) et ${autre}`));
}

function fusionner(corpus: Corpus, r: ResultatLot7, perdue: Entree, gardee: Entree, id: string, vers: string): void {
  for (const m of corpus.mentions.filter((e) => e.donnees?.itemId === id)) {
    r.apres.set(m.chemin, { ...m.donnees!, itemId: vers });
    r.changements.push({ fichier: m.chemin, champ: 'itemId', avant: id, apres: vers, regle: REGLES_LOT7.citation });
  }
  const d = r.apres.get(gardee.chemin) ?? gardee.donnees!;
  const avant = (d.aliases as string[] | undefined) ?? [];
  const noms = [...avant];
  const p = perdue.donnees!;
  for (const n of [p.title, ...((p.aliases as string[] | undefined) ?? [])]) {
    if (typeof n === 'string' && n !== '' && n !== d.title && !noms.includes(n)) noms.push(n);
  }
  if (noms.length > avant.length) {
    r.apres.set(gardee.chemin, { ...d, aliases: noms });
    r.changements.push({ fichier: gardee.chemin, champ: 'aliases', avant: JSON.stringify(avant), apres: JSON.stringify(noms), regle: REGLES_LOT7.nom });
  }
  r.fusions.push({ perdante: perdue.chemin, vers });
  r.changements.push({ fichier: perdue.chemin, champ: '(fichier)', avant: String(p.title ?? id), apres: '(supprimé)', regle: REGLES_LOT7.suppression });
}
