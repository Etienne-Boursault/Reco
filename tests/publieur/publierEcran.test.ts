/**
 * `publier-ecran` (plan PR-07b § 1.4, § 3.10 T-PUBLIER, § 5.4 ; PR07b-D13, D16, D17, D27 ; `03` § 5) : PUBEC-T (U1 à U15,
 * une case par test, et la preuve `ui` d'abord, T-PREUVE P1 et P2), PUBEC-B (un blocage posé entre la préparation et le
 * clic : U6, aucune approbation, F17), PUBEC-0 (« rien ne change » : U3, rien écrit, aucun numéro usé), PUBEC-U (le
 * refus et le site muet, lus dans le registre), PUBEC-S (ni le jeton, ni le cookie, ni « session » dans le registre).
 * Sur un dossier temporaire, avec les vraies `approuver` et `publier` ; le site est un double du client (comme
 * `preparation.test.ts`), qui rend la conduite voulue : appliqué, refusé (`depart`), muet (`reessayer`). Sans base.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Client } from '../../src/publieur/client.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { approuver } from '../../src/publieur/approbations.ts';
import { enCours } from '../../src/publieur/envoi.ts';
import { publierEcran } from '../../src/publieur/publierEcran.ts';
import type { ContextePublierEcran } from '../../src/publieur/publierEcran.ts';
import { ajouterApprobation, ajouterPublication, lireApprobations, lirePreparation, lirePublications } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { complet, iso, L, lot, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe, deposerPreparation, fichiers } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
type Site = 'applique' | 'refuse' | 'muet';
let d: string;
let envois: number;
let tires: number;

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'publier-ecran-'));
  writeFileSync(join(d, 'jeton'), `${JETON}\n`);
  envois = 0;
  tires = 0;
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Le double du site : `envoyer` rend la conduite voulue ; `etat` n'est jamais lu (aucun envoi repris ici). */
function client(site: Site, source = 'un'): Client {
  return {
    source, nouvelId: () => `${'N'.repeat(18)}${String((tires += 1)).padStart(3, '0')}A`,
    etat: async () => { throw new Error('etat non attendu'); },
    envoyer: async () => {
      envois += 1;
      if (site === 'applique') return { conduite: 'confirmer', valeur: { resultat: 'applique', numero: 42, empreinte: point(42, L(1)).empreinte, copie: 'ecrite', instantane: 'servi' } };
      return site === 'refuse' ? { conduite: 'abandonner', code: 'depart' } : { conduite: 'reessayer', code: 'base', cause: 'base' };
    },
  } as unknown as Client;
}
const ctx = (o: { site?: Site; source?: string; jeton?: string; apres?: ContextePublierEcran['apres']; horloge?: () => number; client?: Client } = {}): ContextePublierEcran => ({
  dossier: d, client: o.client ?? client(o.site ?? 'applique', o.source), ports: portsDeTest(), cleId: 'venus-2026-11', horloge: o.horloge ?? (() => T0), actif: true, ecrire: () => undefined, ...(o.apres === undefined ? {} : { apres: o.apres }),
  env: { RECO_PUBLICATION_JETON_FICHIER: join(d, 'jeton'), ...(o.jeton === undefined ? {} : { RECO_PUBLICATION_ECRAN_JETON: o.jeton }) },
});

