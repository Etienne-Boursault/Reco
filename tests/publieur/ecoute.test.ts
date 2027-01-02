/**
 * L'écoute du publieur (plan PR-07b § 1.3, § 3.5 T-ROUTES, § 3.7 T-ECOUTE et § 5.3 ; PR07b-D2, D3, D26, D29, D33, D34) :
 * - ECOUTE-T : la table T-ECOUTE entière, E1 à E10, une ligne par cas, sur un lanceur double (il note la ligne du fils et
 *   sa borne, rend le résultat choisi, ou rejette comme une exception synchrone de `spawn`) ;
 * - ECOUTE-1 à ECOUTE-8 : le jeton, le corps, l'interrupteur, la file, l'adresse, le démarrage, le verrou, la ligne de
 *   sortie ; T-ROUTES : les routes de 07b-3, 07b-4 et 07b-7 (`/historique`, `/retour`, `/signaler` : tranche 7.1, 23/11),
 *   leur commande, leur borne et leur corps fermé.
 * Les serveurs écoutent sur le port 0 ; aucune attente réelle (F15) : la file se joue sur une promesse tenue par le test.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { demarrer, ecouter, route, ROUTES } from '../../src/publieur/ecoute.ts';
import type { DependancesEcoute } from '../../src/publieur/ecoute.ts';
import type { ConfigurationEcoute, DependancesDroits } from '../../src/publieur/configurationEcoute.ts';
import { lancerFils } from '../../src/publieur/lanceur.ts';
import type { Fils, ResultatFils } from '../../src/publieur/lanceur.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const CONF: ConfigurationEcoute = { port: 0, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false };
/** D16 : les démarrages par le port jouent la plateforme `win32`, la seule qui l'admette ; la socket est jouée par `ecouteSocket.test.ts`. */
const WIN: DependancesDroits = { plateforme: 'win32', stat: () => ({ mode: 0o100666 }) };
const LIGNE_FAIT = '{"v":1,"commande":"lever","code":0,"issue":"fait","texte":"BLOQUE-ECHECS-REMISE levé"}';
const fini = (code: number | null, stdout: string): ResultatFils => ({ etat: 'fini', code, signal: null, stdout });
/** La ligne de code 0 de la commande du fils (`fait`, ou `lu` pour une lecture), écrite en dur. */
const ligneDe0 = (fils: Fils): string => LIGNE_FAIT.replace('"lever"', JSON.stringify(fils.argv[11])).replace('"fait"', fils.argv[11] === 'historique' ? '"lu"' : '"fait"');

