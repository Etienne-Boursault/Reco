/**
 * Le point d'entrée du publieur de venus (plan PR-07v § 0 et § 3 ; `04` § 1.1 et § 6 ; PR07v-D3,
 * D4, D32, D48, D57, D72, D73) : `publier <approbationId> --source <id>`, `retirer-episode <guid>
 * --motif <texte> --source <id>`, `retablir-episode <guid> --source <id>`. Lancé par
 * `scripts/publieur.ts` ; les commandes suivantes (`preparer`, `approuver`, `verifier`…) viennent
 * avec leurs parties.
 *
 * Codes de sortie, comme le constructeur : 0 fait (pour `publier`, la publication confirmée, D73) ;
 * 1 refus ou arrêt nommé (`EnvoiImpossible`, `ErreurDossier`, un retrait refusé) ; 2 usage ou
 * configuration (une variable fausse, la clé illisible, le verrou absent) ; 3 vecteurs en écart.
 * Une exception inattendue remonte avec sa pile : jamais un code 0 sur une exception (F4).
 *
 * Choix qui peuvent surprendre (PR-07v-3a, 19/11) :
 * - PR07v-D57 : pour une commande du site, **l'interrupteur d'abord** : coupée, elle écrit sa ligne
 *   « publication coupée » et sort en 0, sans regarder ses arguments, ses variables ni le verrou
 *   (le retour arrière est total, RESTE-1) ; puis l'usage, la configuration, le verrou. Pour une
 *   commande hors de l'interrupteur (D32), l'usage, la `locale` (D68), puis le verrou ;
 * - PR07v-D4 : le verrou est un `flock` du lanceur, que Node ne sait pas prendre ; le publieur
 *   refuse d'écrire sans `RECO_PUBLICATION_VERROU=1`, que pose le lanceur ;
 * - PR07v-D48 : `portsDeSecours` est branché jusqu'à 07v-4a (les alertes au journal d'erreurs) ;
 * - PR07v-D96 : le GUID et le motif (1 à 1000 caractères, `MOTIF` de `retraits.ts`) se jugent ici,
 *   en faute d'usage (code 2) ; un retrait refusé par l'état rend `fait` faux, code 1 ;
 * - PR07v-D91 : une clé illisible est une erreur de configuration (code 2), comme une variable
 *   fausse ; son message ne dit rien du fichier (`cle.ts`) ;
 * - PR07v-D92 (historique) : une commande du site pas encore livrée obéissait déjà à l'interrupteur (coupée, 0) ;
 *   active, c'était une faute d'usage qui disait sa partie. Depuis PR-07b-4 (23/11), toutes les commandes du site sont
 *   livrées : cette table n'existe plus, et une commande inconnue est une faute d'usage (code 2).
 *
 * Revue 1 de 07v-3a (19/11, plan § 17.7) :
 * - PR07v-D102 (R-5) : chaque commande livrée porte sa propre exécution (`executer`) : une
 *   commande ajoutée sans la sienne ne compile pas, et aucune ne tombe dans celle d'une autre ;
 * - PR07v-D103 (R-8) : `--` clôt les options : un GUID qui commence par `--` se donne après lui ;
 * - PR07v-D98 (R-1) : la source de la commande va au client (l'enveloppe), que `envoi.ts` compare
 *   au lot avant de marquer ou d'envoyer.
 *
 * PR-07v-3b (19/11, plan § 4.3.3 et § 18) :
 * - `preparer <mode> --source <id> --sortie-chaine <chemin absolu>`, où le mode est `lot`,
 *   `premiere`, `migration` ou `retour:<n>` (PR07v-D109 : un seul argument, comme les autres
 *   commandes) ; il écrit le résumé JSON sur la sortie, code 0 préparé, 1 refusé ;
 * - PR07v-D108 (D94 tranchée) : la sortie de la chaîne (l'état de la chaîne, le journal des
 *   identifiants) est un argument, `--sortie-chaine`, pas une variable : aucune variable de plus à
 *   tenir au `04` § 6 ; la ligne de PR-ATELIER la passe, comme `--source` ;
 * - PR07v-D107 (historique) : `approuver` n'était pas une commande ici ; depuis PR-07b-4 (23/11), la commande de
 *   secours `approuver` et le bouton de l'écran `publier-ecran` sont livrés (voir plus bas) ;
 * - un refus d'écriture du constructeur (`Refus`) est un arrêt nommé, code 1.
 *
 * Revue 1 de 07v-3b (19/11, plan § 18.8) : PR07v-D119 (R-5), un refus du constructeur sans rapport
 * garde son code (2 usage ou configuration, 3 vecteurs en écart), rendu comme celui du publieur.
 *
 * PR-07v-4a (19/11, plan § 19) :
 * - `verifier --source <id>`, sans argument, obéit à l'interrupteur ; `lever <blocage> --source <id>`
 *   n'y obéit pas (D32 : la `locale`), et ne lève qu'un blocage posé (LE-0 à LE-2 du § 19.0) ;
 * - PR07v-D48 : les ports réels (`alertes.jsonl`, `compteurs.json`, sous le dossier de la commande)
 *   remplacent les ports de secours, pour toute commande ;
 * - PR07v-D129 : chaque commande dit ses options, `--source` comprise, et si elle prend un argument.
 *
 * PR-07v-4b (19/11, plan § 4.5 et § 20.0) :
 * - `renvoyer --remise --empreinte <8 hex> --source <id>` (D19), qui obéit à l'interrupteur ; PR07v-D145 :
 *   `--remise` est un drapeau, sans valeur (le seul) ; une empreinte fausse sort en 2, comme une faute
 *   d'usage, mais se juge sur le registre (`renvoyerRemise`) ;
 * - `lever BLOQUE-ECHECS-REMISE` remet `echecsRemise` à 0 (D39) : `lever` reçoit les compteurs.
 *
 * PR-07v-4c (19/11, PR07v-D20, D47) : les ports réels envoient chaque alerte écrite au salon Matrix des
 * signalements (`RECO_MATRIX_HOMESERVER`, `RECO_MATRIX_TOKEN`, `RECO_MATRIX_ROOM`, lues dans `env` ; absentes,
 * rien ne part) ; la commande attend ses envois avant de rendre son code, qu'aucun échec du salon ne change.
 *
 * Revue 1 de 07v-4c (19/11, PR07v-D167, D170) : `verifier` ouvre le rythme de ses alertes qui durent et le partage avec son
 * client (vecteurs en écart, défauts : `executerVerifier`) ; les autres commandes disent ces alertes chaque fois.
 *
 * PR-07v-4c, tranche 2 (19/11, PR07v-D25, D165) : après ses envois au salon, une commande qui a une étape de télémétrie
 * (`ETAPE_DE`) écrit sa ligne de `telemetrie.jsonl`, son code ou son exception compris ; rien avant le verrou (D4).
 *
 * PR-07v-5a (19/11, PR07v-D182) : `recuperer --source <id>`, sans argument, obéit à l'interrupteur ; il lit le journal du site, confirme
 * les publications de venus qu'il porte et bloque devant la première à importer (`classer.ts`) ; code 1 si le journal ne se lit pas.
 *
 * PR-07v-5b, tranche 2 (19/11, PR07v-D188) : `recuperer` exige `--sortie-chaine` (l'état de la chaîne et le journal des
 * identifiants, que l'import lit) ; il reçoit la vue des données de travail (`vueDuCorpus`, sur `RECO_PUBLICATION_CONTENU`)
 * et l'écrivain de 07v-5b, qui refuse : une publication qui touche un champ bloque (`recuperer.ts`).
 *
 * PR-07v-6b (22/11, PR07v-D226, D228) : `recuperer` reçoit le travail de `travailDeLaCommande` (`ecrivainPython.ts`) :
 * l'écrivain lance `tools/importer_publication.py`, le registre des identifiants est `registre-oeuvres.json` des données
 * de travail ; un verrou de la chaîne tenu ailleurs fait attendre (code 4), sans rien poser.
 *
 * PR-07b-3 (22/11, PR07b-D32) : sous `RECO_PUBLICATION_SORTIE=json`, que pose l'écoute de l'écran, chaque fin écrit sur la
 * sortie une seule ligne `SCHEMA_SORTIE` (`sortie.ts`), faute d'usage, configuration, publication coupée et exception
 * connue comprises : le texte de fin y est dans `texte`, pas en plus sur la sortie d'erreur ; une exception
 * inconnue remonte sans ligne. Sans la variable, rien ne change.
 *
 * PR-07b-4 (23/11, PR07b-D13 à D17, D29 ; décision PR07b-4.2a-a) : `publier-ecran <préparation> --lot <64 hex> --arrivee
 * <64 hex> --resume <texte> --source <id>` (le bouton de l'écran, `publierEcran.ts`) et `approuver <préparation> --source
 * <id>` (la commande de secours, `secours.ts`, au terminal du processus) ; toutes deux obéissent à l'interrupteur. Elles
 * remplacent la dernière commande « pas encore livrée » (D92, D107) : la table de ces commandes disparaît avec elle.
 * `publier-ecran` rend son issue propre et `donnees: { numero }` à la ligne de sortie, et sa télémétrie d'envoi (D165).
 *
 * PR-07b-5a (23/11, PR07b-D29, D35, D38) : `ecran --source <id>` et `vue <préparation> --source <id>` (`ecran.ts`), des
 * lectures : hors de l'interrupteur, mais sous le verrou ; le nom de `vue` se juge à l'usage (code 2), avant toute lecture ;
 * à la ligne de sortie, l'issue `lu` et leurs `donnees` ; aucune télémétrie.
 *
 * PR-07b-7, tranche 7.1 (23/11, PR07b-D10, D29) : `historique <depuis> --source <id>` (`ecran.ts`), une lecture comme `ecran`,
 * et `signaler connexion --source <id>` (`signaler.ts`), l'alerte de la relecture, au texte fixe ; toutes deux hors de
 * l'interrupteur, sous le verrou ; aucune télémétrie.
 *
 * PR-07b-R1, tranche R1.1b-1 (23/11 ; plan PR-07b-R § 3.1, U7 bis ; constat C-1, L-6) : `publier-ecran` exige `--journal <n>`,
 * le nombre de lignes du journal des épisodes que la page a montré : un entier sûr, sans zéro de tête.
 *
 * PR-07c, tranche 10 (2026-11-24, PR07c-D19) : `recuperer` prend `--admettre-retour <n>:<8 hex>`, la première option
 * facultative (`facultatives`) : absente, rien ne change ; présente, sa forme se juge à l'usage (`admettreRetour.ts`).
 */
