/**
 * La ligne de sortie du publieur (plan PR-07b § 3.6 T-SORTIE et § 5.3 ; PR07b-D32, D23) :
 * - SORTIE-T : sous `RECO_PUBLICATION_SORTIE=json`, chaque commande livrée en 07b-3 (`lever`, `retirer-episode`,
 *   `retablir-episode`) et chaque issue commune (faute d'usage, configuration, vecteurs, publication coupée, exception
 *   connue) écrivent une ligne et une seule, conforme à `SCHEMA_SORTIE`, de code égal au code de sortie ; `preparer` y
 *   rend `preparee` ou `refus`, jamais `fait`, et son résumé dans `donnees` ;
 * - SORTIE-2 : sans la variable, la sortie de `lever` est celle d'avant 07b-3, à l'octet (attendu écrit en dur) ;
 * - SORTIE-3 : `apres` (`etatApres`) porte C, les blocages et l'envoi en cours ; un dossier illisible donne `{ illisible }`,
 *   jamais un état vide (F4) ;
 * - FIXT-ECOUTE (F1, F13) : chaque fixture de `tests/fixtures/ecoute/` a les octets que le code produit pour son cas ; les
 *   tests Python du client de l’écran (07b-6) les lisent ; PR-07b-7, tranche 7.1 (23/11) : `historique`, `retour` préparé et
 *   refusé, la vue d’un retour, `signaler` fait et refusé, et les issues de `historique` et `signaler` dans `issues.json` ;
 *   tranche 7.3 (23/11, EPISODE-1) : `retirer-episode` puis `retablir-episode` faits, leurs deux lignes au journal des épisodes ;
 *   PR-07b-8, tranche 8.3 (23/11, T-CONFLIT) : `/ecran` sous `BLOQUE-RECUPERATION`, une fixture par cas de K2 à K7, de vrais fichiers ;
 *   PR-07b-R2, tranche R2.1 (23/11, D-6, garde C-1) : une vue dont chaque liste a une ligne, et le refus d’un retour avec son bloquant.
 *   PR-07b-R2, tranche R2.3b (24/11, D-7, D-8, salon) : `evenements-types.json`, `textes-attente.json` et `signaler` incertain.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { differences, reapparitions } from '../../src/lib/catalog/lot.ts';
import { controlerEvenements, TYPES_EVENEMENT } from '../../src/lib/catalog/evenements.ts';
import type { Evenement } from '../../src/lib/catalog/evenements.ts';
import { actualiser, ecranEtVue, TEXTES_ATTENTE } from '../../src/publieur/actualiser.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { REFUS } from '../../src/publieur/ecoute.ts';
import { ecrireConflit, ecrireDefauts } from '../../src/publieur/fichiersConflit.ts';
import { principal } from '../../src/publieur/principal.ts';
import { CODE_DE, etatApres, issuesDe, ligneDe, SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { adressesNouvelles, placerAdresses } from '../../src/publieur/vueLiens.ts';
import { episodeL, lienL, lignes as lignesDeBase, oeuvreL } from '../catalog/lignesFixture.ts';
import { iso, L, lot, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { deposerPreparation } from './aidesEnvoi.ts';
import { deposerHistorique, dossierAvecC, dossierDeRetour, fetchEtat } from './aidesRecuperer.ts';
import { ecrireCle } from './siteDeTest.ts';

const RACINE = join(import.meta.dirname, '..', '..');
const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'ecoute');
let racine: string;
let d: string;
let sortie: string[];
let erreur: string[];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'sortie-'));
  d = join(racine, 'publication');
  mkdirSync(d);
  sortie = [];
  erreur = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const JSON_ = { RECO_PUBLICATION_SORTIE: 'json' };
const locale = (plus: Record<string, string | undefined> = {}) => ({ RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1', ...JSON_, ...plus });
function active(plus: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const cle = ecrireCle(racine, 'venus');
  return {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', ...JSON_, ...plus,
  };
}
const SALON = { RECO_MATRIX_HOMESERVER: 'https://matrix.invalid', RECO_MATRIX_TOKEN: 'jeton', RECO_MATRIX_ROOM: '!salon:invalid' };
const lancer = (args: string[], env: Record<string, string | undefined>, plus: Record<string, unknown> = {}): Promise<number> =>
  principal(args, {
    env, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0,
    fetch: (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch,
    ...plus,
  });
const poser = (nom: string): void => writeFileSync(join(d, nom), '');
const etatVide = (): void => writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{},"jusqua":0,"source":"un","v":1}\n');
const VIDE = { c: null, blocages: [], envoiEnCours: false };

/** Lance la commande et rend sa ligne : une et une seule sur la sortie, conforme, de code égal au code de sortie. */
async function ligne(args: string[], env: Record<string, string | undefined>, plus: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  sortie = [];
  const code = await lancer(args, env, plus);
  expect(sortie, args.join(' ')).toHaveLength(1);
  const l = SCHEMA_SORTIE.parse(JSON.parse(sortie[0])) as Record<string, unknown>;
  expect(l.code).toBe(code);
  return l;
}

