/**
 * Le point d'entrée du publieur (plan PR-07v § 0, § 7.2 et § 7.3 ; PR07v-D32, D57, D72) : RESTE-1
 * (coupée, une commande du site sort en 0 sans requête ni fichier, même sans le verrou ni ses
 * arguments), VERROU-1 (sans `RECO_PUBLICATION_VERROU=1`, code 2, rien d'écrit ; les deux ordres
 * de D57), RESTE-2 (coupée, `retirer-episode` et `retablir-episode` écrivent quand même), l'usage,
 * les variables fausses (2), les vecteurs (3), un refus (1), et le lanceur `scripts/publieur.ts`.
 * Sans le site : un `fetch` enregistreur prouve qu'aucune requête ne part. `publier` confirmé (code
 * 0) contre le site : `evenements.test.ts`.
 * Revue 1 de 07v-3a (19/11) : l'état des retraits absent arrête (R-6, PR07v-D101) ; les messages
 * disent ce qui est fait (R-7, D105) ; un GUID qui commence par `--` se donne après `--` (R-8,
 * D103) ; chaque commande a sa propre exécution (R-5, D102).
 * PR-07b-5a (23/11, PR07b-D29) : `ecran` et `vue` lisent sous publication coupée, mais sous le verrou, et n'écrivent rien.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { COMMANDES_DU_SITE } from '../../src/publieur/configuration.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { principal } from '../../src/publieur/principal.ts';
import type { DependancesPrincipal } from '../../src/publieur/principal.ts';
import { ajouterApprobation, ajouterPublication, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { iso, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe, deposerPreparation } from './aidesEnvoi.ts';
import { ecrireCle } from './siteDeTest.ts';

const RACINE = join(import.meta.dirname, '..', '..');
let racine: string;
let d: string;
let appels: string[];
let sortie: string[];
let erreur: string[];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'principal-'));
  d = join(racine, 'publication');
  appels = [];
  sortie = [];
  erreur = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

/** Les variables d'un publieur actif, sa clé écrite dans `racine` ; `plus` les change. */
function active(plus: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const cle = ecrireCle(racine, 'venus');
  return {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', ...plus,
  };
}
const locale = (plus: Record<string, string | undefined> = {}) => ({ RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1', ...plus });
const lancer = (args: string[], env: Record<string, string | undefined>, plus: Partial<DependancesPrincipal> = {}): Promise<number> =>
  principal(args, {
    env, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0,
    fetch: (async (u: string) => {
      appels.push(u);
      throw new TypeError('fetch failed');
    }) as typeof fetch,
    ...plus,
  });
const rienSousPublication = (): boolean => !existsSync(d) || readdirSync(d).length === 0;
/** L'état vide des retraits, comme l'amorçage le crée (D101). */
function etatVide(): void {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{},"jusqua":0,"source":"un","v":1}\n');
}
const USAGE = 'usage : preparer lot|premiere|migration|retour:<n> --source <id> --sortie-chaine <chemin> | publier <approbationId> --source <id> | publier-ecran <préparation> --lot <64 hex> --arrivee <64 hex> --journal <n> --resume <texte> --source <id> | approuver <préparation> --source <id> | verifier --source <id> | retirer-episode <guid> --motif <texte> --source <id> | retablir-episode <guid> --source <id> | lever <blocage> --source <id> | renvoyer --remise --empreinte <8 hex> --source <id> | recuperer --source <id> --sortie-chaine <chemin> [--admettre-retour <n>:<8 hex>] | ecran --source <id> | vue <préparation> --source <id> | historique <depuis> --source <id> | signaler connexion --source <id>';
const H64 = 'ab'.repeat(32);
const RETIRE ='retrait noté au journal ; le site ne le retire qu’à la confirmation d’un lot qui porte cet événement';

describe('RESTE-1 : coupée, une commande du site ne fait rien, et sort en 0 (D32, D57)', () => {
  it('RESTE-1 : publier, coupée (absente, 0, une autre valeur) : aucune requête, aucun fichier, code 0, la ligne « publication coupée »', async () => {
    for (const v of [undefined, '0', 'oui']) {
      sortie.length = 0;
      expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], { ...active(), RECO_PUBLICATION: v }), String(v)).toBe(0);
      expect(sortie).toEqual(['[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : publier ne fait rien']);
    }
    expect([appels, rienSousPublication()]).toEqual([[], true]);
  });

  it('RESTE-1 (D57) : sans RECO_PUBLICATION_VERROU=1, sans argument, sans variable du site : encore code 0 ; chaque commande du site', async () => {
    // La liste écrite en dur (F6, PR-07v-4a : une liste lue dans le code laissait verifier en sortir sans que le test le voie).
    const duSite = ['preparer', 'approuver', 'publier', 'verifier', 'renvoyer', 'recuperer', 'publier-ecran'];
    expect([...COMMANDES_DU_SITE]).toEqual(duSite);
    for (const commande of duSite) {
      expect(await lancer([commande], { RECO_PUBLICATION: '0' }), commande).toBe(0);
    }
    expect(sortie).toHaveLength(duSite.length);
    expect([appels, rienSousPublication(), erreur]).toEqual([[], true, []]);
  });
});

