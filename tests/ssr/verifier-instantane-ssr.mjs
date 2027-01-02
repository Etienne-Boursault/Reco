#!/usr/bin/env node
/**
 * BOUT-1, le bout en bout de PR-04 (plan PR-04 § 7.4, PR04-D21, PR04-D37) :
 * « en local, une publication change les pages sans redémarrage, et aucune
 * réponse ne mélange deux états » (`05` § 4, PR-04).
 *
 *   ( set -a; . ~/.reco-v2-bdd-test.env; set +a
 *     SITE_URL=<adresse> npx -y -p node@24.11.1 -- node tests/ssr/verifier-instantane-ssr.mjs )
 *
 * Dans l'ordre :
 * 0. les copies `bout1-*` restées d'un passage tué sont retirées (revue 1, M1),
 *    seulement si leur passage est fini : le pid écrit dans `bout1.pid` est mort,
 *    ou, sans pid, le dossier a plus de 3 h (tour 2) ;
 * 1. la base de test démarrée (`scripts/bdd-test.sh demarrer`) ;
 * 2. une copie de travail à part (`copieDeTravail.mjs`, PR05-D23 : `git
 *    worktree add --detach` au commit courant, `node_modules` de liens vers les
 *    entrées de celui du dépôt, sans ses caches, PR04-D91), construite avec les
 *    routes de test (`RECO_TEST_ROUTES=1`) sur un environnement en liste
 *    blanche (F3) ;
 * 3. une base `reco_test_<hex>`, migrée et vide (depuis PR-07-3b, PR07-D29) ;
 * 4. le `server.mjs` de la copie lancé en processus enfant, sous le Node qui
 *    joue ce script, avec un environnement construit de zéro (aucune variable
 *    du poste n'y passe, ni Matrix, ni `RECO_BDD_TEST_*`), qui déclare la clé
 *    de test du script (`RECO_PUBLICATION_CLES`, `RECO_PUBLICATION_REMISE`) ;
 *    le script attend que `/.well-known/reco-publication` dise `vide` (les
 *    migrations faites, H17), puis publie n (la fixture de
 *    `tests/catalog/lignesFixture.ts`) par `POST /api/_publication/complet`,
 *    un renvoi `premiere` scellé et approuvé : n porte le numéro 1 ;
 * 5. `/__tests/instantane` rend n, et `/un/episode/e5/` répond 404 (PR05-D19),
 *    même avec un fichier de n posé à ce chemin dans le dossier client
 *    (PR05-D57) ; une n+1 publiée par `POST /api/_publication/lot` ; des requêtes
 *    lancées en continu, 200 au moins, jusqu'à voir n+1 : chacune ne voit
 *    qu'un seul couple (numéro, empreinte) et les comptes de ce couple ; une
 *    panne de la pose arrête tout, et le nettoyage suit (M1) ; puis
 *    `/un/episode/e5/` répond 200, la page de l'épisode de la n+1, jamais le
 *    fichier posé ; sous n puis sous n+1, `generatedAt` de `/search.json` égale
 *    le `mis_a_jour` relu dans la base après chaque publication, et ce
 *    `mis_a_jour` tombe entre l'heure lue avant l'envoi et celle lue après la
 *    réponse (INST-E1, PR06-D2 ; H17 : la route le date, le script ne le pose
 *    plus ; revue de PR-07-3b, R-2), et le
 *    registre servi sous n passe le validateur Python (PR06-D11, D45) ; depuis
 *    PR-06b (CACHE-E, plan PR-06 § 6.4, PR06-D25), l'accueil porte
 *    `data-publication` = pn, `/search.json?p=pn` sert n (immutable, sans e5)
 *    sous n puis sous n+1, `?p=p(n+1)` sert e5 ; sous n+1, COPIE-B relève
 *    `/search.json`, `/stats/`, `/stats.json`, `/sitemap-index.xml` et
 *    `/sitemap-0.xml` (PR07-D29, D114) ;
 * 6. n+2 et n+3 posées dans la base et vues (`publicationsSuivantes`), sans
 *    redémarrage depuis n+1 : `?p=pn` répond 410 `no-store` qui nomme p(n+3),
 *    sans attendre 15 min (CACHE-E2 : ce sont les deux publications qui ont
 *    retiré n, PR06-D78), et `?p=p(n+3)` est servi immutable ;
 * 7. COPIE-B (PR07-D29, D115) : le serveur arrêté puis relancé sur le même
 *    dossier de données, la base désignée par un port libre de 127.0.0.1 : il
 *    sert la copie, toujours n+1, que n+2 et n+3 n'ont pas écrite
 *    (`instantane-base.md`, ligne 28 : base injoignable, copie intègre, témoin
 *    lu, à jour), et les cinq corps doivent être identiques octet pour octet à
 *    ceux relevés sous n+1 (`corpsDifferents`, sans normalisation) ;
 * 8. le nettoyage, dans l'ordre inverse de la pose, même en échec ou
 *    interrompu : chaque enfant arrêté, le pool fermé et la base `reco_test_<hex>`
 *    supprimée, les liens du `node_modules` de la copie défaits puis la copie
 *    retirée, la base de test arrêtée, le dossier temporaire supprimé. Un code
 *    non nul d'une commande de nettoyage est journalisé (F5).
 *
 * PR04-D90 (16/11) : la n+1 doit être vue en moins de 5 s, et le délai est
 * imprimé. « Deux processus se rejoignent en 2 s » est prouvé par LEC-4, sur
 * l'horloge simulée (PR04-D74) ; ici, la machine est chargée par le build qui
 * précède, et la marge de F15 s'applique. `BOUT1_MUTATION` (un correctif,
 * depuis la racine du dépôt) ne sert qu'à voir ce contrôle rouge (F6) ;
 * `avant-fusion` la retire. Le correctif `copie-v1` de PR-07-3b (la copie
 * écrite sans `publieLe`, plan PR-07 § 4.3.5) rend COPIE-B rouge ; le
 * correctif `precedent-garde` (le précédent n'est jamais remplacé), CACHE-E2 ;
 * le correctif `date-decalee` (la route date d'un jour plus tôt), INST-E1.
 *
 * Code de sortie : 0 tout est vu, 1 échec, 2 préalable absent (variables).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { pDe } from '../../src/server/catalogue/publication.mjs';
import { avecConnexion, depuisHorodatage, ouvrirBase } from '../../src/server/bdd/connexion.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { nodePourSh } from '../aides/nodePourSh.mjs';
import { creerBaseDeTest } from '../bdd/base.ts';
import { citationL, episodeL, lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';
import {
  cheminMutation, cleDeTest, corpsDifferents, corpsLot, corpsPremiere, creerNettoyages, echangeEnContinu, ecrirePid, environnementBuild, estFini,
  interroger as interrogerRoute, jugerCacheE, MARQUEUR, nomsInterdits, publicationsSuivantes, requeteScellee, retirerCopiesRestees, validerRegistre,
  verdictN1,
} from './bout1Aides.mjs';
import { preparer, retirer } from './copieDeTravail.mjs';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const COLLECTIONS = ['sources', 'episodes', 'recos', 'items', 'mentions'];
const REQUETES_MIN = 200;
const DELAI_MAX = 5_000;
const BORNE_ECHANGE = 60_000;
/** Le `mis_a_jour` posé avec n+2 et n+3, que le script pose dans la base (CACHE-E ; la date n'y est pas jugée). */
const PUBLIE_SUIVANTES = new Date('2026-11-18T03:20:00.456Z');
/** COPIE-B : les corps qui portent l'instant de la publication et la publication servie (PR07-D29, PR07-D114). */
const ADRESSES_COPIE_B = ['/search.json', '/stats/', '/stats.json', '/sitemap-index.xml', '/sitemap-0.xml'];

