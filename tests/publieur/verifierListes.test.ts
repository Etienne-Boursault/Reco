/**
 * La vérification de la machine et les listes d'écoute (plan PR-LISTES L-9 et § 4, tranche 3, 31/12/2026), sans base,
 * sur le modèle de `verifierVignettes.test.ts` : les réponses d'`etat` sont écrites ici, le client du site aussi ;
 * les fichiers des listes sont ceux d'exemple, ou un dossier de fixtures. Une ligne du § 4, un cas au moins.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { lireConditions } from '../../src/publieur/alertes.ts';
import { clientDeCle } from '../../src/publieur/client.ts';
import type { Client } from '../../src/publieur/client.ts';
import { principal } from '../../src/publieur/principal.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import type { EtatLu, Issue } from '../../src/publieur/reponses.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import type { ContexteVerifier } from '../../src/publieur/verifier.ts';
import { texteDesListes } from '../../src/server/publication/depot.ts';
import { listesExemple } from '../aides/listesExemple.ts';
import { T0 } from '../bdd/aidesAppliquer.ts';
import { portsDeTest } from './portsDeTest.ts';
import type { PortsDeTest } from './portsDeTest.ts';
import { CLE_VENUS, ecrireCle } from './siteDeTest.ts';

// La racine du publieur est celle des listes d'exemple : les vraies vont quitter Git (31/12/2026).
vi.mock('../../src/publieur/recuperer.ts', async (original) => ({
  ...(await original<object>()),
  RACINE: (await import('../aides/listesExemple.ts')).LISTES_EXEMPLE,
}));

const SOURCE = 'un-bon-moment';
const MIN = 60_000;
// Le SHA-256 se calcule ici par node:crypto, jamais par le module testé (F6).
const sha = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');

const SPOTIFY = 'tools/data/playlists_spotify.json';
const DEEZER = 'tools/data/playlists_deezer.json';
const SC = 'tools/data/senscritique.json';
const URL_FILM = 'https://www.senscritique.com/liste/f/1';
const toutes = (id: unknown, titres: string[]) => ({ playlists: { 'Toutes les recos musicales': { id, titres } } });
const film = (url: string) => ({ listes: { film: { id: 1, url, ajoutees: ['jaws-1975'] } } });
/** Les octets attendus des fixtures, écrits à la main : les mêmes fichiers donnent les mêmes octets. */
const OCTETS = '{"toutes":{"nom":"Toutes les recos musicales","saison":null,"spotify":"https://open.spotify.com/playlist/aT","deezer":"https://www.deezer.com/fr/playlist/9",'
  + `"titres":{"spotify":2,"deezer":1}},"saisons":[],"senscritique":[{"genre":"film","url":"${URL_FILM}","oeuvres":["jaws-1975"]}]}`;

const INEXPLOITABLES = (refus: string): string => `les listes d’écoute ne partent pas au site (${refus}) : le site garde les siennes ; corriger, la vérification suivante les envoie`;
const DURABLE = 'les listes d’écoute ne partent pas au site : il répond « réessayer » à leur dépôt depuis 6 vérifications de suite au moins ; le site garde les siennes, et chaque vérification les redépose';
const PLUS_ANCIEN = '[publieur] vérification : etat ne dit pas quelles listes d’écoute le site a (site plus ancien) : rien n’est envoyé';

let d: string;
let racine: string;
let t: number;
let ports: PortsDeTest;
let journal: string[];
let depots: string[];
let lu: Issue<EtatLu>;
let reponse: Issue;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'verifier-listes-'));
  racine = join(d, 'depot');
  mkdirSync(join(racine, 'tools', 'data'), { recursive: true });
  fichier(SPOTIFY, toutes('aT', ['x', 'y']));
  fichier(DEEZER, toutes(9, ['x']));
  fichier(SC, film(URL_FILM));
  t = T0;
  ports = portsDeTest();
  journal = [];
  depots = [];
  reponse = { conduite: 'confirmer', valeur: { resultat: 'deposee' } };
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(d, { recursive: true, force: true });
});

/** Écrit un fichier des fixtures : un texte tel quel, `undefined` le retire. */
function fichier(chemin: string, contenu: unknown): void {
  if (contenu === undefined) rmSync(join(racine, chemin));
  else writeFileSync(join(racine, chemin), typeof contenu === 'string' ? contenu : JSON.stringify(contenu));
}

