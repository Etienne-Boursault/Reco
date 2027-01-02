/**
 * La configuration de l'écoute du publieur (plan PR-07b § 1.3 ; `03` § 5 ; `04` § 6) : la petite porte HTTP de la boucle
 * locale par laquelle l'écran « Publier » de la relecture lance les commandes du publieur (`ecoute.ts`, 07b-3).
 *
 * Choix qui peuvent surprendre (PR-07b-3, 22/11) :
 * - PR07b-D4 : `RECO_PUBLICATION_UI` d'abord ; seule la valeur exacte `1` ouvre, et fermée rien d'autre n'est lu ; la
 *   règle est la table commune `tests/fixtures/interrupteur-ui.json`, que Python joue aussi (F2) ;
 * - PR07b-D26 : les variables se lisent une fois, au démarrage ; toutes les fausses sont rendues d'un coup, chacune
 *   nommée avec la forme attendue, jamais sa valeur (`04` § 4) ; les juges sont ceux de `configuration.ts` (F2) ;
 * - PR07b-D3 : le jeton vit dans le fichier `RECO_PUBLICATION_JETON_FICHIER`, jamais dans le `.env` ; son contenu, lu en
 *   UTF-8 sans conversion des fins de ligne, est exactement 43 caractères base64url (32 octets), suivis au plus d'une fin
 *   de ligne finale (LF ou CRLF, que tout éditeur laisse), retirée ; rien d'autre n'est enlevé. La règle est la table
 *   commune `tests/fixtures/jeton-ecoute.json`, que Python jouera (07b-6) ;
 * - PR07b-D33 : la source et la sortie de la chaîne sont des variables de l'écoute, jamais un champ d'un corps ;
 * - le dossier (`RECO_PUBLICATION_DOSSIER`, où vit `.publication.lock`) et l'interrupteur `RECO_PUBLICATION` sont lus par
 *   `lireConfiguration`, comme le fait le fils : l'écoute démarre même publication coupée, et le sait (PR07b-D29) ;
 * - S-6 (PR-ATELIER, D1, 25/11 ; `03` § 5) : hors Windows, l'écoute refuse de démarrer quand le fichier du jeton est
 *   lisible ou écrivable par le groupe ou les autres (masque `0o077`) ; le refus nomme la variable du fichier, le mode et
 *   le remède, jamais le chemin ni le contenu. Windows n'a pas de droits POSIX : pas de contrôle. La plateforme et `stat`
 *   s'injectent, pour que ECR-1 joue partout. Le contrôle est celui de l'écoute seule : la preuve `ui` (`preuve.ts`) lit
 *   le même fichier sans lui ;
 * - S-2 (PR-ATELIER, D2a, 25/11 ; ATELIER-D16) : hors Windows, l'écoute n'ouvre qu'une socket Unix,
 *   `RECO_PUBLICATION_ECOUTE_SOCKET` (chemin absolu) : le port seul, ou avec la socket, est refusé (« écoute mal
 *   configurée », sans la valeur du port), et ni l'un ni l'autre dit la socket absente. Sous Windows, qui n'a pas de socket
 *   Unix (le client la refuse aussi, H12), le port reste la règle et la socket n'est pas lue. Même plateforme injectée que
 *   S-6 : SOC-1 joue les deux partout.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { chemin, formeSource, juger, lireConfiguration } from './configuration.ts';
import type { ErreurVariable, Juge } from './configuration.ts';

/** `port` (Windows) ou `socket` (ailleurs), jamais les deux (S-2) ; `jeton` : celui qu'attend `Authorization: Bearer` ; `dossier` : `publication/` ; `publicationCoupee` : D29. */
export interface ConfigurationEcoute { port?: number; socket?: string; jeton: string; source: string; sortieChaine: string; dossier: string; publicationCoupee: boolean }
export type LectureEcoute = { statut: 'ecran-coupe' } | { statut: 'erreur'; erreurs: ErreurVariable[] } | { statut: 'lue'; conf: ConfigurationEcoute };

const JETON = /^([A-Za-z0-9_-]{43})(\r?\n)?$/;

const empreinte = (texte: string): Buffer => createHash('sha256').update(texte).digest();
/** PR07b-D3 : deux jetons comparés par `timingSafeEqual` sur leurs SHA-256 (longueurs égales, quel que soit le reçu) ; l'écoute et la preuve `ui`. */
export const memeJeton = (recu: string, attendu: string): boolean => timingSafeEqual(empreinte(recu), empreinte(attendu));

const port = (v: string): Juge => (/^[1-9][0-9]{0,4}$/.test(v) && Number(v) <= 65535 ? { valeur: v } : { motif: 'attendu un port de 1 à 65535, écrit en chiffres' });

