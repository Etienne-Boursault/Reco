/**
 * Tests de `src/lib/bord/lecture-clics.ts` (BV-3, T5) : ce que la page dit d'un clic, ligne par ligne de la
 * table d'états du § 3 du plan (A1 à A14), et les props d'un onglet (`lireOnglet`). Racine toujours jetable.
 *
 * F8 : les cas « historique plein » (A5, A10, A12) sont vérifiés contre `ajouter` lui-même, sur un vrai
 * fichier de 200 clics : le bouton n'est affiché que si le clic serait accepté, et il l'est si l'affichage
 * le promet. A4a (lien non retirable) et A11 (la ligne quitte la liste) sont des états de la page : ici,
 * la fonction dit « pas de bouton ».
 * Chaque cas a été vu rouge avant le code, puis par une mutation (journal de la tranche).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  MAX_ACTIONS,
  acquitter,
  ajouter,
  lire,
  remettre,
  // @ts-expect-error — module `.mjs` sans déclaration de types
} from '../../src/lib/bord/actions.mjs';
import { empechementDuClic, etatDuClic, gestesAttendus, gestesEnCours, lireOnglet } from '../../src/lib/bord/lecture-clics';

// `lireAudienceCourte` est espionnée (la vraie reste appelée) : on y voit quelle classe un onglet demande.
const audience = vi.hoisted(() => ({ appels: [] as unknown[][] }));
vi.mock('../../src/lib/bord/lecture', async (origine) => {
  const m: any = await origine();
  return { ...m, lireAudienceCourte: (...args: unknown[]) => { audience.appels.push(args); return m.lireAudienceCourte(...args); } };
});

const temoin = (): any => structuredClone(JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8')));
const recu = (resume: any) => ({ etat: 'recu' as const, resume, genere: resume.genere, perime: false });
const ABSENT = { etat: 'inconnu' as const, raison: 'absent' as const };
const clics = (...actions: any[]) => ({
  etat: 'ok' as const,
  actions: actions.map((a) => ({ remise: null, remiseGenere: null, acquittee: null, raison: null, heure: '2026-12-02T10:00:00.000Z', ...a })),
});

const GUID = 'yt-exemple12345'; // « à faire » au témoin
const GUID_FAIT = 'yt-exemple67890'; // « fait » au témoin : jamais proposé
const LIEN = 'https://exemple.invalid/film/mort'; // retirable au témoin
const LIEN_MANUEL = 'http://exemple.invalid/ancien-lien'; // non retirable (« à la main »)
const YT = { id: 'a1b2c3d4e5f60718', type: 'youtube-fait', cible: GUID }; // « appliquee » au résumé du témoin
const RETRAIT = { id: '0123456789abcdef', type: 'retirer-lien', cible: LIEN }; // « pr-ouverte » au résumé du témoin
const ECHEC = { id: 'fedcba9876543210', type: 'retirer-lien', cible: LIEN }; // « refusee » au résumé du témoin
const PR = 'https://github.com/exemple/depot/pull/124';
const REMISE = '2026-12-02T10:30:00.000Z';
const ACQUITTEE = '2026-12-02T12:00:00.000Z';
const T0 = new Date('2026-12-02T10:00:00Z'); // l'heure des clics écrits par `ajouter` (jamais l'horloge)

/** Le résumé du témoin dont la chaîne rend cet état pour l'action de cet id. */
const rendu = (id: string, etat: string, pr: string | null = null) => {
  const r = temoin();
  r.actions.liste = [{ id, etat, raison: null, pr }];
  return recu(r);
};

describe('A1, A2 : les clics ne se lisent pas', () => {
  it('rien n’est dit « en cours », et ni bouton ni état : le fichier est « inconnu »', () => {
    const illisible = { etat: 'inconnu' as const };
    expect(etatDuClic(illisible, recu(temoin()), 'youtube-fait', GUID)).toBeNull();
    expect(etatDuClic(illisible, recu(temoin()), 'retirer-lien', LIEN)).toBeNull();
    expect(gestesEnCours(recu(temoin()), illisible)).toEqual([]);
  });
});

