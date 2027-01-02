/**
 * Le classement des publications lues et la commande `recuperer` en lecture (plan PR-07v § 4.6.2, la ligne R1 du
 * § 4.6.6, § 7.7 ; `03` § 7.3 ; PR07v-D37, D45, D176 à D182) : CLASSE-T (la table du classement, journal du plan
 * § 22.2.0, K1 à K7, et le genre d'import), la table de `recuperer` (RC1 à RC9), RECUP-9, RECUP-9b, RECUP-10a,
 * RECUP-12a. Le site est simulé (`siteDuJournal`) ; le dossier et les envois de venus sont écrits à la main
 * (`aidesRecuperer.ts`, F6). Depuis 07v-5b (tranche 2), une publication à importer passe par l'import : avec
 * l'écrivain de 07v-5b, qui refuse, celle qui crée une entité bloque (« écriture des données de travail non livrée ») ;
 * l'import lui-même est joué par `recuperer.test.ts`.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { classerUne, planifier, recuperer } from '../../src/publieur/classer.ts';
import type { Chez } from '../../src/publieur/classer.ts';
import { origineDe } from '../../src/publieur/journal.ts';
import type { Origine } from '../../src/publieur/journal.ts';
import { ajouterApprobation, lirePublications } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { EnvoiImpossible, reprendre } from '../../src/publieur/envoi.ts';
import type { Lecture, PublicationLue } from '../../src/publieur/journal.ts';
import { complet, iso, L, lot, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { contexteDe, dossierAvecC, enLigne, envoiDeVenus, siteDuJournal } from './aidesRecuperer.ts';
import type { LigneDuJournal } from './aidesRecuperer.ts';

const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}`);
const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();
const lieu = (d: string, id: string): string => (existsSync(join(d, 'envois', `${id}.json`)) ? 'envois' : existsSync(join(d, 'envois', 'faits', `${id}.json`)) ? 'faits' : 'absent');
/** Tous les fichiers sous `d`, chemins relatifs, pour prouver que rien d'autre n'est écrit. */
const arbre = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((n) => n.replaceAll('\\', '/')).sort();
const lotDuPoste = (k: number): Record<string, unknown> => lot(L(k), L(k + 1), point(41 + k, L(k)), [], { approbation: { methode: 'poste' } });

async function lancer(d: string, lignes: LigneDuJournal[]) {
  const site = siteDuJournal(() => lignes);
  const ctx = contexteDe(d, site);
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues, appels: site.appels };
}

