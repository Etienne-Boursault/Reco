/**
 * La configuration du publieur de venus (plan PR-07v § 0 et § 3 ; `04` § 6 ; PR07v-D3, D30, D32,
 * D57) : l'interrupteur `RECO_PUBLICATION` d'abord, puis, s'il est actif, les variables du
 * site, chacune jugée (F5) ; le dossier et le verrou, toujours (PR07v-D68).
 *
 * Choix qui peuvent surprendre (PR-07v-1, 18/11) :
 * - PR07v-D3 : seule la valeur exacte `1` active ; absente ou `0`, la publication est coupée sans
 *   rien dire ; toute autre valeur la coupe aussi, et le journal nomme la variable, jamais sa
 *   valeur (une faute de frappe coupe plutôt qu'elle n'active) ;
 * - PR07v-D57 : coupée, une commande du site sort en 0 même sans ses variables ;
 * - PR07v-D32 : seules les commandes qui parlent au site (`COMMANDES_DU_SITE`) obéissent à
 *   l'interrupteur ; `retirer-episode`, `retablir-episode` et `lever` sont des données de travail ;
 * - PR07v-D68 (R-1 de la revue, 18/11) : `RECO_PUBLICATION_DOSSIER` et `RECO_PUBLICATION_VERROU`
 *   sont lus quel que soit l'interrupteur (`locale`), pour ces trois commandes ; une `locale` fausse
 *   n'arrête que celles qui la lisent ;
 * - une variable fausse nomme la variable et la forme attendue, jamais sa valeur (`04` § 4), et
 *   toutes les fausses sont rendues d'un coup ;
 * - `RECO_PUBLICATION_URL` est gardée par son origine (`new URL(…).origin`, F11) : un chemin, une
 *   chaîne de requête ou des identifiants dans l'adresse sont refusés, et `http` hors de la boucle locale aussi
 *   (1/1/2027 : au jour J, l'adresse publique s'écrit à la main) ; le poste garde `http` pour le site d'essai ;
 * - `RECO_PUBLICATION_VERROU` n'est pas un réglage : vrai seulement à `1`, que pose le lanceur
 *   après avoir pris le verrou (PR07v-D4) ; la garde qui la lit vient avec `principal` (07v-2).
 *
 * PR-07v-4c (19/11, PR07v-D20, D163) : `RECO_MATRIX_HOMESERVER`, `RECO_MATRIX_TOKEN` et `RECO_MATRIX_ROOM`, le
 * salon des alertes, ne sont pas jugées ici : `principal` les passe à `envoyerMatrix` (`notify.ts`), qui ne fait
 * rien si l'une manque, comme pour les signalements ; elles n'arrêtent donc aucune commande.
 */
import { isAbsolute } from 'node:path';
import { FORMATS } from '../lib/catalog/formes.ts';

/** Les commandes qui obéissent à l'interrupteur : celles qui parlent au site ou mènent à un envoi (D32). */
// PR-07b-4 (23/11, PR07b-D29) : `publier-ecran` approuve et publie ; coupée, elle sort en 0, et l'écoute rend 503 à `/publier`.
export const COMMANDES_DU_SITE = ['preparer', 'approuver', 'publier', 'verifier', 'renvoyer', 'recuperer', 'publier-ecran'] as const;

/** `url` : l'origine du site ; `dossier` : `publication/` (07v-2) ; `contenu` : les données de travail (07v-3b) ; `verrou` : D4. */
export interface ConfigurationPublieur { url: string; cleId: string; cleFichier: string; phraseFichier: string; dossier: string; contenu: string; verrou: boolean }
export type ErreurVariable = { variable: string; motif: string };
/** Ce que lisent les commandes hors de l'interrupteur (D32, D68). */
export type LectureLocale = { statut: 'lue'; locale: Pick<ConfigurationPublieur, 'dossier' | 'verrou'> } | { statut: 'erreur'; erreurs: ErreurVariable[] };
export type LectureConfiguration = ({ statut: 'coupee' } | { statut: 'erreur'; erreurs: ErreurVariable[] } | { statut: 'active'; conf: ConfigurationPublieur }) & { locale: LectureLocale };
type Env = Readonly<Record<string, string | undefined>>;

