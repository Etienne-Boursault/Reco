/**
 * T-SECOURS (plan PR-07b-R § 3.1 ; PR07bR-D2, constat C-1, L-5, 23/11) : la commande `publier <approbationId>`, G1 à G8,
 * jouée par `principal`. Un retrait noté après l'approbation d'un lot ne part pas avec un lot périmé : ni envoi, ni ligne
 * `utilisee`, ni requête au site ; une reprise (G2, G4) n'est jamais bloquée. Mutation citée par la PR (F6) : retirer le
 * test de l'envoi écrit (G4) bloque la reprise. Le site ne répond pas : un envoi écrit reste en suspens.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chemins } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import type { Contexte } from '../../src/publieur/envoi.ts';
import { principal } from '../../src/publieur/principal.ts';
import { ajouterApprobation, lireApprobations } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { complet, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe, deposerPreparation, nomDePreparation } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';
import { ecrireCle } from './siteDeTest.ts';

const LE = '2026-11-17T12:00:00.000Z';
const REFUS = 'le journal des épisodes a changé depuis l’approbation : à préparer de nouveau';
const LIGNE = `${JSON.stringify({ type: 'retirerEpisode', guid: 'e2', motif: 'm', le: LE })}\n`;
let racine: string;
let d: string;
let appels: string[];
let sortie: string[];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'publier-secours-'));
  d = join(racine, 'publication');
  mkdirSync(d);
  appels = [];
  sortie = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

function lancer(id: string): Promise<number> {
  const cle = ecrireCle(racine, 'venus');
  const env = {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1',
  };
  return principal(['publier', id, '--source', 'un'], {
    env, sortie: (l) => void sortie.push(l), erreur: (l) => void sortie.push(l), horloge: () => T0,
    fetch: (async (u: string) => {
      appels.push(u);
      throw new TypeError('fetch failed');
    }) as typeof fetch,
  });
}

const corpsLot = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
/** Une approbation du lot, sa préparation à `rangs` lignes du journal. */
function approuve(rangs = 0): LigneApprobation {
  deposerPreparation(d, corpsLot, L(1), { episodes: rangs, identifiants: 0 });
  const a = approbationDe(corpsLot, T0) as LigneApprobation;
  ajouterApprobation(d, a);
  return a;
}
const decisions = (id: string): string[] => lireApprobations(d).filter((l) => l.approbationId === id).map((l) => l.decision);
const envoiEcrit = (id: string): boolean => existsSync(join(d, 'envois', `${id}.json`));
/** L'envoi de `a` écrit dans `envois/`, comme l'écrit `ecrireEnvoi`, par une première commande sur un journal encore égal. */
async function envoyerPuisNoter(a: LigneApprobation): Promise<void> {
  await lancer(a.approbationId);
  expect(envoiEcrit(a.envoiId)).toBe(true);
  writeFileSync(chemins(d).episodes, LIGNE);
  appels = [];
  sortie = [];
}