import { FORMATS } from '../lib/catalog/formes.ts';
import { POINT, SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import type { FichiersVecteurs } from '../lib/catalog/vecteurs.ts';
import { formeDuNom, refusDuSecours } from './approbations.ts';
import { ecran, historique, vue } from './ecran.ts';
import { estCause, signaler } from './signaler.ts';
import type { Cause } from './signaler.ts';
import { publierEcran, refusDeLaPreuve as refusPreuveEcran } from './publierEcran.ts';
import { approuverEnSecours, refusDeLaPreuve, terminalDe } from './secours.ts';
import type { Terminal } from './secours.ts';
import { ErreurCle } from './cle.ts';
import { creerClient, ErreurVecteurs } from './client.ts';
import { COMMANDES_DU_SITE, lireConfiguration } from './configuration.ts';
import type { ErreurVariable, LectureConfiguration } from './configuration.ts';
import { ErreurDossier } from './dossier.ts';
import { EnvoiImpossible, publier } from './envoi.ts';
import { portsReels, rythmeSur, salonMatrix } from './alertes.ts';
import { lever } from './blocages.ts';
import { lireRetourAdmis } from './admettreRetour.ts';
import { recuperer } from './classer.ts';
import { travailDeLaCommande } from './ecrivainPython.ts';
import type { EnvoiSalon, Ports } from './ports.ts';
import { isAbsolute } from 'node:path';
import { Refus } from '../../scripts/construire-publication.ts';
import type { Contexte } from './envoi.ts';
import { preparer } from './preparer.ts';
import { ErreurUsage, lireOptions } from '../../scripts/construire-publication-options.ts';
import { RACINE } from './recuperer.ts';
import { avecVignettes, controleDuMagasin } from './vignettes.ts';
import { cheminsParDefaut } from '../lib/catalog/catalogue.ts';
import { renvoyerRemise } from './remise.ts';
import type { ContextePreparer } from './preparer.ts';
import { MOTIF, retablir, retirer } from './retraits.ts';
import type { Resultat } from './retraits.ts';
import { etatApres, ligneDe } from './sortie.ts';
import type { Issue } from './sortie.ts';
import { ETAPE_DE, noterTelemetrie } from './telemetrie.ts';
import { verifier } from './verifier.ts';

export interface DependancesPrincipal {
  env: Readonly<Record<string, string | undefined>>;
  sortie?: (ligne: string) => void; erreur?: (ligne: string) => void;
  horloge?: () => number; fetch?: typeof fetch; vecteurs?: FichiersVecteurs; ports?: Ports;
  /** Des options du constructeur en plus, et ses écritures, pour `preparer` (les tests) ; aucune sur venus. */
  communes?: readonly string[]; constructeur?: ContextePreparer['constructeur'];
  /** Le terminal d'`approuver` (les tests) ; sans lui, celui du processus (`terminalDe`). */
  terminal?: Terminal;
}

const USAGE = 'usage : preparer lot|premiere|migration|retour:<n> --source <id> --sortie-chaine <chemin> | publier <approbationId> --source <id> | publier-ecran <préparation> --lot <64 hex> --arrivee <64 hex> --journal <n> --resume <texte> --source <id> | approuver <préparation> --source <id> | verifier --source <id> | retirer-episode <guid> --motif <texte> --source <id> | retablir-episode <guid> --source <id> | lever <blocage> --source <id> | renvoyer --remise --empreinte <8 hex> --source <id> | recuperer --source <id> --sortie-chaine <chemin> [--admettre-retour <n>:<8 hex>] | ecran --source <id> | vue <préparation> --source <id> | historique <depuis> --source <id> | signaler connexion --source <id>';
/** Les options sans valeur (D145) : leur présence seule. */
const DRAPEAUX: ReadonlySet<string> = new Set(['--remise']);
type Lu = { commande: string; argument: string; options: Record<string, string> };
/** PR10-D19 (24/11/2026) : le dossier des vignettes d'où se remplit le magasin, celui que lit le constructeur, sans réglage de plus. */
const VIGNETTES = cheminsParDefaut(RACINE).vignettes;
/** P-3 (PR-MENAGE-IMPORT, 25/11/2026) : le `--vignettes` des `communes` (les tests), que le constructeur lit aussi, sinon `VIGNETTES`. T2-F3 (25/11/2026, PR-MENAGE-IMPORT, revue tour 2) : elle juge les `communes` pour toutes les commandes du site ; seuls les tests en passent, comme pour `vueDuCorpus`. */
const vignettesDe = (communes: readonly string[] = [], source: string, env: Readonly<Record<string, string | undefined>> = {}): string => {
  if (communes.length === 0) return VIGNETTES;
  try {
    // T1-F1 (F2) : la lecture du constructeur, comme `vueDuCorpus` : chemin résolu, option donnée deux fois refusée.
    return lireOptions(['--contenu', '.', '--source', source, ...communes, '--verifier-seulement', '--etat', '.'], env, RACINE).vignettes;
  } catch (e) {
    // `lireOptions` ne lève que des `ErreurUsage` : pas de garde pour un autre type.
    throw new ErreurDossier(`les options communes sont refusées : ${(e as ErreurUsage).message}`);
  }
};
/** Ce que reçoit l'exécution d'une commande : ses arguments jugés, son dossier, la configuration lue, le salon Matrix. */
interface Execution { lu: Lu; source: string; dossier: string; conf: Extract<LectureConfiguration, { statut: 'active' }>; dep: DependancesPrincipal; erreur: (l: string) => void; horloge: () => number; salon: (texte: string) => Promise<EnvoiSalon> }
/** Les ports de la commande : ceux des tests, ou les ports réels sous son dossier (D48), qui envoient au salon (D20). */
const portsDe = ({ dossier, dep, erreur, horloge, salon }: Execution): Ports => dep.ports ?? portsReels(dossier, horloge, erreur, salon);
/**
 * Le contexte d'un envoi : le client du site (l'interrupteur, les vecteurs, la clé), les ports ; `alertesDuClient` : où vont ses alertes (le rythme de `verifier`, D167), les ports par défaut.
 * PR10-D10, D11 (24/11/2026) : sur venus seul, le client dépose les vignettes absentes depuis le magasin (`avecVignettes`), et le
 * magasin se contrôle avant le marquage et avant une remise (`controleDuMagasin`) ; le poste a sa fabrique, `contexteDuPoste`, sans eux.
 */
function contexte(x: Execution, ports: Ports = portsDe(x), alertesDuClient: Ports['alertes'] = ports.alertes): Contexte {
  const { source, dossier, conf, dep, erreur, horloge } = x;
  const client = creerClient({ conf, source, ports: { ...ports, alertes: alertesDuClient }, horloge, fetch: dep.fetch, vecteurs: dep.vecteurs, ecrire: erreur });
  return { dossier, client: avecVignettes(client, dossier), ports, cleId: conf.conf.cleId, horloge, controleVignettes: controleDuMagasin(dossier, vignettesDe(dep.communes, source, dep.env)) };
}
/** Ce que rend une exécution : `code`, celui d'un refus qui n'est pas 1 (D119) ; `issue` et `donnees`, ceux de la ligne de sortie (D32). */
type Sortie = Resultat & { code?: number; issue?: Issue; donnees?: unknown };
/** L'argument des deux commandes d'approbation et de `vue` : le nom d'une préparation (PR07b-D38). */
const NOM = { nom: 'préparation', forme: formeDuNom };
/**
 * D167, D170 : `verifier` ouvre le rythme de ses alertes qui durent (`rythme.json`) et le partage avec son client (vecteurs,
 * défauts) ; si le client ne se crée pas (vecteurs en écart, clé), l'alerte part au rythme, l'état d'avant reste, et
 * l'arrêt remonte tel quel. Les autres commandes ne s'y mettent pas : seule celle-ci se répète toutes les 10 minutes.
 */
async function executerVerifier(x: Execution): Promise<Sortie> {
  const ports = portsDe(x);
  const rythme = rythmeSur(x.dossier, ports.alertes, x.horloge());
  let ctx: Contexte;
  try {
    ctx = contexte(x, ports, rythme.port('client', true));
  } catch (e) {
    rythme.garder();
    try {
      await rythme.clore();
    } catch (f) {
      x.erreur(`[publieur] rythme.json non écrit (${(f as Error).message}) : ${(e as Error).message}`);
    }
    throw e;
  }
  return verifier({ ...ctx, url: x.conf.conf.url, rythme, ecrire: x.erreur });
}

/** Chaque commande livrée : le nom et la forme de son argument (aucun sans `argument`), ses options, toutes exigées, puis ses `facultatives` (PR07c-D19), son exécution (D102, D129). */
const COMMANDES: Readonly<Record<string, { argument?: { nom: string; forme: (v: string) => boolean }; options: readonly string[]; facultatives?: readonly string[]; executer: (x: Execution) => Promise<Sortie> | Sortie }>> = {
  preparer: {
    argument: { nom: 'mode', forme: (v) => /^(lot|premiere|migration|retour:(0|[1-9][0-9]*))$/.test(v) }, options: ['--source', '--sortie-chaine'],
    async executer(x) {
      const ctx = { ...contexte(x), contenu: x.conf.conf.contenu, sortieChaine: x.lu.options['--sortie-chaine'], env: x.dep.env, ecrire: x.erreur, communes: x.dep.communes ?? [], constructeur: x.dep.constructeur, vignettes: vignettesDe(x.dep.communes, x.source, x.dep.env) };
      return preparer(ctx, x.lu.argument);
    },
  },
  publier: {
    argument: { nom: 'approbationId', forme: (v) => FORMATS.envoi.test(v) }, options: ['--source'],
    async executer(x) {
      // `contexte` d'abord : des vecteurs en écart gardent leur code 3, avant toute lecture du registre.
      const ctx = contexte(x);
      // PR07bR-D2 (T-SECOURS, 23/11) : un lot approuvé dont le journal des épisodes a bougé ne part pas ; une reprise, si.
      const refus = refusDuSecours(x.dossier, x.lu.argument);
      if (refus !== undefined) return { fait: false, texte: refus };
      const fin = await publier(ctx, x.lu.argument);
      return { fait: fin.confirme, texte: fin.texte };
    },
  },
  // PR-07b-4 : le bouton de l'écran (T-PUBLIER), lancé par l'écoute avec le jeton dans l'environnement (D13, D14).
  'publier-ecran': {
    argument: NOM, options: ['--lot', '--arrivee', '--journal', '--resume', '--source'],
    async executer(x) {
      // T1-4 : la preuve et le nom se jugent avant `contexte` (qui rejoue les vecteurs et charge la clé) : « rien lu » (T-PREUVE P2).
      const refus = refusPreuveEcran(x.lu.argument, x.dep.env);
      if (refus !== undefined) return refus;
      const vue = { lot: x.lu.options['--lot'], arrivee: x.lu.options['--arrivee'], journal: Number(x.lu.options['--journal']), resume: x.lu.options['--resume'] };
      const f = await publierEcran({ ...contexte(x), actif: true, env: x.dep.env, ecrire: x.erreur }, x.lu.argument, vue);
      return { ...f, donnees: f.numero === undefined ? undefined : { numero: f.numero } };
    },
  },
  // PR-07b-4 : la commande de secours (D15), au terminal ; l'identifiant tiré par le client, comme `publier-ecran`.
  approuver: {
    argument: NOM, options: ['--source'],
    executer(x) {
      const terminal = x.dep.terminal ?? terminalDe(process.stdin, x.erreur);
      // T1-4 : la preuve et le nom avant `contexte` (les vecteurs, la clé), comme `publier-ecran` (T-PREUVE P5).
      const refus = refusDeLaPreuve(x.lu.argument, x.dep.env, terminal.estTerminal);
      if (refus !== undefined) return refus;
      const { client, ports } = contexte(x);
      return approuverEnSecours({ dossier: x.dossier, actif: true, source: x.source, horloge: x.horloge, nouvelId: () => client.nouvelId(), env: x.dep.env, terminal, alertes: ports.alertes }, x.lu.argument);
    },
  },
  verifier: { options: ['--source'], executer: executerVerifier },
  'retirer-episode': { argument: { nom: 'guid', forme: (v) => FORMATS.episode.test(v) }, options: ['--motif', '--source'], executer: (x) => retirer(x.dossier, x.source, x.lu.argument, x.lu.options['--motif'], x.horloge()) },
  'retablir-episode': { argument: { nom: 'guid', forme: (v) => FORMATS.episode.test(v) }, options: ['--source'], executer: (x) => retablir(x.dossier, x.source, x.lu.argument, x.horloge()) },
  // LE-0 : la forme d'un nom de blocage (§ 4.4.5), sans chemin ; LE-1 et LE-2 dans `lever`.
  lever: { argument: { nom: 'blocage', forme: (v) => /^(BLOQUE-[A-Z0-9][A-Z0-9-]*|RECUPERATION-EN-ATTENTE)$/.test(v) }, options: ['--source'], executer: (x) => lever(x.dossier, x.lu.argument, portsDe(x).alertes, portsDe(x).compteurs) },
  renvoyer: { options: ['--remise', '--empreinte', '--source'], executer: (x) => renvoyerRemise(contexte(x), x.lu.options['--empreinte']) },
  // D188 (07v-5b) : l'import lit les données de travail (`contenu`, l'état de la chaîne) et écrit par le port ; 07v-6b : l'écrivain Python (D226, D228).
  recuperer: {
    options: ['--source', '--sortie-chaine'],
    facultatives: ['--admettre-retour'],
    executer: (x) => recuperer({
      ...contexte(x),
      retourAdmis: lireRetourAdmis(x.lu.options['--admettre-retour'] ?? ''), // D19 : sa forme est jugée par `lire`
      travail: travailDeLaCommande({ dossier: x.dossier, contenu: x.conf.conf.contenu, source: x.source, sortieChaine: x.lu.options['--sortie-chaine'], communes: x.dep.communes ?? [], env: x.dep.env, ecrire: x.erreur }),
    }),
  },
  // PR-07b-5a : les lectures de l'écran (D29 : hors de `COMMANDES_DU_SITE`, donc de l'interrupteur ; sous le verrou comme toutes).
  ecran: { options: ['--source'], executer: (x) => ecran(x.dossier, x.source, x.erreur) },
  vue: { argument: NOM, options: ['--source'], executer: (x) => vue(x.dossier, x.lu.argument, x.source, x.horloge) },
  // PR-07b-7 : une lecture de l'écran, et l'alerte des connexions (D10) ; hors de l'interrupteur, comme `ecran`.
  historique: { argument: { nom: 'depuis', forme: (v) => /^(0|[1-9][0-9]*)$/.test(v) }, options: ['--source'], executer: (x) => historique(x.dossier, Number(x.lu.argument)) },
  signaler: { argument: { nom: 'cause', forme: estCause }, options: ['--source'], executer: (x) => signaler(portsDe(x).alertes, x.lu.argument as Cause) },
};
const FORMES: Readonly<Record<string, (v: string) => boolean>> = { '--remise': (v) => v === 'oui', '--admettre-retour': (v) => lireRetourAdmis(v) !== undefined, '--empreinte': (v) => /^[0-9a-f]{8}$/.test(v), '--source': (v) => FORMATS.source.test(v), '--motif': (v) => MOTIF.safeParse(v).success, '--sortie-chaine': isAbsolute,
  '--lot': (v) => SCHEMA_APPROBATION.shape.lotSha256.safeParse(v).success, '--arrivee': (v) => POINT.shape.empreinte.safeParse(v).success, '--journal': (v) => /^(0|[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)), '--resume': (v) => SCHEMA_APPROBATION.shape.resume.safeParse(v).success };


/** Les arguments jugés, ou la faute d'usage. */
function lire(args: readonly string[]): Lu | { faute: string } {
  const commande = args[0];
  if (commande === undefined) return { faute: 'une commande attendue' };
  const c = COMMANDES[commande];
  if (c === undefined) return { faute: `commande inconnue « ${commande} »` };
  const admises = [...c.options, ...(c.facultatives ?? [])];
  const options: Record<string, string> = {};
  const positionnels: string[] = [];
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      positionnels.push(...args.slice(i + 1));
      break;
    }
    if (!a.startsWith('--')) positionnels.push(a);
    else if (!admises.includes(a)) return { faute: `${commande} : option inconnue ${a} (un argument qui commence par -- se donne après --)` };
    else if (options[a] !== undefined) return { faute: `${commande} : ${a} donnée deux fois` };
    else if (DRAPEAUX.has(a)) options[a] = 'oui';
    else if (i + 1 >= args.length) return { faute: `${commande} : ${a} sans valeur` };
    else options[a] = args[(i += 1)];
  }
  if (c.argument === undefined) {
    if (positionnels.length > 0) return { faute: `${commande} : aucun argument attendu` };
  } else if (positionnels.length === 0) return { faute: `${commande} : un argument <${c.argument.nom}> attendu` };
  else if (positionnels.length > 1) return { faute: `${commande} : un seul argument attendu` };
  else if (!c.argument.forme(positionnels[0])) return { faute: `${commande} : <${c.argument.nom}> hors de sa forme` };
  for (const o of admises) {
    if (options[o] === undefined && c.options.includes(o)) return { faute: `${commande} : ${o} attendue` };
    if (options[o] !== undefined && !FORMES[o](options[o])) return { faute: `${commande} : ${o} hors de sa forme` };
  }
  return { commande, argument: positionnels[0] ?? '', options };
}

