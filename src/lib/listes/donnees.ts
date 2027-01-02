/**
 * src/lib/listes/donnees.ts — les playlists et les listes SensCritique d'une source.
 *
 * Le serveur pose les listes publiées dans `locals.listes` (`listesDeLaPage`) :
 * une playlist mise à jour apparaît sans redéploiement (PR-LISTES L-7,
 * 31/12/2026). Une page ne lit jamais les fichiers ci-dessous (PR-SANS-DONNEES,
 * tranche 9c, 31/12/2026).
 *
 * D'OÙ VIENNENT LES DONNÉES
 * -------------------------
 * Le site ne saisit rien à la main : les outils de publication
 * (`tools/reseaux_episode.py`, skill `reseaux-episode`) tiennent leur état après
 * chaque épisode, et le publieur l'envoie au site (`listesAEnvoyer`).
 *  - `tools/data/playlists_spotify.json` et `playlists_deezer.json` : nom de
 *    la playlist (« Toutes les recos musicales », « Saison 6 »…) → `{id, titres}`.
 *    Le nombre affiché est la longueur de `titres`.
 *  - `tools/data/senscritique.json` : `listes.{film,serie,livre,bd}` → `url`
 *    et `ajoutees`, les fiches du site réellement présentes dans la liste, de
 *    la plus récente à la plus ancienne. `traitees` est ignoré : il compte
 *    aussi les œuvres que SensCritique n'a pas trouvées. `evoquees`, même
 *    format, tient les listes des œuvres seulement citées, sans être
 *    recommandées (créées le 2026-11-02) : chacune s'attache à la liste
 *    « recommandés » de son genre, en lien secondaire.
 *
 * Ces fichiers ne valent que pour une source — ils ne nomment pas le podcast,
 * et le site est multi-source (« une source = un podcast »). La table
 * `FICHIERS_PAR_SOURCE` dit donc quelle source les possède : une source qui
 * n'y figure pas n'a ni page « Listes et playlists » ni accès vers elle.
 *
 * Les fichiers sont une frontière du système : tout ce qui n'a pas la forme
 * attendue est écarté plutôt que rendu (un lien construit sur un identifiant
 * inattendu mènerait n'importe où). L'envoi au site, lui, n'écarte rien en
 * silence : `listesAEnvoyer` refuse le tout et nomme l'entrée.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS } from '../catalog/formes.ts';
import { GENRES, LISTES } from './schema.ts';
import type { Genre, ListeSensCritique, Listes, Playlist } from './schema.ts';
import type { ContexteDeLecture } from '../catalog/reader.ts';

// La forme des listes a son seul schéma, partagé avec le canal (PR-LISTES L-2).
export { GENRES };
export type { Genre, ListeSensCritique, Listes, Playlist } from './schema.ts';

/** Nom de la playlist qui cumule toutes les saisons (cf. `tools/playlists_musique.py`). */
export const NOM_TOUTES = 'Toutes les recos musicales';

interface Fichiers {
  spotify: string;
  deezer: string;
  senscritique: string;
}

/** Les sources qui ont des listes, et où les lire (chemins relatifs à la racine). */
export const FICHIERS_PAR_SOURCE: Readonly<Record<string, Fichiers>> = {
  'un-bon-moment': {
    spotify: 'tools/data/playlists_spotify.json',
    deezer: 'tools/data/playlists_deezer.json',
    senscritique: 'tools/data/senscritique.json',
  },
};

type Brut = Record<string, unknown>;

function objet(valeur: unknown): Brut | null {
  return valeur && typeof valeur === 'object' && !Array.isArray(valeur) ? (valeur as Brut) : null;
}

/** `{id, titres}` d'une playlist, ou `null` si l'entrée n'a pas la forme attendue. */
function entreePlaylist(valeur: unknown): { id: string; titres: number } | null {
  const e = objet(valeur);
  const id = e && (typeof e.id === 'string' || typeof e.id === 'number') ? String(e.id) : '';
  if (!e || !/^[A-Za-z0-9]+$/.test(id) || !Array.isArray(e.titres)) return null;
  return { id, titres: e.titres.length };
}

function saisonDuNom(nom: string): number | null | undefined {
  if (nom === NOM_TOUTES) return null;
  const m = /^Saison (\d+)$/.exec(nom);
  return m ? Number(m[1]) : undefined;
}

