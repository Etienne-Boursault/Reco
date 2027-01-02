/**
 * Tests des fonctions pures que les onglets Général et Coulisses appellent (`src/lib/bord/lecture.ts`
 * et `lecture-clics.ts`) : dates à l'heure de Paris, coûts, état de la marche, gestes attendus,
 * réseaux, et les deux lectures du site (signalements et audience). Racine toujours jetable.
 * Repris de la V1 (BV-3, T5) ; l'état d'un clic ligne par ligne est dans `test_lecture_clics.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  conclusionDite, controlesDits, coutsDits, duree, etatMarche, jourCourt, lireAudienceCourte, lireSignalementsEnAttente, quand, reseauxDe, suiteDuTitre,
} from '../../src/lib/bord/lecture';
import { gestesAttendus } from '../../src/lib/bord/lecture-clics';
import { AUJOURDHUI, SOURCE, ecrire, effacerLaRacine, installerLaRacine, racine as racineAudience, visite } from '../audience/_agregat_aide';

const temoin = () => structuredClone(JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8')));
const recu = (resume: any) => ({ etat: 'recu' as const, resume, genere: resume.genere, perime: false });

describe('les dates et les durées', () => {
  it('se disent à l’heure de Paris, été comme hiver', () => {
    expect(quand('2026-12-04T10:04:41+00:00')).toBe('4/12 à 11 h 04');
    expect(quand('2026-07-01T10:00:00+00:00')).toBe('1/7 à 12 h 00');
    expect(quand('2026-12-04T23:30:00+00:00')).toBe('5/12 à 0 h 30');
  });

  it('disent un jour civil sans le décaler', () => {
    expect(jourCourt('2026-12-02')).toBe('mer. 2 déc.');
  });

  it('disent la durée d’un passage, et rien si la fin précède le début', () => {
    expect(duree('2026-12-04T10:00:03+00:00', '2026-12-04T10:04:41+00:00')).toBe('4 min 38 s');
    expect(duree('2026-12-04T10:00:00+00:00', '2026-12-04T10:00:12+00:00')).toBe('12 s');
    expect(duree('2026-12-04T10:00:12+00:00', '2026-12-04T10:00:00+00:00')).toBeNull();
  });
});

describe('coutsDits', () => {
  const fenetre = (over = {}) => ({ appels: 120, connu: [{ devise: 'USD', montant: '3.141593' }], inconnus: 0, ...over });

  it('arrondit au centime avec la virgule française et dit les appels sans prix', () => {
    expect(coutsDits(fenetre())).toBe('3,14 $ · 120 appels');
    expect(coutsDits(fenetre({ appels: 1, inconnus: 1 }))).toBe('3,14 $ · 1 appel (dont 1 sans prix connu)');
  });

  it('dit inconnu (null) quand la fenêtre ou ses prix ne se lisent pas, jamais 0', () => {
    expect(coutsDits(null)).toBeNull();
    expect(coutsDits(fenetre({ connu: null }))).toBeNull();
  });
});

describe('etatMarche', () => {
  it('est « ok » sur le témoin : passage, contrôles, déploiement et envoi tous bons', () => {
    expect(etatMarche(temoin())).toBe('ok');
  });

  it.each([
    ['un passage en échec', (r: any) => { r.passages.liste[0].echecs = ['liens']; }],
    ['des contrôles en échec', (r: any) => { r.systeme.github.ci.conclusion = 'failure'; }],
    ['un déploiement en échec', (r: any) => { r.systeme.github.deploiement.conclusion = 'timed_out'; }],
    ['un envoi refusé', (r: any) => { r.envoi.etat = 'refuse'; }],
    ['un envoi en panne', (r: any) => { r.envoi.etat = 'panne'; }],
  ])('est « ko » avec %s', (_nom, abimer) => {
    const r = temoin();
    abimer(r);
    expect(etatMarche(r)).toBe('ko');
  });

  it.each([
    ['les passages', (r: any) => { r.passages = null; }],
    ['le système', (r: any) => { r.systeme = null; }],
    ['les contrôles', (r: any) => { r.systeme.github.ci = null; }],
    ['le déploiement', (r: any) => { r.systeme.github.deploiement = null; }],
    ['l’envoi', (r: any) => { r.envoi = null; }],
    ['l’issue de l’envoi', (r: any) => { r.envoi.etat = 'inconnu'; }],
  ])('est « inconnu » quand %s manque : jamais « tout va bien » sans l’avoir lu', (_nom, abimer) => {
    const r = temoin();
    abimer(r);
    expect(etatMarche(r)).toBe('inconnu');
  });

  it('garde un échec connu même quand le reste manque', () => {
    const r = temoin();
    r.systeme = null;
    r.passages.liste[0].echecs = ['liens'];
    expect(etatMarche(r)).toBe('ko');
  });

  it.each(['cancelled', 'skipped', 'neutral'])('une course « %s » n’est pas un échec : « inconnu » (ni « à regarder », ni « tout va bien »)', (conclusion) => {
    for (const course of ['ci', 'deploiement']) {
      const r = temoin();
      r.systeme.github[course].conclusion = conclusion;
      expect(etatMarche(r)).toBe('inconnu');
    }
    const r = temoin();
    r.systeme.github.ci.conclusion = conclusion;
    r.passages.liste[0].echecs = ['liens']; // un vrai échec ailleurs reste dit
    expect(etatMarche(r)).toBe('ko');
  });
});

describe('conclusionDite', () => {
  it.each([
    ['success', 'ok', '✓ réussi'],
    ['failure', 'ko', '✕ échec'],
    ['timed_out', 'ko', '✕ délai dépassé'],
    ['cancelled', 'neutre', '– annulé'],
    ['skipped', 'neutre', '– sauté'],
    ['neutral', 'neutre', '– neutre'],
    ['quelque_chose_de_nouveau', 'ko', '✕ quelque_chose_de_nouveau'],
  ])('dit « %s » pour ce qu’elle est', (conclusion, classe, libelle) => {
    expect(conclusionDite(conclusion)).toMatchObject({ classe, libelle });
  });
});

describe('controlesDits', () => {
  const course = (conclusion: string) => ({ conclusion, date: '2026-12-04T10:00:00+00:00' });

  it('dit inconnu (null) quand une des deux courses manque', () => {
    expect(controlesDits(null, course('success'))).toBeNull();
    expect(controlesDits(course('success'), null)).toBeNull();
  });

  it('dit réussi, échec, ou ce qu’est la course qui n’est pas un échec (annulé, sauté, neutre)', () => {
    expect(controlesDits(course('success'), course('success'))).toEqual({ classe: 'ok', libelle: '✓' });
    expect(controlesDits(course('failure'), course('cancelled'))).toEqual({ classe: 'ko', libelle: '✕ échec' });
    expect(controlesDits(course('cancelled'), course('success'))).toEqual({ classe: 'neutre', libelle: '– contrôles : annulé' });
    expect(controlesDits(course('success'), course('skipped'))).toEqual({ classe: 'neutre', libelle: '– déploiement : sauté' });
    expect(controlesDits(course('neutral'), course('skipped'))).toEqual({ classe: 'neutre', libelle: '– contrôles : neutre · déploiement : sauté' });
  });
});

describe('gestesAttendus', () => {
  it('compte les lignes de la chaîne et les signalements en attente', () => {
    const g = gestesAttendus(recu(temoin()), { etat: 'lu', attente: 2 } as any);
    expect(g).toMatchObject({ total: 7, reste: 0, auMoins: false });
    expect(g.lignes).toHaveLength(5);
  });

  it('ne compte ni une ligne « inconnu » ni une note, et dit « au moins » quand la liste est coupée', () => {
    const r = temoin();
    r.afaire.liste[0].inconnu = true;
    r.afaire.liste[1].note = true;
    r.afaire.total = 12;
    const g = gestesAttendus(recu(r), { etat: 'lu', attente: 0 } as any);
    expect(g).toMatchObject({ total: 3, reste: 7, auMoins: true });
  });

  it('dit « au moins » quand une source manque, et null quand rien n’a pu être lu', () => {
    expect(gestesAttendus(recu(temoin()), { etat: 'inconnu' })).toMatchObject({ total: 5, auMoins: true });
    const sans = temoin();
    sans.afaire = null;
    expect(gestesAttendus(recu(sans), { etat: 'lu', attente: 0 } as any)).toMatchObject({ total: 0, auMoins: true });
    expect(gestesAttendus({ etat: 'inconnu', raison: 'absent' }, { etat: 'inconnu' })).toMatchObject({ total: null });
  });

  it('une ligne « inconnu » retirée du compte en fait un plancher : « au moins », jamais un compte exact', () => {
    const r = temoin();
    r.afaire.liste[0].inconnu = true;
    expect(gestesAttendus(recu(r), { etat: 'lu', attente: 0 } as any)).toMatchObject({ total: 4, reste: 0, auMoins: true, inconnu: false });
  });

  it('dit « inconnu » (jamais 0) quand rien de sûr n’est compté : lignes toutes inconnues, résumé sans bloc, rien lu', () => {
    const lu0 = { etat: 'lu', attente: 0 } as any;
    const toutesInconnues = temoin();
    toutesInconnues.afaire = { liste: [{ bloc: 'liens', texte: 'inconnu', guid: null, inconnu: true, note: false, href: null }], total: 1 };
    expect(gestesAttendus(recu(toutesInconnues), lu0)).toMatchObject({ total: 0, auMoins: true, inconnu: true });
    const sansBloc = temoin();
    sansBloc.afaire = null;
    expect(gestesAttendus(recu(sansBloc), lu0).inconnu).toBe(true);
    expect(gestesAttendus({ etat: 'inconnu', raison: 'absent' }, lu0).inconnu).toBe(true);
    expect(gestesAttendus({ etat: 'inconnu', raison: 'absent' }, { etat: 'inconnu' }).inconnu).toBe(true);
    // un signalement en attente est un plancher sûr : « au moins 2 », pas « inconnu »
    expect(gestesAttendus({ etat: 'inconnu', raison: 'absent' }, { etat: 'lu', attente: 2 } as any)).toMatchObject({ total: 2, auMoins: true, inconnu: false });
    expect(gestesAttendus(recu(temoin()), lu0).inconnu).toBe(false);
  });

  describe('avec les clics (la ligne d’un clic en cours ne compte plus)', () => {
    const lu0 = { etat: 'lu', attente: 0 } as any;
    const clics = (...actions: any[]) => ({ etat: 'ok' as const, actions: actions.map((a) => ({ remise: null, acquittee: null, raison: null, heure: '2026-12-02T10:00:00.000Z', ...a })) });
    const YT = { id: 'a1b2c3d4e5f60718', type: 'youtube-fait', cible: 'yt-exemple12345' };

    it('une demande retire sa ligne du compte ; annulable tant qu’elle n’est pas remise', () => {
      const g = gestesAttendus(recu(temoin()), lu0, clics({ ...YT, etat: 'demandee' }));
      expect(g.total).toBe(4);
      expect(g.enCours.map((e: any) => e.annulable)).toEqual([true]);
      const remise = gestesAttendus(recu(temoin()), lu0, clics({ ...YT, etat: 'demandee', remise: '2026-12-02T10:30:00.000Z' }));
      expect(remise.enCours.map((e: any) => e.annulable)).toEqual([false]);
    });

    it('une action « faite » n’est en cours que si le résumé dit sa PR ouverte ; « echouee » n’y est jamais', () => {
      const RETRAIT = { ...YT, type: 'retirer-lien', cible: 'https://exemple.invalid/film/mort', id: '0123456789abcdef', etat: 'faite' };
      expect(gestesAttendus(recu(temoin()), lu0, clics(RETRAIT)).enCours).toHaveLength(1); // PR ouverte au témoin
      expect(gestesAttendus(recu(temoin()), lu0, clics({ ...RETRAIT, id: 'bbbbbbbb22222222' })).enCours).toEqual([]); // PR refermée
      expect(gestesAttendus(recu(temoin()), lu0, clics({ ...YT, etat: 'faite' })).enCours).toEqual([]); // case décochée : encore à faire
      expect(gestesAttendus(recu(temoin()), lu0, clics({ ...RETRAIT, etat: 'echouee' })).enCours).toEqual([]);
    });

    it('sans résumé, une demande reste en cours, et une action faite aussi (état inconnu, A14) ; un fichier de clics illisible ne cache rien', () => {
      const absent = { etat: 'inconnu', raison: 'absent' } as const;
      expect(gestesAttendus(absent, lu0, clics({ ...YT, etat: 'demandee' })).enCours).toHaveLength(1);
      expect(gestesAttendus(absent, lu0, clics({ ...YT, etat: 'faite' })).enCours).toHaveLength(1);
      expect(gestesAttendus(recu(temoin()), lu0, { etat: 'inconnu' }).total).toBe(5);
    });
  });
});

describe('suiteDuTitre', () => {
  it.each([
    ['S6-E12 : un épisode d’exemple', 'un épisode d’exemple'],
    ['Foo et Bar (Un Bon Moment, S6-E07)', 'Foo et Bar (Un Bon Moment)'],
    ['Foo (S6-E07, Un Bon Moment)', 'Foo (Un Bon Moment)'],
    ['Foo (S6-E07)', 'Foo'],
    ['Foo ( S6-E07 ) et Bar', 'Foo et Bar'],
    ['S6-E07 · Foo (avec A, B)', 'Foo (avec A, B)'],
    ['S6-E07', ''],
  ])('« %s » → « %s » : ni virgule ni parenthèse vide', (titre, attendu) => {
    expect(suiteDuTitre({ titre, guid: 'g' })).toBe(attendu);
  });

  it('un titre absent donne une suite vide', () => {
    expect(suiteDuTitre({ titre: null, guid: 'g' })).toBe('');
  });
});

describe('reseauxDe', () => {
  it('range les deux playlists sur une ligne, « fait » seulement quand les deux le sont', () => {
    const ep = temoin().reseaux.episodes[0];
    expect(reseauxDe(ep).map((x) => [x.cle, x.etat])).toEqual([
      ['instagram', 'fait'], ['threads', 'pas-enregistre'], ['playlists', 'fait'], ['senscritique', 'pas-enregistre'], ['youtube', 'a-faire'],
    ]);
    ep.deezer.etat = 'pas-enregistre';
    expect(reseauxDe(ep)[2].etat).toBe('pas-enregistre');
    ep.spotify.etat = 'a-faire';
    expect(reseauxDe(ep)[2].etat).toBe('a-faire');
  });
});

describe('les lectures du site', () => {
  let dossier: string;
  beforeEach(() => {
    dossier = mkdtempSync(path.join(tmpdir(), 'reco-affichage-'));
    installerLaRacine();
  });
  afterEach(() => {
    rmSync(dossier, { recursive: true, force: true });
    effacerLaRacine();
  });

  const signalement = (nom: string, contenu: string) => {
    const d = path.join(dossier, 'tools', 'output', 'reports', 'un-bon-moment');
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, `${nom}.json`), contenu, 'utf8');
  };
  // Des id valides (`rep-<uuid>`) : `listReports` saute les autres.
  const REP1 = 'rep-11111111-4a5b-4c6d-8e7f-0123456789ab';
  const REP2 = 'rep-22222222-4a5b-4c6d-8e7f-0123456789ab';
  const rapport = (id: string, status: string) =>
    JSON.stringify({ id, sourceId: 'un-bon-moment', recoId: 'r', category: 'autre', status, submittedAt: '2026-12-01T10:00:00.000Z' });

  it('signalements : aucun dossier veut dire zéro lu, pas inconnu', () => {
    expect(lireSignalementsEnAttente(dossier)).toMatchObject({ etat: 'lu', attente: 0, liste: [], reste: 0 });
  });

  it('signalements : ne compte que ceux en attente', () => {
    signalement(REP1, rapport(REP1, 'pending'));
    signalement(REP2, rapport(REP2, 'resolved'));
    expect(lireSignalementsEnAttente(dossier)).toMatchObject({ etat: 'lu', attente: 1 });
  });

  it('signalements : un fichier illisible rend tout « inconnu », jamais « aucun » (F22), et le journal nomme le fichier (F4)', () => {
    signalement(REP1, rapport(REP1, 'pending'));
    signalement(REP2, '{ cassé');
    const journal = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(lireSignalementsEnAttente(dossier)).toEqual({ etat: 'inconnu' });
      expect(journal).toHaveBeenCalledWith('[bord] signalements sautés :', [`${REP2}.json`]);
    } finally {
      journal.mockRestore();
    }
  });

  it('signalements : la source est le dossier, jamais le `sourceId` du fichier (le clic « Traité » ouvre le dossier)', () => {
    signalement(REP1, rapport(REP1, 'pending').replace('"un-bon-moment"', '"autre-source"'));
    signalement(REP2, JSON.stringify({ id: REP2, recoId: 'r', category: 'autre', status: 'pending', submittedAt: '2026-12-02T10:00:00.000Z' }));
    const lu = lireSignalementsEnAttente(dossier);
    expect(lu.etat === 'lu' && lu.liste.map((s) => [s.id, s.source])).toEqual([[REP2, 'un-bon-moment'], [REP1, 'un-bon-moment']]);
  });

  it('audience : sans mesure, la bascule est absente (« pas encore mesuré »)', () => {
    const a = lireAudienceCourte(dossier, 'exemple.test', AUJOURDHUI);
    expect(a.etat === 'lu' && a.agregat.bascule).toBeNull();
  });

  it('audience : compte les confirmés des 7 derniers jours quand un signal est arrivé', () => {
    const signal = { ts: '2026-08-25T10:00:00.000Z', nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur: 'aaaaaaaaaaaa' };
    ecrire('audience', '2026-08-25', [visite({ hebergeur: false }), visite({ hebergeur: false, visiteur: 'bbbbbbbbbbbb' }), signal]);
    const a = lireAudienceCourte(racineAudience, 'exemple.test', AUJOURDHUI);
    expect(a.etat).toBe('lu');
    if (a.etat === 'lu') expect(a.agregat).toMatchObject({ visiteurs: 1, bascule: '2026-08-25', pagesVues: 1 });
    expect(SOURCE).toBe('un-bon-moment');
  });
});