describe('SORTIE-T (PR07b-D32) : une ligne et une seule, conforme, de code égal au code de sortie', () => {
  it('lever : fait (0), le blocage levé, apres sans lui ; refus (1) ; faute d’usage (2, sans apres) ; verrou absent : configuration (2)', async () => {
    poser('BLOQUE-ECHECS-REMISE');
    poser('BLOQUE-REMISE-INCERTAINE');
    expect(await ligne(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale())).toEqual({
      v: 1, commande: 'lever', code: 0, issue: 'fait', texte: 'BLOQUE-ECHECS-REMISE levé', apres: { ...VIDE, blocages: ['BLOQUE-REMISE-INCERTAINE'] },
    });
    expect(await ligne(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale())).toMatchObject({ code: 1, issue: 'refus', texte: 'BLOQUE-ECHECS-REMISE n’est pas posé : rien à lever' });
    const usage = await ligne(['lever', 'x', '--source', 'un'], locale());
    expect([usage.issue, usage.code, usage.apres, String(usage.texte).split(' ; ')[0]]).toEqual(['usage', 2, undefined, '[publieur] lever : <blocage> hors de sa forme']);
    expect(await ligne(['lever', 'BLOQUE-REMISE-INCERTAINE', '--source', 'un'], locale({ RECO_PUBLICATION_VERROU: undefined }))).toMatchObject({ code: 2, issue: 'configuration', apres: { ...VIDE, blocages: ['BLOQUE-REMISE-INCERTAINE'] } });
    // Le texte humain est dans la ligne, pas en plus sur la sortie d'erreur.
    expect(erreur).toEqual([]);
  });

  it('retirer-episode et retablir-episode : fait, refus ; l’état des retraits absent (ErreurDossier, une exception connue) : refus (1)', async () => {
    expect(await ligne(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], locale())).toMatchObject({ code: 1, issue: 'refus', texte: expect.stringMatching(/^\[publieur\] retraits-episodes\.json : absent/), apres: VIDE });
    etatVide();
    expect(await ligne(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--', '--e5'], locale())).toMatchObject({ code: 0, issue: 'fait', texte: expect.stringMatching(/^épisode --e5 : retrait noté/) });
    expect(await ligne(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--', '--e5'], locale())).toMatchObject({ code: 1, issue: 'refus' });
    expect(await ligne(['retablir-episode', '--source', 'un', '--', '--e5'], locale())).toMatchObject({ code: 0, issue: 'fait' });
    expect(await ligne(['retablir-episode', '--source', 'un', '--', '--e5'], locale())).toMatchObject({ code: 1, issue: 'refus' });
    expect(erreur).toEqual([]);
  });

  it('les issues communes : coupée (0, sans apres) ; commande inconnue ou absente (usage) ; variables fausses (configuration, sans dossier lu : sans apres) ; vecteurs (3)', async () => {
    expect(await ligne(['verifier'], locale())).toEqual({ v: 1, commande: 'verifier', code: 0, issue: 'coupee', texte: '[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : verifier ne fait rien' });
    expect(await ligne(['inconnue'], locale())).toMatchObject({ commande: 'inconnue', code: 2, issue: 'usage' });
    expect(await ligne([], locale())).toMatchObject({ commande: '', code: 2, issue: 'usage' });
    const conf = await ligne(['verifier', '--source', 'un'], active({ RECO_PUBLICATION_URL: 'pas une adresse' }));
    expect([conf.issue, conf.apres, conf.texte]).toEqual(['configuration', undefined, '[publieur] variables fausses : RECO_PUBLICATION_URL']);
    mkdirSync(join(racine, 'v'));
    writeFileSync(join(racine, 'v', 'c.json'), '[]');
    const vecteurs = { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
    expect(await ligne(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active(), { vecteurs })).toMatchObject({ code: 3, issue: 'vecteurs', apres: VIDE });
  });

  it('preparer : un refus porte son résumé JSON dans donnees, et l’issue refus', async () => {
    poser('BLOQUE-ECHECS-REMISE');
    const l = await ligne(['preparer', 'lot', '--source', 'un', '--sortie-chaine', join(racine, 'output')], active());
    expect([l.issue, l.donnees]).toEqual(['refus', { refus: 'sous BLOQUE-ECHECS-REMISE : rien n’est préparé' }]);
  });

  it('ecran et vue (07b-5a) : lu (0) et leurs données ; une préparation absente : refus (1), sans donnees ; un nom hors de sa forme : usage (2), jugé avant toute lecture', async () => {
    etatVide(); // T1-7 : `ecran` exige l'état des retraits
    writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), JSON.stringify({ v: 1, le: '2026-11-23T00:00:00.000Z', motif: 'la base du site est à remettre' }));
    const apres = { ...VIDE, blocages: ['BLOQUE-REMISE-INCERTAINE'] };
    expect(await ligne(['ecran', '--source', 'un'], locale())).toEqual({
      v: 1, commande: 'ecran', code: 0, issue: 'lu', texte: 'C : aucune publication confirmée ; envoi en cours : aucun ; blocages : BLOQUE-REMISE-INCERTAINE (la base du site est à remettre)', apres,
      donnees: { source: 'un', c: null, envois: [], blocages: [{ nom: 'BLOQUE-REMISE-INCERTAINE', le: '2026-11-23T00:00:00.000Z', motif: 'la base du site est à remettre' }], retraits: { ok: true }, recuperation: null },
    });
    mkdirSync(join(d, 'exports'));
    writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
    const nom = deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
    const v = await ligne(['vue', nom, '--source', 'un'], locale());
    const donnees = v.donnees as { preparation: string; type: string; depart: { numero: number }; arrivee: { numero: number } };
    expect([v.issue, v.texte, donnees.preparation, donnees.type, donnees.depart.numero, donnees.arrivee.numero]).toEqual(['lu', `préparation ${nom} : lot publication, du n° 41 au n° 42`, nom, 'lot', 41, 42]);
    const absente = await ligne(['vue', '41-abababababab', '--source', 'un'], locale());
    expect([absente.code, absente.issue, absente.donnees, absente.apres]).toEqual([1, 'refus', undefined, apres]);
    // Le dossier n'existe pas : un nom jugé après la lecture rendrait un refus (1) avec apres, jamais un usage (2) sans apres.
    const horsForme = await ligne(['vue', '..', '--source', 'un'], locale({ RECO_PUBLICATION_DOSSIER: join(racine, 'absent') }));
    expect([horsForme.code, horsForme.issue, horsForme.apres, String(horsForme.texte).split(' ; ')[0]]).toEqual([2, 'usage', undefined, '[publieur] vue : <préparation> hors de sa forme']);
    expect(erreur).toEqual([]);
  });

  it('une exception inconnue ne fait aucune ligne (E9 de l’écoute) : elle remonte', async () => {
    poser('BLOQUE-ECHECS-REMISE');
    const ports = { alertes: { signaler: () => { throw new RangeError('panne'); } }, compteurs: { monter: () => 1, remettre: () => undefined, causes: () => [] } };
    await expect(lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale(), { ports })).rejects.toThrow('panne');
    expect(sortie).toEqual([]);
  });

  it('seule la valeur exacte json change la sortie', async () => {
    poser('BLOQUE-ECHECS-REMISE');
    expect(await lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale({ RECO_PUBLICATION_SORTIE: 'JSON' }))).toBe(0);
    expect(sortie).toEqual(['BLOQUE-ECHECS-REMISE levé']);
  });
});

