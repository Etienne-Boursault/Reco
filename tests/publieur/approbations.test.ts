/**
 * `approuver`, la seule fonction qui écrit une approbation (plan PR-07v § 4.3.3, § 7.4 et § 18.0,
 * table AP-0 à AP-4 ; `03` § 5 ; PR07v-D7, D9, V1-29) : APPR-1 (le double clic ; une approbation
 * expirée, utilisée ou importée n'est jamais rendue), APPR-2 (sans préparation, d'un autre départ
 * que C), et F17-A0, F17-A1 : l'interrupteur, puis chaque donnée de la préparation cassée juste
 * avant l'ajout de la ligne : rien n'est écrit. Revue 1 de 07v-3b (plan § 18.8) : le nom, la méthode
 * et le résumé jugés avant toute lecture (R-8) ; le type, le motif, le départ, l'arrivée, la source et
 * la forme du corps comparés à `preparation.json` par la règle de l'envoi (R-9, F17). Sans le site.
 * Les préparations se déposent par `deposerPreparation` (les octets du corps et l'export écrits ici, F6).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { EMPREINTE_VIDE, TABLES } from '../../src/lib/catalog/empreinte.ts';
import { ENVOI_DECOMPRESSE_MAX } from '../../src/lib/catalog/plafonds.ts';
import { approuver, formeDuNom, RefusApprobation } from '../../src/publieur/approbations.ts';
import type { ContexteApprobation } from '../../src/publieur/approbations.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { ajouterApprobation, ajouterPublication, ecrirePreparation, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import type { Point } from '../../src/publieur/registres.ts';
import { complet, iso, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { deposerPreparation, nomDePreparation } from './aidesEnvoi.ts';

type Json = Record<string, unknown>;
const JOUR = 86_400_000;
let d: string;
let maintenant: number;
let tires: number;
const ctx = (plus: Partial<ContexteApprobation> = {}): ContexteApprobation => ({
  dossier: d, actif: true, source: 'un', horloge: () => maintenant, nouvelId: () => `${'N'.repeat(18)}${String((tires += 1)).padStart(3, '0')}A`, ...plus,
});
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'approbations-'));
  maintenant = T0;
  tires = 0;
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** C = 41 (L(0)) au registre, et la préparation d'un lot de 41 à 42 (L(1)). */
function preparation41(): string {
  ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
  return deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
}
const registre = (): string[] => (existsSync(join(d, 'registre', 'approbations.jsonl')) ? lireApprobations(d).map((l) => `${l.approbationId} ${l.decision}`) : []);

describe('APPR-1 (V1-29) : le double clic rend la même approbation ; une expirée, utilisée ou importée, jamais', () => {
  it('APPR-1 : AP-4, puis AP-3 : même départ, même lot, ni utilisée ni expirée : la même approbation, le même envoiId, une seule ligne', () => {
    const nom = preparation41();
    const a = approuver(ctx(), nom, 'ui', 'Le lot de la 42.');
    const p = lirePreparation(d, nom);
    expect(a).toEqual({
      approbationId: `${'N'.repeat(18)}001A`, type: 'lot', motif: 'publication', base: p.depart, apres: p.arrivee, lotSha256: p.lotSha256, envoiId: `${'N'.repeat(18)}002A`,
      decision: 'approuvee', le: iso(T0), expireLe: iso(T0 + JOUR), methode: 'ui', resume: 'Le lot de la 42.',
    });
    maintenant = T0 + JOUR - 1;
    expect(approuver(ctx(), nom, 'cli', 'Autre résumé.')).toEqual(a);
    expect(registre()).toEqual([`${a.approbationId} approuvee`]);
  });

  it('APPR-1 : expirée à l’heure (plus de 24 h), ou par sa ligne expiree, utilisée, importée : une neuve chaque fois', () => {
    const nom = preparation41();
    const a = approuver(ctx(), nom, 'ui', 'r');
    maintenant = T0 + JOUR + 1;
    const b = approuver(ctx(), nom, 'ui', 'r');
    expect(b.approbationId).not.toBe(a.approbationId);
    for (const decision of ['expiree', 'utilisee', 'importee'] as const) {
      const derniere = lireApprobations(d).at(-1) as ReturnType<typeof approuver>;
      ajouterApprobation(d, { ...derniere, decision });
      const c = approuver(ctx(), nom, 'ui', 'r');
      expect([c.approbationId === derniere.approbationId, c.envoiId === derniere.envoiId, c.le], decision).toEqual([false, false, iso(maintenant)]);
    }
    expect(registre().filter((l) => l.endsWith('approuvee'))).toHaveLength(5);
  });

  it('APPR-1 : une premiere se prépare et s’approuve sans C (le départ 0, vide)', () => {
    const corps = complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false });
    const nom = deposerPreparation(d, corps, L(0));
    expect(approuver(ctx(), nom, 'ui', 'r').base).toEqual({ numero: 0, empreinte: EMPREINTE_VIDE });
  });
});