/** Tout ce que l'écoute a écrit au journal, dans tous les tests : le jeton n'y est jamais (fin du fichier). */
const JOURNAL: string[] = [];
const serveurs: Server[] = [];
afterEach(async () => {
  for (const s of serveurs.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});
afterAll(() => expect(JOURNAL.filter((l) => l.includes(JETON))).toEqual([]));

/** Un lanceur double : il note chaque fils et sa borne, et rend ce que `rendre` choisit. */
function double(rendre: (fils: Fils) => ResultatFils | Promise<ResultatFils> = () => fini(0, `${LIGNE_FAIT}\n`)) {
  const appels: { fils: Fils; borneMs: number }[] = [];
  const lancer: NonNullable<DependancesEcoute['lancer']> = async (fils, o) => {
    appels.push({ fils, borneMs: o.borneMs });
    o.journal('la sortie d’erreur du fils\n');
    return rendre(fils);
  };
  return { appels, lancer };
}

/** Une écoute sur le port 0, et `poster`, qui l'appelle (le bon jeton par défaut). */
async function ouvrir(dep: Partial<DependancesEcoute> = {}, conf: Partial<ConfigurationEcoute> = {}) {
  const journal: string[] = [];
  const s = await ecouter({ ...CONF, ...conf }, { env: { PATH: '/bin' }, journal: (l) => void journal.push(l) && void JOURNAL.push(l), lancer: double().lancer, ...dep });
  serveurs.push(s);
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const poster = async (chemin: string, corps: string, autorisation: string | null = `Bearer ${JETON}`, methode = 'POST') => {
    const r = await fetch(`${url}${chemin}`, { method: methode, body: methode === 'POST' ? corps : undefined, headers: autorisation === null ? {} : { authorization: autorisation } });
    return { statut: r.status, corps: await r.text() };
  };
  return { s, poster, journal };
}

const LEVER = '{"blocage":"BLOQUE-ECHECS-REMISE"}';
/** Un fichier du jeton, pour les démarrages qui lisent la configuration. */
function fichierJeton(): string {
  const f = join(mkdtempSync(join(tmpdir(), 'ecoute-jeton-')), 'jeton');
  writeFileSync(f, `${JETON}\n`, { encoding: 'utf8', mode: 0o600 }); // S-6 : l'écoute refuse, hors Windows, un jeton lisible par d'autres
  return f;
}
const erreur = (statut: number, nom: string) => ({ statut, corps: JSON.stringify({ erreur: nom }) });

describe('ECOUTE-T : la table T-ECOUTE, une ligne par cas', () => {
  const DU_SITE = { ...ROUTES, '/essai-du-site': route('verifier', 120_000, z.strictObject({}), () => []) };
  const cas: { n: string; rendre?: (f: Fils) => ResultatFils | Promise<ResultatFils>; requete: [string, string, string?]; conf?: Partial<ConfigurationEcoute>; lance: boolean; attendu: { statut: number; corps: string } }[] = [
    { n: 'E1 jeton faux', requete: ['/lever', LEVER, `Bearer ${JETON.slice(0, -1)}A`], lance: false, attendu: erreur(401, 'jeton') },
    { n: 'E2 route inconnue', requete: ['/inconnue', LEVER], lance: false, attendu: erreur(404, 'route') },
    { n: 'E3 corps hors schéma', requete: ['/lever', '{"blocage":1}'], lance: false, attendu: erreur(400, 'corps') },
    { n: 'E4 route du site, publication coupée', requete: ['/essai-du-site', '{}'], conf: { publicationCoupee: true }, lance: false, attendu: erreur(503, 'publication-coupee') },
    { n: 'E6 le fils sort en 75', rendre: () => fini(75, ''), requete: ['/lever', LEVER], lance: true, attendu: erreur(503, 'verrou') },
    { n: 'E7 le fils tué par sa borne', rendre: () => ({ etat: 'borne' }), requete: ['/lever', LEVER], lance: true, attendu: erreur(504, 'borne') },
    { n: 'E8 une ligne conforme, de même code', requete: ['/lever', LEVER], lance: true, attendu: { statut: 200, corps: LIGNE_FAIT } },
    { n: 'E9 la sortie au-delà de 4 Mio', rendre: () => ({ etat: 'sortie' }), requete: ['/lever', LEVER], lance: true, attendu: erreur(500, 'fils') },
    { n: 'E10 spawn échoue (ENOENT)', rendre: () => ({ etat: 'lancement', erreur: 'spawn flock ENOENT' }), requete: ['/lever', LEVER], lance: true, attendu: erreur(500, 'lancement') },
    { n: 'E10 spawn lève (exception synchrone)', rendre: () => Promise.reject(Object.assign(new TypeError('args[3] invalide'), { code: 'ERR_INVALID_ARG_VALUE' })), requete: ['/lever', LEVER], lance: true, attendu: erreur(500, 'lancement') },
  ];
  it.each(cas)('$n', async ({ rendre, requete, conf, lance, attendu }) => {
    const d = double(rendre);
    const { poster } = await ouvrir({ lancer: d.lancer, routes: DU_SITE }, conf);
    expect(await poster(...requete)).toEqual(attendu);
    expect(d.appels.length).toBe(lance ? 1 : 0);
  });

  it('E5 (ECOUTE-4) : une opération à la fois ; la seconde reçoit 409 occupe sans attendre, une troisième passe après la fin', async () => {
    let tenir: (r: ResultatFils) => void = () => {};
    let premiere = true;
    const d = double(() => (premiere ? ((premiere = false), new Promise<ResultatFils>((r) => (tenir = r))) : fini(0, `${LIGNE_FAIT}\n`)));
    const { poster } = await ouvrir({ lancer: d.lancer });
    const enCours = poster('/lever', LEVER);
    await expect.poll(() => d.appels.length, { timeout: 10_000 }).toBe(1);
    expect(await poster('/retablir-episode', '{"guid":"ep-1"}')).toEqual(erreur(409, 'occupe'));
    expect(d.appels.length).toBe(1);
    tenir(fini(0, `${LIGNE_FAIT}\n`));
    expect(await enCours).toEqual({ statut: 200, corps: LIGNE_FAIT });
    expect(await poster('/lever', LEVER)).toEqual({ statut: 200, corps: LIGNE_FAIT });
    expect(d.appels.length).toBe(2);
  });

  it('E9 et E10 disent au journal ce qui est arrivé ; la sortie d’erreur du fils y passe (le lanceur la donne au journal)', async () => {
    const illisible = await ouvrir({ lancer: double(() => fini(1, 'pas une ligne\n')).lancer });
    await illisible.poster('/lever', LEVER);
    expect(illisible.journal).toEqual(['la sortie d’erreur du fils\n', '[ecoute] /lever : la sortie du fils ne se lit pas (code 1, 14 octets)']);
    const rejet = await ouvrir({ lancer: double(() => Promise.reject(Object.assign(new TypeError('x'), { code: 'ERR_INVALID_ARG_VALUE' }))).lancer });
    await rejet.poster('/lever', LEVER);
    expect(rejet.journal.at(-1)).toBe('[ecoute] /lever : le fils ne s’est pas lancé (ERR_INVALID_ARG_VALUE) ; rien n’a tourné');
    const sansCode = await ouvrir({ lancer: double(() => Promise.reject(new RangeError('x'))).lancer });
    expect(await sansCode.poster('/lever', LEVER)).toEqual(erreur(500, 'lancement'));
    expect(sansCode.journal.at(-1)).toBe('[ecoute] /lever : le fils ne s’est pas lancé (RangeError) ; rien n’a tourné');
    const absent = await ouvrir({ lancer: double(() => ({ etat: 'lancement', erreur: 'spawn flock ENOENT' })).lancer });
    await absent.poster('/lever', LEVER);
    expect(absent.journal.at(-1)).toBe('[ecoute] /lever : le fils ne s’est pas lancé (spawn flock ENOENT) ; rien n’a tourné');
  });
});

describe('T1-5 : la borne et le verrou tenu laissent une ligne au journal, avec la route, sans le jeton', () => {
  it('504 : la route et la borne ; 503 : la route', async () => {
    const borne = await ouvrir({ lancer: double(() => ({ etat: 'borne' })).lancer });
    expect((await borne.poster('/lever', LEVER)).statut).toBe(504);
    expect(borne.journal.at(-1)).toBe('[ecoute] /lever : le fils a été tué par la borne de la route (120000 ms ; il lui restait 120000 ms)');
    const verrou = await ouvrir({ lancer: double(() => fini(75, '')).lancer });
    expect((await verrou.poster('/retablir-episode', '{"guid":"ep-1"}')).statut).toBe(503);
    expect(verrou.journal.at(-1)).toBe('[ecoute] /retablir-episode : le verrou de la chaîne est tenu');
  });
});

describe('T1-4 : une erreur du serveur après le démarrage, un port déjà pris', () => {
  it('une erreur du serveur se journalise, sans lever, et l’écoute répond encore', async () => {
    const { s, poster, journal } = await ouvrir();
    s.emit('error', Object.assign(new Error('x'), { code: 'EMFILE' }));
    s.emit('error', new RangeError('y'));
    expect(journal).toEqual(['[ecoute] erreur du serveur (EMFILE)', '[ecoute] erreur du serveur (RangeError)']);
    expect((await poster('/lever', LEVER)).statut).toBe(200);
  });

  it('un port déjà pris : demarrer rend 1 avec une ligne [ecoute] qui nomme le port et le code, sans trace brute', async () => {
    const pris = await ouvrir();
    const port = (pris.s.address() as AddressInfo).port;
    const lignes: string[] = [];
    const bonnes = { RECO_PUBLICATION_UI: '1', RECO_PUBLICATION_ECOUTE_PORT: String(port), RECO_PUBLICATION_JETON_FICHIER: fichierJeton(), RECO_PUBLICATION_ECOUTE_SOURCE: 'venus', RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: '/chaine/output', RECO_PUBLICATION_DOSSIER: '/publication', RECO_PUBLICATION: '1' };
    expect(await demarrer(bonnes, { ecrire: (l) => void lignes.push(l), droits: WIN })).toBe(1);
    expect(lignes).toEqual([`[ecoute] l’écoute n’a pas démarré sur 127.0.0.1:${port} (EADDRINUSE)`]);
  });

  it('une erreur sans code est nommée par son type', async () => {
    const lignes: string[] = [];
    const env = { RECO_PUBLICATION_UI: '1', RECO_PUBLICATION_ECOUTE_PORT: '8765', RECO_PUBLICATION_JETON_FICHIER: fichierJeton(), RECO_PUBLICATION_ECOUTE_SOURCE: 'venus', RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: '/chaine/output', RECO_PUBLICATION_DOSSIER: '/publication', RECO_PUBLICATION: '1' };
    expect(await demarrer(env, { ecrire: (l) => void lignes.push(l), ecouter: () => Promise.reject(new RangeError('x')), droits: WIN })).toBe(1);
    expect(lignes).toEqual(['[ecoute] l’écoute n’a pas démarré sur 127.0.0.1:8765 (RangeError)']);
  });
});

describe('un client qui coupe pendant l’envoi de son corps', () => {
  it('l’écoute le dit au journal, ne lance rien, et répond encore aux suivants', async () => {
    const d = double();
    const { s, poster, journal } = await ouvrir({ lancer: d.lancer });
    const client = connect((s.address() as AddressInfo).port, '127.0.0.1');
    s.once('request', () => void client.destroy());
    client.write(`POST /lever HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${JETON}\r\nContent-Length: 100\r\n\r\n{"blo`);
    await expect.poll(() => journal, { timeout: 10_000 }).toEqual(['[ecoute] /lever : la requête s’est interrompue (aborted) ; rien n’a été lancé']);
    expect(d.appels).toEqual([]);
    expect((await poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).statut).toBe(200);
  });
});

describe('T-ROUTES (07b-3) : chaque route lance sa commande, sous le préfixe du lanceur, avec sa borne', () => {
  it.each([
    ['/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}', ['lever', '--', 'BLOQUE-ECHECS-REMISE']],
    ['/retirer-episode', '{"guid":"--ep-1","motif":"--doublon"}', ['retirer-episode', '--motif', '--doublon', '--', '--ep-1']],
    ['/retablir-episode', '{"guid":"--ep-1"}', ['retablir-episode', '--', '--ep-1']],
    // 07b-7 (tranche 7.1) : une lecture et l'alerte, hors de l'interrupteur, 2 minutes.
    ['/historique', '{"depuis":30}', ['historique', '--', '30']],
    ['/signaler', '{"cause":"connexion"}', ['signaler', '--', 'connexion']],
  ])('%s', async (chemin, corps, commande) => {
    const d = double((fils) => fini(0, `${ligneDe0(fils)}\n`));
    const { poster } = await ouvrir({ lancer: d.lancer });
    expect((await poster(chemin, corps)).statut).toBe(200);
    const [{ fils, borneMs }] = d.appels;
    expect(borneMs).toBe(120_000);
    expect(fils.argv.slice(0, 9)).toEqual(['flock', '-F', '-E', '75', '-w', '60', join('/publication', '.publication.lock'), 'env', 'RECO_PUBLICATION_VERROU=1']);
    // Le GUID peut commencer par `--` (FORMATS.episode) : la source et les options avant `--`, l'argument après (PR07v-D103).
    expect(fils.argv.slice(11)).toEqual([commande[0], '--source', 'venus', ...commande.slice(1)]);
    expect(fils.env).toEqual({ PATH: '/bin', RECO_PUBLICATION_SORTIE: 'json' });
    expect(fils.argv.filter((a) => a.includes(JETON))).toEqual([]);
  });

  it('/publier (07b-4) : publier-ecran, les options puis -- puis le nom, 10 minutes, le jeton dans l’environnement seul', async () => {
    const ligne = '{"v":1,"commande":"publier-ecran","code":0,"issue":"publiee","texte":"publiée sous le n° 42","donnees":{"numero":42}}';
    const d = double(() => fini(0, `${ligne}\n`));
    const { poster } = await ouvrir({ lancer: d.lancer });
    // Le résumé peut commencer par `--` : c'est la valeur de --resume, jamais une option.
    expect(await poster('/publier', JSON.stringify({ preparation: '41-abababababab', lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), journal: 7, resume: '--Écran : 2 ajout(s)' }))).toEqual({ statut: 200, corps: ligne });
    const [{ fils, borneMs }] = d.appels;
    expect(borneMs).toBe(600_000);
    expect(fils.argv.slice(11)).toEqual(['publier-ecran', '--source', 'venus', '--lot', 'ab'.repeat(32), '--arrivee', 'cd'.repeat(32), '--journal', '7', '--resume', '--Écran : 2 ajout(s)', '--', '41-abababababab']);
    expect(fils.env).toEqual({ PATH: '/bin', RECO_PUBLICATION_SORTIE: 'json', RECO_PUBLICATION_ECRAN_JETON: JETON });
    expect(fils.argv.filter((a) => a.includes(JETON))).toEqual([]);
  });

  it('/retour (07b-7) : preparer retour:<numero>, la sortie de la chaîne de l’écoute (D33), 15 minutes ; la ligne rendue telle quelle', async () => {
    const ligne = '{"v":1,"commande":"preparer","code":1,"issue":"refus","texte":"x","donnees":{"refus":"x"}}';
    const d = double(() => fini(1, `${ligne}\n`));
    // F15 : la borne de la route se lit sur l'horloge (`sousBorne`) ; arrêtée ici, le fils reçoit les 15 minutes entières.
    const { poster } = await ouvrir({ lancer: d.lancer, horloge: () => 0 });
    expect(await poster('/retour', '{"numero":41}')).toEqual({ statut: 200, corps: ligne });
    const [{ fils, borneMs }] = d.appels;
    expect(borneMs).toBe(900_000);
    expect(fils.argv.slice(11)).toEqual(['preparer', '--source', 'venus', '--sortie-chaine', '/chaine/output', '--', 'retour:41']);
    expect(fils.env).toEqual({ PATH: '/bin', RECO_PUBLICATION_SORTIE: 'json' });
  });
});

