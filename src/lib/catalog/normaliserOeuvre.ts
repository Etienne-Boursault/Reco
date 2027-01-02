/**
 * L'œuvre du modèle, tirée de sa fiche et des recos validées qui la citent
 * (`02` § 2.1, § 4, § 4.6). Chaque différence entre ces copies devient un
 * écart (`arbitrage.ts`), avec la règle qui la tranche ou la propose.
 */
import { classerLiens } from './liens.ts';
import { estObjet } from './formes.ts';
import { majorite } from './arbitrage.ts';
import type { Arbitre, ClasseModele } from './arbitrage.ts';
import { createurSuspect, lecteur } from './lecture.ts';
import { diffuseursVerifies, ETHIQUES_LIEN, fusionnerLiens, lireLien, ouRegarderDabord, SOURCE_OEUVRE } from './liensOeuvre.ts';
import type { Contradiction, DecisionAttributLien, FusionLiens, RetraitRecherche, VerdictDiffuseur } from './liensOeuvre.ts';
import { cartesEnEcart, ensembleIsbn } from './accordIsbn.ts';
import { formeReco, lienReco, memeValeur, stable } from './modele.ts';
import type { Diffuseur, IdentifiantsExternes, Json, Lien, Oeuvre } from './modele.ts';
import { cleAdresse, formeFixe, poigneeDesLiens } from './plateforme.ts';
import type { ContexteAdresse, TableLibelles } from './plateforme.ts';
import { compter, signaler, tmdbEntier } from './valeurs.ts';
import type { Journal } from './valeurs.ts';

export interface ContexteOeuvre {
  arbitre: Arbitre;
  journal: Journal;
  /** Le rang de la reco par la date de son épisode, pour départager une égalité. */
  rang: (reco: string) => number;
  formeFixe: boolean;
  libelles?: TableLibelles;
  verdicts: ReadonlyMap<string, VerdictDiffuseur>;
  retraits: RetraitRecherche[];
  contradictions: Contradiction[];
  formesReecrites: { oeuvre: string; avant: string; apres: string; region?: string }[];
  diffuseursAVerifier: { n: number };
  /** Ce que la fusion des liens a fait, compté sur tout le corpus (`02` § 9 : les doublons, « PR-MC le compte »). */
  liens: { doublons: number; formesEquivalentes: number; libellesDivergents: number; libellesReecrits: number; ouRegarderAvances: number };
  /** Les attributs de liens tranchés par l'éditeur (C3, lot 5), par œuvre. */
  decisionsLiens: ReadonlyMap<string, readonly DecisionAttributLien[]>;
  /** Ceux qui ont joué sur un attribut divergent : une décision absente d'ici ne vise aucun écart. */
  attributsDecides: { oeuvre: string; url: string; attribut: string; valeurs: unknown[]; copies: Record<string, unknown>; decision: unknown }[];
  /** Celles qu'une valeur apparue depuis suspend : l'écart reste en attente. */
  attributsPerimes: { oeuvre: string; url: string; attribut: string; vues: readonly string[]; valeurs: unknown[] }[];
  /** Deux décisions pour un même attribut d'un même lien : aucune ne joue. */
  decisionsEnDouble: { oeuvre: string; url: string; attribut: string }[];
  /** La fusion des liens de chaque œuvre citée, telle que la construction l'a faite (2c-3a : le test croisé la lit). */
  fusions: Map<string, FusionDeLOeuvre>;
}

/** La fusion des liens d'une œuvre (`fusionDeLOeuvre`) : ses cartes prises dans l'ordre de la fusion, son contexte, son résultat. */
export interface FusionDeLOeuvre {
  cartes: string[];
  contexte: ContexteAdresse;
  fusion: FusionLiens;
  /** D27 : un libellé ou un attribut à trancher (avec la forme fixe, des formes équivalentes ne suspendent pas). */
  enAttente: boolean;
}

/** Une reco validée, nettoyée, et la même telle que la V1 l'écrit. */
export interface RecoDeCitation {
  id: string;
  r: Json;
  brute: Json;
}

const IDS_ADRESSES = new Set(['watchPage', 'website', 'deezer', 'spotify']);
const ETHIQUES = new Set<string>(ETHIQUES_LIEN);

