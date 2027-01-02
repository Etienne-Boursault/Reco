/**
 * Les fichiers du conflit et des défauts (PR-07b-8, tranches 8.1 et 8.2, 23/11 ; PR07b-D19, D36, D40 ; plan § 1.8 et
 * T-FICHIERS § 3.16) : CONFLIT-E1, CONFLIT-REFUS, CONFLIT-LIEN, CONFLIT-I, CONFLIT-E2, les fonctions de `fichiersConflit.ts`
 * jouées directement, et FICHIERS-T, la totalité de X1 à X11, les deux fichiers lus après chaque sortie. Les attendus sont
 * écrits à la main (F6).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { lever } from '../../src/publieur/blocages.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import type { Verdict } from '../../src/publieur/conflit.ts';
import { blocagePresent, effacerBlocage, ErreurDossier } from '../../src/publieur/dossier.ts';
import { ecrireConflit, ecrireDefauts, effacerConflit, effacerDefauts, noterFichiers } from '../../src/publieur/fichiersConflit.ts';
import type { EcrivainDeTravail } from '../../src/publieur/recuperer.ts';
import { valeursDuConflit } from '../../src/publieur/recuperer.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import { iso, L, lot, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { episodeL, lienL, lignes } from '../catalog/lignesFixture.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, envoiDeVenus, siteDuJournal, travailDe, verifierSur } from './aidesRecuperer.ts';
import type { LigneDuJournal, TravailDeTest } from './aidesRecuperer.ts';
import { portsDeTest } from './portsDeTest.ts';

const POSTE = { approbation: { methode: 'poste' } };
const BLOCAGE = 'BLOQUE-RECUPERATION';
const avecTitre = (titre: string): Lignes => lignes({ episodes: lignes().episodes.map((e) => (e.guid === 'e1' ? episodeL('e1', { title: titre }) : e)) });
const ligneDuPoste = (): LigneDuJournal => enLigne(lot(L(0), avecTitre('Du poste'), point(41, L(0)), [], POSTE));
const sansApprobation = (): LigneDuJournal => enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: false }));
const CONFLIT_42 = '{"entites":[{"champs":[{"avant":"Épisode e1","champ":"title","publiee":"Du poste","venus":"De venus"}],"cle":"e1","ligne":"C2","table":"episodes"}],"numero":42,"v":1}\n';

const imports = (d: string): string[] => (existsSync(join(d, 'imports')) ? readdirSync(join(d, 'imports')).sort() : []);
const lu = (d: string, nom: string): string => readFileSync(join(d, 'imports', nom), 'utf8');
const motif = (d: string): string => (JSON.parse(readFileSync(join(d, BLOCAGE), 'utf8')) as { motif: string }).motif;
function deposer(d: string, ...noms: string[]): void {
  mkdirSync(join(d, 'imports'), { recursive: true });
  for (const n of noms) writeFileSync(join(d, 'imports', n), '{"ancien":true}\n');
}
async function lancer(d: string, publications: LigneDuJournal[], travail: TravailDeTest) {
  const ctx = contexteDe(d, siteDuJournal(() => publications), travail);
  return { r: await recuperer(ctx), vues: ctx.ports.vues };
}
/** Note, à l'étape « fichiers » (juste avant `poser`), ce que voit un arrêt à cet instant. */
function noterAvantPose(d: string, t: TravailDeTest): { imports: string[]; bloque: boolean }[] {
  const vu: { imports: string[]; bloque: boolean }[] = [];
  t.apres = (etape) => {
    if (etape === 'fichiers') vu.push({ imports: imports(d), bloque: existsSync(join(d, BLOCAGE)) });
  };
  return vu;
}

