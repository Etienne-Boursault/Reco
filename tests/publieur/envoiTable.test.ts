/**
 * COUPE-T (plan PR-07v § 4.2.2 et § 7.2, F10) : la table d'états d'un envoi, sur toutes les
 * combinaisons de ses six entrées (où est l'envoi, la dernière ligne de son approbation, celle du
 * registre pour son `envoiId`, un blocage, l'expiration, la lecture d'`etat`). Chaque combinaison a
 * exactement une ligne de l'attendu, écrit ici à la main depuis le plan, et `ligneDe` rend cette
 * ligne et son action. Les impossibles arrêtent (`impossible`). Sans base de test.
 *
 * PR-07v-4b (19/11, plan § 20.0) : COUPE-T-R, les lignes EV-R, EV-Rc et EV-Rr d'une remise coupée.
 * Revue 1 de 07v-4b (plan § 20.8, PR07v-D148) : `SCHEMA_ENVOI` n'admet `manuelle` et `remet` que pour une remise.
 */
import { describe, expect, it } from 'vitest';
import { ligneDe, SCHEMA_ENVOI } from '../../src/publieur/envoi.ts';
import type { Entrees } from '../../src/publieur/envoi.ts';

const LIEUX = ['absent', 'envois', 'faits'] as const;
const APPROBATIONS = ['approuvee', 'utilisee', 'expiree', 'importee', 'aucune'] as const;
const REGISTRES = ['aucune', 'confirmation', 'refus'] as const;
const ETATS = ['arrivee', 'inutile', 'au-dela', 'ailleurs', 'avant'] as const;

type Ligne = { ligne: string; quand: (e: Entrees) => boolean; action: (e: Entrees) => string };
const est = (e: Entrees, lieu: string, approbation: string, registre: string): boolean => e.lieu === lieu && e.approbation === approbation && e.registre === registre;

/** L'attendu, ligne par ligne du § 4.2.2 ; EVi et la cinquième lecture d'`etat` sont les ajouts de 07v-2 (§ 16), EV-R3 celui de sa revue 1. */
const ATTENDU: Ligne[] = [
  { ligne: 'EV0', quand: (e) => est(e, 'absent', 'approuvee', 'aucune'), action: (e) => (e.expiree ? 'expirer' : e.blocage ? 'refuser' : 'ecrire') },
  { ligne: 'EV1', quand: (e) => est(e, 'envois', 'approuvee', 'aucune'), action: (e) => (e.expiree ? 'expirer' : e.blocage ? 'rien' : 'marquer') },
  { ligne: 'EV1x', quand: (e) => est(e, 'envois', 'expiree', 'aucune'), action: () => 'deplacer' },
  {
    ligne: 'EV2', quand: (e) => est(e, 'envois', 'utilisee', 'aucune'),
    action: (e) => (e.etat === 'arrivee' ? 'confirmer' : e.etat === 'avant' && !e.blocage ? 'renvoyer' : 'rien'),
  },
  { ligne: 'EV2c', quand: (e) => est(e, 'envois', 'utilisee', 'confirmation'), action: () => 'finir' },
  { ligne: 'EV2r', quand: (e) => est(e, 'envois', 'utilisee', 'refus'), action: () => 'deplacer' },
  { ligne: 'EV3', quand: (e) => est(e, 'faits', 'utilisee', 'confirmation'), action: () => 'rien' },
  { ligne: 'EV4', quand: (e) => est(e, 'faits', 'utilisee', 'refus') || est(e, 'faits', 'expiree', 'aucune') || est(e, 'absent', 'expiree', 'aucune'), action: () => 'rien' },
  { ligne: 'EVi', quand: (e) => e.approbation === 'importee' && e.lieu === 'absent', action: () => 'rien' },
  // 07v-4b (plan § 20.0, COUPE-T-R) : une remise coupée, lue comme EV2 (D36) ; le juge de la remise décide le reste (D139).
  { ligne: 'EV-R', quand: (e) => est(e, 'envois', 'aucune', 'aucune'), action: (e) => (e.etat === 'arrivee' ? 'confirmer' : e.etat === 'inutile' || e.blocage ? 'rien' : 'remise') },
  { ligne: 'EV-Rc', quand: (e) => est(e, 'envois', 'aucune', 'confirmation'), action: () => 'finir' },
  { ligne: 'EV-Rr', quand: (e) => est(e, 'envois', 'aucune', 'refus'), action: () => 'deplacer' },
  { ligne: 'EV-R3', quand: (e) => e.approbation === 'aucune' && e.lieu === 'faits' && e.registre !== 'aucune', action: () => 'rien' },
  {
    ligne: 'impossible',
    quand: (e) => (e.approbation === 'utilisee' && e.lieu === 'absent') // utilisée sans envoi écrit
      || (e.approbation === 'approuvee' && (e.lieu === 'faits' || e.registre !== 'aucune')) // dans faits/, ou une ligne au registre, encore approuvée
      || (e.approbation === 'expiree' && e.registre !== 'aucune') // expirée, donc jamais envoyée
      || est(e, 'faits', 'utilisee', 'aucune') // terminé sans ligne
      || (e.approbation === 'importee' && e.lieu !== 'absent') // un envoi local pour une approbation d'ailleurs
      || (e.approbation === 'aucune' && e.lieu === 'absent') // rien du tout
      || est(e, 'faits', 'aucune', 'aucune'), // une remise dans faits/ sans ligne
    action: () => 'impossible',
  },
];