describe('ligneDe et SCHEMA_SORTIE (T-SORTIE) : l’issue tirée du code, fermée par commande', () => {
  it('preparer : 0 donne preparee, jamais fait ; les autres : fait ; 2 tiré du code : configuration', () => {
    expect(JSON.parse(ligneDe({ commande: 'preparer', code: 0, texte: '{}', donnees: {} })).issue).toBe('preparee');
    expect(JSON.parse(ligneDe({ commande: 'lever', code: 0, texte: 'x' })).issue).toBe('fait');
    expect(JSON.parse(ligneDe({ commande: 'lever', code: 2, texte: 'x' })).issue).toBe('configuration');
    expect(JSON.parse(ligneDe({ commande: 'lever', code: 3, texte: 'x' })).issue).toBe('vecteurs');
  });

  it('publier-ecran (07b-4, PR07b-4.2a-a) : ses issues propres ; sans issue, 1 (un arrêt nommé) donne refus, jamais en-cours', () => {
    expect(JSON.parse(ligneDe({ commande: 'publier-ecran', code: 1, texte: 'x' })).issue).toBe('refus');
    expect(JSON.parse(ligneDe({ commande: 'publier-ecran', code: 0, issue: 'deja-publiee', texte: 'x', donnees: { numero: 42 } }))).toMatchObject({ issue: 'deja-publiee', donnees: { numero: 42 } });
    expect(JSON.parse(ligneDe({ commande: 'publier-ecran', code: 1, issue: 'en-cours', texte: 'x' })).issue).toBe('en-cours');
  });

  it('ecran et vue (07b-5a) : 0 donne lu, jamais fait ; 1 donne refus', () => {
    expect(['ecran', 'vue'].map((commande) => JSON.parse(ligneDe({ commande, code: 0, texte: 'x', donnees: {} })).issue)).toEqual(['lu', 'lu']);
    expect(JSON.parse(ligneDe({ commande: 'vue', code: 1, texte: 'x' })).issue).toBe('refus');
  });

  it.each([
    ['ecran ne rend pas fait', { commande: 'ecran', code: 0, issue: 'fait' }],
    ['lever ne rend pas lu', { commande: 'lever', code: 0, issue: 'lu' }],
    ['lu vaut 0, jamais 1', { commande: 'vue', code: 1, issue: 'lu' }],
    ['preparer ne rend pas fait', { commande: 'preparer', code: 0, issue: 'fait' }],
    ['lever ne rend pas preparee', { commande: 'lever', code: 0, issue: 'preparee' }],
    ['une issue d’un autre code', { commande: 'lever', code: 1, issue: 'fait' }],
    ['lever ne rend pas publiee', { commande: 'lever', code: 0, issue: 'publiee' }],
    ['publier-ecran ne rend pas fait', { commande: 'publier-ecran', code: 0, issue: 'fait' }],
    ['en-cours vaut 1, jamais 0', { commande: 'publier-ecran', code: 0, issue: 'en-cours' }],
    ['un code hors de 0 à 3', { commande: 'lever', code: 4, issue: 'fait' }],
    ['une issue inconnue', { commande: 'lever', code: 0, issue: 'levee' }],
    ['usage avec apres', { commande: 'lever', code: 2, issue: 'usage', apres: VIDE }],
    ['coupee avec apres', { commande: 'verifier', code: 0, issue: 'coupee', apres: VIDE }],
    ['apres vide', { commande: 'lever', code: 0, issue: 'fait', apres: {} }],
    ['un champ en plus', { commande: 'lever', code: 0, issue: 'fait', plus: 1 }],
    ['v absent', { commande: 'lever', code: 0, issue: 'fait', v: undefined }],
  ])('hors schéma : %s', (_n, champs) => {
    expect(SCHEMA_SORTIE.safeParse({ v: 1, texte: 't', ...champs }).success).toBe(false);
  });

  it('T1-3 (F4) : un code 0 sans issue, pour une commande qui en a plusieurs (recuperer, publier-ecran), ne fait pas de ligne ; une seule issue propre : elle se tire du code', () => {
    for (const commande of ['recuperer', 'publier-ecran']) expect(() => ligneDe({ commande, code: 0, texte: 'x' })).toThrow('un code 0 sans issue');
    expect(JSON.parse(ligneDe({ commande: 'recuperer', code: 0, issue: 'rien', texte: 'x' })).issue).toBe('rien');
    expect(JSON.parse(ligneDe({ commande: 'recuperer', code: 1, texte: 'x' })).issue).toBe('refus');
  });

  it('un code sans issue (4) ne fait pas de ligne : ligneDe lève', () => {
    expect(() => ligneDe({ commande: 'lever', code: 4, texte: 'x' })).toThrow();
  });
});

