/**
 * La vérification d'une copie en lecture seule, `scripts/verifier-copie.ts` (PR-SAUVEGARDE, S2 ; plan `pr-sauvegarde.md`
 * § 2 SAUV-D5 et SAUV-D6, § 5 VC-1 à VC-7 ; SV-Q2 B du 25/11 : une règle rouge est notée, ne refuse pas). Chaque copie est
 * bâtie ici à la manière de venus : les chemins de la racine sous un dossier, les exports écrits par le vrai constructeur
 * (`premiere`), les registres par leur écrivain. Les attendus sont écrits en dur (F6), sauf les empreintes, lues des
 * exports comme le font les tests voisins du constructeur.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { GARDEES, principal, REFUSEES, trier, verifierCopie } from '../../scripts/verifier-copie.ts';
import type { DependancesCopie } from '../../scripts/verifier-copie.ts';
import { REGLES_ANALYSER } from '../../src/lib/catalog/catalogue.ts';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import type { Morceaux } from './catalogueFixture.ts';
import { corpusFixture, dossierTemporaire, E1, E2, ecrireCorpus, episode, idYoutube, item, nettoyerDossiers, PNG, SIGNALEMENTS, SOURCE } from './catalogueFixture.ts';
import { arbre, avecE3, premiere, surDisque } from './constructeurOutil.ts';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../scripts/verifier-copie.ts', import.meta.url));
const LOT5 = JSON.stringify({ lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09', entites: [] });
const RETRAITS = '{"episodes":{},"jusqua":0,"source":"un","v":1}\n';
const VIDE = '0'.repeat(64);
/** Des épisodes qui ont une `imageUrl` : seuls eux font chercher une vignette (`vignettes-introuvables`). */
const AVEC_IMAGES: Morceaux = { episodes: [episode(E1, { imageUrl: 'https://img.example/e1.png' }), episode(E2, { imageUrl: 'https://img.example/e2.png' })] };

afterAll(nettoyerDossiers);

// La référence « de l'image » (ce dépôt) quand un test en pose une : la vraie va quitter Git (31/12/2026). Le mock ne
// répond que pour la racine de ce dépôt, celle que le script tire de son emplacement.
const imageDuDepot = vi.hoisted(() => ({ reference: '' }));
vi.mock('../../src/lib/catalog/reference.ts', async (original) => {
  const vrai = await original<typeof import('../../src/lib/catalog/reference.ts')>();
  const { resolve } = await import('node:path');
  const { fileURLToPath: chemin } = await import('node:url');
  const depot = resolve(chemin(new URL('../../', import.meta.url)));
  return { ...vrai, cheminReference: (r: string) => (imageDuDepot.reference && r === depot ? imageDuDepot.reference : vrai.cheminReference(r)) };
});

interface Copie { dir: string; exports: string[]; empreintes: string[] }
/** `reference` : le texte de la référence datée de la copie (vide par défaut) ; `null`, une copie d'avant, qui n'en a pas. */
/** `signalements` : le texte du fichier des créateurs signalés de la copie (celui des essais par défaut) ; `null`, une copie d'avant. */
interface Plan { morceaux?: Morceaux; vignette?: boolean; publications?: Morceaux[]; reference?: string | null; signalements?: string | null }

const reference = (...ecarts: object[]): string => JSON.stringify({ schemaVersion: 1, date: '2026-12-31', ecarts });
const referenceDe = (dir: string): string => join(dir, 'donnees-outils', 'divergences-connues.json');