/** C = 41 (L(0)) au registre. */
const c41 = (): void => ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
const CORPS = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
/** C = 41 avec son export (U7 ter recalcule la vue), et la préparation du lot de 41 à 42 ; rend son nom. */
function preparation(): string {
  c41();
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
  return deposerPreparation(d, CORPS, L(1));
}
/** Ce qu'Étienne a vu : le lot et l'arrivée de la préparation, et le résumé de sa vue (écrit en dur, F6). */
const vue = (nom: string, plus: Partial<{ lot: string; arrivee: string; resume: string; journal: number }> = {}) => {
  const p = lirePreparation(d, nom);
  return { lot: p.lotSha256, arrivee: p.arrivee.empreinte, resume: 'lot publication, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1', journal: 0, ...plus };
};
const publierPar = (nom: string, v = vue(nom), o: Parameters<typeof ctx>[0] = {}) => publierEcran(ctx({ jeton: JETON, ...o }), nom, v);
/** Ce qui est écrit : les approbations, les publications, les envois en cours. */
const ecrit = () => ({
  approbations: existsSync(join(d, 'registre', 'approbations.jsonl')) ? lireApprobations(d).map((l) => `${l.decision} ${l.methode}`) : [],
  publications: existsSync(join(d, 'registre', 'publications.jsonl')) ? lirePublications(d).map((l) => `${l.numero} ${l.resultat}`) : [],
  envois: fichiers(join(d, 'envois')),
});
const rien = { approbations: [], publications: ['41 applique'], envois: [] };
const sansEnvoi = (): boolean => !existsSync(join(d, 'envois'));

