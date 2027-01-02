/**
 * Le fichier de correction du poste (plan PR-07c § 3.3, § 4.3 C2 et C10, § 4.4) : le lire, puis juger chaque champ contre
 * la ligne en ligne. Fonctions pures : ni disque, ni réseau, ni horloge. Les liens se jugent dans `correctionLiens.ts`.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D7 (24/11/2026) : une liste fermée de champs, celle que le vrai importeur sait écrire
 *   (`tests/test_importer_poste.py`) : un lot légal hors de cette liste bloquerait l'atelier à la récupération ;
 *   une valeur que le schéma admet mais que l'importeur ne saurait pas écrire ou relire est refusée aussi (`refusDeValeur`) ;
 * - PR07c-D9 (24/11/2026) : une valeur en ligne différente d'`avant` bloque, même si elle vaut `apres` (« déjà ») ;
 * - PR07c-D12 (24/11/2026) : 1 Mio, 500 modifications, une seule par couple (table, id, champ), 32 niveaux, LF ou CRLF ;
 * - PR07c-D18 (24/11/2026) : un fichier entièrement « déjà » sort en 0, rien à publier ;
 * - tranche 5b (24/11/2026) : de nouveaux types s'ajoutent triés, comme l'importeur les écrit ;
 * - PR07c-D24 (24/11/2026) : toute ligne des listes `lien` et `perso` est refusée. La vue y réunit les liens des cartes,
 *   que l'export ne distingue pas de ceux de la fiche et que l'importeur n'écrit pas : la récupération bloquerait ;
 * - tranche 5d (24/11/2026), même règle : `oeuvres.linkOverrides` est refusé, car la vue y réunit les surcharges des cartes ;
 * - un texte du fichier ou du site ne va au terminal que par `visible` : ses caractères de contrôle le commanderaient.
 */
import { canonique, ErreurCanonique, visible } from '../lib/catalog/canonique.ts';
import { CLE, cleLien } from '../lib/catalog/empreinte.ts';
import { estObjet } from '../lib/catalog/formes.ts';
import { indexDuDepart } from '../lib/catalog/lot.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { champsPublies, problemesDeLigne } from '../lib/catalog/schemaPublication.ts';

/** D7, § 3.3 : ce que le poste peut corriger ; un lien suit ses propres règles (D16, D17). */
export const CHAMPS_CORRIGEABLES = {
  oeuvres: ['title', 'types', 'creator', 'year', 'externalIds'],
  citations: ['kind', 'timestamp', 'transcriptSource', 'quote', 'recommendedBy', 'guestWork', 'note'],
  episodes: ['number', 'season', 'title', 'youtubeTitle', 'date', 'youtubeUrl', 'imageUrl', 'youtubeDuration', 'description', 'guests'],
} as const;
type TableChamp = keyof typeof CHAMPS_CORRIGEABLES;

const TAILLE_MAX = 1_048_576;
const MODIFICATIONS_MAX = 500;
const CLES_LIGNE = new Set(['table', 'id', 'champ', 'avant', 'apres']);
const NOMS: Record<TableChamp, { un: string; de: string; des: string }> = {
  oeuvres: { un: 'une œuvre', de: 'd’une œuvre', des: 'des œuvres' },
  citations: { un: 'une citation', de: 'd’une citation', des: 'des citations' },
  episodes: { un: 'un épisode', de: 'd’un épisode', des: 'des épisodes' },
};

/** `n` : le numéro de la ligne dans le fichier. `null` vaut « champ absent » (§ 4.4). */
export type LigneChamp = { n: number; table: TableChamp; id: string; champ: string; avant: unknown; apres: unknown };
export type LigneLien = { n: number; table: 'liens'; id: string; avant: Record<string, unknown> | null; apres: Record<string, unknown> | null };
export type LigneCorrection = LigneChamp | LigneLien;
export type FichierLu = { ok: true; lignes: LigneCorrection[] } | { ok: false; texte: string };
export type Jugee = { n: number; etat: 'applique' } | { n: number; etat: 'deja' | 'bloque'; texte: string };
export type Decision = { issue: 'appliquer' } | { issue: 'rien'; sortie: 0; texte: string } | { issue: 'refus'; sortie: 2; texte: string };