function* combinaisons(): Generator<Entrees> {
  for (const lieu of LIEUX) for (const approbation of APPROBATIONS) for (const registre of REGISTRES) {
    for (const blocage of [false, true]) for (const expiree of [false, true]) for (const etat of ETATS) yield { lieu, approbation, registre, blocage, expiree, etat };
  }
}

describe('COUPE-T : la table d’un envoi, toute entière', () => {
  it('COUPE-T : chaque combinaison des six entrées a une seule ligne, et ligneDe rend cette ligne et son action', () => {
    let n = 0;
    for (const e of combinaisons()) {
      const lignes = ATTENDU.filter((l) => l.quand(e));
      expect(lignes.map((l) => l.ligne), JSON.stringify(e)).toHaveLength(1);
      expect(ligneDe(e), JSON.stringify(e)).toEqual({ ligne: lignes[0].ligne, action: lignes[0].action(e) });
      n += 1;
    }
    expect(n).toBe(3 * 5 * 3 * 2 * 2 * 5);
  });

  it('COUPE-T : les sorties de la règle : un blocage n’arrête ni une lecture ni une confirmation, et arrête tout envoi', () => {
    const ev2 = { lieu: 'envois', approbation: 'utilisee', registre: 'aucune', expiree: true } as const;
    expect(ligneDe({ ...ev2, blocage: true, etat: 'arrivee' }).action).toBe('confirmer');
    expect(ligneDe({ ...ev2, blocage: true, etat: 'avant' }).action).toBe('rien');
    // L'expiration ne se juge jamais pour EV2 : seul le site la juge (le renvoi part après 24 h).
    expect(ligneDe({ ...ev2, blocage: false, etat: 'avant' }).action).toBe('renvoyer');
    expect(ligneDe({ lieu: 'envois', approbation: 'approuvee', registre: 'aucune', blocage: true, expiree: false, etat: 'avant' }).action).toBe('rien');
  });
});

describe('SCHEMA_ENVOI (PR07v-D139, D148) : le fichier d’un envoi', () => {
  it('SCHEMA_ENVOI : une remise, sans approbation ni préparation, porte remet, et manuelle si renvoyer --remise l’a écrite ; un lot ne porte ni l’un ni l’autre', () => {
    const p = { numero: 41, empreinte: 'a'.repeat(64) };
    const commun = { v: 1, base: { numero: 0, empreinte: 'b'.repeat(64) }, apres: p, envoiId: 'EnvoiDeTestxxxxxxxxxxA', corps: { octets: 1, sha256: 'c'.repeat(64) }, rangs: { episodes: 0, identifiants: 0 } };
    const remise = { ...commun, action: 'complet', motif: 'remise', remet: 41 };
    const lot = { ...commun, action: 'lot', motif: 'publication', approbationId: 'ApprobationDeTestxxxxA', preparation: `0-${'d'.repeat(12)}` };
    const passe = (o: object): boolean => SCHEMA_ENVOI.safeParse(o).success;
    expect([passe(remise), passe({ ...remise, manuelle: true }), passe(lot)]).toEqual([true, true, true]);
    expect([passe({ ...lot, manuelle: true }), passe({ ...lot, remet: 41 }), passe({ ...remise, remet: undefined }), passe({ ...remise, approbationId: lot.approbationId })]).toEqual([false, false, false, false]);
  });
});
