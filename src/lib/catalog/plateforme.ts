/**
 * La plateforme d'un lien, le lien de recherche, la forme fixe des adresses et
 * la règle des libellés (`02` § 4.3 à § 4.5).
 *
 * Module pur : le site l'importe au build (l'agrégateur des fiches y prend
 * `estRecherche`), les outils et les tests aussi. Les équivalences d'adresses
 * sont celles de `liens.ts` (PR-01), reprises sans copie : une seule liste
 * fermée de règles, un test par règle.
 */
import { adresseLisible, canoniserUrl, REGLES_LIENS, sansParametresRetires } from './liens.ts';
import tableValidee from './libelles-valides.json' with { type: 'json' };

// --- La plateforme ------------------------------------------------------------------

/**
 * Liste fermée des alias d'hôte (`02` § 4.3), lue dans `regles-liens.json` :
 * `youtu.be` vaut `youtube.com`.
 * Un hôte absent de la liste est sa propre plateforme ; `music.youtube.com`
 * en reste une à part. La liste ne s'allonge que par décision, jamais par
 * ressemblance.
 */
export const ALIAS_PLATEFORMES: Readonly<Record<string, string>> = REGLES_LIENS.aliasPlateformes;

/**
 * La plateforme d'un lien : son hôte en minuscules, sans `www.` ni `m.`, puis
 * ramené par `ALIAS_PLATEFORMES`. `undefined` pour une adresse illisible (C11 :
 * `adresseLisible`) ou qui n'est pas du texte (règle C : rapportée par
 * l'appelant, jamais devinée).
 */
export function plateforme(url: unknown): string | undefined {
  const u = adresseLisible(url);
  if (u === null) return undefined;
  const hote = u.hostname.toLowerCase();
  const prefixe = REGLES_LIENS.prefixesHote.find((p) => hote.startsWith(p));
  const nu = prefixe === undefined ? hote : hote.slice(prefixe.length);
  return Object.hasOwn(ALIAS_PLATEFORMES, nu) ? ALIAS_PLATEFORMES[nu] : nu;
}

/**
 * H11-1 — Garde contre les adresses exécutables (`javascript:`, `data:`…) :
 * `http://` ou `https://`, et un hôte non vide. Déplacée ici depuis
 * `work/aggregator.ts` (`isSafeHttpUrl`) par PR-MC, sans changement : la fiche
 * d'aujourd'hui et celle du modèle partagent cette seule copie.
 */
export function estAdresseHttp(url: unknown): url is string {
  if (typeof url !== 'string' || url.length === 0) return false;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const u = new URL(url);
    return u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** L'hôte d'une URL, sans `www.` ; chaîne vide si l'URL est invalide (`hoteNu` de l'agrégateur, déplacée sans changement). */
