/**
 * Le lot 7 (`src/lib/catalog/lotRedirection.ts`) et son outil
 * (`scripts/lot-valeurs.ts --lot 7`, `scripts/lot-redirection.ts`) sur un
 * petit corpus : la redirection depuis une fiche vivante attend sa décision ;
 * la fusion repointe les citations, garde le titre comme nom, et laisse au
 * registre (`tools/fusionner_fiche.py`) la redirection et la suppression ; la
 * table calculée raccourcit les chaînes ; les refus (table ou corpus ambigus,
 * fiche gardée absente, d'une autre source ou redirigée, valeurs à décider,
 * page, carte, fiche nommée ailleurs, table hors de la forme du registre) ; les
 * décisions déjà appliquées ou périmées ; le rejeu ; et le fichier
 * d'arbitrage réel. Le lot est passé : plus de cas sur le vrai corpus
 * (PR-SANS-DONNEES, 31/12/2026).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { EOL, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';
import { calculerLot7, lireDecisionsLot7, normaliserNom, REGLES_LOT7 } from '../../src/lib/catalog/lotRedirection.ts';
import { enMemoire, nettoyer } from './lotFixture.ts';

const mention = (id: string, itemId: string, status = 'validated'): Json => ({ id, status, itemId, kind: 'reco', sourceRef: { episodeGuid: 'e1', sourceId: 's' } });
const reco = (id: string, title: string): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', kind: 'reco', title, types: ['chaine'] });
const adresse = (id: string, source = 's') => `/${source}/oeuvre/${id}`;

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  // La fiche vivante d'où part la redirection, sans page : sa seule citation est écartée.
  'items/s/p1.json': { id: 'p1', schemaVersion: 1, title: 'Chaîne Pauly', types: ['video'] },
  'mentions/s/ubm-1.json': mention('ubm-1', 'p1', 'discarded'),
  // La fiche de la chaîne, et celle vers laquelle la redirection mène à tort.
  'items/s/g1.json': { aliases: ['Pauly TV'], id: 'g1', schemaVersion: 1, title: 'Pauly', types: ['chaine'] },
  'recos/s/2.json': reco('ubm-2', 'Pauly'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'g1'),
  'items/s/b1.json': { id: 'b1', schemaVersion: 1, title: 'Balade', types: ['chaine'] },
  'recos/s/3.json': reco('ubm-3', 'Balade'),
  'mentions/s/ubm-3.json': mention('ubm-3', 'b1'),
};
const TABLE = { [adresse('ancien')]: adresse('p1'), [adresse('p1')]: adresse('b1') };

function corpus(plus: Record<string, Json | undefined> = {}, table: Record<string, unknown> = TABLE): Corpus {
  const fichiers = Object.fromEntries(Object.entries({ ...FICHIERS, ...plus }).filter((x): x is [string, Json] => x[1] !== undefined));
  return { ...enMemoire(fichiers), redirections: { ...table } };
}
const decisionsDe = (entites: Json[]) => lireDecisionsLot7(JSON.stringify({ lot: 7, decidePar: 'editeur', le: '2026-11-10', entites }));
const FUSION = [{ oeuvre: 'p1', decision: 'fusionner', vers: 'g1' }];

describe('lireDecisionsLot7', () => {
  it('lit « fusionner » vers une autre fiche, avec les décisions générales, le rôle et la date', () => {
    const l = lireDecisionsLot7(JSON.stringify({ lot: 7, decidePar: 'editeur', le: '2026-11-10', decisions: ['L7 A', 3], entites: FUSION }));
    expect(l.problemes).toEqual([]);
    expect(l.references).toEqual(['L7 A']);
    expect([...l.decisions]).toEqual([['p1', 'g1']]);
    expect([l.decidePar, l.le]).toEqual(['editeur', '2026-11-10']);
  });

  it('refuse une entrée mal formée, un doublon, un JSON illisible, et un en-tête faux ne rend aucune décision', () => {
    const l = decisionsDe([
      { decision: 'fusionner' }, { oeuvre: 'a', decision: 'fusionner' }, { oeuvre: 'b', decision: 'fusionner', vers: 'b' },
      { oeuvre: 'c', decision: 'retirer' }, ...FUSION, ...FUSION,
    ]);
    const forme = (i: number, o: string) => `entrée ${i} (${o}) : decision vaut « fusionner », avec vers, l’identifiant d’une autre fiche`;
    expect(l.problemes).toEqual(['entrée 0 : oeuvre est attendue, un identifiant d’œuvre au format fermé', forme(1, 'a'), forme(2, 'b'), forme(3, 'c'), 'en double : p1']);
    // Les identifiants suivent le format fermé : ni chemin, ni majuscule.
    expect(decisionsDe([{ oeuvre: '../p1', decision: 'fusionner', vers: 'g1' }, { oeuvre: 'p1', decision: 'fusionner', vers: '../x' }]).problemes).toEqual([
      'entrée 0 : oeuvre est attendue, un identifiant d’œuvre au format fermé', forme(1, 'p1'),
    ]);
    expect(lireDecisionsLot7('{').problemes).toEqual(['fichier de décisions illisible : JSON invalide']);
    expect(lireDecisionsLot7('[]').problemes).toEqual(['fichier de décisions : un objet est attendu']);
    expect(lireDecisionsLot7(JSON.stringify({ lot: 7, decidePar: 'editeur', le: '2026-11-10' })).problemes).toEqual(['entites manque : une liste est attendue']);
    const faux = lireDecisionsLot7(JSON.stringify({ lot: 6, entites: FUSION }));
    expect(faux.decisions.size).toBe(0);
    expect(faux.problemes[0]).toMatch(/le lot 7 est attendu/);
  });
});

describe('calculerLot7', () => {
  it('sans décision, la source vivante attend et rien ne change', () => {
    const lot = calculerLot7(corpus(), { decisions: new Map() });
    expect(lot.sources).toEqual(['p1']);
    expect(lot.enAttente).toEqual(['p1']);
    expect([lot.changements, lot.fusions, lot.redirections]).toEqual([[], [], undefined]);
  });

  it('repointe la citation, ajoute le titre aux noms, confie la fusion au registre et calcule la table qu’il laissera, chaîne raccourcie', () => {
    const lot = calculerLot7(corpus(), decisionsDe(FUSION));
    expect(lot.changements).toEqual([
      { fichier: 'mentions/s/ubm-1.json', champ: 'itemId', avant: 'p1', apres: 'g1', regle: REGLES_LOT7.citation },
      { fichier: 'items/s/g1.json', champ: 'aliases', avant: '["Pauly TV"]', apres: '["Pauly TV","Chaîne Pauly"]', regle: REGLES_LOT7.nom },
      { fichier: 'items/s/p1.json', champ: '(fichier)', avant: 'Chaîne Pauly', apres: '(supprimé)', regle: REGLES_LOT7.suppression },
      { fichier: 'redirections-oeuvres.json', champ: adresse('ancien'), avant: adresse('p1'), apres: adresse('g1'), regle: REGLES_LOT7.chaine },
      { fichier: 'redirections-oeuvres.json', champ: adresse('p1'), avant: adresse('b1'), apres: adresse('g1'), regle: REGLES_LOT7.redirection },
    ]);
    expect(lot.fusions).toEqual([{ perdante: 'items/s/p1.json', vers: 'g1' }]);
    expect(lot.redirections).toEqual({ [adresse('ancien')]: adresse('g1'), [adresse('p1')]: adresse('g1') });
    // La fiche gardée garde ses types : seuls les noms passent.
    expect(lot.apres.get('items/s/g1.json')).toEqual({ ...FICHIERS['items/s/g1.json'], aliases: ['Pauly TV', 'Chaîne Pauly'] });
    expect([lot.tableInvalide, lot.enAttente, lot.refus, lot.perimees, lot.dejaAppliquees, lot.nomsPartages]).toEqual([[], [], [], [], [], []]);
    expect([lot.pages, lot.adressesRedirigees]).toEqual([[], [adresse('ancien'), adresse('p1')]]);
  });

  it('signale, sans refuser, un nom qui passe à la gardée et qu’une autre fiche porte déjà, comparé comme le registre compare les noms', () => {
    const lot = calculerLot7(corpus({ 'items/s/b1.json': { ...FICHIERS['items/s/b1.json'], aliases: [' Chaine-PAULY !'] } }), decisionsDe(FUSION));
    expect(lot.refus).toEqual([]);
    expect(lot.nomsPartages).toEqual(['« chaine pauly » : g1 (venu de p1) et b1']);
    // Les noms mal formés d'une fiche sans rapport ne font pas tomber le calcul.
    expect(calculerLot7(corpus({ 'items/s/b1.json': { ...FICHIERS['items/s/b1.json'], aliases: 5 } }), decisionsDe(FUSION)).nomsPartages).toEqual([]);
    // Un nom qui n'est pas un texte ne se compare à rien.
    expect([normaliserNom(3), normaliserNom(' Élan—vital ')]).toEqual(['', 'elan vital']);
  });

  it('fusionne deux fiches dans la même gardée : les noms s’ajoutent ; une fiche sans titre se désigne par son identifiant', () => {
    const p2 = { 'items/s/p2.json': { id: 'p2', schemaVersion: 1, aliases: ['Pauly bis'], types: ['video'] }, 'mentions/s/ubm-4.json': mention('ubm-4', 'p2', 'discarded') };
    const lot = calculerLot7(corpus(p2, { ...TABLE, [adresse('p2')]: adresse('b1') }), decisionsDe([...FUSION, { oeuvre: 'p2', decision: 'fusionner', vers: 'g1' }]));
    expect(lot.refus).toEqual([]);
    expect(lot.apres.get('items/s/g1.json')?.aliases).toEqual(['Pauly TV', 'Chaîne Pauly', 'Pauly bis']);
    expect(lot.changements.find((c) => c.fichier === 'items/s/p2.json')?.avant).toBe('p2');
    expect(lot.fusions.map((f) => f.perdante)).toEqual(['items/s/p1.json', 'items/s/p2.json']);
  });

  it('donne ses premiers noms à une gardée qui n’en avait pas, et ignore une fiche sans identifiant lisible', () => {
    const { aliases: _, ...sansNoms } = FICHIERS['items/s/g1.json'];
    const lot = calculerLot7(corpus({ 'items/s/g1.json': sansNoms, 'items/s/x.json': { id: 5, title: 'X' } }), decisionsDe(FUSION));
    expect(lot.refus).toEqual([]);
    expect(lot.apres.get('items/s/g1.json')?.aliases).toEqual(['Chaîne Pauly']);
  });

  it('ne prend pas pour une mention de la fiche un identifiant contenu dans un autre mot', () => {
    expect(calculerLot7(corpus({ 'episodes/s/e1.json': { guid: 'e1', empreinte: 'zzp1zz' } }), decisionsDe(FUSION)).refus).toEqual([]);
  });

  it('après une panne où le registre a déjà écrit la redirection, n’inscrit pas de changement de redirection sans effet', () => {
    const lot = calculerLot7(corpus({}, { [adresse('ancien')]: adresse('g1'), [adresse('p1')]: adresse('g1') }), decisionsDe(FUSION));
    expect(lot.changements.map((c) => c.champ)).toEqual(['itemId', 'aliases', '(fichier)']);
    expect(lot.fusions).toEqual([{ perdante: 'items/s/p1.json', vers: 'g1' }]);
  });

  it('n’ajoute ni le titre de la fiche gardée, ni un nom qu’elle porte déjà, ni un nom vide', () => {
    const lot = calculerLot7(corpus({ 'items/s/p1.json': { id: 'p1', title: 'Pauly', aliases: ['Pauly TV', ''], types: ['video'] } }), decisionsDe(FUSION));
    expect(lot.apres.has('items/s/g1.json')).toBe(false);
    expect(lot.changements.map((c) => c.champ)).toEqual(['itemId', '(fichier)', adresse('ancien'), adresse('p1')]);
  });

  it.each([
    ['la fiche gardée n’existe pas', { 'items/s/g1.json': undefined }, TABLE],
    ['la fiche gardée est dans une autre source (items/t/g1.json)', { 'items/s/g1.json': undefined, 'items/t/g1.json': FICHIERS['items/s/g1.json'] }, TABLE],
    ['la fiche gardée est elle-même redirigée', {}, { ...TABLE, [adresse('g1')]: adresse('b1') }],
    ['items/s/autre.json ne porte pas le nom de son identifiant (p1.json)', { 'items/s/p1.json': undefined, 'items/s/autre.json': FICHIERS['items/s/p1.json'] }, TABLE],
    ['items/s/g.json ne porte pas le nom de son identifiant (g1.json)', { 'items/s/g1.json': undefined, 'items/s/g.json': FICHIERS['items/s/g1.json'] }, TABLE],
    ['la redirection part de la source t, la fiche est dans items/s', {}, { [adresse('p1', 't')]: adresse('b1', 't') }],
    ['la fiche porte creator, des valeurs que la fusion devrait décider', { 'items/s/p1.json': { ...FICHIERS['items/s/p1.json'], creator: 'X' } }, TABLE],
    ['des noms (aliases) qui ne sont pas une liste de textes', { 'items/s/g1.json': { ...FICHIERS['items/s/g1.json'], aliases: 'Pauly TV' } }, TABLE],
    ['des noms (aliases) qui ne sont pas une liste de textes', { 'items/s/p1.json': { ...FICHIERS['items/s/p1.json'], aliases: ['A', 3] } }, TABLE],
    ['citation non écartée : ubm-1 (la fiche a une page)', { 'mentions/s/ubm-1.json': mention('ubm-1', 'p1', 'draft') }, TABLE],
    ['citation qui a une carte : ubm-1', { 'recos/s/1.json': { ...reco('ubm-1', 'Chaîne Pauly'), status: 'discarded' } }, TABLE],
    ['nommée ailleurs : episodes/s/e1.json', { 'episodes/s/e1.json': { guid: 'e1', guestWork: ['p1'] } }, TABLE],
    ['nommée ailleurs : mentions/s/ubm-1.json', { 'mentions/s/ubm-1.json': { ...mention('ubm-1', 'p1', 'discarded'), note: 'voir p1' } }, TABLE],
  ])('refuse la fusion : %s', (raison, plus, table) => {
    const lot = calculerLot7(corpus(plus, table), decisionsDe(FUSION));
    expect(lot.refus).toEqual([`p1 → g1 : ${raison}`]);
    expect([lot.changements, lot.fusions, lot.redirections]).toEqual([[], [], undefined]);
  });

  it.each([
    ['table des redirections illisible : JSON invalide', { erreurRedirections: 'JSON invalide' }, TABLE],
    ['redirection hors du format fermé : "/s/oeuvre/x" → null', {}, { ...TABLE, [adresse('x')]: null }],
    [`redirection en double depuis p1 : ${adresse('p1')}, ${adresse('p1', 't')}`, {}, { ...TABLE, [adresse('p1', 't')]: adresse('b1', 't') }],
  ])('ne calcule rien sur une table ou un corpus ambigus : %s', (attendu, plus, table) => {
    const { erreurRedirections, ...fichiers } = plus as Record<string, Json> & { erreurRedirections?: string };
    const c = corpus(fichiers, table as Record<string, unknown>);
    const lot = calculerLot7(erreurRedirections === undefined ? c : { ...c, redirections: {}, erreurRedirections }, decisionsDe(FUSION));
    expect(lot.tableInvalide).toEqual([attendu]);
    expect([lot.sources, lot.changements, lot.dejaAppliquees, lot.perimees]).toEqual([[], [], [], []]);
  });

  it('une décision dont l’effet est déjà là est « déjà appliquée », y compris après une fusion de la fiche gardée ; sinon, périmée', () => {
    const apres = corpus({ 'items/s/p1.json': undefined, 'mentions/s/ubm-1.json': mention('ubm-1', 'g1', 'discarded') }, { [adresse('p1')]: adresse('g1') });
    const lot = calculerLot7(apres, decisionsDe([...FUSION, { oeuvre: 'zz', decision: 'fusionner', vers: 'g1' }, { oeuvre: 'b1', decision: 'fusionner', vers: 'g1' }]));
    expect([lot.sources, lot.changements]).toEqual([[], []]);
    expect(lot.dejaAppliquees).toEqual(['p1']);
    expect(lot.perimees).toEqual(['b1', 'zz']);
    // Puis g1 fusionnée dans b1 par un autre outil : la table mène p1 et g1 à b1.
    const plusTard = corpus({ 'items/s/p1.json': undefined, 'items/s/g1.json': undefined }, { [adresse('g1')]: adresse('b1'), [adresse('p1')]: adresse('b1') });
    expect(calculerLot7(plusTard, decisionsDe(FUSION)).dejaAppliquees).toEqual(['p1']);
    expect(calculerLot7(plusTard, decisionsDe([{ oeuvre: 'p1', decision: 'fusionner', vers: 'b2' }])).perimees).toEqual(['p1']);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));
/** La forme où le registre écrit la table (`redirections_oeuvres.ecrire`). */
const FORME_REGISTRE = { indentation: '  ', finDeLigne: EOL === '\r\n' ? '\r\n' : '\n', finale: true };

