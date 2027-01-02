/**
 * ISSUES-R (plan PR-07b § 5.5 ; T-SORTIE, la ligne `recuperer` ; PR07b-D32, D18) : chaque sortie de la commande
 * `recuperer` (chaque `return` de `tour` dans `classer.ts`, et de `terminer` dans `controle.ts`) rend son issue fermée et,
 * quand une publication attend ou bloque, `donnees: { numero }` ; une ligne par sortie, sur les bancs de PR-07v
 * (`aidesRecuperer.ts`). La garde de totalité vérifie que la table couvre exactement la liste fermée, écrite ici en dur
 * (F6) ; une sortie sans issue, ou d'une autre issue, rend sa ligne rouge. Les sorties propres à la vérification (V3)
 * sont des `fait` de `verifier` (T-SORTIE) : elles ne sont pas ici.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import type { EcrivainDeTravail } from '../../src/publieur/recuperer.ts';
import { principal } from '../../src/publieur/principal.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { episodeL, lignes } from '../catalog/lignesFixture.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, envoiDeVenus, siteDuJournal, travailDe } from './aidesRecuperer.ts';
import type { LigneDuJournal, TravailDeTest } from './aidesRecuperer.ts';
import { ecrireCle } from './siteDeTest.ts';

/** La liste fermée des issues de `recuperer` (T-SORTIE), et leur code. */
const ISSUES = { rien: 0, conclu: 0, 'attend-tour': 0, 'attend-envoi': 0, 'sous-blocage': 0, bloque: 0, 'sans-reponse': 1 } as const;
type IssueR = keyof typeof ISSUES;

const POSTE = { approbation: { methode: 'poste' } };
const copie = (l: Lignes): Lignes => JSON.parse(JSON.stringify(l)) as Lignes;
/** Le lot du poste au n° 42 qui change le titre de e1. */
const titre42 = (): LigneDuJournal => enLigne(lot(L(0), lignes({ episodes: lignes().episodes.map((e) => (e.guid === 'e1' ? episodeL('e1', { title: 'Du poste' }) : e)) }), point(41, L(0)), [], POSTE));
/** Le travail dont l'écrivain écrit dans W (le contrôle final passe) ; `oublier` : il oublie ce champ (R6). */
const ecrivant = (d: string, oublier?: string): TravailDeTest => {
  const W = copie(L(0));
  return travailDe(d, { W, ecrivain: ecrivainSur(W, oublier === undefined ? {} : { oublier }) });
};
const poser = (d: string, nom: string): void => writeFileSync(join(d, nom), '{"le":"2026-11-19T06:00:00.000Z","motif":"test","v":1}\n');
const plein = () => lot(L(0), L(1), point(41, L(0)));

interface Cas { nom: string; issue: IssueR; numero?: number; monter: () => Promise<unknown> }
/** Lance `recuperer` sur `d` et le journal `publications` ; `alertes` fausse : l'alerte ne s'écrit pas. */
async function lancer(d: string, publications: LigneDuJournal[], o: { travail?: TravailDeTest; panne?: boolean; alertesEnPanne?: boolean } = {}) {
  const ctx = contexteDe(d, siteDuJournal(() => publications, o.panne === true ? { conduite: 'reessayer', code: 'base', cause: 'base' } : undefined), o.travail ?? travailDe(d));
  if (o.alertesEnPanne === true) ctx.ports.alertes = { signaler: () => false };
  return recuperer(ctx);
}

