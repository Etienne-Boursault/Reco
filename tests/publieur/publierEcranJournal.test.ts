/**
 * U7 bis (plan PR-07b-R § 3.1, T-PUBLIER ; PR07bR-D1, D2, constat C-1, M-2, 23/11) : le clic de l'écran juge le journal
 * des épisodes avant `approuver`, par `etatDuJournal` (F2), avec le remède de son cas : « Actualise » pour un lot (J2, J3),
 * « relis cette page » pour un complet (J5). Rien n'est écrit, aucune requête. J1, J1b et J1c (PR07bR-1.1a-a) : un journal
 * illisible, ou une marque illisible pour un lot, arrête ; une marque illisible ne retient pas un complet qui ne s'en sert
 * pas. Mutations citées par la PR (F6) : retirer l'appel ; inverser le test du type de `etatDuJournal`. Attendus en dur.
 *
 * U7 ter (plan PR-07b-R § 3.10 ; PR07bR-D12, constat S-8, 23/11) : le clic recalcule la vue avant `approuver`. Un export qui
 * ne dit plus l'arrivée, une vue incomplète ou un autre résumé sont refusés ; un arrêt du dossier remonte. Rien n'est écrit.
 * Mutations citées par la PR (F6) : retirer la comparaison ; laisser remonter `EnvoiImpossible` ; placer U7 ter après `approuver`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { approuver } from '../../src/publieur/approbations.ts';
import type { Client } from '../../src/publieur/client.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { enCours } from '../../src/publieur/envoi.ts';
import { publierEcran } from '../../src/publieur/publierEcran.ts';
import type { ContextePublierEcran } from '../../src/publieur/publierEcran.ts';
import { ajouterPublication, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import { vuePreparation } from '../../src/publieur/vuePreparation.ts';
import { complet, iso, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { deposerPreparation } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const LIGNE = (guid: string): string => `${JSON.stringify({ type: 'retirerEpisode', guid, motif: 'm', le: iso(T0) })}\n`;
const ACTUALISE = (nom: string): string => `préparation ${nom} : le journal des épisodes a changé depuis ce que tu as vu : Actualise pour préparer un nouveau lot ; rien n’est écrit`;
const RELIS = (nom: string): string => `préparation ${nom} : le journal des épisodes a changé depuis ce que tu as vu : relis cette page ; rien n’est écrit`;
let d: string;
let envois: number;

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'publier-ecran-journal-'));
  writeFileSync(join(d, 'jeton'), `${JETON}\n`);
  envois = 0;
  ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const client = (muet: boolean): Client => ({
  source: 'un', nouvelId: () => `${'N'.repeat(18)}${String(envois + 1).padStart(3, '0')}A`,
  etat: async () => { throw new Error('etat non attendu'); },
  envoyer: async () => {
    envois += 1;
    return muet ? { conduite: 'reessayer', code: 'base', cause: 'base' } : { conduite: 'confirmer', valeur: { resultat: 'applique', numero: 42, empreinte: point(42, L(1)).empreinte, copie: 'ecrite', instantane: 'servi' } };
  },
}) as unknown as Client;
const ctx = (muet = false): ContextePublierEcran => ({
  dossier: d, client: client(muet), ports: portsDeTest(), cleId: 'venus-2026-11', horloge: () => T0, actif: true, ecrire: () => undefined,
  env: { RECO_PUBLICATION_JETON_FICHIER: join(d, 'jeton'), RECO_PUBLICATION_ECRAN_JETON: JETON },
});
const lotAvec = (r: number): string => deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1), { episodes: r, identifiants: 0 });
const migration = (): string => deposerPreparation(d, complet(L(1), 'migration', point(41, L(0)), 42, { approbation: false }), L(1));
const RESUME_LOT = 'lot publication, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1';
const RESUME_MIGRATION = 'complet migration, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1';
const clic = (nom: string, journal: number, muet = false, resume?: string) => {
  const p = lirePreparation(d, nom);
  return publierEcran(ctx(muet), nom, { lot: p.lotSha256, arrivee: p.arrivee.empreinte, resume: resume ?? (p.type === 'lot' ? RESUME_LOT : RESUME_MIGRATION), journal });
};
const journal = (...guids: string[]): void => writeFileSync(chemins(d).episodes, guids.map(LIGNE).join(''));
const approbations = (): number => lireApprobations(d).length;

describe('U7 bis : le clic juge le journal des épisodes avant toute écriture', () => {
  it('J2 : un retrait noté après la vue d’un lot : « Actualise », aucune approbation, aucune requête (mutation : retirer l’appel)', async () => {
    const nom = lotAvec(0);
    journal('e2');
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: ACTUALISE(nom) });
    expect([approbations(), envois, enCours(d)]).toEqual([0, 0, []]);
  });

  it('J3 : un lot dont le journal égale ses rangs, mais pas ce que la vue a montré : « Actualise »', async () => {
    journal('e2');
    const nom = lotAvec(1);
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: ACTUALISE(nom) });
    expect([approbations(), envois]).toEqual([0, 0]);
  });

  it('J5 : un complet dont le journal a bougé depuis la vue : « relis cette page », il garde son nom', async () => {
    const nom = migration();
    journal('e2');
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: RELIS(nom) });
    expect([approbations(), envois]).toEqual([0, 0]);
  });

  it('J4 : un lot, n = r = vu : il part', async () => {
    journal('e2');
    const nom = lotAvec(1);
    expect((await clic(nom, 1)).issue).toBe('publiee');
    expect(envois).toBe(1);
  });

  it('J6 : un complet, n = vu, une ligne en attente qu’il ne porte pas : il part', async () => {
    journal('e2');
    expect((await clic(migration(), 1)).issue).toBe('publiee');
    expect(envois).toBe(1);
  });

  it('J1 : un journal illisible : l’arrêt remonte (code 1 chez principal), rien d’écrit', async () => {
    const nom = lotAvec(0);
    writeFileSync(chemins(d).episodes, '{pas du json}\n');
    await expect(clic(nom, 0)).rejects.toThrow(new ErreurDossier('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma'));
    expect([approbations(), envois]).toEqual([0, 0]);
  });

  it('J1b : une marque illisible, un lot : l’arrêt nomme le fichier, rien d’écrit', async () => {
    const nom = lotAvec(0);
    writeFileSync(chemins(d).publies, '{pas du json}\n');
    await expect(clic(nom, 0)).rejects.toThrow(new ErreurDossier('evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma'));
    expect([approbations(), envois]).toEqual([0, 0]);
  });

  it('J1c : une marque illisible, une migration : elle part, et J5 reste jugé', async () => {
    journal('e2');
    const nom = migration();
    writeFileSync(chemins(d).publies, '{pas du json}\n');
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: RELIS(nom) });
    expect((await clic(nom, 1)).issue).toBe('publiee');
  });

  it('U4 passe avant : le second clic, après un retrait noté, reste « déjà publiée »', async () => {
    const nom = lotAvec(0);
    expect((await clic(nom, 0)).issue).toBe('publiee');
    journal('e2');
    expect((await clic(nom, 0)).issue).toBe('deja-publiee');
    expect(envois).toBe(1);
  });

  it('U7 passe avant : un envoi en cours reste « en-cours », même si le journal a bougé', async () => {
    const nom = lotAvec(0);
    expect((await clic(nom, 0, true)).issue).toBe('en-cours');
    journal('e2');
    expect((await clic(nom, 0)).issue).toBe('en-cours');
    expect(envois).toBe(1);
  });
});

describe('F2 : la vue et le clic jugent pareil, sur la même table (mutation : inverser le test du type)', () => {
  it.each([
    ['lot, journal égal à ses rangs', () => lotAvec(1), false],
    ['lot, journal plus long que ses rangs', () => lotAvec(0), true],
    ['lot, journal plus court que ses rangs', () => lotAvec(2), true],
    ['complet, une ligne en attente', migration, false],
  ] as const)('%s', async (_nom, preparer, bouge) => {
    journal('e2');
    const nom = preparer();
    const v = vuePreparation(d, nom, 'un', () => T0);
    expect(v.journal.bouge).toBe(bouge);
    expect((await clic(nom, v.journal.lignes)).issue).toBe(bouge ? 'refus' : 'publiee');
  });
});

describe('U7 ter : le clic recalcule la vue avant toute écriture (S-8, PR07bR-D12)', () => {
  const EXPORT = (nom: string): string => `préparation ${nom} : l’export de cette préparation ne correspond plus : à préparer de nouveau ; rien n’est écrit`;
  const INCOMPLETE = (nom: string): string => `préparation ${nom} : cette préparation ne se montre pas en entier : elle ne se publie pas ici ; rien n’est écrit`;
  const AUTRE_RESUME = (nom: string): string => `préparation ${nom} : ce résumé n’est pas celui de cette préparation ; rien n’est écrit`;
  const RESUME_INCOMPLET = 'lot publication, du n° 41 au n° 42 ; oeuvres : modification 1';
  const exportDe = (nom: string): string => join(chemins(d).construit(nom), 'export.gz');
  /** Un lot dont un écart est trop long pour se montrer (V3) : `incomplet` n'est pas vide. */
  const lotIncomplet = (): string => {
    const arrivee = lignes({ oeuvres: [oeuvreL('a', { title: 'y'.repeat(5000) }), oeuvreL('b'), oeuvreL('c'), oeuvreL('d')] });
    return deposerPreparation(d, lot(L(0), arrivee, point(41, L(0)), [], { approbation: false }), arrivee);
  };
  const rienDEcrit = (): void => expect([approbations(), envois, enCours(d)]).toEqual([0, 0, []]);

  it('a : l’export de la préparation est absent : refus, aucune approbation (mutation : laisser remonter EnvoiImpossible)', async () => {
    const nom = lotAvec(0);
    rmSync(exportDe(nom));
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: EXPORT(nom) });
    rienDEcrit();
  });

  it('a : l’export dit une autre arrivée : refus, aucune approbation', async () => {
    const nom = lotAvec(0);
    writeFileSync(exportDe(nom), ecrireExport(L(2)).compresse);
    expect(await clic(nom, 0)).toEqual({ fait: false, code: 1, issue: 'refus', texte: EXPORT(nom) });
    rienDEcrit();
  });

  it('b : l’export du départ est absent : l’arrêt du dossier remonte (code 1 chez principal), rien d’écrit', async () => {
    const nom = lotAvec(0);
    rmSync(chemins(d).exportDe(41));
    await expect(clic(nom, 0)).rejects.toThrow(new ErreurDossier('41.export.gz absent'));
    rienDEcrit();
  });

  it('c : une vue incomplète, même avec le bon résumé (une requête écrite à la main) : refus, aucune approbation', async () => {
    const nom = lotIncomplet();
    expect(vuePreparation(d, nom, 'un', () => T0).resume).toBe(RESUME_INCOMPLET);
    expect(await clic(nom, 0, false, RESUME_INCOMPLET)).toEqual({ fait: false, code: 1, issue: 'refus', texte: INCOMPLETE(nom) });
    rienDEcrit();
  });

  it('c : une approbation de secours déjà là ne fait pas passer une vue incomplète par l’écran', async () => {
    const nom = lotIncomplet();
    approuver({ dossier: d, actif: true, source: 'un', horloge: () => T0, nouvelId: () => client(false).nouvelId() }, nom, 'cli', 'Commande de secours');
    expect(await clic(nom, 0, false, RESUME_INCOMPLET)).toEqual({ fait: false, code: 1, issue: 'refus', texte: INCOMPLETE(nom) });
    expect([approbations(), envois, enCours(d)]).toEqual([1, 0, []]);
  });

  it('d : un résumé qui n’est pas celui de la préparation : refus, aucune approbation (mutation : retirer la comparaison)', async () => {
    const nom = lotAvec(0);
    expect(await clic(nom, 0, false, 'lot publication, du n° 41 au n° 42 ; episodes : ajout 9')).toEqual({ fait: false, code: 1, issue: 'refus', texte: AUTRE_RESUME(nom) });
    rienDEcrit();
  });

  it('e : tout concorde : publiée, et l’approbation porte le résumé de la vue', async () => {
    const nom = lotAvec(0);
    expect((await clic(nom, 0)).issue).toBe('publiee');
    expect(lireApprobations(d).map((a) => [a.decision, a.resume])).toEqual([['approuvee', RESUME_LOT], ['utilisee', RESUME_LOT]]);
    expect(envois).toBe(1);
  });

  it('U7 bis passe avant : un journal qui a bougé et un résumé faux : le remède du journal', async () => {
    const nom = lotAvec(0);
    journal('e2');
    expect(await clic(nom, 0, false, 'un autre résumé')).toEqual({ fait: false, code: 1, issue: 'refus', texte: ACTUALISE(nom) });
    rienDEcrit();
  });

  it('U7 passe avant : un envoi en cours et un export cassé : on attend, rien de plus n’est écrit', async () => {
    const nom = lotAvec(0);
    expect((await clic(nom, 0, true)).issue).toBe('en-cours');
    const avant = readFileSync(chemins(d).approbations);
    rmSync(exportDe(nom));
    expect((await clic(nom, 0)).issue).toBe('en-cours');
    expect([readFileSync(chemins(d).approbations).equals(avant), envois]).toEqual([true, 1]);
  });

  it('U4 passe avant : le second clic reste « déjà publiée », même si l’export de la préparation a disparu', async () => {
    const nom = lotAvec(0);
    expect((await clic(nom, 0)).issue).toBe('publiee');
    rmSync(exportDe(nom));
    expect((await clic(nom, 0)).issue).toBe('deja-publiee');
    expect(envois).toBe(1);
  });
});
