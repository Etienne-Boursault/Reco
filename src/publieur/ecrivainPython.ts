/**
 * Le port d'écriture des données de travail branché sur `tools/importer_publication.py` (plan PR-07v § 4.6.4,
 * étapes 3 et 5 ; `03` § 7.3 ; les tables de 07v-6b au journal du plan, § 26.1.0) : `ecrivainPython` lance l'écrivain
 * en processus fils synchrone (le port est synchrone), `lireSortie` lit ce qu'il rend (S1 à S7), et
 * `travailDeLaCommande` assemble ce que `recuperer` reçoit sur venus (`principal.ts`).
 *
 * Choix qui peuvent surprendre (PR-07v-6b, 20/11 et 22/11 ; D227 à D229 à accepter par le coordinateur) :
 * - PR07v-D226 (coordinateur) : le code 4 de l'écrivain (le verrou de la chaîne tenu ailleurs, la page de validation ou un
 *   tour de la chaîne) se lit « attendre » : rien n'est posé, le `recuperer` suivant reprend le plan ; les codes 1, 2, 3,
 *   un fils qui ne se lance pas, qui est tué, ou dont la sortie n'est pas une seule ligne JSON de la forme
 *   `{ fait, texte }` sont des refus, avec leur raison (F4) : `recuperer` pose alors `BLOQUE-RECUPERATION` ;
 * - PR07v-D227 : un code et `fait` qui ne s'accordent pas (0 et faux, 1 à 4 et vrai) ou un code inconnu sont des refus,
 *   jamais un succès ; le fils a une borne de durée (30 min) et de sortie (64 Mo) : au-delà, Node l'arrête, et c'est un
 *   refus (S1) ;
 * - PR07v-D228 : le registre des identifiants est `registre-oeuvres.json` à la racine des données de travail
 *   (`RECO_PUBLICATION_CONTENU`), là où PR-IMPORT l'écrira (`02` § 7.2) ; d'ici là il manque, et une publication qui
 *   porte un événement d'identifiant bloque (l'écrivain rend 2, « registre absent ») ;
 * - PR07v-D229 : `principal.ts` passe ce travail à `recuperer` ; `ecrivainNonLivre` ne sert plus qu'aux tests ;
 * - PR07v-D233, contrainte jumelle (revue 1, T1-3, D234) : le verrou que prend l'écrivain est celui du dépôt du publieur
 *   (`tools/review_lock.py`), pas celui de `--sortie-chaine` ; `--sortie-chaine` doit donc être le `tools/output` du même
 *   dépôt que le publieur, sinon D226 ne protège pas la chaîne (à rouvrir si PR-ATELIER sépare les conteneurs) ;
 *   un fils arrêté par une borne (S1) dit, comme S2, que rejouer le même plan suffit (D234, T1-6) ;
 * - PRIMP-D26 (PR-IMPORT, B1c, 24/11/2026) : l'étape des identifiants reçoit aussi `--sortie-chaine`, où l'écrivain lit le
 *   journal des identifiants de la V2 (`publication/evenements-identifiants.jsonl`) à rejouer avant la publication ;
 * - la commande Python suit la règle du dépôt (`scripts/lot-redirection.ts`, `bin/reco`), lue dans l'environnement de
 *   la commande : `RECO_PYTHON`, sinon `python` sous Windows et `python3` ailleurs.
 */