describe('T-SECOURS : la commande publier, G1 à G8', () => {
  it('G1 : une approbation inconnue : pas de contrôle, publier dit « inconnue »', async () => {
    writeFileSync(chemins(d).episodes, LIGNE);
    expect(await lancer('Axxxxxxxxxxxxxxxxxxx9A')).toBe(1);
    expect(sortie.join('\n')).toContain('approbation Axxxxxxxxxxxxxxxxxxx9A inconnue du registre');
    expect(sortie.join('\n')).not.toContain(REFUS);
  });

  it.each(['expiree', 'importee'] as const)('G2 : dernière ligne %s : pas de contrôle, le journal n’est pas lu', async (decision) => {
    const a = approuve();
    ajouterApprobation(d, { ...a, decision });
    writeFileSync(chemins(d).episodes, '{pas du json}\n');
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain(REFUS);
    expect(sortie.join('\n')).not.toContain('evenements-episodes');
  });

  it('G2 : une approbation utilisée dont l’envoi est écrit se reprend, même si le journal a bougé', async () => {
    const a = approuve();
    await envoyerPuisNoter(a);
    expect(decisions(a.approbationId).at(-1)).toBe('utilisee');
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain(REFUS);
    expect(appels.length).toBeGreaterThan(0);
  });

  it('G3 : un complet approuvé : pas de contrôle (ses rangs valent 0), le journal n’est pas lu', async () => {
    const corps = complet(L(0), 'migration', point(41, L(0)), 42, { approbation: false });
    deposerPreparation(d, corps, L(0));
    const a = approbationDe(corps, T0) as LigneApprobation;
    ajouterApprobation(d, a);
    writeFileSync(chemins(d).episodes, '{pas du json}\n');
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain(REFUS);
    expect(envoiEcrit(a.envoiId)).toBe(true);
  });

  it('G3, J1c : un complet approuvé, la marque illisible : la voie de secours part, jusqu’à la requête au site', async () => {
    const corps = complet(L(0), 'migration', point(41, L(0)), 42, { approbation: false });
    deposerPreparation(d, corps, L(0));
    const a = approbationDe(corps, T0) as LigneApprobation;
    ajouterApprobation(d, a);
    writeFileSync(chemins(d).publies, '{pas du json}\n');
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain('evenements-publies');
    expect(decisions(a.approbationId)).toEqual(['approuvee', 'utilisee']);
    expect(appels.length).toBeGreaterThan(0);
  });

  it('G4 : approuvée, son envoi déjà écrit : la reprise continue malgré le retrait noté ensuite (mutation : retirer ce test)', async () => {
    const a = approuve();
    // Le vrai `ecrireEnvoi`, puis un arrêt avant le marquage : l'approbation reste `approuvee`, son envoi est écrit.
    const arret = { dossier: d, client: { source: 'un' }, ports: portsDeTest(), cleId: 'venus-2026-11', horloge: () => T0, apres: () => { throw new Error('arrêt simulé'); } } as unknown as Contexte;
    await expect(publier(arret, a.approbationId)).rejects.toThrow('arrêt simulé');
    expect([envoiEcrit(a.envoiId), decisions(a.approbationId)]).toEqual([true, ['approuvee']]);
    writeFileSync(chemins(d).episodes, LIGNE);
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain(REFUS);
    expect(decisions(a.approbationId)).toEqual(['approuvee', 'utilisee']);
    expect(appels.length).toBeGreaterThan(0);
  });

  it('G5 : journal illisible : code 1, rien d’écrit', async () => {
    const a = approuve();
    writeFileSync(chemins(d).episodes, '{pas du json}\n');
    expect(await lancer(a.approbationId)).toBe(1);
    expect(sortie.join('\n')).toContain('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma');
    expect([envoiEcrit(a.envoiId), decisions(a.approbationId), appels]).toEqual([false, ['approuvee'], []]);
  });

  it.each([['plus long', 0, LIGNE], ['raccourci', 2, LIGNE]] as const)('G6 : journal %s que les rangs : refus, code 1, ni envoi, ni ligne utilisee, ni requête', async (_nom, rangs, contenu) => {
    const a = approuve(rangs);
    writeFileSync(chemins(d).episodes, contenu);
    expect(await lancer(a.approbationId)).toBe(1);
    expect(sortie.join('\n')).toContain(REFUS);
    expect([envoiEcrit(a.envoiId), decisions(a.approbationId), appels]).toEqual([false, ['approuvee'], []]);
  });

  it('G7 : journal égal aux rangs : publier continue, l’envoi s’écrit', async () => {
    writeFileSync(chemins(d).episodes, LIGNE);
    const a = approuve(1);
    await lancer(a.approbationId);
    expect(sortie.join('\n')).not.toContain(REFUS);
    expect(envoiEcrit(a.envoiId)).toBe(true);
  });

  it('G8 : préparation absente ou illisible : arrêt nommé, code 1, rien d’écrit', async () => {
    const a = approuve();
    const fichier = chemins(d).preparation(nomDePreparation(corpsLot));
    rmSync(fichier);
    expect(await lancer(a.approbationId)).toBe(1);
    expect(sortie.join('\n')).toContain('preparation.json : absent');
    writeFileSync(fichier, '{"v":2}\n');
    expect(await lancer(a.approbationId)).toBe(1);
    expect(sortie.join('\n')).toContain('preparation.json : illisible ou hors de son schéma');
    expect([envoiEcrit(a.envoiId), decisions(a.approbationId), appels]).toEqual([false, ['approuvee'], []]);
  });
});