describe('ECOUTE-1 : le jeton (PR07b-D3)', () => {
  it.each([
    ['absent', null],
    ['faux d’un caractère', `Bearer A${JETON.slice(1)}`],
    ['d’une autre longueur', `Bearer ${JETON.slice(1)}`],
    ['sous un autre schéma', `Basic ${JETON}`],
    ['vide', 'Bearer '],
  ])('%s : 401, le lanceur jamais appelé', async (_n, autorisation) => {
    const d = double();
    const { poster } = await ouvrir({ lancer: d.lancer });
    expect(await poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}', autorisation)).toEqual(erreur(401, 'jeton'));
    expect(d.appels).toEqual([]);
  });
});

describe('E2 : une route inconnue, pas encore livrée, ou appelée autrement qu’en POST', () => {
  it.each([['/annuler', 'POST'], ['/historique', 'GET'], ['/ecran', 'GET'], ['/actualiser', 'GET'], ['/publier', 'GET'], ['/lever?x=1', 'POST'], ['/lever', 'GET']])('%s en %s : 404', async (chemin, methode) => {
    const d = double();
    const { poster } = await ouvrir({ lancer: d.lancer });
    expect(await poster(chemin, '{}', `Bearer ${JETON}`, methode)).toEqual(erreur(404, 'route'));
    expect(d.appels).toEqual([]);
  });
});