describe('fichiersConflit : le seul écrivain des deux fichiers (D40)', () => {
  const entites = [{ table: 'episodes' as const, cle: 'e1', ligne: 'I2' as const, raison: 'r' }];

  it('ecrireConflit : JSON canonique et LF, sous imports/<n>.conflit.json, le dossier créé', () => {
    const d = dossierAvecC();
    ecrireConflit(d, 42, entites);
    expect(lu(d, '42.conflit.json')).toBe('{"entites":[{"cle":"e1","ligne":"I2","raison":"r","table":"episodes"}],"numero":42,"v":1}\n');
  });

  it('ecrireConflit : hors de son schéma (aucune entité), il lève, nomme le fichier, n’écrit rien', () => {
    const d = dossierAvecC();
    expect(() => ecrireConflit(d, 42, [])).toThrow(new ErreurDossier('imports/42.conflit.json : hors de son schéma, non écrit'));
    expect(imports(d)).toEqual([]);
  });

  it('ecrireConflit : un échec du disque lève et nomme le fichier (F4)', () => {
    const d = dossierAvecC();
    writeFileSync(join(d, 'imports'), 'un fichier à la place du dossier');
    expect(() => ecrireConflit(d, 42, entites)).toThrow(/^imports\/42\.conflit\.json : l’écriture échoue \(E[A-Z]+\)$/);
  });

  it('effacerConflit : tous les *.conflit.json, ou tous sauf n ; ni le plan, ni les défauts, ni controle.json', () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json', '42.conflit.json', '42.json', 'controle.json', 'defauts.json');
    effacerConflit(d, 42);
    expect(imports(d)).toEqual(['42.conflit.json', '42.json', 'controle.json', 'defauts.json']);
    effacerConflit(d);
    expect(imports(d)).toEqual(['42.json', 'controle.json', 'defauts.json']);
  });

  it('effacerConflit, effacerDefauts : un fichier ou un dossier absent ne fait rien, et aucun dossier n’est créé', () => {
    const d = dossierAvecC();
    effacerConflit(d);
    effacerDefauts(d);
    expect(existsSync(join(d, 'imports'))).toBe(false);
    deposer(d);
    effacerDefauts(d);
    expect(imports(d)).toEqual([]);
  });

  it('effacerConflit : un échec lève et nomme le fichier, que ce soit le dossier ou l’un des fichiers (F4)', () => {
    const d = dossierAvecC();
    mkdirSync(join(d, 'imports', '42.conflit.json'), { recursive: true });
    expect(() => effacerConflit(d)).toThrow(/^imports\/42\.conflit\.json : l’effacement échoue \(/);
    const f = dossierAvecC();
    writeFileSync(join(f, 'imports'), 'un fichier à la place du dossier');
    expect(() => effacerConflit(f)).toThrow(/^imports\/\*\.conflit\.json : la lecture du dossier échoue \(E[A-Z]+\)$/);
  });

  it('ecrireDefauts et effacerDefauts : { v: 1, defauts }, puis effacé ; aucune phrase : refusé ; un échec nomme le fichier', () => {
    const d = dossierAvecC();
    ecrireDefauts(d, ['episodes e1 : title', 'liens k : rang']);
    expect(lu(d, 'defauts.json')).toBe('{"defauts":["episodes e1 : title","liens k : rang"],"v":1}\n');
    effacerDefauts(d);
    expect(imports(d)).toEqual([]);
    expect(() => ecrireDefauts(d, [])).toThrow(new ErreurDossier('imports/defauts.json : hors de son schéma, non écrit'));
    mkdirSync(join(d, 'imports', 'defauts.json'));
    expect(() => effacerDefauts(d)).toThrow(/^imports\/defauts\.json : l’effacement échoue \(/);
  });

  it('FICHIERS-T, D40 : son seul import du publieur est dossier.ts, qui n’en importe aucun (pas de cycle)', () => {
    const relatifs = (f: string): string[] => [...readFileSync(join('src', 'publieur', f), 'utf8').matchAll(/from '(\.\/[^']+)'/g)].map((m) => m[1]);
    expect([relatifs('fichiersConflit.ts'), relatifs('dossier.ts')]).toEqual([['./dossier.ts'], []]);
  });
});

describe('valeursDuConflit (D19) : avant de L, publiée de A, venus de W, null quand la ligne manque', () => {
  it('C7 sans ligne dans L, C5d sans ligne dans A, I1 avec sa raison', () => {
    const e9 = (titre: string) => episodeL('e9', { title: titre });
    const a = lignes({ episodes: [e9('De A')] });
    const w = lignes({ episodes: [e9('De W')], liens: [lienL('a', 7, 'https://exemple.fr/1')] });
    const cleLien = lignes().liens[0].id as string;
    const conflits: Verdict[] = [
      { table: 'episodes', cle: 'e9', ligne: 'C7', quoi: 'conflit', champs: ['title'] },
      { table: 'liens', cle: cleLien, ligne: 'C5d', quoi: 'conflit', champs: ['rang'] },
    ];
    const impossibles: Verdict[] = [{ table: 'oeuvres', cle: 'a', ligne: 'I1', quoi: 'impossible', raison: 'non touchée' }];
    expect(valeursDuConflit({ verdicts: [], conflits, impossibles }, lignes(), lignes({ ...a, liens: [] }), w)).toEqual([
      { table: 'episodes', cle: 'e9', ligne: 'C7', champs: [{ champ: 'title', avant: null, publiee: 'De A', venus: 'De W' }] },
      { table: 'liens', cle: cleLien, ligne: 'C5d', champs: [{ champ: 'rang', avant: 0, publiee: null, venus: 7 }] },
      { table: 'oeuvres', cle: 'a', ligne: 'I1', raison: 'non touchée' },
    ]);
  });
});

describe('X1 : un conflit ou un impossible, écrit avant le blocage', () => {
  it('CONFLIT-E1 : les trois valeurs, écrites avant la pose, les autres fichiers effacés ; corrigé et levé, le plan écrit l’efface avant l’écrivain (X3)', async () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json', 'defauts.json');
    const t = travailDe(d, { W: avecTitre('De venus') });
    const vu = noterAvantPose(d, t);
    const ligne = ligneDuPoste();
    const { r, vues } = await lancer(d, [ligne], t);
    expect(lu(d, '42.conflit.json')).toBe(CONFLIT_42);
    expect(vu).toEqual([{ imports: ['42.conflit.json'], bloque: false }]);
    expect([r.issue, existsSync(join(d, BLOCAGE)), t.appels]).toEqual(['bloque', true, []]);
    expect(vues).toEqual(['import : recuperer : la publication n° 42 (J3, du poste ; un lot) : conflit avec les données de travail : episodes e1 (C2) : title : BLOQUE-RECUPERATION posé ; rien n’est écrit dans les données de travail ; le détail est dans imports/42.conflit.json']);

    // Levé à la main : l'effacement vu ici est celui de X3, pas celui de `lever` (X9, tranche 8.2).
    effacerBlocage(d, BLOCAGE);
    const W = L(0);
    const vuParEcrivain: boolean[] = [];
    const ecrivain: EcrivainDeTravail = { ...ecrivainSur(W), ecrire: (p) => (vuParEcrivain.push(existsSync(join(d, 'imports', '42.conflit.json'))), ecrivainSur(W).ecrire(p)) };
    await lancer(d, [ligne], travailDe(d, { W, ecrivain }));
    expect([vuParEcrivain, imports(d).filter((n) => n.endsWith('.conflit.json')), lirePublications(d).at(-1)?.importee]).toEqual([[false], [], true]);
  });

  it('CONFLIT-LIEN : un lien modifié sur venus et retiré par le poste (C5d) : publiee à null', async () => {
    const d = dossierAvecC();
    const [garde, retire] = lignes().liens;
    const W = lignes({ liens: [garde, lienL('a', 5, 'https://exemple.fr/2')] });
    await lancer(d, [enLigne(lot(L(0), lignes({ liens: [garde] }), point(41, L(0)), [], POSTE))], travailDe(d, { W }));
    expect(JSON.parse(lu(d, '42.conflit.json'))).toEqual({ v: 1, numero: 42, entites: [{ table: 'liens', cle: retire.id, ligne: 'C5d', champs: [{ champ: 'label', avant: 'L1', publiee: null, venus: 'L5' }, { champ: 'rang', avant: 1, publiee: null, venus: 5 }] }] });
  });

  it('CONFLIT-I : un impossible (I2) : sa ligne et sa raison, sans valeurs', async () => {
    const d = dossierAvecC();
    await lancer(d, [ligneDuPoste()], travailDe(d, { W: avecTitre('De venus'), donnees: [] }));
    expect(JSON.parse(lu(d, '42.conflit.json'))).toEqual({ v: 1, numero: 42, entites: [{ table: 'episodes', cle: 'e1', ligne: 'I2', raison: 'episodes e1 : dans la projection W, absente des données de travail' }] });
  });

  it('F17, K4 : l’écriture cassée juste avant la pose : le blocage est posé quand même, le motif dit « conflit non écrit », aucun ancien fichier ne reste lisible', async () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json', 'defauts.json');
    mkdirSync(join(d, 'imports', '42.conflit.json'));
    const t = travailDe(d, { W: avecTitre('De venus') });
    const vu = noterAvantPose(d, t);
    const { r, vues } = await lancer(d, [ligneDuPoste()], t);
    expect([r.issue, existsSync(join(d, BLOCAGE)), vu.map((v) => v.bloque), imports(d)]).toEqual(['bloque', true, [false], ['42.conflit.json']]);
    expect(motif(d)).toMatch(/BLOQUE-RECUPERATION posé ; rien n’est écrit dans les données de travail ; conflit non écrit : imports\/42\.conflit\.json : l’écriture échoue \(E[A-Z]+\)/);
    expect(motif(d)).not.toContain('le détail est dans');
    expect(vues[0]).toContain('conflit non écrit');
  });
});

