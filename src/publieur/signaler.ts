/**
 * La commande `signaler <cause> --source <id>` (plan PR-07b § 1.7 ; PR-07b-7, tranche 7.1, 23/11 ; `03` § 5) : une alerte que
 * l'écran « Publier » demande au publieur, écrite par le port des alertes (`alertes.jsonl`, puis le salon, D20).
 *
 * Choix qui peuvent surprendre :
 * - PR07b-D10 (22/11) : à la fermeture d'une adresse par le frein, la relecture appelle `/signaler`, qui lance `signaler
 *   connexion` ; le texte est fixe : ni l'adresse, ni le navigateur, ni rien de la requête, qui ne vont dans aucun journal ;
 * - hors de l'interrupteur (D32, comme `lever`) : elle ne parle pas au site, et la connexion se ferme aussi publication coupée ;
 * - F4 : une alerte qui ne s'écrit pas est un refus (code 1), et le port en a dit la raison au journal d'erreurs ;
 * - PR-07b-R2, R2.3b (24/11, journal § 34, F8) : un envoi qui a pu arriver (borne de 10 s, connexion coupée) a son issue,
 *   `incertaine` : ni « non envoyée », ni « partie ». Un refus net du salon reste un refus.
 */
import type { EnvoiSalon, PortAlertes } from './ports.ts';
import type { Issue } from './sortie.ts';
import type { Resultat } from './retraits.ts';

/** Le texte fixe de chaque cause que l'écran peut signaler. */
const TEXTES = {
  connexion: 'trop de mots de passe faux : l’écran « Publier » a fermé une adresse pour un temps ; elle n’est notée nulle part ; si ce n’était pas toi, change le mot de passe de l’écran',
} as const;
export type Cause = keyof typeof TEXTES;
export const estCause = (v: string): v is Cause => Object.hasOwn(TEXTES, v);

/**
 * L'alerte de `cause`, par `alertes` : la ligne d'`alertes.jsonl`, puis l'envoi au salon, **attendu** (PR07b-7.T1-a, T1-2 :
 * « Alerte non envoyée » couvre aussi un salon en panne, F8). Un salon qui échoue est un refus qui le dit, la ligne restant écrite.
 */
export const signaler = async (alertes: PortAlertes, cause: Cause): Promise<Resultat & { issue?: Issue }> => {
  let parti: Promise<EnvoiSalon> | undefined;
  if (!alertes.signaler(cause, TEXTES[cause], true, (p) => { parti = p; })) {
    return { fait: false, texte: `alerte ${cause} non écrite dans alertes.jsonl : la raison est au journal d’erreurs` };
  }
  const envoi = parti === undefined ? true : await parti;
  if (envoi === null) {
    return { fait: false, issue: 'incertaine', texte: `alerte ${cause} écrite dans alertes.jsonl ; l’envoi au salon n’est pas confirmé : elle a peut-être été reçue, la raison est au journal d’erreurs` };
  }
  if (!envoi) return { fait: false, texte: `alerte ${cause} écrite dans alertes.jsonl, non envoyée au salon : la raison est au journal d’erreurs` };
  return { fait: true, issue: 'fait', texte: `alerte ${cause} écrite dans alertes.jsonl` };
};
