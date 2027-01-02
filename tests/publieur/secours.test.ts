/**
 * La commande de secours `approuver <préparation> --source <id>` (plan PR-07b § 1.4, § 3.9 T-PREUVE P3 à P5, § 5.4 ;
 * PR07b-D14, D15 ; `03` § 5) : SECOURS-1 (l'alerte `approbation-secours` écrite avant la ligne, l'ordre lu par le port
 * des alertes, qui regarde le registre au moment où il écrit), SECOURS-2 (les 8 caractères faux, vides, la fin de
 * saisie : code 1, rien écrit), SECOURS-3 (l'alerte qui ne s'écrit pas : code 1, aucune approbation), PREUVE-5 (sans
 * terminal : code 2, `approbations.jsonl` inchangé à l'octet, rien lu ni demandé). Sans le site.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { approuver } from '../../src/publieur/approbations.ts';
import type { ContexteApprobation } from '../../src/publieur/approbations.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { EnvoiImpossible } from '../../src/publieur/envoi.ts';
import { ajouterPublication, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import { approuverEnSecours, terminalDe } from '../../src/publieur/secours.ts';
import type { Terminal } from '../../src/publieur/secours.ts';
import { lignesDesSignalements } from '../../src/publieur/vueSignalements.ts';
import { complet, iso, L, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { deposerPreparation } from './aidesEnvoi.ts';

let d: string;
let tires: number;
let alertes: { cause: string; texte: string; registre: string[] }[];
let alerteEcrite: boolean;
const registre = (): string[] => (existsSync(join(d, 'registre', 'approbations.jsonl')) ? lireApprobations(d).map((l) => `${l.approbationId} ${l.decision} ${l.methode}`) : []);
const octets = (): string => (existsSync(join(d, 'registre', 'approbations.jsonl')) ? readFileSync(join(d, 'registre', 'approbations.jsonl'), 'latin1') : '(absent)');
const ctx = (): ContexteApprobation => ({ dossier: d, actif: true, source: 'un', horloge: () => T0, nouvelId: () => `${'N'.repeat(18)}${String((tires += 1)).padStart(3, '0')}A` });
// Le port des alertes de la commande : il note le registre au moment où il écrit (SECOURS-1), ou n'écrit pas (SECOURS-3).
const port = { signaler: (cause: string, texte: string) => (alertes.push({ cause, texte, registre: registre() }), alerteEcrite) };

/** Un terminal simulé : `reponse` est ce qu'Étienne tape (`undefined` : fin de saisie) ; `vu` ce qui s'affiche. */
function terminal(reponse: string | undefined, estTerminal = true): Terminal & { vu: string[]; questions: number } {
  const t = { vu: [] as string[], questions: 0, estTerminal, ecrire: (x: string) => void t.vu.push(x), demander: async (q: string) => (t.vu.push(q), (t.questions += 1), reponse) };
  return t;
}

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'secours-'));
  tires = 0;
  alertes = [];
  alerteEcrite = true;
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** L'export de C (le départ), que le secours lit pour dire les signalements (SIG-D7). */
function exporter41(l: Lignes): void {
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(41), ecrireExport(l).compresse);
}
/** C = 41 au registre, son export, et la préparation d'un lot de 41 à 42 qui porte un événement (assemblé sans les gardes du constructeur : seul son affichage compte). */
function preparation41(depart: Lignes = L(0), arrivee: Lignes = L(1)): string {
  ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, depart), apres: point(41, depart), envoiId: 'E'.repeat(21) + 'A', approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
  exporter41(depart);
  return deposerPreparation(d, lotBrut(depart, arrivee, point(41, depart), [{ rang: 0, type: 'retirerEpisode', guid: 'e4' }], { approbation: false }), arrivee);
}
const huit = (nom: string): string => lirePreparation(d, nom).arrivee.empreinte.slice(0, 8);
const secours = (nom: string, t: Terminal, env: Record<string, string> = {}) => approuverEnSecours({ ...ctx(), env, terminal: t, alertes: port }, nom);

