/**
 * La preuve humaine d'une approbation (plan PR-07b § 1.4 et § 3.9 T-PREUVE ; `03` § 5 ; PR07b-D14) : une seule fonction,
 * par méthode, jouée avant toute lecture de la préparation. Sans elle, `approuver` seule laisserait une ligne de crontab
 * approuver.
 *
 * Choix qui peuvent surprendre (PR-07b-4, tranche 4.1, 23/11) :
 * - `ui` : l'écran, par l'écoute, qui passe son jeton au fils de `publier-ecran` par `RECO_PUBLICATION_ECRAN_JETON`
 *   (`lanceur.ts`, PR07b-D34) ; il doit être égal au contenu du fichier `RECO_PUBLICATION_JETON_FICHIER`, lu par la règle
 *   de l'écoute (`jeton`, PR07b-D3) et comparé comme elle (`memeJeton`) : la même règle, jamais recopiée (F2) ; le
 *   terminal n'y compte pas ;
 * - `cli` : la commande de secours, qui exige un terminal (la tâche planifiée tourne sans, `run -T`) ; les 8 caractères
 *   de l'empreinte d'arrivée se demandent ensuite, une fois la préparation montrée (`secours.ts`) ;
 * - un refus est un texte (code 2 pour l'appelant), qui nomme la variable fautive, jamais la valeur d'un jeton ;
 * - T1-9, sa limite (revue 1 de 07b-4, 23/11) : la preuve `ui` compare deux valeurs que fournit le même environnement
 *   (`RECO_PUBLICATION_ECRAN_JETON` et le chemin `RECO_PUBLICATION_JETON_FICHIER`) ; elle tient contre un appelant qui ne
 *   choisit pas son environnement (une ligne de crontab écrite de bonne foi, D14), pas contre un processus qui peut
 *   lancer `publier-ecran` sous le verrou, poser un fichier à lui et la variable égale. Ce n'est pas une baisse de
 *   sécurité : un tel processus détient déjà la clé de signature et peut envoyer directement. Même limite pour `cli` :
 *   `isTTY` se simule (`script`), et les 8 caractères se lisent dans `preparation.json` (D14 l'accepte) ;
 * - l'interrupteur passe avant, chez l'appelant (`principal`, PR07v-D57) : coupée, rien n'arrive ici.
 */
import { jeton, memeJeton } from './configurationEcoute.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** Rend le refus de la preuve, ou `undefined` quand elle est faite. */
export function preuveHumaine(methode: 'ui' | 'cli', env: Env, terminal: boolean): string | undefined {
  if (methode === 'cli') return terminal ? undefined : 'preuve cli : un terminal est exigé (la commande de secours se lance à la main, jamais par la tâche planifiée)';
  const fichier = env.RECO_PUBLICATION_JETON_FICHIER;
  const attendu = fichier === undefined ? { motif: 'RECO_PUBLICATION_JETON_FICHIER absente' } : jeton(fichier);
  if ('motif' in attendu) return `preuve ui : fichier du jeton : ${attendu.motif}`;
  const recu = env.RECO_PUBLICATION_ECRAN_JETON;
  if (recu === undefined) return 'preuve ui : RECO_PUBLICATION_ECRAN_JETON absent';
  return memeJeton(recu, attendu.valeur) ? undefined : 'preuve ui : RECO_PUBLICATION_ECRAN_JETON n’est pas celui du fichier du jeton';
}