describe('ECOUTE-2 : le corps, JSON de 16 Kio au plus, fermé par route', () => {
  const blocage = (octets: number): string => `{"blocage":"${'A'.repeat(octets - '{"blocage":""}'.length)}"}`;
  it('16 Kio exactement passe ; 16 Kio + 1 octet : 400', async () => {
    const d = double();
    const { poster } = await ouvrir({ lancer: d.lancer });
    expect((await poster('/lever', blocage(16 * 1024))).statut).toBe(200);
    expect(await poster('/lever', blocage(16 * 1024 + 1))).toEqual(erreur(400, 'corps'));
    expect(d.appels.length).toBe(1);
  });

  it.each([
    ['/lever', 'pas du JSON'],
    ['/lever', ''],
    ['/lever', '{"blocage":"X","autre":1}'],
    ['/retirer-episode', '{"guid":"ep-1","motif":"m","autre":1}'],
    ['/retablir-episode', '{"guid":"ep-1","autre":1}'],
    ['/retirer-episode', '{"guid":"ep 1","motif":"m"}'],
    ['/retirer-episode', '{"guid":"ep-1","motif":""}'],
    ['/retablir-episode', '{}'],
    // T1-9 : un NUL (écrit en échappement JSON) est un corps faux, pas un échec du lancement.
    ['/lever', String.raw`{"blocage":"BLOQUE-\u0000"}`],
    ['/retirer-episode', String.raw`{"guid":"ep-1","motif":"m\u0000"}`],
    // 07b-4 : `/publier`, le nom à sa forme (`formeDuNom`), le lot et l'arrivée en 64 hex, le résumé de 1 à 1000 caractères.
    ...[
      { autre: 1 }, { preparation: '41-ABABABABABAB' }, { preparation: '../x' }, { lot: 'ab'.repeat(31) + 'a' }, { arrivee: 'CD'.repeat(32) },
      { resume: '' }, { resume: 'r'.repeat(1001) }, { resume: 'r\u0000' }, { resume: undefined },
      // PR-07b-R1 (C-1, L-6) : `journal` obligatoire, un entier sûr ≥ 0.
      { journal: undefined }, { journal: -1 }, { journal: 1.5 }, { journal: '0' }, { journal: 9007199254740992 },
    ].map((plus) => ['/publier', JSON.stringify({ preparation: '41-abababababab', lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), journal: 0, resume: 'r', ...plus })]),
    // 07b-7 : un numéro entier sûr ≥ 0 (`POINT.shape.numero`), la seule cause « connexion ».
    ...['{}', '{"depuis":-1}', '{"depuis":1.5}', '{"depuis":"0"}', '{"depuis":9007199254740992}', '{"depuis":0,"autre":1}'].map((c) => ['/historique', c]),
    ...['{}', '{"numero":-1}', '{"numero":"41"}', '{"numero":41,"autre":1}'].map((c) => ['/retour', c]),
    ...['{}', '{"cause":"autre"}', '{"cause":"connexion","adresse":"10.0.0.1"}'].map((c) => ['/signaler', c]),
  ])('%s %s : 400, rien de lancé', async (chemin, corps) => {
    const d = double();
    const { poster } = await ouvrir({ lancer: d.lancer });
    expect(await poster(chemin, corps)).toEqual(erreur(400, 'corps'));
    expect(d.appels).toEqual([]);
  });
});