describe('X2 : un blocage sans valeurs efface tout, avant la pose', () => {
  it('une publication inexplicable (J1) : tout effacé avant la pose ; une panne de l’effacement ne retient pas le blocage', async () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json', 'defauts.json', '41.json');
    const t = travailDe(d);
    const vu = noterAvantPose(d, t);
    const { r } = await lancer(d, [sansApprobation()], t);
    expect([r.issue, vu, imports(d)]).toEqual(['bloque', [{ imports: ['41.json'], bloque: false }], ['41.json']]);

    const panne = dossierAvecC();
    writeFileSync(join(panne, 'imports'), 'un fichier à la place du dossier');
    const fin = await lancer(panne, [sansApprobation()], travailDe(panne));
    expect([fin.r.issue, existsSync(join(panne, BLOCAGE))]).toEqual(['bloque', true]);
    expect(motif(panne)).toMatch(/aucune action ; ancien fichier non effacé : imports\/\*\.conflit\.json : la lecture du dossier échoue \(E[A-Z]+\)/);
  });

  it('sans le crochet `apres` (comme la commande réelle) : tout est effacé et le blocage posé', async () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json');
    const t = travailDe(d);
    delete t.apres;
    const { r } = await lancer(d, [sansApprobation()], t);
    expect([r.issue, imports(d)]).toEqual(['bloque', []]);
  });

  it('sous la vérification (V3) : la pose nouvelle efface tout (l’invariant de T-FICHIERS)', async () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json', 'defauts.json');
    await verifierSur(d, [sansApprobation()], [42, L(1)]);
    expect([existsSync(join(d, BLOCAGE)), imports(d)]).toEqual([true, []]);
  });

  it('X7 : sous la vérification, un blocage déjà posé garde le fichier qui le décrit', async () => {
    const d = dossierAvecC();
    await verifierSur(d, [sansApprobation()], [42, L(1)]);
    deposer(d, '42.conflit.json');
    await verifierSur(d, [sansApprobation()], [42, L(1)]);
    expect([existsSync(join(d, BLOCAGE)), imports(d)]).toEqual([true, ['42.conflit.json']]);
  });
});