/** L'œuvre telle que sa fiche la décrit, sans les recos (une œuvre sans citation publique). */
export function oeuvreDeFiche(it: Json, id: string, journal: Journal): Oeuvre {
  const l = lecteur(it, id, journal);
  const o: Oeuvre = { id, title: l.texte('title') ?? '', types: l.textes('types') ?? [] };
  if (o.title === '') signaler(journal, 'oeuvre-incomplete', id, 'titre absent');
  const creator = l.texte('creator');
  if (creator !== undefined) o.creator = creator;
  const year = l.entier('year');
  if (year !== undefined) o.year = year;
  // R4 B (27/11) : la date vient de la fiche seule ; une valeur qui n'est pas une date réelle `AAAA-MM-JJ` va au journal.
  const sortie = l.texte('releaseDate');
  if (sortie !== undefined) {
    const jour = new Date(`${sortie}T00:00:00Z`); // « Invalid Date » pour un mois 13 : `toISOString()` y lèverait (revue de R4a, tour 1, RV1-1)
    if (/^\d{4}-\d{2}-\d{2}$/.test(sortie) && !Number.isNaN(jour.getTime()) && jour.toISOString().startsWith(sortie)) o.releaseDate = sortie;
    else signaler(journal, 'type-champ', id, `releaseDate : ${JSON.stringify(sortie).slice(0, 80)} au lieu d’une date AAAA-MM-JJ`);
  }
  const aliases = l.textes('aliases');
  if (aliases !== undefined) o.aliases = aliases;
  const ids = identifiants(l.objet('externalIds'), id, journal);
  if (ids !== undefined) o.externalIds = ids;
  const ecartes = (champ: string, lus: number, total: number, attributs: { n: number }): void =>
    signalerEcartes(journal, id, champ, lus, total, attributs);
  const persoBruts = l.liste('customLinks') ?? [];
  const attributsPerso = { n: 0 };
  const perso = liensLus(persoBruts, attributsPerso);
  ecartes('customLinks', perso.length, persoBruts.length, attributsPerso);
  const persoGardes = sansDoublon(perso, journal);
  if (persoGardes.length > 0) o.customLinks = persoGardes;
  const diffuseursBruts = l.liste('watchProviders') ?? [];
  const attributsDiffuseurs = { n: 0 };
  const diffuseurs = diffuseursLus(diffuseursBruts, (x) => x.name, attributsDiffuseurs);
  ecartes('watchProviders', diffuseurs.length, diffuseursBruts.length, attributsDiffuseurs);
  const diffuseursGardes = sansDoublon(diffuseurs, journal);
  if (diffuseursGardes.length > 0) o.watchProviders = diffuseursGardes;
  const surchargesBrutes = l.objet('linkOverrides');
  const surcharges = surchargesLues(surchargesBrutes);
  ecartes('linkOverrides', Object.keys(surcharges ?? {}).length, Object.keys(surchargesBrutes ?? {}).length, { n: 0 });
  if (surcharges !== undefined) o.linkOverrides = surcharges;
  // Les liens de la fiche (`02` § 4.2) : aucune n'en porte encore ; un lot les
  // écrira, et la fiche les garde, dans leur ordre.
  const liensBruts = l.liste('links') ?? [];
  const attributsLiens = { n: 0 };
  const liens = liensLus(liensBruts, attributsLiens);
  ecartes('links', liens.length, liensBruts.length, attributsLiens);
  const liensGardes = sansDoublon(liens, journal);
  if (liensGardes.length > 0) o.links = liensGardes;
  if ('recommendedBy' in it) signaler(journal, 'recommendedBy-sur-oeuvre', id, 'champ de la citation, interdit sur l’œuvre (`02` § 2.1)');
  return o;
}

/**
 * `02` § 9 : deux liens d'une même liste, à la même adresse et de même région,
 * sont un doublon ; la normalisation garde le premier, comme l'affichage de la
 * fiche le fait déjà (`tousLesLiens`), et le compte.
 */
function sansDoublon<T extends { url: string; region?: string }>(liste: T[], journal: Journal): T[] {
  const vus = new Set<string>();
  const gardes = liste.filter((l) => {
    const k = `${l.url}\u0000${l.region ?? ''}`;
    if (vus.has(k)) return false;
    vus.add(k);
    return true;
  });
  compter(journal, 'doublon de lien (§ 9)', liste.length - gardes.length);
  return gardes;
}

