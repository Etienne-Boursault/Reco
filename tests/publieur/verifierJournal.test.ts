/**
 * La ligne V3 de `verifier` dès 07v-5a (plan PR-07v § 4.4.3, ligne V3 ; § 4.6.2 ; PR07v-D181) : après
 * `RECUPERATION-EN-ATTENTE`, le journal lu depuis C et classé : l'envoi coupé de venus trouvé (J2) est confirmé ; une
 * chaîne rompue (J1) pose `BLOQUE-RECUPERATION` avec l'alerte de V6 ; une publication à importer attend `recuperer` ;
 * un journal sans réponse compte sa cause (D67). Le site est simulé : `etat` écrit ici par `SCHEMA_ETAT`, le journal
 * par `siteDuJournal` (F6) ; aucune base de test.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blocagePresent } from '../../src/publieur/dossier.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import type { Issue, JournalLu } from '../../src/publieur/reponses.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { dossierAvecC, enLigne, envoiDeVenus, verifierSur } from './aidesRecuperer.ts';
import type { LigneDuJournal } from './aidesRecuperer.ts';

const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}`);
const observations = (d: string): string[] => readFileSync(join(d, 'observations.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).classe);
const lotDuPoste = (k: number) => lot(L(k), L(k + 1), point(41 + k, L(k)), [], { approbation: { methode: 'poste' } });

describe('V3 dès 07v-5a : le journal lu et classé (D181)', () => {
  it('V3, J2 : l’envoi coupé de venus au n° 42, le poste au n° 43 : 42 confirmé, 43 attend recuperer ; ni BLOQUE-RECUPERATION, ni alerte d’import', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, lot(L(0), L(1), point(41, L(0))), L(1));
    const { r, vues, appels } = await verifierSur(d, [e.ligne, enLigne(lotDuPoste(1))], [43, L(2)]);
    expect([r.texte, resultats(d), blocagePresent(d), appels, observations(d)]).toEqual(['vérification : V3 ; recuperer : 1 publication de venus confirmée (n° 42) ; la publication n° 43 attend recuperer', ['41 applique', '42 applique'], ['RECUPERATION-EN-ATTENTE'], [41], ['avance']]);
    expect(existsSync(join(d, 'envois', 'faits', `${e.envoiId}.json`))).toBe(true);
    expect(vues.filter((v) => /^(recuperation|publication|import|historique) /.test(v)).map((v) => v.split(' : ')[0])).toEqual(['recuperation', 'publication']);
  });

  it('V3, J1 : la chaîne rompue au n° 42 : BLOQUE-RECUPERATION, l’alerte « historique inexplicable » de V6 ; l’observation reste avance', async () => {
    const d = dossierAvecC();
    const casse = enLigne(lot(L(0), L(1), point(40, L(0))), { plus: { numero: 42, apres: point(42, L(1)) } });
    const { r, vues } = await verifierSur(d, [casse], [42, L(1)]);
    expect([r.texte, blocagePresent(d), observations(d), resultats(d)]).toEqual([expect.stringMatching(/^vérification : V3 ; recuperer : historique inexplicable : n° 42 : la base n° 40 .* BLOQUE-RECUPERATION posé ; aucune action$/), ['BLOQUE-RECUPERATION', 'RECUPERATION-EN-ATTENTE'], ['avance'], ['41 applique']]);
    expect(vues.filter((v) => v.startsWith('historique'))).toEqual([expect.stringMatching(/^historique : vérification \(V3\) : historique inexplicable : n° 42 : la base n° 40 .* BLOQUE-RECUPERATION en place ; aucune action$/)]);
  });

  it('R-7, D183 : une seconde vérification sous le même BLOQUE-RECUPERATION dit « toujours posé », et son alerte, au texte stable, ne repart pas', async () => {
    const d = dossierAvecC();
    const casse = enLigne(lot(L(0), L(1), point(40, L(0))), { plus: { numero: 42, apres: point(42, L(1)) } });
    const un = await verifierSur(d, [casse], [42, L(1)]);
    const deux = await verifierSur(d, [casse], [42, L(1)]);
    expect([un.r.texte.includes('BLOQUE-RECUPERATION posé'), deux.r.texte.includes('BLOQUE-RECUPERATION toujours posé'), deux.r.texte.includes('BLOQUE-RECUPERATION posé')]).toEqual([true, true, false]);
    expect([un.salon.filter((v) => v.startsWith('historique')).length, deux.salon.filter((v) => v.startsWith('historique')).length]).toEqual([1, 0]);
  });

  it('R-5, D183 : sous V3, la page vide qui annonce une suite passe par le rythme : la même alerte, une seule fois au salon sur deux vérifications ; la ligne dit le défaut', async () => {
    const d = dossierAvecC();
    const pageVide: Issue<JournalLu> = { conduite: 'confirmer', valeur: { v: 1, publications: [], suite: true } };
    const un = await verifierSur(d, [], [42, L(1)], pageVide);
    const deux = await verifierSur(d, [], [42, L(1)], pageVide);
    const defauts = (v: string[]): string[] => v.filter((x) => x.startsWith('defaut'));
    expect([defauts(un.salon).length, defauts(deux.salon).length, defauts(deux.vues).length]).toEqual([1, 0, 1]);
    expect(defauts(un.salon)[0]).toMatch(/^defaut : vérification \(V3\) : journal depuis 41 : une page vide annonce une suite/);
    expect(un.r.texte).toMatch(/^vérification : V3 ; recuperer : le journal du site ne se lit pas \(defaut page-vide\)/);
  });

  it('R-6, D183 : l’attente D9 (un autre envoi en cours) est dite à la ligne de la vérification, sans alerte de plus', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, lot(L(0), L(1), point(41, L(0))), L(1), { lieu: 'faits' });
    envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
    const { r, vues } = await verifierSur(d, [e.ligne], [43, L(2)]);
    expect(r.texte).toMatch(/^vérification : V3 ; recuperer : la publication n° 42 de venus \(l’envoi abandonné .*\) attend : l’envoi .* est en cours \(D9\)/);
    expect(vues.filter((v) => /^(import|historique) /.test(v))).toEqual([]);
  });

  it('V3, J3 : une publication du poste : rien de plus que RECUPERATION-EN-ATTENTE (elle attend recuperer)', async () => {
    const d = dossierAvecC();
    const { vues } = await verifierSur(d, [enLigne(lotDuPoste(0))], [42, L(1)]);
    expect([blocagePresent(d), vues.filter((v) => /^(import|historique) /.test(v))]).toEqual([['RECUPERATION-EN-ATTENTE'], []]);
  });

  it('V3, le journal sans réponse (reessayer) : sa cause comptée comme celle d’etat (D67) ; rien d’autre', async () => {
    const d = dossierAvecC();
    const { comptes } = await verifierSur(d, [], [42, L(1)], { conduite: 'reessayer', code: 'rythme', cause: 'rythme' });
    expect([comptes.get('rythme'), blocagePresent(d)]).toEqual([1, ['RECUPERATION-EN-ATTENTE']]);
  });
});