const fausses = (erreurs: ErreurVariable[]): string => `[publieur] variables fausses : ${erreurs.map((e) => e.variable).join(', ')}`;

/** Lance la commande `args` ; rend le code de sortie. */
export async function principal(args: readonly string[], dep: DependancesPrincipal): Promise<number> {
  const sortie = dep.sortie ?? ((l: string) => console.log(l));
  const erreur = dep.erreur ?? ((l: string) => console.error(l));
  const horloge = dep.horloge ?? Date.now;
  let dossierLu: string | undefined;
  // PR07b-D32 : sans la variable, chaque texte sur sa sortie d'avant ; sous `json`, une seule ligne, le texte dans `texte`.
  // PR07bR-D5 (23/11, C-3, D-2) : `texteLigne`, la phrase de la ligne quand le terminal garde un autre texte (le JSON de `preparer`).
  const finir = (code: number, texte: string, o: { issue?: Issue; versErreur?: boolean; donnees?: unknown; texteLigne?: string } = {}): number => {
    if (dep.env.RECO_PUBLICATION_SORTIE !== 'json') (o.versErreur ? erreur : sortie)(texte);
    else {
      // PR-07b-3, revue 1, T1-1 : une ligne qui ne se juge pas (un code sans issue, le 4 de `recuperer`) ne change ni le code
      // de sortie ni la télémétrie ; elle se dit sur la sortie d'erreur, et l'écoute rend 500 `fils` (E9).
      try {
        sortie(ligneDe({ commande: args[0] ?? '', code, issue: o.issue, texte: o.texteLigne ?? texte, apres: dossierLu === undefined ? undefined : etatApres(dossierLu), donnees: o.donnees }));
      } catch (e) {
        erreur(`[publieur] aucune ligne de sortie pour le code ${code} (${(e as Error).name}) : le code de sortie reste ${code}`);
      }
    }
    return code;
  };
  const conf = lireConfiguration(dep.env, erreur);
  const duSite = (COMMANDES_DU_SITE as readonly string[]).includes(args[0]);
  if (duSite && conf.statut === 'coupee') return finir(0, `[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : ${args[0]} ne fait rien`, { issue: 'coupee' });
  const lu = lire(args);
  if ('faute' in lu) return finir(2, `[publieur] ${lu.faute} ; ${USAGE}`, { issue: 'usage', versErreur: true });
  const source = lu.options['--source'];
  const lecture = duSite ? conf : conf.locale;
  if (lecture.statut === 'erreur') return finir(2, fausses(lecture.erreurs), { versErreur: true });
  const { dossier, verrou } = conf.statut === 'active' && duSite ? conf.conf : (conf.locale as Extract<typeof conf.locale, { statut: 'lue' }>).locale;
  dossierLu = dossier;
  if (!verrou) return finir(2, '[publieur] RECO_PUBLICATION_VERROU ne vaut pas 1 : le lanceur n’a pas pris le verrou de publication/ (D4) ; rien n’est écrit', { versErreur: true });
  const salon = salonMatrix(dep.env, dep.fetch, erreur);
  const debut = horloge();
  let code: number | undefined;
  try {
    // `conf` n'est active que pour une commande du site : une coupée est sortie plus haut (D57), et les autres ne la lisent pas.
    const r = await COMMANDES[lu.commande].executer({ lu, source, dossier, conf: conf as Execution['conf'], dep, erreur, horloge, salon: salon.envoyer });
    code = r.fait ? 0 : (r.code ?? 1);
    // `preparer` écrit déjà son résumé ou son refus en JSON (D32 : `donnees`) ; `publier-ecran` rend son issue et son numéro.
    if (lu.commande !== 'preparer') return finir(code, r.texte, { issue: r.issue, donnees: r.donnees });
    const resume = JSON.parse(r.texte) as { preparation?: string; refus?: string };
    return finir(code, r.texte, { issue: r.issue, donnees: resume, texteLigne: resume.refus ?? `préparation ${resume.preparation} faite` }); // T-LIGNE-PREPARER, P1 à P3
  } catch (e) {
    code = e instanceof ErreurVecteurs ? 3 : e instanceof ErreurCle ? 2 : e instanceof EnvoiImpossible || e instanceof ErreurDossier || e instanceof Refus ? 1 : undefined;
    if (code === undefined) throw e;
    return finir(code, `[publieur] ${(e as Error).message}`, { versErreur: true });
  } finally {
    // R-10 (D171) : la fin se lit avant l'attente du salon, qui n'est pas du travail de la commande (`dureeMs` sert d'estimation).
    const fin = horloge();
    // D20 (ALERT-1) : chaque envoi au salon est attendu, et aucun ne change le code de sortie.
    await salon.fini();
    const etape = ETAPE_DE[lu.commande];
    if (etape !== undefined) noterTelemetrie(dossier, { etape, source, debut, fin, code }, erreur);
  }
}