import { spawnSync } from 'node:child_process';
import type { StdioOptions } from 'node:child_process';
import { fstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'astro/zod';
import { listeDuCorpus, vueDuCorpus } from './recuperer.ts';
import type { EcrivainDeTravail, PlanImport, ResultatEcrivain, Travail } from './recuperer.ts';

/** Ce que la table 1 lit d'un lancement du fils. */
export interface Lancement { status: number | null; signal: string | null; error?: Error; stdout: string; stderr: string }
export type Lancer = (commande: string, args: readonly string[], o: { cwd: string; env: Readonly<Record<string, string | undefined>> }) => Lancement;

const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools');
/** D227 : les bornes du fils ; un plan de 2 000 citations et 1 000 œuvres s'écrit en 71 s sur le poste (§ 25.3, R-8). */
const DUREE_MAX_MS = 30 * 60_000;
const SORTIE_MAX = 64 * 1024 * 1024;

/** Un descripteur est un fichier ordinaire (ce que sont L3 et L1) : `fstat` ne lève pas et dit un fichier. */
export function descripteurFichier(fd: number): boolean {
  try {
    return fstatSync(fd).isFile();
  } catch {
    return false; // fermé : le cas normal hors d'un tour (Windows, tests)
  }
}

/**
 * PR-ATELIER, 25/11/2026 (H15 fausse, § 11 du plan ; revue 1, T1-2) : Node ne transmet pas au fils les descripteurs 7
 * (verrou de l'étape) et 9 (verrou de la V1) que `entree.sh` tient ; la preuve du tour (GAR-6) ne passerait donc pas
 * jusqu'à l'écrivain. Un Node a aussi, hors de tout tour, ses propres descripteurs internes (epoll, eventfd, tubes)
 * sur de petits numéros, 7 et 9 compris : « ouvert » ne prouve rien. Le fils reçoit donc 7 et 9 seulement quand
 * `RECO_TOUR_VERROU` vaut `1` dans l'environnement du fils (posé par `entree.sh`) **et** que ce sont des fichiers
 * ordinaires ; sinon `{}` : l'appel reste celui d'avant (un descripteur fermé donné à `stdio` ferait lever `EBADF`).
 *
 * 26/11/2026, refus G4 de l'amorçage en production (`tools/garde_ecriture.py` : « RECO_TOUR_VERROU=1 sans les verrous
 * hérités d'entree.sh ») : le fils de `verrouDeLaChaine` (`scripts/amorcer-ecriture.ts`) était lancé sans 7 ni 9. `tubes`
 * donne les trois premiers descripteurs (entrée, sortie, erreur) de ce fils, `pipe` pour les trois par défaut : la règle
 * de 7 et 9 reste ici, une seule fois (F2).
 */
export function optionsDescripteursDuTour(
  env: Readonly<Record<string, string | undefined>>, fichier: (fd: number) => boolean = descripteurFichier,
  tubes: readonly ['pipe' | 'ignore', 'pipe' | 'ignore', 'pipe' | 'ignore'] = ['pipe', 'pipe', 'pipe'],
): { stdio?: StdioOptions } {
  if (env.RECO_TOUR_VERROU !== '1' || !fichier(7) || !fichier(9)) return {};
  return { stdio: [...tubes, 'ignore', 'ignore', 'ignore', 'ignore', 7, 'ignore', 9] };
}

/** Le vrai lancement, synchrone. */
export const lancerPython: Lancer = (commande, args, o) => {
  const p = spawnSync(commande, args, { cwd: o.cwd, env: o.env, ...optionsDescripteursDuTour(o.env), encoding: 'utf8', timeout: DUREE_MAX_MS, maxBuffer: SORTIE_MAX, windowsHide: true });
  return { status: p.status, signal: p.signal, error: p.error, stdout: p.stdout ?? '', stderr: p.stderr ?? '' };
};

export const commandePython = (env: Readonly<Record<string, string | undefined>>, plateforme: string = process.platform): string => env.RECO_PYTHON ?? (plateforme === 'win32' ? 'python' : 'python3');

const SORTIE = z.looseObject({ fait: z.boolean(), texte: z.string().min(1) });
/** La sortie lisible : une seule ligne (fins de ligne de queue ôtées), un objet `{ fait, texte }`. */
function lireLigne(stdout: string): z.infer<typeof SORTIE> | undefined {
  const s = stdout.replace(/[\r\n]+$/, '');
  if (s === '' || /[\r\n]/.test(s)) return undefined;
  try {
    const r = SORTIE.safeParse(JSON.parse(s));
    return r.success ? r.data : undefined;
  } catch {
    return undefined; // pas du JSON : S6, nommé par l'appelant avec la sortie citée
  }
}
const REJOUER = 'ce qui est écrit vaut l’après ou l’avant, rejouer le même plan suffit';
const debut = (t: string): string => (t.length > 300 ? `${t.slice(0, 300)}…` : t);
const queue = (t: string): string => (t.length > 300 ? `…${t.slice(-300)}` : t);

/** La table 1 de 07v-6b (S1 à S7), pure : ce que rend le port pour un lancement de `commande`. */
export function lireSortie(commande: string, p: Lancement): ResultatEcrivain {
  const qui = `l’écrivain des données de travail (${commande})`;
  if (p.error !== undefined) { // S1 ; T1-6 (D234) : une borne (durée, sortie) arrête un fils qui écrivait : comme S2, rejouer le même plan suffit
    const borne = ['ETIMEDOUT', 'ENOBUFS'].includes((p.error as { code?: unknown }).code as string);
    return { fait: false, texte: `${qui} ne se lance pas ou ne finit pas : ${p.error.message}${borne ? ` ; ${REJOUER}` : ''}` };
  }
  if (p.status === null) return { fait: false, texte: `${qui} tué (${p.signal ?? 'sans signal'}) : ${REJOUER}` }; // S2
  const lu = lireLigne(p.stdout);
  if (lu === undefined) {
    const erreur = p.stderr.trim();
    return { fait: false, texte: `${qui} : sortie illisible (code ${p.status}) : « ${debut(p.stdout.trim())} »${erreur === '' ? '' : ` ; erreur standard : ${queue(erreur)}`}` }; // S6
  }
  if (p.status === 0 && lu.fait) return { fait: true, texte: lu.texte }; // S3
  if (p.status === 4 && !lu.fait) return { fait: false, attendre: true, texte: lu.texte }; // S4 (D226)
  if (p.status >= 1 && p.status <= 3 && !lu.fait) return { fait: false, texte: lu.texte }; // S5
  return { fait: false, texte: `${qui} : code ${p.status} et fait ${lu.fait} ne s’accordent pas : ${lu.texte}` }; // S7 (D227)
}

export interface OptionsEcrivain {
  /** Le dossier `publication/` : le plan est `imports/<numero>.json`, que l'import vient d'écrire ou de reprendre. */
  dossier: string; contenu: string; source: string; sortieChaine: string; registre: string;
  env: Readonly<Record<string, string | undefined>>; lancer?: Lancer;
}

/** Le port `EcrivainDeTravail` sur `tools/importer_publication.py` (§ 25.1.1, « ce que la tranche 2 reçoit »). */
export function ecrivainPython(o: OptionsEcrivain): EcrivainDeTravail {
  const commande = commandePython(o.env);
  const lancer = o.lancer ?? lancerPython;
  const etape = (plan: PlanImport, nom: 'champs' | 'identifiants', plus: string[]): ResultatEcrivain => {
    const args = ['importer_publication.py', '--etape', nom, '--plan', join(o.dossier, 'imports', `${plan.numero}.json`), '--contenu', o.contenu, '--source', o.source, ...plus];
    return lireSortie(commande, lancer(commande, args, { cwd: TOOLS, env: { ...o.env, PYTHONIOENCODING: 'utf-8' } }));
  };
  return {
    ecrire: (plan) => etape(plan, 'champs', ['--sortie-chaine', o.sortieChaine]),
    identifiants: (plan) => etape(plan, 'identifiants', ['--registre', o.registre, '--sortie-chaine', o.sortieChaine]),
  };
}

/** D228 : le registre des identifiants des données de travail. */
export const registreDe = (contenu: string): string => join(contenu, 'registre-oeuvres.json');

/** Ce que `recuperer` reçoit sur venus (D188) : la vue du corpus, l'écrivain Python, le registre de K8. */
export function travailDeLaCommande(o: { dossier: string; contenu: string; source: string; sortieChaine: string; communes: readonly string[]; env: Readonly<Record<string, string | undefined>>; ecrire: (ligne: string) => void }): Travail {
  const registre = registreDe(o.contenu);
  return {
    sortieChaine: o.sortieChaine, ecrire: o.ecrire, registre,
    liste: listeDuCorpus({ contenu: o.contenu, source: o.source, communes: o.communes, env: o.env }),
    vue: vueDuCorpus({ contenu: o.contenu, source: o.source, communes: o.communes, env: o.env }),
    ecrivain: ecrivainPython({ dossier: o.dossier, contenu: o.contenu, source: o.source, sortieChaine: o.sortieChaine, registre, env: o.env }),
  };
}
