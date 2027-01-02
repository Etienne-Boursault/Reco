/**
 * Tests de `src/server/bord-envoi.mjs` : `POST /api/bord/resume`, par où la
 * chaîne envoie son résumé au site (décision du 2026-12-01, tableau de bord
 * sur le site). L'ordre des contrôles est celui de l'en-tête du module ; chaque
 * cas a été vu rouge (module absent) puis vert.
 *
 * Requête et réponse sont des doublures (`_bord_aide.ts`) : on pilote les
 * événements du flux et on lit ce qui part. Toute écriture va dans un dossier
 * temporaire ; le vrai `tools/output/bord-site/` ne doit pas changer (dernier
 * test).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerEnvoi } from '../../src/server/bord-envoi.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { acquitter, ajouter, cheminActions, remettre } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminResume, lireResumeGarde } from '../../src/lib/bord/resume-garde.mjs';
import {
  CLE, ENV, appeler, journalMuet, racineTemporaire, resumeTemoin,
} from './_bord_aide';

const T0 = Date.parse('2026-12-04T10:31:00Z');
const AVEC_CLE = { 'x-reco-cle': CLE };
let racine: string;
let maintenant: number;

beforeEach(() => {
  racine = racineTemporaire();
  maintenant = T0;
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const monter = (extra: Record<string, unknown> = {}) => {
  const journal = journalMuet();
  const envoyer = creerEnvoi({ racine, env: ENV, horloge: () => maintenant, journal, ...extra });
  return { envoyer, journal };
};
const instant = (decalageMs: number) => new Date(T0 + decalageMs).toISOString();
const corpsDe = (modif: Record<string, unknown> = {}) => JSON.stringify(resumeTemoin(modif));
const poster = (envoyer: any, modif: Record<string, unknown> = {}, entetes: Record<string, string> = AVEC_CLE) =>
  appeler(envoyer, { entetes, corps: corpsDe(modif) });
const gardeSurDisque = () => JSON.parse(readFileSync(cheminResume(racine), 'utf8'));

describe('1. la clé d’abord : 404, corps jamais lu', () => {
  it.each([
    ['sans clé', {}],
    ['avec une fausse clé', { 'x-reco-cle': `${CLE}x` }],
    ['avec une clé trop courte', { 'x-reco-cle': 'a' }],
  ])('%s : 404 et le corps n’est pas lu', async (_nom, entetes) => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes, corps: corpsDe() });
    expect(r.statut).toBe(404);
    expect(r.req.lu).toBe(false);
    expect(existsSync(cheminResume(racine))).toBe(false);
  });

  it('toute méthode reçoit 404 sans la clé', async () => {
    const { envoyer } = monter();
    for (const methode of ['GET', 'PUT', 'DELETE', 'POST']) {
      expect((await appeler(envoyer, { methode })).statut).toBe(404);
    }
  });

  it('sans clé configurée, même la bonne clé reçoit 404', async () => {
    const { envoyer } = monter({ env: {} });
    expect((await poster(envoyer)).statut).toBe(404);
  });

  it('le 404 passe par le rappel `introuvable` du serveur, et ferme la connexion', async () => {
    const { envoyer } = monter();
    let appele = false;
    const r = await appeler(envoyer, { corps: '{}' }, () => { appele = true; });
    expect(appele).toBe(true);
    expect(r.statut).toBeUndefined();
  });

  it('sans rappel, un 404 vide avec `Connection: close`', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, {});
    expect(r.statut).toBe(404);
    expect(r.entetes.Connection).toBe('close');
  });

  it('une clé valide avec une autre méthode que POST reçoit 405', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { methode: 'GET', entetes: AVEC_CLE });
    expect(r.statut).toBe(405);
    expect(r.entetes.Allow).toBe('POST');
    expect(r.entetes.Connection).toBe('close'); // rendu avant d'avoir lu le corps : la connexion ne sert plus
  });
});

describe('2. six envois par minute, comptés sur les clés valides seules', () => {
  it('les fausses clés ne consomment rien : sept fausses, puis un envoi valide passe', async () => {
    const { envoyer } = monter();
    for (let i = 0; i < 7; i += 1) {
      expect((await poster(envoyer, {}, { 'x-reco-cle': `${CLE}${i}` })).statut).toBe(404);
    }
    expect((await poster(envoyer)).statut).toBe(200);
  });

  it('le septième envoi valide de la minute reçoit 429, même avec un corps énorme', async () => {
    const { envoyer } = monter();
    for (let i = 1; i <= 6; i += 1) {
      expect((await poster(envoyer, { genere: instant(i * 1000) })).statut).toBe(200);
    }
    const r = await appeler(envoyer, { entetes: { ...AVEC_CLE, 'content-length': '999999' }, corps: '' });
    expect(r.statut).toBe(429);
    expect(r.entetes['Retry-After']).toBe('60');
    expect(r.entetes.Connection).toBe('close');
  });

  it('la fenêtre se rouvre au bout d’une minute, et une horloge qui recule ne la fige pas', async () => {
    const { envoyer } = monter();
    for (let i = 1; i <= 6; i += 1) await poster(envoyer, { genere: instant(i * 1000) });
    expect((await poster(envoyer, { genere: instant(7000) })).statut).toBe(429);
    maintenant += 61_000;
    expect((await poster(envoyer, { genere: instant(8000) })).statut).toBe(200);
    maintenant -= 3_600_000; // l'horloge recule d'une heure : la fenêtre n'est pas figée
    for (let i = 9; i <= 14; i += 1) await poster(envoyer, { genere: instant(i * 1000) });
    expect((await poster(envoyer, { genere: instant(15_000) })).statut).toBe(429);
  });
});

describe('3. taille et lenteur du corps', () => {
  it('un `Content-Length` au-dessus de 64 Kio : 413, corps non lu', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: { ...AVEC_CLE, 'content-length': String(65_537) }, corps: '' });
    expect(r.statut).toBe(413);
    expect(r.entetes.Connection).toBe('close');
    expect(r.req.lu).toBe(false);
  });

  it('un corps qui dépasse 64 Kio sans l’annoncer est coupé : 413', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: 'x'.repeat(65_537), morceau: 8192 });
    expect(r.statut).toBe(413);
  });

  it('un corps de 64 Kio pile passe cette étape (il est refusé plus loin, en 400)', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: '[' + ' '.repeat(65_534) + ']' });
    expect(r.statut).toBe(400);
  });

  it('un corps qui ne finit pas : 408 au bout du délai', async () => {
    const { envoyer } = monter();
    // Horloge simulée : le délai de 5 s passe sans attendre, et la charge du poste n'y change rien.
    vi.useFakeTimers();
    let r;
    try {
      const lent = appeler(envoyer, { entetes: AVEC_CLE, corps: '{"a"', fin: 'jamais' });
      await vi.advanceTimersByTimeAsync(5000);
      r = await lent;
    } finally {
      vi.useRealTimers();
    }
    expect(r.statut).toBe(408);
    expect(r.entetes.Connection).toBe('close');
  });

  it('un client qui part : aucune réponse, aucune écriture', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: AVEC_CLE, fin: 'coupe' });
    expect(r.statut).toBeUndefined();
    expect(existsSync(cheminResume(racine))).toBe(false);
  });
});

describe('4. JSON puis validation : 400', () => {
  it('un JSON illisible : 400', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: '{ tronqué' });
    expect(r.statut).toBe(400);
    expect(r.json.erreur).toBe('json illisible');
  });

  it('un résumé hors contrat : 400 avec le chemin du champ, jamais sa valeur ; rien d’écrit', async () => {
    const { envoyer } = monter();
    const mauvais = resumeTemoin();
    mauvais.afaire.liste[0].href = 'javascript:alert(1)';
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(mauvais) });
    expect(r.statut).toBe(400);
    expect(r.json.erreur).toContain('resume.afaire');
    expect(r.texte).not.toContain('alert');
    expect(existsSync(cheminResume(racine))).toBe(false);
  });

  it('une version inconnue : 400 « format refusé », distinct d’un champ refusé', async () => {
    const { envoyer } = monter();
    const r = await poster(envoyer, { version: 2 });
    expect(r.statut).toBe(400);
    expect(r.json.erreur).toBe('format refusé');
    expect(existsSync(cheminResume(racine))).toBe(false);
  });

  it('un corps qui n’est pas un objet : 400', async () => {
    const { envoyer } = monter();
    expect((await appeler(envoyer, { entetes: AVEC_CLE, corps: '[1,2]' })).statut).toBe(400);
  });

  it('un `genere` à plus de 10 minutes dans le futur : 400, rien d’écrit, et les vrais envois passent encore', async () => {
    const { envoyer } = monter();
    const r = await poster(envoyer, { genere: instant(23 * 3_600_000) });
    expect(r.statut).toBe(400);
    expect(r.json.erreur).toBe('resume.genere : dans le futur');
    expect(existsSync(cheminResume(racine))).toBe(false);
    expect((await poster(envoyer, { genere: instant(0) })).statut).toBe(200);
  });

  it('dix minutes d’avance sont tolérées (horloge de la chaîne un peu en avance), pas une seconde de plus', async () => {
    const { envoyer } = monter();
    expect((await poster(envoyer, { genere: instant(10 * 60_000 + 1000) })).statut).toBe(400);
    expect((await poster(envoyer, { genere: instant(10 * 60_000) })).statut).toBe(200);
  });
});

describe('5. le rejeu : un résumé pas plus récent que le gardé est refusé', () => {
  it('un instant plus ancien que le gardé : 409, le fichier ne change pas', async () => {
    const { envoyer } = monter();
    expect((await poster(envoyer, { genere: instant(0) })).statut).toBe(200);
    const avant = readFileSync(cheminResume(racine), 'utf8');
    expect((await poster(envoyer, { genere: instant(-60_000) })).statut).toBe(409);
    expect(readFileSync(cheminResume(racine), 'utf8')).toBe(avant);
  });

  it('le même instant que le gardé est un renvoi : 200, il relance l’acquittement, le résumé n’est pas réécrit', async () => {
    const { envoyer } = monter();
    expect((await poster(envoyer, { genere: instant(0) })).statut).toBe(200);
    const avant = readFileSync(cheminResume(racine), 'utf8');
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-renvoi' }, new Date(T0)).action;
    remettre(racine, [a.id], new Date(T0), new Date(T0 - 60_000));
    const renvoi = resumeTemoin({ genere: instant(0) });
    renvoi.actions = { liste: [{ id: a.id, etat: 'appliquee', raison: null, pr: null }], total: 1 };
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(renvoi) });
    expect(r.statut).toBe(200);
    expect(r.json).toEqual({ ok: true, actions: [], total: 0 });
    expect(JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions[0]).toMatchObject({ etat: 'faite' });
    expect(readFileSync(cheminResume(racine), 'utf8')).toBe(avant);
  });

  it('un acquittement qui échoue : 503 sans garder le résumé, et le renvoi du même résumé acquitte enfin', async () => {
    const a = ajouter(racine, { type: 'retirer-lien', cible: 'https://exemple.test/mort' }, new Date(T0)).action;
    remettre(racine, [a.id], new Date(T0), new Date(T0 - 60_000));
    const obstacle =`${cheminActions(racine)}.tmp`;
    mkdirSync(obstacle); // l'écriture atomique du magasin ne peut plus passer
    const { envoyer } = monter();
    const resume = resumeTemoin({ genere: instant(0) });
    resume.actions = { liste: [{ id: a.id, etat: 'pr-ouverte', raison: null, pr: null }], total: 1 };
    const corps = JSON.stringify(resume);
    expect((await appeler(envoyer, { entetes: AVEC_CLE, corps })).statut).toBe(503);
    expect(existsSync(cheminResume(racine))).toBe(false); // sinon le renvoi recevrait 409 et l'action serait refaite
    rmSync(obstacle, { recursive: true });
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps });
    expect(r.statut).toBe(200);
    expect(JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions[0]).toMatchObject({ etat: 'faite' });
    expect(existsSync(cheminResume(racine))).toBe(true);
  });

  it('un résumé plus récent remplace le gardé', async () => {
    const { envoyer } = monter();
    await poster(envoyer, { genere: instant(0) });
    expect((await poster(envoyer, { genere: instant(60_000) })).statut).toBe(200);
    expect(gardeSurDisque().genere).toBe(instant(60_000));
  });

  it('le gardé daté de plus de 10 minutes dans le futur (horloge déréglée) est remplacé, et le dit', async () => {
    const { envoyer, journal } = monter();
    const futur = resumeTemoin({ genere: instant(11 * 60_000) });
    mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
    writeFileSync(cheminResume(racine), JSON.stringify(futur));
    const r = await poster(envoyer, { genere: instant(0) });
    expect(r.statut).toBe(200);
    expect(gardeSurDisque().genere).toBe(instant(0));
    expect(journal.warn).toHaveBeenCalledWith(expect.stringContaining('dans le futur'));
  });

  it('le gardé à moins de 10 minutes dans le futur reste une référence : 409', async () => {
    const { envoyer } = monter();
    mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
    writeFileSync(cheminResume(racine), JSON.stringify(resumeTemoin({ genere: instant(9 * 60_000) })));
    expect((await poster(envoyer, { genere: instant(0) })).statut).toBe(409);
  });

  it.each([
    ['du JSON cassé', '{ tronqué'],
    ['un résumé d’une autre version', JSON.stringify(resumeTemoin({ version: 2 }))],
  ])('un résumé gardé illisible (%s) est remplacé par le nouveau, sans contrôle de rejeu, et le dit', async (_n, contenu) => {
    const { envoyer, journal } = monter();
    mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
    writeFileSync(cheminResume(racine), contenu);
    const r = await poster(envoyer, { genere: instant(-86_400_000) });
    expect(r.statut).toBe(200);
    expect(gardeSurDisque().genere).toBe(instant(-86_400_000));
    expect(journal.warn).toHaveBeenCalledWith(expect.stringContaining('illisible'));
  });
});

describe('les playlists, brique facultative (décision du 2026-12-02)', () => {
  const sansPlaylists = () => {
    const r = resumeTemoin();
    delete r.reseaux.playlists;
    return r;
  };

  it('un résumé reçu sans `playlists` (chaîne plus ancienne) est accepté et gardé tel quel', async () => {
    const { envoyer } = monter();
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(sansPlaylists()) });
    expect(r.statut).toBe(200);
    expect(Object.hasOwn(gardeSurDisque().reseaux, 'playlists')).toBe(false);
  });

  it('un résumé reçu avec `playlists` mal formé : 400, rien d’écrit', async () => {
    const { envoyer } = monter();
    const mauvais = resumeTemoin();
    mauvais.reseaux.playlists.spotify = 12;
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(mauvais) });
    expect(r.statut).toBe(400);
    expect(r.json.erreur).toContain('playlists.spotify');
    expect(existsSync(cheminResume(racine))).toBe(false);
  });

  it('un résumé déjà gardé sans `playlists` est relu valide, jamais « inconnu »', () => {
    mkdirSync(path.dirname(cheminResume(racine)), { recursive: true });
    writeFileSync(cheminResume(racine), JSON.stringify(sansPlaylists()));
    const lu = lireResumeGarde(racine);
    expect(lu.etat).toBe('ok');
    expect(Object.hasOwn(lu.resume.reseaux, 'playlists')).toBe(false);
  });
});

describe('l’écriture', () => {
  it('écrit le résumé validé, de façon atomique, sous la racine donnée seulement', async () => {
    const { envoyer } = monter();
    const r = await poster(envoyer, { champInconnu: 'x' });
    expect(r.statut).toBe(200);
    const garde = gardeSurDisque();
    expect(garde.champInconnu).toBeUndefined(); // jamais copié
    expect(garde.version).toBe(1);
    expect(readdirSync(path.dirname(cheminResume(racine)))).toEqual(['resume.json']); // pas de .tmp restant
    expect(cheminResume(racine).startsWith(racine)).toBe(true);
    expect(r.entetes['Cache-Control']).toBe('no-store');
    expect(r.entetes['Referrer-Policy']).toBe('same-origin');
    expect(r.entetes['Content-Type']).toContain('application/json');
  });

  it('une écriture impossible : 503, journalisée, sans détail dans la réponse', async () => {
    writeFileSync(path.join(racine, 'tools'), 'un fichier à la place du dossier');
    const { envoyer, journal } = monter();
    const r = await poster(envoyer);
    expect(r.statut).toBe(503);
    expect(r.json).toEqual({ erreur: 'écriture impossible' });
    expect(journal.error).toHaveBeenCalled();
  });
});

describe('les clics : acquittement puis réponse', () => {
  const clic = (cible: string) => ajouter(racine, { type: 'youtube-fait', cible }, new Date(T0)).action;

  it('acquitte les actions que le résumé rend, et ne renvoie que celles encore en attente', async () => {
    const faite = clic('guid-fait');
    const attente = clic('guid-attente');
    remettre(racine, [faite.id], new Date(T0), new Date(T0 - 60_000));
    const { envoyer } = monter();
    const resume = resumeTemoin({ genere: instant(0) }); // généré après le résumé de la remise
    resume.actions = { liste: [{ id: faite.id, etat: 'appliquee', raison: null, pr: null }], total: 1 };
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(resume) });
    expect(r.statut).toBe(200);
    expect(r.json.actions).toEqual([{ id: attente.id, type: 'youtube-fait', cible: 'guid-attente' }]);
    expect(r.json.total).toBe(1);
    const stock = JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
    expect(stock.find((a: any) => a.id === faite.id)).toMatchObject({ etat: 'faite' });
  });

  it('pose `remise` sur chaque action rendue à la chaîne, et garde la première heure au renvoi (l’annulation s’arrête là)', async () => {
    const a = clic('guid-rendu');
    const { envoyer } = monter();
    expect((await poster(envoyer)).json.actions).toHaveLength(1);
    const stock = () => JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions.find((x: any) => x.id === a.id);
    expect(stock().remise).toBe(new Date(T0).toISOString());
    const genere = new Date(resumeTemoin().genere).toISOString();
    expect(stock().remiseGenere).toBe(genere); // le `genere` du résumé reçu, pas l'heure du site
    maintenant = T0 + 120_000;
    await poster(envoyer); // même résumé : un renvoi
    expect(stock().remise).toBe(new Date(T0).toISOString());
    expect(stock().remiseGenere).toBe(genere);
  });

  it('une action refusée par la chaîne devient « echouee », avec sa raison', async () => {
    const a = clic('guid-refuse');
    remettre(racine, [a.id], new Date(T0), new Date(T0 - 60_000));
    const { envoyer } = monter();
    const resume = resumeTemoin({ genere: instant(0) }); // généré après le résumé de la remise
    resume.actions = { liste: [{ id: a.id, etat: 'refusee', raison: 'introuvable', pr: null }], total: 1 };
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(resume) });
    expect(r.json.actions).toEqual([]);
    const stock = JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
    expect(stock[0]).toMatchObject({ etat: 'echouee', raison: 'introuvable' });
  });

  it('un résumé sans bloc `actions` (null) n’acquitte rien, et la réponse porte les actions en attente', async () => {
    const a = clic('guid-attente');
    const { envoyer } = monter();
    const resume = resumeTemoin();
    resume.actions = null;
    const r = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(resume) });
    expect(r.json.actions).toEqual([{ id: a.id, type: 'youtube-fait', cible: 'guid-attente' }]);
  });

  it('aucun clic jamais enregistré : une liste vide, qui est un vrai zéro', async () => {
    const { envoyer } = monter();
    const r = await poster(envoyer);
    expect(r.json).toEqual({ ok: true, actions: [], total: 0 });
  });

  it('un magasin illisible : `actions: null`, jamais une liste vide inventée, et le fichier n’est pas réécrit', async () => {
    mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
    writeFileSync(cheminActions(racine), '{ tronqué');
    const { envoyer } = monter();
    const r = await poster(envoyer);
    expect(r.statut).toBe(200);
    expect(r.json).toEqual({ ok: true, actions: null, total: null });
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
    expect(existsSync(cheminResume(racine))).toBe(true); // le résumé, lui, est bien gardé
  });

  it('la coupe à 50 suit l’heure de la demande, pas l’ordre du fichier : une action redemandée passe après les autres', async () => {
    const lien = 'https://exemple.test/redemande';
    const premiere = ajouter(racine, { type: 'retirer-lien', cible: lien }, new Date(T0)).action;
    remettre(racine, [premiere.id], new Date(T0), new Date(T0 - 60_000));
    acquitter(racine, [{ id: premiere.id, etat: 'refusee', raison: 'x' }], new Date(T0));
    for (let i = 0; i < 59; i += 1) clic(`guid-${String(i).padStart(2, '0')}`);
    const redemandee = ajouter(racine, { type: 'retirer-lien', cible: lien }, new Date(T0 + 3_600_000)).action;
    const { envoyer } = monter();
    const r = await poster(envoyer);
    expect(r.json.total).toBe(60);
    expect(r.json.actions).toHaveLength(50);
    expect(r.json.actions.map((a: any) => a.id)).not.toContain(redemandee.id);
    expect(r.json.actions[0].cible).toBe('guid-00');
  });

  it('la réponse est bornée : 50 actions au plus, le total à part', async () => {
    for (let i = 0; i < 60; i += 1) clic(`guid-${String(i).padStart(2, '0')}`);
    const { envoyer } = monter();
    const r = await poster(envoyer);
    expect(r.json.actions).toHaveLength(50);
    expect(r.json.total).toBe(60);
    expect(r.json.actions[0].cible).toBe('guid-00'); // les plus anciennes d'abord
    // Une fois acquittées, les suivantes arrivent au passage d'après.
    const resume = resumeTemoin({ genere: instant(60_000) });
    resume.actions = { liste: r.json.actions.map((a: any) => ({ id: a.id, etat: 'appliquee', raison: null, pr: null })), total: 50 };
    const suite = await appeler(envoyer, { entetes: AVEC_CLE, corps: JSON.stringify(resume) });
    expect(suite.json.actions).toHaveLength(10);
    expect(suite.json.total).toBe(10);
  });
});

describe('le vrai dossier du site', () => {
  let avant: string[] | null;
  const vrai = path.join(process.cwd(), 'tools', 'output', 'bord-site');
  const lister = () => (existsSync(vrai) ? readdirSync(vrai).sort() : null);
  beforeAll(() => { avant = lister(); });
  afterAll(() => { expect(lister()).toEqual(avant); });

  it('un envoi complet sous une racine temporaire ne touche pas le vrai `tools/output/bord-site/`', async () => {
    const { envoyer } = monter();
    expect((await poster(envoyer)).statut).toBe(200);
    expect(lister()).toEqual(avant);
  });
});