/** Le contenu du fichier du jeton `v` jugé par la règle de PR07b-D3 ; lu aussi par la preuve `ui` (`preuve.ts`, F2). */
export function jeton(v: string): Juge {
  const c = chemin(v);
  if ('motif' in c) return c;
  let texte: string;
  try {
    texte = readFileSync(v, 'utf8');
  } catch (e) {
    return { motif: `le fichier ne se lit pas (${(e as NodeJS.ErrnoException).code})` }; // le code seul : ni le chemin, ni le contenu
  }
  const m = JETON.exec(texte);
  return m === null ? { motif: 'attendu 43 caractères base64url (32 octets), suivis au plus d’une fin de ligne' } : { valeur: m[1] };
}

/** Ce que le contrôle des droits (S-6) demande à la plateforme ; `stat` rend le mode du fichier. */
export interface DependancesDroits { plateforme: NodeJS.Platform; stat: (fichier: string) => { mode: number } }
const DROITS: DependancesDroits = { plateforme: process.platform, stat: statSync };

/** S-6 : le jeton `v` (déjà jugé) ne doit être ni lisible ni écrivable par le groupe ou les autres. */
function jetonPrive(v: string, { plateforme, stat }: DependancesDroits): Juge {
  const lu = jeton(v);
  if (plateforme === 'win32' || 'motif' in lu) return lu;
  let mode: number;
  try {
    mode = stat(v).mode;
  } catch (e) {
    return { motif: `les droits du fichier ne se lisent pas (${(e as NodeJS.ErrnoException).code})` };
  }
  return (mode & 0o077) === 0 ? lu : { motif: `le fichier du jeton est lisible ou écrivable par d’autres (mode ${(mode & 0o777).toString(8).padStart(3, '0')}) : chmod 600 sur ce fichier` };
}

const VAR_PORT = 'RECO_PUBLICATION_ECOUTE_PORT';
const VAR_SOCKET = 'RECO_PUBLICATION_ECOUTE_SOCKET';

/** S-2 : ce que l'écoute ouvre selon la plateforme, ou les erreurs ; jamais la valeur du port dans un refus. */
function ecouteDe(env: Readonly<Record<string, string | undefined>>, plateforme: NodeJS.Platform): { erreurs: ErreurVariable[]; port?: number; socket?: string } {
  if (plateforme === 'win32') {
    const { erreurs, conf } = juger(env, [['port', VAR_PORT, port]]);
    return { erreurs, port: conf.port === undefined ? undefined : Number(conf.port) };
  }
  const posee = (variable: string): boolean => (env[variable] ?? '') !== '';
  if (posee(VAR_PORT)) {
    const motif = posee(VAR_SOCKET) ? `le port et la socket sont posés ensemble ; hors Windows, seule ${VAR_SOCKET} est admise` : `hors Windows, l’écoute n’ouvre plus de port ; poser ${VAR_SOCKET} à la place`;
    return { erreurs: [{ variable: VAR_PORT, motif: `écoute mal configurée : ${motif}` }] };
  }
  const { erreurs, conf } = juger(env, [['socket', VAR_SOCKET, chemin]]);
  return { erreurs, socket: conf.socket };
}

const regles = (droits: DependancesDroits) => [
  ['jeton', 'RECO_PUBLICATION_JETON_FICHIER', (v: string) => jetonPrive(v, droits)],
  ['source', 'RECO_PUBLICATION_ECOUTE_SOURCE', formeSource],
  ['sortieChaine', 'RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE', chemin],
] as const;

/** La configuration de l'écoute lue dans `env` ; une valeur inconnue de `RECO_PUBLICATION` s'écrit par `ecrire`. */
export function lireConfigurationEcoute(env: Readonly<Record<string, string | undefined>>, ecrire?: (ligne: string) => void, droits: DependancesDroits = DROITS): LectureEcoute {
  if (env.RECO_PUBLICATION_UI !== '1') return { statut: 'ecran-coupe' };
  const REGLES = regles(droits);
  const { erreurs, conf } = juger(env, REGLES);
  const ecoute = ecouteDe(env, droits.plateforme);
  erreurs.unshift(...ecoute.erreurs);
  const publication = lireConfiguration(env, ecrire);
  const { locale } = publication;
  if (locale.statut === 'erreur') erreurs.push(...locale.erreurs);
  if (erreurs.length > 0 || locale.statut === 'erreur') return { statut: 'erreur', erreurs };
  const { jeton: j, source, sortieChaine } = conf as Record<(typeof REGLES)[number][0], string>;
  return { statut: 'lue', conf: { port: ecoute.port, socket: ecoute.socket, jeton: j, source, sortieChaine, dossier: locale.locale.dossier, publicationCoupee: publication.statut === 'coupee' } };
}