/** Une copie : le corpus, ses vignettes, ses arbitrages, sa référence, l'état de la chaîne, les registres, et un export par publication. */
function copie(o: Plan = {}): Copie {
  const dir = join(dossierTemporaire(), 'copie');
  const publication = join(dir, 'publication');
  cpSync(ecrireCorpus(corpusFixture(o.morceaux)), join(dir, 'editorial'), { recursive: true });
  mkdirSync(join(dir, 'vignettes'), { recursive: true });
  if (o.vignette !== false) writeFileSync(join(dir, 'vignettes', `yt-${idYoutube(E1)}-mq.jpg`), PNG);
  mkdirSync(join(dir, 'arbitrages'));
  writeFileSync(join(dir, 'arbitrages', 'lot5-decisions-2026-11-09.json'), LOT5);
  mkdirSync(join(dir, 'donnees-outils'));
  if (o.reference !== null) writeFileSync(referenceDe(dir), o.reference ?? reference());
  if (o.signalements !== null) writeFileSync(join(dir, 'donnees-outils', 'creator-flags.json'), o.signalements ?? SIGNALEMENTS);
  mkdirSync(join(dir, 'output', 'pipeline'), { recursive: true });
  writeFileSync(join(dir, 'output', 'pipeline', `${SOURCE}.json`), '{"finalized":[]}\n');
  mkdirSync(join(publication, 'exports'), { recursive: true });
  writeFileSync(join(publication, 'retraits-episodes.json'), RETRAITS);
  const exports: string[] = [];
  const empreintes: string[] = [];
  (o.publications ?? [{}]).forEach((m, i) => {
    const s = surDisque(m);
    const source = premiere(s.racine, s.communes);
    const n = i + 1;
    const empreinte = lireExport(readFileSync(source)).empreinte as string;
    cpSync(source, join(publication, 'exports', `${n}.export.gz`));
    ajouterPublication(publication, {
      numero: n, type: 'lot', motif: 'publication', base: { numero: n - 1, empreinte: VIDE }, apres: { numero: n, empreinte },
      envoiId: `${'E'.repeat(20)}${n}A`, approbationId: `${'A'.repeat(20)}${n}A`, cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: '2026-11-19T09:00:00.000Z',
    });
    exports.push(join(publication, 'exports', `${n}.export.gz`));
    empreintes.push(empreinte);
  });
  return { dir, exports, empreintes };
}

interface Passage { code: number; out: string; err: string; etat: string }
/** Lance la commande dans le processus, l'état assemblé écrit hors de la copie. */
function lancer(args: (etat: string) => string[], dep: DependancesCopie = {}): Passage {
  const etat = join(dossierTemporaire(), 'etat.json');
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...m: unknown[]) => void out.push(m.join(' ')));
  const erreur = vi.spyOn(console, 'error').mockImplementation((...m: unknown[]) => void err.push(m.join(' ')));
  try {
    return { code: principal(args(etat), dep), out: out.join('\n'), err: err.join('\n'), etat };
  } finally {
    log.mockRestore();
    erreur.mockRestore();
  }
}
const verifier = (c: Copie, dep: DependancesCopie = {}): Passage & { verdict: Record<string, unknown> } => {
  const p = lancer((etat) => ['--copie', c.dir, '--source', SOURCE, '--etat', etat], dep);
  return { ...p, verdict: p.out.startsWith('{') ? (JSON.parse(p.out) as Record<string, unknown>) : {} };
};
/** Les octets de chaque fichier et la liste de tout ce qui existe sous `dir`, dossiers compris. */
const releve = (dir: string): { fichiers: Record<string, string>; noms: string[] } => ({
  fichiers: arbre(dir), noms: (readdirSync(dir, { recursive: true }) as string[]).sort(),
});
const exportDe = (c: Copie, n = 1): string => join(c.dir, 'publication', 'exports', `${n}.export.gz`);