const CAS: Cas[] = [
  { nom: 'le journal sans réponse (RC1)', issue: 'sans-reponse', monter: () => lancer(dossierAvecC(), [], { panne: true }) },
  {
    nom: 'la J2 d’un envoi abandonné attend l’envoi en cours (RC9, D9)', issue: 'attend-envoi', numero: 42,
    monter: () => {
      const d = dossierAvecC();
      const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
      envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
      return lancer(d, [e.ligne]);
    },
  },
  {
    nom: 'rien à importer sous BLOQUE-RECUPERATION (R1, FR3b)', issue: 'sous-blocage',
    monter: () => {
      const d = dossierAvecC();
      poser(d, 'BLOQUE-RECUPERATION');
      return lancer(d, []);
    },
  },
  {
    nom: 'une publication à importer sous BLOQUE-RECUPERATION : arrêt devant elle (R1)', issue: 'sous-blocage', numero: 42,
    monter: () => {
      const d = dossierAvecC();
      poser(d, 'BLOQUE-RECUPERATION');
      return lancer(d, [titre42()]);
    },
  },
  { nom: 'rien après C, rien à contrôler (R4)', issue: 'rien', monter: () => lancer(dossierAvecC(), []) },
  {
    nom: 'rien à contrôler, RECUPERATION-EN-ATTENTE levé (R4)', issue: 'rien',
    monter: () => {
      const d = dossierAvecC();
      poser(d, 'RECUPERATION-EN-ATTENTE');
      return lancer(d, []);
    },
  },
  {
    nom: 'une J2 de venus confirmée, rien à importer (R4)', issue: 'rien',
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [envoiDeVenus(d, plein(), L(1)).ligne]);
    },
  },
  {
    nom: 'un lot du poste importé, le contrôle final passe (R5)', issue: 'conclu',
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [titre42()], { travail: ecrivant(d) });
    },
  },
  {
    nom: 'le contrôle passe, son alerte ne s’écrit pas : jusqua n’avance pas (R5, D202)', issue: 'conclu',
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [titre42()], { travail: ecrivant(d), alertesEnPanne: true });
    },
  },
  {
    nom: 'le contrôle final en défaut : BLOQUE-RECUPERATION posé (R6)', issue: 'bloque',
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [titre42()], { travail: ecrivant(d, 'title') });
    },
  },
  {
    nom: 'le contrôle en défaut, son alerte ne s’écrit pas : les blocages restent posés (R6, D202)', issue: 'bloque',
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [titre42()], { travail: ecrivant(d, 'title'), alertesEnPanne: true });
    },
  },
  {
    nom: 'l’écrivain trouve le verrou de la chaîne : l’import attend (D226, RE2)', issue: 'attend-tour', numero: 42,
    monter: () => {
      const d = dossierAvecC();
      const ecrivain: EcrivainDeTravail = { ecrire: () => ({ fait: false, attendre: true, texte: 'Un autre script pipeline tourne déjà' }), identifiants: () => ({ fait: true, texte: 'rejoués' }) };
      return lancer(d, [titre42()], { travail: travailDe(d, { W: copie(L(0)), ecrivain }) });
    },
  },
  {
    nom: 'l’import arrêté : l’écrivain refuse (RECUP-12)', issue: 'bloque', numero: 42,
    monter: () => {
      const d = dossierAvecC();
      return lancer(d, [enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE))]);
    },
  },
  {
    nom: 'un envoi de venus d’une autre arrivée : J1, historique inexplicable (K2x)', issue: 'bloque', numero: 42,
    monter: () => {
      const d = dossierAvecC();
      const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
      return lancer(d, [enLigne(lot(L(0), L(2), point(41, L(0))), { envoiId: e.envoiId })]);
    },
  },
  {
    nom: 'la chaîne rompue au n° 43 après la J2 au n° 42 (RC6, RC8)', issue: 'bloque', numero: 43,
    monter: () => {
      const d = dossierAvecC();
      const e = envoiDeVenus(d, plein(), L(1));
      return lancer(d, [e.ligne, enLigne(lot(L(0), L(2), point(41, L(0))), { plus: { numero: 43, apres: point(43, L(2)) } })]);
    },
  },
];

describe('ISSUES-R : l’issue de chaque sortie de recuperer (T-SORTIE)', () => {
  it.each(CAS)('$nom : $issue', async (c) => {
    const r = (await c.monter()) as { fait: boolean; issue?: string; donnees?: unknown };
    expect({ fait: r.fait, issue: r.issue, donnees: r.donnees }).toEqual({ fait: ISSUES[c.issue] === 0, issue: c.issue, donnees: c.numero === undefined ? undefined : { numero: c.numero } });
  });

  it('la ligne de sortie de principal porte l’issue de recuperer : sans-reponse, de code 1 (le site injoignable), pas refus', async () => {
    const d = dossierAvecC();
    const racine = join(d, '..');
    const cle = ecrireCle(racine, 'venus');
    const env = {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier, RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase,
      RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', RECO_PUBLICATION_SORTIE: 'json',
    };
    const sortie: string[] = [];
    const fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof globalThis.fetch;
    const code = await principal(['recuperer', '--source', 'un', '--sortie-chaine', join(racine, 'output')], { env, sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: () => T0, fetch });
    expect(sortie).toHaveLength(1);
    expect([code, SCHEMA_SORTIE.parse(JSON.parse(sortie[0]))]).toMatchObject([1, { commande: 'recuperer', code: 1, issue: 'sans-reponse', texte: expect.stringMatching(/^recuperer : le journal du site ne se lit pas/) }]);
  });

  it('totalité : la table couvre chaque issue de la liste fermée, et aucune autre', () => {
    expect([...new Set(CAS.map((c) => c.issue))].sort()).toEqual(Object.keys(ISSUES).sort());
  });

  it('SCHEMA_SORTIE : chaque issue de recuperer, à son code ; ni fait, ni attend-recuperer, ni une issue de recuperer sous une autre commande', () => {
    const ligne = (commande: string, issue: string, code: number) => SCHEMA_SORTIE.safeParse({ v: 1, commande, code, issue, texte: 't', apres: { c: 41, blocages: [], envoiEnCours: false } }).success;
    for (const [issue, code] of Object.entries(ISSUES)) expect([issue, ligne('recuperer', issue, code), ligne('recuperer', issue, 1 - code), ligne('verifier', issue, code)]).toEqual([issue, true, false, false]);
    expect([ligne('recuperer', 'fait', 0), ligne('recuperer', 'attend-recuperer', 0), ligne('recuperer', 'refus', 1)]).toEqual([false, false, true]);
  });
});