function identifiants(ext: Json | undefined, entite: string, journal: Journal): IdentifiantsExternes | undefined {
  if (ext === undefined) return undefined;
  const sortie: IdentifiantsExternes = {};
  for (const [k, v] of Object.entries(ext)) {
    const w = k === 'tmdb' ? tmdbEntier(v, entite, journal) : v;
    if (typeof w === 'string' || typeof w === 'number') sortie[k] = w;
    else signaler(journal, 'type-champ', entite, `externalIds.${k} : ni texte ni nombre`);
  }
  return Object.keys(sortie).length > 0 ? sortie : undefined;
}

/**
 * PR03-D37 (revue de PR-03b, 16/11) : les éléments et les attributs illisibles
 * qu'une liste de liens perd à la lecture, signalés sur l'entité qui les porte,
 * la fiche (`oeuvreDeFiche`) ou la carte d'une reco (`arbitrerOeuvre`) ; jamais
 * tus (F4). Un `ethics` hors liste perdrait l'avertissement éthique.
 */
function signalerEcartes(journal: Journal, entite: string, champ: string, lus: number, total: number, attributs: { n: number }): void {
  if (total > lus || attributs.n > 0) {
    signaler(journal, 'type-champ', entite, `${champ} : ${total - lus} élément(s) et ${attributs.n} attribut(s) illisibles, écartés`);
  }
}

/** Les liens lisibles d'une carte, signalant ce qui est écarté (tour 3 de la revue de PR-03b). */
function liensDeCarte(x: { id: string; l: ReturnType<typeof lecteur> }, journal: Journal): Lien[] {
  const bruts = x.l.liste('customLinks') ?? [];
  const attributs = { n: 0 };
  const liens = liensLus(bruts, attributs);
  signalerEcartes(journal, x.id, 'customLinks', liens.length, bruts.length, attributs);
  return liens;
}

/** Les diffuseurs lisibles d'une carte, signalant ce qui est écarté (tour 3 de la revue de PR-03b). */
function diffuseursDeCarte(x: { id: string; l: ReturnType<typeof lecteur> }, journal: Journal): Diffuseur[] {
  const bruts = x.l.liste('watchProviders') ?? [];
  const attributs = { n: 0 };
  const diffuseurs = diffuseursLus(bruts, (w) => w.label, attributs);
  signalerEcartes(journal, x.id, 'watchProviders', diffuseurs.length, bruts.length, attributs);
  return diffuseurs;
}

/** Les liens lisibles ; `attributs.n` compte les attributs illisibles qu'ils perdent (tour 2 de la revue de PR-03b). */
function liensLus(v: unknown[], attributs: { n: number }): Lien[] {
  const sortie: Lien[] = [];
  for (const x of v) {
    const { lien, attributsIllisibles } = lireLien(x);
    attributs.n += attributsIllisibles;
    if (lien !== undefined) sortie.push(lien);
  }
  return sortie;
}

/** Les diffuseurs lisibles ; `attributs.n` compte une `region` qui n'est pas un texte et un `ethics` hors liste, écartés. */
function diffuseursLus(v: unknown[], nom: (x: Json) => unknown, attributs: { n: number }): Diffuseur[] {
  const sortie: Diffuseur[] = [];
  for (const x of v) {
    if (!estObjet(x) || typeof x.url !== 'string' || typeof nom(x) !== 'string') continue;
    const d: Diffuseur = { name: nom(x) as string, url: x.url };
    if (typeof x.region === 'string') d.region = x.region;
    else if (x.region !== undefined) attributs.n += 1;
    if (typeof x.ethics === 'string' && ETHIQUES.has(x.ethics)) d.ethics = x.ethics as Diffuseur['ethics'];
    else if (x.ethics !== undefined) attributs.n += 1;
    sortie.push(d);
  }
  return sortie;
}

/** Les surcharges lisibles d'une fiche ou d'une carte, libellé → adresse en texte ; `undefined` s'il n'y en a aucune. Le lot 6 (`lotSurcharges.ts`) lit de même. */
export function surchargesLues(v: Json | undefined): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  const sortie = Object.fromEntries(Object.entries(v).filter(([, u]) => typeof u === 'string')) as Record<string, string>;
  return Object.keys(sortie).length > 0 ? sortie : undefined;
}

