/**
 * L'écoute du publieur (plan PR-07b § 1.3, § 3.5 T-ROUTES et § 3.7 T-ECOUTE ; `03` § 5) : la petite porte HTTP par
 * laquelle l'écran « Publier » de la relecture lance une commande du publieur, et rend sa ligne de sortie.
 *
 * Choix qui peuvent surprendre (PR-07b-3, 22/11) :
 * - `127.0.0.1` seulement : la relecture, sur la même machine, est le seul appelant ; rien d'autre ne l'atteint ;
 * - PR07b-D3 : `Authorization: Bearer <jeton>`, comparé par `timingSafeEqual` sur les SHA-256 des deux côtés (longueurs
 *   égales, quel que soit le jeton reçu) ; le temps constant s'assume sans test : aucune réponse ne le montre ; le jeton
 *   ne va jamais ni au journal, ni dans une réponse, ni dans l'argv (`lanceur.ts`) ;
 * - T-ECOUTE, dans l'ordre de la table : le jeton (401), la route (404, toute méthode autre que POST comprise), le corps
 *   (400 : plus de 16 Kio, pas du JSON, hors du `z.strictObject` de la route), l'interrupteur (503, PR07b-D29 : seules les
 *   commandes de `COMMANDES_DU_SITE` s'arrêtent), la file (409 `occupe`, sans attendre : une opération à la fois,
 *   PR07b-D16), puis le fils (PR07b-D2, D34 : 75 « verrou tenu » 503, la borne 504, `lancement` 500) ;
 * - PR07b-D32, E8 et E9 : le fils doit écrire une ligne, et une seule, conforme à `SCHEMA_SORTIE` (`sortie.ts`), de sa
 *   commande et de même code que lui ; sinon 500 `fils`, jamais une ligne choisie parmi plusieurs ; la ligne est rendue
 *   telle quelle, à l'octet ;
 * - PR07b-D33 : la source et la sortie de la chaîne sont celles de l'écoute, jamais un champ d'un corps ;
 * - PR07b-D26 : `demarrer` lit la configuration une fois ; « écran coupé » sort en 0, une configuration fausse en 2, un port
 *   qui ne s'ouvre pas en 1 (revue 1, T1-4) ; la borne, le verrou tenu et une erreur du serveur laissent une ligne (T1-4, T1-5).
 *
 * PR-07b-4 (23/11, T-ROUTES ; PR07b-D13, D17, D29) : `/publier` lance `publier-ecran`, borne 10 minutes ; le corps fermé
 * porte le nom de la préparation, son lot, son arrivée et le résumé ; le jeton va au fils par l'environnement seul
 * (`filsDe`) ; sous publication coupée, 503 `publication-coupee` (`publier-ecran` est dans `COMMANDES_DU_SITE`).
 *
 * PR-07b-5b (23/11, T-ROUTES, T-OUVERTURE ; PR07b-D24, D33, D35) : `/ecran` et `/actualiser` lancent plusieurs fils
 * (`faire`, `actualiser.ts`), chacun sous son `flock` ; la borne vaut pour la route entière (2 min, 15 min), lue sur
 * l'horloge injectée : chaque fils a le reste, et la borne passée, le suivant n'est pas lancé (`borne`) ; `/actualiser` a
 * pour commande `verifier`, la première, du site : E4 l'arrête sous publication coupée, et le compte rendu le dit (O1).
 *
 * PR-07b-7, tranche 7.1 (23/11, T-ROUTES ; PR07b-D10, D33, PR07v-D109) : `/historique { depuis }` lance `historique`, et
 * `/signaler { cause: "connexion" }` lance `signaler connexion`, hors de l'interrupteur, 2 minutes ; `/retour { numero }` lance
 * `preparer retour:<numero> --sortie-chaine <X>`, 15 minutes, du site (503 sous publication coupée) ; les numéros sont des
 * entiers sûrs ≥ 0 (`POINT`), jugés avant tout lancement.
 *
 * PR-07b-R1, tranche R1.1b-1 (23/11 ; plan PR-07b-R § 3.1, U7 bis ; constat C-1, L-6) : le corps de `/publier` porte `journal`,
 * obligatoire, un entier sûr ≥ 0 (`POINT`), passé au fils par `--journal`.
 *
 * PR-ATELIER, tranche D2a (25/11 ; ATELIER-D16, S-2) : hors Windows, l'écoute n'ouvre plus de port mais une socket Unix
 * (`conf.socket`), que le réseau de l'hôte ne voit pas ; le port ne sert plus que sous Windows (le poste). La socket est créée
 * en 0600 (umask `0o177` le temps de l'ouverture seul, remis aussitôt : aucun intervalle où elle serait plus ouverte).
 * Un chemin déjà pris : une socket que personne n'écoute (arrêt brutal) est remplacée ; une socket écoutée (EADDRINUSE), tout
 * autre fichier (ENOTSOCK) ou une socket qu'on ne peut pas sonder (EACCES) refuse, et rien n'est effacé. Le démarrage dit
 * « la socket Unix », jamais son chemin. Revue 1 de la partie D (25/11, T1-4) : une configuration sans port ni socket est
 * refusée (`ECONFIG`) avant tout `listen` ; la sonde (`net.connect`) s'injecte pour que son refus se joue sous root aussi.
 */
import { lstatSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { z } from 'astro/zod';
import { FORMATS } from '../lib/catalog/formes.ts';
import { POINT, SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import { actualiser, ecranEtVue, ouvertureCoupee } from './actualiser.ts';
import type { CompteRendu, LancerBorne, Sortie } from './actualiser.ts';
import { formeDuNom } from './approbations.ts';
import { COMMANDES_DU_SITE } from './configuration.ts';
import { lireConfigurationEcoute, memeJeton } from './configurationEcoute.ts';
import type { ConfigurationEcoute, DependancesDroits } from './configurationEcoute.ts';
import { filsDe, lancerFils } from './lanceur.ts';
import { MOTIF } from './retraits.ts';
import { SCHEMA_SORTIE } from './sortie.ts';

type Env = Readonly<Record<string, string | undefined>>;
/** Ce que reçoit `faire` : `lancer`, sous la borne de la route ; la sortie de la chaîne (D33) ; le compte rendu gardé. */
export interface Faire { lancer: LancerBorne; sortieChaine: string; le: string; memoire: { compteRendu: CompteRendu | null } }
/** Une route : sa commande, sa borne, le corps jugé qui donne ses arguments (`undefined` : hors schéma), et `faire` si elle lance plus d'un fils. */
export interface Route { commande: string; borneMs: number; args: (corps: unknown) => string[] | undefined; faire?: (args: string[], x: Faire) => Promise<Sortie> }
/** `routes` : celles de T-ROUTES, sauf dans les tests ; `horloge` : `Date.now`, sauf dans les tests (F15) ; `sonder` : `net.connect`, sauf dans les tests (la sonde de la socket restée). */
export interface DependancesEcoute { lancer: typeof lancerFils; env: Env; journal: (ligne: string) => void; routes?: Readonly<Record<string, Route>>; horloge?: () => number; sonder?: typeof connect }

/** Une route dont le corps est jugé par `corps` (un `z.strictObject`), puis changé en arguments par `args`. */
export const route = <S extends z.ZodType>(commande: string, borneMs: number, corps: S, args: (c: z.infer<S>) => string[]): Route => ({
  commande, borneMs, args: (x) => { const r = corps.safeParse(x); return r.success ? args(r.data) : undefined; },
});

const DEUX_MINUTES = 120_000;
const guid = z.string().regex(FORMATS.episode);
/** T1-9 (revue 1 de 07b-3) : un caractère NUL passerait au schéma, puis `spawn` le refuserait (500 `lancement` au lieu de 400 `corps`) ; aucun format du publieur ne refuse les caractères de contrôle. */
const SANS_NUL = /^[^\0]*$/;
/** T-ROUTES, les routes livrées en 07b-3, 07b-4 (`/publier`), 07b-5b (`/ecran`, `/actualiser`) et 07b-7 ; une route pas encore livrée n'existe pas (404). Les options d'abord, l'argument après `--` : un GUID peut commencer par `--` (PR07v-D103). */
export const ROUTES: Readonly<Record<string, Route>> = {
  '/lever': route('lever', DEUX_MINUTES, z.strictObject({ blocage: z.string().regex(SANS_NUL) }), (c) => ['--', c.blocage]),
  '/retirer-episode': route('retirer-episode', DEUX_MINUTES, z.strictObject({ guid, motif: MOTIF.regex(SANS_NUL) }), (c) => ['--motif', c.motif, '--', c.guid]),
  '/retablir-episode': route('retablir-episode', DEUX_MINUTES, z.strictObject({ guid }), (c) => ['--', c.guid]),
  // 07b-4 (PR07b-D13, D17) : ce qu'Étienne a vu ; le nom à sa forme (D38), le lot et l'arrivée en 64 hex, le résumé de l'approbation.
  '/publier': route('publier-ecran', 10 * 60_000, z.strictObject({
    preparation: z.string().refine(formeDuNom), lot: SCHEMA_APPROBATION.shape.lotSha256, arrivee: POINT.shape.empreinte, journal: POINT.shape.numero, resume: SCHEMA_APPROBATION.shape.resume.regex(SANS_NUL),
  }), (c) => ['--lot', c.lot, '--arrivee', c.arrivee, '--journal', String(c.journal), '--resume', c.resume, '--', c.preparation]),
  // 07b-5b (D35, D38) : la vue de la seule préparation nommée, le nom à sa forme ; plus le compte rendu de la dernière actualisation.
  '/ecran': { ...route('ecran', DEUX_MINUTES, z.strictObject({ vue: z.string().refine(formeDuNom).optional() }), (c) => (c.vue === undefined ? [] : [c.vue])), faire: (a, x) => ecranEtVue(x.lancer, a[0], x.memoire.compteRendu) },
  '/actualiser': {
    ...route('verifier', 15 * 60_000, z.strictObject({}), () => []),
    faire: async (_a, x) => ({ ligne: JSON.stringify((x.memoire.compteRendu = await actualiser(x.lancer, x.sortieChaine, x.le))) }),
  },
  // 07b-7 : une page de l'historique ; « Revenir à la n° n » (D109), sous la sortie de la chaîne de l'écoute (D33) ; l'alerte du frein (D10).
  '/historique': route('historique', DEUX_MINUTES, z.strictObject({ depuis: POINT.shape.numero }), (c) => ['--', String(c.depuis)]),
  '/retour': {
    ...route('preparer', 15 * 60_000, z.strictObject({ numero: POINT.shape.numero }), (c) => [`retour:${c.numero}`]),
    faire: (a, x) => x.lancer('preparer', ['--sortie-chaine', x.sortieChaine, '--', a[0]]),
  },
  '/signaler': route('signaler', DEUX_MINUTES, z.strictObject({ cause: z.literal('connexion') }), (c) => ['--', c.cause]),
};

const CORPS_MAX = 16 * 1024;
/** Chaque refus de l'écoute et son statut (T-ECOUTE) ; le corps est `{ "erreur": <nom> }` (fixture `ecoute/erreurs.json`). */
export const REFUS = { jeton: 401, route: 404, corps: 400, 'publication-coupee': 503, occupe: 409, verrou: 503, borne: 504, fils: 500, lancement: 500 } as const;

/** La ligne de sortie du fils, telle qu'il l'a écrite, si elle est seule, conforme, de sa commande et de son code (E8) ; sinon `undefined` (E9). */
function ligneDeSortie(stdout: string, commande: string, code: number | null): string | undefined {
  const m = /^([^\n]+)\n?$/.exec(stdout);
  if (m === null) return undefined;
  let lue: unknown;
  try {
    lue = JSON.parse(m[1]);
  } catch {
    return undefined; // pas du JSON : E9, dit au journal par l'appelant
  }
  const r = SCHEMA_SORTIE.safeParse(lue);
  return r.success && r.data.commande === commande && r.data.code === code ? m[1] : undefined;
}


/** Le corps, s'il tient en 16 Kio ; `undefined` au-delà (lu jusqu'au bout sans être gardé, pour que le client lise la réponse). */
async function lireCorps(req: IncomingMessage): Promise<string | undefined> {
  const morceaux: Buffer[] = [];
  let taille = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    taille += c.length;
    if (taille <= CORPS_MAX) morceaux.push(c);
  }
  return taille > CORPS_MAX ? undefined : Buffer.concat(morceaux).toString('utf8');
}

function repondre(res: ServerResponse, statut: number, corps: string): void {
  res.writeHead(statut, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(corps);
}
const refuser = (res: ServerResponse, nom: keyof typeof REFUS): void => repondre(res, REFUS[nom], JSON.stringify({ erreur: nom }));

/** S-2, SOC-4 : le chemin de la socket est libre ou ne tient qu'une socket que personne n'écoute (alors effacée) ; sinon l'erreur, et rien n'est effacé. */
async function preparerSocket(socket: string, sonder: typeof connect): Promise<void> {
  try {
    if (!lstatSync(socket).isSocket()) throw Object.assign(new Error('pas une socket'), { code: 'ENOTSOCK' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  await new Promise<void>((libre, rejeter) => {
    const sonde = sonder(socket);
    sonde.once('connect', () => { sonde.destroy(); rejeter(Object.assign(new Error('socket écoutée'), { code: 'EADDRINUSE' })); });
    sonde.once('error', (e: NodeJS.ErrnoException) => (e.code === 'ECONNREFUSED' ? libre() : rejeter(e)));
  });
  rmSync(socket, { force: true });
}

/** L'écoute sur la socket `conf.socket` (0600), ou sur `127.0.0.1:<conf.port>` ; rendue une fois à l'écoute. */
export async function ecouter(conf: ConfigurationEcoute, dep: DependancesEcoute): Promise<Server> {
  const { lancer, env, journal, routes = ROUTES, horloge = Date.now, sonder = connect } = dep;
  // T1-4 (revue 1, partie D) : sans port ni socket, `listen(undefined)` ouvrirait un port tiré au hasard, ce que S-2 ferme.
  if (conf.socket === undefined && conf.port === undefined) throw Object.assign(new Error('ni port ni socket'), { code: 'ECONFIG' });
  let occupe = false;
  const memoire: Faire['memoire'] = { compteRendu: null };

  /** Un fils : sa ligne de sortie (E8), ou le refus de l'écoute, dit au journal (E6, E7, E9, E10). */
  async function lancerUn(chemin: string, commande: string, args: string[], borneMs: number, routeMs: number): Promise<Sortie> {
    const fin = await lancer(filsDe(conf, commande, args, env), { borneMs, journal }).catch((e: NodeJS.ErrnoException) => ({ etat: 'lancement' as const, erreur: e.code ?? e.name }));
    if (fin.etat === 'lancement') {
      journal(`[ecoute] ${chemin} : le fils ne s’est pas lancé (${fin.erreur}) ; rien n’a tourné`);
      return { refus: 'lancement' };
    }
    if (fin.etat === 'borne') {
      journal(`[ecoute] ${chemin} : le fils a été tué par la borne de la route (${routeMs} ms ; il lui restait ${borneMs} ms)`);
      return { refus: 'borne' };
    }
    if (fin.etat === 'fini' && fin.code === 75) {
      journal(`[ecoute] ${chemin} : le verrou de la chaîne est tenu`);
      return { refus: 'verrou' };
    }
    const ligne = fin.etat === 'fini' ? ligneDeSortie(fin.stdout, commande, fin.code) : undefined;
    if (ligne !== undefined) return { ligne };
    journal(fin.etat === 'fini' ? `[ecoute] ${chemin} : la sortie du fils ne se lit pas (code ${fin.code}, ${Buffer.byteLength(fin.stdout)} octets)` : `[ecoute] ${chemin} : la sortie du fils dépasse 4 Mio`);
    return { refus: 'fils' };
  }

  /** Les fils de `faire`, sous la borne de toute la route (T-ROUTES) : chacun a le reste ; au-delà, aucun n'est lancé. */
  function sousBorne(chemin: string, borneMs: number): LancerBorne {
    const fin = horloge() + borneMs;
    return async (commande, args) => {
      const reste = Math.min(borneMs, fin - horloge()); // T1-8 (F15) : une heure qui recule n'allonge pas la borne
      if (reste > 0) return lancerUn(chemin, commande, args, reste, borneMs);
      journal(`[ecoute] ${chemin} : la borne de la route (${borneMs} ms) est passée ; ${commande} n’est pas lancée`);
      return { refus: 'borne' };
    };
  }

  async function traiter(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const recu = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (recu === null || !memeJeton(recu[1], conf.jeton)) return refuser(res, 'jeton');
    const chemin = String(req.url);
    const r = req.method === 'POST' && Object.hasOwn(routes, chemin) ? routes[chemin] : undefined;
    if (r === undefined) return refuser(res, 'route');
    const texte = await lireCorps(req);
    let corps: unknown;
    try {
      corps = texte === undefined ? undefined : JSON.parse(texte);
    } catch {
      corps = undefined; // pas du JSON : 400, comme un corps hors schéma
    }
    const args = corps === undefined ? undefined : r.args(corps);
    if (args === undefined) return refuser(res, 'corps');
    if (conf.publicationCoupee && (COMMANDES_DU_SITE as readonly string[]).includes(r.commande)) {
      if (chemin === '/actualiser') memoire.compteRendu = ouvertureCoupee(new Date(horloge()).toISOString()); // O1
      return refuser(res, 'publication-coupee');
    }
    if (occupe) return refuser(res, 'occupe');
    occupe = true;
    try {
      const le = new Date(horloge()).toISOString();
      const s = r.faire === undefined ? await lancerUn(chemin, r.commande, args, r.borneMs, r.borneMs)
        : await r.faire(args, { lancer: sousBorne(chemin, r.borneMs), sortieChaine: conf.sortieChaine, le, memoire });
      return 'ligne' in s ? repondre(res, 200, s.ligne) : refuser(res, s.refus);
    } finally {
      occupe = false;
    }
  }

  const serveur = createServer((req, res) => {
    traiter(req, res).catch((e: unknown) => {
      journal(`[ecoute] ${req.url} : la requête s’est interrompue (${(e as Error).message}) ; rien n’a été lancé`);
      res.destroy();
    });
  });
  if (conf.socket !== undefined) await preparerSocket(conf.socket, sonder);
  return new Promise((rendre, rejeter) => {
    serveur.once('error', rejeter);
    const ouverte = (): void => {
      // T1-4 : après le démarrage, une erreur du serveur se journalise ; elle ne tue pas l'écoute sans trace.
      serveur.off('error', rejeter);
      serveur.on('error', (e: NodeJS.ErrnoException) => journal(`[ecoute] erreur du serveur (${e.code ?? e.name})`));
      rendre(serveur);
    };
    if (conf.socket === undefined) {
      serveur.listen(conf.port, '127.0.0.1', ouverte);
      return;
    }
    const ancien = process.umask(0o177); // la socket naît en 0600 ; le bind est synchrone, l'umask est remis aussitôt
    try {
      serveur.listen(conf.socket, ouverte);
    } finally {
      process.umask(ancien);
    }
  });
}

/** Où l'écoute est ouverte, pour le journal : jamais le chemin de la socket. */
const cible = (conf: ConfigurationEcoute): string => (conf.socket === undefined ? `127.0.0.1:${conf.port}` : 'la socket Unix');

/** Le démarrage : 0 « écran coupé », 2 une configuration fausse (chaque variable nommée, jamais sa valeur), ou le serveur. */
export async function demarrer(env: Env, dep: { ecrire: (ligne: string) => void; ecouter?: typeof ecouter; droits?: DependancesDroits }): Promise<number | Server> {
  const { ecrire } = dep;
  const lecture = lireConfigurationEcoute(env, ecrire, dep.droits);
  if (lecture.statut === 'ecran-coupe') {
    ecrire('[ecoute] écran coupé (RECO_PUBLICATION_UI ne vaut pas 1) : rien n’écoute');
    return 0;
  }
  if (lecture.statut === 'erreur') {
    ecrire(`[ecoute] variables fausses : ${lecture.erreurs.map((e) => `${e.variable} (${e.motif})`).join(', ')}`);
    return 2;
  }
  let serveur: Server;
  try {
    serveur = await (dep.ecouter ?? ecouter)(lecture.conf, { env, journal: ecrire, lancer: lancerFils });
  } catch (e) {
    // T1-4 : un port pris (EADDRINUSE) ou refusé (EACCES) sort en 1, avec une ligne claire, sans trace brute.
    ecrire(`[ecoute] l’écoute n’a pas démarré sur ${cible(lecture.conf)} (${(e as NodeJS.ErrnoException).code ?? (e as Error).name})`);
    return 1;
  }
  ecrire(`[ecoute] à l’écoute sur ${cible(lecture.conf)}`);
  return serveur;
}