/** Une réponse d'`etat` du site vide, au modèle de la machine :`listes` à `null` ; `plus` la change. */
function etat(plus: Record<string, unknown> = {}): Issue<EtatLu> {
  const valeur = SCHEMA_ETAT.parse({
    v: 1, source: SOURCE, modele: MODELE, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
    base: { statut: 'lue', numero: 0, empreinteEnregistree: EMPREINTE_VIDE, empreinteRecalculee: EMPREINTE_VIDE, modele: 1, publieLe: 'x', paquetMax: 2 ** 25 },
    colonnesEnDesaccord: { nombre: 0, exemples: [] }, instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' }, service: { etat: 'ok', causes: [] },
    limites: { compresse: 2 ** 23, decompresse: 2 ** 25, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false, vignettesAbsentes: null, listes: null, ...plus,
  });
  return { conduite: 'confirmer', valeur };
}
/** `etat` d'un site plus ancien : sans le champ `listes`. */
function ancien(): Issue<EtatLu> {
  const e = etat() as Extract<Issue<EtatLu>, { conduite: 'confirmer' }>;
  delete e.valeur.listes;
  return e;
}

const client = (source = SOURCE): Client => ({
  source, nouvelId: () => 'R'.repeat(21) + 'A',
  etat: async () => lu,
  deposerListes: async (o: Buffer) => {
    depots.push(o.toString());
    return reponse;
  },
}) as unknown as Client;
const ctx = (c: Client = client()): ContexteVerifier => ({ dossier: d, client: c, ports, cleId: 'k', horloge: () => t, url: 'https://reco.test', ecrire: (l) => void journal.push(l), racine });

/** Une vérification, dix minutes après la précédente, `etat` rendant `e` ; rend les alertes des listes qu'elle a dites. */
async function passe(e: Issue<EtatLu> = etat(), c = client()): Promise<string[]> {
  lu = e;
  t += 10 * MIN;
  ports.vues.length = 0;
  await verifier(ctx(c));
  return ports.vues.filter((x) => x.startsWith('listes : '));
}
const dite = (): string | undefined => lireConditions(d).listes?.texte;
const REESSAYER: Issue = { conduite: 'reessayer', code: 'base', cause: 'base' };

describe('PR-LISTES § 4 : la machine envoie les listes quand le site n’a pas les siennes', () => {
  it('sans racine donnée, les fichiers lus à la racine du publieur, pas au dossier courant : le corps passe le schéma strict du site, et porte les listes des pages', async () => {
    // La racine du publieur (ici remplacée par celle des listes d'exemple) est bien celle du dépôt.
    const { RACINE } = await vi.importActual<typeof import('../../src/publieur/recuperer.ts')>('../../src/publieur/recuperer.ts');
    expect(RACINE).toBe(join(import.meta.dirname, '..', '..'));
    vi.spyOn(process, 'cwd').mockReturnValue(d);
    lu = etat();
    await verifier({ ...ctx(), racine: undefined });
    expect(depots).toHaveLength(1);
    expect(() => texteDesListes(Buffer.from(depots[0]))).not.toThrow();
    expect(JSON.parse(depots[0])).toEqual(JSON.parse(JSON.stringify(listesExemple())));
    expect(JSON.parse(depots[0]).toutes.titres).toEqual({ spotify: 5, deezer: 5 });
  });

  it('listes à null : dépôt et ligne au journal ; au même sha256 : aucun dépôt ; à un autre : dépôt, des mêmes octets', async () => {
    expect(await passe()).toEqual([]);
    expect(depots).toEqual([OCTETS]);
    expect(journal).toEqual([`[publieur] vérification : listes d’écoute au site (deposee, ${Buffer.byteLength(OCTETS)} octets, sha256 ${sha(Buffer.from(OCTETS)).slice(0, 8)})`]);
    await passe(etat({ listes: sha(Buffer.from(OCTETS)) }));
    expect(depots).toHaveLength(1);
    await passe(etat({ listes: 'a'.repeat(64) }));
    expect(depots).toEqual([OCTETS, OCTETS]);
  });

  it('champ absent d’etat (site plus ancien) : aucun dépôt, une ligne au journal ; une condition déjà dite le reste', async () => {
    expect(await passe(ancien())).toEqual([]);
    expect(journal).toEqual([PLUS_ANCIEN]);
    fichier(SC, undefined);
    await passe();
    expect(await passe(ancien())).toEqual([]);
    expect(dite()).toBe(INEXPLOITABLES(`${SC} : absent`));
    expect(depots).toEqual([]);
  });

  it('source sans listes : rien, ni dépôt ni ligne au journal', async () => {
    expect(await passe(etat({ source: 'autre' }), client('autre'))).toEqual([]);
    expect([depots, journal]).toEqual([[], []]);
  });

  it('source sans listes, une condition déjà dite : « terminé », rien ne la garde', async () => {
    fichier(SC, undefined);
    await passe();
    expect(await passe(etat({ source: 'autre' }), client('autre'))).toEqual([`listes : terminé : ${INEXPLOITABLES(`${SC} : absent`)}`]);
    expect([depots, dite()]).toEqual([[], undefined]);
  });

  it('un dépôt en défaut, une condition déjà dite : elle le reste, sans « terminé »', async () => {
    fichier(SC, undefined);
    await passe();
    fichier(SC, film(URL_FILM));
    reponse = { conduite: 'defaut', code: 'depot-refuse', cause: 'defaut' };
    expect(await passe()).toEqual([]);
    expect([depots, dite()]).toEqual([[OCTETS], INEXPLOITABLES(`${SC} : absent`)]);
  });

  const coupe = '{"playlists":';
  it.each<[string, unknown, string]>([
    [SPOTIFY, undefined, 'absent'],
    [SPOTIFY, coupe, 'illisible (JSON invalide)'],
    [SPOTIFY, toutes('a/b', []), 'entrée « Toutes les recos musicales » mal formée'],
    [DEEZER, undefined, 'absent'],
    [DEEZER, coupe, 'illisible (JSON invalide)'],
    [DEEZER, toutes(9, 'x' as unknown as string[]), 'entrée « Toutes les recos musicales » mal formée'],
    [SC, undefined, 'absent'],
    [SC, coupe, 'illisible (JSON invalide)'],
    [SC, film('https://ailleurs.test/1'), 'entrée « listes.film » mal formée'],
    [SPOTIFY, { playlists: {} }, 'la playlist « Toutes les recos musicales » manque'],
    [SC, { listes: {} }, 'aucune liste « recommandés »'],
  ])('%s (%#) : aucun dépôt ; une alerte qui le nomme, une seule fois ; corrigé, « terminé » et dépôt', async (chemin, contenu, raison) => {
    fichier(chemin, contenu);
    expect(await passe()).toEqual([`listes : ${INEXPLOITABLES(`${chemin} : ${raison}`)}`]);
    expect(await passe()).toEqual([]);
    expect(depots).toEqual([]);
    fichier(SPOTIFY, toutes('aT', ['x', 'y']));
    fichier(DEEZER, toutes(9, ['x']));
    fichier(SC, film(URL_FILM));
    expect(await passe()).toEqual([`listes : terminé : ${INEXPLOITABLES(`${chemin} : ${raison}`)}`]);
    expect(depots).toEqual([OCTETS]);
  });

  it('F17 : la taille se juge avant l’envoi : 262 144 octets partent, 262 145 sont refusés avec leur compte', async () => {
    const bourre = 262_144 - Buffer.byteLength(OCTETS);
    fichier(SC, film(URL_FILM + 'x'.repeat(bourre)));
    expect(await passe()).toEqual([]);
    expect(depots.map((x) => Buffer.byteLength(x))).toEqual([262_144]);
    fichier(SC, film(URL_FILM + 'x'.repeat(bourre + 1)));
    expect(await passe()).toEqual([`listes : ${INEXPLOITABLES('262145 octets à envoyer, 262144 au plus')}`]);
    expect(depots).toHaveLength(1);
  });

  it('« réessayer » cinq fois : rien ; la sixième : une alerte, pas à la septième ; déposées : « terminé »', async () => {
    reponse = REESSAYER;
    for (let i = 1; i <= 5; i += 1) expect(await passe()).toEqual([]);
    expect(journal.at(-1)).toBe('[publieur] vérification : dépôt des listes d’écoute à réessayer (base), 5 fois de suite');
    expect(await passe()).toEqual([`listes : ${DURABLE}`]);
    expect(await passe()).toEqual([]);
    expect(depots).toHaveLength(7);
    reponse = { conduite: 'confirmer', valeur: { resultat: 'deja-deposee' } };
    expect(await passe()).toEqual([`listes : terminé : ${DURABLE}`]);
    // Le compte est reparti de zéro.
    reponse = REESSAYER;
    for (let i = 1; i <= 5; i += 1) expect(await passe()).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['le site a déjà ces octets', () => passe(etat({ listes: sha(Buffer.from(OCTETS)) }))],
    ['un fichier devenu absent', async () => { fichier(SC, undefined); await passe(); fichier(SC, film(URL_FILM)); }],
    ['un dépôt en défaut', async () => { reponse = { conduite: 'defaut', code: 'depot-refuse', cause: 'defaut' }; await passe(); }],
  ])('« de suite » : %s entre deux « réessayer » remet le compte à zéro', async (_nom, entre) => {
    reponse = REESSAYER;
    for (let i = 1; i <= 5; i += 1) await passe();
    await entre();
    reponse = REESSAYER;
    expect(await passe()).toEqual([]);
    expect(ports.comptes.get('listes')).toBe(1);
  });

  it('un « réessayer » ne change ni l’issue de la vérification ni les causes qu’elle compte', async () => {
    reponse = { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' };
    lu = etat();
    for (let i = 1; i <= 3; i += 1) expect(await verifier(ctx())).toEqual({ fait: true, texte: 'vérification : V2' });
    expect([...ports.comptes]).toEqual([['listes', 3]]);
    expect(ports.vues).toEqual([]);
  });

  it('un dépôt refusé (403), par le vrai client : sa seule alerte, aucune condition, la vérification finit comme sans lui', async () => {
    const cle = ecrireCle(d, 'venus');
    const e = etat() as Extract<Issue<EtatLu>, { conduite: 'confirmer' }>;
    const fetch = (async (url: string) => (url.endsWith('/etat')
      ? new Response(JSON.stringify(e.valeur))
      : new Response(JSON.stringify({ erreur: 'depot-refuse', message: 'non' }), { status: 403 }))) as unknown as typeof globalThis.fetch;
    const c = clientDeCle({ url: 'http://venus.test', cleId: CLE_VENUS, cle: cle.privee, source: SOURCE, ports, fetch, horloge: () => t });
    expect(await verifier(ctx(c))).toEqual({ fait: true, texte: 'vérification : V2' });
    expect(ports.vues).toHaveLength(1);
    expect(ports.vues[0].startsWith('defaut : listes : 403 depot-refuse')).toBe(true);
    expect(lireConditions(d)).toEqual({});
  });

  it('les conditions des autres étapes restent les leurs, à côté de celle des listes', async () => {
    fichier(SC, undefined);
    await passe(etat({ buildIdVide: true }));
    expect(Object.keys(lireConditions(d)).sort()).toEqual(['build-id-vide', 'listes']);
  });

  const enErreur = { statut: 'erreur', motif: 'm' };
  it.each<[string, Issue<EtatLu> | (() => Issue<EtatLu>)]>([
    ['V0, la base en erreur', () => etat({ base: enErreur })],
    ['V0, les publications refusées', () => etat({ publicationsPermises: false })],
    ['V0b, le site à un autre modèle', () => etat({ modele: MODELE + 1 })],
    ['etat sans réponse', { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' }],
    ['un blocage posé', () => { writeFileSync(join(d, 'BLOQUE-ECHECS-REMISE'), ''); return etat(); }],
  ])('%s : aucun dépôt, ni « terminé » : la condition reste dite', async (_nom, e) => {
    fichier(SC, undefined);
    await passe();
    fichier(SC, film(URL_FILM));
    expect(await passe(typeof e === 'function' ? e() : e)).toEqual([]);
    expect(depots).toEqual([]);
    expect(dite()).toBe(INEXPLOITABLES(`${SC} : absent`));
  });

  it('agir s’arrête (V6, son alerte lève) : aucun dépôt, et l’arrêt remonte', async () => {
    const signaler = ports.alertes.signaler;
    ports.alertes.signaler = (cause, texte, ...reste) => {
      if (cause === 'historique') throw new Error('alerte non écrite');
      return signaler(cause, texte, ...reste);
    };
    const autre = { statut: 'lue', numero: 0, empreinteEnregistree: 'b'.repeat(64), empreinteRecalculee: 'b'.repeat(64), modele: 1, publieLe: 'x', paquetMax: 2 ** 25 };
    await expect(passe(etat({ base: autre }))).rejects.toThrow('alerte non écrite');
    expect(depots).toEqual([]);
  });

  it('RECO_PUBLICATION=0 : verifier ne fait aucune requête', async () => {
    const fetch = vi.fn();
    const code = await principal(['verifier', '--source', SOURCE], {
      env: { RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1' },
      sortie: () => {}, erreur: () => {}, horloge: () => T0, fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(code).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});