const ABSENTE = 'absente ou vide';
const ORIGINE = 'attendu l’origine du site, en https (http seulement vers la boucle locale), sans chemin, chaîne de requête ni identifiants';

/** L'origine d'une adresse qui n'est qu'une origine, ou rien. */
export function origine(texte: string): string | undefined {
  let u: URL;
  try {
    u = new URL(texte);
  } catch {
    // Le message de `URL` cite l'adresse lue : il n'est pas repris (`04` § 4).
    return undefined;
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && u.href === `${u.origin}/` ? u.origin : undefined;
}

/** L'hôte d'une origine désigne cette machine ; règle sœur : `boucle_locale` (`tools/bord_url.py`), même table de cas. */
const boucleLocale = (o: string): boolean => /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(new URL(o).hostname);

/** Le juge d'une variable : la valeur gardée, ou le motif du refus (repris par `configurationEcoute.ts`, F2). */
export type Juge = { valeur: string } | { motif: string };
export const chemin = (v: string): Juge => (isAbsolute(v) ? { valeur: v } : { motif: 'attendu un chemin absolu' });
export const formeSource = (v: string): Juge => (FORMATS.source.test(v) ? { valeur: v } : { motif: 'attendu le format des sources (minuscules, chiffres, tirets ; 64 au plus)' });

/** Chaque variable, et son juge : la valeur gardée, ou le motif du refus. */
const REGLES: readonly [Exclude<keyof ConfigurationPublieur, 'verrou'>, string, (v: string) => Juge][] = [
  ['url', 'RECO_PUBLICATION_URL', (v) => { const o = origine(v); return o === undefined || (o.startsWith('http:') && !boucleLocale(o)) ? { motif: ORIGINE } : { valeur: o }; }],
  ['cleId', 'RECO_PUBLICATION_CLE_ID', formeSource],
  ['cleFichier', 'RECO_PUBLICATION_CLE_FICHIER', chemin],
  ['phraseFichier', 'RECO_PUBLICATION_PHRASE_FICHIER', chemin],
  ['dossier', 'RECO_PUBLICATION_DOSSIER', chemin],
  ['contenu', 'RECO_PUBLICATION_CONTENU', chemin],
];

/** Les variables de `regles` lues dans `env` : leurs valeurs gardées, et les erreurs. */
export function juger<C extends string>(env: Env, regles: readonly (readonly [C, string, (v: string) => Juge])[]): { erreurs: ErreurVariable[]; conf: Partial<Record<C, string>> } {
  const erreurs: ErreurVariable[] = [];
  const conf: Partial<Record<C, string>> = {};
  for (const [champ, variable, jugeDe] of regles) {
    const v = env[variable] ?? '';
    const j: Juge = v === '' ? { motif: ABSENTE } : jugeDe(v);
    if ('motif' in j) erreurs.push({ variable, motif: j.motif });
    else conf[champ] = j.valeur;
  }
  return { erreurs, conf };
}

/** La configuration lue dans `env` ; une valeur inconnue de l'interrupteur s'écrit par `ecrire`. */
export function lireConfiguration(env: Env, ecrire: (ligne: string) => void = (l) => console.error(l)): LectureConfiguration {
  const verrou = env.RECO_PUBLICATION_VERROU === '1';
  const l = juger(env, REGLES.filter(([champ]) => champ === 'dossier'));
  const locale: LectureLocale = l.erreurs.length > 0 ? { statut: 'erreur', erreurs: l.erreurs } : { statut: 'lue', locale: { dossier: l.conf.dossier as string, verrou } };
  const interrupteur = env.RECO_PUBLICATION;
  if (interrupteur !== '1') {
    if (interrupteur !== undefined && interrupteur !== '0') ecrire('[publieur] RECO_PUBLICATION ne vaut ni 0 ni 1 : la publication est coupée');
    return { statut: 'coupee', locale };
  }
  const { erreurs, conf } = juger(env, REGLES);
  if (erreurs.length > 0) return { statut: 'erreur', erreurs, locale };
  return { statut: 'active', conf: { ...(conf as Omit<ConfigurationPublieur, 'verrou'>), verrou }, locale };
}