describe('VERROU-1 : sans le verrou du lanceur, code 2 et rien d’écrit (D4, D57)', () => {
  it('VERROU-1 : publier, active, sans RECO_PUBLICATION_VERROU=1 : code 2, rien d’écrit, aucune requête', async () => {
    for (const v of [undefined, '0', 'oui']) {
      expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active({ RECO_PUBLICATION_VERROU: v })), String(v)).toBe(2);
    }
    expect(erreur[0]).toBe('[publieur] RECO_PUBLICATION_VERROU ne vaut pas 1 : le lanceur n’a pas pris le verrou de publication/ (D4) ; rien n’est écrit');
    expect([appels, rienSousPublication()]).toEqual([[], true]);
  });

  it('VERROU-1 : retirer-episode sans le verrou : code 2, rien d’écrit, active ou coupée', async () => {
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], locale({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], active({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(rienSousPublication()).toBe(true);
  });

  it('VERROU-1 : les deux ordres de D57 : l’usage passe avant le verrou, active comme hors de l’interrupteur', async () => {
    expect(await lancer(['publier', '--source', 'un'], active({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(await lancer(['retirer-episode', 'e5', '--source', 'un'], locale({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(erreur.map((l) => l.split(' ; ')[0])).toEqual(['[publieur] publier : un argument <approbationId> attendu', '[publieur] retirer-episode : --motif attendue']);
  });
});

describe('RESTE-2 : coupée, retirer-episode et retablir-episode écrivent leur ligne et l’état (D32)', () => {
  it('RESTE-2 : retirer, retablir : code 0, la ligne et l’état écrits, aucune requête ; un second retrait : code 1', async () => {
    etatVide();
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], locale())).toBe(0);
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], locale())).toBe(1);
    expect(await lancer(['retablir-episode', 'e5', '--source', 'un'], locale())).toBe(0);
    expect(sortie).toEqual([
      `épisode e5 : ${RETIRE}`, 'épisode e5 déjà retiré : rien n’est écrit',
      'épisode e5 : rétablissement noté au journal ; le site ne le rétablit qu’à la confirmation d’un lot qui porte cet événement, et seulement s’il est déjà publié ou finalisé',
    ]);
    expect(readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8').split('\n')).toHaveLength(3);
    expect(JSON.parse(readFileSync(join(d, 'retraits-episodes.json'), 'utf8')).jusqua).toBe(2);
    expect(appels).toEqual([]);
  });

  it('R-6 (D101) : l’état des retraits absent : code 1, le message dit qui le crée, rien n’est écrit, même sous une autre --source', async () => {
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'autre'], locale())).toBe(1);
    expect(erreur).toEqual([expect.stringMatching(/^\[publieur\] retraits-episodes\.json : absent ; l’amorçage \(node scripts\/amorcer\.ts\) le crée, avec/)]);
    expect(rienSousPublication()).toBe(true);
  });

  it('R-8 (D103) : un GUID qui commence par -- se donne après -- : retiré, puis rétabli', async () => {
    etatVide();
    expect(await lancer(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--', '--abc'], locale())).toBe(0);
    expect(await lancer(['retablir-episode', '--source', 'un', '--', '--abc'], locale())).toBe(0);
    expect(readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8').match(/"guid":"--abc"/g)).toHaveLength(2);
    expect(await lancer(['retirer-episode', '--motif', 'doublon', '--source', 'un', '--'], locale())).toBe(2);
    expect(erreur).toEqual([`[publieur] retirer-episode : un argument <guid> attendu ; ${USAGE}`]);
  });
});

describe('l’usage et la configuration (code 2), les vecteurs (3), un refus (1)', () => {
  it('l’usage : chaque faute, code 2, rien d’écrit', async () => {
    const fautes: [string[], string][] = [
      [[], 'une commande attendue'],
      [['inconnue'], 'commande inconnue « inconnue »'],
      [['verifier', 'x', '--source', 'un'], 'verifier : aucun argument attendu'],
      [['recuperer', 'x', '--source', 'un'], 'recuperer : aucun argument attendu'],
      [['lever', 'BLOQUE-../x', '--source', 'un'], 'lever : <blocage> hors de sa forme'],
      [['lever', 'AUTRE', '--source', 'un'], 'lever : <blocage> hors de sa forme'],
      // 07b-4 : approuver (le secours) et publier-ecran sont livrées ; le nom à sa forme (`formeDuNom`), le lot et l'arrivée en 64 hex.
      [['approuver', '--source', 'un'], 'approuver : un argument <préparation> attendu'],
      [['approuver', '41-ABABABABABAB', '--source', 'un'], 'approuver : <préparation> hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--arrivee', H64, '--journal', '0', '--resume', 'r', '--source', 'un'], 'publier-ecran : --lot attendue'],
      [['publier-ecran', '41-abababababab', '--lot', H64.slice(1), '--arrivee', H64, '--journal', '0', '--resume', 'r', '--source', 'un'], 'publier-ecran : --lot hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64.toUpperCase(), '--journal', '0', '--resume', 'r', '--source', 'un'], 'publier-ecran : --arrivee hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '0', '--resume', 'r'.repeat(1001), '--source', 'un'], 'publier-ecran : --resume hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '0', '--resume', '', '--source', 'un'], 'publier-ecran : --resume hors de sa forme'],
      [['publier-ecran', '41-x', '--lot', H64, '--arrivee', H64, '--journal', '0', '--resume', 'r', '--source', 'un'], 'publier-ecran : <préparation> hors de sa forme'],
      // PR-07b-R1 (C-1, L-6) : `--journal` obligatoire, un entier sûr ≥ 0, sans zéro de tête.
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--resume', 'r', '--source', 'un'], 'publier-ecran : --journal attendue'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '07', '--resume', 'r', '--source', 'un'], 'publier-ecran : --journal hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '-1', '--resume', 'r', '--source', 'un'], 'publier-ecran : --journal hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '1.5', '--resume', 'r', '--source', 'un'], 'publier-ecran : --journal hors de sa forme'],
      [['publier-ecran', '41-abababababab', '--lot', H64, '--arrivee', H64, '--journal', '9007199254740992', '--resume', 'r', '--source', 'un'], 'publier-ecran : --journal hors de sa forme'],
      // 07b-5a : ecran sans argument ; vue, le nom d'une préparation à sa forme (`formeDuNom`, PR07b-D38).
      [['ecran', 'x', '--source', 'un'], 'ecran : aucun argument attendu'],
      [['ecran'], 'ecran : --source attendue'],
      [['vue', '--source', 'un'], 'vue : un argument <préparation> attendu'],
      [['vue', '..', '--source', 'un'], 'vue : <préparation> hors de sa forme'],
      [['preparer', '--source', 'un', '--sortie-chaine', '/s'], 'preparer : un argument <mode> attendu'],
      [['preparer', 'retour:01', '--source', 'un', '--sortie-chaine', '/s'], 'preparer : <mode> hors de sa forme'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A'], 'publier : --source attendue'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'Un'], 'publier : --source hors de sa forme'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A', 'B', '--source', 'un'], 'publier : un seul argument attendu'],
      [['publier', 'pas-un-id', '--source', 'un'], 'publier : <approbationId> hors de sa forme'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un', '--source', 'un'], 'publier : --source donnée deux fois'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un', '--motif', 'x'], 'publier : option inconnue --motif (un argument qui commence par -- se donne après --)'],
      [['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source'], 'publier : --source sans valeur'],
      [['retirer-episode', 'un guid', '--motif', 'x', '--source', 'un'], 'retirer-episode : <guid> hors de sa forme'],
      [['retirer-episode', 'e5', '--motif', '', '--source', 'un'], 'retirer-episode : --motif hors de sa forme'],
      [['retablir-episode', 'e5', '--motif', 'x', '--source', 'un'], 'retablir-episode : option inconnue --motif (un argument qui commence par -- se donne après --)'],
      // 07v-4b (D19, PR07v-D145) : --remise est un drapeau, sans valeur ; l'empreinte, 8 caractères hexadécimaux.
      [['renvoyer', '--empreinte', 'abcd1234', '--source', 'un'], 'renvoyer : --remise attendue'],
      [['renvoyer', '--remise', '--source', 'un'], 'renvoyer : --empreinte attendue'],
      [['renvoyer', '--remise', '--remise', '--empreinte', 'abcd1234', '--source', 'un'], 'renvoyer : --remise donnée deux fois'],
      [['renvoyer', '--remise', '--empreinte', 'ABCD1234', '--source', 'un'], 'renvoyer : --empreinte hors de sa forme'],
      [['renvoyer', '--remise', '--empreinte', 'abcd123', '--source', 'un'], 'renvoyer : --empreinte hors de sa forme'],
      [['renvoyer', 'x', '--remise', '--empreinte', 'abcd1234', '--source', 'un'], 'renvoyer : aucun argument attendu'],
    ];
    for (const [args, message] of fautes) {
      erreur.length = 0;
      expect(await lancer(args, active()), args.join(' ')).toBe(2);
      expect(erreur[0], args.join(' ')).toBe(`[publieur] ${message} ; ${USAGE}`);
    }
    expect(rienSousPublication()).toBe(true);
  });

  it('une variable du site fausse (active), ou la locale fausse (hors de l’interrupteur) : code 2, nommées sans leur valeur', async () => {
    expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active({ RECO_PUBLICATION_URL: 'zz-secret', RECO_PUBLICATION_CLE_ID: '' }))).toBe(2);
    expect(await lancer(['retablir-episode', 'e5', '--source', 'un'], locale({ RECO_PUBLICATION_DOSSIER: 'zz-secret' }))).toBe(2);
    expect(erreur).toEqual(['[publieur] variables fausses : RECO_PUBLICATION_URL, RECO_PUBLICATION_CLE_ID', '[publieur] variables fausses : RECO_PUBLICATION_DOSSIER']);
  });

  it('une clé de venus qui ne se lit pas : code 2, sans rien du fichier ; les vecteurs en écart : code 3', async () => {
    expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active({ RECO_PUBLICATION_CLE_FICHIER: join(racine, 'absente.pem') }))).toBe(2);
    expect(erreur).toEqual(['[publieur] la clé de venus ne se lit pas : le fichier de la clé (RECO_PUBLICATION_CLE_FICHIER) ne se lit pas (ENOENT)']);
    mkdirSync(join(racine, 'v'));
    writeFileSync(join(racine, 'v', 'c.json'), '[]');
    const vecteurs = { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
    expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active(), { vecteurs })).toBe(3);
    // PORTS-1 (D48) : l'alerte part par le port réel, une ligne d'alertes.jsonl, puis la commande dit l'arrêt.
    expect(erreur[1]).toMatch(/^\[publieur\] les vecteurs ne se rejouent pas : /);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8')).toMatch(/^\{"cause":"vecteurs","le":"2026-11-17T12:00:00\.000Z","texte":"[^"]+écart\(s\) des vecteurs au démarrage : le publieur ne scelle rien"\}\n$/);
    // D165 : et la ligne de télémétrie de chaque publier.
    expect([appels, readdirSync(d)]).toEqual([[], ['alertes.jsonl', 'telemetrie.jsonl']]);
  });

  it('publier : une approbation inconnue, non confirmée : code 1 ; un arrêt nommé (EnvoiImpossible, ErreurDossier) : code 1 et son message', async () => {
    expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active())).toBe(1);
    expect(sortie).toEqual(['approbation Axxxxxxxxxxxxxxxxxxx1A inconnue du registre']);
    // Une approbation sans préparation : `lirePreparation` arrête, la commande le dit.
    const a = approbationDe(lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), T0) as LigneApprobation;
    ajouterApprobation(d, a);
    expect(await lancer(['publier', a.approbationId, '--source', 'un'], active())).toBe(1);
    expect(erreur).toEqual([expect.stringMatching(/^\[publieur\] préparation 41-[0-9a-f]{12}, preparation\.json : absent$/)]);
    expect(appels).toEqual([]);
  });

  it('une exception inattendue remonte avec sa pile, jamais un code (F4)', async () => {
    etatVide();
    mkdirSync(join(d, 'evenements-episodes.jsonl'));
    await expect(lancer(['retirer-episode', 'e5', '--motif', 'x', '--source', 'un'], locale())).rejects.toThrow(/EISDIR/);
  });
});