describe('SECOURS-1 : les 8 bons caractères : l’alerte, puis la ligne cli, puis la commande publier affichée', () => {
  it('montre la préparation, écrit l’alerte avant la ligne, et dit la commande publier', async () => {
    const nom = preparation41();
    const p = lirePreparation(d, nom);
    const t = terminal(` ${huit(nom)} `);
    const r = await secours(nom, t);
    const id = `${'N'.repeat(18)}001A`;
    expect(r).toEqual({ fait: true, texte: `approuvée par la commande de secours : ${id} ; pour publier : publier ${id} --source un` });
    expect(registre()).toEqual([`${id} approuvee cli`]);
    expect(lireApprobations(d)[0].resume).toBe('Commande de secours : 2 ajout(s), 0 modification(s), 0 retrait(s), 1 événement(s).');
    expect(alertes).toEqual([{ cause: 'approbation-secours', texte: `approbation ${id} par la commande de secours (méthode cli) : préparation ${nom}, du n° 41 au n° 42`, registre: [] }]);
    const vu = t.vu.join('\n');
    for (const attendu of [`préparation ${nom}`, 'type : lot', 'motif : publication', `départ : n° 41 (${p.depart.empreinte})`, `arrivée : n° 42 (${p.arrivee.empreinte})`, 'résumé : {"ajouts":2,"modifications":0,"retraits":0}', 'événements : 1', '  {"guid":"e4","rang":0,"type":"retirerEpisode"}', 'les 8 premiers caractères de l’empreinte d’arrivée : ']) {
      expect(vu).toContain(attendu);
    }
  });

  it('un renvoi complet montre son motif et aucun résumé ; une approbation déjà là (double clic) est rendue sans seconde alerte', async () => {
    const nom = deposerPreparation(d, complet(L(0), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false }), L(0));
    const t = terminal(huit(nom));
    expect((await secours(nom, t)).fait).toBe(true);
    expect(t.vu.join('\n')).toContain('motif : premiere');
    expect(t.vu.join('\n')).toContain('événements : 0');
    expect(t.vu.join('\n')).not.toContain('résumé');
    expect(lireApprobations(d)[0].resume).toBe('Commande de secours : renvoi complet (premiere).');
    const encore = await secours(nom, terminal(huit(nom)));
    expect(encore.texte).toContain(`publier ${'N'.repeat(18)}001A --source un`);
    expect([registre().length, alertes.length]).toEqual([1, 1]);
  });

  it('T1-6 : la double approbation par le secours dit « déjà approuvée », pas « approuvée par la commande de secours » (rien n’a été écrit)', async () => {
    const nom = preparation41();
    expect((await secours(nom, terminal(huit(nom)))).texte).toMatch(/^approuvée par la commande de secours : /);
    const id = `${'N'.repeat(18)}001A`;
    expect(await secours(nom, terminal(huit(nom)))).toEqual({ fait: true, texte: `déjà approuvée (cli, le ${iso(T0)}) : aucune alerte écrite ; pour publier : publier ${id} --source un` });
    expect([registre(), alertes.length]).toEqual([[`${id} approuvee cli`], 1]);
  });

  it('T1-6 : une approbation de l’écran (ui) déjà là : « déjà approuvée (ui, …) », aucune alerte approbation-secours', async () => {
    const nom = preparation41();
    const a = approuver(ctx(), nom, 'ui', 'Écran : 2 ajout(s), 0 modification(s), 0 retrait(s).');
    expect(await secours(nom, terminal(huit(nom)))).toEqual({ fait: true, texte: `déjà approuvée (ui, le ${iso(T0)}) : aucune alerte écrite ; pour publier : publier ${a.approbationId} --source un` });
    expect([registre(), alertes]).toEqual([[`${a.approbationId} approuvee ui`], []]);
  });
});

