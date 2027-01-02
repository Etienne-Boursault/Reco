/**
 * Liens : règles d'équivalence d'URL, en liste fermée, et classement des liens des
 * œuvres citées par plusieurs recos (ADR 0055 : une liste fermée de règles d'équivalence).
 */
import { objet, texte } from './formes.ts';
import type { Classe, Json } from './invariants.ts';
import reglesJson from './regles-liens.json' with { type: 'json' };

// --- Les constantes, d'une seule source ----------------------------------------------

/** Les constantes des règles des liens, telles que les lit aussi `tools/liens_regles.py`. */
export interface ReglesLiens {
  aliasPlateformes: Readonly<Record<string, string>>;
  prefixesHote: readonly string[];
  segmentsRecherche: readonly string[];
  parametresRecherche: readonly string[];
  parametresRetires: Readonly<{ noms: readonly string[]; prefixes: readonly string[] }>;
  naturesAdresse: readonly Readonly<{ plateforme: string; nom: string; chemin: string; nature: string }>[];
  kinds: readonly string[];
  ethiques: readonly string[];
  defautsLien: Readonly<{ kind: string; ethics: string }>;
}

const geler = <T>(v: T): T => {
  if (v !== null && typeof v === 'object') {
    for (const x of Object.values(v)) geler(x);
    Object.freeze(v);
  }
  return v;
};

/**
 * `regles-liens.json` (O2-6, plan 2c, C11) : alias de plateforme, préfixes
 * d'hôte, segments et paramètres de recherche, paramètres retirés, natures
 * d'adresse, `kind` et `ethics` permis et leurs valeurs par défaut. Le TS et
 * Python lisent ce seul fichier ; les cas communs (`tests/fixtures/liens/cas.json`)
 * gardent leur accord. Gelé : ses objets sont exportés tels quels.
 */
export const REGLES_LIENS: ReglesLiens = geler(reglesJson);

// --- Les adresses lisibles (C11) ------------------------------------------------------