describe('PUBEC-T : la preuve ui d’abord (T-PREUVE P1, P2), puis T-PUBLIER case par case', () => {
  it('P2 : un appelant sans le jeton, ou d’un autre jeton : code 2, rien lu (une préparation absente n’est pas dite), rien écrit', async () => {
    for (const jeton of [undefined, 'pDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I']) {
      const r = await publierEcran(ctx({ jeton }), '41-abababababab', { lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), resume: 'x', journal: 0 });
      expect(r).toEqual({ fait: false, code: 2, issue: 'configuration', texte: jeton === undefined ? 'preuve ui : RECO_PUBLICATION_ECRAN_JETON absent' : 'preuve ui : RECO_PUBLICATION_ECRAN_JETON n’est pas celui du fichier du jeton' });
    }
    expect(existsSync(join(d, 'registre'))).toBe(false);
  });

  it('un nom hors de sa forme : code 2, rien lu', async () => {
    expect(await publierPar('../41-abababababab', { lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), resume: 'x', journal: 0 })).toEqual({ fait: false, code: 2, issue: 'configuration', texte: 'préparation ../41-abababababab : un nom hors de sa forme (<départ>-<12 hex>) ; rien n’est écrit' });
  });

  it('U1 : preparation.json absent : refus « à préparer de nouveau », rien écrit', async () => {
    c41();
    expect(await publierPar('41-abababababab', { lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), resume: 'x', journal: 0 })).toEqual({ fait: false, code: 1, issue: 'refus', texte: 'préparation 41-abababababab absente : à préparer de nouveau ; rien n’est écrit' });
    expect(ecrit()).toEqual(rien);
  });

  it('U1 : preparation.json illisible : l’arrêt du dossier remonte (code 1 chez principal), rien écrit', async () => {
    const nom = preparation();
    const v = vue(nom);
    writeFileSync(join(d, 'preparations', nom, 'preparation.json'), '{"v":2}\n');
    await expect(publierPar(nom, v)).rejects.toThrow(ErreurDossier);
    expect(ecrit()).toEqual(rien);
  });

  it('U2 : le lot ou l’arrivée vus ne sont plus ceux de preparation.json : refus, rien écrit', async () => {
    const nom = preparation();
    for (const plus of [{ lot: 'cd'.repeat(32) }, { arrivee: point(42, L(2)).empreinte }]) {
      expect(await publierPar(nom, vue(nom, plus))).toEqual({ fait: false, code: 1, issue: 'refus', texte: `préparation ${nom} : ce que tu as vu n’est plus cette préparation (son lot ou son arrivée a changé) : à actualiser ; rien n’est écrit` });
    }
    expect([ecrit(), envois]).toEqual([rien, 0]);
  });

  it('U4 : C a déjà l’arrivée, par une approbation de ce lot (le double clic après la fin du premier) : deja-publiee, n° de C, rien écrit (D16)', async () => {
    const nom = preparation();
    expect((await publierPar(nom)).issue).toBe('publiee');
    const avant = readFileSync(join(d, 'registre', 'approbations.jsonl'));
    expect(await publierPar(nom)).toEqual({ fait: true, code: 0, issue: 'deja-publiee', texte: `préparation ${nom} : déjà publiée sous le n° 42`, numero: 42 });
    expect([readFileSync(join(d, 'registre', 'approbations.jsonl')), lirePublications(d).length, envois]).toEqual([avant, 2, 1]);
  });

  it('U5 : départ ≠ C, autre cas (C ailleurs ; C à l’arrivée par un autre lot) : refus « la publication en ligne a changé », rien écrit', async () => {
    const nom = preparation();
    // C à l'arrivée de la préparation, mais par l'approbation d'un autre lotSha256.
    const autre = approbationDe(CORPS, T0, { lotSha256: 'cd'.repeat(32) }) as LigneApprobation;
    ajouterApprobation(d, autre);
    ajouterPublication(d, { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: autre.envoiId, approbationId: autre.approbationId, cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    const texte = (n: number) => `préparation ${nom} : la publication en ligne a changé (n° ${n}, la préparation part du n° 41) : à préparer de nouveau ; rien n’est écrit`;
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'refus', texte: texte(42) });
    // C plus loin (43), sans rapport avec la préparation.
    ajouterPublication(d, { numero: 43, type: 'lot', motif: 'publication', base: point(42, L(1)), apres: point(43, L(2)), envoiId: 'F'.repeat(21) + 'A', approbationId: 'G'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'refus', texte: texte(43) });
    expect([lireApprobations(d).length, envois, sansEnvoi()]).toEqual([1, 0, true]);
  });

  it('U5 : aucune publication confirmée (C est le départ 0, vide) et une préparation du n° 41 : refus, rien écrit', async () => {
    const nom = deposerPreparation(d, CORPS, L(1));
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'refus', texte: `préparation ${nom} : la publication en ligne a changé (n° 0, la préparation part du n° 41) : à préparer de nouveau ; rien n’est écrit` });
    expect(existsSync(join(d, 'registre'))).toBe(false);
  });

  it('U8 : un arrêt du dossier dans approuver (le corps de la préparation absent) remonte tel quel, rien écrit', async () => {
    preparation();
    // Un complet : la vue (U7 ter) ne lit pas son corps, l'arrêt vient bien d'`approuver`.
    const nom = deposerPreparation(d, complet(L(1), 'migration', point(41, L(0)), 42, { approbation: false }), L(1));
    rmSync(join(d, 'preparations', nom, 'construit', 'complet.json'));
    const v = vue(nom, { resume: 'complet migration, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1' });
    await expect(publierPar(nom, v)).rejects.toThrow(new ErreurDossier(`préparation ${nom}, complet.json : absent`));
    expect([ecrit(), envois]).toEqual([rien, 0]);
  });

  it('U7 : un envoi en cours : en-cours, rien approuvé', async () => {
    const nom = preparation();
    mkdirSync(join(d, 'envois'));
    writeFileSync(join(d, 'envois', `${'E'.repeat(20)}9A.json`), '{}\n');
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `un envoi est en cours (${'E'.repeat(20)}9A) : la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs ; rien n’est approuvé` });
    expect([existsSync(join(d, 'registre', 'approbations.jsonl')), envois]).toEqual([false, 0]);
  });

  it('U8 : approuver refuse (la commande d’une autre source que la préparation) : refus, son texte, rien écrit', async () => {
    const nom = preparation();
    expect(await publierPar(nom, vue(nom), { source: 'deux' })).toEqual({ fait: false, code: 1, issue: 'refus', texte: `préparation ${nom} : de la source un, la commande de deux ; rien n’est écrit` });
    expect([ecrit(), envois]).toEqual([rien, 0]);
  });

  it('U9 : approuvée (ui), publiée, la ligne de l’envoi confirmée : publiee, n° 42', async () => {
    const nom = preparation();
    expect(await publierPar(nom)).toEqual({ fait: true, code: 0, issue: 'publiee', texte: 'publiée sous le n° 42', numero: 42 });
    expect([lireApprobations(d).map((l) => `${l.decision} ${l.methode}`), lirePublications(d).map((l) => `${l.numero} ${l.resultat}`), envois])
      .toEqual([['approuvee ui', 'utilisee ui'], ['41 applique', '42 applique'], 1]);
  });
});