describe('les sorties par défaut : la sortie standard et le journal d’erreurs', () => {
  it('sans sortie ni erreur injectées : console.log pour le résultat, console.error pour la faute, l’horloge du système', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await principal(['publier'], { env: { RECO_PUBLICATION: '0' } })).toBe(0);
      expect(await principal(['inconnue'], { env: { RECO_PUBLICATION: '0' } })).toBe(2);
      etatVide();
      expect(await principal(['retirer-episode', 'e5', '--motif', 'x', '--source', 'un'], { env: locale() })).toBe(0);
      expect([log.mock.calls.map((c) => String(c[0]).slice(0, 34)), err.mock.calls.map((c) => String(c[0]).slice(0, 29))]).toEqual([
        ['[publieur] publication coupée (REC', 'épisode e5 : retrait noté au journ'], ['[publieur] commande inconnue '],
      ]);
      expect(Date.parse(JSON.parse(readFileSync(join(d, 'retraits-episodes.json'), 'utf8')).episodes.e5.le)).toBeGreaterThan(Date.parse('2026-01-01'));
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  });
});

describe('le lanceur scripts/publieur.ts', () => {
  it('lancé par Node, coupée : la ligne « publication coupée » et le code 0', () => {
    const r = spawnSync(process.execPath, [join(RACINE, 'scripts', 'publieur.ts'), 'publier'], { env: { ...process.env, RECO_PUBLICATION: '0' }, encoding: 'utf8', timeout: 60_000 });
    expect([r.status, r.stdout]).toEqual([0, '[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : publier ne fait rien\n']);
  });

  it('lancé par Node, une commande inconnue : code 2', () => {
    const r = spawnSync(process.execPath, [join(RACINE, 'scripts', 'publieur.ts'), 'inconnue'], { env: { ...process.env, RECO_PUBLICATION: '0' }, encoding: 'utf8', timeout: 60_000 });
    expect(r.status).toBe(2);
  });
});