describe('SORTIE-3 : apres, l’état relu après la commande (F4)', () => {
  it('C, les blocages posés, l’envoi en cours', () => {
    const avecC = dossierAvecC();
    writeFileSync(join(avecC, 'BLOQUE-REMISE-INCERTAINE'), '');
    expect(etatApres(avecC)).toEqual({ c: 41, blocages: ['BLOQUE-REMISE-INCERTAINE'], envoiEnCours: false });
    mkdirSync(join(avecC, 'envois'));
    writeFileSync(join(avecC, 'envois', 'Eun.json'), '{}');
    expect(etatApres(avecC).envoiEnCours).toBe(true);
    rmSync(join(avecC, '..'), { recursive: true, force: true });
  });

  it('un dossier de blocages illisible (un fichier) : { illisible }, jamais [] ; un registre illisible : son nom', () => {
    writeFileSync(join(racine, 'fichier'), '');
    expect(etatApres(join(racine, 'fichier'))).toEqual({ illisible: expect.stringMatching(/ENOTDIR/) });
    mkdirSync(join(d, 'registre'));
    writeFileSync(join(d, 'registre', 'publications.jsonl'), '{\n');
    expect(etatApres(d)).toEqual({ illisible: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' });
  });
});

describe('SORTIE-2 : sans la variable, la sortie d’avant 07b-3, à l’octet', () => {
  it('lever, en processus : fait, refus, et l’usage sur la sortie d’erreur', async () => {
    poser('BLOQUE-ECHECS-REMISE');
    const sans = { RECO_PUBLICATION_SORTIE: undefined };
    expect(await lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale(sans))).toBe(0);
    expect(await lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale(sans))).toBe(1);
    expect(await lancer(['lever', 'x', '--source', 'un'], locale(sans))).toBe(2);
    expect(sortie).toEqual(['BLOQUE-ECHECS-REMISE levé', 'BLOQUE-ECHECS-REMISE n’est pas posé : rien à lever']);
    expect(erreur.map((l) => l.split(' ; ')[0])).toEqual(['[publieur] lever : <blocage> hors de sa forme']);
  });

  it('lever, par scripts/publieur.ts : les octets de la sortie standard', () => {
    poser('BLOQUE-ECHECS-REMISE');
    const env: Record<string, string | undefined> = { ...process.env, ...locale(), RECO_PUBLICATION_SORTIE: undefined };
    for (const k of Object.keys(env)) if (k.startsWith('RECO_MATRIX_')) delete env[k];
    const r = spawnSync(process.execPath, [join(RACINE, 'scripts', 'publieur.ts'), 'lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], { env, timeout: 60_000 });
    expect([r.status, r.stdout.equals(Buffer.from('BLOQUE-ECHECS-REMISE levé\n', 'utf8'))]).toEqual([0, true]);
  });
});

describe('FIXT-ECOUTE (PR07b-D23, F1, F13) : les fixtures de tests/fixtures/ecoute/ ont les octets du code', () => {
  const APRES_PROPRE = { c: 41, blocages: [], envoiEnCours: false };
  const VERIFIER = ligneDe({ commande: 'verifier', code: 0, texte: 'rien à vérifier', apres: { ...APRES_PROPRE, blocages: ['RECUPERATION-EN-ATTENTE'] } });
  const id = (p: string, n: number): string => `${p.padEnd(21 - String(n).length, 'x')}${n}A`; // la forme de `nouvelId`, avec un rang fixe
  const ID_ENVOI = id('E', 1);
  const ID_APPROBATION = id('A', 2);
  /** `ecran` puis `vue` sur un dossier de C n° 41 et d'une préparation 41 → 42 ; `bloque` : un blocage posé et un envoi en cours ; `retrait` : un retrait noté après la préparation (J2). */
  async function ecranAvecVue(bloque: boolean, retrait = false): Promise<string> {
    const dc = dossierAvecC(false, { envoi: id('E', 3), approbation: id('A', 4) });
    try {
      const nom = deposerPreparation(dc, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
      if (retrait) writeFileSync(join(dc, 'evenements-episodes.jsonl'), '{"guid":"e2","le":"2026-11-16T11:00:00.000Z","motif":"m","type":"retirerEpisode"}\n');
      if (bloque) {
        writeFileSync(join(dc, 'BLOQUE-ECHECS-REMISE'), '{"v":1,"le":"2026-11-16T11:00:00.000Z","motif":"échecs de remise"}\n');
        mkdirSync(join(dc, 'envois'), { recursive: true });
        const empreinte = 'ab'.repeat(32);
        writeFileSync(join(dc, 'envois', `${ID_ENVOI}.json`), `${JSON.stringify({ v: 1, action: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: ID_ENVOI, approbationId: ID_APPROBATION, preparation: nom, corps: { octets: 10, sha256: empreinte }, rangs: { episodes: 0, identifiants: 0 } })}\n`);
      }
      return await ecranDe(dc, nom);
    } finally {
      rmSync(join(dc, '..'), { recursive: true, force: true });
    }
  }
  /** La réponse de `/ecran` sur la préparation `nom` de `dc`, par les vraies commandes. */
  async function ecranDe(dc: string, nom: string): Promise<string> {
    const env = locale({ RECO_PUBLICATION_DOSSIER: dc });
    const borne: Parameters<typeof ecranEtVue>[0] = async (commande, args) => {
      sortie = [];
      await lancer([commande, '--source', 'un', ...args.filter((a) => a !== '--')], env);
      return { ligne: sortie[0] };
    };
    return ((await ecranEtVue(borne, nom, null)) as { ligne: string }).ligne;
  }
  /**
   * D-6, garde C-1 (PR-07b-R2, 23/11) : un lot où chaque liste d'un lot a une ligne, pour qu'une clé renommée côté TS casse le
   * rendu. `adresses.groupes` n'apparaît qu'au-delà du budget de 3 Mio : `ecran-vue-liens.json` le joue.
   */
  async function ecranPlein(): Promise<string> {
    // SIG-D7 : de C à l'arrivée, un signalement changé (a), un retiré (b), un posé (c).
    const signalee = (cle: string, situation: string, severity = 'accusation') => (o: ReturnType<typeof oeuvreL>) => (o.id === cle ? { ...o, creator: `Personne ${cle}`, creatorFlag: { situation, source: 'https://exemple.fr/s', severity } } : o);
    const depart = { ...L(0), oeuvres: L(0).oeuvres.map(signalee('a', 'S1')).map(signalee('b', 'S2')) };
    const dc = dossierAvecC(false, { envoi: id('E', 3), approbation: id('A', 4) }, depart);
    try {
      const arrivee = lignesDeBase({
        ...depart,
        oeuvres: depart.oeuvres.map(signalee('a', '<b>S1</b>', 'condamnation')).map(signalee('c', 'S3')).map((o) => (o.id === 'b' ? oeuvreL('b', { creator: 'Personne b' }) : o)),
        episodes: [...depart.episodes.map((e) => (e.guid === 'e1' ? { ...e, description: `https://piege.example/p ${'z'.repeat(3001)}` } : e)), episodeL('e5', { imageUrl: 'https://images.example/e5.jpg' }), episodeL('e6', { vignettes: { mq: { nom: 'ep-000000000006.jpg', sha256: '0123456789abcdef'.repeat(4) } } })],
        liens: [lienL('a', 0, 'https://liens.example/nouveau'), depart.liens[1]],
        redirections: [...depart.redirections, ...Array.from({ length: 201 }, (_, i) => ({ de: `r${i}`, vers: 'a' }))], // au-delà du plafond de 200 : `enPlus`
      });
      const nom = deposerPreparation(dc, lotBrut(depart, arrivee, point(41, depart), [{ rang: 0, type: 'retirerEpisode', guid: 'e2' }], { approbation: false }), arrivee, { episodes: 2, identifiants: 0 }, [0]);
      writeFileSync(join(dc, 'evenements-episodes.jsonl'), '{"guid":"e3","le":"2026-11-16T11:00:00.000Z","type":"retablirEpisode"}\n{"guid":"e3","le":"2026-11-16T11:00:00.000Z","motif":"m","rang":0,"renouvele":40,"type":"caduque"}\n');
      return await ecranDe(dc, nom);
    } finally {
      rmSync(join(dc, '..'), { recursive: true, force: true });
    }
  }
  /** D-6 : une mesure minuscule sur la seule taille décompressée (celle-ci ne dépend pas de zlib) : le vrai refus d'un retour, avec son bloquant. */
  const siteMesure = (async (u: string | URL | Request) => {
    const e = await (await fetchEtat(42, L(0))(u)).json() as { limites: { mesure: unknown } };
    e.limites.mesure = { compresse: 10_000_000, decompresse: 1 };
    return new Response(JSON.stringify(e), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  /** `preparer retour:<n>` sur le dossier de RETOUR-1 (C au n° 42) ; `vue` : puis la réponse de `/ecran` sur la préparation faite ; `avant` : ce qu'on pose d'abord dans le dossier. */
  async function retour(n: number, vue = false, o: { avant?: (dr: string) => void; fetch?: typeof fetch } = {}): Promise<void> {
    const dr = dossierDeRetour();
    try {
      o.avant?.(dr);
      const env = active({ RECO_PUBLICATION_DOSSIER: dr });
      await lancer(['preparer', `retour:${n}`, '--source', 'un', '--sortie-chaine', join(dr, '..', 'output')], env, { fetch: o.fetch ?? fetchEtat(42, L(0)) });
      if (!vue) return;
      const nom = (JSON.parse(sortie.pop() as string) as { donnees: { preparation: string } }).donnees.preparation;
      const e = await ecranEtVue(async (commande, args) => {
        await lancer([commande, '--source', 'un', ...args.filter((a) => a !== '--')], env);
        return { ligne: sortie.pop() as string };
      }, nom, null);
      sortie.push((e as { ligne: string }).ligne);
    } finally {
      rmSync(join(dr, '..'), { recursive: true, force: true });
    }
  }
  const conflitK = (): void => ecrireConflit(d, 7, [
    { table: 'oeuvres', cle: 'e1', ligne: 'C2', champs: [{ champ: 'titre', avant: 'Avant', publiee: 'Publiée', venus: 'Venus' }] },
    { table: 'liens', cle: 'l1', ligne: 'C5d', champs: [{ champ: 'rang', avant: 1, publiee: null, venus: 2 }] },
    { table: 'citations', cle: 'c1', ligne: 'I1', raison: 'la ligne a disparu' },
  ]);
  const defautsK = (): void => ecrireDefauts(d, ['premier défaut', 'second défaut']);
  const defautsCoupesK = (): void => ecrireDefauts(d, ['x'.repeat(501), ...Array.from({ length: 200 }, (_, i) => `défaut ${i}`)]);
  const attenteK = (): void => writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"import en attente"}\n');
  /** 8.3 : la réponse de `/ecran` sous `BLOQUE-RECUPERATION`, avec ce que `deposer` met dans `imports/`. */
  async function ecranRecuperation(deposer: () => void): Promise<void> {
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"le motif du blocage"}\n');
    mkdirSync(join(d, 'imports'));
    deposer();
    await lancer(['ecran', '--source', 'un'], locale());
    const e = { ligne: sortie.pop() as string };
    sortie.push((await ecranEtVue(async () => e, undefined, null) as { ligne: string }).ligne);
  }
  /** Chaque fixture d'une réponse 200 : la ligne que `principal` écrit pour son cas. */
  const CAS: Record<string, () => Promise<unknown>> = {
    'lever-fait.json': () => (poser('BLOQUE-ECHECS-REMISE'), lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale())),
    'lever-refus.json': () => (poser('BLOQUE-REMISE-INCERTAINE'), lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale())),
    'lever-usage.json': () => lancer(['lever', 'x', '--source', 'un'], locale()),
    'lever-configuration.json': () => lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale({ RECO_PUBLICATION_VERROU: undefined })),
    'lever-apres-illisible.json': () => {
      poser('BLOQUE-ECHECS-REMISE');
      mkdirSync(join(d, 'registre'));
      writeFileSync(join(d, 'registre', 'publications.jsonl'), '{\n');
      return lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale());
    },
    'verifier-coupee.json': () => lancer(['verifier'], locale()),
    // 07b-5b : les réponses composées par l'écoute ; `/ecran` porte la vraie ligne d'`ecran`, et le compte rendu d'O11.
    'ecran-200.json': async () => {
      await lancer(['ecran', '--source', 'un'], locale());
      const e = { ligne: sortie.pop() as string };
      const cr = await actualiser(async (c) => ({ ligne: c === 'verifier' ? VERIFIER : ligneDe({ commande: c, code: 0, issue: 'attend-tour', texte: 'la publication n° 42 attend le tour de la chaîne', apres: APRES_PROPRE, donnees: { numero: 42 } }) }), '/chaine/output', iso(T0));
      sortie.push((await ecranEtVue(async () => e, undefined, cr) as { ligne: string }).ligne);
    },
    // 07b-6, T1-1 (F1, F2) : les réponses que le rendu et les routes de la relecture lisent, produites par le code, avec une vraie
    // préparation (C au n° 41) ; des identifiants fixes, pour que les octets ne dépendent pas de l'ordre des tests.
    'ecran-vue-200.json': async () => void (sortie = [await ecranAvecVue(false)]),
    'ecran-bloque-200.json': async () => void (sortie = [await ecranAvecVue(true)]),
    // PR-07b-R1 (C-1, J2) : la vue d'un lot dont le journal a bougé, que le rendu lira en R1.1b-2 (bouton absent, sa phrase).
    'ecran-vue-journal-bouge.json': async () => void (sortie = [await ecranAvecVue(false, true)]),
    // PR-07b-R1, R1.3r (T-LIENS-NOUVEAUX) : les mêmes adresses, en lignes (LN3 à LN5) et en groupes (LN6, place réduite), que le rendu lit.
    'ecran-vue-liens.json': () => {
      const avecA = (description: string) => lignesDeBase({ oeuvres: [oeuvreL('a', { description }), ...['b', 'c', 'd'].map((x) => oeuvreL(x))] });
      const depart = avecA('https://store.steampowered.com/app/7/');
      const arrivee = avecA('voir http://store.steampowered.com/app/7/ https://piege.example/p?a=1&b=2 https://piege.example/p?a=1&b=2 https://exemple.fr/nouvelle https://youtube.com@piege.example/p');
      const l = adressesNouvelles(depart, differences(depart, arrivee).changements, []);
      sortie.push(JSON.stringify({ lignes: placerAdresses(l, 10_000).adresses, groupes: placerAdresses(l, 420).adresses }));
    },
    // 07b-8, tranche 8.3 : K2 à K7, que le rendu lira en 8.4 ; K1 est `recuperation: null` dans les fixtures `ecran-*` ci-dessus.
    'ecran-conflit-200.json': () => ecranRecuperation(conflitK),
    // PR07b-8.T1-a : K3 comme `recuperer` le laisse, RECUPERATION-EN-ATTENTE posé (T1-5 : `acceptable`), et un conflit de 201 entités (T1-2 : 200 montrées, « et 1 de plus »).
    'ecran-defauts-200.json': () => ecranRecuperation(() => (defautsK(), writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '{"v":1,"le":"2026-11-23T10:00:00.000Z","motif":"import en attente"}\n'))),
    // PR-07b-R2, R2.2 (T2-4, PR07bR-D13) : B2, B2 bis, B3 et B4, que le client et le rendu jouent (`test_review_publier_defauts.py`).
    'ecran-defauts-coupes-200.json': () => ecranRecuperation(() => (defautsCoupesK(), attenteK())),
    'ecran-defauts-coupes-dossier-200.json': () => ecranRecuperation(() => (defautsCoupesK(), mkdirSync(join(d, 'RECUPERATION-EN-ATTENTE')))),
    'ecran-defauts-coupes-sans-attente-200.json': () => ecranRecuperation(defautsCoupesK),
    'ecran-defauts-dossier-200.json': () => ecranRecuperation(() => (defautsK(), mkdirSync(join(d, 'RECUPERATION-EN-ATTENTE')))),
    'ecran-defauts-sans-attente-200.json': () => ecranRecuperation(defautsK),
    'ecran-conflit-plafonne-200.json': () => ecranRecuperation(() => ecrireConflit(d, 7, Array.from({ length: 201 }, (_, i) => ({ table: 'oeuvres' as const, cle: `e${i}`, ligne: 'C2' as const, champs: [{ champ: 'titre', avant: 'Avant', publiee: 'Publiée', venus: 'Venus' }] })))),
    'ecran-motif-200.json': () => ecranRecuperation(() => undefined),
    'ecran-conflit-illisible-200.json': () => ecranRecuperation(() => writeFileSync(join(d, 'imports', '7.conflit.json'), '{"v":1,"numero":7,"entites":[')),
    'ecran-defauts-illisibles-200.json': () => ecranRecuperation(() => writeFileSync(join(d, 'imports', 'defauts.json'), '{"v":1,"defauts":[')),
    'ecran-conflit-et-defauts-200.json': async () => {
      await ecranRecuperation(() => (conflitK(), defautsK()));
      expect(erreur).toEqual(['[publieur] imports/7.conflit.json et imports/defauts.json présents ensemble : un arrêt les a laissés, l’écran montre le conflit']);
    },
    'publier-publiee.json': async () => {
      sortie.push(ligneDe({ commande: 'publier-ecran', code: 0, issue: 'publiee', texte: 'publiée sous le n° 42', apres: { c: 42, blocages: [], envoiEnCours: false }, donnees: { numero: 42 } }));
    },
    // 07b-7, tranche 7.1 : les lignes que la relecture lira en 7.2 et 7.3, produites par `principal` (la tête d'une vue de retour comprise).
    'historique-200.json': () => (deposerHistorique(d), lancer(['historique', '30', '--source', 'un'], locale())),
    'retour-preparee.json': () => retour(41),
    'retour-refus.json': () => retour(42),
    'ecran-vue-retour-200.json': () => retour(41, true),
    // PR-07b-R2, R2.1 (D-6, garde C-1) : les listes d'un lot ; celles d'un retour (`enAttente`, `renouvellement`, `reapparitions`) ; un refus avec bloquant.
    'ecran-vue-pleine.json': async () => void (sortie = [await ecranPlein()]),
    'ecran-vue-retour-pleine.json': async () => {
      await retour(41, true, { avant: (dr) => writeFileSync(join(dr, 'evenements-episodes.jsonl'), '{"guid":"e2","le":"2026-11-16T11:00:00.000Z","motif":"m","type":"retirerEpisode"}\n') });
      const e = JSON.parse(sortie[0]) as { vue: { donnees: { enTete: { reapparitions: unknown } } } };
      // `vuePreparation` appelle `reapparitions` sans registre : la liste y reste vide, et sa forme vient ici de la vraie fonction.
      e.vue.donnees.enTete.reapparitions = reapparitions(L(1), { ids: new Map([['a', { etat: 'supprime' }]]) } as never);
      sortie = [JSON.stringify(e)];
    },
    'retour-refus-bloquants.json': () => retour(41, false, { fetch: siteMesure }),
    // 07b-7, tranche 7.3 (EPISODE-1) : retirer puis rétablir, comme l'écran les lance ; les deux lignes au journal des épisodes.
    'retirer-fait.json': () => (etatVide(), lancer(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--', 'e5'], locale())),
    'retablir-fait.json': async () => {
      etatVide();
      await lancer(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--', 'e5'], locale());
      sortie = [];
      await lancer(['retablir-episode', '--source', 'un', '--', 'e5'], locale());
      const journal = readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { type: string; guid: string });
      expect(journal.map((l) => [l.type, l.guid])).toEqual([['retirerEpisode', 'e5'], ['retablirEpisode', 'e5']]);
    },
    // T1-2 : `signaler` attend l'envoi au salon ; fait avec un salon qui répond, refus avec un salon en panne (le `fetch` par défaut).
    'signaler-fait.json': () => lancer(['signaler', 'connexion', '--source', 'un'], locale(SALON), { fetch: (async () => new Response('{"event_id":"$e"}')) as unknown as typeof fetch }),
    'signaler-salon-refus.json': () => lancer(['signaler', 'connexion', '--source', 'un'], locale(SALON)),
    'signaler-salon-incertain.json': () => lancer(['signaler', 'connexion', '--source', 'un'], locale(SALON), { fetch: (async () => { throw new DOMException('délai', 'TimeoutError'); }) as unknown as typeof fetch }),
    'signaler-refus.json': () => (mkdirSync(join(d, 'alertes.jsonl')), lancer(['signaler', 'connexion', '--source', 'un'], locale())),
    'actualiser-200.json': async () => {
      const resume = { preparation: '41-abababababab', type: 'lot', depart: point(41, L(0)), arrivee: point(42, L(1)) };
      const lignes: Record<string, string> = {
        verifier: VERIFIER, recuperer: ligneDe({ commande: 'recuperer', code: 0, issue: 'conclu', texte: 'publication n° 41 importée', apres: APRES_PROPRE }),
        preparer: ligneDe({ commande: 'preparer', code: 0, texte: 'préparation 41-abababababab faite', apres: APRES_PROPRE, donnees: resume }),
      };
      sortie.push(JSON.stringify(await actualiser(async (c) => ({ ligne: lignes[c] }), '/chaine/output', iso(T0))));
    },
  };

  // PR-07b-R1, R1.1a (plan § 4.1) : le mode d'écriture finit toujours en échec : une variable oubliée ne donne jamais un vert.
  const egaleALaFixture = (nom: string, attendu: string): void => {
    if (process.env.RECO_FIXTURES_ECRIRE === '1') {
      writeFileSync(join(FIXTURES, nom), attendu, 'utf8');
      throw new Error('fixtures réécrites : relancer sans la variable');
    }
    expect(Buffer.from(attendu, 'utf8').equals(readFileSync(join(FIXTURES, nom)))).toBe(true);
  };

  it.each(Object.keys(CAS))('%s', async (nom) => {
    await CAS[nom]();
    expect(sortie).toHaveLength(1);
    egaleALaFixture(nom, sortie[0]);
  });

  it('erreurs.json : chaque refus de l’écoute, son statut et son nom (le corps est { "erreur": nom })', () => {
    const attendu = JSON.stringify(Object.entries(REFUS).map(([erreur, statut]) => ({ statut, erreur })));
    expect(Buffer.from(attendu, 'utf8').equals(readFileSync(join(FIXTURES, 'erreurs.json')))).toBe(true);
  });

  it('issues.json : les issues de chaque commande et le code de chaque issue, que le client Python de l’écran rejoue (T1-3, T1-9, F2)', () => {
    const commandes = ['lever', 'retirer-episode', 'retablir-episode', 'publier-ecran', 'ecran', 'vue', 'recuperer', 'preparer', 'verifier', 'historique', 'signaler'];
    egaleALaFixture('issues.json', JSON.stringify({ codes: CODE_DE, issues: Object.fromEntries(commandes.map((c) => [c, issuesDe(c)])) }));
  });

  it('textes-attente.json : les textes d’attente de l’ouverture, que le client Python rejoue (D-8, F2)', () => {
    egaleALaFixture('textes-attente.json', JSON.stringify(TEXTES_ATTENTE));
  });

  it('evenements-types.json : un événement valide de chaque type réel, que l’écran met en phrase (D-7, F1)', () => {
    const exemples: Record<Evenement['type'], Evenement> = {
      retirerEpisode: { rang: 0, type: 'retirerEpisode', guid: 'e1' },
      retablirEpisode: { rang: 1, type: 'retablirEpisode', guid: 'e2' },
      emettre: { rang: 2, type: 'emettre', id: 'o1', cles: [['tmdb', '42'], ['isbn', '9']] },
      fusionner: { rang: 3, type: 'fusionner', id: 'o2', vers: 'o3' },
      scinder: { rang: 4, type: 'scinder', id: 'o4', depuis: 'o5' },
      supprimer: { rang: 5, type: 'supprimer', id: 'o6' },
    };
    expect(Object.keys(exemples).sort()).toEqual([...TYPES_EVENEMENT].sort());
    expect(controlerEvenements(Object.values(exemples)).problemes).toEqual([]);
    egaleALaFixture('evenements-types.json', JSON.stringify(Object.values(exemples)));
  });

  it('aucune fixture sans son cas', () => {
    expect(readdirSync(FIXTURES).sort()).toEqual([...Object.keys(CAS), 'erreurs.json', 'evenements-types.json', 'issues.json', 'textes-attente.json'].sort());
  });
});
