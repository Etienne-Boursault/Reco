/**
 * La configuration du service du catalogue, lue une fois dans l'environnement
 * (plan PR-04 § 5.9, PR04-D31 ; `04` § 6) : `serviceDepuisEnv` rend « aucun
 * service », une configuration, ou une erreur de configuration qui nomme la
 * variable fautive, jamais la valeur d'un secret.
 *
 * | Variable | Absente | Admise | Autre valeur |
 * |---|---|---|---|
 * | `RECO_CATALOGUE_SOURCE` | aucun service | `base` | erreur qui nomme la valeur (vide comprise) |
 * | `RECO_SOURCES` | erreur | un seul identifiant, lu par `sourcesDe`, au format des sources | erreur |
 * | `RECO_CATALOGUE_FERME` | ouvert | `0` ouvert, `1` fermé | fermé, et un avertissement qui nomme la valeur |
 * | `RECO_BDD_*` | erreur | `configDepuis`, la règle de la connexion | erreur, sans la valeur |
 * | `RECO_DONNEES_DIR` | `reco-donnees` | un texte | erreur (vide) |
 *
 * Choix qui peuvent surprendre :
 * - PR04-D17 : sans `RECO_CATALOGUE_SOURCE`, rien d'autre n'est lu, et il n'y
 *   a aucun service : `server.mjs` répond 503 (jusqu'au 31/12/2026, il servait
 *   les fichiers de la V1). Une valeur fausse n'est jamais lue comme absente ;
 * - PR04-D31 : une faute de frappe dans `RECO_CATALOGUE_FERME` ferme plutôt
 *   qu'elle n'ouvre ; `RECO_SOURCES` est lue par `sourcesDe`, la lecture de la
 *   mesure d'audience (F2), et ne doit porter qu'une source (PR04-D7) ;
 * - PR04-D67 : `RECO_DONNEES_DIR` vide est une erreur ; la valeur est gardée
 *   telle quelle, et résolue à chaque appel par `donneesSite.ts` ;
 * - PR04-D69 (16/11) : `RECO_BDD_*` se contrôle par `configDepuis`, lu dans
 *   `bdd/reglages.ts`, qui n'importe pas `mysql2` : ce module se charge sans
 *   le pilote, et `server.mjs` ne tire le service qu'une fois la configuration
 *   lue (ENV-2) ;
 * - PR sans données (tranche 9, 31/12/2026) : `embarque`, la source de l'essai,
 *   est refusée comme toute autre valeur, sans repli ni message à part.
 */
import { sourcesDe } from '../../lib/audience/mesure.mjs';
import { FORMATS } from '../../lib/catalog/formes.ts';
import { configDepuis, ErreurBase } from '../bdd/reglages.ts';
import type { ConfigBase } from '../bdd/reglages.ts';
import { dossierDonnees, VARIABLE_DONNEES } from './donneesSite.ts';

type Env = Readonly<Record<string, string | undefined>>;

export const VARIABLE_SOURCE = 'RECO_CATALOGUE_SOURCE';
export const VARIABLE_SOURCES = 'RECO_SOURCES';
export const VARIABLE_FERME = 'RECO_CATALOGUE_FERME';

export interface ConfigurationService {
  statut: 'service';
  /** L'identifiant de la source servie, l'unique de `RECO_SOURCES`. */
  id: string;
  ferme: boolean;
  /** `RECO_DONNEES_DIR` telle quelle, résolue à chaque appel. */
  donnees: string | undefined;
  bdd: ConfigBase;
  /** Ce que le serveur journalise au démarrage, sans rien refuser. */
  avertissements: string[];
}
export type Configuration =
  | { statut: 'aucun' }
  | { statut: 'erreur'; variable: string; motif: string }
  | ConfigurationService;

const fausse = (variable: string, motif: string): Configuration => ({ statut: 'erreur', variable, motif });

/** La configuration du service, d'après l'environnement. */
export function serviceDepuisEnv(env: Env): Configuration {
  const s = env[VARIABLE_SOURCE];
  if (s === undefined) return { statut: 'aucun' };
  if (s !== 'base') return fausse(VARIABLE_SOURCE, `${VARIABLE_SOURCE} vaut ${JSON.stringify(s)} : seule « base » est admise`);

  const ids = sourcesDe(env[VARIABLE_SOURCES]) as Set<string> | null;
  if (ids === null) return fausse(VARIABLE_SOURCES, `${VARIABLE_SOURCES} est absente ou vide : la source servie est attendue`);
  if (ids.size !== 1) return fausse(VARIABLE_SOURCES, `${VARIABLE_SOURCES} porte ${ids.size} sources : un serveur n’en sert qu’une`);
  const [id] = [...ids];
  if (!FORMATS.source.test(id)) return fausse(VARIABLE_SOURCES, `${VARIABLE_SOURCES} : la source est hors du format des sources`);

  const avertissements: string[] = [];
  const f = env[VARIABLE_FERME];
  const ferme = f !== undefined && f !== '0';
  if (f !== undefined && f !== '0' && f !== '1') {
    avertissements.push(`${VARIABLE_FERME} vaut ${JSON.stringify(f)}, ni « 0 » ni « 1 » : le catalogue est fermé`);
  }

  try {
    dossierDonnees(env);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return fausse(VARIABLE_DONNEES, e.message);
  }
  let bdd: ConfigBase;
  try {
    bdd = configDepuis(env, 'RECO_BDD_');
  } catch (e) {
    if (!(e instanceof ErreurBase)) throw e;
    return fausse(e.variable as string, e.message);
  }
  return { statut: 'service', id, ferme, donnees: env[VARIABLE_DONNEES], bdd, avertissements };
}