describe('PORTS-1 : principal branche les ports réels ; verifier et lever par la commande (D48, D32)', () => {
  it('PORTS-1 (VERIF-1) : verifier, le site injoignable, trois commandes : code 0 chacune, compteurs.json compte d’une commande à l’autre, l’alerte au troisième, dans alertes.jsonl', async () => {
    for (let i = 1; i <= 3; i += 1) {
      expect(await lancer(['verifier', '--source', 'un'], active()), String(i)).toBe(0);
      expect(JSON.parse(readFileSync(join(d, 'compteurs.json'), 'utf8')), String(i)).toEqual({ v: 1, comptes: { injoignable: i } });
      expect(existsSync(join(d, 'alertes.jsonl')), String(i)).toBe(i === 3);
    }
    expect(sortie).toEqual(['vérification : V0', 'vérification : V0', 'vérification : V0']);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).cause)).toEqual(['injoignable']);
    expect(appels).toHaveLength(3);
  });

  it('ALERT-1, RYTHME (PR07v-D162) : verifier, le site injoignable, RECO_MATRIX_* posées : l’alerte comptée au salon à la troisième, pas à la quatrième, de nouveau 24 h après ; un salon en 500 : code 0, au journal d’erreurs avant que la commande rende la main, et la vérification suivante la renvoie (D164)', async () => {
    const salon: string[] = [];
    const MATRIX = { RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.invalid', RECO_MATRIX_TOKEN: 'jeton-de-test', RECO_MATRIX_ROOM: '!salon:exemple.invalid' };
    const repondre = (async (u: string, init?: RequestInit) => {
      if (!u.startsWith('https://matrix.exemple.invalid/')) {
        appels.push(u);
        throw new TypeError('fetch failed');
      }
      salon.push(JSON.parse(init?.body as string).body);
      await new Promise((r) => setImmediate(r));
      return new Response('{}', { status: salon.length === 1 ? 500 : 200 });
    }) as typeof fetch;
    const verifierA = (t: number): Promise<number> => lancer(['verifier', '--source', 'un'], active(MATRIX), { fetch: repondre, horloge: () => t });
    const MIN = 60_000;
    for (const t of [T0, T0 + 10 * MIN, T0 + 20 * MIN]) expect(await verifierA(t)).toBe(0);
    const texte = 'Publication — injoignable : vérification : le site est injoignable, 3 vérification(s) de suite au moins : rien n’est fait, la suivante réessaie';
    expect([salon, erreur.filter((l) => l.includes('salon Matrix'))]).toEqual([[texte], [`[publieur] alerte non envoyée au salon Matrix (Matrix : HTTP 500) : ${texte}`]]);
    // D164 : l'envoi en 500 n'a pas compté : la quatrième le renvoie, puis le rythme se tait jusqu'à 24 h après elle.
    expect(await verifierA(T0 + 30 * MIN)).toBe(0);
    expect(salon).toEqual([texte, texte]);
    expect(await verifierA(T0 + 40 * MIN)).toBe(0);
    expect(salon).toHaveLength(2);
    expect(await verifierA(T0 + 30 * MIN + 24 * 60 * MIN)).toBe(0);
    expect([salon, readFileSync(join(d, 'alertes.jsonl'), 'utf8').trim().split('\n').length, appels.length]).toEqual([[texte, texte, texte], 4, 6]);
  });

  it('ALERT-1, principal attend le salon : publier aux vecteurs en écart alerte hors de tout rythme ; le salon ne répond qu’après un tour de boucle, et la réponse est déjà reçue quand la commande rend son code 3', async () => {
    const MATRIX = { RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.invalid', RECO_MATRIX_TOKEN: 'jeton-de-test', RECO_MATRIX_ROOM: '!salon:exemple.invalid' };
    let partis = 0;
    let repondus = 0;
    const repondre = (async (u: string) => {
      if (!u.startsWith('https://matrix.exemple.invalid/')) throw new TypeError('fetch failed');
      partis += 1;
      await new Promise((r) => setImmediate(r));
      repondus += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    mkdirSync(join(racine, 'v'));
    writeFileSync(join(racine, 'v', 'c.json'), '[]');
    const vecteurs = { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
    expect(await lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], active(MATRIX), { fetch: repondre, vecteurs })).toBe(3);
    // La réponse du salon n'arrive qu'après un tour de boucle : sans l'attente de `principal`, `repondus` vaudrait encore 0 ici.
    expect([partis, repondus]).toEqual([1, 1]);
  });

  it('renvoyer --remise (D19) : sans publication confirmée : code 1, aucune requête, rien d’écrit que sa télémétrie ; une empreinte fausse : code 2 (D145) ; lever BLOQUE-ECHECS-REMISE remet echecsRemise à 0 dans compteurs.json (D39)', async () => {
    expect(await lancer(['renvoyer', '--remise', '--empreinte', 'abcd1234', '--source', 'un'], active())).toBe(1);
    // Rien d'écrit, hors de la ligne de télémétrie de la commande (D165).
    expect([sortie, appels, readdirSync(d)]).toEqual([['aucune publication confirmée : rien à remettre'], [], ['telemetrie.jsonl']]);
    mkdirSync(join(d, 'registre'), { recursive: true });
    const e = 'a'.repeat(64);
    writeFileSync(join(d, 'registre', 'publications.jsonl'), `{"apres":{"empreinte":"${e}","numero":41},"approbationId":"Axxxxxxxxxxxxxxxxxxx1A","base":{"empreinte":"${e}","numero":0},"cleId":"venus-2026-11","dureeMs":0,"envoiId":"Exxxxxxxxxxxxxxxxxxx1A","le":"2026-11-19T06:00:00.000Z","motif":"premiere","numero":41,"resultat":"applique","type":"complet"}\n`);
    expect(await lancer(['renvoyer', '--remise', '--empreinte', 'abcd1234', '--source', 'un'], active())).toBe(2);
    expect(appels).toEqual([]);
    writeFileSync(join(d, 'compteurs.json'), '{"comptes":{"echecs-remise":2,"injoignable":1},"v":1}\n');
    writeFileSync(join(d, 'BLOQUE-ECHECS-REMISE'), '');
    expect(await lancer(['lever', 'BLOQUE-ECHECS-REMISE', '--source', 'un'], locale())).toBe(0);
    expect(JSON.parse(readFileSync(join(d, 'compteurs.json'), 'utf8'))).toEqual({ v: 1, comptes: { injoignable: 1 } });
  });

  it('recuperer (07v-5a, D182 ; 07v-5b, D188 : --sortie-chaine exigée) : livrée, le site injoignable : le journal ne se lit pas, code 1, une seule requête (journal depuis 0, sans C), rien d’écrit', async () => {
    expect(await lancer(['recuperer', '--source', 'un'], active())).toBe(2);
    expect(await lancer(['recuperer', '--source', 'un', '--sortie-chaine', '/s'], active())).toBe(1);
    expect([sortie, appels.map((u) => u.slice(u.lastIndexOf('/') + 1)), rienSousPublication()]).toEqual([['recuperer : le journal du site ne se lit pas (reessayer reseau) : rien n’est fait ; le suivant relit depuis le n° 0'], ['journal'], true]);
  });

  it('lever, hors de l’interrupteur (coupée) : l’alerte « levé par toi » dans alertes.jsonl, puis le fichier effacé, code 0 ; absent : code 1 ; sans le verrou : code 2', async () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), '');
    expect(await lancer(['lever', 'BLOQUE-REMISE-INCERTAINE', '--source', 'un'], locale({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(existsSync(join(d, 'BLOQUE-REMISE-INCERTAINE'))).toBe(true);
    expect(await lancer(['lever', 'BLOQUE-REMISE-INCERTAINE', '--source', 'un'], locale())).toBe(0);
    expect(await lancer(['lever', 'BLOQUE-REMISE-INCERTAINE', '--source', 'un'], locale())).toBe(1);
    expect(sortie).toEqual(['BLOQUE-REMISE-INCERTAINE levé', 'BLOQUE-REMISE-INCERTAINE n’est pas posé : rien à lever']);
    expect([readdirSync(d), JSON.parse(readFileSync(join(d, 'alertes.jsonl'), 'utf8')).texte, appels]).toEqual([['alertes.jsonl'], 'BLOQUE-REMISE-INCERTAINE levé par toi', []]);
  });
});

describe('07b-4 : approuver, la commande de secours, branchée (PR07b-D14, D15 ; T-PREUVE P3, P5)', () => {
  /** C = 41, son export, et la préparation du lot de 41 à 42 ; rend son nom. */
  function preparation(): string {
    ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
    return deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
  }

  it('P3 : un terminal, les 8 bons caractères : code 0, l’approbation cli, l’alerte approbation-secours au journal, la commande publier affichée, aucune requête', async () => {
    const nom = preparation();
    const montre: string[] = [];
    const terminal = { estTerminal: true, ecrire: (l: string) => void montre.push(l), demander: async () => lirePreparation(d, nom).arrivee.empreinte.slice(0, 8) };
    expect(await lancer(['approuver', nom, '--source', 'un'], active(), { terminal })).toBe(0);
    const [a] = lireApprobations(d);
    expect([a.methode, sortie]).toEqual(['cli', [`approuvée par la commande de secours : ${a.approbationId} ; pour publier : publier ${a.approbationId} --source un`]]);
    expect(montre[0]).toBe(`préparation ${nom}`);
    expect(JSON.parse(readFileSync(join(d, 'alertes.jsonl'), 'utf8')).cause).toBe('approbation-secours');
    expect(appels).toEqual([]);
  });

  it('P5 : sans terminal injecté, celui du processus ; une entrée qui n’est pas un terminal : code 2, rien lu ni écrit', async () => {
    const nom = preparation();
    const avant = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: undefined, configurable: true });
    try {
      expect(await lancer(['approuver', nom, '--source', 'un'], active())).toBe(2);
    } finally {
      if (avant === undefined) delete (process.stdin as { isTTY?: boolean }).isTTY;
      else Object.defineProperty(process.stdin, 'isTTY', avant);
    }
    expect(sortie).toEqual(['[publieur] preuve cli : un terminal est exigé (la commande de secours se lance à la main, jamais par la tâche planifiée) ; rien n’est écrit']);
    expect([existsSync(join(d, 'registre', 'approbations.jsonl')), existsSync(join(d, 'alertes.jsonl'))]).toEqual([false, false]);
  });

  it('T1-4 : la preuve est jugée avant la clé et les vecteurs, pour approuver et pour publier-ecran : code 2 de la preuve, la clé non lue, aucune alerte ni fichier écrit', async () => {
    const nom = preparation();
    const sansCle = active({ RECO_PUBLICATION_CLE_FICHIER: join(racine, 'cle-absente') });
    const avant = readdirSync(d).sort();
    const sansTerminal = { estTerminal: false, ecrire: () => {}, demander: async () => undefined };
    expect(await lancer(['approuver', nom, '--source', 'un'], sansCle, { terminal: sansTerminal })).toBe(2);
    expect(sortie.splice(0)).toEqual(['[publieur] preuve cli : un terminal est exigé (la commande de secours se lance à la main, jamais par la tâche planifiée) ; rien n’est écrit']);
    expect(await lancer(['publier-ecran', nom, '--lot', H64, '--arrivee', H64, '--journal', '0', '--resume', 'r', '--source', 'un'], sansCle)).toBe(2);
    expect(sortie.splice(0)).toEqual(['preuve ui : fichier du jeton : RECO_PUBLICATION_JETON_FICHIER absente']);
    expect([erreur, readdirSync(d).filter((f) => f !== 'telemetrie.jsonl').sort(), existsSync(join(d, 'registre', 'approbations.jsonl')), existsSync(join(d, 'alertes.jsonl'))]).toEqual([[], avant, false, false]);
  });
});