describe('A3, A4a : aucune action sur cette cible', () => {
  it('une cible que le résumé propose a son bouton, sans texte', () => {
    expect(etatDuClic(clics(), recu(temoin()), 'youtube-fait', GUID)).toEqual({ bouton: true, texte: null, pr: null, refuse: false });
    expect(etatDuClic(clics(), recu(temoin()), 'retirer-lien', LIEN)).toEqual({ bouton: true, texte: null, pr: null, refuse: false });
  });

  it('une cible que le résumé ne propose pas n’a pas de bouton, même de forme valide : un lien non retirable, un commentaire déjà fait', () => {
    expect(etatDuClic(clics(), recu(temoin()), 'retirer-lien', LIEN_MANUEL)?.bouton).toBe(false);
    expect(etatDuClic(clics(), recu(temoin()), 'youtube-fait', GUID_FAIT)?.bouton).toBe(false);
    expect(etatDuClic(clics(), recu(temoin()), 'retirer-lien', 'https://exemple.invalid/inconnu')?.bouton).toBe(false);
  });

  it('une cible dont la forme est refusée n’a pas de bouton, même marquée « retirable » par la chaîne', () => {
    const r = temoin();
    r.liensMorts.liste[0].url = 'exemple.invalid/sans-schema';
    expect(etatDuClic(clics(), recu(r), 'retirer-lien', 'exemple.invalid/sans-schema')?.bouton).toBe(false);
  });

  it('sans résumé lu, rien n’est proposé', () => {
    expect(etatDuClic(clics(), ABSENT, 'youtube-fait', GUID)?.bouton).toBe(false);
  });
});

describe('A4b : l’adresse refusée par le serveur', () => {
  it('une adresse qui n’est pas en http(s), ou qui porte un caractère de contrôle, ou de plus de 500 signes, est dite refusée', () => {
    for (const cible of ['ftp://exemple.invalid/x', 'pas une adresse', 'https://exemple.invalid/\u0001', `https://exemple.invalid/${'a'.repeat(500)}`]) {
      expect(empechementDuClic('retirer-lien', 'cle', cible), cible).toMatch(/^adresse refusée/);
    }
  });

  it('une adresse acceptée n’a aucun empêchement', () => {
    expect(empechementDuClic('retirer-lien', 'cle-de-test-de-vingt-huit-signes', LIEN)).toBeNull();
  });

  it('un formulaire plus gros que ce que le serveur lit (2 048 octets) est dit trop long, pas offert', () => {
    // 480 « é » : 480 signes pour `cibleValide`, 6 signes chacun une fois encodés pour le formulaire.
    const cible = `https://exemple.invalid/${'é'.repeat(470)}`;
    expect(empechementDuClic('retirer-lien', 'cle-de-test-de-vingt-huit-signes', cible)).toMatch(/trop longue/);
  });
});

describe('A5 : l’historique est plein (200 clics gardés), vérifié contre `ajouter`', () => {
  let racine: string;
  beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-clics-plein-')); });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  const remplir = (n: number) => {
    for (let i = 0; i < n; i += 1) expect(ajouter(racine, { type: 'youtube-fait', cible: `autre-${i}` }, T0).ok).toBe(true);
  };

  it('à 199 clics le bouton reste, et `ajouter` accepte', () => {
    remplir(MAX_ACTIONS - 1);
    expect(etatDuClic(lire(racine), recu(temoin()), 'youtube-fait', GUID)).toMatchObject({ bouton: true, texte: null });
    expect(ajouter(racine, { type: 'youtube-fait', cible: GUID }, T0).ok).toBe(true);
  });

  it('à 200 clics sur d’autres cibles, une cible nouvelle n’a pas de bouton et la ligne le dit : `ajouter` refuserait', () => {
    remplir(MAX_ACTIONS);
    expect(lire(racine).actions).toHaveLength(MAX_ACTIONS);
    for (const [type, cible] of [['youtube-fait', GUID], ['retirer-lien', LIEN]]) {
      expect(etatDuClic(lire(racine), recu(temoin()), type, cible), cible).toMatchObject({ bouton: false, texte: expect.stringContaining('historique des clics plein') });
      expect(ajouter(racine, { type, cible }, T0), cible).toEqual({ ok: false, raison: 'trop-d-actions' });
    }
  });

  it('le texte « plein » ne s’ajoute pas à une cible que le résumé ne propose pas', () => {
    remplir(MAX_ACTIONS);
    expect(etatDuClic(lire(racine), recu(temoin()), 'retirer-lien', LIEN_MANUEL)).toMatchObject({ bouton: false, texte: null });
  });
});