describe('VC : la copie saine, et ce qui la rend abîmée', () => {
  it('VC-1 : une copie saine à deux publications : le numéro et l’empreinte de la dernière confirmée, code 0, une seule ligne JSON', () => {
    const c = copie({ publications: [{}, avecE3()] });
    expect(c.empreintes[1]).not.toBe(c.empreintes[0]);
    const r = verifier(c);
    expect(r.code).toBe(0);
    expect(r.out.split('\n')).toHaveLength(1);
    expect(r.verdict).toEqual({
      v: 1, statut: 'saine', numero: 2, empreinte: c.empreintes[1], gardes: [], refus: [],
      notes: ['[publieur] deja-publies.json absent : reconstruit depuis 2 exports (jusqu’au n° 2)'],
    });
    expect(readFileSync(r.etat, 'utf8')).toBe('{"dejaPublies":["ep-1","ep-2","ep-3"],"finalises":[],"retires":[]}\n');
  });

  it('VC-2 : un octet de l’export changé : refus qui nomme l’export ; un autre export valide, sous le même numéro : refus sur l’empreinte attendue', () => {
    const abime = copie();
    const octets = Buffer.from(readFileSync(exportDe(abime)));
    octets[octets.length - 5] ^= 0xff;
    writeFileSync(exportDe(abime), octets);
    const a = verifier(abime);
    expect([a.code, a.verdict.statut]).toEqual([1, 'abimee']);
    expect(a.verdict.refus).toEqual([{ regle: 'illisible', message: expect.stringMatching(/^1\.export\.gz /) }]);

    // Un cache `deja-publies.json` à jour dispense de relire l'export : seul `--attendu` le juge alors.
    const autre = copie({ publications: [avecE3()] });
    const c = copie();
    writeFileSync(join(c.dir, 'publication', 'deja-publies.json'), '{"guids":["ep-1","ep-2"],"jusqua":1,"source":"un","v":1}\n');
    cpSync(exportDe(autre), exportDe(c));
    const r = verifier(c);
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{ regle: 'attendu', message: `l’empreinte de l’export est ${autre.empreintes[0]}, et non ${c.empreintes[0]}` }]);
  });

  it('VC-3 : rien n’est écrit sous la copie, même en lecture seule : mêmes fichiers, mêmes octets, mêmes noms avant et après ; seul --etat est écrit', () => {
    const c = copie({ publications: [{}, avecE3()] });
    const dossiers = (readdirSync(c.dir, { recursive: true }) as string[]).map((n) => join(c.dir, n)).filter((p) => statSync(p).isDirectory());
    const fichiers = Object.keys(arbre(c.dir)).map((n) => join(c.dir, n));
    for (const f of fichiers) chmodSync(f, 0o444);
    for (const d of [...dossiers, c.dir]) chmodSync(d, 0o555);
    const avant = releve(c.dir);
    try {
      const r = verifier(c);
      expect([r.code, r.verdict.statut, r.verdict.refus]).toEqual([0, 'saine', []]);
      expect(readFileSync(r.etat, 'utf8')).toContain('"dejaPublies"');
      expect(releve(c.dir)).toEqual(avant);
    } finally {
      for (const d of [c.dir, ...dossiers]) chmodSync(d, 0o755);
      for (const f of fichiers) chmodSync(f, 0o644);
    }
  });

  it('VC-4 : aucune publication confirmée : numéro 0, empreinte nulle, et rien ne refuse faute d’export', () => {
    const c = copie({ publications: [] });
    const r = verifier(c);
    expect(r.code).toBe(0);
    expect(r.verdict).toEqual({
      v: 1, statut: 'saine', numero: 0, empreinte: null, gardes: [], refus: [],
      notes: ['[publieur] deja-publies.json absent : reconstruit depuis 0 exports (jusqu’au n° 0)'],
    });
  });

  it('VC-5 : ce sont les vignettes de la copie qui sont jugées, non celles du dépôt : présente, la copie est saine ; absente, elle est refusée', () => {
    const avec = verifier(copie({ morceaux: AVEC_IMAGES }));
    expect([avec.code, avec.verdict.statut, avec.verdict.refus]).toEqual([0, 'saine', []]);
    const sans = verifier(copie({ morceaux: AVEC_IMAGES, vignette: false }));
    expect([sans.code, sans.verdict.statut]).toEqual([1, 'abimee']);
    expect(sans.verdict.refus).toEqual([{ regle: 'vignettes-introuvables', cle: expect.stringMatching(/copie[\\/]vignettes$/), message: 'aucun des 2 épisodes publiés qui ont une imageUrl n’a de vignette dans ce dossier' }]);
  });
});