const egal = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** L'œuvre d'une fiche citée par au moins une reco validée. */
export function arbitrerOeuvre(it: Json, id: string, recos: RecoDeCitation[], ctx: ContexteOeuvre): Oeuvre {
  const { arbitre, journal } = ctx;
  const o = oeuvreDeFiche(it, id, journal);
  const lu = recos.map((x) => ({ id: x.id, l: lecteur(x.r, x.id, journal), r: x.r }));
  const base = { sorte: 'oeuvre' as const, entite: id };
  const valeursDe = (fiche: unknown, des: (x: (typeof lu)[number]) => unknown) => [
    { source: 'oeuvre', valeur: fiche },
    ...lu.map((x) => ({ source: x.id, valeur: des(x) })),
  ];

  // title, creator et year : la valeur présente (C2) ; deux valeurs, C3, avec
  // la carte pour défaut proposé pour le titre et le créateur (DV-03 B), jamais
  // appliqué sans décision. Un titre vide compte comme absent : la chaîne vide
  // est signalée par R-V6, et la valeur présente ailleurs est proposée.
  const presente = (champ: 'title' | 'creator' | 'year', fiche: unknown, lire: (x: (typeof lu)[number]) => unknown): unknown => {
    const valeurs = valeursDe(fiche, lire);
    const presentes = valeurs.filter((v) => v.valeur !== undefined);
    const distinctes = new Set(presentes.map((v) => stable(v.valeur)));
    if (distinctes.size === 0 || (distinctes.size === 1 && presentes.length === valeurs.length)) return fiche;
    if (distinctes.size === 1) {
      const v = presentes[0].valeur;
      const suspect = champ === 'creator' && createurSuspect(v);
      if (suspect) signaler(journal, 'createur-suspect', id, `« ${String(v)} » : une plateforme plutôt qu’un créateur, signalée, pas recopiée`);
      return arbitre({
        ...base, classe: 'C2', champ, valeurs, garde: fiche, lot: 2, decidee: !suspect,
        proposition: suspect ? undefined : v, regle: suspect ? 'C2 : valeur suspecte, à décider' : 'C2 : la valeur présente',
      });
    }
    if (champ === 'creator' && createurSuspect(fiche)) signaler(journal, 'createur-suspect', id, `fiche : « ${String(fiche)} »`);
    const carte = champ !== 'year';
    return arbitre({
      ...base, classe: 'C3', champ, valeurs, garde: fiche, lot: 4, decidee: false,
      proposition: carte ? majorite(valeurs.slice(1), ctx.rang) : undefined,
      regle: champ === 'title' ? 'DV-03 B : la carte par défaut, graphie à vérifier contre sa source'
        : carte ? 'DV-03 B : la carte par défaut' : 'aucune règle : décision de l’éditeur',
    });
  };
  const titre = presente('title', o.title === '' ? undefined : o.title, (x) => x.l.texte('title') || undefined);
  o.title = typeof titre === 'string' ? titre : '';
  const creator = presente('creator', o.creator, (x) => x.l.texte('creator'));
  if (typeof creator === 'string') o.creator = creator;
  else delete o.creator;
  const year = presente('year', o.year, (x) => x.l.entier('year'));
  if (typeof year === 'number') o.year = year;
  else delete o.year;

  // types : l'union de ceux de l'œuvre et de ses cartes (E6 A), dans l'ordre de l'œuvre.
  {
    const desRecos = lu.map((x) => x.l.textes('types') ?? []);
    const union = [...new Set([...o.types, ...desRecos.flat()])];
    const ensemble = (t: string[]): string => stable([...new Set(t)].sort());
    if ([o.types, ...desRecos].some((t) => ensemble(t) !== ensemble(union))) {
      o.types = arbitre({
        ...base, classe: 'C3', champ: 'types', valeurs: valeursDe(o.types, (x) => x.l.textes('types')), garde: o.types,
        lot: 4, decidee: true, proposition: union, regle: 'E6 A : l’union des types de l’œuvre et de ses cartes',
      }) as string[];
    }
    if (desRecos.some((t) => ensemble(t) === ensemble(o.types) && !egal(t, o.types))) {
      arbitre({
        ...base, classe: 'C1', champ: 'types.ordre', valeurs: valeursDe(o.types, (x) => x.l.textes('types')), garde: o.types,
        // PRIMP-D4 (24/11/2026, PR03-Q1 A) : décidée dans le modèle, elle joue au témoin comme au serveur.
        lot: 1, decidee: true, proposition: o.types, regle: 'C1 : même ensemble, l’ordre de l’œuvre (le premier type donne l’icône de la carte)',
      });
    }
  }

  // aliases : l'union (C2), sur l'œuvre seule.
  {
    const union = [...new Set([...(o.aliases ?? []), ...lu.flatMap((x) => x.l.textes('aliases') ?? [])])];
    if (union.length > (o.aliases?.length ?? 0)) {
      const v = arbitre({ ...base, classe: 'C2', champ: 'aliases', valeurs: valeursDe(o.aliases, (x) => x.l.textes('aliases')), garde: o.aliases, lot: 2, decidee: true, proposition: union, regle: 'C2 : l’union' });
      if (Array.isArray(v) && v.length > 0) o.aliases = v as string[];
    }
  }

  arbitrerIdentifiants(o, lu.map((x) => ({ id: x.id, ids: identifiants(x.l.objet('externalIds'), x.id, journal) })), ctx);
  arbitrerLiens(o, recos, ctx);
  arbitrerPerso(o, lu.map((x) => ({ id: x.id, liens: liensDeCarte(x, journal), surcharges: surchargesLues(x.l.objet('linkOverrides')) })), ctx);

  // watchProviders des cartes : publiés seulement après vérification (R-L7, lot 2).
  {
    const candidats = lu.flatMap((x) => diffuseursDeCarte(x, journal));
    const deja = new Set((o.watchProviders ?? []).map((d) => `${d.url}\u0000${d.region ?? ''}`));
    const nouveaux = candidats.filter((d, i) => !deja.has(`${d.url}\u0000${d.region ?? ''}`) && candidats.findIndex((e) => e.url === d.url && e.region === d.region) === i);
    const verifies = diffuseursVerifies(nouveaux, ctx.verdicts);
    ctx.diffuseursAVerifier.n += verifies.aVerifier.length;
    // Deux recherches peuvent mener au même lien direct, ou à un lien déjà sur
    // la fiche : la fiche garde une entrée par adresse et région.
    const publies = verifies.publies.filter((d) => {
      const cle = `${d.url}\u0000${d.region ?? ''}`;
      return !deja.has(cle) && Boolean(deja.add(cle));
    });
    if (publies.length > 0) {
      const v = arbitre({ ...base, classe: 'C2', champ: 'watchProviders', valeurs: [], garde: o.watchProviders, lot: 2, decidee: true, proposition: [...(o.watchProviders ?? []), ...publies], regle: 'R-L7 : diffuseurs vérifiés' });
      o.watchProviders = v as Diffuseur[];
    }
  }
  return o;
}