export function hoteSansWww(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

// --- Le lien de recherche -----------------------------------------------------------

/** Les segments de chemin d'une recherche (`regles-liens.json`), comparés en minuscules. */
const SEGMENTS_RECHERCHE: ReadonlySet<string> = new Set(REGLES_LIENS.segmentsRecherche.map((s) => s.toLowerCase()));

/**
 * L'URL mène-t-elle à une recherche plutôt qu'à l'œuvre elle-même ?
 *
 * Déplacée ici depuis `src/lib/work/aggregator.ts` par PR-MC, sans changement
 * (`02` § 4.3, « PR-MC la déplace dans le modèle sans la changer ») : R-L2 et
 * l'ordre de la fiche (§ 4.4) en dépendent. L'agrégateur la réexporte.
 *
 * POURQUOI CETTE DISTINCTION EXISTE
 * TMDB donne le NOM des diffuseurs d'une œuvre, jamais leur lien direct.
 * `enrich_tmdb.py` construit donc une URL de recherche par diffuseur — un
 * repli légitime, et souvent le seul possible. Mais la page d'œuvre affichait
 * ces liens sous le seul nom du diffuseur : le visiteur lisait « Molotov TV »,
 * cliquait, et tombait sur un formulaire de résultats. Douze fois sur la même
 * page (relevé le 2026-08-18 : 1601 liens sur 1632, soit 98 %).
 *
 * Le défaut n'est pas la recherche — elle rend service — mais l'écart entre ce
 * que le libellé PROMET et ce que le lien donne. On marque donc, et la page le
 * dit.
 */
export function estRecherche(url: string): boolean {
  const u = adresseLisible(url);
  if (u === null) return false;
  // Un SEGMENT de chemin qui VAUT « search », « recherche » ou « searchOnsite »
  // (Canal+), casse ignorée : la liste fermée de ce que contient le corpus,
  // relevée le 11/11 sur 22 sites. « Commence par » prenait pour une recherche
  // le lien direct Prime Video de « Searching for Sugar Man » (L8-2 A).
  if (u.pathname.split('/').some((seg) => SEGMENTS_RECHERCHE.has(seg.toLowerCase()))) {
    return true;
  }
  // Sinon, un paramètre qui porte la REQUÊTE. La liste est relevée, pas
  // devinée : YouTube passe par `/results?search_query=`, sans « search » dans
  // le chemin. `c` en est volontairement absent — chez Google Play il porte la
  // catégorie (`?c=movies`), pas la recherche. Sooner passe la sienne en
  // tableau (`/catalogue?term[]=`), d'où `term[]`.
  return REGLES_LIENS.parametresRecherche.some((cle) => u.searchParams.has(cle));
}

// --- Équivalences et forme fixe -----------------------------------------------------

/**
 * Ce que l'œuvre sait de sa chaîne YouTube : l'identifiant `UC…` enregistré et
 * la seule `@poignée` que portent ses liens. Sans les deux, `/channel/UC…` et
 * `/@poignée` restent deux adresses (`02` § 4.5).
 */
export interface ContexteAdresse {
  youtubeChannelId?: string;
  poignee?: string;
}

const CHAINE = 'youtube:channel:';

/**
 * La clé d'équivalence d'une adresse (`02` § 4.5, liste fermée) : deux adresses
 * de même clé désignent le même objet. Les règles par plateforme sont celles
 * de `canoniserUrl` ; la règle YouTube (chaîne) ajoute le contexte de l'œuvre.
 */
export function cleAdresse(url: string, contexte: ContexteAdresse = {}): string {
  // `music.youtube.com` est une plateforme à part (`02` § 4.3) : la règle des
  // chaînes YouTube ne s'y applique pas, seule la règle « toutes » joue.
  // `canoniserUrl` les sépare aussi depuis le lot 1 ; la règle reste dite ici.
  if (plateforme(url) === 'music.youtube.com') return sansParametresRetires(url);
  const c = canoniserUrl(url);
  if (c.startsWith(CHAINE) && contexte.poignee !== undefined && contexte.youtubeChannelId === c.slice(CHAINE.length)) {
    return `youtube:@${contexte.poignee.toLowerCase()}`;
  }
  return c;
}

/**
 * R-L5 : la forme fixe d'une adresse. L'identifiant seul pour Steam, TMDB et
 * Deezer, la forme courte pour Spotify, le profil sans paramètre pour
 * Instagram, la `@poignée` pour YouTube (`02` § 4.5) ; ailleurs, l'adresse
 * sans ses paramètres `hl`, `utm_*` et `si`. Une adresse illisible revient
 * telle quelle. Chaque adresse réécrite reste à vérifier dans un vrai
 * navigateur avant publication (R-L5) : la fonction ne fait que la proposer.
 */
export function formeFixe(url: string, contexte: ContexteAdresse = {}): string {
  const c = cleAdresse(url, contexte);
  if (c.startsWith('youtube:@')) {
    const ecrite = url.match(/\/@([^/?#]+)/)?.[1] ?? contexte.poignee ?? c.slice('youtube:@'.length);
    return `https://www.youtube.com/@${ecrite}`;
  }
  if (c.startsWith(CHAINE)) return `https://www.youtube.com/channel/${c.slice(CHAINE.length)}`;
  return c;
}

// --- Les libellés (R-L6) -------------------------------------------------------------

/** R-L6 : « Plateforme », ou « Plateforme — précision », sans espace au bord. */
export function respecteRegleLibelle(libelle: unknown): boolean {
  return typeof libelle === 'string' && /^[^\s—](?:[^—]*[^\s—])?(?: — [^\s—](?:[^—]*[^\s—])?)?$/.test(libelle);
}

/** Par plateforme : libellé brut → libellé validé. */
export type TableLibelles = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * La liste validée des libellés (R-L6), site par site : validée par
 * l'éditeur au lot 1, le 5 novembre 2026 (« Liste OK »). Elle couvre les 860
 * couples site/libellé des cartes non écartées au commit `ffe6dbf5` de la V1,
 * ceux qui ne changent pas compris, et elle reconnaît ses propres cibles :
 * chacune s'y donne elle-même, avec ou sans la nature de son adresse
 * (`NATURES_ADRESSE`), soit 1 148 entrées. Un libellé écrit par le lot
 * reste donc un libellé validé. Décision DBL B (même jour) : deux sites
 * gardent une précision, « Site officiel — Peaceful Cuisine » et « Site
 * officiel — Paris », sans quoi trois cartes perdraient leur second site
 * officiel, effacé comme doublon de libellé. Complétée le 7 novembre pour
 * les trois libellés neufs de S6-E08 : les deux d'offi.fr gardés tels quels
 * (LIB12 A), celui de leblogtvnews.com sans sa date de diffusion
 * (LIB12-BLOG B), dont la cible « LeBlogTVNews — Canal+ » se donne
 * elle-même ; soit 4 entrées de plus, 402 sites et 1 152 entrées. Complétée
 * le 26 novembre pour les libellés des deux épisodes repris de la V1 à
 * a2899360 : « Vérifier son inscription » (L1 B), quatre libellés gardés tels
 * quels et « YouTube Music — page artiste » ramené à « YouTube Music —
 * chaîne » (LIB A) ; soit 6 entrées de plus, 405 sites et 1 158 entrées.
 * Complétée le 16 décembre 2026 de « Ticketac » pour la billetterie des
 * spectacles (PR 5 des liens) : 406 sites et 1 159 entrées. Complétée le
 * 31 décembre 2026 pour le contenu de la V1 à 188c8a9a, déjà relu et publié :
 * treize libellés gardés tels quels, « IMDB » et « Youtube » ramenés à
 * « IMDb » et « YouTube » ; soit 416 sites et 1 174 entrées.
 * Les données sont dans `libelles-valides.json`, à côté : ces lignes n'ont
 * pas leur place ici.
 */
export const LIBELLES_VALIDES: TableLibelles = Object.freeze(
  Object.fromEntries(Object.entries(tableValidee as Record<string, Record<string, string>>).map(([p, site]) => [p, Object.freeze({ ...site })])),
);

/** Le libellé validé d'un lien, ou `undefined` si la table ne le connaît pas. */
export function libelleValide(libelle: string, url: string, table: TableLibelles = LIBELLES_VALIDES): string | undefined {
  const p = plateforme(url);
  if (p === undefined || !Object.hasOwn(table, p)) return undefined;
  const site = table[p];
  const brut = libelle.trim();
  return Object.hasOwn(site, brut) ? site[brut] : undefined;
}

/** Les entrées de la table dont le libellé validé ne suit pas la règle d'écriture. */
export function entreesHorsRegle(table: TableLibelles): string[] {
  const fautives: string[] = [];
  for (const [p, site] of Object.entries(table)) {
    for (const [brut, valide] of Object.entries(site)) {
      if (!respecteRegleLibelle(valide)) fautives.push(`${p} : ${brut} → ${valide}`);
    }
  }
  return fautives;
}

// --- La nature de la page, déduite de l'adresse (R-L6, décision L-01 B) ----------------

/**
 * Décision L-01 B (5 novembre 2026) : la précision de nature (« chaîne »,
 * « page artiste », « playlist »…) s'ajoute d'après l'adresse, sur tous les
 * liens, quand le libellé n'est que le nom de la plateforme. La table des
 * libellés ne le peut pas : elle ne lit que le libellé. Liste fermée, une
 * règle par plateforme et par nature ; seules y figurent les natures que la
 * table validée emploie déjà.
 */
export const NATURES_ADRESSE: readonly { plateforme: string; nom: string; chemin: RegExp; nature: string }[] = Object.freeze(
  REGLES_LIENS.naturesAdresse.map((r) => Object.freeze({ ...r, chemin: new RegExp(r.chemin) })),
);

/** La nature de la page d'une adresse, pour le nom de plateforme donné ; `undefined` sinon. */
export function natureDeAdresse(url: string, nom: string): string | undefined {
  const u = adresseLisible(url);
  if (u === null) return undefined;
  const p = plateforme(url);
  return NATURES_ADRESSE.find((r) => r.plateforme === p && r.nom === nom && r.chemin.test(u.pathname))?.nature;
}

/**
 * Le libellé d'un lien selon la règle R-L6 entière : le libellé validé de la
 * table, sinon le libellé tel quel ; puis, s'il n'est que le nom de la
 * plateforme, la nature déduite de l'adresse (L-01 B). Rejouée sur son propre
 * résultat, la règle ne change plus rien.
 */
export function libelleRegle(libelle: string, url: string, table: TableLibelles = LIBELLES_VALIDES): string {
  const l = libelleValide(libelle, url, table) ?? libelle;
  const nature = natureDeAdresse(url, l);
  return nature === undefined ? l : `${l} — ${nature}`;
}

/**
 * La seule `@poignée` YouTube que portent des listes de liens, avec sa
 * graphie (le contexte de `formeFixe`, `02` § 4.5) ; `undefined` s'il n'y en
 * a aucune ou plusieurs. Partagée par la normalisation et l'outil des lots.
 */
export function poigneeDesLiens(listes: readonly unknown[]): string | undefined {
  const parMinuscules = new Map<string, string>();
  for (const liste of listes) {
    for (const l of Array.isArray(liste) ? liste : []) {
      const url = l !== null && typeof l === 'object' ? (l as { url?: unknown }).url : undefined;
      const m = typeof url === 'string' ? url.match(/youtube\.com\/@([^/?#]+)/i) : null;
      if (m && !parMinuscules.has(m[1].toLowerCase())) parMinuscules.set(m[1].toLowerCase(), m[1]);
    }
  }
  return parMinuscules.size === 1 ? [...parMinuscules.values()][0] : undefined;
}