describe('T-JOURNAL (PR07bR-D2, C-1) : un lot dont le journal des épisodes a bougé ne s’approuve pas', () => {
  const RETRAIT = `${JSON.stringify({ type: 'retirerEpisode', guid: 'e2', motif: 'm', le: iso(T0) })}\n`;
  const TEXTE = (nom: string): string => `préparation ${nom} : le journal des épisodes a changé depuis cette préparation : à préparer de nouveau ; rien n’est écrit`;

  it('J2 : un retrait noté après la préparation : refus, aucune ligne (mutation : retirer l’appel)', () => {
    const nom = preparation41();
    writeFileSync(join(d, 'evenements-episodes.jsonl'), RETRAIT);
    expect(() => approuver(ctx(), nom, 'cli', 'r')).toThrow(new RefusApprobation(TEXTE(nom)));
    expect(registre()).toEqual([]);
  });

  it('J2 : le double clic ne rend pas une approbation d’un lot devenu périmé', () => {
    const nom = preparation41();
    const a = approuver(ctx(), nom, 'ui', 'r');
    writeFileSync(join(d, 'evenements-episodes.jsonl'), RETRAIT);
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(new RefusApprobation(TEXTE(nom)));
    expect(registre()).toEqual([`${a.approbationId} approuvee`]);
  });

  it('J1 : un journal illisible : arrêt nommé, aucune ligne', () => {
    const nom = preparation41();
    writeFileSync(join(d, 'evenements-episodes.jsonl'), '{pas du json}\n');
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(new ErreurDossier('evenements-episodes.jsonl, ligne 1 : illisible ou hors de son schéma'));
    expect(registre()).toEqual([]);
  });

  it('J6 : un renvoi complet s’approuve avec une ligne en attente : ses rangs valent 0, il ne les compare pas', () => {
    const corps = complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false });
    const nom = deposerPreparation(d, corps, L(0));
    writeFileSync(join(d, 'evenements-episodes.jsonl'), RETRAIT);
    expect(approuver(ctx(), nom, 'ui', 'r').decision).toBe('approuvee');
  });

  const MARQUE = 'evenements-publies.jsonl, ligne 1 : illisible ou hors de son schéma';
  const abimerLaMarque = (): void => writeFileSync(join(d, 'evenements-publies.jsonl'), '{pas du json}\n');

  it('J1b : marque illisible, un lot : arrêt nommé, aucune ligne', () => {
    const nom = preparation41();
    abimerLaMarque();
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(new ErreurDossier(MARQUE));
    expect(registre()).toEqual([]);
  });

  it('J1b : marque illisible, un retour : arrêt nommé, aucune ligne (son renouvellement lit la marque)', () => {
    preparation41();
    const nom = deposerPreparation(d, complet(L(1), 'retour', point(41, L(0)), 42, { approbation: false }), L(1));
    abimerLaMarque();
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(new ErreurDossier(MARQUE));
    expect(registre()).toEqual([]);
  });

  it('J1c : marque illisible, un complet premiere : il s’approuve, il ne s’en sert pas', () => {
    const corps = complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false });
    const nom = deposerPreparation(d, corps, L(0));
    abimerLaMarque();
    expect(approuver(ctx(), nom, 'ui', 'r').decision).toBe('approuvee');
  });
});