/** `02` § 4.6 : par clé, la valeur présente ; deux formes d'une même adresse, C1 ; deux valeurs, C3. */
function arbitrerIdentifiants(o: Oeuvre, recos: { id: string; ids?: IdentifiantsExternes }[], ctx: ContexteOeuvre): void {
  const fiche = o.externalIds ?? {};
  // ISBN-MULTI A (14/12/2026) : `isbns` ne va jamais sur l'œuvre ni dans l'arbitrage clé par clé ; `isbn` ne compte que
  // pour les cartes en écart avec la référence (`cartesEnEcart`) : une carte sans ISBN, ou d'accord par un ISBN commun, n'y figure pas.
  // Revue, tour 1, R2 : la référence est la fiche, à défaut la première carte qui a des ISBN, si bien que deux cartes de deux
  // éditions d'un même livre, face à une fiche vide, ne font qu'un C2 (et non un C3 de leurs deux têtes).
  const cles = [...new Set([...Object.keys(fiche), ...recos.flatMap((r) => Object.keys(r.ids ?? {}))])].filter((k) => k !== 'isbns').sort();
  const sortie: IdentifiantsExternes = {};
  const enEcart = cartesEnEcart(ensembleIsbn(fiche.isbn, fiche.isbns), recos.map((r) => ensembleIsbn(r.ids?.isbn, r.ids?.isbns)));
  for (const k of cles) {
    const candidates = k !== 'isbn' ? recos : recos.filter((_, i) => enEcart[i]);
    const valeurs = [{ source: 'oeuvre', valeur: fiche[k] as unknown }, ...candidates.map((r) => ({ source: r.id, valeur: r.ids?.[k] as unknown }))];
    const presentes = valeurs.filter((v) => v.valeur !== undefined);
    if (presentes.length === 0) continue;
    const cle = (v: unknown): string => (IDS_ADRESSES.has(k) && typeof v === 'string' ? cleAdresse(v) : stable(v));
    const classes = new Set(presentes.map((v) => cle(v.valeur)));
    const formes = new Set(presentes.map((v) => stable(v.valeur)));
    const garde = fiche[k];
    let classe: ClasseModele | null = null;
    let proposition: unknown;
    let regle = 'C2 : la valeur présente';
    if (classes.size > 1) {
      classe = 'C3';
      regle = 'aucune règle : décision de l’éditeur';
    } else if (formes.size > 1 || (ctx.formeFixe && IDS_ADRESSES.has(k) && presentes.some((v) => typeof v.valeur === 'string' && formeFixe(v.valeur) !== v.valeur))) {
      // Deux formes d'une même adresse ; ou, avec la forme fixe, une seule
      // forme qui n'est pas la forme fixe (R-L5 « partout »).
      classe = 'C1';
      proposition = formeFixe(String(garde ?? presentes[0].valeur));
      regle = '§ 4.5 et R-L5 : la forme fixe (lot 1)';
    } else if (presentes.length < valeurs.length) {
      classe = 'C2';
      proposition = presentes[0].valeur;
    }
    const v = classe === null
      ? garde
      : ctx.arbitre({ sorte: 'oeuvre', entite: o.id, classe, champ: `externalIds.${k}`, valeurs, garde, proposition, regle, lot: classe === 'C1' ? 1 : classe === 'C2' ? 2 : 4, decidee: classe === 'C2' || (classe === 'C1' && ctx.formeFixe) });
    if (typeof v === 'string' || typeof v === 'number') sortie[k] = v;
  }
  if (Object.keys(sortie).length > 0) o.externalIds = sortie;
  else delete o.externalIds;
}