const journal = (m) => console.log(`[BOUT-1] ${m}`);
const secondes = (t0) => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
const attendre = (ms) => new Promise((fini) => setTimeout(fini, ms));

/** Une commande menée à son terme ; rend son code, sa sortie et son erreur de lancement. */
function lancer(commande, args, options) {
  const r = spawnSync(commande, args, { encoding: 'utf8', ...options });
  return { code: r.status ?? 1, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}`, erreur: r.error };
}
/** F5 : ce qu'une commande ratée a dit, erreur de lancement comprise. */
const raison = (r, n = 400) => `${r.erreur ? `${r.erreur.message} ; ` : ''}${r.sortie.slice(-n)}`;
/** F5 : une commande de nettoyage ratée est journalisée, sans arrêter les suivantes. */
function nettoyerPar(nom, r) {
  if (r.code !== 0) console.error(`[BOUT-1] nettoyage : ${nom} rend ${r.code} (${raison(r, 200)})`);
}

function portLibre() {
  return new Promise((ok, ko) => {
    const s = createServer();
    s.once('error', ko);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

/** `generatedAt` de `/search.json`, ou la raison de son absence. */
async function dateDeRecherche(port) {
  const r = await fetch(`http://127.0.0.1:${port}/search.json`);
  return r.status === 200 ? (await r.json()).generatedAt : `statut ${r.status}`;
}