describe('A6, A7, A13 : une action demandée est « en cours »', () => {
  const demandee = { ...YT, etat: 'demandee' };

  it('A6, pas encore remise à la chaîne : « demandé le … », Annuler, pas de bouton', () => {
    expect(gestesEnCours(recu(temoin()), clics(demandee))).toMatchObject([{ action: { id: YT.id }, annulable: true }]);
    expect(etatDuClic(clics(demandee), recu(temoin()), YT.type, GUID)).toEqual({
      bouton: false, texte: 'demandé le 2/12 à 11 h 00 : la chaîne l’applique à son prochain passage', pr: null, refuse: false,
    });
  });

  it('A7, déjà remise : « remis à la chaîne le … », sans Annuler (`annuler` rendrait « prise »)', () => {
    const remise = { ...demandee, remise: REMISE };
    expect(gestesEnCours(recu(temoin()), clics(remise))).toMatchObject([{ action: { id: YT.id }, annulable: false }]);
    expect(etatDuClic(clics(remise), recu(temoin()), YT.type, GUID)).toEqual({
      bouton: false, texte: 'remis à la chaîne le 2/12 à 11 h 30 : elle l’applique à son prochain passage', pr: null, refuse: false,
    });
  });

  it.each([
    ['absent', ABSENT],
    ['illisible', { etat: 'inconnu' as const, raison: 'illisible' as const }],
    ['en panne', { etat: 'inconnu' as const, raison: 'panne' as const }],
  ])('A13, résumé %s : les « En cours » de actions.json restent, Annuler sur la seule demande non remise', (_nom, resume) => {
    expect(gestesEnCours(resume, clics(demandee)).map((e) => e.annulable)).toEqual([true]);
    expect(gestesEnCours(resume, clics({ ...demandee, remise: REMISE })).map((e) => e.annulable)).toEqual([false]);
    expect(etatDuClic(clics(demandee), resume, YT.type, GUID)).toMatchObject({ bouton: false });
  });
});

describe('A8, A9 : une action faite que la chaîne dit encore en cours', () => {
  const faite = { ...RETRAIT, etat: 'faite', remise: REMISE, acquittee: ACQUITTEE };

  it('A8, PR ouverte : « En cours », la PR dite, ni bouton ni Annuler', () => {
    const resume = rendu(RETRAIT.id, 'pr-ouverte', PR);
    expect(gestesEnCours(resume, clics(faite))).toMatchObject([{ action: { id: RETRAIT.id }, annulable: false }]);
    expect(etatDuClic(clics(faite), resume, RETRAIT.type, LIEN)).toEqual({ bouton: false, texte: 'PR ouverte · 2/12 à 13 h 00', pr: PR, refuse: false });
  });

  it('A9, inscrit au registre : « En cours », « en attente de publication », ni bouton ni Annuler (Q4 A)', () => {
    const resume = rendu(RETRAIT.id, 'en-attente-publication');
    expect(gestesEnCours(resume, clics(faite))).toMatchObject([{ action: { id: RETRAIT.id }, annulable: false }]);
    expect(etatDuClic(clics({ ...faite, acquittee: null }), resume, RETRAIT.type, LIEN)).toEqual({
      bouton: false, texte: 'inscrit au registre, en attente de publication', pr: null, refuse: false,
    });
  });
});

describe('A10, A11 : une action faite que la chaîne ne dit plus en cours', () => {
  const faite = { ...YT, etat: 'faite', remise: REMISE, acquittee: ACQUITTEE };

  it('A10, rendue « appliquee » : plus « en cours », « appliqué le … », le bouton redit tant que la cible est proposée', () => {
    const resume = rendu(YT.id, 'appliquee');
    expect(gestesEnCours(resume, clics(faite))).toEqual([]);
    expect(etatDuClic(clics(faite), resume, YT.type, GUID)).toEqual({ bouton: true, texte: 'appliqué le 2/12 à 13 h 00', pr: null, refuse: false });
  });

  it('A10, absente du résumé lu (PR refermée sans fusion) : de même, le bouton revient', () => {
    expect(gestesEnCours(recu(temoin()), clics({ ...faite, id: 'bbbbbbbb22222222' }))).toEqual([]);
    expect(etatDuClic(clics({ ...faite, id: 'bbbbbbbb22222222' }), recu(temoin()), YT.type, GUID)).toMatchObject({ bouton: true, texte: 'appliqué le 2/12 à 13 h 00' });
  });

  it('A11, la cible n’est plus proposée (commentaire fait, lien retiré) : pas de bouton, la page ne montre plus la ligne', () => {
    expect(etatDuClic(clics({ ...faite, cible: GUID_FAIT }), recu(temoin()), YT.type, GUID_FAIT)).toMatchObject({ bouton: false });
    expect(gestesEnCours(recu(temoin()), clics({ ...faite, cible: GUID_FAIT }))).toEqual([]);
  });
});