describe('ECOUTE-3 : sous RECO_PUBLICATION coupée (PR07b-D29)', () => {
  it('une route du site (enregistrée par le test) rend 503 sans lancer ; /lever est lancé', async () => {
    const d = double();
    const routes = { ...ROUTES, '/essai-du-site': route('verifier', 120_000, z.strictObject({}), () => []) };
    const { poster } = await ouvrir({ lancer: d.lancer, routes }, { publicationCoupee: true });
    expect(await poster('/essai-du-site', '{}')).toEqual(erreur(503, 'publication-coupee'));
    expect(d.appels).toEqual([]);
    expect((await poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).statut).toBe(200);
    expect(d.appels.length).toBe(1);
  });

  it('07b-7 : /retour (preparer, du site) rend 503 sans lancer ; /historique et /signaler sont lancés', async () => {
    const d = double((fils) => fini(0, `${ligneDe0(fils)}\n`));
    const { poster } = await ouvrir({ lancer: d.lancer }, { publicationCoupee: true });
    expect(await poster('/retour', '{"numero":41}')).toEqual(erreur(503, 'publication-coupee'));
    expect((await poster('/historique', '{"depuis":0}')).statut).toBe(200);
    expect((await poster('/signaler', '{"cause":"connexion"}')).statut).toBe(200);
    expect(d.appels.map((a) => a.fils.argv[11])).toEqual(['historique', 'signaler']);
  });

  it('publication active, la route du site est lancée', async () => {
    const d = double();
    const { poster } = await ouvrir({ lancer: d.lancer, routes: { '/essai-du-site': route('verifier', 120_000, z.strictObject({}), () => []) } });
    await poster('/essai-du-site', '{}');
    expect(d.appels.map((a) => a.fils.argv.slice(11))).toEqual([['verifier', '--source', 'venus']]);
  });
});

