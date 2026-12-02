/**
 * Tests de `src/server/bord-action.mjs` : `POST /bord/action`, les formulaires
 * du tableau de bord (clic « C’est fait » du commentaire YouTube, « Supprimer
 * le lien » d’un lien mort ; décision du 2026-12-01, tableau de bord sur le
 * site). Chaque cas a été vu rouge (module absent) puis vert.
 *
 * Requête et réponse sont des doublures (`_bord_aide.ts`). Toute écriture va
 * dans un dossier temporaire ; le vrai `tools/output/bord-site/` ne doit pas
 * changer (dernier test).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { acquitter, ajouter, cheminActions, remettre } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminResume, ecrireResume } from '../../src/lib/bord/resume-garde.mjs';
import {
  CLE, ENV, HOTE, appeler, journalMuet, racineTemporaire, resumeTemoin,
} from './_bord_aide';

let racine: string;
beforeEach(() => { racine = racineTemporaire(); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const GUID = 'yt-exemple12345'; // épisode du témoin dont le commentaire YouTube est « a-faire »
const LIEN_MORT = 'https://exemple.invalid/film/mort'; // lien mort retirable du témoin

const monter = (extra: Record<string, unknown> = {}) => {
  const journal = journalMuet();
  return { agir: creerAction({ racine, env: ENV, journal, ...extra }), journal };
};
const formulaire = (champs: Record<string, string>) => new URLSearchParams(champs).toString();
const clic = (agir: any, champs: Record<string, string>, entetes: Record<string, string> = HOTE) =>
  appeler(agir, { entetes, corps: formulaire({ cle: CLE, ...champs }) });
const garderLeResume = (resume: Record<string, unknown> = resumeTemoin()) => ecrireResume(racine, resume);
const actionsSurDisque = () => JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
const rienEcrit = () => expect(existsSync(cheminActions(racine))).toBe(false);

describe('la clé, d’abord, dans le corps : 404 sinon', () => {
  beforeEach(() => garderLeResume());

  it.each([
    ['sans le champ `cle`', { type: 'youtube-fait', cible: GUID }],
    ['avec une fausse clé', { cle: `${CLE}x`, type: 'youtube-fait', cible: GUID }],
    ['avec une clé trop courte', { cle: 'a', type: 'youtube-fait', cible: GUID }],
  ])('%s : 404, rien n’est écrit', async (_nom, champs) => {
    const { agir } = monter();
    const r = await appeler(agir, { entetes: HOTE, corps: formulaire(champs) });
    expect(r.statut).toBe(404);
    rienEcrit();
  });

  it('la clé n’est PAS lue dans l’en-tête ni dans l’adresse : seul le corps compte', async () => {
    const { agir } = monter();
    const r = await appeler(agir, {
      entetes: { ...HOTE, 'x-reco-cle': CLE },
      corps: formulaire({ type: 'youtube-fait', cible: GUID }),
    });
    expect(r.statut).toBe(404);
  });

  it('sans clé configurée : 404, et le corps n’est pas lu', async () => {
    const { agir } = monter({ env: {} });
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(404);
    expect(r.req.lu).toBe(false);
  });

  it.each(['GET', 'PUT', 'DELETE'])('la méthode %s reçoit 404, corps non lu', async (methode) => {
    const { agir } = monter();
    const r = await appeler(agir, { methode, entetes: HOTE });
    expect(r.statut).toBe(404);
    expect(r.req.lu).toBe(false);
  });

  it('un corps annoncé au-dessus de 2 Kio : 404 (rien n’est appris sans clé), non lu', async () => {
    const { agir } = monter();
    const r = await appeler(agir, { entetes: { ...HOTE, 'content-length': '2049' } });
    expect(r.statut).toBe(404);
    expect(r.req.lu).toBe(false);
    expect(r.entetes.Connection).toBe('close');
  });

  it('un corps qui dépasse 2 Kio en route, un corps trop lent ou un client parti : 404 ou rien', async () => {
    const { agir } = monter({ delaiMs: 20 });
    expect((await appeler(agir, { entetes: HOTE, corps: 'x'.repeat(2049), morceau: 512 })).statut).toBe(404);
    expect((await appeler(agir, { entetes: HOTE, corps: 'cle=', fin: 'jamais' })).statut).toBe(404);
    expect((await appeler(agir, { entetes: HOTE, fin: 'coupe' })).statut).toBeUndefined();
    rienEcrit();
  });

  it('un corps de 2 Kio pile passe la lecture : sans clé, c’est alors un 404 comme les autres', async () => {
    const { agir } = monter();
    expect((await appeler(agir, { entetes: HOTE, corps: 'x'.repeat(2048) })).statut).toBe(404);
  });

  it('le 404 passe par le rappel `introuvable` du serveur', async () => {
    const { agir } = monter();
    let appele = false;
    await appeler(agir, { methode: 'GET' }, () => { appele = true; });
    expect(appele).toBe(true);
  });

  it('sans rappel, un 404 vide', async () => {
    const { agir } = monter();
    expect((await appeler(agir, { methode: 'GET' })).statut).toBe(404);
  });
});

describe('même hôte exigé : 403', () => {
  beforeEach(() => garderLeResume());
  const champs = { type: 'youtube-fait', cible: GUID };

  it.each([
    ['un autre hôte', { host: 'unebonnere.co', origin: 'https://autre.example' }],
    ['`Origin: null` (page sans référent)', { host: 'unebonnere.co', origin: 'null' }],
    ['aucun `Origin`', { host: 'unebonnere.co' }],
    ['`Sec-Fetch-Site: cross-site`', { ...HOTE, 'sec-fetch-site': 'cross-site' }],
    ['`Sec-Fetch-Site: same-site`', { ...HOTE, 'sec-fetch-site': 'same-site' }],
  ])('%s : 403, rien n’est écrit', async (_nom, entetes) => {
    const { agir } = monter();
    const r = await clic(agir, champs, entetes);
    expect(r.statut).toBe(403);
    rienEcrit();
  });

  it('la clé fausse l’emporte sur l’origine : 404, pas 403 (rien n’est appris sans clé)', async () => {
    const { agir } = monter();
    const r = await appeler(agir, {
      entetes: { host: 'unebonnere.co', origin: 'https://autre.example' },
      corps: formulaire({ cle: 'fausse-fausse-fausse', ...champs }),
    });
    expect(r.statut).toBe(404);
  });

  it('`Sec-Fetch-Site: same-origin` avec le bon `Origin` passe', async () => {
    const { agir } = monter();
    const r = await clic(agir, champs, { ...HOTE, 'sec-fetch-site': 'same-origin' });
    expect(r.statut).toBe(303);
  });
});

describe('le type et la cible : liste fermée, et la cible doit figurer dans le résumé gardé', () => {
  it.each([
    ['sans type', {}],
    ['un type inconnu', { type: 'supprimer-tout' }],
    ['un type hérité de `Object`', { type: 'constructor' }],
  ])('%s : 400', async (_nom, champs) => {
    garderLeResume();
    const { agir } = monter();
    const r = await clic(agir, { cible: GUID, ...champs });
    expect(r.statut).toBe(400);
    rienEcrit();
  });

  it('sans cible : 409, rien d’écrit', async () => {
    garderLeResume();
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait' });
    expect(r.statut).toBe(409);
    rienEcrit();
  });

  it('un résumé absent : refus 409, rien d’écrit', async () => {
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(409);
    rienEcrit();
  });

  it('un résumé gardé illisible : refus 409, et le fichier n’est pas touché', async () => {
    mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
    writeFileSync(cheminResume(racine), '{ tronqué');
    const { agir } = monter();
    const r = await clic(agir, { type: 'retirer-lien', cible: LIEN_MORT });
    expect(r.statut).toBe(409);
    expect(readFileSync(cheminResume(racine), 'utf8')).toBe('{ tronqué');
    rienEcrit();
  });

  it.each([
    ['un guid que le résumé ne montre pas', 'youtube-fait', 'yt-inconnu'],
    ['un épisode dont le commentaire est déjà « fait »', 'youtube-fait', 'yt-exemple67890'],
    ['un lien que le résumé ne liste pas', 'retirer-lien', 'https://exemple.invalid/autre'],
    ['un lien mort listé mais sans bouton (« à corriger à la main »)', 'retirer-lien', 'http://exemple.invalid/ancien-lien'],
    ['le guid d’un épisode envoyé comme lien', 'retirer-lien', GUID],
    ['un lien mort envoyé comme guid d’épisode', 'youtube-fait', LIEN_MORT],
  ])('%s : 409, rien d’écrit', async (_nom, type, cible) => {
    garderLeResume();
    const { agir } = monter();
    const r = await clic(agir, { type, cible });
    expect(r.statut).toBe(409);
    rienEcrit();
  });

  it('un résumé dont les blocs `reseaux` et `liensMorts` sont inconnus (null) : refus', async () => {
    garderLeResume(resumeTemoin({ reseaux: null, liensMorts: null }));
    const { agir } = monter();
    expect((await clic(agir, { type: 'youtube-fait', cible: GUID })).statut).toBe(409);
    expect((await clic(agir, { type: 'retirer-lien', cible: LIEN_MORT })).statut).toBe(409);
  });

  it('une cible que le résumé liste mais que le magasin refuse (adresse non http) : 400', async () => {
    const resume = resumeTemoin();
    resume.liensMorts.liste[0] = { ...resume.liensMorts.liste[0], url: 'ftp://exemple.invalid/x' };
    garderLeResume(resume);
    const { agir } = monter();
    const r = await clic(agir, { type: 'retirer-lien', cible: 'ftp://exemple.invalid/x' });
    expect(r.statut).toBe(400);
    rienEcrit();
  });
});

describe('un clic accepté : 303 vers l’onglet d’origine', () => {
  beforeEach(() => garderLeResume());
  const ONGLETS: [string, string][] = [
    ['general', '/bord'],
    ['audience', '/bord/audience'],
    ['a-faire', '/bord/a-faire'],
    ['episode', '/bord/episode'],
    ['coulisses', '/bord/coulisses'],
  ];

  it('enregistre l’action « demandée » et renvoie à l’onglet, avec la clé dans l’adresse', async () => {
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID, onglet: 'a-faire' });
    expect(r.statut).toBe(303);
    expect(r.entetes.Location).toBe(`/bord/a-faire?cle=${CLE}`);
    expect(actionsSurDisque()).toEqual([
      expect.objectContaining({ type: 'youtube-fait', cible: GUID, etat: 'demandee' }),
    ]);
    expect(r.entetes['Cache-Control']).toBe('no-store');
    expect(r.entetes['Referrer-Policy']).toBe('same-origin');
  });

  it('« Supprimer le lien » d’un lien mort retirable', async () => {
    const { agir } = monter();
    const r = await clic(agir, { type: 'retirer-lien', cible: LIEN_MORT, onglet: 'a-faire' });
    expect(r.statut).toBe(303);
    expect(actionsSurDisque()[0]).toMatchObject({ type: 'retirer-lien', cible: LIEN_MORT });
  });

  it.each(ONGLETS)('l’onglet « %s » renvoie à %s', async (onglet, adresse) => {
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID, onglet });
    expect(r.entetes.Location).toBe(`${adresse}?cle=${CLE}`);
  });

  it.each([
    ['sans onglet', undefined],
    ['une adresse complète', 'https://autre.example/'],
    ['une adresse relative au protocole', '//autre.example'],
    ['un chemin', '../../etc'],
    ['un nom hérité de `Object`', '__proto__'],
    ['un onglet inconnu', 'admin'],
  ])('%s : retour à l’onglet général, jamais de redirection ouverte', async (_nom, onglet) => {
    const { agir } = monter();
    const champs: Record<string, string> = { type: 'youtube-fait', cible: GUID };
    if (onglet !== undefined) champs.onglet = onglet;
    const r = await clic(agir, champs);
    expect(r.statut).toBe(303);
    expect(r.entetes.Location).toBe(`/bord?cle=${CLE}`);
  });

  it('la clé est encodée dans l’adresse de retour', async () => {
    const cle = 'cle avec&des=signes+0123456789';
    const { agir } = monter({ env: { RECO_AUDIENCE_KEY: cle } });
    const r = await appeler(agir, { entetes: HOTE, corps: formulaire({ cle, type: 'youtube-fait', cible: GUID }) });
    expect(r.entetes.Location).toBe(`/bord?cle=${encodeURIComponent(cle)}`);
    expect(r.entetes.Location).not.toContain('&des');
  });

  it('un double clic ne crée qu’une action : le second reçoit le même 303', async () => {
    const { agir } = monter();
    const premier = await clic(agir, { type: 'youtube-fait', cible: GUID, onglet: 'a-faire' });
    const second = await clic(agir, { type: 'youtube-fait', cible: GUID, onglet: 'a-faire' });
    expect(premier.statut).toBe(303);
    expect(second.statut).toBe(303);
    expect(second.entetes.Location).toBe(premier.entetes.Location);
    expect(actionsSurDisque()).toHaveLength(1);
  });

  it('un champ en double dans le corps : seul le premier compte', async () => {
    const { agir } = monter();
    const corps = `cle=${CLE}&type=youtube-fait&cible=${GUID}&cible=autre&type=retirer-lien`;
    const r = await appeler(agir, { entetes: HOTE, corps });
    expect(r.statut).toBe(303);
    expect(actionsSurDisque()).toEqual([expect.objectContaining({ type: 'youtube-fait', cible: GUID })]);
  });
});

describe('« Annuler » : une demande que la chaîne n’a pas encore prise (décision du 2026-12-02)', () => {
  const demander = (cible = GUID) => ajouter(racine, { type: 'youtube-fait', cible }, new Date()).action;
  const annulerClic = (agir: any, champs: Record<string, string>, entetes: Record<string, string> = HOTE) =>
    clic(agir, { type: 'annuler', onglet: 'a-faire', ...champs }, entetes);

  it('retire l’action demandée (sans exiger le résumé) et renvoie à l’onglet', async () => {
    const a = demander();
    const autre = demander('autre');
    const { agir } = monter();
    const r = await annulerClic(agir, { id: a.id });
    expect(r.statut).toBe(303);
    expect(r.entetes.Location).toBe(`/bord/a-faire?cle=${CLE}`);
    expect(actionsSurDisque().map((x: any) => x.id)).toEqual([autre.id]);
  });

  it('refuse, et le dit, une action que la chaîne a déjà reçue (`remise`) : elle s’appliquera', async () => {
    const a = demander();
    remettre(racine, [a.id], new Date());
    const avant = readFileSync(cheminActions(racine), 'utf8');
    const { agir } = monter();
    const r = await annulerClic(agir, { id: a.id });
    expect(r.statut).toBe(409);
    expect(r.texte).toContain('Déjà pris par la chaîne');
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
  });

  it.each([
    ['appliquee', 'Déjà traité par la chaîne'],
    ['refusee', 'Déjà traité par la chaîne'],
  ])('refuse une action que la chaîne a rendue « %s » : 409, « %s » (et non « il s’appliquera »), rien d’écrit', async (etat, message) => {
    const a = demander();
    acquitter(racine, [{ id: a.id, etat, raison: etat === 'refusee' ? 'introuvable' : null }], new Date());
    const avant = readFileSync(cheminActions(racine), 'utf8');
    const { agir } = monter();
    const r = await annulerClic(agir, { id: a.id });
    expect(r.statut).toBe(409);
    expect(r.texte).toContain(message);
    expect(r.texte).not.toContain('il s’appliquera');
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
  });

  it('refuse un identifiant qui n’existe pas : 409, rien d’écrit', async () => {
    demander();
    const avant = readFileSync(cheminActions(racine), 'utf8');
    const { agir } = monter();
    const r = await annulerClic(agir, { id: '0123456789abcdef' });
    expect(r.statut).toBe(409);
    expect(r.texte).toContain('n’existe plus');
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
  });

  it.each([
    ['sans id', undefined],
    ['un id trop court', 'abcdef12'],
    ['des majuscules', 'ABCDEF0123456789'],
    ['un chemin', '../../etc/passwd'],
    ['un id de 17 signes', '0123456789abcdef0'],
  ])('%s : 400, rien n’est écrit', async (_nom, id) => {
    demander();
    const avant = readFileSync(cheminActions(racine), 'utf8');
    const { agir } = monter();
    const r = await annulerClic(agir, id === undefined ? {} : { id });
    expect(r.statut).toBe(400);
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
  });

  it('un magasin illisible : 503, jamais réécrit', async () => {
    mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
    writeFileSync(cheminActions(racine), '{ tronqué');
    const { agir } = monter();
    expect((await annulerClic(agir, { id: '0123456789abcdef' })).statut).toBe(503);
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
  });

  it('comme les autres clics : fausse clé 404, autre origine 403, rien n’est retiré', async () => {
    const a = demander();
    const { agir } = monter();
    const sansCle = await appeler(agir, { entetes: HOTE, corps: formulaire({ cle: 'fausse-fausse-fausse', type: 'annuler', id: a.id }) });
    expect(sansCle.statut).toBe(404);
    const autreOrigine = await annulerClic(agir, { id: a.id }, { host: 'unebonnere.co', origin: 'https://autre.example' });
    expect(autreOrigine.statut).toBe(403);
    expect(actionsSurDisque()).toHaveLength(1);
  });
});

describe('le magasin des clics', () => {
  beforeEach(() => garderLeResume());

  it('illisible : 503, jamais réécrit', async () => {
    mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
    writeFileSync(cheminActions(racine), '{ tronqué');
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(503);
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
  });

  it('plein (200 actions) : 409, aucune n’est évincée', async () => {
    for (let i = 0; i < 200; i += 1) ajouter(racine, { type: 'youtube-fait', cible: `g-${i}` }, new Date());
    const { agir } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(409);
    expect(actionsSurDisque()).toHaveLength(200);
  });

  it('une écriture impossible : 500 journalisé, sans détail dans la réponse', async () => {
    mkdirSync(`${cheminActions(racine)}.tmp`, { recursive: true }); // un dossier à la place du fichier temporaire
    const { agir, journal } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(500);
    expect(r.texte).not.toContain(racine);
    expect(journal.error).toHaveBeenCalled();
  });
});

describe('le vrai dossier du site', () => {
  let avant: string[] | null;
  const vrai = path.join(process.cwd(), 'tools', 'output', 'bord-site');
  const lister = () => (existsSync(vrai) ? readdirSync(vrai).sort() : null);
  beforeAll(() => { avant = lister(); });
  afterAll(() => { expect(lister()).toEqual(avant); });

  it('un clic complet sous une racine temporaire ne touche pas le vrai `tools/output/bord-site/`', async () => {
    garderLeResume();
    const { agir } = monter();
    expect((await clic(agir, { type: 'youtube-fait', cible: GUID })).statut).toBe(303);
    expect(lister()).toEqual(avant);
  });
});