export { visible };

export const montre = (v: unknown): string => (v === null ? 'absent' : `« ${visible(v)} »`);
const aRang = (v: unknown): boolean => estObjet(v) && 'rang' in v;

// Le blanc de `str.strip()` de Python et celui de `\s` en JavaScript : une valeur vide pour l'un des deux est refusée.
const vide = (v: unknown): boolean => typeof v === 'string' && /^[\s\x1c-\x1f\x85]*$/.test(v);
const NON_VIDES = new Set(['oeuvres.title', 'oeuvres.creator', 'citations.quote', 'citations.recommendedBy']);

/**
 * D7 : ce que le schéma public admet, mais que l'importeur arrête, réécrit autrement ou écrit sans pouvoir le relire
 * (`Item`, `Mention`). La table de cas est jouée des deux côtés : `tests/test_importer_poste.py`.
 */
function refusDeValeur(table: TableChamp, champ: string, avant: unknown, apres: unknown): string | undefined {
  const sansValeur = `le champ ${champ} ne peut pas être vide : pour le retirer, mets null`;
  if (NON_VIDES.has(`${table}.${champ}`) && vide(apres)) return sansValeur;
  if (`${table}.${champ}` === 'citations.timestamp' && typeof apres === 'string' && /^\d\d:(?:[6-9]\d:\d\d|\d\d:[6-9]\d)$/.test(apres)) {
    return 'le champ timestamp a des minutes ou des secondes au-delà de 59';
  }
  if (table !== 'oeuvres') return undefined;
  if (champ === 'types' && Array.isArray(apres)) {
    if (new Set(apres).size !== apres.length) return 'le champ types porte deux fois le même type';
    // L'importeur passe les types triés à `ecrire_oeuvre`, qui ajoute les nouveaux à la fin (tranche 5b, 24/11).
    const gardes = Array.isArray(avant) ? avant.filter((t) => apres.includes(t)) : [];
    if (canonique(apres) !== canonique([...gardes, ...apres.filter((t) => !gardes.includes(t)).sort()])) {
      return 'le champ types ne change pas d’ordre : l’atelier garde l’ordre des types gardés et ajoute les nouveaux à la fin, triés';
    }
  }
  if (champ !== 'externalIds' || !estObjet(apres)) return undefined;
  if (Object.keys(apres).length === 0) return sansValeur;
  if ('tmdb' in apres && !(Number.isInteger(apres.tmdb) && (apres.tmdb as number) > 0)) return 'l’identifiant tmdb doit être un entier positif';
  return undefined;
}

/** D8 : chaque côté d'un lien suit le schéma publié, son rang mis à part (D16), et sa clé est `cleLien` de ce côté. */
function refusDeLien(id: string, cotes: { avant: unknown; apres: unknown }): string | undefined {
  for (const [nom, c] of Object.entries(cotes) as [string, Record<string, unknown> | null][]) {
    if (c === null) continue;
    const problemes = problemesDeLigne('liens', { ...c, rang: 0 });
    if (problemes.length > 0) return `le lien ${nom} ne suit pas le schéma : ${problemes.map((p) => `${visible(p.champ)} : ${visible(p.message)}`).join(' ; ')}`;
    if (c.id !== id) return `le lien ${nom} porte un autre id que sa ligne`;
    const cle = cleLien(c as { oeuvreId: string; liste: string; url: string; region?: string });
    if (cle !== id) return `le lien ${nom} a pour clé ${cle}, pas ${visible(id)}`;
    // D24 : `liste` a passé le schéma, ce n'est qu'un de ses noms.
    if (c.liste !== 'diffuseur') return `la liste ${c.liste as string} peut porter des liens venus des épisodes de l’œuvre, que le poste ne voit pas : corrige ses liens depuis l’atelier`;
  }
  return undefined;
}