describe('APPR-2, F17-A0, F17-A1 : aucune ligne écrite sans une préparation juste, de C, publication active', () => {
  it('APPR-2 : sans préparation : refus qui la nomme, aucun registre', () => {
    expect(() => approuver(ctx(), '41-abababababab', 'ui', 'r')).toThrow(ErreurDossier);
    expect(() => approuver(ctx(), '41-abababababab', 'ui', 'r')).toThrow(/préparation 41-abababababab, preparation\.json : absent/);
    expect(registre()).toEqual([]);
  });

  it('APPR-2 : une préparation d’un autre départ que C (le site a avancé, ou rien n’est publié) : refus, rien n’écrit', () => {
    const nom = preparation41();
    ajouterPublication(d, { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(2)), envoiId: 'F'.repeat(21) + 'A', approbationId: 'G'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(new RefusApprobation(`préparation ${nom} : d’un autre départ (n° 41) que la publication en ligne (n° 42) : à préparer de nouveau ; rien n’est écrit`));
    rmSync(join(d, 'registre'), { recursive: true });
    const nom2 = deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
    expect(() => approuver(ctx(), nom2, 'ui', 'r')).toThrow(/d’un autre départ \(n° 41\) que la publication en ligne \(aucune\)/);
    expect(registre()).toEqual([]);
  });

  it('F17-A0 : la publication coupée : refus, rien n’écrit (D32)', () => {
    const nom = preparation41();
    expect(() => approuver(ctx({ actif: false }), nom, 'ui', 'r')).toThrow(/publication coupée \(RECO_PUBLICATION ne vaut pas 1\) : aucune approbation n’est écrite/);
    expect(registre()).toEqual([]);
  });

  it('F17-A1 : le corps, l’export, le nom ou la source de la préparation qui ne la disent pas, cassés juste avant : refus qui nomme le champ, rien n’écrit', () => {
    const casser: [string, (nom: string) => string, RegExp][] = [
      ['le corps', (nom) => (writeFileSync(join(d, 'preparations', nom, 'construit', 'lot.json'), JSON.stringify(lot(L(0), L(2), point(41, L(0)), [], { approbation: false }) as Json)), nom), /le corps \(lot\.json\) d’un autre lotSha256/],
      ['le corps absent', (nom) => (rmSync(join(d, 'preparations', nom, 'construit', 'lot.json')), nom), /lot\.json : absent/],
      ['l’export absent', (nom) => (rmSync(join(d, 'preparations', nom, 'construit', 'export.gz')), nom), /export\.gz absent/],
      ['l’export', (nom) => (writeFileSync(join(d, 'preparations', nom, 'construit', 'export.gz'), 'pas un export'), nom), /l’export d’une autre empreinte que l’arrivée/],
      ['le nom', (nom) => {
        const p = lirePreparation(d, nom);
        ecrirePreparation(d, nom, { ...p, lotSha256: 'cd'.repeat(32) });
        return nom;
      }, /d’un autre nom que son départ et son lotSha256/],
      ['la source', (nom) => {
        const p = lirePreparation(d, nom);
        ecrirePreparation(d, nom, { ...p, source: 'autre' });
        return nom;
      }, /de la source autre, la commande de un/],
    ];
    for (const [quoi, faire, attendu] of casser) {
      rmSync(d, { recursive: true, force: true });
      const nom = faire(preparation41());
      expect(() => approuver(ctx(), nom, 'ui', 'r'), quoi).toThrow(attendu);
      expect(registre(), quoi).toEqual([]);
    }
  });

  it('R-9 (F17) : le corps qui ne dit pas preparation.json (départ, arrivée, motif, source, forme), son lotSha256 intact : refus qui nomme le champ, rien n’écrit', () => {
    const corpsDe = (nom: string, type: string): Json => JSON.parse(readFileSync(join(d, 'preparations', nom, 'construit', `${type}.json`), 'utf8')) as Json;
    const changer = (type: string, plus: Json) => (nom: string): string => {
      writeFileSync(join(d, 'preparations', nom, 'construit', `${type}.json`), JSON.stringify({ ...corpsDe(nom, type), ...plus }));
      return nom;
    };
    const premiere = (): string => deposerPreparation(d, complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false }), L(0));
    const casser: [string, () => string, (nom: string) => string, RegExp][] = [
      ['le départ', preparation41, changer('lot', { base: point(41, L(2)) }), /le corps \(lot\.json\) ne porte pas le lot de preparation\.json : base ; rien/],
      ['l’arrivée', preparation41, changer('lot', { apres: point(42, L(2)) }), /le corps \(lot\.json\) ne porte pas le lot de preparation\.json : apres ; rien/],
      ['le motif', premiere, changer('complet', { motif: 'migration' }), /le corps \(complet\.json\) ne porte pas le lot de preparation\.json : motif ; rien/],
      ['la source', preparation41, changer('lot', { source: 'autre' }), /le corps \(lot\.json\) de la source autre, preparation\.json de un ; rien/],
      ['la forme', preparation41, changer('lot', { v: 2 }), /le corps \(lot\.json\) ne porte pas le lot de preparation\.json : v : Invalid input: expected 1 ; rien/],
    ];
    for (const [quoi, deposer, faire, attendu] of casser) {
      rmSync(d, { recursive: true, force: true });
      const nom = faire(deposer());
      expect(() => approuver(ctx(), nom, 'ui', 'r'), quoi).toThrow(attendu);
      expect(registre(), quoi).toEqual([]);
    }
  });

  it('R-8 : un nom hors de sa forme, une méthode ou un résumé faux : un refus avant toute lecture, jamais une erreur de schéma ; rien n’écrit', () => {
    expect(() => approuver(ctx(), '../../x', 'ui', 'r')).toThrow(new RefusApprobation('préparation ../../x : un nom hors de sa forme (<départ>-<12 hex>) ; rien n’est écrit'));
    const nom = preparation41();
    expect(() => approuver(ctx(), nom, 'poste' as never, 'r')).toThrow(new RefusApprobation(`préparation ${nom} : la méthode poste n’est ni ui ni cli ; rien n’est écrit`));
    for (const resume of ['', 'x'.repeat(1001)]) {
      expect(() => approuver(ctx(), nom, 'ui', resume), String(resume.length)).toThrow(new RefusApprobation(`préparation ${nom} : un résumé de 1 à 1000 caractères attendu ; rien n’est écrit`));
    }
    expect(registre()).toEqual([]);
  });

  it('T2-2 de la revue 2 (F17) : le lot au plafond, que l’approbation jointe fait dépasser : refusé comme publier le refuserait ; rien n’écrit', () => {
    ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    const gabarit = { ...lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), changements: [{ table: TABLES[0], op: 'retirer', cle: '' }] };
    const n = ENVOI_DECOMPRESSE_MAX - Buffer.byteLength(canonique(gabarit), 'utf8');
    const nom = deposerPreparation(d, { ...gabarit, changements: [{ table: TABLES[0], op: 'retirer', cle: 'x'.repeat(n) }] }, L(1));
    expect(() => approuver(ctx(), nom, 'ui', 'r')).toThrow(`préparation ${nom} : le corps plein (lot.json, l’approbation jointe) dépasse un plafond : octets décompressés : `);
    expect(registre()).toEqual([]);
  });

  it('nomDePreparation et approuver s’accordent sur le nom (le départ et 12 hex du lotSha256)', () => {
    const corps = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
    expect(preparation41()).toBe(nomDePreparation(corps));
  });
});

