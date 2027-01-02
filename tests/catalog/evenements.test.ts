/**
 * EVT-1 et EVT-2 (`03` § 2.3, Q-03) : le schéma fermé des événements et leurs
 * rangs ; LOT-SHA (`03` § 5, PR03-D5) : `lotSha256`, joué sur les vecteurs
 * L01 à L03 (`vecteurs-lot.json`). La lecture en séquence est dans
 * `evenementsSequence.test.ts`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ErreurCanonique } from '../../src/lib/catalog/canonique.ts';
import {
  controlerEvenements, ErreurEnvoi, lotSha256, octetsCouverts, type CorpsEnvoi,
} from '../../src/lib/catalog/evenements.ts';

const VALIDES: Record<string, unknown> = {
  retirerEpisode: { rang: 0, type: 'retirerEpisode', guid: 'e-1' },
  retablirEpisode: { rang: 0, type: 'retablirEpisode', guid: 'e-1' },
  emettre: { rang: 0, type: 'emettre', id: '00000003', cles: [['titre', 'createur'], ['autre titre', '']] },
  fusionner: { rang: 0, type: 'fusionner', id: '00000002', vers: '00000001' },
  scinder: { rang: 0, type: 'scinder', id: '00000002', depuis: '00000001' },
  supprimer: { rang: 0, type: 'supprimer', id: '00000002' },
};

const messages = (liste: unknown): string[] => controlerEvenements(liste).problemes.map((p) => `${p.regle} ${p.message}`);

describe('EVT-1 : le schéma fermé, un objet strict par type', () => {
  for (const [type, e] of Object.entries(VALIDES)) {
    it(`EVT-1 : un ${type} bien formé est accepté, tel quel`, () => {
      const r = controlerEvenements([e]);
      expect(r.problemes).toEqual([]);
      expect(r.evenements).toEqual([e]);
    });
  }

  const refuses: [string, unknown, string][] = [
    ['un type inconnu', { rang: 0, type: 'renommer', id: '00000001' }, 'type inconnu « renommer »'],
    ['un type absent', { rang: 0, id: '00000001' }, 'type inconnu'],
    ['un champ inconnu', { rang: 0, type: 'supprimer', id: '00000001', vers: '00000002' }, 'champ inconnu « vers »'],
    ['un champ manquant', { rang: 0, type: 'fusionner', id: '00000001' }, 'champ manquant « vers »'],
    ['un guid hors format', { rang: 0, type: 'retirerEpisode', guid: 'é 1' }, 'champ « guid » mal formé'],
    ['un id hors format', { rang: 0, type: 'supprimer', id: 'ABC' }, 'champ « id » mal formé'],
    ['un rang négatif', { rang: -1, type: 'supprimer', id: '00000001' }, 'champ « rang » mal formé'],
    ['un rang à virgule', { rang: 0.5, type: 'supprimer', id: '00000001' }, 'champ « rang » mal formé'],
    ['cles vide', { rang: 0, type: 'emettre', id: '00000001', cles: [] }, 'champ « cles » mal formé'],
    ['une paire de cles à un élément', { rang: 0, type: 'emettre', id: '00000001', cles: [['titre']] }, 'champ « cles.0 » mal formé'],
    ['une paire de cles à trois éléments', { rang: 0, type: 'emettre', id: '00000001', cles: [['t', 'c', 'x']] }, '« cles.0 »'],
    ['une paire de cles qui n’a pas deux chaînes', { rang: 0, type: 'emettre', id: '00000001', cles: [['t', 1]] }, '« cles.0.1 »'],
    ['vers égal à id', { rang: 0, type: 'fusionner', id: '00000001', vers: '00000001' }, '« vers » égale « id »'],
    ['depuis égal à id', { rang: 0, type: 'scinder', id: '00000001', depuis: '00000001' }, '« depuis » égale « id »'],
    ['un événement qui n’est pas un objet', 'supprimer', 'n’est pas un objet'],
    ['null', null, 'n’est pas un objet'],
  ];
  for (const [nom, e, attendu] of refuses) {
    it(`EVT-1 : ${nom} est refusé, et nommé`, () => {
      const m = messages([e]).filter((x) => x.startsWith('EVT-1'));
      expect(m).toHaveLength(1);
      expect(m[0]).toContain(attendu);
      expect(m[0]).toContain('événement 0');
    });
  }

  it('EVT-1 : une liste qui n’en est pas une est refusée', () => {
    expect(messages({ evenements: [] })).toEqual(['EVT-1 les événements ne sont pas une liste']);
  });

  it('EVT-1 : chaque problème porte le rang de l’événement quand il en a un', () => {
    const [p] = controlerEvenements([{ rang: 0, type: 'supprimer', id: 'X' }]).problemes;
    expect([p.regle, p.rang]).toEqual(['EVT-1', 0]);
  });

  it('EVT-1 : les événements valides sont rendus triés par rang', () => {
    const r = controlerEvenements([{ ...(VALIDES.supprimer as object), rang: 1 }, VALIDES.retirerEpisode]);
    expect(r.evenements.map((e) => e.rang)).toEqual([0, 1]);
  });
});

describe('EVT-2 : les rangs valent exactement 0 … n − 1', () => {
  const lot = (...rangs: number[]): unknown[] => rangs.map((rang, i) => ({ rang, type: 'supprimer', id: `0000000${i}` }));
  const cas: [string, number[], string[]][] = [
    ['0, 1, 2', [0, 1, 2], []],
    ['0, 2', [0, 2], ['EVT-2 rang hors de 0 … n − 1 : 2', 'EVT-2 rang manquant : 1']],
    ['0, 0, 1', [0, 0, 1], ['EVT-2 rang en double : 0', 'EVT-2 rang manquant : 2']],
    ['1, 2', [1, 2], ['EVT-2 rang hors de 0 … n − 1 : 2', 'EVT-2 rang manquant : 0']],
    ['0, 5 (revue 1, F3)', [0, 5], ['EVT-2 rang hors de 0 … n − 1 : 5', 'EVT-2 rang manquant : 1']],
  ];
  for (const [nom, rangs, attendu] of cas) {
    it(`EVT-2 : rangs ${nom}`, () => expect(messages(lot(...rangs))).toEqual(attendu));
  }

  it('EVT-2 : une liste vide est valide', () => expect(controlerEvenements([])).toEqual({ evenements: [], problemes: [] }));
});

interface VecteurLot {
  id: string;
  sujet: string;
  entree: string;
  sortie_hex: string;
  sha256: string;
}
const LOTS: VecteurLot[] = JSON.parse(readFileSync(new URL('../../src/lib/catalog/vecteurs-lot.json', import.meta.url), 'utf8'));
const corpsDe = (id: string): CorpsEnvoi => JSON.parse((LOTS.find((v) => v.id === id) as VecteurLot).entree) as CorpsEnvoi;

describe('LOT-SHA : les vecteurs L01 à L03', () => {
  it('LOT-SHA : le fichier porte L01 à L03', () => expect(LOTS.map((v) => v.id)).toEqual(['L01', 'L02', 'L03']));
  for (const v of LOTS) {
    it(`LOT-SHA : ${v.id}, ${v.sujet}`, () => {
      const corps = JSON.parse(v.entree) as CorpsEnvoi;
      expect(octetsCouverts(corps).toString('hex')).toBe(v.sortie_hex);
      expect(lotSha256(corps)).toBe(v.sha256);
    });
  }

  it('LOT-SHA : lotSha256 est le SHA-256 des octets couverts', () => {
    const corps = corpsDe('L02');
    expect(lotSha256(corps)).toBe(createHash('sha256').update(Buffer.from(LOTS[1].sortie_hex, 'hex')).digest('hex'));
  });

  it('LOT-SHA : ni l’approbation, ni la base, ni le résumé n’entrent dans le hachage (celui de L01)', () => {
    const corps = { ...corpsDe('L01'), approbation: { lotSha256: 'x' }, resume: { ajouts: 9 }, base: { numero: 7 } };
    expect(lotSha256(corps as CorpsEnvoi)).toBe('2ba264d2d59c6acf00311603331cf325dc19f77a1a2e1d5555006e1865e11827');
  });

  it('LOT-SHA : un lot sans sa liste d’événements est refusé, jamais haché sans elle', () => {
    const { evenements: _retiree, ...corps } = corpsDe('L01') as CorpsEnvoi & { evenements: unknown };
    expect(() => lotSha256(corps as CorpsEnvoi)).toThrow(ErreurCanonique);
  });

  it('LOT-SHA : un renvoi complet sans lignes est refusé ; un type d’envoi inconnu aussi', () => {
    expect(() => lotSha256({ type: 'complet' } as CorpsEnvoi)).toThrow(ErreurCanonique);
    expect(() => lotSha256({ type: 'autre' } as unknown as CorpsEnvoi)).toThrow('type d’envoi inconnu « autre »');
  });

  it('LOT-SHA (revue 1, F5) : un type d’envoi inconnu lève une ErreurEnvoi nommée', () => {
    let erreur: unknown;
    try {
      lotSha256({ type: 'autre' } as unknown as CorpsEnvoi);
    } catch (e) {
      erreur = e;
    }
    expect(erreur).toBeInstanceOf(ErreurEnvoi);
    expect((erreur as Error).name).toBe('ErreurEnvoi');
  });
});