/** La ligne lue, ou la raison de son refus (sans son numéro). */
function lireLigne(n: number, brut: string): LigneCorrection | string {
  let o: unknown;
  try {
    o = JSON.parse(brut);
  } catch {
    return 'JSON illisible';
  }
  if (estObjet(o) && o.table === 'liens' && ('rang' in o || aRang(o.avant) || aRang(o.apres))) return 'un lien se décrit sans son rang : l’outil le calcule';
  if (!estObjet(o) || Object.keys(o).some((k) => !CLES_LIGNE.has(k)) || typeof o.table !== 'string' || typeof o.id !== 'string' || o.id === ''
    || !('avant' in o) || !('apres' in o) || ('champ' in o && typeof o.champ !== 'string')) {
    return 'forme inattendue : table, id, avant et apres, plus champ hors des liens';
  }
  try {
    canonique(o);
  } catch (e) {
    if (e instanceof ErreurCanonique) return 'valeur refusée (nombre non entier, texte mal formé ou plus de 32 niveaux)';
    throw e;
  }
  const { table, id, avant, apres } = o;
  const champ = o.champ as string | undefined;
  if (table === 'sources' || table === 'redirections') return `la table ${table} ne se corrige pas depuis le poste`;
  if (table === 'liens') {
    if (champ !== undefined) return 'une ligne liens n’a pas de champ';
    if ((avant !== null && !estObjet(avant)) || (apres !== null && !estObjet(apres))) return 'un lien se décrit par un objet, ou par null';
    if (canonique(avant) === canonique(apres)) return 'avant et apres sont identiques';
    return refusDeLien(id, { avant, apres }) ?? ({ n, table, id, avant, apres } as LigneLien);
  }
  if (!Object.hasOwn(NOMS, table)) return 'table inconnue';
  const t = table as TableChamp;
  if (champ === undefined) {
    if (avant === null && apres !== null) return `créer ${NOMS[t].un} est refusé : l’identité ${NOMS[t].des} reste à l’atelier`;
    if (avant !== null && apres === null) return `retirer ${NOMS[t].un} est refusé : l’identité ${NOMS[t].des} reste à l’atelier`;
    return 'il manque le champ à corriger';
  }
  if (t === 'oeuvres' && champ === 'linkOverrides') {
    return 'le champ linkOverrides peut porter des surcharges venues des épisodes de l’œuvre, que le poste ne voit pas : corrige-le depuis l’atelier';
  }
  if (!(CHAMPS_CORRIGEABLES[t] as readonly string[]).includes(champ)) {
    return `le champ ${champsPublies(t).includes(champ) ? champ : 'inconnu'} ${NOMS[t].de} ne se corrige pas depuis le poste`;
  }
  if (canonique(avant) === canonique(apres)) return 'avant et apres sont identiques';
  return refusDeValeur(t, champ, avant, apres) ?? { n, table: t, id, champ, avant, apres };
}