/** La réponse de `/.well-known/reco-publication` : `{ numero, empreinte, buildId, … }`. */
const publicationServie = async (port) => (await fetch(`http://127.0.0.1:${port}/.well-known/reco-publication`)).json();
/** `/search.json` sous le `p` de `pub` (CACHE-E), lu par `jugerCacheE`. */
async function rechercheSous(port, pub) {
  const r = await fetch(`http://127.0.0.1:${port}/search.json?p=${pDe(pub, pub.buildId)}`);
  return { statut: r.status, cache: r.headers.get('cache-control'), corps: Buffer.from(await r.arrayBuffer()) };
}
/** Le numéro servi, attendu jusqu'à 10 s (la seconde du service, et la marge de F15). */
async function attendreNumero(port, numero) {
  const t0 = Date.now();
  let vu;
  while (Date.now() - t0 < 10_000) {
    vu = (await publicationServie(port)).numero;
    if (vu === numero) break;
    await attendre(250);
  }
  return vu;
}

/** Les deux publications : n, la fixture ; n+1, un épisode, une œuvre et une citation de plus ; chacune avec le corps qui la publie (H17 : n au numéro 1). */
function publications() {
  const n = lignes();
  const plus = lignes({
    episodes: [...n.episodes, episodeL('e5')], oeuvres: [...n.oeuvres, oeuvreL('e')], citations: [...n.citations, citationL('c5', 'e', 'e5')],
  });
  const comptes = (l) => ({ sources: l.sources.length, episodes: l.episodes.length, recos: l.citations.length, items: l.oeuvres.length, mentions: l.citations.length });
  const premiere = corpsPremiere(n, SRC);
  const lot = corpsLot(n, plus, premiere.apres, SRC);
  return [
    { numero: premiere.apres.numero, lignes: n, empreinte: empreinte(n), comptes: comptes(n), corps: premiere },
    { numero: lot.apres.numero, lignes: plus, empreinte: empreinte(plus), comptes: comptes(plus), corps: lot },
  ];
}

/**
 * Publie `corps` par la route, scellé par la clé du script ; lève si la réponse n'est pas l'application, sa copie écrite et l'instantané servi.
 * Rend l'heure lue avant l'envoi et après la réponse, qui bornent la date de la publication (INST-E1, R-2 de la revue de 07-3b).
 */
async function publier(port, corps, cle) {
  const r = requeteScellee(corps, cle);
  const avant = Date.now();
  const reponse = await fetch(`http://127.0.0.1:${port}${r.chemin}`, { method: 'POST', headers: r.entetes, body: r.corps, signal: AbortSignal.timeout(60_000) });
  const texte = await reponse.text();
  const apres = Date.now();
  let lu = {};
  try { lu = JSON.parse(texte); } catch { /* le texte brut est cité ci-dessous */ }
  if (reponse.status !== 200 || lu.resultat !== 'applique' || lu.copie !== 'ecrite' || lu.instantane !== 'servi') {
    throw new Error(`la publication n° ${corps.apres.numero} par ${r.chemin} : ${reponse.status} ${texte.slice(0, 300)}`);
  }
  journal(`n° ${corps.apres.numero} publiée par ${r.chemin} (${corps.type}${corps.motif ? ` ${corps.motif}` : ''}) : copie écrite, instantané servi`);
  return { avant, apres };
}

/** INST-E1 : `generatedAt` égale le `mis_a_jour` relu, et celui-ci tombe pendant la publication (R-2) ; rend la raison d'un écart, ou `null`. */
function jugerDate(generatedAt, publie, { avant, apres }) {
  if (generatedAt !== publie) return `attendu ${publie}, le mis_a_jour de la base`;
  const t = Date.parse(publie);
  return avant <= t && t <= apres ? null : `${publie} hors de la publication, faite de ${new Date(avant).toISOString()} à ${new Date(apres).toISOString()}`;
}

