/**
 * `preparation.json` (plan PR-07v § 4.2.1, § 7.3 et § 17.0 ; PR07v-D55, V2-14) : PREP-F, son schéma
 * fermé, son écrivain et son lecteur ; et F17 : la préparation jugée **avant l'écriture de
 * l'envoi**, donc avant le marquage de l'approbation et avant tout envoi. Sans le site : le client
 * est un enregistreur qui rend « reessayer » ; aucune requête ne part avant le marquage. Les
 * octets attendus sont écrits en dur (F6).
 * Revue 1 de 07v-3a (19/11) : chaque donnée de la table F17 du § 17.0 cassée **juste avant** le
 * marquage (par le crochet `ecrit`) : la source de la commande (R-1, PR07v-D98), les rangs du
 * fichier de l'envoi, `evenements-publies.jsonl` (R-3, PR07v-D99) ; l'approbation reste
 * `approuvee`, aucune requête ne part.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Client } from '../../src/publieur/client.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { EnvoiImpossible, publier } from '../../src/publieur/envoi.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { ajouterApprobation, ecrirePreparation, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import type { LigneApprobation, Preparation } from '../../src/publieur/registres.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe, deposerPreparation } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';

const E41 = point(41, L(0));
const E42 = point(42, L(1));
const H = 'ab'.repeat(32);
const NOM = '41-abababababab';
const PREP: Preparation = { v: 1, source: 'un', type: 'lot', motif: 'publication', depart: E41, arrivee: E42, lotSha256: H, rangs: { episodes: 2, identifiants: 0 }, caduques: [] };
let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'preparation-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));
const fichierDe = (nom: string): string => join(d, 'preparations', nom, 'preparation.json');

describe('PREP-F : preparation.json au schéma fermé, un seul écrivain (D55)', () => {
  it('PREP-F : écrit par ecrirePreparation en JSON canonique et LF, relu à l’identique', () => {
    ecrirePreparation(d, NOM, PREP);
    expect(readFileSync(fichierDe(NOM), 'utf8')).toBe(
      `{"arrivee":{"empreinte":"${E42.empreinte}","numero":42},"caduques":[],"depart":{"empreinte":"${E41.empreinte}","numero":41},`
      + `"lotSha256":"${H}","motif":"publication","rangs":{"episodes":2,"identifiants":0},"source":"un","type":"lot","v":1}\n`,
    );
    expect(lirePreparation(d, NOM)).toEqual(PREP);
  });

  it('PREP-F : une clé de plus, un rang négatif ou non entier, un type inconnu, un motif délié, des rangs pour un renvoi complet : ni écrit, ni lu', () => {
    const fausses: Record<string, unknown>[] = [
      { ...PREP, plus: 1 }, { ...PREP, rangs: { episodes: -1, identifiants: 0 } }, { ...PREP, rangs: { episodes: 1.5, identifiants: 0 } },
      { ...PREP, type: 'remise' }, { ...PREP, motif: 'retour' }, { ...PREP, type: 'complet', motif: 'retour' },
    ];
    mkdirSync(join(d, 'preparations', NOM), { recursive: true });
    for (const p of fausses) {
      expect(() => ecrirePreparation(d, NOM, p as never), JSON.stringify(p)).toThrow();
      writeFileSync(fichierDe(NOM), `${JSON.stringify(p)}\n`);
      expect(() => lirePreparation(d, NOM), JSON.stringify(p)).toThrow(new ErreurDossier(`préparation ${NOM}, preparation.json : illisible ou hors de son schéma`));
    }
    // Un renvoi complet aux rangs nuls passe.
    expect(() => ecrirePreparation(d, NOM, { ...PREP, type: 'complet', motif: 'retour', rangs: { episodes: 0, identifiants: 0 } })).not.toThrow();
    expect(() => lirePreparation(d, 'absente')).toThrow(new ErreurDossier('préparation absente, preparation.json : absent'));
  });
});

describe('F17 : la préparation jugée avant l’écriture de l’envoi, ses rangs copiés dans l’envoi (§ 17.0)', () => {
  const appels: string[] = [];
  /** Le client de la commande `--source <source>` : `etat` montre le site avant l'arrivée (EV2 renverrait). */
  const clientDe = (source: string): Client => ({
    source, nouvelId: () => 'x',
    etat: async () => (appels.push('etat'), { conduite: 'confirmer', valeur: { base: { statut: 'erreur' } } }),
    envoyer: async () => (appels.push('envoyer'), { conduite: 'reessayer', code: 'base', cause: 'base' }),
  }) as unknown as Client;
  const ctx = (o: { source?: string; apres?: (e: Etape) => void } = {}) => ({ dossier: d, client: clientDe(o.source ?? 'un'), ports: portsDeTest(), cleId: 'venus-2026-11', horloge: () => T0, apres: o.apres });
  const corps = lot(L(0), L(1), E41, [], { approbation: false });
  /** Une approbation et sa préparation, celle-ci réécrite par `changer`. */
  function approuver(changer: (p: Preparation) => Record<string, unknown> = (p) => p): LigneApprobation {
    appels.length = 0;
    rmSync(d, { recursive: true, force: true });
    const nom = deposerPreparation(d, corps, L(1), { episodes: 3, identifiants: 1 });
    writeFileSync(fichierDe(nom), `${JSON.stringify(changer(lirePreparation(d, nom)))}\n`);
    const a = approbationDe(corps, T0) as LigneApprobation;
    ajouterApprobation(d, a);
    return a;
  }

  it('F17 : les rangs de la préparation sont copiés dans envois/<envoiId>.json, avant le marquage', async () => {
    const a = approuver();
    expect((await publier(ctx(), a.approbationId)).texte).toBe(`envoi ${a.envoiId} : base, repris à la commande suivante`);
    expect(JSON.parse(readFileSync(join(d, 'envois', `${a.envoiId}.json`), 'utf8')).rangs).toEqual({ episodes: 3, identifiants: 1 });
  });

  it('F17 : preparation.json absent, illisible, ou qui ne dit pas l’approbation : arrêt qui le nomme, rien n’est écrit, l’approbation reste approuvée', async () => {
    const cas: [string, (p: Preparation) => Record<string, unknown>, RegExp][] = [
      ['absent', (p) => p, /^préparation 41-[0-9a-f]{12}, preparation\.json : absent$/],
      ['illisible', () => ({ v: 2 }), /^préparation 41-[0-9a-f]{12}, preparation\.json : illisible ou hors de son schéma$/],
      ['lotSha256', (p) => ({ ...p, lotSha256: 'cd'.repeat(32) }), /preparation\.json ne dit pas l’approbation : lotSha256$/],
      ['départ et arrivée', (p) => ({ ...p, depart: E42, arrivee: E41 }), /preparation\.json ne dit pas l’approbation : depart, arrivee$/],
      ['type et motif', (p) => ({ ...p, type: 'complet', motif: 'migration', rangs: { episodes: 0, identifiants: 0 } }), /preparation\.json ne dit pas l’approbation : type, motif$/],
      ['source', (p) => ({ ...p, source: 'deux' }), /preparation\.json ne dit pas l’approbation : source$/],
    ];
    for (const [quoi, changer, message] of cas) {
      const a = approuver(changer);
      if (quoi === 'absent') rmSync(fichierDe(`41-${a.lotSha256.slice(0, 12)}`));
      await expect(publier(ctx(), a.approbationId), quoi).rejects.toThrow(quoi === 'absent' || quoi === 'illisible' ? ErreurDossier : EnvoiImpossible);
      await expect(publier(ctx(), a.approbationId), quoi).rejects.toThrow(message);
      expect([existsSync(join(d, 'envois')), lireApprobations(d).map((l) => l.decision), appels], quoi).toEqual([false, ['approuvee'], []]);
    }
  });
  /** Le fichier de l'envoi de `a`, écrit (EV1), relu. */
  const envoiDe = (a: LigneApprobation): string => join(d, 'envois', `${a.envoiId}.json`);
  /** `publier`, `casser` joué juste après l'écriture de l'envoi, donc juste avant le marquage (EV1). */
  async function publierCasse(a: LigneApprobation, casser: () => void, source = 'un'): Promise<unknown> {
    return publier(ctx({ source, apres: (e) => (e === 'ecrit' ? casser() : undefined) }), a.approbationId);
  }

  it('F17 (R-1, D98) : une --source qui n’est pas celle du lot, à l’écriture de l’envoi (EV0) : arrêt qui nomme les deux sources, rien n’est écrit', async () => {
    const a = approuver();
    await expect(publier(ctx({ source: 'deux' }), a.approbationId)).rejects.toThrow(new EnvoiImpossible(
      `approbation ${a.approbationId} : la préparation 41-${a.lotSha256.slice(0, 12)} : le lot est de la source un, la commande de deux (--source) : rien n’est écrit, l’approbation reste approuvée`,
    ));
    expect([existsSync(join(d, 'envois')), lireApprobations(d).map((l) => l.decision), appels]).toEqual([false, ['approuvee'], []]);
  });

  it('F17 (R-1, D98) : l’envoi écrit, puis repris sous une autre --source juste avant le marquage (EV1) : arrêt, l’approbation reste approuvée, aucune requête', async () => {
    const a = approuver();
    const COUPE = new Error('coupé');
    await expect(publierCasse(a, () => { throw COUPE; })).rejects.toBe(COUPE);
    await expect(publier(ctx({ source: 'deux' }), a.approbationId)).rejects.toThrow(new EnvoiImpossible(
      `envoi ${a.envoiId} : le lot est de la source un, la commande de deux (--source) : relancer avec --source un ; rien n’est envoyé, l’approbation reste approuvée`,
    ));
    expect([lireApprobations(d).map((l) => l.decision), appels]).toEqual([['approuvee'], []]);
    // La bonne source : marqué, puis envoyé.
    await publier(ctx(), a.approbationId);
    expect([lireApprobations(d).map((l) => l.decision), appels]).toEqual([['approuvee', 'utilisee'], ['envoyer']]);
  });

  it('F17 (R-1, D98) : marqué, puis repris sous une autre --source avant un renvoi (EV2) : arrêt qui dit la bonne source, rien n’est renvoyé', async () => {
    const a = approuver();
    await publier(ctx(), a.approbationId);
    await expect(publier(ctx({ source: 'deux' }), a.approbationId)).rejects.toThrow(new EnvoiImpossible(
      `envoi ${a.envoiId} : le lot est de la source un, la commande de deux (--source) : relancer avec --source un ; rien n’est envoyé`,
    ));
    expect(appels).toEqual(['envoyer', 'etat']);
  });

  it('F17 (§ 17.0) : les rangs du fichier de l’envoi cassés juste avant le marquage : arrêt qui nomme le fichier, l’approbation reste approuvée, aucune requête', async () => {
    const a = approuver();
    const casser = (): void => writeFileSync(envoiDe(a), readFileSync(envoiDe(a), 'utf8').replace('"episodes":3', '"episodes":-1'));
    await expect(publierCasse(a, casser)).rejects.toThrow(new ErreurDossier(`${a.envoiId}.json : illisible ou hors de son schéma`));
    expect([lireApprobations(d).map((l) => l.decision), appels]).toEqual([['approuvee'], []]);
  });

  it('F17 (R-3, D99) : evenements-publies.jsonl, une ligne coupée ou hors schéma juste avant le marquage d’un lot : arrêt qui le nomme, l’approbation reste approuvée, aucune requête', async () => {
    const cas: [string, string][] = [
      ['{"envoiId":"Exxxxxxxxxxxxxxxxxxx1A","episodes":1,"identifiants":0,"numero":42}\n{"envoiId":"Ex', 'evenements-publies.jsonl : la dernière ligne n’est pas finie'],
      ['{"envoiId":"x","episodes":-1,"identifiants":0,"numero":42}\n', 'evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma'],
    ];
    for (const [texte, quoi] of cas) {
      const a = approuver();
      await expect(publierCasse(a, () => writeFileSync(join(d, 'evenements-publies.jsonl'), texte)), quoi).rejects.toThrow(new EnvoiImpossible(
        `envoi ${a.envoiId} : ${quoi} : à réparer avant le marquage ; l’approbation reste approuvée (sinon elle expire à 24 h)`,
      ));
      expect([lireApprobations(d).map((l) => l.decision), appels, readFileSync(join(d, 'evenements-publies.jsonl'), 'utf8')], quoi).toEqual([['approuvee'], [], texte]);
    }
  });
});