/** Le début de la règle d'un écart de liens où seul l'ordre change, par L5-TMDB A : le rapport du lot 5 les compte à part. */
export const REGLE_ORDRE_TMDB = 'L5-TMDB A (ordre seul)';

/**
 * La fusion des liens d'une œuvre, que la réunion de la finalisation refait en
 * Python (`tools/liens_oeuvre.py`, plan 2c-3, § 6.1, 14/11) :
 * - le contexte est le `youtubeChannelId` réuni de l'œuvre et la seule
 *   `@poignée` des liens de ses cartes, rejetés compris (C5 ; P3, qui l'en
 *   exclut, reste propre au brouillon) ;
 * - la fiche passe en tête, puis les cartes, de la plus fournie à la moins
 *   fournie (illisibles compris), puis par identifiant ;
 * - chaque carte apporte ses rejets (C2, D18).
 * `fiche` : les liens de la fiche, déjà lus (`liensLus`, `sansDoublon`).
 */
export function fusionDeLOeuvre(
  id: string, fiche: Lien[] | undefined, youtubeChannelId: unknown, recos: readonly RecoDeCitation[],
  ctx: Pick<ContexteOeuvre, 'formeFixe' | 'libelles' | 'decisionsLiens'>,
): FusionDeLOeuvre {
  const poignee = poigneeDesLiens(recos.map((x) => x.r.links));
  const contexte: ContexteAdresse = { poignee, ...(typeof youtubeChannelId === 'string' ? { youtubeChannelId } : {}) };
  const ordre = [...recos].sort((a, b) => (Array.isArray(b.r.links) ? b.r.links.length : 0) - (Array.isArray(a.r.links) ? a.r.links.length : 0) || (a.id < b.id ? -1 : 1));
  const fusion = fusionnerLiens(
    id,
    [{ source: SOURCE_OEUVRE, liens: fiche }, ...ordre.map((x) => ({ source: x.id, liens: x.r.links, rejets: x.r.linksRejected }))],
    { contexte, formeFixe: ctx.formeFixe, libelles: ctx.libelles, decisionsAttributs: ctx.decisionsLiens.get(id) },
  );
  const enAttente = (fusion.formesEquivalentes > 0 && !ctx.formeFixe) || fusion.libellesDivergents.length > 0 || fusion.attributsDivergents.length > 0;
  return { cartes: ordre.map((x) => x.id), contexte, fusion, enAttente };
}