/**
 * Les playlists présentes sur Spotify ET sur Deezer.
 *
 * Une playlist qui n'existe que d'un côté n'est pas montrée : le visiteur
 * attend les deux boutons, et un seul trahirait un état de publication
 * intermédiaire. Les noms inconnus (l'ancienne « Saisons 1 à 4 ») sont ignorés.
 */
export function lirePlaylists(
  spotify: unknown,
  deezer: unknown,
): { toutes: Playlist | null; saisons: Playlist[] } {
  const ps = objet(objet(spotify)?.playlists) ?? {};
  const pd = objet(objet(deezer)?.playlists) ?? {};
  let toutes: Playlist | null = null;
  const saisons: Playlist[] = [];
  for (const nom of Object.keys(ps)) {
    const saison = saisonDuNom(nom);
    const s = entreePlaylist(ps[nom]);
    const d = entreePlaylist(pd[nom]);
    if (saison === undefined || !s || !d) continue;
    const p: Playlist = {
      nom,
      saison,
      spotify: `https://open.spotify.com/playlist/${s.id}`,
      deezer: `https://www.deezer.com/fr/playlist/${d.id}`,
      titres: { spotify: s.titres, deezer: d.titres },
    };
    if (saison === null) toutes = p;
    else saisons.push(p);
  }
  saisons.sort((a, b) => (b.saison as number) - (a.saison as number));
  return { toutes, saisons };
}

/** `{url, oeuvres}` d'une liste SensCritique, ou `null` si elle n'a pas la forme attendue. */
function entreeListe(valeur: unknown): { url: string; oeuvres: string[] } | null {
  const l = objet(valeur);
  const url = typeof l?.url === 'string' ? l.url : '';
  if (!l || !url.startsWith('https://www.senscritique.com/liste/') || !Array.isArray(l.ajoutees)) return null;
  return { url, oeuvres: l.ajoutees.filter((id): id is string => typeof id === 'string') };
}

/**
 * Les listes SensCritique valides, dans l'ordre de `GENRES`.
 *
 * Une liste « évoqués » sans liste « recommandés » du même genre est ignorée :
 * elle n'est montrée qu'en complément.
 */
export function lireSensCritique(senscritique: unknown): ListeSensCritique[] {
  const listes = objet(objet(senscritique)?.listes) ?? {};
  const evoquees = objet(objet(senscritique)?.evoquees) ?? {};
  const out: ListeSensCritique[] = [];
  for (const genre of GENRES) {
    const l = entreeListe(listes[genre]);
    if (!l) continue;
    const e = entreeListe(evoquees[genre]);
    out.push(e ? { genre, ...l, evoquees: e } : { genre, ...l });
  }
  return out;
}