describe('07b-5a : ecran et vue, des lectures hors de l’interrupteur mais sous le verrou (PR07b-D29, D35 ; ECRAN-1)', () => {
  /** Le lot de l'export n° 41 (déposé) à L(1) ; rend son nom. */
  function preparation(): string {
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
    return deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
  }
  /** Chaque chemin sous `publication/`, et pour un fichier son heure et son contenu. */
  const arbre = (): string[] => readdirSync(d, { recursive: true, withFileTypes: true }).map((e) => {
    const p = join(e.parentPath, e.name);
    return e.isFile() ? `${p} ${statSync(p).mtimeMs} ${readFileSync(p, 'base64')}` : p;
  }).sort();

  it('coupée : ecran et vue lisent (code 0) quand publier-ecran, à côté, reste coupée ; rien d’écrit sous publication/, aucune requête', async () => {
    etatVide(); // T1-7 : `ecran` exige l'état des retraits
    const nom = preparation();
    const avant = arbre();
    expect(await lancer(['ecran', '--source', 'un'], locale())).toBe(0);
    expect(await lancer(['vue', nom, '--source', 'un'], locale())).toBe(0);
    expect(await lancer(['publier-ecran', nom, '--lot', H64, '--arrivee', H64, '--journal', '0', '--resume', 'r', '--source', 'un'], locale())).toBe(0);
    expect(sortie).toEqual([
      'C : aucune publication confirmée ; envoi en cours : aucun ; blocages : aucun',
      `préparation ${nom} : lot publication, du n° 41 au n° 42`,
      '[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : publier-ecran ne fait rien',
    ]);
    expect([arbre(), appels, erreur]).toEqual([avant, [], []]);
  });

  it('sans RECO_PUBLICATION_VERROU=1 : ecran et vue sortent en 2, comme toute commande, et n’écrivent rien', async () => {
    const nom = preparation();
    const avant = arbre();
    const sansVerrou = locale({ RECO_PUBLICATION_VERROU: undefined });
    expect([await lancer(['ecran', '--source', 'un'], sansVerrou), await lancer(['vue', nom, '--source', 'un'], sansVerrou)]).toEqual([2, 2]);
    expect([sortie, erreur.map((l) => l.split(' : ')[0]), arbre()]).toEqual([[], ['[publieur] RECO_PUBLICATION_VERROU ne vaut pas 1', '[publieur] RECO_PUBLICATION_VERROU ne vaut pas 1'], avant]);
  });
});