/** Les liens passent sur l'œuvre (DV-01 A, lot 5) : `fusionDeLOeuvre`, puis un écart si une carte change. */
function arbitrerLiens(o: Oeuvre, recos: RecoDeCitation[], ctx: ContexteOeuvre): void {
  const youtubeChannelId = o.externalIds?.youtubeChannelId;
  const fiche = o.links;
  const reunie = fusionDeLOeuvre(o.id, fiche, youtubeChannelId, recos, ctx);
  ctx.fusions.set(o.id, reunie);
  const { fusion: f, enAttente } = reunie;
  // C2, D18 et B1 (2c-3a) : ce que les rejets ont fait se signale ; un lien retiré de la fiche ne l'est pas (D18).
  for (const x of f.rejetes) {
    const autres = x.par.filter((s) => s !== x.source);
    if (x.source !== SOURCE_OEUVRE && autres.length > 0) signaler(ctx.journal, 'rejet-autre-carte', o.id, `${x.url} : rejeté par ${autres.join(', ')}, porté par ${x.source}`);
  }
  for (const x of f.formesFixesEcartees) signaler(ctx.journal, 'forme-fixe-ecartee', o.id, `${x.url} : sa forme fixe ${x.fixe} est rejetée par ${x.par.join(', ')}, non écrite (B1)`);
  if (f.rejetsIllisibles > 0) signaler(ctx.journal, 'rejet-illisible', o.id, `${f.rejetsIllisibles} rejet(s) illisible(s), ignoré(s)`);
  ctx.attributsDecides.push(...f.attributsDecides.map((a) => ({ oeuvre: o.id, ...a })));
  ctx.attributsPerimes.push(...f.attributsPerimes.map((a) => ({ oeuvre: o.id, ...a })));
  ctx.decisionsEnDouble.push(...f.decisionsEnDouble.map((a) => ({ oeuvre: o.id, ...a })));
  ctx.liens.doublons += f.doublons;
  compter(ctx.journal, 'doublon de lien (§ 9)', f.doublons);
  ctx.liens.formesEquivalentes += f.formesEquivalentes;
  ctx.liens.libellesDivergents += f.libellesDivergents.length;
  ctx.liens.libellesReecrits += f.libellesReecrits;
  ctx.retraits.push(...f.retraits);
  ctx.contradictions.push(...f.contradictions);
  ctx.formesReecrites.push(...f.formesReecrites.map((x) => ({ oeuvre: o.id, ...x })));
  for (const a of f.attributsDivergents) signaler(ctx.journal, 'lien-attribut-divergent', o.id, `${a.url} : ${a.attribut} ${JSON.stringify(a.valeurs)}, à trancher`);
  for (const c of f.contradictions) signaler(ctx.journal, 'R-L4', o.id, `${c.plateforme} « ${c.label} » : ${c.urls.join(' | ')}`);
  if (f.illisibles + f.attributsIllisibles > 0) signaler(ctx.journal, 'type-champ', o.id, `links : ${f.illisibles} lien(s) et ${f.attributsIllisibles} attribut(s) illisibles, écartés`);
  const vue = f.liens.map(lienReco);
  const changent = recos.filter((x) => !memeValeur('links', formeReco(x.brute).links, vue));
  const ficheChange = fiche !== undefined && !memeValeur('links', fiche.map(lienReco), vue);
  if (changent.length === 0 && !ficheChange) {
    if (f.liens.length > 0) o.links = f.liens;
    else delete o.links;
    return;
  }
  const idsChaine = new Set([youtubeChannelId, ...recos.map((x) => (estObjet(x.r.externalIds) ? x.r.externalIds.youtubeChannelId : undefined))].filter((v): v is string => typeof v === 'string'));
  // Un même lien avec deux valeurs d'un attribut (`kind`, `ethics`…) : deux
  // valeurs différentes, donc un C3 (`02` § 3.2), quoi que disent les adresses,
  // et même une fois tranché par l'éditeur.
  const classe: ClasseModele = f.attributsDivergents.length + f.attributsDecides.length > 0 ? 'C3'
    : recos.length > 1 ? (classerLiens(recos.map((x) => x.r), idsChaine).classe ?? 'C1') : 'C1';
  // L'ordre seul change par L5-TMDB A : la règle, appliquée à chaque copie, redonne exactement les liens de l'œuvre.
  // Un autre écart d'ordre, celui de la fusion par exemple, n'est pas compté ici.
  const ordreSeul = f.ouRegarderAvances > 0 && [...changent.map((x) => formeReco(x.brute).links), ...(ficheChange ? [fiche!.map(lienReco)] : [])]
    .every((ls) => Array.isArray(ls) && stable(ouRegarderDabord(ls as { url: string }[]).liens) === stable(vue));
  if (!enAttente) ctx.liens.ouRegarderAvances += f.ouRegarderAvances;
  const v = ctx.arbitre({
    sorte: 'oeuvre', entite: o.id, classe, champ: 'links', lot: 5, garde: fiche, proposition: f.liens,
    valeurs: [{ source: 'oeuvre', valeur: fiche }, ...recos.map((x) => ({ source: x.id, valeur: x.r.links }))], decidee: !enAttente,
    regle: enAttente
      ? 'DV-01 A : liens sur l’œuvre ; une forme, un libellé ou un attribut reste à trancher (lot 1 ou 5)'
      : ordreSeul
        ? `${REGLE_ORDRE_TMDB} : la page « où regarder » passe devant la fiche TMDB, seul l’ordre change`
        : `DV-01 A, R-L1, R-L2, R-L4 : liens réunis sur l’œuvre${f.ouRegarderAvances > 0 ? ', « où regarder » devant la fiche TMDB (L5-TMDB A)' : ''}, la carte montre le premier de chaque plateforme (R-L3)${f.attributsDecides.length > 0 ? ' ; attribut décidé par l’éditeur (LOT5 A)' : ''}`,
  });
  if (Array.isArray(v) && v.length > 0) o.links = v as Lien[];
  else delete o.links;
}