describe('X3, X4, X7 : le plan efface, l’écrivain qui refuse ne montre pas l’ancien conflit', () => {
  it('CONFLIT-REFUS : un conflit, levé ; le plan écrit, l’écrivain refuse : le motif dit le refus, plus aucun fichier', async () => {
    const d = dossierAvecC();
    const ligne = ligneDuPoste();
    await lancer(d, [ligne], travailDe(d, { W: avecTitre('De venus') }));
    deposer(d, 'defauts.json');
    effacerBlocage(d, BLOCAGE);
    const t = travailDe(d);
    const { r } = await lancer(d, [ligne], t);
    expect([r.issue, t.appels, imports(d)]).toEqual(['bloque', ['ecrire 42'], ['42.json']]);
    expect(motif(d)).toContain('écriture des données de travail non livrée');
    expect(motif(d)).not.toContain('De venus');
    expect(motif(d)).not.toContain('conflit');
  });

  it('X3 repris : un arrêt juste après le plan laisse le fichier ; la reprise l’efface avant l’écrivain', async () => {
    const d = dossierAvecC();
    deposer(d, '42.conflit.json');
    const ligne = ligneDuPoste();
    await expect(lancer(d, [ligne], travailDe(d, { couper: 'plan' }))).rejects.toThrow('coupé après plan');
    expect(imports(d)).toEqual(['42.conflit.json', '42.json']);
    const t = travailDe(d);
    await lancer(d, [ligne], t);
    expect([t.appels, imports(d)]).toEqual([['ecrire 42'], ['42.json']]);
  });

  it('F17, X3 : l’effacement qui échoue arrête avant l’écrivain, en nommant le fichier ; aucun blocage', async () => {
    const d = dossierAvecC();
    mkdirSync(join(d, 'imports', '42.conflit.json'), { recursive: true });
    const t = travailDe(d);
    await expect(lancer(d, [ligneDuPoste()], t)).rejects.toThrow(/imports\/42\.conflit\.json : l’effacement échoue/);
    expect([t.appels, existsSync(join(d, BLOCAGE))]).toEqual([[], false]);
  });

  it('X7 : sous BLOQUE-RECUPERATION, recuperer ne touche à aucun des deux fichiers', async () => {
    const d = dossierAvecC();
    await lancer(d, [ligneDuPoste()], travailDe(d, { W: avecTitre('De venus') }));
    deposer(d, 'defauts.json');
    const { r } = await lancer(d, [ligneDuPoste()], travailDe(d));
    expect([r.issue, imports(d), lu(d, '42.conflit.json')]).toEqual(['sous-blocage', ['42.conflit.json', 'defauts.json'], CONFLIT_42]);
  });
});

