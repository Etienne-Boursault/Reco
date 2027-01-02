/**
 * Le lanceur du fils de l'écoute (plan PR-07b § 1.3 ; `03` § 5) : `filsDe` écrit la ligne qui lance une commande du
 * publieur sous le verrou de la chaîne, `lancerFils` la lance, la borne, et rend ce qu'elle a fait ; `ecoute.ts` (07b-3)
 * en tire sa réponse (T-ECOUTE : 75 « verrou », `borne` 504, `sortie` et une ligne illisible 500 `fils`, `lancement` 500).
 *
 * Choix qui peuvent surprendre (PR-07b-3, 22/11) :
 * - PR07b-D2 : chaque action est une commande en processus fils sous `flock`, qui reprend les gardes de `principal` sans
 *   les recopier (F2) ; Node ne prend pas le `flock` lui-même (PR07v-D4) ;
 * - PR07b-D34 : `flock -F -E 75 -w 60` : `-F`, `flock` devient la commande (pas de `node` orphelin qui garde le verrou
 *   après la borne) ; `-E 75`, un délai dépassé se distingue d'un refus (1) ; le fils vit dans son propre groupe de
 *   processus (`detached`), et la borne tue le groupe : un petit-fils (l'écrivain Python, `ecrivainPython.ts`) qui hérite
 *   du descripteur du verrou ne le garde pas ;
 * - PR07b-D34, PR07b-D25 : le jeton de l'écran passe par l'environnement du fils (`RECO_PUBLICATION_ECRAN_JETON`), pour
 *   `publier-ecran` seule, jamais par l'argv, que `ps` montre à tout l'hôte ; `RECO_PUBLICATION_SORTIE=json` pour toutes ;
 * - PR07b-D33 : la source est celle de l'écoute, ajoutée ici à chaque commande, jamais tirée d'un corps ;
 * - la sortie standard est bornée à 4 Mio (la vue plafonnée y tient, PR07b-D39) ; au-delà le fils est arrêté ; la sortie
 *   d'erreur part au journal de l'écoute au fil de l'eau ;
 * - Windows n'a pas de groupe de processus POSIX (`process.kill(-pid)` y lève) : le fils seul y est tué ; l'écoute ne
 *   tourne que sur venus, et le poste ne sert qu'aux tests.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigurationEcoute } from './configurationEcoute.ts';

type Env = Readonly<Record<string, string | undefined>>;
/** La ligne qui lance le fils, et son environnement. */
export interface Fils { argv: readonly string[]; env: Env }
/** `fini` : le fils est sorti (code ou signal) ; `borne` : tué par sa borne ; `sortie` : plus de 4 Mio ; `lancement` : pas lancé. */
export type ResultatFils =
  | { etat: 'fini'; code: number | null; signal: NodeJS.Signals | null; stdout: string }
  | { etat: 'borne' } | { etat: 'sortie' } | { etat: 'lancement'; erreur: string };

const SCRIPT = fileURLToPath(new URL('../../scripts/publieur.ts', import.meta.url));
export const SORTIE_MAX = 4 * 1024 * 1024;

/** Le préfixe du verrou de la chaîne (D34), devant toute commande qui écrit sous `publication/` ; `publieur-sous-verrou.ts` le met aussi devant la réconciliation (PR-ATELIER, 25/11/2026, PUB-H2b, F2). */
export const prefixeVerrou = (dossier: string): string[] => ['flock', '-F', '-E', '75', '-w', '60', join(dossier, '.publication.lock'), 'env', 'RECO_PUBLICATION_VERROU=1'];

/** La commande `commande --source <source> args…` sous le verrou du dossier (D34) ; la source avant `--`, que les routes mettent avant un argument (PR07v-D103). */
export function filsDe(conf: Pick<ConfigurationEcoute, 'dossier' | 'source' | 'jeton'>, commande: string, args: readonly string[], env: Env): Fils {
  const argv = [...prefixeVerrou(conf.dossier), process.execPath, SCRIPT, commande, '--source', conf.source, ...args];
  const enfant: Record<string, string | undefined> = { ...env, RECO_PUBLICATION_SORTIE: 'json' };
  delete enfant.RECO_PUBLICATION_ECRAN_JETON;
  if (commande === 'publier-ecran') enfant.RECO_PUBLICATION_ECRAN_JETON = conf.jeton;
  return { argv, env: enfant };
}

/** PR-07b-3, revue 1, T1-3 (F4) : le repli sur le fils seul dit son code au journal (sans secret) : un petit-fils peut alors survivre et garder le verrou. */
function tuerLeGroupe(enfant: ChildProcess, journal: (texte: string) => void): void {
  try {
    process.kill(-(enfant.pid as number), 'SIGKILL');
  } catch (e) {
    journal(`[ecoute] le groupe du fils n’a pas pu être tué (${(e as NodeJS.ErrnoException).code ?? (e as Error).name}) : le fils seul l’est`);
    enfant.kill('SIGKILL'); // Windows (aucun groupe), ou le groupe déjà parti : le fils seul
  }
}

/** Lance `fils`, le tue (lui et son groupe) après `borneMs` ou au-delà de 4 Mio de sortie standard. */
export function lancerFils(fils: Fils, o: { borneMs: number; journal: (texte: string) => void }): Promise<ResultatFils> {
  return new Promise((rendre) => {
    const [commande, ...args] = fils.argv;
    const enfant = spawn(commande, args, { env: fils.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const morceaux: Buffer[] = [];
    let taille = 0;
    let rendu = false;
    const finir = (r: ResultatFils): void => {
      if (rendu) return;
      rendu = true;
      clearTimeout(minuterie);
      rendre(r);
    };
    const arreter = (etat: 'borne' | 'sortie'): void => {
      if (rendu) return; // D-4 (PR-07b-R2, 23/11) : un morceau qui suit le dépassement ne tue pas de nouveau, ni n'écrit au journal.
      // T1-8 : la promesse est rendue avant de tuer ; l'`error` synchrone de `enfant.kill` (EPERM) ne la change plus en `lancement`.
      finir({ etat });
      tuerLeGroupe(enfant, o.journal);
    };
    const minuterie = setTimeout(() => arreter('borne'), o.borneMs);
    enfant.stdout.on('data', (c: Buffer) => {
      taille += c.length;
      if (taille > SORTIE_MAX) arreter('sortie');
      else morceaux.push(c);
    });
    enfant.stderr.setEncoding('utf8').on('data', o.journal);
    enfant.on('error', (e) => finir({ etat: 'lancement', erreur: e.message }));
    enfant.on('close', (code, signal) => finir({ etat: 'fini', code, signal, stdout: Buffer.concat(morceaux).toString('utf8') }));
  });
}