describe('PUBEC-B : un blocage posé entre la préparation et le clic (U6, F17)', () => {
  it('U6 : refus « sous <blocages> », aucune approbation, aucun envoi', async () => {
    const nom = preparation();
    writeFileSync(join(d, 'BLOQUE-PUBLICATION-INCONNUE'), 'posé après la préparation\n');
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '42\n');
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'refus', texte: 'rien n’est approuvé sous BLOQUE-PUBLICATION-INCONNUE, RECUPERATION-EN-ATTENTE' });
    expect([existsSync(join(d, 'registre', 'approbations.jsonl')), envois, sansEnvoi()]).toEqual([false, 0, true]);
  });
});

describe('PUBEC-0 : une préparation dont l’arrivée égale le départ (U3)', () => {
  it('refus « rien ne change », rien écrit, aucun numéro usé', async () => {
    c41();
    const nom = deposerPreparation(d, lotBrut(L(0), L(0), point(41, L(0)), [], { approbation: false }), L(0));
    expect(await publierPar(nom)).toEqual({ fait: false, code: 1, issue: 'refus', texte: `préparation ${nom} : rien ne change (l’arrivée est le départ) ; rien n’est écrit` });
    expect([ecrit(), envois, tires]).toEqual([rien, 0, 0]);
  });
});

describe('PUBEC-U : l’issue lue dans le registre, pas dans le texte de publier', () => {
  it('U10 : le site refuse : la ligne de l’envoi est un refus : refus, le texte de publier', async () => {
    const nom = preparation();
    const r = await publierPar(nom, vue(nom), { site: 'refuse' });
    const a = lireApprobations(d)[0];
    expect(r).toEqual({ fait: false, code: 1, issue: 'refus', texte: `approbation ${a.approbationId} abandonnée (abandonner depart) : une nouvelle approbation est demandée` });
    expect([lireApprobations(d).map((l) => l.decision), lirePublications(d).map((l) => `${l.numero} ${l.resultat}`)]).toEqual([['approuvee', 'utilisee'], ['41 applique', '42 depart']]);
  });

  it('U11 : le site muet : aucune ligne de l’envoi : en-cours « la vérification le confirmera », l’envoi en suspens', async () => {
    const nom = preparation();
    const r = await publierPar(nom, vue(nom), { site: 'muet' });
    const a = lireApprobations(d)[0];
    expect(r).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `envoi ${a.envoiId} : base, repris à la commande suivante : la vérification des 10 minutes le confirmera` });
    expect([lirePublications(d).length, existsSync(join(d, 'envois', `${a.envoiId}.json`))]).toEqual([1, true]);
  });
});