/** `mis_a_jour` de la ligne d'état, relu dans la base et en ISO (INST-E1, H17 : la route le date). */
async function dateDeLaBase(base) {
  const [e] = await avecConnexion(base, (s) => s.requete('SELECT mis_a_jour FROM publication_etat WHERE source_id = ?', [SRC]));
  return depuisHorodatage(e?.mis_a_jour) ?? `illisible (${String(e?.mis_a_jour)})`;
}

/** Attend jusqu'à 30 s que `/.well-known/reco-publication` vérifie `accepte` ; rend la dernière réponse lue, ou la raison de son absence. */
async function attendrePublication(port, accepte) {
  const t0 = Date.now();
  let vu = { faute: 'aucune réponse' };
  while (Date.now() - t0 < 30_000) {
    vu = await publicationServie(port).catch((e) => ({ faute: e.message }));
    if (accepte(vu)) return vu;
    await attendre(250);
  }
  return vu;
}

/** COPIE-B : les cinq corps relevés, statut et octets. */
async function releverCorps(port) {
  const releve = {};
  for (const adresse of ADRESSES_COPIE_B) {
    const r = await fetch(`http://127.0.0.1:${port}${adresse}`, { signal: AbortSignal.timeout(10_000) });
    releve[adresse] = { statut: r.status, corps: Buffer.from(await r.arrayBuffer()) };
  }
  return releve;
}

/** Une réponse de la route, jugée (`bout1Aides.mjs`), coupée au bout de 10 s (tour 2, point 4). */
const interroger = (url, attendus) => interrogerRoute(url, attendus, { collections: COLLECTIONS });

