/**
 * Les preuves de sortie de `05` jouées par l'écoute, et la ligne de `publier-ecran` (plan PR-07b § 3.5 T-ROUTES, la route
 * `/publier` ; § 3.6 T-SORTIE ; § 3.10 T-PUBLIER ; § 5.4 et § 5.9 ; PR07b-D13, D16, D17, D29 ; PR07b-4.2a-a pour les codes) :
 * - PREUVE-AB (preuve 2) : préparer A, changer les données, préparer B ; `/publier` avec le nom, le lot et l'arrivée de A :
 *   le site reçoit A et la publication a l'arrivée de A ; puis le nom de A avec le lot de B : U2, `approbations.jsonl`
 *   inchangé à l'octet, rien de plus au site ;
 * - PREUVE-DC (preuve 3) : deux `/publier` identiques, le second pendant le premier (409 `occupe`), puis après sa fin :
 *   le site a reçu **un** lot, et la seconde réponse est `deja-publiee`, code 0, avec son numéro ;
 * - SORTIE-EC : chaque issue de `publier-ecran` par la route, de son code (PR07b-4.2a-a), `donnees: { numero }` pour
 *   `publiee` et `deja-publiee` seules ; la preuve `ui` refusée (un autre jeton au fichier) : `configuration`, code 2 ;
 *   publication coupée : 503 `publication-coupee`, rien de lancé (E4, D29).
 * La vraie écoute (`ecouter`, les vraies `ROUTES`, le vrai `filsDe`) ; le lanceur joue la commande du fils dans le processus
 * du test, par `principal`, sur l'argv qui suit `scripts/publieur.ts` et l'environnement du fils, le verrou posé comme le
 * `flock` du lanceur le pose. Le site est un double de `fetch` qui applique le lot qu'il reçoit (sa réponse `applique`
 * porte l'arrivée du lot reçu) et garde chaque lot reçu : son journal. Sans base : le vrai site et le vrai `flock` se
 * jouent sur venus (PR-ATELIER), la règle sur le vrai registre ici. Aucune attente réelle (F15) : le double clic se joue
 * sur une promesse tenue par le test.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { ecouter } from '../../src/publieur/ecoute.ts';
import type { DependancesEcoute } from '../../src/publieur/ecoute.ts';
import { principal } from '../../src/publieur/principal.ts';
import { ajouterPublication, lireApprobations, lirePreparation, lirePublications } from '../../src/publieur/registres.ts';
import { iso, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { deposerPreparation } from './aidesEnvoi.ts';
import { ecrireCle } from './siteDeTest.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const RESUME = 'lot publication, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1';
type Json = Record<string, unknown>;
/** Le double du site : les lots reçus (son journal) ; `retenir` tient la réponse ; `recu` dit qu'un lot est arrivé ; muet : aucune réponse. */
interface Site { lots: Json[]; retenir?: Promise<void>; recu?: () => void; muet?: boolean }