describe('ECOUTE-5 : l’écoute n’écoute que la boucle locale', () => {
  it('l’adresse est 127.0.0.1', async () => {
    const { s } = await ouvrir();
    expect((s.address() as AddressInfo).address).toBe('127.0.0.1');
  });
});

describe('ECOUTE-6 : le démarrage (PR07b-D4, D26)', () => {
  const DOSSIER = mkdtempSync(join(tmpdir(), 'ecoute-'));
  const fichier = join(DOSSIER, 'jeton');
  writeFileSync(fichier, `${JETON}\n`, { encoding: 'utf8', mode: 0o600 });
  const bonnes = { RECO_PUBLICATION_UI: '1', RECO_PUBLICATION_ECOUTE_PORT: '8765', RECO_PUBLICATION_JETON_FICHIER: fichier, RECO_PUBLICATION_ECOUTE_SOURCE: 'venus', RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: '/chaine/output', RECO_PUBLICATION_DOSSIER: '/publication', RECO_PUBLICATION: '1' };
  const essayer = async (env: Record<string, string | undefined>) => {
    const lignes: string[] = [];
    const confs: ConfigurationEcoute[] = [];
    const r = await demarrer(env, { ecrire: (l) => void lignes.push(l), droits: WIN, ecouter: async (c, dep) => (confs.push(c), expect(dep.lancer).toBe(lancerFils), 'serveur' as unknown as Server) });
    return { r, lignes, confs };
  };

  it.each([undefined, '0', 'oui', ' 1'])('RECO_PUBLICATION_UI = %j : aucun serveur, code 0, « écran coupé »', async (ui) => {
    expect(await essayer({ ...bonnes, RECO_PUBLICATION_UI: ui })).toEqual({ r: 0, lignes: ['[ecoute] écran coupé (RECO_PUBLICATION_UI ne vaut pas 1) : rien n’écoute'], confs: [] });
  });

  it('une configuration illisible : aucun serveur, code 2, chaque variable nommée avec son motif, jamais sa valeur', async () => {
    const { r, lignes, confs } = await essayer({ ...bonnes, RECO_PUBLICATION_ECOUTE_PORT: '99999', RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: 'relatif/zz-valeur' });
    expect([r, confs]).toEqual([2, []]);
    expect(lignes).toEqual(['[ecoute] variables fausses : RECO_PUBLICATION_ECOUTE_PORT (attendu un port de 1 à 65535, écrit en chiffres), RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE (attendu un chemin absolu)']);
    expect(lignes.join('')).not.toMatch(/99999|zz-valeur/);
  });

  it('une configuration lue : l’écoute lancée sur elle, le serveur rendu, son port dit', async () => {
    const { r, lignes, confs } = await essayer(bonnes);
    expect(r).toBe('serveur');
    expect(confs).toEqual([{ port: 8765, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false }]);
    expect(lignes).toEqual(['[ecoute] à l’écoute sur 127.0.0.1:8765']);
  });

  it('sans écoute donnée, la vraie écoute part sur le port configuré, à 127.0.0.1 ; elle refuse un jeton faux', async () => {
    const libre = createServer();
    await new Promise<void>((r) => libre.listen(0, '127.0.0.1', r));
    const port = (libre.address() as AddressInfo).port;
    await new Promise((r) => libre.close(r));
    const lignes: string[] = [];
    const s = (await demarrer({ ...bonnes, RECO_PUBLICATION_ECOUTE_PORT: String(port) }, { ecrire: (l) => void lignes.push(l), droits: WIN })) as Server;
    serveurs.push(s);
    expect(s.address()).toMatchObject({ address: '127.0.0.1', port });
    expect((await fetch(`http://127.0.0.1:${port}/lever`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect(lignes).toEqual([`[ecoute] à l’écoute sur 127.0.0.1:${port}`]);
  });
});

describe('ECOUTE-7 : le verrou tenu se distingue d’un refus', () => {
  it('75 : 503 verrou ; 1 avec sa ligne de refus : 200, la ligne', async () => {
    const refus = '{"v":1,"commande":"lever","code":1,"issue":"refus","texte":"aucun blocage BLOQUE-ECHECS-REMISE"}';
    expect(await (await ouvrir({ lancer: double(() => fini(75, '')).lancer })).poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).toEqual(erreur(503, 'verrou'));
    expect(await (await ouvrir({ lancer: double(() => fini(1, `${refus}\n`)).lancer })).poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).toEqual({ statut: 200, corps: refus });
  });
});

describe('ECOUTE-8 : une ligne de sortie, et une seule, conforme, de même code que le fils', () => {
  const code1 = LIGNE_FAIT.replace('"code":0', '"code":1');
  it.each([
    ['aucune ligne', fini(0, '')],
    ['deux lignes', fini(1, `${LIGNE_FAIT}\n${code1}\n`)],
    ['deux lignes, la dernière sans fin de ligne', fini(0, `texte\n${LIGNE_FAIT}`)],
    ['une ligne de code 0 d’un fils sorti en 1', fini(1, `${LIGNE_FAIT}\n`)],
    ['un fils tué par un signal', { etat: 'fini', code: null, signal: 'SIGKILL', stdout: `${LIGNE_FAIT}\n` } as ResultatFils],
    ['pas du JSON', fini(0, 'levé\n')],
    ['hors schéma (sans v)', fini(0, '{"commande":"lever","code":0}\n')],
    ['un JSON qui n’est pas un objet', fini(0, 'null\n')],
    ['la ligne d’une autre commande', fini(0, `${LIGNE_FAIT.replace('"lever"', '"retablir-episode"')}\n`)],
    ['une issue d’un autre code (refus en 0)', fini(0, `${LIGNE_FAIT.replace('"fait"', '"refus"')}\n`)],
    ['un champ en plus (SCHEMA_SORTIE fermé)', fini(0, `${LIGNE_FAIT.replace('{', '{"x":1,')}\n`)],
    ['un apres vide', fini(0, `${LIGNE_FAIT.replace(/}$/, ',"apres":{}}')}\n`)],
  ])('%s : 500 fils', async (_n, resultat) => {
    const { poster } = await ouvrir({ lancer: double(() => resultat).lancer });
    expect(await poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).toEqual(erreur(500, 'fils'));
  });

  it('une ligne sans fin de ligne finale se lit', async () => {
    const { poster } = await ouvrir({ lancer: double(() => fini(0, LIGNE_FAIT)).lancer });
    expect(await poster('/lever', '{"blocage":"BLOQUE-ECHECS-REMISE"}')).toEqual({ statut: 200, corps: LIGNE_FAIT });
  });
});

describe('T1-4 (revue 1, partie D) : ni port ni socket', () => {
  it('l’écoute refuse net (ECONFIG) au lieu d’ouvrir un port tiré au hasard', async () => {
    const dep: DependancesEcoute = { env: { PATH: '/bin' }, journal: () => undefined, lancer: double().lancer };
    await expect(ecouter({ ...CONF, port: undefined }, dep)).rejects.toMatchObject({ code: 'ECONFIG' });
  });
});