describe('A12 : une action échouée', () => {
  const echouee = { ...ECHEC, etat: 'echouee', raison: 'introuvable', remise: REMISE, acquittee: ACQUITTEE };

  it('« refusé : raison », jamais « en cours », le bouton redit si la cible est proposée', () => {
    expect(gestesEnCours(recu(temoin()), clics(echouee))).toEqual([]);
    expect(etatDuClic(clics(echouee), recu(temoin()), ECHEC.type, LIEN)).toEqual({ bouton: true, texte: 'refusé : introuvable', pr: null, refuse: true });
    expect(etatDuClic(clics({ ...echouee, raison: null }), recu(temoin()), ECHEC.type, LIEN)?.texte).toBe('refusé : raison non donnée');
  });

  it('sans bouton quand la cible n’est plus proposée (la ligne dit seulement le refus)', () => {
    const r = temoin();
    r.liensMorts.liste[0].retirable = false;
    expect(etatDuClic(clics(echouee), recu(r), ECHEC.type, LIEN)).toMatchObject({ bouton: false, texte: 'refusé : introuvable' });
  });
});

describe('A14 : résumé absent, illisible ou en panne, action faite', () => {
  it.each([['absent', ABSENT], ['en panne', { etat: 'inconnu' as const, raison: 'panne' as const }]])(
    'résumé %s : « En cours : état inconnu » (on attend un résumé), sans Annuler ni bouton redit, pour les deux types',
    (_nom, resume) => {
      for (const base of [{ ...YT }, { ...RETRAIT }]) {
        const faite = { ...base, etat: 'faite', remise: REMISE, acquittee: ACQUITTEE };
        expect(gestesEnCours(resume, clics(faite)), base.type).toMatchObject([{ action: { id: base.id }, annulable: false }]);
        expect(etatDuClic(clics(faite), resume, base.type, base.cible), base.type).toEqual({
          bouton: false, texte: 'état inconnu : on attend un résumé de la chaîne', pr: null, refuse: false,
        });
      }
    },
  );

  it('une action échouée n’est jamais « en cours », résumé lu ou non', () => {
    expect(gestesEnCours(ABSENT, clics({ ...ECHEC, etat: 'echouee' }))).toEqual([]);
  });
});

describe('les cas « historique plein » de A10 et A12 gardent leur bouton : `ajouter` remplace l’action de même identifiant', () => {
  let racine: string;
  beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-clics-plein-')); });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  /** 200 clics, dont celui sur `cible` rendu par la chaîne dans l'état `etat` ; renvoie le résumé qui le dit. */
  const pleinAvecUneRendue = (etat: 'appliquee' | 'refusee') => {
    const { action } = ajouter(racine, { type: 'youtube-fait', cible: GUID }, T0);
    for (let i = 1; i < MAX_ACTIONS; i += 1) ajouter(racine, { type: 'youtube-fait', cible: `autre-${i}` }, T0);
    remettre(racine, [action.id], new Date('2026-12-02T10:30:00Z'), new Date('2026-12-02T10:30:00Z'));
    const apres = new Date('2026-12-02T12:00:00Z');
    acquitter(racine, [{ id: action.id, etat, raison: etat === 'refusee' ? 'introuvable' : null }], apres, apres);
    expect(lire(racine).actions).toHaveLength(MAX_ACTIONS);
    return rendu(action.id, etat);
  };

  it('A10 : appliquée, 200 clics, le bouton reste et `ajouter` accepte', () => {
    const resume = pleinAvecUneRendue('appliquee');
    expect(etatDuClic(lire(racine), resume, 'youtube-fait', GUID)).toMatchObject({ bouton: true, texte: expect.stringMatching(/^appliqué le /) });
    expect(ajouter(racine, { type: 'youtube-fait', cible: GUID }, T0).ok).toBe(true);
  });

  it('A12 : refusée, 200 clics, le bouton reste et `ajouter` accepte', () => {
    const resume = pleinAvecUneRendue('refusee');
    expect(etatDuClic(lire(racine), resume, 'youtube-fait', GUID)).toMatchObject({ bouton: true, texte: 'refusé : introuvable', refuse: true });
    expect(ajouter(racine, { type: 'youtube-fait', cible: GUID }, T0).ok).toBe(true);
  });
});