/** `customLinks` réunis par adresse (C2) ; `linkOverrides` réunis par libellé, une contradiction en C3. */
function arbitrerPerso(o: Oeuvre, recos: { id: string; liens: Lien[]; surcharges?: Record<string, string> }[], ctx: ContexteOeuvre): void {
  const base = { sorte: 'oeuvre' as const, entite: o.id };
  {
    const union: Lien[] = [];
    for (const l of [...(o.customLinks ?? []), ...recos.flatMap((r) => r.liens)]) {
      const deja = union.find((u) => u.url === l.url);
      if (deja === undefined) union.push({ ...l });
      else if (deja.logoUrl === undefined && l.logoUrl !== undefined) deja.logoUrl = l.logoUrl;
    }
    const vue = (ls: Lien[]) => ls.map((l) => ({ label: l.label, url: l.url, logoUrl: l.logoUrl }));
    if ([o.customLinks ?? [], ...recos.map((r) => r.liens)].some((ls) => !memeValeur('customLinks', vue(ls), vue(union)))) {
      const v = ctx.arbitre({ ...base, classe: 'C2', champ: 'customLinks', valeurs: [{ source: 'oeuvre', valeur: o.customLinks }, ...recos.map((r) => ({ source: r.id, valeur: r.liens }))], garde: o.customLinks, proposition: union, lot: 5, decidee: true, regle: 'C2 : l’union par adresse' });
      if (Array.isArray(v) && v.length > 0) o.customLinks = v as Lien[];
    }
  }
  {
    const parLibelle = new Map<string, string[]>();
    for (const s of [o.linkOverrides ?? {}, ...recos.map((r) => r.surcharges ?? {})]) {
      for (const [libelle, url] of Object.entries(s)) parLibelle.set(libelle, [...(parLibelle.get(libelle) ?? []), url]);
    }
    const union = Object.fromEntries([...parLibelle].map(([l, urls]) => [l, urls[0]]));
    // Avec la forme fixe (R-L5, lot 1), les formes équivalentes d'une surcharge
    // sont réécrites comme celles des identifiants et des liens.
    const proposee = ctx.formeFixe ? Object.fromEntries(Object.entries(union).map(([l, u]) => [l, formeFixe(u)])) : union;
    const contradiction = [...parLibelle.values()].some((urls) => new Set(urls.map((u) => cleAdresse(u))).size > 1);
    const formes = [...parLibelle.values()].some((urls) => new Set(urls).size > 1) || !egal(proposee, union);
    if ([o.linkOverrides, ...recos.map((r) => r.surcharges)].some((s) => !memeValeur('linkOverrides', s, proposee))) {
      const classe: ClasseModele = contradiction ? 'C3' : formes ? 'C1' : 'C2';
      const v = ctx.arbitre({
        ...base, classe, champ: 'linkOverrides', garde: o.linkOverrides, lot: classe === 'C1' ? 1 : 6,
        valeurs: [{ source: 'oeuvre', valeur: o.linkOverrides }, ...recos.map((r) => ({ source: r.id, valeur: r.surcharges }))],
        proposition: contradiction ? undefined : proposee, decidee: classe === 'C2' || (classe === 'C1' && ctx.formeFixe),
        regle: contradiction ? 'deux adresses pour un libellé : décision de l’éditeur' : classe === 'C1' ? '§ 4.5 : formes équivalentes (lot 1)' : 'C2 : l’union par libellé (lot 6)',
      });
      if (estObjet(v) && Object.keys(v).length > 0) o.linkOverrides = v as Record<string, string>;
      else delete o.linkOverrides;
    }
  }
}