describe('VC-6 : le tri des bloquants (SAUV-D6, SV-Q2 B)', () => {
  it('une règle gardée est notée et ne refuse pas : copie gardée, code 0', () => {
    const r = verifier(copie({ morceaux: { items: [item('a'), item('b', { creator: 'Netflix' })] } }));
    expect(r.code).toBe(0);
    // L'écart d'`ecart-nouveau` (la valeur gelée diffère de la référence datée) est aussi une règle gardée.
    expect(r.verdict).toMatchObject({ statut: 'gardee', refus: [] });
    expect((r.verdict.gardes as { regle: string }[]).map((g) => g.regle)).toEqual(['ecart-nouveau', 'gel-en-attente']);
    expect(r.verdict.gardes).toContainEqual({
      regle: 'gel-en-attente', table: 'citations', cle: 'ubm-2', champ: 'creator',
      message: 'la carte garde une valeur de la reco en attente de décision (PR03-Q1) : la publication ne peut pas la porter',
    });
  });

  it('`lecture` refuse : un fichier du corpus illisible', () => {
    const c = copie();
    writeFileSync(join(c.dir, 'editorial', 'redirections-oeuvres.json'), '{');
    const r = verifier(c);
    expect([r.code, r.verdict.statut, r.verdict.gardes]).toEqual([1, 'abimee', []]);
    expect(r.verdict.refus).toMatchObject([{ regle: 'lecture' }]);
  });

  it('une règle inconnue refuse, une règle de la liste est gardée, les deux dans la même sortie', () => {
    expect(trier([{ regle: 'jamais-vue', message: 'm' }, { regle: 'vue', message: 'v' }, { regle: 'lecture', message: 'l' }])).toEqual({
      gardes: [{ regle: 'vue', message: 'v' }], refus: [{ regle: 'jamais-vue', message: 'm' }, { regle: 'lecture', message: 'l' }],
    });
  });

  it('une Refus du constructeur (l’export est absent) : refus, avec le message du constructeur', () => {
    const c = copie();
    writeFileSync(join(c.dir, 'publication', 'deja-publies.json'), '{"guids":["ep-1","ep-2"],"jusqua":1,"source":"un","v":1}\n');
    rmSync(exportDe(c));
    const r = verifier(c);
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{ regle: 'constructeur', message: expect.stringMatching(/^le constructeur sort en 1 sans rapport : --export .*1\.export\.gz : illisible, /) }]);
  });

  it('les vecteurs en écart (code 3 du constructeur) refusent, avec leur message', () => {
    const r = verifier(copie(), { rejouer: () => ['vecteur 7 : écart'] });
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{ regle: 'constructeur', message: expect.stringMatching(/^le constructeur sort en 3 sans rapport : 1 écart\(s\) dans les vecteurs, sous Node v.* : rien n'est calculé ni écrit {3}vecteur 7 : écart$/) }]);
  });

  it('les décisions du lot 5 sont celles de la copie : un dossier arbitrages absent de la copie refuse (code 2 du constructeur)', () => {
    const c = copie();
    rmSync(join(c.dir, 'arbitrages'), { recursive: true });
    const r = verifier(c);
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{ regle: 'constructeur', message: expect.stringMatching(/^le constructeur sort en 2 sans rapport : RECO_ARBITRAGES \(.*arbitrages\) : dossier illisible, / ) }]);
  });

  it('seule la copie compte : une variable RECO_ARBITRAGES de l’hôte n’y change rien', () => {
    vi.stubEnv('RECO_ARBITRAGES', '/hote/arbitrages-qui-nexistent-pas');
    try {
      const r = verifier(copie());
      expect([r.code, r.verdict.statut]).toEqual([0, 'saine']);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('une exception refuse, en JSON, avec son texte ; le numéro lu avant elle est gardé ; la sortie d’erreur est remise', () => {
    const avant = console.error;
    const r = verifier(copie(), { rejouer: () => { throw new Error('panne du rejeu'); } });
    expect([r.code, r.verdict.statut, r.verdict.numero]).toEqual([1, 'abimee', 1]);
    expect(r.verdict.refus).toEqual([{ regle: 'illisible', message: 'panne du rejeu' }]);
    // Sans espion de test : la fonction elle-même remet la sortie d'erreur qu'elle a captée.
    const verdict = verifierCopie(copie().dir, SOURCE, join(dossierTemporaire(), 'etat.json'), { rejouer: () => { throw new Error('autre panne'); } });
    expect([verdict.refus, console.error]).toEqual([[{ regle: 'illisible', message: 'autre panne' }], avant]);
  });

  it('un registre illisible : refus « illisible », numéro et empreinte inconnus (nuls)', () => {
    const c = copie();
    writeFileSync(join(c.dir, 'publication', 'registre', 'publications.jsonl'), 'pas du json\n');
    const r = verifier(c);
    expect([r.code, r.verdict.numero, r.verdict.empreinte]).toEqual([1, null, null]);
    expect(r.verdict.refus).toEqual([{ regle: 'illisible', message: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' }]);
  });
});

describe('VC-9 : la référence datée qui juge la copie (plan pr-sans-donnees, tranche 3a)', () => {
  // `ubm-2.creator` s'écarte de la valeur gelée : sans cet écart dans la référence qui juge, `ecart-nouveau` est noté.
  const NETFLIX: Morceaux = { items: [item('a'), item('b', { creator: 'Netflix' })] };
  const ECART = { id: 'ubm-2', champ: 'creator', classe: 'C2' };
  const IMAGE = 'la copie n’a pas donnees-outils/divergences-connues.json : jugée avec la référence de l’image';
  const image = (texte: string): string => {
    const chemin = join(dossierTemporaire(), 'image.json');
    writeFileSync(chemin, texte);
    return chemin;
  };
  const regles = (r: { verdict: Record<string, unknown> }): string[] => (r.verdict.gardes as { regle: string }[]).map((g) => g.regle);

  it('celle de la copie, même quand l’image en a une autre : aucune note', () => {
    const r = verifier(copie({ morceaux: NETFLIX, reference: reference(ECART) }), { referenceImage: image(reference()) });
    expect([r.code, r.verdict.statut, regles(r)]).toEqual([0, 'gardee', ['gel-en-attente']]);
    expect(r.verdict.notes).not.toContain(IMAGE);
  });

  it('une copie d’avant, sans référence : celle de l’image, et la note le dit', () => {
    const r = verifier(copie({ morceaux: NETFLIX, reference: null }), { referenceImage: image(reference(ECART)) });
    expect([r.code, regles(r)]).toEqual([0, ['gel-en-attente']]);
    expect(r.verdict.notes).toContain(IMAGE);
    // Sans rien injecter, l'image est ce dépôt : le code lit sa référence à l'emplacement par défaut.
    imageDuDepot.reference = image(reference());
    try {
      const depot = verifier(copie({ reference: null }));
      expect([depot.code, depot.verdict.statut, depot.verdict.refus]).toEqual([0, 'saine', []]);
      expect(depot.verdict.notes).toContain(IMAGE);
    } finally {
      imageDuDepot.reference = '';
    }
  });

  it('ni dans la copie ni dans l’image : refus qui nomme le fichier et l’image à employer, rien n’est jugé', () => {
    const c = copie({ morceaux: NETFLIX, reference: null });
    const r = verifier(c, { referenceImage: join(dossierTemporaire(), 'absente.json') });
    expect([r.code, r.verdict.statut, r.verdict.numero, r.verdict.gardes]).toEqual([1, 'abimee', 1, []]);
    expect(r.verdict.refus).toEqual([{
      regle: 'reference', cle: referenceDe(c.dir),
      message: 'la copie n’a pas donnees-outils/divergences-connues.json, et cette image n’a plus de référence datée : vérifier cette copie avec l’image de son époque',
    }]);
  });

  it('une référence de la copie illisible refuse : aucun repli sur celle de l’image', () => {
    const c = copie({ reference: '{' });
    const r = verifier(c, { referenceImage: image(reference()) });
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{ regle: 'reference', cle: referenceDe(c.dir), message: expect.stringMatching(/^référence illisible : /) }]);
  });
});

describe('PR-SIGNALEMENTS : le fichier des créateurs signalés qui juge la copie (plan pr-signalements § 4.3)', () => {
  it('une copie d’avant, sans le fichier : refus qui dit quelle image employer, sans repli sur celui de l’image', () => {
    const c = copie({ signalements: null });
    const r = verifier(c);
    expect([r.code, r.verdict.statut]).toEqual([1, 'abimee']);
    expect(r.verdict.refus).toEqual([{
      regle: 'signalements', cle: join(c.dir, 'donnees-outils', 'creator-flags.json'),
      message: 'la copie n’a pas donnees-outils/creator-flags.json : vérifier cette copie avec l’image de son époque',
    }]);
  });

  it('c’est celui de la copie qui est lu : faux, la copie est refusée', () => {
    const r = verifier(copie({ signalements: '{"flags":[]}' }));
    expect([r.code, (r.verdict.refus as { regle: string }[]).map((b) => b.regle)]).toEqual([1, ['signalements']]);
  });
});

describe('VC-7 : l’inventaire des règles du catalogue', () => {
  /** Des règles que le constructeur ne peut pas rendre en `--verifier-seulement` : le lot (EVT, VAGUE, PLAF, numero, registre-requis), ou des signalements (R-L2, R-L4). */
  const HORS_VERIFICATION = ['EVT-1', 'EVT-2', 'EVT-3', 'EVT-4', 'VAGUE', 'PLAF', 'numero', 'registre-requis', 'R-L2', 'R-L4'];
  const trouvees = (): Set<string> => {
    const dir = join(RACINE, 'src', 'lib', 'catalog');
    const r = new Set<string>(Object.entries(REGLES_ANALYSER).filter(([, v]) => v === 'gardee').map(([k]) => k));
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const texte = readFileSync(join(dir, f), 'utf8');
      // Une règle a un nom d'un mot : « regle: 'C2 : l’union' » décrit un changement, pas un bloquant.
      for (const m of texte.matchAll(/regle: '([^' ]+)'|bloquer\('([^']+)'/g)) r.add(m[1] ?? m[2]);
    }
    return r;
  };

  it('toute règle de src/lib/catalog/ est gardée, refusée ou hors vérification ; toute règle gardée existe encore dans le catalogue', () => {
    const vues = trouvees();
    expect([...vues].filter((r) => ![...GARDEES, ...REFUSEES, ...HORS_VERIFICATION].includes(r)).sort()).toEqual([]);
    expect(GARDEES.filter((r) => !vues.has(r))).toEqual([]);
    expect(GARDEES.filter((r) => REFUSEES.includes(r))).toEqual([]);
  });
});

describe('VC-8 : les lignes que lisent les scripts de l’hôte (PR-SAUVEGARDE, tour 1, T1-8, F1 côté consommateur)', () => {
  const FIXTURES = join(RACINE, 'tests', 'fixtures', 'sauvegarde');
  /** La ligne écrite par le vrai `principal`, le chemin de la copie remplacé par `/copie` (le même texte sous Windows et sous Linux, F13). */
  const ligneDe = (c: Copie): { code: number; ligne: string } => {
    const r = verifier(c);
    return { code: r.code, ligne: `${r.out.replaceAll(JSON.stringify(c.dir).slice(1, -1), '/copie').replaceAll('\\\\', '/')}\n` };
  };
  // saine : deux publications, donc une empreinte autre que celle de la gardée (une seule) ; abîmée : sans vignette, mais avec une publication
  const CAS: Record<string, { code: number; faire: () => Copie }> = {
    saine: { code: 0, faire: () => copie({ publications: [{}, avecE3()] }) },
    gardee: { code: 0, faire: () => copie({ morceaux: { items: [item('a'), item('b', { creator: 'Netflix' })] } }) },
    abimee: { code: 1, faire: () => copie({ morceaux: AVEC_IMAGES, vignette: false }) },
    'sans-publication': { code: 0, faire: () => copie({ publications: [] }) },
  };

  it.each(Object.keys(CAS))('verif-copie-%s.json : les octets que le code produit, que les tests Python de l’hôte lisent', (nom) => {
    const { code, ligne } = ligneDe(CAS[nom].faire());
    expect(code).toBe(CAS[nom].code);
    const fichier = join(FIXTURES, `verif-copie-${nom}.json`);
    if (process.env.RECO_FIXTURES_ECRIRE === '1') {
      writeFileSync(fichier, ligne, 'utf8');
      throw new Error('fixtures réécrites : relancer sans la variable');
    }
    expect(Buffer.from(ligne, 'utf8').equals(readFileSync(fichier))).toBe(true);
  });

  it('les formes dont dépendent les consommateurs : numéro 0 et empreinte nulle sans publication, empreintes distinctes, une règle gardée notée', () => {
    const lu = (nom: string): Record<string, unknown> => JSON.parse(readFileSync(join(FIXTURES, `verif-copie-${nom}.json`), 'utf8')) as Record<string, unknown>;
    expect([lu('sans-publication').numero, lu('sans-publication').empreinte]).toEqual([0, null]);
    expect(lu('saine').empreinte).not.toBe(lu('gardee').empreinte);
    expect([lu('saine').statut, lu('gardee').statut, lu('abimee').statut]).toEqual(['saine', 'gardee', 'abimee']);
  });
});

describe('la ligne de commande', () => {
  it('les erreurs d’usage rendent 2, sans ligne JSON ; --etat sous la copie est refusé', () => {
    const c = copie();
    const usage = (args: string[]): Passage => lancer(() => args);
    for (const [args, message] of [
      [[], '--copie, --source et --etat sont exigées'],
      [['--copie', c.dir, '--source', SOURCE], '--copie, --source et --etat sont exigées'],
      [['--copie', c.dir, '--copie', c.dir], '--copie : option inconnue, répétée ou sans valeur'],
      [['--copie', c.dir, '--plus', 'x'], '--plus : option inconnue, répétée ou sans valeur'],
      [['--copie', c.dir, '--source'], '--source : option inconnue, répétée ou sans valeur'],
      [['--copie', '--source', SOURCE], '--copie : option inconnue, répétée ou sans valeur'],
      [['--source', SOURCE, '--etat', 'e.json'], '--copie, --source et --etat sont exigées'],
      [['--copie', c.dir, '--etat', 'e.json'], '--copie, --source et --etat sont exigées'],
    ] as [string[], string][]) {
      const r = usage(args);
      expect([r.code, r.out, r.err.split('\n')[0]], args.join(' ')).toEqual([2, '', message]);
    }
    const dedans = usage(['--copie', c.dir, '--source', SOURCE, '--etat', join(c.dir, 'etat.json')]);
    expect([dedans.code, dedans.out]).toEqual([2, '']);
    expect(dedans.err).toMatch(/--etat .*etat\.json est sous la copie : la vérification n'écrit rien dans la copie$/);
    expect(arbre(c.dir)).not.toHaveProperty('etat.json');
  });

  it('lancé directement : une ligne JSON sur la sortie, code 0 sur une copie saine, 1 sur une copie abîmée', () => {
    const lancerDirect = (c: Copie): { status: number | null; stdout: string } => {
      const etat = join(dossierTemporaire(), 'etat.json');
      const r = spawnSync(process.execPath, [SCRIPT, '--copie', c.dir, '--source', SOURCE, '--etat', etat], { encoding: 'utf8' });
      return { status: r.status, stdout: r.stdout };
    };
    const saine = lancerDirect(copie());
    expect([saine.status, JSON.parse(saine.stdout).statut]).toEqual([0, 'saine']);
    const abimee = lancerDirect(copie({ morceaux: AVEC_IMAGES, vignette: false }));
    expect([abimee.status, JSON.parse(abimee.stdout).statut]).toEqual([1, 'abimee']);
  });
});