/** SIG-D7 (« SD-Q1 B », 1/1/2027) : les signalements se montrent en entier avant la question. Noms inventés. */
describe('le secours et les signalements ⚠️ (SIG-D7)', () => {
  const signalees = (severity: 'accusation' | 'condamnation', situation: string): Lignes => {
    const base = L(0);
    return { ...base, oeuvres: base.oeuvres.map((x) => (x.id === 'a' ? { ...x, creator: 'Personne A', creatorFlag: { situation, source: 'https://exemple.fr/source', severity } } : x)) };
  };

  it('montrés avant la question, sans rien qui commande le terminal ; le compte dans le texte d’approbation, le résumé du corps inchangé', async () => {
    // b : signalé au départ, plus à l'arrivée (retiré).
    const depart = signalees('accusation', 'S1');
    const deux = { ...depart, oeuvres: depart.oeuvres.map((x) => (x.id === 'b' ? { ...x, creator: 'Personne B', creatorFlag: { situation: 'S3', source: 'https://exemple.fr/b', severity: 'accusation' } } : x)) };
    const arrivee = signalees('condamnation', 'S2\u001b[2J\u202e\nfin');
    const nom = preparation41(deux, { ...arrivee, oeuvres: arrivee.oeuvres.map((x) => (x.id === 'b' ? { ...x, creator: 'Personne B' } : x)) });
    const corps = join(d, 'preparations', nom, 'construit', 'lot.json');
    const avant = readFileSync(corps, 'utf8');
    const t = terminal(huit(nom));
    let auMoment: string[] = [];
    const demander = t.demander;
    t.demander = (q) => ((auMoment = [...registre()]), demander(q));
    expect((await secours(nom, t)).fait).toBe(true);
    const rang = t.vu.indexOf('signalements : posés 0, changés 1, retirés 1');
    expect(t.vu.slice(rang)).toEqual([
      'signalements : posés 0, changés 1, retirés 1',
      'signalement changé : Œuvre a (œuvre a)',
      '  avant : créateur Personne A ; accusation ; S1 ; source : https://exemple.fr/source',
      '  après : créateur Personne A ; condamnation ; S2\\u{1b}[2J\\u{202e}\\u{a}fin ; source : https://exemple.fr/source',
      '  passe d’une accusation à une condamnation',
      'signalement retiré : Œuvre b (œuvre b)',
      '  avant : créateur Personne B ; accusation ; S3 ; source : https://exemple.fr/b',
      '  après : créateur Personne B ; aucun signalement',
      'les 8 premiers caractères de l’empreinte d’arrivée : ',
    ]);
    expect(rang).toBeGreaterThan(0);
    expect(auMoment).toEqual([]);
    expect(lireApprobations(d)[0].resume).toBe('Commande de secours : 0 ajout(s), 2 modification(s), 0 retrait(s), 1 événement(s) ; signalements : posés 0, changés 1, retirés 1.');
    expect(readFileSync(corps, 'utf8')).toBe(avant);
  });

  it('la gravité non plus ne commande pas le terminal, même hors de ses deux valeurs', () => {
    const signalement = { situation: 'S1', source: 'https://exemple.fr/source', severity: 'x\u001b[2J' as 'accusation' };
    const lignes = lignesDesSignalements([{ id: 'a', titre: 'T', etat: 'pose', avant: null, apres: { createur: 'Personne A', signalement }, passage: null }]);
    expect(lignes[2]).toBe('  après : créateur Personne A ; x\\u{1b}[2J ; S1 ; source : https://exemple.fr/source');
  });

  it('un renvoi complet (premiere) : tous posés, depuis une base vide', async () => {
    const l = signalees('accusation', 'S1');
    const nom = deposerPreparation(d, complet(l, 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1, { approbation: false }), l);
    const t = terminal(huit(nom));
    expect((await secours(nom, t)).fait).toBe(true);
    expect(t.vu).toContain('  avant : œuvre absente');
    expect(lireApprobations(d)[0].resume).toBe('Commande de secours : renvoi complet (premiere) ; signalements : posés 1, changés 0, retirés 0.');
  });

  it.each([
    ['de départ', () => writeFileSync(chemins(d).exportDe(41), 'x'), ErreurDossier],
    ['de départ absent', () => rmSync(chemins(d).exportDe(41)), ErreurDossier],
    ['d’arrivée', (nom: string) => writeFileSync(join(d, 'preparations', nom, 'construit', 'export.gz'), 'x'), EnvoiImpossible],
  ])('un export %s illisible : refus avant toute écriture, rien montré ni demandé (F17)', async (_cas, casser, erreur) => {
    const nom = preparation41();
    casser(nom);
    const t = terminal(huit(nom));
    await expect(secours(nom, t)).rejects.toBeInstanceOf(erreur);
    expect([registre(), alertes, t.vu]).toEqual([[], [], []]);
  });
});

describe('SECOURS-2 : les 8 caractères faux, vides, la fin de saisie : code 1, rien écrit', () => {
  it.each([
    ['7 bons et un faux', (h: string) => `${h.slice(0, 7)}${h[7] === '0' ? '1' : '0'}`],
    ['9 caractères', (h: string) => `${h}0`],
    ['les 7 premiers seuls', (h: string) => h.slice(0, 7)],
    ['en majuscules', (h: string) => (h.toUpperCase() === h ? 'zzzzzzzz' : h.toUpperCase())],
    ['vides', () => ''],
    ['la fin de saisie', () => undefined],
  ])('%s', async (_cas, taper) => {
    const nom = preparation41();
    const r = await secours(nom, terminal(taper(huit(nom))));
    expect(r.fait).toBe(false);
    expect(r.code).toBe(1);
    expect(r.texte).toMatch(/rien n’est écrit$/);
    expect([registre(), alertes]).toEqual([[], []]);
  });
});

describe('SECOURS-3 : l’alerte qui ne s’écrit pas refuse (F17)', () => {
  it('code 1, aucune approbation', async () => {
    const nom = preparation41();
    alerteEcrite = false;
    const r = await secours(nom, terminal(huit(nom)));
    expect(r).toEqual({ fait: false, code: 1, texte: `[publieur] préparation ${nom} : l’alerte approbation-secours ne s’écrit pas ; rien n’est écrit` });
    expect(alertes).toHaveLength(1);
    expect(registre()).toEqual([]);
  });
});