function surDisque(entites: Json[], plus: Record<string, Json> = {}, formeTable = FORME_REGISTRE): { contenu: string; sortie: string; fichier: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot7-'));
  racines.push(racine);
  const ecrire = (chemin: string, d: unknown, forme = { indentation: '  ', finDeLigne: '\r\n', finale: true }) => {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(d, forme));
  };
  for (const [chemin, d] of Object.entries({ ...FICHIERS, ...plus })) ecrire(chemin, d);
  ecrire('redirections-oeuvres.json', TABLE, formeTable);
  const fichier = join(racine, 'decisions.json');
  writeFileSync(fichier, JSON.stringify({ lot: 7, decidePar: 'editeur', le: '2026-11-10', decisions: ['L7 A'], entites }));
  return { contenu: join(racine, 'content'), sortie: join(racine, 'sortie'), fichier };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '7', '--sortie', sortie, ...args], { encoding: 'utf8' });
const sansPython = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '7', '--sortie', sortie, ...args], { encoding: 'utf8', env: { ...process.env, RECO_PYTHON: 'python-introuvable-lot7' } });

describe('scripts/lot-valeurs.ts --lot 7', () => {
  it('exige --decisions pour --apply ; refuse sans décision ; avec elle, écrit les valeurs, fusionne par le registre, et le rejeu ne trouve plus rien', () => {
    // La fiche gardée comme 73833582 dans la V1 : clés rangées, sans autre nom.
    const { contenu, sortie, fichier } = surDisque(FUSION, { 'items/s/g1.json': { id: 'g1', schemaVersion: 1, title: 'Pauly', types: ['chaine'] } });
    const tableAvant = readFileSync(join(contenu, 'redirections-oeuvres.json'), 'utf8');
    const sim = lancer(contenu, sortie);
    expect(sim.status, sim.stderr).toBe(0);
    expect(sim.stdout).toContain('Redirections depuis une fiche vivante : 1 avant (p1), 1 après · sans décision : 1');
    expect(lancer(contenu, sortie, '--apply').status).toBe(2);
    const vide = join(sortie, '..', 'vide.json');
    writeFileSync(vide, JSON.stringify({ lot: 7, decidePar: 'editeur', le: '2026-11-10', entites: [] }));
    const refuse = lancer(contenu, sortie, '--apply', '--decisions', vide);
    expect(refuse.status).toBe(1);
    expect(refuse.stderr).toContain('redirection depuis une fiche vivante, sans décision : p1');
    expect(readFileSync(join(contenu, 'redirections-oeuvres.json'), 'utf8')).toBe(tableAvant);
    const app = lancer(contenu, sortie, '--apply', '--decisions', fichier);
    expect(app.status, app.stdout + app.stderr).toBe(0);
    expect(app.stdout).toContain('par le registre : 0 refus');
    expect(app.stdout).toContain('Pages qui changent : 0 (la différence de dist/ doit être vide) · adresse(s) redirigée(s) autrement : 2');
    expect(app.stdout).toContain('1 fusion(s) par le registre sur 1 ; relus différents : 0 ; table relue différente : non ; rejeu : 0 changement(s), 0 source(s) vivante(s)');
    expect(existsSync(join(contenu, 'items/s/p1.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(contenu, 'redirections-oeuvres.json'), 'utf8'))).toEqual({ [adresse('ancien')]: adresse('g1'), [adresse('p1')]: adresse('g1') });
    const gardee = readFileSync(join(contenu, 'items/s/g1.json'), 'utf8');
    expect(gardee).toContain('\r\n');
    // Les clés de la fiche gardée étaient rangées par ordre alphabétique : le nom neuf prend sa place parmi elles.
    expect(Object.keys(JSON.parse(gardee))).toEqual(['aliases', 'id', 'schemaVersion', 'title', 'types']);
    expect(JSON.parse(gardee).aliases).toEqual(['Chaîne Pauly']);
    expect(JSON.parse(readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8')).itemId).toBe('g1');
    const arbitrage = JSON.parse(readFileSync(join(sortie, 'lot7-arbitrage.json'), 'utf8'));
    expect(arbitrage.changements).toHaveLength(5);
    expect(arbitrage.decisions).toEqual(['02 § 7.4', 'R-ID-5', 'R-ID-8', 'ADR 0053', 'L7 A', 'decisions.json']);
    expect([arbitrage.decidePar, arbitrage.le]).toEqual(['editeur', '2026-11-10']);
    expect(readFileSync(join(sortie, 'lot7-decisions.json'), 'utf8')).toBe(readFileSync(fichier, 'utf8'));
    const rejeu = lancer(contenu, sortie, '--apply', '--decisions', fichier);
    expect(rejeu.status, rejeu.stderr).toBe(0);
    expect(rejeu.stdout).toContain('Lot 7 (application) : 0 changement(s)');
    expect(rejeu.stdout).toContain('déjà appliquées : 1');
  }, 60_000);

  it.each([
    ['une fusion qui ne s’applique pas', [{ oeuvre: 'p1', decision: 'fusionner', vers: 'absente' }], FORME_REGISTRE, 'fusion refusée : p1 → absente : la fiche gardée n’existe pas'],
    ['une table que le registre réécrirait toute', FUSION, { ...FORME_REGISTRE, indentation: '    ' }, 'redirections-oeuvres.json n’est pas dans la forme où le registre l’écrit'],
    ['une fusion quand le registre ne se lance pas', FUSION, FORME_REGISTRE, 'simulation par le registre impossible : python-introuvable-lot7 ne se lance pas'],
  ])('refuse %s, sans rien écrire', (cas, entites, forme, attendu) => {
    const { contenu, sortie, fichier } = surDisque(entites, {}, forme);
    const r = (cas.includes('registre ne se lance') ? sansPython : lancer)(contenu, sortie, '--apply', '--decisions', fichier);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(attendu);
    expect(existsSync(join(contenu, 'items/s/p1.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(contenu, 'mentions/s/ubm-1.json'), 'utf8')).itemId).toBe('p1');
    expect(existsSync(join(sortie, 'lot7-decisions.json'))).toBe(false);
  });
});

// --- La décision réelle ------------------------------------------------------------------

const DECISIONS_REELLES = fileURLToPath(new URL('../../../_shared/docs/reco-v2/arbitrages/lot7-decisions-2026-11-10.json', import.meta.url));
// L7-1 A (10/11) : 8b112235 « Chaîne Christophe Pauly » redirigeait vers Balade Mentale (6426d70c),
// alors que la transcription de S5-E27 cite deux chaînes.
const DECISION_L7 = [{ oeuvre: '8b112235', decision: 'fusionner', vers: '73833582' }];

describe('la décision du lot 7, telle que le fichier d’arbitrage la porte', () => {
  it.runIf(existsSync(DECISIONS_REELLES))('le fichier d’arbitrage dit la même chose que la décision recopiée', () => {
    const lues = lireDecisionsLot7(readFileSync(DECISIONS_REELLES, 'utf8'));
    expect(lues.problemes).toEqual([]);
    expect([...lues.decisions]).toEqual(DECISION_L7.map((d) => [d.oeuvre, d.vers]));
  });
});
