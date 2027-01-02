/**
 * Le publieur lancé sous le verrou de la chaîne par le tour (PR-ATELIER, tranche C2a, plan § 3.5 T-PUBLIEUR, P3 et P5) :
 * `scripts/publieur-sous-verrou.ts` en est la ligne qui lance, hors de `src/` comme `scripts/publieur.ts`.
 *
 * Choix qui peuvent surprendre (25/11/2026) :
 * - PUB-H2, F2 : une commande du publieur lance exactement `filsDe(...).argv` ; la réconciliation (`--python <outil>`) lance
 *   `prefixeVerrou(dossier)`, l'interpréteur Python (`commandePython(env)`) et les arguments, tels quels, sans shell. Aucune deuxième copie du préfixe ;
 * - le dossier est celui de `RECO_PUBLICATION_DOSSIER` (absolu, posé sur tous les services du publieur, N-3) ; la source
 *   se lit juste après la commande, où `filsDe` la remet ; le jeton de l'écran n'a pas cours ici (aucune commande de
 *   l'écran), `filsDe` reçoit un jeton vide ;
 * - le fils reçoit l'environnement du tour, non celui de `filsDe` : `RECO_PUBLICATION_SORTIE=json` est fait pour l'écoute, le
 *   journal du tour garde le texte lisible. T1-13 (revue 1 de la partie C, F2) : la règle de `filsDe` sur le jeton de l'écran vaut ici
 *   aussi (`RECO_PUBLICATION_ECRAN_JETON` n'arrive qu'à `publier-ecran`, jamais à la réconciliation) et l'interprète Python est
 *   `commandePython(env)` (`RECO_PYTHON`, sinon `python3` ou `python` sous Windows), non un nom écrit en dur ;
 * - T1-4 (revue de la partie A, H15 fausse) : Node ne transmet pas 7 et 9 à son fils ; la liste de
 *   `optionsDescripteursDuTour` (F2, jamais recopiée) passe, avec 0 à 2 hérités (`inherit`) au lieu des tubes de l'écrivain ;
 * - codes : celui du fils, 75 compris (le verrou est tenu ailleurs : le tour s'arrête, T13) ; 2 un appel faux (rien n'est
 *   lancé) ; 71 un fils qui ne se lance pas ; 128 plus le numéro d'un signal qui l'a tué.
 */
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { constants } from 'node:os';
import { chemin } from './configuration.ts';
import { commandePython, descripteurFichier, optionsDescripteursDuTour } from './ecrivainPython.ts';
import { filsDe, prefixeVerrou } from './lanceur.ts';

type Env = Readonly<Record<string, string | undefined>>;
export interface Dependances {
  lancer: (commande: string, args: string[], options: { env: Env; stdio: unknown }) => Partial<Pick<SpawnSyncReturns<Buffer>, 'status' | 'signal' | 'error'>>;
  erreur: (texte: string) => void;
  fichier?: (fd: number) => boolean;
}

const USAGE = 'usage : publieur-sous-verrou <commande> --source <id> [arguments…] | publieur-sous-verrou --python <outil> [arguments…]';

/** Lance la ligne sous le verrou et rend le code à donner au processus. */
export function lancerSousVerrou(args: readonly string[], env: Env, dep: Dependances = { lancer: spawnSync as never, erreur: console.error }): number {
  const [premier, ...reste] = args;
  const python = premier === '--python' && reste.length > 0;
  const publieur = reste[0] === '--source' && reste[1] !== undefined; // `premier` est alors défini
  if (!python && !publieur) {
    dep.erreur(USAGE);
    return 2;
  }
  const dossier = chemin(env.RECO_PUBLICATION_DOSSIER ?? '');
  if ('motif' in dossier) {
    dep.erreur(`publieur-sous-verrou : RECO_PUBLICATION_DOSSIER : ${dossier.motif}`);
    return 2;
  }
  const fils = python ? undefined : filsDe({ dossier: dossier.valeur, source: reste[1]!, jeton: '' }, premier!, reste.slice(2), env);
  const argv: string[] = fils ? [...fils.argv] : [...prefixeVerrou(dossier.valeur), commandePython(env), ...reste];
  // T1-13 (F2) : la règle de `filsDe` sur le jeton de l'écran vaut aussi ici ; la sortie lisible du tour, non le JSON de l'écoute, est rendue
  const enfant: Record<string, string | undefined> = { ...(fils?.env ?? env), RECO_PUBLICATION_SORTIE: env.RECO_PUBLICATION_SORTIE };
  if (!fils) delete enfant.RECO_PUBLICATION_ECRAN_JETON;
  const { stdio } = optionsDescripteursDuTour(env, dep.fichier ?? descripteurFichier);
  const r = dep.lancer(argv[0]!, argv.slice(1), { env: enfant, stdio: Array.isArray(stdio) ? stdio.map((e, i) => (i < 3 ? 'inherit' : e)) : 'inherit' });
  if (r.error !== undefined) {
    dep.erreur(`publieur-sous-verrou : le publieur ne se lance pas : ${r.error.message}`);
    return 71;
  }
  return r.status ?? 128 + (constants.signals[r.signal as NodeJS.Signals] ?? 0);
}