/** Hors de l'ASCII imprimable (blancs compris), ou un caractère que le navigateur réécrirait dans le chemin. */
const HORS_GRAMMAIRE = /[^\x21-\x7e]|[\\"<>`{}^|]/;
/** `http` ou `https`, `//`, puis un hôte d'étiquettes `[a-z0-9_-]` (point final permis), suivi de la fin, `/`, `?` ou `#`. */
const DEBUT = /^https?:\/\/([a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?)(?=[/?#]|$)/i;
/** Une dernière étiquette que le navigateur lirait comme un nombre (une adresse IPv4). */
const NOMBRE = /^(?:\d+|0x[0-9a-f]*)$/;
/** Un segment `.` ou `..`, encodé ou non, que le navigateur résoudrait. */
const SEGMENT_POINT = /^(?:\.|%2e){1,2}$/i;

/**
 * C11 (plan 2c, 12/11) : l'adresse analysée, ou `null` si elle est illisible.
 *
 * Python (`tools/liens_regles.py`) lit les mêmes adresses sans navigateur : une
 * adresse que les deux langages ne liraient pas de la même façon est illisible
 * des deux côtés. La grammaire est fermée :
 * - `http` ou `https`, en ASCII imprimable, sans blanc ;
 * - ni identifiant, ni port, ni barre oblique inverse, ni `"<>`{}^|` (que le
 *   navigateur encode ou refuse) ;
 * - un hôte fait d'étiquettes ASCII, qui ne soit ni en punycode (`xn--`), ni un
 *   nombre (une adresse IPv4), ce que le navigateur réécrit ou refuse ;
 * - aucun segment `.` ou `..`, même encodé.
 * Mesuré le 12/11 : aucune adresse du corpus n'en sort ; un tirage de 300 000
 * adresses lisibles n'a trouvé aucun écart entre cette lecture et celle du
 * navigateur (Node 22 et 24). Le pourcent-encodage reste tel quel.
 *
 * Seuls `plateforme`, `canoniserUrl` (donc `cleAdresse` et `formeFixe`),
 * `estRecherche` et `natureDeAdresse` la lisent ; `estAdresseHttp` et
 * `hoteSansWww`, qui gardent l'affichage, ne sont pas portées.
 */
export function adresseLisible(url: unknown): URL | null {
  if (typeof url !== 'string' || HORS_GRAMMAIRE.test(url)) return null;
  const m = DEBUT.exec(url);
  if (m === null) return null;
  const etiquettes = m[1].toLowerCase().replace(/\.$/, '').split('.');
  if (etiquettes.some((e) => e.startsWith('xn--')) || NOMBRE.test(etiquettes[etiquettes.length - 1])) return null;
  const chemin = url.slice(m[0].length).split(/[?#]/)[0];
  if (chemin.split('/').some((s) => SEGMENT_POINT.test(s))) return null;
  return URL.parse(url);
}

// --- URL : règles d'équivalence, liste fermée ----------------------------------------

const parametreRetire = (nom: string): boolean =>
  REGLES_LIENS.parametresRetires.noms.includes(nom) || REGLES_LIENS.parametresRetires.prefixes.some((p) => nom.startsWith(p));

/** `?a=1&hl=fr` → `?a=1` ; une requête vide ou entièrement retirée → chaîne vide. */
function requeteNettoyee(requete: string): string {
  const gardes = requete
    .replace(/^\?/, '')
    .split('&')
    .filter((p) => {
      if (p === '') return false;
      let nom = p.split('=')[0];
      try {
        nom = decodeURIComponent(nom);
      } catch {
        // Encodage invalide : on garde le nom brut.
      }
      return !parametreRetire(nom);
    });
  return gardes.length > 0 ? `?${gardes.join('&')}` : '';
}

/** Retire `hl`, `si` et `utm_*` de la chaîne de requête, sans rien toucher d'autre. */
export function sansParametresRetires(url: string): string {
  const diese = url.indexOf('#');
  const fragment = diese >= 0 ? url.slice(diese) : '';
  const avant = diese >= 0 ? url.slice(0, diese) : url;
  const q = avant.indexOf('?');
  if (q < 0) return url;
  return avant.slice(0, q) + requeteNettoyee(avant.slice(q)) + fragment;
}

/**
 * Forme canonique d'une URL selon la liste fermée de l'ADR 0055 (le tableau de `02` § 4.5,
 * une règle par plateforme, chacune testée sous son nom).
 * Aucune règle ne s'applique par ressemblance : une URL hors de ces plateformes ne
 * perd que ses paramètres `hl`, `si` et `utm_*`. Une adresse illisible (C11) revient
 * telle quelle.
 */
export function canoniserUrl(url: string): string {
  const u = adresseLisible(url);
  if (u === null) return url;
  const hote = u.hostname.toLowerCase();
  const chemin = u.pathname;
  const finSur = (domaine: string): boolean => hote === domaine || hote.endsWith(`.${domaine}`);
  let m: RegExpMatchArray | null;

  if (finSur('steampowered.com') && (m = chemin.match(/^\/app\/(\d+)(?:\/[^/]*)?\/?$/))) {
    return `https://store.steampowered.com/app/${m[1]}/`;
  }
  if (finSur('themoviedb.org') && (m = chemin.match(/^\/(movie|tv)\/(\d+)(?:-[^/]*)?(\/.*)?$/))) {
    return `https://www.themoviedb.org/${m[1]}/${m[2]}${m[3] ?? ''}${requeteNettoyee(u.search)}`;
  }
  if (finSur('deezer.com') && (m = chemin.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(artist|album|track|playlist)\/(\d+)\/?$/))) {
    return `https://www.deezer.com/${m[1]}/${m[2]}`;
  }
  if (hote === 'open.spotify.com' && (m = chemin.match(/^(?:\/intl-[a-z]{2})?\/(artist|album|track|playlist|show|episode)\/([A-Za-z0-9]+)\/?$/))) {
    return `https://open.spotify.com/${m[1]}/${m[2]}`;
  }
  if (finSur('instagram.com') && (m = chemin.match(/^\/([A-Za-z0-9._]+)\/?$/))) {
    return `https://www.instagram.com/${m[1].toLowerCase()}/`;
  }
  // `music.youtube.com` est une plateforme à part (`02` § 4.3) : sa chaîne
  // `/channel/UC…` n'est pas celle de youtube.com, comme le dit `cleAdresse`.
  if (finSur('youtube.com') && hote !== 'music.youtube.com') {
    if ((m = chemin.match(/^\/@([^/]+)\/?$/))) return `youtube:@${m[1].toLowerCase()}`;
    if ((m = chemin.match(/^\/channel\/(UC[\w-]+)\/?$/))) return `youtube:channel:${m[1]}`;
  }
  return sansParametresRetires(url);
}

// --- Liens des œuvres citées plusieurs fois -------------------------------------------

interface Lien {
  url: string;
  label: string;
  kind?: string;
  ethics?: string;
  logoUrl?: string;
  region?: string;
}

function liensDe(reco: Json): Lien[] {
  const liste = Array.isArray(reco.links) ? reco.links : [];
  return liste
    .map(objet)
    .filter((l) => typeof l.url === 'string')
    .map((l) => ({
      url: l.url as string, label: texte(l.label) ?? '',
      kind: texte(l.kind), ethics: texte(l.ethics), logoUrl: texte(l.logoUrl), region: texte(l.region),
    }));
}

/**
 * Un attribut absent vaut la valeur par défaut du schéma, que la carte
 * affiche ; un `logoUrl` absent n'est pas une valeur. Mêmes règles que la
 * fusion des liens sur l'œuvre (`liensOeuvre.ts`).
 */
const DEFAUTS_ATTRIBUTS: Record<'kind' | 'ethics' | 'logoUrl', string | undefined> = { ...REGLES_LIENS.defautsLien, logoUrl: undefined };

const egaux = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));
const inclus = (a: Set<string>, b: Set<string>): boolean => [...a].every((x) => b.has(x));

export interface ClassementLiens {
  brut: 'identiques' | 'inclus' | 'complementaires' | 'memeLibelleUrlDifferentes';
  classe: Classe | null;
}

/**
 * Classe les liens d'une œuvre citée par plusieurs recos.
 *
 * `brut` compare les URL telles quelles (les quatre familles mesurées le
 * 24/10). `classe` applique les règles d'équivalence : une chaîne YouTube
 * `/channel/UC…` vaut la `@poignée` de l'œuvre seulement si cet `UC…` est
 * l'identifiant de chaîne enregistré pour l'œuvre ou l'une de ses recos, et
 * si l'œuvre n'a qu'une poignée ; sinon, ce sont deux adresses contradictoires
 * (`02` § 4.5 et R-L4). Un attribut de lien divergent fait un C3.
 */
export function classerLiens(recos: Json[], idsChaine: Set<string>): ClassementLiens {
  const liens = recos.map(liensDe);
  const urls = liens.map((ls) => new Set(ls.map((l) => l.url)));
  const reference = urls[0] ?? new Set<string>();

  let brut: ClassementLiens['brut'];
  if (urls.every((e) => egaux(e, reference))) {
    brut = 'identiques';
  } else {
    const parLibelle = new Map<string, Set<string>>();
    for (const l of liens.flat()) parLibelle.set(l.label, (parLibelle.get(l.label) ?? new Set()).add(l.url));
    const union = new Set(urls.flatMap((e) => [...e]));
    if ([...parLibelle.values()].some((e) => e.size > 1)) brut = 'memeLibelleUrlDifferentes';
    else if (urls.some((e) => egaux(e, union))) brut = 'inclus';
    else brut = 'complementaires';
  }

  const poignees = new Set(
    liens.flat().map((l) => canoniserUrl(l.url)).filter((c) => c.startsWith('youtube:@')),
  );
  const poigneeUnique = poignees.size === 1 ? [...poignees][0] : undefined;
  const cle = (url: string): string => {
    const c = canoniserUrl(url);
    const chaine = c.startsWith('youtube:channel:') ? c.slice('youtube:channel:'.length) : undefined;
    return chaine !== undefined && poigneeUnique !== undefined && idsChaine.has(chaine) ? poigneeUnique : c;
  };
  // Un même lien (même adresse, même région) avec deux valeurs d'un attribut :
  // deux valeurs différentes, donc un C3 (`02` § 3.2), quelles que soient les
  // adresses (décision C100 A du 5 novembre 2026).
  const valeurs = new Map<string, Set<string>>();
  for (const l of liens.flat()) {
    for (const a of ['kind', 'ethics', 'logoUrl'] as const) {
      const v = l[a] ?? DEFAUTS_ATTRIBUTS[a];
      const k = `${cle(l.url)}\u0000${l.region ?? ''}\u0000${a}`;
      if (v !== undefined) valeurs.set(k, (valeurs.get(k) ?? new Set()).add(v));
    }
  }
  if ([...valeurs.values()].some((e) => e.size > 1)) return { brut, classe: 'C3' };

  const cles = liens.map((ls) => new Set(ls.map((l) => cle(l.url))));
  const premier = cles[0] ?? new Set<string>();
  if (cles.every((e) => egaux(e, premier))) return { brut, classe: brut === 'identiques' ? null : 'C1' };

  const parLibelle = new Map<string, Set<string>[]>();
  liens.forEach((ls) => {
    const ici = new Map<string, Set<string>>();
    for (const l of ls) ici.set(l.label, (ici.get(l.label) ?? new Set()).add(cle(l.url)));
    for (const [libelle, e] of ici) parLibelle.set(libelle, [...(parLibelle.get(libelle) ?? []), e]);
  });
  const contradiction = [...parLibelle.values()].some((ensembles) =>
    ensembles.some((a) => ensembles.some((b) => !inclus(a, b) && !inclus(b, a))),
  );
  return { brut, classe: contradiction ? 'C3' : 'C2' };
}