describe('AVANT-ECRITURE (PR-07b-4, PR07b-D15, F17) : le crochet joue après tous les contrôles, juste avant la ligne', () => {
  it('reçoit la ligne à écrire quand le registre ne l’a pas encore ; puis la ligne est écrite', () => {
    const nom = preparation41();
    const vues: string[][] = [];
    const a = approuver(ctx({ avantEcriture: (l) => void vues.push([l.approbationId, l.methode, ...registre()]) }), nom, 'cli', 'r');
    expect(vues).toEqual([[a.approbationId, 'cli']]);
    expect(registre()).toEqual([`${a.approbationId} approuvee`]);
  });

  it('un crochet qui lève : l’erreur remonte telle quelle, aucune ligne', () => {
    const nom = preparation41();
    const panne = new RefusApprobation('alerte non écrite');
    expect(() => approuver(ctx({ avantEcriture: () => { throw panne; } }), nom, 'cli', 'r')).toThrow(panne);
    expect(registre()).toEqual([]);
  });

  it('jamais appelé sur le refus du dernier contrôle (le plafond, l’approbation jointe), ni sur le double clic, qui n’écrit rien', () => {
    let appels = 0;
    const compte = ctx({ avantEcriture: () => void (appels += 1) });
    const nom = preparation41();
    approuver(compte, nom, 'cli', 'r');
    approuver(compte, nom, 'cli', 'r');
    expect(appels).toBe(1);
    rmSync(d, { recursive: true, force: true });
    ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    const gabarit = { ...lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), changements: [{ table: TABLES[0], op: 'retirer', cle: '' }] };
    const n = ENVOI_DECOMPRESSE_MAX - Buffer.byteLength(canonique(gabarit), 'utf8');
    const auPlafond = deposerPreparation(d, { ...gabarit, changements: [{ table: TABLES[0], op: 'retirer', cle: 'x'.repeat(n) }] }, L(1));
    expect(() => approuver(compte, auPlafond, 'cli', 'r')).toThrow(/dépasse un plafond/);
    expect([appels, registre()]).toEqual([1, []]);
  });

  it('formeDuNom est la règle du nom d’approuver (PR07b-D38)', () => {
    expect([formeDuNom('41-0123456789ab'), formeDuNom('0-0123456789ab'), formeDuNom('041-0123456789ab'), formeDuNom('41-0123456789AB'), formeDuNom('../41-0123456789ab')]).toEqual([true, true, false, false, false]);
  });
});
describe('POSTE (PR07c-D4, 2026-11-24) : sur le poste, C vient du site, le journal des épisodes n’est pas lu, la méthode est poste', () => {
  // Sans l'option, rien ne change : APPR-2 (la C du registre), T-JOURNAL (le journal lu) et R-8 (« poste » refusé, même texte).
  const poste = (depart: Point): ContexteApprobation => ctx({ poste: { depart } });
  /** La préparation d'un lot de 41 à 42, le registre du poste sans aucune publication. */
  const preparation = (): string => deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));

  it('écrit methode poste, partie de la C lue sur le site, sans lire un journal des épisodes illisible', () => {
    const nom = preparation();
    writeFileSync(join(d, 'evenements-episodes.jsonl'), '{pas du json}\n');
    const a = approuver(poste(point(41, L(0))), nom, 'poste', 'Le retour.');
    expect([a.methode, a.base, a.resume, registre()]).toEqual(['poste', point(41, L(0)), 'Le retour.', [`${a.approbationId} approuvee`]]);
  });

  it('un départ du site autre que celui de la préparation : refus, même quand le registre du poste a la C de la préparation', () => {
    const nom = preparation41();
    expect(() => approuver(poste(point(42, L(2))), nom, 'poste', 'r')).toThrow(new RefusApprobation(`préparation ${nom} : d’un autre départ (n° 41) que la publication en ligne (n° 42) : à préparer de nouveau ; rien n’est écrit`));
    expect(registre()).toEqual([]);
  });

  it('un corps abîmé : refus, comme sur l’atelier', () => {
    const nom = preparation();
    writeFileSync(join(d, 'preparations', nom, 'construit', 'lot.json'), JSON.stringify(lot(L(0), L(2), point(41, L(0)), [], { approbation: false }) as Json));
    expect(() => approuver(poste(point(41, L(0))), nom, 'poste', 'r')).toThrow(/le corps \(lot\.json\) d’un autre lotSha256/);
    expect(registre()).toEqual([]);
  });

  it('le poste n’écrit que la méthode poste : ui ou cli, refusés avant toute lecture', () => {
    for (const m of ['ui', 'cli'] as const) {
      expect(() => approuver(poste(point(41, L(0))), '41-abababababab', m, 'r')).toThrow(new RefusApprobation(`préparation 41-abababababab : la méthode ${m} n’est pas poste ; rien n’est écrit`));
    }
    expect(registre()).toEqual([]);
  });
});