const ATTENTE = 'RECUPERATION-EN-ATTENTE';
const ANCIENS = ['40.conflit.json', 'defauts.json'];
const INCHANGES = { '40.conflit.json': 'ancien', 'defauts.json': 'ancien' };
const DEFAUTS_E1 = '{"defauts":["episodes e1 : title"],"v":1}\n';
/** Les deux fichiers, et si chacun est l'ancien déposé par le test ou un fichier neuf. */
const deux = (d: string): Record<string, string> => Object.fromEntries(imports(d).filter((n) => n === 'defauts.json' || n.endsWith('.conflit.json')).map((n) => [n, lu(d, n) === '{"ancien":true}\n' ? 'ancien' : 'neuf']));
const issue = async (d: string, publications: LigneDuJournal[], t: TravailDeTest = travailDe(d)): Promise<string | undefined> => (await lancer(d, publications, t)).r.issue;

/** R6 joué une fois (l'écrivain oublie le titre), les blocages `retires` levés à la main, puis les anciens fichiers déposés : le `recuperer` suivant refait le seul contrôle. */
async function apresR6(d: string, approbation: unknown = POSTE, retires: string[] = [BLOCAGE]): Promise<{ ligne: LigneDuJournal; W: Lignes }> {
  const W = L(0);
  const ligne = enLigne(lot(L(0), avecTitre('Du poste'), point(41, L(0)), [], approbation as typeof POSTE));
  await lancer(d, [ligne], travailDe(d, { W, ecrivain: ecrivainSur(W, { oublier: 'title' }) }));
  for (const nom of retires) effacerBlocage(d, nom);
  deposer(d, ...ANCIENS);
  return { ligne, W };
}
const corriger = (W: Lignes): void => void (W.episodes[0] = episodeL('e1', { title: 'Du poste' }));
/** Le `recuperer` qui suit `apresR6` : le contrôle se refait, sur `W` corrigée ou non. */
async function refaireControle(d: string, corrige: boolean): Promise<string | undefined> {
  const { ligne, W } = await apresR6(d);
  if (corrige) corriger(W);
  return issue(d, [ligne], travailDe(d, { W }));
}
/** Un dossier à la place de `defauts.json` : ni son écriture ni son effacement ne passent. */
const casserDefauts = (d: string): void => {
  rmSync(join(d, 'imports', 'defauts.json'), { force: true });
  mkdirSync(join(d, 'imports', 'defauts.json'), { recursive: true });
};
/** Pose `nom` (sauf `pose: false`), dépose les anciens fichiers, et lance `lever` ; rend `fait`. */
function leve(d: string, nom: string, o: { signaler?: () => boolean; pose?: boolean } = {}): boolean {
  deposer(d, ...ANCIENS);
  if (o.pose !== false) writeFileSync(join(d, nom), '{}\n');
  return lever(d, nom, o.signaler === undefined ? portsDeTest().alertes : { signaler: o.signaler }).fait;
}