/** C2 : le fichier entier, ou toutes ses lignes refusées, chacune nommée. */
export function lireCorrection(octets: Uint8Array): FichierLu {
  if (octets.length > TAILLE_MAX) return { ok: false, texte: `fichier : ${octets.length} octets, au plus ${TAILLE_MAX}` };
  let texte: string;
  try {
    texte = new TextDecoder('utf-8', { fatal: true }).decode(octets);
  } catch {
    return { ok: false, texte: 'fichier : pas en UTF-8' };
  }
  const brutes = texte.split(/\r?\n/).map((brut, i) => ({ n: i + 1, brut })).filter((l) => l.brut !== '');
  if (brutes.length === 0) return { ok: false, texte: 'fichier : aucune modification' };
  if (brutes.length > MODIFICATIONS_MAX) return { ok: false, texte: `fichier : ${brutes.length} modifications, au plus ${MODIFICATIONS_MAX}` };
  const lignes: LigneCorrection[] = [];
  const refus: string[] = [];
  const vues = new Map<string, number>();
  for (const { n, brut } of brutes) {
    const l = lireLigne(n, brut);
    if (typeof l === 'string') {
      refus.push(`ligne ${n} : ${l}`);
      continue;
    }
    const couple = canonique([l.table, l.id, 'champ' in l ? l.champ : null]);
    const premiere = vues.get(couple);
    if (premiere !== undefined) refus.push(`ligne ${n} : même modification qu’à la ligne ${premiere}`);
    else vues.set(couple, n);
    lignes.push(l);
  }
  return refus.length > 0 ? { ok: false, texte: refus.join('\n') } : { ok: true, lignes };
}

/** C10, § 4.4 : chaque champ contre la ligne en ligne ; un champ absent vaut `null`. */
export function jugerChamps(lignes: readonly LigneChamp[], enLigne: Lignes): Jugee[] {
  const index = indexDuDepart(enLigne);
  return lignes.map(({ n, table, id, champ, avant, apres }) => {
    const ligne = index[table].get(id);
    if (ligne === undefined) return { n, etat: 'bloque', texte: `ligne ${n} : ${table} ${visible(id)} : introuvable : créer est refusé` };
    const l = ligne[champ] ?? null;
    if (canonique(l) === canonique(avant)) {
      // « SD-Q1 B », plan PR-SIGNALEMENTS § 4.2 : renommer ici laisserait l’accusation sous un autre nom.
      if (champ === 'creator' && ligne.creatorFlag !== undefined) return { n, etat: 'bloque', texte: `ligne ${n} : ${table} ${visible(id)}, creator : cette œuvre porte un signalement ⚠️, qui ne doit pas rester sous un autre nom : passe par venus : rien n’est envoyé` };
      return { n, etat: 'applique' };
    }
    if (canonique(l) === canonique(apres)) return { n, etat: 'deja', texte: `ligne ${n} : déjà à la valeur voulue : retire cette ligne du fichier` };
    return { n, etat: 'bloque', texte: `ligne ${n} : ${table} ${visible(id)}, ${champ} : en ligne ${montre(l)}, ton fichier attendait ${montre(avant)} pour écrire ${montre(apres)} : rien n’est envoyé` };
  });
}

/** § 4.4 : un blocage, ou un mélange de « déjà » et de lignes à appliquer : 2 ; tout « déjà » : 0 (D9, D18). */
export function decisionDuFichier(jugees: readonly Jugee[]): Decision {
  if (jugees.length === 0) throw new Error('decisionDuFichier : aucune ligne jugée');
  if (jugees.every((j) => j.etat === 'deja')) return { issue: 'rien', sortie: 0, texte: 'rien à publier : ton fichier est déjà en ligne' };
  const dites = jugees.flatMap((j) => (j.etat === 'applique' ? [] : [j.texte]));
  return dites.length > 0 ? { issue: 'refus', sortie: 2, texte: dites.join('\n') } : { issue: 'appliquer' };
}

/** L'arrivée pour les champs jugés « applique » : une copie, `null` retire le champ. */
export function appliquerChamps(depart: Lignes, lignes: readonly LigneChamp[]): Lignes {
  const arrivee = Object.fromEntries(Object.entries(depart).map(([t, ls]) => [t, ls.map((l) => ({ ...l }))])) as Lignes;
  const index = indexDuDepart(arrivee);
  for (const { table, id, champ, apres } of lignes) {
    const cible = index[table].get(id);
    if (cible === undefined) throw new Error(`appliquerChamps : ligne ${CLE[table]} de ${table} introuvable`);
    if (apres === null) delete cible[champ];
    else cible[champ] = apres;
  }
  return arrivee;
}