describe('CLASSE-T : la table du classement (§ 4.6.2 ; journal § 22.2.0)', () => {
  const ORIGINES: Origine[] = ['venus', 'poste', 'aucune'];
  const CHEZ: Chez[] = ['inconnu', 'en-attente', 'confirme', 'jamais-envoye'];
  const TYPES: [string, 'lot' | 'complet', string][] = [['lot', 'lot', 'publication'], ['retour', 'complet', 'retour'], ['migration', 'complet', 'migration'], ['remise', 'complet', 'remise'], ['premiere', 'complet', 'premiere']];
  // L'attendu, écrit en dur (F6) : la ligne et la classe par l'origine, l'état et l'accord ; le genre par le type et l'origine.
  const LIGNE: Record<string, [string, string]> = {
    'aucune/*': ['K1', 'J1'], 'venus/en-attente/accord': ['K2', 'J2'], 'venus/en-attente/desaccord': ['K2x', 'J1'], 'venus/confirme': ['K3', 'J1'],
    'venus/jamais-envoye': ['K4', 'J1'], 'venus/inconnu': ['K5', 'J4 bis'], 'poste/inconnu': ['K6', 'J3'], 'poste/connu': ['K7', 'J1'],
  };
  const GENRE: Record<string, string> = {
    'poste/lot': 'conflit-retraits', 'venus/lot': 'conflit', 'poste/retour': 'retour', 'venus/retour': 'retour', 'poste/migration': 'conflit', 'venus/migration': 'conflit',
    'venus/remise': 'conflit', 'poste/premiere': 'conflit', 'venus/premiere': 'conflit',
  };
  const cle = (o: Origine, c: Chez, accord: boolean): string =>
    o === 'aucune' ? 'aucune/*' : o === 'poste' ? (c === 'inconnu' ? 'poste/inconnu' : 'poste/connu') : c === 'en-attente' ? `venus/en-attente/${accord ? 'accord' : 'desaccord'}` : `venus/${c}`;

  it('CLASSE-T : chaque combinaison d’origine, d’état de l’envoiId chez venus, d’accord de l’envoi et de type a sa ligne, une seule, et le genre d’import de J3 et J4 bis', () => {
    let vues = 0;
    for (const o of ORIGINES) for (const c of CHEZ) for (const accord of [true, false]) for (const [nom, type, motif] of TYPES) {
      if (motif === 'remise' && o !== 'venus') continue; // une remise est toujours de venus (origineDe, ci-dessous)
      const k = classerUne({ origine: o, chez: c, accord, type, motif });
      const [ligne, classe] = LIGNE[cle(o, c, accord)];
      const genre = ['J3', 'J4 bis'].includes(classe) ? GENRE[`${o}/${nom}`] : undefined;
      expect([k.ligne, k.classe, k.genre], `${o} ${c} ${accord} ${nom}`).toEqual([ligne, classe, genre]);
      vues += 1;
    }
    expect(vues).toBe(3 * 4 * 2 * 4 + 4 * 2);
  });

  it('CLASSE-T : l’origine par l’approbation (D37) : ui et cli de venus, poste du poste, une remise de venus, rien d’autre sans approbation ; jamais par la clé', () => {
    const a = (methode: string) => ({ approbationId: 'A', le: iso(T0), methode, base: point(41, L(0)), apres: point(42, L(1)), lotSha256: 'a'.repeat(64), resume: 'r' }) as PublicationLue['approbation'];
    const p = (plus: Partial<PublicationLue>) => ({ type: 'lot', motif: 'publication', cleId: 'venus-2026-11', ...plus }) as PublicationLue;
    expect([
      origineDe(p({ approbation: a('ui') })), origineDe(p({ approbation: a('cli'), cleId: 'une-autre-cle' })), origineDe(p({ approbation: a('poste'), cleId: 'venus-2026-11' })),
      origineDe(p({ type: 'complet', motif: 'remise' })), origineDe(p({})), origineDe(p({ type: 'complet', motif: 'retour' })),
    ]).toEqual(['venus', 'venus', 'poste', 'venus', 'aucune', 'aucune']);
  });
});

describe('la table de recuperer (planifier, RC1 à RC8)', () => {
  const pub = (n: number): PublicationLue => ({ numero: n }) as PublicationLue;
  const par = (classes: Record<number, string>) => (p: PublicationLue) => ({ ligne: 'K', classe: classes[p.numero], raison: `r${p.numero}` }) as never;
  const lue = (...n: number[]): Lecture => ({ issue: 'lue', publications: n.map(pub), fin: { point: point(41, L(0)), lignes: L(0) } });
  const numeros = (j2: PublicationLue[]) => j2.map((p) => p.numero);

  it('RC1 : sans réponse : attendre, rien à confirmer', () => {
    const plan = planifier({ issue: 'sans-reponse', conduite: 'reessayer', code: 'base' }, par({}));
    expect([numeros(plan.j2), plan.arret?.quoi]).toEqual([[], 'attendre']);
  });

  it('RC2, RC3 : lue, vide ou des J2 seules : toutes à confirmer, aucun arrêt', () => {
    expect(planifier(lue(), par({}))).toEqual({ j2: [] });
    const plan = planifier(lue(42, 43), par({ 42: 'J2', 43: 'J2' }));
    expect([numeros(plan.j2), plan.arret]).toEqual([[42, 43], undefined]);
  });

  it('RC4, RC6 (D176) : les J2 d’avant la première publication à importer ou J1, rien après elle, même une J2', () => {
    const imp = planifier(lue(42, 43, 44), par({ 42: 'J2', 43: 'J3', 44: 'J2' }));
    expect([numeros(imp.j2), imp.arret?.quoi, imp.arret?.numero]).toEqual([[42], 'importer', 43]);
    const bis = planifier(lue(42, 43), par({ 42: 'J4 bis', 43: 'J2' }));
    expect([numeros(bis.j2), bis.arret?.quoi, bis.arret?.numero]).toEqual([[], 'importer', 42]);
    const j1 = planifier(lue(42, 43, 44), par({ 42: 'J2', 43: 'J1', 44: 'J2' }));
    expect([numeros(j1.j2), j1.arret?.quoi, j1.arret?.numero, j1.arret?.raison]).toEqual([[42], 'historique', 43, 'n° 43 : r43']);
  });

  it('RC8 (D177) : rompue : les J2 d’avant la rupture à confirmer, puis la rupture, J1, avec sa raison', () => {
    const rompue: Lecture = { issue: 'rompue', publications: [pub(42)], numero: 43, raison: 'n° 43 : la base' };
    const plan = planifier(rompue, par({ 42: 'J2' }));
    expect([numeros(plan.j2), plan.arret]).toEqual([[42], { quoi: 'historique', numero: 43, raison: 'n° 43 : la base' }]);
    expect(planifier(rompue, par({ 42: 'J3' })).arret?.quoi).toBe('importer');
  });
});