describe('CONFLIT-E2 et X6 : un contrôle en défaut après un conflit', () => {
  it('CONFLIT-E2 : defauts.json porte chaque phrase de controleFinal, plus aucun conflit, les blocages posés', async () => {
    const d = dossierAvecC();
    const { ligne, W } = await apresR6(d);
    const { r } = await lancer(d, [ligne], travailDe(d, { W }));
    expect([r.issue, lu(d, 'defauts.json'), deux(d), blocagePresent(d)]).toEqual(['bloque', DEFAUTS_E1, { 'defauts.json': 'neuf' }, [BLOCAGE, ATTENTE]]);
    expect(r.texte).not.toContain('non écrits');
  });

  // F17 : l'horloge casse la première pose ; les défauts doivent déjà être là, dans les deux ordres de pose (la J4 bis pose d'abord BLOQUE-APRES-RESTAURATION).
  it.each([['J3', POSTE], ['J4 bis', { approbation: { methode: 'ui' } }]])('F17, CONFLIT-E2 (%s) : écrits avant la première pose, l’ancien conflit déjà effacé', async (_nom, approbation) => {
    const d = dossierAvecC();
    const { ligne, W } = await apresR6(d, approbation, []);
    for (const b of blocagePresent(d)) effacerBlocage(d, b);
    const ctx = contexteDe(d, siteDuJournal(() => [ligne]), travailDe(d, { W }));
    ctx.horloge = () => Number.NaN;
    await expect(recuperer(ctx)).rejects.toThrow(/la pose des blocages échoue/);
    expect([lu(d, 'defauts.json'), deux(d), blocagePresent(d)]).toEqual([DEFAUTS_E1, { 'defauts.json': 'neuf' }, []]);
  });

  it('F17, K4 : l’écriture des défauts cassée : les blocages posés quand même, le motif et l’alerte disent « défauts non écrits », le conflit effacé', async () => {
    const d = dossierAvecC();
    const { ligne, W } = await apresR6(d);
    casserDefauts(d);
    const { r, vues } = await lancer(d, [ligne], travailDe(d, { W }));
    expect([r.issue, blocagePresent(d), imports(d).filter((n) => n.endsWith('.conflit.json'))]).toEqual(['bloque', [BLOCAGE, ATTENTE], []]);
    for (const dit of [motif(d), vues[0], r.texte]) expect(dit).toMatch(/défauts non écrits : imports\/defauts\.json : l’écriture échoue \(/);
  });

  it('F8 : la pose et l’écriture des défauts en panne : l’arrêt dit les deux', async () => {
    const d = dossierAvecC();
    const { ligne, W } = await apresR6(d);
    effacerBlocage(d, ATTENTE);
    casserDefauts(d);
    const ctx = contexteDe(d, siteDuJournal(() => [ligne]), travailDe(d, { W }));
    ctx.horloge = () => Number.NaN;
    await expect(recuperer(ctx)).rejects.toThrow(/la pose des blocages échoue .*défauts non écrits : imports\/defauts\.json/);
  });

  it('noterFichiers : des défauts refusés par leur schéma ne laissent pas l’ancien fichier, et le texte le dit', () => {
    const d = dossierAvecC();
    deposer(d, ...ANCIENS);
    expect(noterFichiers(d, { defauts: [] })).toBe(' ; défauts non écrits : imports/defauts.json : hors de son schéma, non écrit');
    expect(deux(d)).toEqual({});
  });
});

/** FICHIERS-T (D40) : une ligne par sortie de T-FICHIERS ; chacune part de deux anciens fichiers et dit ce qu'il en reste. */
interface LigneX { x: string; nom: string; sortie: unknown; reste: Record<string, string>; jouer: (d: string) => unknown }
const refus = (): boolean => false;
const LIGNES_X: LigneX[] = [
  { x: 'X1', nom: 'un conflit', sortie: 'bloque', reste: { '42.conflit.json': 'neuf' }, jouer: (d) => (deposer(d, ...ANCIENS), issue(d, [ligneDuPoste()], travailDe(d, { W: avecTitre('De venus') }))) },
  { x: 'X2', nom: 'une publication inexplicable', sortie: 'bloque', reste: {}, jouer: (d) => (deposer(d, ...ANCIENS), issue(d, [sansApprobation()])) },
  {
    x: 'X2', nom: 'importer sans valeurs (journal local en désaccord)', sortie: 'bloque', reste: {},
    jouer: async (d) => {
      deposer(d, ...ANCIENS);
      writeFileSync(join(d, 'evenements-episodes.jsonl'), `{"guid":"e4","le":"${iso(T0)}","motif":"doublon","type":"retirerEpisode"}\n`);
      const i = await issue(d, [enLigne(lotBrut(L(0), L(0), point(41, L(0)), [{ rang: 0, type: 'retirerEpisode', guid: 'e5' }], { approbation: { methode: 'ui' } }))]);
      expect(motif(d)).toContain('en désaccord');
      return i;
    },
  },
  { x: 'X3', nom: 'le plan écrit (arrêt juste après l’écrivain)', sortie: 'coupé après champs', reste: {}, jouer: (d) => (deposer(d, ...ANCIENS), lancer(d, [ligneDuPoste()], travailDe(d, { ecrivain: ecrivainSur(L(0)), couper: 'champs' })).catch((e: Error) => e.message)) },
  { x: 'X4', nom: 'l’écrivain refuse', sortie: 'bloque', reste: {}, jouer: (d) => (deposer(d, ...ANCIENS), issue(d, [enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE))])) },
  { x: 'X5', nom: 'R4 sans blocage', sortie: 'rien', reste: {}, jouer: (d) => (deposer(d, ...ANCIENS), issue(d, [])) },
  { x: 'X5', nom: 'R4, RECUPERATION-EN-ATTENTE levé', sortie: 'rien', reste: {}, jouer: (d) => (deposer(d, ...ANCIENS), writeFileSync(join(d, ATTENTE), '{}\n'), issue(d, [])) },
  { x: 'X5', nom: 'R5, le contrôle passe', sortie: 'conclu', reste: {}, jouer: (d) => refaireControle(d, true) },
  { x: 'X6', nom: 'R6, le contrôle en défaut', sortie: 'bloque', reste: { 'defauts.json': 'neuf' }, jouer: (d) => refaireControle(d, false) },
  {
    x: 'X7', nom: 'attend-tour', sortie: 'attend-tour', reste: INCHANGES,
    // Déposés pendant l'écrivain, après l'effacement de X3 : seule la sortie elle-même est jugée.
    jouer: (d) => issue(d, [ligneDuPoste()], travailDe(d, { ecrivain: { ecrire: () => (deposer(d, ...ANCIENS), { fait: false, attendre: true, texte: 'verrou' }), identifiants: () => ({ fait: true, texte: 'rejoués' }) } })),
  },
  {
    x: 'X7', nom: 'attend-envoi', sortie: 'attend-envoi', reste: INCHANGES,
    jouer: (d) => {
      const e = envoiDeVenus(d, lot(L(0), L(1), point(41, L(0))), L(1), { lieu: 'faits' });
      envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
      deposer(d, ...ANCIENS);
      return issue(d, [e.ligne]);
    },
  },
  { x: 'X7', nom: 'sous-blocage', sortie: 'sous-blocage', reste: INCHANGES, jouer: (d) => (deposer(d, ...ANCIENS), writeFileSync(join(d, BLOCAGE), '{}\n'), issue(d, [ligneDuPoste()])) },
  { x: 'X7', nom: 'sans-reponse', sortie: 'sans-reponse', reste: INCHANGES, jouer: async (d) => (deposer(d, ...ANCIENS), (await recuperer(contexteDe(d, siteDuJournal(() => [], { conduite: 'reessayer', code: 'base', cause: 'base' })))).issue) },
  {
    x: 'X7', nom: 'refus (un plan importé disparu : arrêt nommé)', sortie: true, reste: INCHANGES,
    jouer: async (d) => {
      const { ligne, W } = await apresR6(d);
      rmSync(join(d, 'imports', '42.json'));
      return lancer(d, [ligne], travailDe(d, { W })).catch((e: unknown) => e instanceof ErreurDossier && e.message.includes('imports/42.json : absent'));
    },
  },
  { x: 'X7', nom: 'une sortie de verifier', sortie: true, reste: INCHANGES, jouer: async (d) => (deposer(d, ...ANCIENS), (await verifierSur(d, [], [41, L(0)])).r.fait) },
  { x: 'X8', nom: 'L7 : BLOQUE-RECUPERATION, alerte non écrite', sortie: false, reste: INCHANGES, jouer: (d) => leve(d, BLOCAGE, { signaler: refus }) },
  { x: 'X8', nom: 'L7 : RECUPERATION-EN-ATTENTE, alerte non écrite', sortie: false, reste: INCHANGES, jouer: (d) => leve(d, ATTENTE, { signaler: refus }) },
  { x: 'X8', nom: 'un blocage qui n’est pas posé', sortie: false, reste: INCHANGES, jouer: (d) => leve(d, BLOCAGE, { pose: false }) },
  { x: 'X8', nom: 'L7 : un dossier à la place du blocage', sortie: false, reste: INCHANGES, jouer: (d) => (mkdirSync(join(d, BLOCAGE)), leve(d, BLOCAGE, { pose: false })) },
  { x: 'X9', nom: 'lever BLOQUE-RECUPERATION', sortie: true, reste: {}, jouer: (d) => leve(d, BLOCAGE) },
  { x: 'X10', nom: 'lever RECUPERATION-EN-ATTENTE', sortie: true, reste: { '40.conflit.json': 'ancien' }, jouer: (d) => leve(d, ATTENTE) },
  { x: 'X11', nom: 'lever un autre blocage', sortie: true, reste: INCHANGES, jouer: (d) => leve(d, 'BLOQUE-REMISE-INCERTAINE') },
];