/** Le JSON d'un fichier de listes, ou ce qui empêche de le lire : absent et illisible se distinguent. */
function lireOuDire(racine: string, chemin: string): { valeur: unknown } | { refus: string } {
  let texte: string;
  try {
    texte = readFileSync(join(racine, chemin), 'utf-8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { refus: `${chemin} : ${code === 'ENOENT' ? 'absent' : `illisible (${code})`}` };
  }
  try {
    return { valeur: JSON.parse(texte) };
  } catch {
    return { refus: `${chemin} : illisible (JSON invalide)` };
  }
}

/** Ce qui refuse une table d'entrées : pas une table, ou la première entrée que `bonne` n'accepte pas. */
function defautDeTable(table: unknown, nom: string, prefixe: string, bonne: (entree: unknown) => boolean): string | undefined {
  const t = objet(table);
  if (!t) return `pas de table « ${nom} »`;
  const cle = Object.keys(t).find((k) => !bonne(t[k]));
  return cle === undefined ? undefined : `entrée « ${prefixe}${cle} » mal formée`;
}

/** Une liste que `entreeListe` lit sans rien perdre : chaque `ajoutees` est un identifiant d'œuvre. */
function listeEntiere(valeur: unknown): boolean {
  const lue = entreeListe(valeur);
  if (!lue || lue.oeuvres.length !== (valeur as { ajoutees: unknown[] }).ajoutees.length) return false;
  return lue.oeuvres.every((id) => FORMATS.oeuvre.test(id));
}

function defautDesPlaylists(valeur: unknown): string | undefined {
  const playlists = objet(valeur)?.playlists;
  const defaut = defautDeTable(playlists, 'playlists', '', (e) => entreePlaylist(e) !== null);
  if (defaut !== undefined) return defaut;
  return Object.hasOwn(playlists as Brut, NOM_TOUTES) ? undefined : `la playlist « ${NOM_TOUTES} » manque`;
}

function defautDeSensCritique(valeur: unknown): string | undefined {
  const { listes, evoquees = {} } = objet(valeur) ?? {};
  const defaut =
    defautDeTable(listes, 'listes', 'listes.', listeEntiere) ?? defautDeTable(evoquees, 'evoquees', 'evoquees.', listeEntiere);
  if (defaut !== undefined) return defaut;
  return lireSensCritique(valeur).length > 0 ? undefined : 'aucune liste « recommandés »';
}

/**
 * Les listes d'une source prêtes à l'envoi au site, la raison du refus (qui nomme
 * le fichier et l'entrée), ou `null` si la source n'a pas de listes
 * (PR-LISTES L-2 et § 4, 31/12/2026). Sans cache : le publieur relit à chaque passage.
 *
 * Une seule entrée mal formée refuse le tout : le site garde alors ses listes,
 * au lieu d'en perdre une sans que personne le sache. Une playlist d'un seul côté
 * ou sous un nom inconnu reste un cas normal, écarté comme à l'affichage.
 */
export function listesAEnvoyer(
  sourceId: string,
  racine: string = process.cwd(),
): { listes: Listes } | { refus: string } | null {
  const fichiers = FICHIERS_PAR_SOURCE[sourceId];
  if (!fichiers) return null;
  const lus: unknown[] = [];
  for (const [chemin, defautDe] of [
    [fichiers.spotify, defautDesPlaylists],
    [fichiers.deezer, defautDesPlaylists],
    [fichiers.senscritique, defautDeSensCritique],
  ] as const) {
    const lu = lireOuDire(racine, chemin);
    if ('refus' in lu) return lu;
    const defaut = defautDe(lu.valeur);
    if (defaut !== undefined) return { refus: `${chemin} : ${defaut}` };
    lus.push(lu.valeur);
  }
  const jugees = LISTES.safeParse({ ...lirePlaylists(lus[0], lus[1]), senscritique: lireSensCritique(lus[2]) });
  if (jugees.success) return { listes: jugees.data };
  return { refus: `les listes de ${sourceId} ne passent pas le schéma du site (${jugees.error.issues[0].path.join('.')})` };
}

/**
 * Les listes à montrer pour la source `sourceId` : la seule règle de tous ceux
 * qui en montrent (PR-LISTES L-7, 31/12/2026).
 *
 * Le serveur les pose dans `locals.listes` : ce sont celles de sa source, jamais
 * montrées sous une autre. Clé absente (service des listes pas créé) ou `null` :
 * aucune liste. L'objet reçu est figé : copier avant de trier.
 */
export function listesDeLaPage(contexte: ContexteDeLecture | undefined, sourceId: string | undefined): Listes | null {
  const { listes, catalogue } = (contexte?.locals ?? {}) as { listes?: Listes | null; catalogue?: { source?: string } };
  return sourceId === catalogue?.source ? (listes ?? null) : null;
}

/** Nombre de listes SensCritique, « évoqués » comprises. */
export function nombreDeListesSensCritique(listes: Listes): number {
  return listes.senscritique.reduce((n, l) => n + (l.evoquees ? 2 : 1), 0);
}

/** Nombre de listes affichées : une playlist compte une fois pour ses deux plateformes. */
export function nombreDeListes(listes: Listes): number {
  return (listes.toutes ? 1 : 0) + listes.saisons.length + nombreDeListesSensCritique(listes);
}

/**
 * La playlist où ranger la musique d'un épisode : celle de sa saison, sinon
 * celle qui cumule tout. Un hors-série n'a pas de saison dans les données.
 */
export function playlistDeLaSaison(listes: Listes, saison: number | null | undefined): Playlist | null {
  return listes.saisons.find((p) => p.saison === saison) ?? listes.toutes;
}

/** La liste SensCritique d'un genre, si elle existe. */
export function listeDuGenre(listes: Listes, genre: Genre): ListeSensCritique | undefined {
  return listes.senscritique.find((l) => l.genre === genre);
}