describe('PUBEC-X : l’issue après approuver se décide par le registre, que publier rende ou lève (T-PUBLIER U12 à U15, T1-1, T1-3)', () => {
  const panne = (etape: string) => (e: string): void => { if (e === etape) throw new ErreurDossier(`panne après ${etape}`); };

  it('U12 : publier lève après la ligne confirmée (étape ligne) : publiee, n° 42, jamais refus', async () => {
    const nom = preparation();
    expect(await publierPar(nom, vue(nom), { apres: panne('ligne') })).toEqual({ fait: true, code: 0, issue: 'publiee', texte: 'publiée sous le n° 42', numero: 42 });
    expect(lirePublications(d).map((l) => `${l.numero} ${l.resultat}`)).toEqual(['41 applique', '42 applique']);
  });

  it('U12 : publier lève plus loin (étape renouvellement), la ligne étant écrite : publiee', async () => {
    const nom = preparation();
    expect((await publierPar(nom, vue(nom), { apres: panne('renouvellement') })).issue).toBe('publiee');
  });

  it('U13 : publier lève après une ligne de refus de l’envoi : refus avec le texte de l’exception, jamais en-cours ni publiee', async () => {
    const nom = preparation();
    const apres = (e: string): void => {
      if (e !== 'ecrit') return;
      const a = lireApprobations(d)[0];
      ajouterPublication(d, { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: a.envoiId, approbationId: a.approbationId, cleId: 'k', resultat: 'depart', dureeMs: 1, le: iso(T0) });
      throw new ErreurDossier('panne après la ligne de refus');
    };
    const r = await publierPar(nom, vue(nom), { apres });
    expect(r).toEqual({ fait: false, code: 1, issue: 'refus', texte: 'panne après la ligne de refus' });
  });

  it('U14a : publier lève après l’envoi marqué, avant la ligne (étape export) : en-cours avec le texte de l’exception, « le confirmera », code 1', async () => {
    const nom = preparation();
    const r = await publierPar(nom, vue(nom), { apres: panne('export') });
    const a = lireApprobations(d)[0];
    expect(r).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `panne après export : la vérification des 10 minutes le confirmera` });
    expect([lirePublications(d).length, existsSync(join(d, 'envois', `${a.envoiId}.json`))]).toEqual([1, true]);
  });

  it('une exception d’un autre type (un défaut du code) remonte, jamais un refus', async () => {
    const nom = preparation();
    await expect(publierPar(nom, vue(nom), { apres: () => { throw new TypeError('défaut'); } })).rejects.toThrow(TypeError);
  });

  it('U15 : l’approbation expire entre approuver et publier, rien n’est parti : refus avec le texte de publier, jamais en-cours', async () => {
    const nom = preparation();
    let t = T0;
    const c = client('applique');
    const nouvelId = c.nouvelId;
    c.nouvelId = () => { const id = nouvelId(); if (tires === 2) t = T0 + 25 * 3_600_000; return id; };
    const r = await publierEcran(ctx({ jeton: JETON, client: c, horloge: () => t }), nom, vue(nom));
    expect(r.issue).toBe('refus');
    expect([r.fait, r.code, r.texte]).toEqual([false, 1, expect.stringContaining('expir')]);
    expect([envois, enCours(d)]).toEqual([0, []]);
  });
});

describe('T1-6 : la double approbation, de l’écran puis du secours', () => {
  it('une approbation cli déjà là, puis le clic : elle est publiée telle quelle (methode cli, résumé du secours) : publiee', async () => {
    const nom = preparation();
    const a = approuver({ dossier: d, actif: true, source: 'un', horloge: () => T0, nouvelId: () => client('applique').nouvelId() }, nom, 'cli', 'Commande de secours : 2 ajout(s), 0 modification(s), 0 retrait(s), 0 événement(s).');
    expect((await publierPar(nom)).issue).toBe('publiee');
    expect(lireApprobations(d).map((l) => `${l.approbationId === a.approbationId} ${l.decision} ${l.methode}`)).toEqual(['true approuvee cli', 'true utilisee cli']);
  });
});

describe('PUBEC-S : le registre ne contient aucune session', () => {
  it('après une publication par l’écran : ni le jeton, ni le cookie, ni « session » dans approbations.jsonl ; methode ui', async () => {
    const nom = preparation();
    expect((await publierPar(nom)).issue).toBe('publiee');
    const texte = readFileSync(join(d, 'registre', 'approbations.jsonl'), 'utf8');
    for (const interdit of [JETON, 'reco_publier', 'session']) expect(texte).not.toContain(interdit);
    expect(lireApprobations(d).map((l) => l.methode)).toEqual(['ui', 'ui']);
  });
});