describe('FICHIERS-T (D40) : la totalité de T-FICHIERS, les deux fichiers lus après chaque sortie', () => {
  it('la table couvre X1 à X11, sans en sauter', () => {
    expect([...new Set(LIGNES_X.map((l) => l.x))]).toEqual(['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9', 'X10', 'X11']);
  });

  it.each(LIGNES_X.map((l) => [l.x, l.nom, l] as const))('%s, %s', async (_x, _nom, l) => {
    const d = dossierAvecC();
    expect(await l.jouer(d)).toEqual(l.sortie);
    expect(deux(d)).toEqual(l.reste);
  });
});

describe('X5, X9, X10 : l’ordre des étapes, et une panne entre deux', () => {
  it('X5, R4 : l’effacement en panne ne change pas l’issue, et le texte le dit (F8)', async () => {
    const d = dossierAvecC();
    deposer(d);
    casserDefauts(d);
    writeFileSync(join(d, ATTENTE), '{}\n');
    const { r } = await lancer(d, [], travailDe(d));
    expect([r.issue, blocagePresent(d)]).toEqual(['rien', []]);
    expect(r.texte).toMatch(/RECUPERATION-EN-ATTENTE levé ; ancien fichier non effacé : imports\/defauts\.json : l’effacement échoue \(/);
  });

  it('X5, R5 : une alerte qui ne s’écrit pas laisse les fichiers (jusqua n’a pas avancé) ; l’effacement en panne, après jusqua et la levée, le dit', async () => {
    const d = dossierAvecC();
    const { ligne, W } = await apresR6(d);
    corriger(W);
    const ctx = contexteDe(d, siteDuJournal(() => [ligne]), travailDe(d, { W }));
    ctx.ports.alertes = { signaler: refus };
    await recuperer(ctx);
    expect([deux(d), blocagePresent(d), existsSync(join(d, 'imports', 'controle.json'))]).toEqual([INCHANGES, [ATTENTE], false]);

    casserDefauts(d);
    const { r } = await lancer(d, [ligne], travailDe(d, { W }));
    expect([r.issue, blocagePresent(d), lu(d, 'controle.json')]).toEqual(['conclu', [], '{"jusqua":42,"v":1}\n']);
    expect(r.texte).toMatch(/RECUPERATION-EN-ATTENTE levé ; ancien fichier non effacé : imports\/defauts\.json : l’effacement échoue \(/);
  });

  it('X9 : le blocage effacé avant ses fichiers ; leur effacement en panne ne le repose pas, et le texte le dit (F8)', () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json');
    casserDefauts(d);
    writeFileSync(join(d, BLOCAGE), '{}\n');
    const r = lever(d, BLOCAGE, portsDeTest().alertes);
    expect([r.fait, blocagePresent(d)]).toEqual([true, []]);
    expect(r.texte).toMatch(/^BLOQUE-RECUPERATION levé ; ancien fichier non effacé : imports\/defauts\.json : l’effacement échoue \(/);
    expect(existsSync(join(d, 'imports', '40.conflit.json'))).toBe(false);
  });

  it('X9 : un effacement du blocage en panne laisse les deux fichiers (le blocage les montre encore)', () => {
    const d = dossierAvecC();
    deposer(d, ...ANCIENS);
    writeFileSync(join(d, BLOCAGE), '{}\n');
    const p = portsDeTest();
    const r = lever(d, BLOCAGE, { signaler: (cause, texte) => (texte.endsWith('levé par toi') && (rmSync(join(d, BLOCAGE)), mkdirSync(join(d, BLOCAGE))), p.alertes.signaler(cause, texte)) });
    expect([r.fait, deux(d)]).toEqual([false, INCHANGES]);
  });

  it('X10 : jusqua avant les défauts : l’écriture de controle.json en panne après l’alerte garde defauts.json, et « accepter l’écart » reste possible', () => {
    const d = dossierAvecC();
    deposer(d, ...ANCIENS);
    writeFileSync(join(d, ATTENTE), '{}\n');
    const r = lever(d, ATTENTE, { signaler: (_c, texte) => (texte.includes('tenus pour contrôlés') && mkdirSync(join(d, 'imports', 'controle.json')), true) });
    expect([r.fait, blocagePresent(d), deux(d)]).toEqual([false, [ATTENTE], INCHANGES]);
    expect(r.texte).toContain('l’écriture de imports/controle.json échoue');
  });

  it('X10 : l’effacement de defauts.json en panne : le blocage reste, l’alerte est corrigée, le texte nomme ce qui échoue et ce qui est déjà fait (F8), le conflit reste ; le lever suivant finit', () => {
    const d = dossierAvecC();
    deposer(d, '40.conflit.json');
    casserDefauts(d);
    writeFileSync(join(d, ATTENTE), '{}\n');
    const p = portsDeTest();
    const r = lever(d, ATTENTE, p.alertes);
    expect([r.fait, blocagePresent(d), lu(d, 'controle.json'), lu(d, '40.conflit.json')]).toEqual([false, [ATTENTE], '{"jusqua":41,"v":1}\n', '{"ancien":true}\n']);
    expect(r.texte).toMatch(/^RECUPERATION-EN-ATTENTE reste posé : l’effacement de imports\/defauts\.json échoue \(.+\), après l’alerte « levé par toi », que suit sa correction ; les imports jusqu’au n° 41 sont déjà tenus pour contrôlés ; réparer imports, puis relancer lever$/);
    expect(r.texte).not.toContain('undefined');
    expect(p.vues[1]).toMatch(/^leve : RECUPERATION-EN-ATTENTE n’est pas levé : l’effacement de imports\/defauts\.json échoue/);

    rmSync(join(d, 'imports', 'defauts.json'), { recursive: true });
    expect(lever(d, ATTENTE, p.alertes).fait).toBe(true);
    expect(blocagePresent(d)).toEqual([]);
  });
});