let racine: string;
let d: string;
let site: Site;
const serveurs: Server[] = [];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'preuves-sortie-'));
  d = join(racine, 'publication');
  mkdirSync(d);
  writeFileSync(join(racine, 'jeton'), `${JETON}\n`);
  site = { lots: [] };
});
afterEach(async () => {
  for (const s of serveurs.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  rmSync(racine, { recursive: true, force: true });
});

/** Le site : il applique le lot reçu, sous le numéro et l'empreinte de son arrivée. */
const fetchDuSite = (async (url: string, init: RequestInit) => {
  if (!url.endsWith('/api/_publication/lot')) throw new Error(`requête non attendue : ${url}`);
  const corps = JSON.parse(gunzipSync(init.body as Buffer).toString('utf8')) as { apres: { numero: number; empreinte: string } };
  site.lots.push(corps);
  site.recu?.();
  await site.retenir;
  if (site.muet) throw new TypeError('fetch failed');
  return new Response(JSON.stringify({ resultat: 'applique', numero: corps.apres.numero, empreinte: corps.apres.empreinte, copie: 'ecrite', instantane: 'servi' }), { status: 200 });
}) as unknown as typeof fetch;

/** Le fils joué dans le processus : `principal` sur l'argv qui suit le script, l'environnement du fils, le verrou du `flock`. */
const lancer: DependancesEcoute['lancer'] = async (fils, o) => {
  const lignes: string[] = [];
  const code = await principal(fils.argv.slice(fils.argv.indexOf(process.execPath) + 2), {
    env: { ...fils.env, RECO_PUBLICATION_VERROU: '1' }, sortie: (l) => void lignes.push(l), erreur: o.journal, horloge: () => T0, fetch: fetchDuSite,
  });
  return { etat: 'fini', code, signal: null, stdout: lignes.map((l) => `${l}\n`).join('') };
};

/** L'écoute du publieur actif sur le port 0 ; `poster` l'appelle avec le bon jeton. */
async function ouvrir(o: { publicationCoupee?: boolean; lancer?: DependancesEcoute['lancer'] } = {}) {
  const cle = ecrireCle(racine, 'venus');
  const env = {
    PATH: process.env.PATH, RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_JETON_FICHIER: join(racine, 'jeton'),
  };
  const journal: string[] = [];
  const s = await ecouter(
    { port: 0, jeton: JETON, source: 'un', sortieChaine: join(racine, 'output'), dossier: d, publicationCoupee: o.publicationCoupee ?? false },
    { env, journal: (l) => void journal.push(l), lancer: o.lancer ?? lancer },
  );
  serveurs.push(s);
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const poster = async (corps: unknown) => {
    const r = await fetch(`${url}/publier`, { method: 'POST', body: JSON.stringify(corps), headers: { authorization: `Bearer ${JETON}` } });
    return { statut: r.status, corps: await r.text() };
  };
  return { poster, journal };
}

/** C = 41 (L(0)) au registre. */
const c41 = (): void => ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
/** La préparation du lot de C (41, L(0), avec son export : U7 ter recalcule la vue) vers `arrivee`, au n° 42 ; rend son nom. */
const preparer = (arrivee: number): string => (mkdirSync(join(d, 'exports'), { recursive: true }), writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse), deposerPreparation(d, lot(L(0), L(arrivee), point(41, L(0)), [], { approbation: false }), L(arrivee)));
/** Le corps de `/publier` pour ce qu'Étienne a vu de la préparation `nom`. */
function vueDe(nom: string): { preparation: string; lot: string; arrivee: string; journal: number; resume: string } {
  const p = lirePreparation(d, nom);
  return { preparation: nom, lot: p.lotSha256, arrivee: p.arrivee.empreinte, journal: 0, resume: RESUME };
}
/** La ligne rendue : le statut, puis la commande, le code, l'issue et les données. */
const lue = (r: { statut: number; corps: string }) => {
  const l = JSON.parse(r.corps) as Json;
  return [r.statut, l.commande, l.code, l.issue, l.donnees];
};
const approbations = (): Buffer => readFileSync(join(d, 'registre', 'approbations.jsonl'));