describe('gestesAttendus : ce que la pastille compte', () => {
  it('une demande retire sa ligne du compte ; une PR ouverte ou un registre en attente aussi', () => {
    const lu = { etat: 'lu' as const, attente: 0, liste: [], reste: 0 };
    expect(gestesAttendus(recu(temoin()), lu, clics()).total).toBe(5);
    expect(gestesAttendus(recu(temoin()), lu, clics({ ...YT, etat: 'demandee' })).total).toBe(4);
    expect(gestesAttendus(recu(temoin()), lu, clics({ ...RETRAIT, etat: 'faite' })).enCours).toHaveLength(1);
    const attente = temoin();
    attente.actions.liste[1].etat = 'en-attente-publication';
    expect(gestesAttendus(recu(attente), lu, clics({ ...RETRAIT, etat: 'faite' })).enCours).toHaveLength(1);
  });
});

describe('lireOnglet : ce que la page lit pour un onglet', () => {
  let racine: string;
  const dossier = () => path.join(racine, 'tools', 'output', 'bord-site');
  const maintenant = new Date('2026-12-04T12:00:00Z');
  const hote = 'exemple.test';

  beforeEach(() => {
    racine = mkdtempSync(path.join(tmpdir(), 'reco-lire-onglet-'));
    audience.appels = [];
  });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  const poserLeResume = () => {
    mkdirSync(dossier(), { recursive: true });
    writeFileSync(path.join(dossier(), 'resume.json'), JSON.stringify(temoin()), 'utf8');
  };
  const classesDemandees = () => audience.appels.map((a) => a[3]);

  it('Général lit l’audience des confirmés, quel que soit `?qui=` ; Audience suit `?qui=` ; une valeur inconnue retombe sur les confirmés', () => {
    expect(lireOnglet(racine, 'general', 'tout', hote, maintenant).audience?.etat).toBe('lu');
    expect(lireOnglet(racine, 'audience', 'tout', hote, maintenant).qui).toBe('tout');
    expect(lireOnglet(racine, 'audience', 'incertains', hote, maintenant).qui).toBe('incertains');
    expect(lireOnglet(racine, 'audience', '__proto__', hote, maintenant).qui).toBe('confirmes');
    expect(lireOnglet(racine, 'audience', null, hote, maintenant).qui).toBe('confirmes');
    expect(classesDemandees()).toEqual(['confirmes', 'tout', 'incertains', 'confirmes', 'confirmes']);
  });

  it('l’audience est lue au jour donné et pour l’hôte donné, jamais à l’horloge', () => {
    lireOnglet(racine, 'audience', null, hote, maintenant);
    expect(audience.appels[0].slice(1, 3)).toEqual([hote, maintenant]);
  });

  it.each(['a-faire', 'episode', 'coulisses'])('%s ne lit pas l’audience', (cle) => {
    expect(lireOnglet(racine, cle, 'tout', hote, maintenant).audience).toBeNull();
    expect(audience.appels).toEqual([]);
  });

  it('le résumé et les clics sont ceux de `lireTableau`, la source des pages seulement pour À faire', () => {
    poserLeResume();
    mkdirSync(path.join(racine, 'tools', 'output', 'audience', 'un-bon-moment'), { recursive: true });
    const afaire = lireOnglet(racine, 'a-faire', null, hote, maintenant);
    expect(afaire).toMatchObject({ resume: { etat: 'recu' }, actions: { etat: 'ok', actions: [] }, source: 'un-bon-moment' });
    expect(lireOnglet(racine, 'coulisses', null, hote, maintenant).source).toBeNull();
  });

  it('sans résumé, chaque onglet se lit quand même : « inconnu », jamais une panne', () => {
    for (const cle of ['general', 'audience', 'a-faire', 'episode', 'coulisses']) {
      expect(lireOnglet(racine, cle, null, hote, maintenant).resume, cle).toEqual({ etat: 'inconnu', raison: 'absent' });
    }
  });

  it('la pastille de la barre compte les signalements et enlève les clics en cours, sur tous les onglets', () => {
    poserLeResume();
    expect(lireOnglet(racine, 'episode', null, hote, maintenant).compteur).toMatchObject({ total: 5, auMoins: false });
    expect(ajouter(racine, { type: 'youtube-fait', cible: GUID }, T0).ok).toBe(true);
    const apres = lireOnglet(racine, 'episode', null, hote, maintenant).compteur;
    expect(apres.total).toBe(4);
    expect(apres.enCours.map((e: any) => e.action.cible)).toEqual([GUID]);
  });
});