describe('PREUVE-5 (T-PREUVE P5) : sans terminal, code 2, rien lu ni demandé, le registre inchangé à l’octet', () => {
  it('une préparation absente n’est pas même lue ; une présente non plus', async () => {
    const nom = preparation41();
    await secours(nom, terminal(huit(nom)));
    const avant = octets();
    for (const n of [nom, '41-000000000000']) {
      const t = terminal(huit(nom), false);
      const r = await secours(n, t);
      expect(r).toEqual({ fait: false, code: 2, texte: '[publieur] preuve cli : un terminal est exigé (la commande de secours se lance à la main, jamais par la tâche planifiée) ; rien n’est écrit' });
      expect([t.vu, t.questions]).toEqual([[], 0]);
    }
    expect(octets()).toBe(avant);
    expect(alertes).toHaveLength(1);
  });
});

describe('les autres refus : le nom, puis approuver', () => {
  it('un nom hors de sa forme : code 2, rien lu ni demandé', async () => {
    const t = terminal('00000000');
    expect(await secours('../41-000000000000', t)).toEqual({ fait: false, code: 2, texte: '[publieur] préparation ../41-000000000000 : un nom hors de sa forme (<départ>-<12 hex>) ; rien n’est écrit' });
    expect(t.vu).toEqual([]);
  });

  it('un arrêt du dossier à l’ajout de la ligne (la dernière ligne du registre coupée) remonte tel quel, pour principal (code 1) : l’alerte, écrite avant, reste, sans approbation', async () => {
    const nom = preparation41();
    mkdirSync(join(d, 'registre'), { recursive: true });
    writeFileSync(join(d, 'registre', 'approbations.jsonl'), '{"coupee"');
    await expect(secours(nom, terminal(huit(nom)))).rejects.toThrow(ErreurDossier);
    expect([alertes.length, readFileSync(join(d, 'registre', 'approbations.jsonl'), 'utf8')]).toEqual([1, '{"coupee"']);
  });

  it('approuver refuse (un autre départ que C) : code 1, son texte, aucune alerte', async () => {
    const nom = preparation41();
    ajouterPublication(d, { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: 'F'.repeat(21) + 'A', approbationId: 'G'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
    const r = await secours(nom, terminal(huit(nom)));
    expect(r.code).toBe(1);
    expect(r.texte).toMatch(/^\[publieur\] préparation .* : d’un autre départ \(n° 41\) que la publication en ligne \(n° 42\)/);
    expect([registre(), alertes]).toEqual([[], []]);
  });
});

describe('T1-2 : la question des 8 caractères est bornée à 5 minutes (le verrou de publication/ est tenu pendant qu’elle attend)', () => {
  afterEach(() => vi.useRealTimers());

  it('terminalDe : sans réponse, `demander` rend undefined à 5 minutes pile, pas avant ; une réponse avant la borne n’y est pas soumise', async () => {
    vi.useFakeTimers();
    const entree = Object.assign(new PassThrough(), { isTTY: true });
    const t = terminalDe(entree, () => {});
    let rendu: string | undefined | 'rien' = 'rien';
    void t.demander('q ? ').then((x) => { rendu = x; });
    await vi.advanceTimersByTimeAsync(299_999);
    expect(rendu).toBe('rien');
    await vi.advanceTimersByTimeAsync(1);
    expect(rendu).toBeUndefined();
    const vite = t.demander('q2 ? ');
    entree.write('ok\n');
    expect(await vite).toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('approuverEnSecours : 5 minutes sans réponse : code 1, rien d’écrit, aucune alerte', async () => {
    vi.useFakeTimers();
    const nom = preparation41();
    const entree = Object.assign(new PassThrough(), { isTTY: true });
    const fin = secours(nom, terminalDe(entree, () => {}));
    await vi.advanceTimersByTimeAsync(300_000);
    const r = await fin;
    expect([r.fait, r.code, r.texte]).toEqual([false, 1, expect.stringMatching(/délai de 5 minutes.*rien n’est écrit$/)]);
    expect([registre(), alertes]).toEqual([[], []]);
  });
});

describe('terminalDe : le terminal du processus', () => {
  it('dit s’il est un terminal, écrit, lit une ligne, et rend undefined à la fin de saisie', async () => {
    const entree = Object.assign(new PassThrough(), { isTTY: true });
    const vu: string[] = [];
    const t = terminalDe(entree, (x) => vu.push(x));
    expect(t.estTerminal).toBe(true);
    expect(terminalDe(new PassThrough(), () => {}).estTerminal).toBe(false);
    t.ecrire('bonjour');
    const lu = t.demander('question ? ');
    entree.write('abcd1234\n');
    expect(await lu).toBe('abcd1234');
    const fin = t.demander('encore ? ');
    entree.end();
    expect(await fin).toBeUndefined();
    expect(vu).toEqual(['bonjour', 'question ? ', 'encore ? ']);
  });
});