describe('recuperer : J2 confirmé, le reste bloqué (07v-5a)', () => {
  const plein = () => lot(L(0), L(1), point(41, L(0)));

  it('RECUP-9 : l’envoi coupé de venus (EV2), trouvé dans le journal : confirmé, pas importé ; l’export de son arrivée, sa ligne, son déplacement, l’alerte', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    const { r, vues, appels } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId), blocages(d), appels]).toEqual([true, ['41 applique', '42 applique'], 'faits', [], [41]]);
    expect([existsSync(join(d, 'exports', '42.export.gz')), vues]).toEqual([true, ['publication : publication n° 42 en ligne, envoyée par venus-2026-11']]);
    expect(r.texte).toBe('recuperer : 1 publication de venus confirmée (n° 42) ; rien à importer ni à contrôler'); // R-9, 07v-5c : R4, RECUPERATION-EN-ATTENTE n'est pas posé ici
  });

  it('RECUP-9b (D45) : un envoi appliqué puis refusé base-en-retard à son renvoi (EV4, dans faits/) : confirmé, le refus reste dans l’historique, la marque posée', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    const { r } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId), blocages(d)]).toEqual([true, ['41 applique', '42 base-en-retard', '42 applique'], 'faits', []]);
    expect(readFileSync(join(d, 'evenements-publies.jsonl'), 'utf8')).toContain(e.envoiId);
    expect(existsSync(join(d, 'envois', `${e.envoiId}.export.gz`))).toBe(false);
  });

  it('D178 : la J2 d’un envoi de faits/ coupée avant « la ligne » : EV2r, que la reprise range, et le recuperer suivant la refait ; coupée après : EV2c, que la reprise finit', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    const site = siteDuJournal(() => [e.ligne]);
    const coupe = (etape: string) => ({ ...contexteDe(d, site), apres: (x: string) => { if (x === etape) throw new Error(`coupé après ${x}`); } });
    await expect(recuperer(coupe('export'))).rejects.toThrow(/coupé après export/);
    expect([lieu(d, e.envoiId), resultats(d)]).toEqual(['envois', ['41 applique', '42 base-en-retard']]);
    await reprendre(contexteDe(d, site));
    expect(lieu(d, e.envoiId)).toBe('faits');
    await expect(recuperer(coupe('ligne'))).rejects.toThrow(/coupé après ligne/);
    expect([lieu(d, e.envoiId), resultats(d), existsSync(join(d, 'evenements-publies.jsonl'))]).toEqual(['envois', ['41 applique', '42 base-en-retard', '42 applique'], false]);
    const ctx = contexteDe(d, site);
    expect((await reprendre(ctx))?.fin.confirme).toBe(true);
    expect([lieu(d, e.envoiId), readFileSync(join(d, 'evenements-publies.jsonl'), 'utf8').includes(e.envoiId), ctx.ports.vues]).toEqual(['faits', true, ['publication : publication n° 42 en ligne, envoyée par venus-2026-11']]);
  });

  it('J2 d’une remise de venus abandonnée (EV-R3, abandonnee) : confirmée, son alerte de remise', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, complet(L(0), 'remise', point(41, L(0)), 42), L(0), { lieu: 'faits', refus: 'abandonnee' });
    const { r, vues } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId)]).toEqual([true, ['41 applique', '42 abandonnee', '42 applique'], 'faits']);
    expect(vues).toEqual([expect.stringMatching(/^remise : la publication n° 41 \(.{8}\) remise sous le n° 42/)]);
  });

  it('RECUP-10a (D37) : après une restauration, une publication perdue de venus, scellée par l’ancienne clé, methode ui, inconnue : J4 bis, pas J3', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: { methode: 'ui' } }), { plus: { cleId: 'venus-2026-08' } });
    const { r, vues } = await lancer(d, [ligne]);
    expect([r.fait, blocages(d), resultats(d)]).toEqual([true, ['BLOQUE-RECUPERATION'], ['41 applique']]);
    expect(vues).toEqual([expect.stringMatching(/^import : recuperer : la publication n° 42 \(J4 bis, de venus, inconnue d’elle : venus a été restaurée en retard ; un lot\) : écriture des données de travail non livrée \(07v-6\) : BLOQUE-RECUPERATION posé ; le plan imports\/42\.json reste, la publication n’est pas notée importée$/)]);
  });

  it('RECUP-12a (07v-5b) : une publication du poste qui crée une entité : l’écrivain refuse ; BLOQUE-RECUPERATION, l’alerte, le plan, rien d’autre d’écrit', async () => {
    const d = dossierAvecC();
    const avant = arbre(d);
    const { r, vues } = await lancer(d, [enLigne(lotDuPoste(0))]);
    expect([r.fait, resultats(d), arbre(d)]).toEqual([true, ['41 applique'], [...avant, 'BLOQUE-RECUPERATION', 'deja-publies.json', 'imports', 'imports/42.json'].sort()]);
    expect(vues).toEqual([expect.stringMatching(/^import : recuperer : la publication n° 42 \(J3, du poste ; un lot\) : écriture des données de travail non livrée/)]);
  });

  it('RECUP-12a (R1) : sous BLOQUE-RECUPERATION, le recuperer suivant confirme la J2 d’avant la publication du poste, rien d’autre : ni alerte ni blocage de plus', async () => {
    const d = dossierAvecC();
    await lancer(d, [enLigne(lotDuPoste(0))]);
    const pose = readFileSync(join(d, 'BLOQUE-RECUPERATION'), 'utf8');
    // Un autre dossier sous ce blocage : la J2 au n° 42, puis le poste au n° 43.
    const d2 = dossierAvecC();
    const e = envoiDeVenus(d2, plein(), L(1));
    writeFileSync(join(d2, 'BLOQUE-RECUPERATION'), pose);
    const { r, vues } = await lancer(d2, [e.ligne, enLigne(lotDuPoste(1))]);
    expect([r.fait, resultats(d2), readFileSync(join(d2, 'BLOQUE-RECUPERATION'), 'utf8') === pose]).toEqual([true, ['41 applique', '42 applique'], true]);
    expect(vues).toEqual(['publication : publication n° 42 en ligne, envoyée par venus-2026-11']);
    expect(r.texte).toMatch(/sous BLOQUE-RECUPERATION.*n° 43/);
  });

  it('RC4 : la J2 au n° 42, le poste au n° 43 : 42 confirmée, puis le blocage devant 43 ; rien n’est confirmé au-delà (D176)', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    const { vues } = await lancer(d, [e.ligne, enLigne(lotDuPoste(1))]);
    expect([resultats(d), blocages(d)]).toEqual([['41 applique', '42 applique'], ['BLOQUE-RECUPERATION']]);
    expect(vues.map((v) => v.split(' : ')[0])).toEqual(['publication', 'import']);
  });

  it('RC6, RC8 (JRNL-V2, D177) : la chaîne rompue au n° 43 après la J2 au n° 42 : 42 confirmée, BLOQUE-RECUPERATION, l’alerte « historique inexplicable »', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    const casse = enLigne(lot(L(0), L(2), point(41, L(0))), { plus: { numero: 43, apres: point(43, L(2)) } });
    const { r, vues } = await lancer(d, [e.ligne, casse]);
    expect([r.fait, resultats(d), blocages(d)]).toEqual([true, ['41 applique', '42 applique'], ['BLOQUE-RECUPERATION']]);
    expect(vues[1]).toMatch(/^historique : recuperer : historique inexplicable : n° 43 : la base n° 41 .* BLOQUE-RECUPERATION posé ; aucune action$/);
  });

  it('K2x, K4, K7 : un envoi de venus d’une autre arrivée, un envoi jamais envoyé, un envoiId du poste connu de venus : J1', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    const autre = enLigne(lot(L(0), L(2), point(41, L(0))), { envoiId: e.envoiId });
    const k2x = await lancer(d, [autre]);
    expect([resultats(d), blocages(d), k2x.vues[0]]).toEqual([['41 applique', '42 base-en-retard'], ['BLOQUE-RECUPERATION'], expect.stringMatching(/^historique : .*n° 42 : l’envoi .* de venus n’a pas le type, le motif, la base, l’arrivée, l’approbation ou le corps de la publication/)]);
    const d2 = dossierAvecC();
    const c = plein();
    const a = c.approbation as Record<string, unknown>;
    const id = nouvelId('E');
    ajouterApprobation(d2, { ...a, type: 'lot', motif: 'publication', envoiId: id, decision: 'approuvee', expireLe: iso(T0 + 1) } as unknown as LigneApprobation);
    expect((await lancer(d2, [enLigne(c, { envoiId: id })])).vues[0]).toMatch(/^historique : .*n° 42 : un envoi que venus n’a jamais envoyé/);
    const d3 = dossierAvecC();
    const p = lotDuPoste(0);
    const pa = p.approbation as Record<string, unknown>;
    // D189 (07v-5b) : une approbation `importee` seule est un import coupé, qui reprend ; une approbation `expiree` reste un envoiId connu.
    ajouterApprobation(d3, { ...pa, type: 'lot', motif: 'publication', envoiId: id, decision: 'expiree', expireLe: iso(T0 + 1) } as unknown as LigneApprobation);
    expect((await lancer(d3, [enLigne(p, { envoiId: id })])).vues[0]).toMatch(/^historique : .*n° 42 : une publication du poste dont venus connaît l’envoiId \(J3x\)/);
  });

  it('RC1 : le journal sans réponse : rien d’écrit, ni blocage ni alerte ; fait faux', async () => {
    const d = dossierAvecC();
    const avant = arbre(d);
    const site = siteDuJournal(() => [], { conduite: 'reessayer', code: 'base', cause: 'base' });
    const ctx = contexteDe(d, site);
    const r = await recuperer(ctx);
    expect([r, arbre(d), ctx.ports.vues]).toEqual([{ fait: false, issue: 'sans-reponse', texte: 'recuperer : le journal du site ne se lit pas (reessayer base) : rien n’est fait ; le suivant relit depuis le n° 41' }, avant, []]);
  });

  it('RC2 : rien après C : rien à récupérer, rien d’écrit', async () => {
    const d = dossierAvecC();
    const avant = arbre(d);
    const { r, vues } = await lancer(d, []);
    expect([r.fait, arbre(d), vues, r.texte]).toEqual([true, avant, [], expect.stringMatching(/^recuperer : rien à récupérer après le n° 41/)]);
  });

  it('RC9 (D178, D9) : la J2 d’un envoi abandonné quand un autre envoi est en cours : elle attend, rien d’écrit', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
    const avant = arbre(d);
    const { r, vues } = await lancer(d, [e.ligne]);
    expect([r.fait, arbre(d), vues, resultats(d)]).toEqual([true, avant, [], ['41 applique', '42 base-en-retard']]);
    expect(r.texte).toMatch(new RegExp(`n° 42 de venus \\(l’envoi abandonné ${e.envoiId}\\) attend : l’envoi .* est en cours \\(D9\\)`));
  });

  it('F17-R5 : l’export d’une J2 absent : arrêt qui le nomme, avant toute écriture (l’envoi reste dans faits/)', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    rmSync(join(d, 'envois', 'faits', `${e.envoiId}.export.gz`));
    const avant = arbre(d);
    await expect(lancer(d, [e.ligne])).rejects.toThrow(EnvoiImpossible);
    await expect(lancer(d, [e.ligne])).rejects.toThrow(/export absent/);
    expect([arbre(d), lieu(d, e.envoiId)]).toEqual([avant, 'faits']);
  });

  it('sans C (D122) : le journal lu depuis 0 et le vide ; une premiere du poste, J3, que venus a déjà telle quelle (C6) : importée sans écrire, puis relu depuis 1', async () => {
    const d = dossierAvecC(true);
    const { r, vues, appels } = await lancer(d, [enLigne(complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: { methode: 'poste' } }))]);
    expect([r.fait, appels, blocages(d), vues, resultats(d)]).toEqual([true, [0, 1], [], ['import : recuperer : contrôle final passé : 1 publication importée (n° 1)'], ['1 applique']]);
    expect(r.texte).toMatch(/^recuperer : publication n° 1 importée \(J3, un renvoi complet premiere\) ; contrôle final passé/);
  });
});