async function principal(nettoyages) {
  const manquantes = ['RECO_BDD_TEST_HOTE', 'RECO_BDD_TEST_PORT', 'RECO_BDD_TEST_UTILISATEUR', 'RECO_BDD_TEST_MOT_DE_PASSE', 'SITE_URL']
    .filter((v) => (process.env[v] ?? '') === '');
  if (manquantes.length > 0) {
    console.error(`[BOUT-1] variables absentes : ${manquantes.join(', ')} (voir l'en-tête du script)`);
    return 2;
  }
  const t0 = Date.now();
  for (const d of retirerCopiesRestees(RACINE, tmpdir(), lancer)) journal(`copie restée d'un passage tué, retirée : ${d}`);
  const temporaire = mkdtempSync(join(tmpdir(), 'bout1-'));
  ecrirePid(temporaire);
  nettoyages.poser(() => rmSync(temporaire, { recursive: true, force: true }));
  const shEnv = { ...process.env, PATH: `${nodePourSh(temporaire)}${delimiter}${process.env.PATH ?? ''}` };

  // 1. La base de test.
  nettoyages.poser(() => nettoyerPar('bdd-test.sh arreter', lancer('sh', ['scripts/bdd-test.sh', 'arreter'], { cwd: RACINE, env: shEnv })));
  const demarrage = lancer('sh', ['scripts/bdd-test.sh', 'demarrer'], { cwd: RACINE, env: shEnv });
  if (demarrage.code !== 0) throw new Error(`la base de test ne démarre pas : ${raison(demarrage)}`);
  journal(`base de test démarrée (${secondes(t0)})`);

  // 2. La copie de travail, à part.
  const mutation = process.env.BOUT1_MUTATION ?? '';
  const { dossier, copie } = preparer();
  nettoyages.poser(() => retirer(dossier));
  const commit = lancer('git', ['rev-parse', 'HEAD'], { cwd: copie }).sortie.trim();
  if (mutation !== '') {
    const correctif = cheminMutation(RACINE, mutation);
    const m = lancer('git', ['apply', correctif], { cwd: copie });
    if (m.code !== 0) throw new Error(`mutation non appliquée : ${raison(m)}`);
    journal(`mutation appliquée à la copie : ${correctif}`);
  }
  const t1 = Date.now();
  const envBuild = environnementBuild(process.env, { RECO_TEST_ROUTES: '1' });
  // F3 : vérifié avant le build, par les noms seuls.
  const interdits = nomsInterdits(envBuild);
  if (interdits.length > 0) throw new Error(`l'environnement du build porte ${interdits.join(', ')}`);
  const build = lancer(process.execPath, [join(copie, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], { cwd: copie, env: envBuild, maxBuffer: 64 * 1024 * 1024 });
  if (build.code !== 0 || !existsSync(join(copie, 'dist', 'server', 'entry.mjs'))) throw new Error(`le build de la copie échoue : ${raison(build, 1500)}`);
  journal(`copie ${commit.slice(0, 8)} construite en ${secondes(t1)}`);
  // PR05-D57 : un fichier de n au chemin de la page de l'épisode e5 ; le serveur de la V2 ne doit jamais le servir.
  const pose = join(copie, 'dist', 'client', 'un', 'episode', 'e5', 'index.html');
  mkdirSync(join(pose, '..'), { recursive: true });
  writeFileSync(pose, `<!doctype html><title>page de n</title>${MARQUEUR}`);
  nettoyages.poser(() => rmSync(join(copie, 'dist', 'client', 'un'), { recursive: true, force: true }));

  // 3. La base, migrée et vide : la publication n passe par la route (PR07-D29, H17).
  const bt = await creerBaseDeTest(process.env);
  const base = ouvrirBase(bt.config);
  nettoyages.poser(async () => {
    await base.fermer();
    await bt.supprimer();
  });
  const [n, n1] = publications();
  await migrer(base, MIGRATIONS, SRC);

  // 4. Le serveur de la copie, avec un environnement de zéro ; COPIE-B le relance une fois, sans base, sur le même dossier de données.
  const cle = cleDeTest();
  const lancerServeur = async (plus = {}) => {
    const p = await portLibre();
    const env = {
      PATH: process.env.PATH ?? '', ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT ?? 'C:\\Windows' } : {}),
      PORT: String(p), HOST: '127.0.0.1', RECO_CATALOGUE_SOURCE: 'base', RECO_SOURCES: SRC,
      RECO_BDD_HOTE: bt.config.hote, RECO_BDD_PORT: String(bt.config.port), RECO_BDD_NOM: bt.nom,
      RECO_BDD_UTILISATEUR: bt.config.utilisateur, RECO_BDD_MOT_DE_PASSE: bt.config.motDePasse,
      RECO_DONNEES_DIR: join(temporaire, 'donnees'), RECO_PUBLICATION_CLES: cle.variable, RECO_PUBLICATION_REMISE: cle.nom,
      ...plus,
    };
    const enfant = spawn(process.execPath, ['server.mjs'], { cwd: copie, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const s = { port: p, enfant, sortie: '' };
    enfant.stdout.on('data', (d) => { s.sortie += d; });
    enfant.stderr.on('data', (d) => { s.sortie += d; });
    s.arreter = () => new Promise((fini) => {
      if (estFini(enfant)) return fini();
      enfant.once('exit', fini);
      enfant.kill();
    });
    nettoyages.poser(s.arreter);
    return s;
  };
  let serveur = await lancerServeur();
  const { port } = serveur;
  const t2 = Date.now();
  const vide = await attendrePublication(port, (p) => p.etat === 'vide');
  if (vide.etat !== 'vide') throw new Error(`le serveur ne dit pas « vide » en 30 s : ${JSON.stringify(vide)} ; journal : ${serveur.sortie.slice(-800)}`);
  journal(`serveur prêt, base vide et migrée (${secondes(t2)})`);
  const bornesN = await publier(port, n.corps, cle);
  const route = `http://127.0.0.1:${port}/__tests/instantane`;
  const premiere = await interroger(route, [n]).catch((e) => ({ faute: e.message }));
  if (premiere?.numero !== n.numero) throw new Error(`le serveur ne sert pas n après sa publication : ${premiere?.faute} ; journal : ${serveur.sortie.slice(-800)}`);
  journal(`n = ${n.numero} servi (${secondes(t2)})`);
  // D19 : la page de l'épisode e5 n'existe pas sous n.
  const page = `http://127.0.0.1:${port}/un/episode/e5/`;
  const avant = await fetch(page);
  const texteAvant = await avant.text();
  if (avant.status !== 404 || texteAvant.includes(MARQUEUR)) throw new Error(`/un/episode/e5/ sous n : ${avant.status}${texteAvant.includes(MARQUEUR) ? ', le fichier posé servi' : ''}`);
  // Les adresses piégées à travers le serveur construit (PR sans données, 31/12/2026 : la parité les jouait) : un refus pour chaque famille de pages, jamais une panne. Un « % » seul n'est pas un encodage valide : Astro 7.5.8 le refuse par un 400 avant de chercher la page (404 jusqu'à 7.5.3) ; les autres, bien encodées, sont des pages absentes, 404.
  const familles = [(p) => `/${p}/`, (p) => `/un/oeuvre/${p}/`, (p) => `/un/episode/${p}/`, (p) => `/un/invite/${p}/`, (p) => `/un/report/${p}/`, (p) => `/un/${p}/`, (p) => `/og/un/oeuvre/${p}.png`];
  const piegees = [];
  for (const famille of familles) {
    for (const [p, attendu] of [['%', 400], ['%2e%2e%2fx', 404], ['%00', 404], ['x'.repeat(10_000), 404]]) {
      const { status } = await fetch(`http://127.0.0.1:${port}${famille(p)}`, { redirect: 'manual' });
      if (status !== attendu) piegees.push(`${famille(p).slice(0, 40)} : ${status} au lieu de ${attendu}`);
    }
  }
  if (piegees.length > 0) throw new Error(`adresses piégées, refus inattendu : ${piegees.join(' ; ')}`);
  // INST-E1 et le registre sous n (PR06-D2, D11) : la date de la publication, que le validateur Python accepte.
  const publieN = await dateDeLaBase(base);
  const dateN = await dateDeRecherche(port);
  const reponseRegistre = await fetch(`http://127.0.0.1:${port}/.well-known/reco-registry.json`);
  writeFileSync(join(temporaire, 'registre.json'), Buffer.from(await reponseRegistre.arrayBuffer()));
  const registre = reponseRegistre.status === 200 ? validerRegistre(join(temporaire, 'registre.json'), { script: join(copie, 'tests', 'meta', 'valider_registre.py') }) : { ok: false, motif: `statut ${reponseRegistre.status}` };
  const ecartN = jugerDate(dateN, publieN, bornesN);
  journal(`sous n : generatedAt ${dateN}${ecartN === null ? '' : ` (ÉCHEC : ${ecartN})`} ; registre : ${registre.motif}`);
  // CACHE-E (PR06-D25) : sous n, l'accueil porte data-publication = pn, et /search.json?p=pn est servi immutable, sans e5.
  const pubN = await publicationServie(port);
  const accueil = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  const cacheE = [['accueil data-publication', accueil.includes(` data-publication="${pDe(pubN, pubN.buildId)}"`) ? null : 'absent ou d’une autre valeur']];
  cacheE.push(['?p=pn sous n', jugerCacheE(await rechercheSous(port, pubN), { publication: pubN, avecE5: false })]);

  // 5. Des requêtes en continu, puis la n+1 publiée par la route pendant qu'elles partent ; une panne de la publication relance son erreur (M1).
  let bornesN1;
  const { lancees, vus, fautes, premier } = await echangeEnContinu({
    interroger: () => interroger(route, [n, n1]),
    poser: async () => {
      await attendre(300);
      bornesN1 = await publier(port, n1.corps, cle);
    },
    attendre, maintenant: Date.now, numeros: [n.numero, n1.numero], min: REQUETES_MIN, delaiMax: DELAI_MAX, borne: BORNE_ECHANGE,
  });
  journal(`${lancees} requêtes : ${vus[n.numero]} sur n, ${vus[n1.numero]} sur n+1, ${fautes.length} en faute`);
  for (const f of fautes.slice(0, 5)) journal(`ÉCHEC ${f}`);
  const verdict = verdictN1(premier, DELAI_MAX);
  const vivant = !estFini(serveur.enfant);
  journal(`${verdict.ok ? '' : 'ÉCHEC '}${verdict.message} (le processus ${vivant ? 'tourne encore' : 'est mort'})`);
  if (!verdict.ok) journal(`journal du serveur : ${serveur.sortie.slice(-800)}`);
  // D19 : sous n+1, la page de l'épisode e5, rendue sur l'instantané, sans redémarrage ; jamais le fichier posé.
  const apres = await fetch(page);
  const texteApres = await apres.text();
  const pageVue = apres.status === 200 && texteApres.includes('Épisode e5') && !texteApres.includes(MARQUEUR);
  journal(`${pageVue ? '' : 'ÉCHEC '}/un/episode/e5/ sous n+1 : ${apres.status}${texteApres.includes(MARQUEUR) ? ', le fichier posé servi' : texteApres.includes('Épisode e5') ? ', « Épisode e5 »' : ', sans « Épisode e5 »'}`);
  const publieN1 = await dateDeLaBase(base);
  const dateN1 = await dateDeRecherche(port);
  const ecartN1 = jugerDate(dateN1, publieN1, bornesN1);
  journal(`sous n+1 : generatedAt ${dateN1}${ecartN1 === null ? '' : ` (ÉCHEC : ${ecartN1})`}`);
  const dates = ecartN === null && ecartN1 === null && publieN !== publieN1 && registre.ok;
  // CACHE-E (plan PR-06 § 6.4) : ?p=pn sert n tant qu'elle est gardée, sans e5.
  const pubN1 = await publicationServie(port);
  cacheE.push(['E1 ?p=pn sous n+1', jugerCacheE(await rechercheSous(port, pubN), { publication: pubN, avecE5: false })]);
  cacheE.push(['?p=p(n+1)', jugerCacheE(await rechercheSous(port, pubN1), { publication: pubN1, avecE5: true })]);

  // COPIE-B (PR07-D29) : les cinq corps de n+1 servie depuis la base, comparés à l'étape 7.
  const depuisBase = await releverCorps(port);

  // 6. n+2 et n+3 posées dans la base, sans redémarrage depuis n+1 : ce sont elles qui retirent n, d'où le 410 de ?p=pn (sans attendre 15 min, PR06-D78).
  for (const s of publicationsSuivantes({ numero: n1.numero, lignes: n1.lignes })) {
    await viderSource(base, SRC);
    await insererLignes(base, SRC, s.lignes);
    await poserEtat(base, SRC, { numero: s.numero, empreinte: s.empreinte, modele: 1 }, PUBLIE_SUIVANTES);
    if ((await attendreNumero(port, s.numero)) !== s.numero) cacheE.push([`n+${s.numero - n.numero} vue`, `le serveur ne sert pas ${s.numero} en 10 s`]);
  }
  const pubN3 = await publicationServie(port);
  cacheE.push(['E2 ?p=pn sous n+3', jugerCacheE(await rechercheSous(port, pubN), { courante: pubN3 })]);
  cacheE.push(['E3 ?p=p(n+3)', jugerCacheE(await rechercheSous(port, pubN3), { publication: pubN3, avecE5: true })]);

  // 7. COPIE-B (PR07-D115, après E2 : un redémarrage oublie le précédent) : relancé sans base, le serveur sert la copie, n+1, que n+2 et n+3 n'ont pas écrite ; les mêmes corps.
  const t3 = Date.now();
  await serveur.arreter();
  serveur = await lancerServeur({ RECO_BDD_HOTE: '127.0.0.1', RECO_BDD_PORT: String(await portLibre()) });
  const surCopie = await attendrePublication(serveur.port, (p) => p.numero === n1.numero && p.source === 'copie');
  const ecartsCopie = surCopie.source === 'copie' ? corpsDifferents(depuisBase, await releverCorps(serveur.port)) : [`la copie n’est pas servie en 30 s : ${JSON.stringify(surCopie)} ; journal : ${serveur.sortie.slice(-800)}`];
  for (const e of ecartsCopie) journal(`ÉCHEC COPIE-B ${e}`);
  journal(`${ecartsCopie.length === 0 ? '' : 'ÉCHEC '}COPIE-B : ${ADRESSES_COPIE_B.length} corps ${ecartsCopie.length === 0 ? 'identiques' : `relevés, ${ecartsCopie.length} écarts`} depuis la base et depuis la copie (${secondes(t3)}, un redémarrage)`);
  for (const [nom, raisonE] of cacheE) journal(`${raisonE === null ? '' : 'ÉCHEC '}CACHE-${nom}${raisonE === null ? '' : ` : ${raisonE}`}`);
  const ok = verdict.ok && fautes.length === 0 && vus[n.numero] > 0 && vivant && pageVue && dates && ecartsCopie.length === 0 && cacheE.every(([, r]) => r === null);
  journal(`${ok ? 'OK' : 'ÉCHEC'} en ${secondes(t0)} au total`);
  return ok ? 0 : 1;
}

/** Tour 2, point 3 : une ressource posée pendant le nettoyage est nettoyée aussitôt ; un signal attend le nettoyage en cours (F7). */
const nettoyages = creerNettoyages();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    console.error(`[BOUT-1] interrompu (${signal}) : nettoyage`);
    nettoyages.nettoyer().finally(() => process.exit(130));
  });
}
let code = 1;
try {
  code = await principal(nettoyages);
} catch (e) {
  console.error(`[BOUT-1] ÉCHEC ${e.message}`);
} finally {
  await nettoyages.nettoyer();
}
process.exitCode = code;