describe('PREUVE-AB (preuve 2) : une approbation de A ne publie jamais B', () => {
  it('A puis B préparées : /publier de A publie A ; le nom de A avec le lot de B : U2, rien d’écrit, rien au site', async () => {
    c41();
    const a = preparer(1);
    const b = preparer(2); // les données ont changé : B part du même C vers une autre arrivée
    const { poster } = await ouvrir();
    expect(lue(await poster(vueDe(a)))).toEqual([200, 'publier-ecran', 0, 'publiee', { numero: 42 }]);
    expect(site.lots.map((l) => l.apres)).toEqual([point(42, L(1))]);
    expect(lirePublications(d).map((l) => [l.numero, l.apres.empreinte])).toEqual([[41, point(41, L(0)).empreinte], [42, point(42, L(1)).empreinte]]);
    const lotA = lirePreparation(d, a).lotSha256;
    expect(lireApprobations(d).map((l) => [l.decision, l.lotSha256, l.methode, l.resume])).toEqual([['approuvee', lotA, 'ui', RESUME], ['utilisee', lotA, 'ui', RESUME]]);

    const avant = approbations();
    const r = await poster({ ...vueDe(a), lot: lirePreparation(d, b).lotSha256 });
    expect(lue(r)).toEqual([200, 'publier-ecran', 1, 'refus', undefined]);
    expect(JSON.parse(r.corps).texte).toMatch(/ce que tu as vu n’est plus cette préparation/);
    expect([approbations().equals(avant), site.lots.length]).toEqual([true, 1]);
    // Chaque commande de l'écran a sa ligne de télémétrie d'envoi, comme `publier` (D165).
    const telemetrie = readFileSync(join(d, 'telemetrie.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Json);
    expect(telemetrie.map((t) => [t.etape, t.issue, t.numero])).toEqual([['envoi_publication', 'fait', 42], ['envoi_publication', 'refus', 42]]);
  });
});

describe('PREUVE-DC (preuve 3) : un double clic donne une seule publication', () => {
  it('le second pendant le premier : 409 occupe ; après sa fin : deja-publiee sous le même numéro ; le site a reçu un lot', async () => {
    c41();
    const a = preparer(1);
    const { poster } = await ouvrir();
    let tenir!: () => void;
    site.retenir = new Promise((r) => (tenir = r));
    const recu = new Promise<void>((r) => (site.recu = r));
    const premier = poster(vueDe(a));
    await recu;
    expect(await poster(vueDe(a))).toEqual({ statut: 409, corps: '{"erreur":"occupe"}' });
    tenir();
    expect(lue(await premier)).toEqual([200, 'publier-ecran', 0, 'publiee', { numero: 42 }]);
    const second = await poster(vueDe(a));
    expect(lue(second)).toEqual([200, 'publier-ecran', 0, 'deja-publiee', { numero: 42 }]);
    expect(JSON.parse(second.corps).texte).toBe(`préparation ${a} : déjà publiée sous le n° 42`);
    // Une seule approbation : sa ligne `approuvee`, puis `utilisee` par le seul envoi.
    expect([site.lots.length, lirePublications(d).map((l) => l.numero), lireApprobations(d).map((l) => l.decision)]).toEqual([1, [41, 42], ['approuvee', 'utilisee']]);
  });
});

describe('SORTIE-EC (T-SORTIE, PR07b-4.2a-a) : chaque issue de publier-ecran, de son code, par la route', () => {
  it('le site muet : en-cours, code 1, sans donnees, l’envoi en cours dans apres ; U1 : refus, code 1', async () => {
    c41();
    const a = preparer(1);
    site.muet = true;
    const { poster } = await ouvrir();
    const r = await poster(vueDe(a));
    expect(lue(r)).toEqual([200, 'publier-ecran', 1, 'en-cours', undefined]);
    expect(JSON.parse(r.corps).apres).toEqual({ c: 41, blocages: [], envoiEnCours: true });
    expect(lue(await poster({ ...vueDe(a), preparation: '41-000000000000' }))).toEqual([200, 'publier-ecran', 1, 'refus', undefined]);
  });

  it('la preuve ui refusée (un autre jeton au fichier) : configuration, code 2, rien d’écrit, rien au site', async () => {
    c41();
    const a = preparer(1);
    writeFileSync(join(racine, 'jeton'), `${JETON.slice(0, -1)}B\n`);
    const { poster } = await ouvrir();
    expect(lue(await poster(vueDe(a)))).toEqual([200, 'publier-ecran', 2, 'configuration', undefined]);
    expect([lireApprobations(d), site.lots]).toEqual([[], []]);
  });

  it('C-1 (U7 bis) : le `journal` du corps atteint le clic : un autre nombre que celui du journal refuse, sans rien envoyer', async () => {
    c41();
    const a = preparer(1);
    const { poster } = await ouvrir();
    expect(lue(await poster({ ...vueDe(a), journal: 1 }))).toEqual([200, 'publier-ecran', 1, 'refus', undefined]);
    expect([lireApprobations(d), site.lots]).toEqual([[], []]);
  });

  it('E4 (D29) : publication coupée, /publier rend 503 publication-coupee sans rien lancer', async () => {
    c41();
    const a = preparer(1);
    let lances = 0;
    const { poster } = await ouvrir({ publicationCoupee: true, lancer: async (f, o) => ((lances += 1), lancer(f, o)) });
    expect(await poster(vueDe(a))).toEqual({ statut: 503, corps: '{"erreur":"publication-coupee"}' });
    expect([lances, site.lots]).toEqual([0, []]);
  });
});
