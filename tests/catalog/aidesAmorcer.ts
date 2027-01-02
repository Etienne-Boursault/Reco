/**
 * Les aides des tests de l'amorçage (PR-IMPORT, A6a puis A6b) : un vrai petit dépôt git bâti objet par
 * objet (`hash-object`, `update-index --cacheinfo`, `commit-tree`), sous Windows comme sous Linux (F13).
 * A6c-2b (24/11/2026) : le corpus, la scène et l'écriture réelle, sortis d'`amorcer.test.ts` pour servir aussi à
 * `amorcerReprise.test.ts` (500 lignes au plus par fichier).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { principal, type Dependances } from '../../scripts/amorcer.ts';
import { ecritureReelle, verrouDeLaChaine, type Etape5 } from '../../scripts/amorcer-ecriture.ts';

export const ENV_GIT = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: '2026-11-24T10:00:00Z', GIT_AUTHOR_DATE: '2026-11-24T10:00:00Z' };
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
export const json = (o: unknown): string => `${JSON.stringify(o)}\n`;

/** Un dépôt vide ; `commit` écrit un arbre fait des seules entrées données (mode 100644 par défaut) et rend son SHA. */
export function depot(): { dir: string; commit: (fichiers: Record<string, string | Buffer>, speciaux?: [string, string][], brut?: Buffer) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'amorcer-lecture-'));
  const git = (args: string[], input?: string | Buffer): string => execFileSync('git', ['-C', dir, ...args], { env: ENV_GIT, input, encoding: 'utf8' }).trim();
  git(['init', '-q']);
  git(['config', 'core.protectNTFS', 'false']); // sous Windows, Git refuse sinon un chemin à caractère de contrôle
  let parent: string | undefined;
  return {
    dir,
    commit: (fichiers, speciaux = [], brut) => {
      git(['read-tree', '--empty']);
      if (brut !== undefined) git(['update-index', '--index-info'], brut); // un chemin aux octets bruts, hors UTF-8
      for (const [chemin, contenu] of Object.entries(fichiers)) git(['update-index', '--add', '--cacheinfo', '100644', git(['hash-object', '-w', '--stdin'], contenu), chemin]);
      for (const [mode, chemin] of speciaux) git(['update-index', '--add', '--cacheinfo', mode, git(['hash-object', '-w', '--stdin'], 'x'), chemin]);
      const arbre = git(['write-tree']);
      parent = git(['commit-tree', arbre, ...(parent === undefined ? [] : ['-p', parent]), '-m', 'c']);
      git(['update-ref', 'HEAD', parent]);
      return parent;
    },
  };
}

export const TMDB = 'https://www.themoviedb.org/movie/1/watch';
export const LIEN = { label: 'TMDB — où regarder', url: TMDB, kind: 'streaming', ethics: 'neutral' };
export const fiche = (id: string): unknown => ({ id, title: 'Titre', creator: 'Autrice', types: ['film'], schemaVersion: 1 });
export const carte = (id: string, plus: object = {}): unknown => ({
  id, sourceId: 's', episodeGuid: 'e1', title: 'Titre', creator: 'Autrice', types: ['film'], status: 'validated', kind: 'reco',
  quote: 'Q', timestamp: '00:01:00', transcriptSource: 'youtube', recommendedBy: 'Kyan', extractors: ['anthropic'], links: [LIEN], ...plus,
});
export const mention = (id: string): unknown => ({
  id, itemId: 'i1', sourceRef: { sourceId: 's', episodeGuid: 'e1', timestamp: '00:01:00', transcriptSource: 'youtube' },
  quote: 'Q', recommendedBy: 'Kyan', kind: 'reco', status: 'validated', extractors: ['anthropic'], schemaVersion: 1,
});
export const VIGNETTE = 'ep-0123456789ab.png';
/** Des comptes tous différents (F8) : 3 œuvres dont 1 réécrite, 2 citations, 2 mentions, 2 épisodes, 1 source. */
export const CORPUS: Record<string, string | Buffer> = {
  'src/content/sources/s.json': json({ id: 's' }),
  'src/content/sources/README.md': '# pas du corpus\n',
  'src/content/episodes/s/e1.json': json({ guid: 'e1', date: '2026-01-01T00:00:00Z' }),
  'src/content/episodes/s/e2.json': json({ guid: 'e2', date: '2026-01-02T00:00:00Z' }),
  'src/content/items/s/i1.json': json(fiche('i1')),
  'src/content/items/s/i2.json': json(fiche('i2')),
  'src/content/items/s/i3.json': json(fiche('i3')),
  'src/content/items/__cross_stack_fixture__/x.json': json({ id: 'fixture' }),
  'src/content/recos/s/ubm-1.json': json(carte('ubm-1')),
  'src/content/recos/s/ubm-2.json': json(carte('ubm-2')),
  'src/content/mentions/s/ubm-1.json': json(mention('ubm-1')),
  'src/content/mentions/s/ubm-2.json': json(mention('ubm-2')),
  [`public/vignettes/${VIGNETTE}`]: PNG,
};
export const LOT5 = json({ lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09', entites: [] });
export const sha = (b: string | Buffer): string => createHash('sha256').update(b).digest('hex');
export const RETRAITS = '{"episodes":{},"jusqua":0,"source":"s","v":1}\n';
export const DEJA = '{"guids":["e1","e2"],"jusqua":0,"source":"s","v":1}\n';

/** Le dépôt d'un corpus, bâti une fois par objet (une seconde par dépôt sous Windows) ; un dépôt neuf pour celui qu'un test change. */
const communs = new Map<object, { d: ReturnType<typeof depot>; commit: string }>();
export function depotDe(fichiers: Record<string, string | Buffer>, neuf: boolean): { d: ReturnType<typeof depot>; commit: string } {
  const deja = communs.get(fichiers);
  if (!neuf && deja !== undefined) return deja;
  const d = depot();
  const r = { d, commit: d.commit(fichiers) };
  if (!neuf) communs.set(fichiers, r);
  return r;
}

/** Le dépôt, le commit et les quatre destinations, absentes ; `lancer` rend le code et ce que la commande dit. */
export type Scene = ReturnType<typeof scene>;
export function scene(fichiers = CORPUS, neuf = false) {
  const { d, commit } = depotDe(fichiers, neuf);
  const racine = mkdtempSync(join(tmpdir(), 'amorcer-'));
  const p = { contenu: join(racine, 'contenu'), publication: join(racine, 'publication'), sortie: join(racine, 'output'), vignettes: join(racine, 'vignettes'), arbitrages: join(racine, 'arbitrages') };
  mkdirSync(p.arbitrages);
  writeFileSync(join(p.arbitrages, 'lot5-decisions-2026-11-09.json'), LOT5);
  const options: Record<string, string> = {
    '--depot-v1': d.dir, '--commit': commit, '--source': 's', '--contenu': p.contenu, '--publication': p.publication,
    '--sortie-chaine': p.sortie, '--vignettes': p.vignettes, '--arbitrages': p.arbitrages,
  };
  const args = (plus: Record<string, string> = {}): string[] => Object.entries({ ...options, ...plus }).flat();
  const lancer = (a = args(), dep: Dependances = {}): { code: number; texte: string } => {
    const dits: string[] = [];
    const code = principal(a, { dire: (t) => dits.push(t), sortieDuVerrou: p.sortie, ...dep });
    return { code, texte: dits.join('\n') };
  };
  const ecrire = (chemin: string, contenu: string | Buffer): void => {
    mkdirSync(dirname(chemin), { recursive: true });
    writeFileSync(chemin, contenu);
  };
  /** Tout ce qui est sous la racine, dossiers vides compris, contenu à l'octet. */
  const releve = (): [string, string][] =>
    (readdirSync(racine, { recursive: true }) as string[]).sort().map((c) => [c, statSync(join(racine, c)).isDirectory() ? '/' : readFileSync(join(racine, c), 'latin1')]);
  return { d, commit, p, args, lancer, ecrire, releve, cle: { commit, source: 's', decisions: sha(LOT5), journaux: null } };
}

export const A_BLANC = 'amorçage à blanc, rien n’est écrit : 3 œuvres, dont 1 reçoit ses liens ; 2 citations, 2 mentions, 2 épisodes, 1 source, 0 redirection ; '
  + '1 vignette ; registre de 3 identifiants ; 1 fichier de fixture écarté (PRIMP-D20) ; non copié : src/content/sources/README.md';

export const VERROU_ISOLE = join(dirname(fileURLToPath(import.meta.url)), 'verrouIsole.py');
/** L'écriture réelle, son verrou dans `verrou` (un dossier temporaire, jamais celui du poste) ; `renommer` simule un arrêt. */
export const reelle = (verrou: string, etape5?: Etape5, renommer?: (de: string, vers: string) => void): Dependances =>
  ({ ecriture: ecritureReelle({ verrou: verrouDeLaChaine({ script: [VERROU_ISOLE, verrou] }), etape5, renommer }) });
export const dossierDeVerrou = (): string => mkdtempSync(join(tmpdir(), 'amorcer-verrou-'));
/** Les fichiers sous `d`, chemins en `/`, contenu à l'octet. */
export const fichiersDe = (d: string): Record<string, string> => Object.fromEntries((readdirSync(d, { recursive: true }) as string[])
  .filter((c) => statSync(join(d, c)).isFile()).sort().map((c) => [c.split(sep).join('/'), readFileSync(join(d, c), 'latin1')]));
export const latin1 = (v: string | Buffer): string => Buffer.from(v).toString('latin1');
/** Les JSON du commit, relatifs à `src/content`, tels quels (ni README, ni fixture, PRIMP-D20). */
export const DU_COMMIT = Object.fromEntries(Object.entries(CORPUS).filter(([c]) => c.startsWith('src/content/') && c.endsWith('.json') && !c.includes('__cross_stack_fixture__'))
  .map(([c, v]) => [c.slice('src/content/'.length), latin1(v)]));
/** `<contenu>` amorcé, hors du registre : le lien dans l'ordre des clés du modèle, la seule différence avec le commit (PRIMP-D2). */
export const CONTENU_AMORCE = { ...DU_COMMIT, 'items/s/i1.json': latin1(json({ ...(fiche('i1') as object), links: [{ url: TMDB, label: LIEN.label, kind: 'streaming', ethics: 'neutral' }] })) };
/** Le message de la commande qui finit, sans contrôle branché à l'étape 5 (ceux d'A7b sont essayés dans `amorcerControles.test.ts`). */
export const FAIT = `${A_BLANC.replace('amorçage à blanc, rien n’est écrit', 'amorçage fait')} ; empreinte de l’export non calculée : aucun contrôle de l’étape 5 n’est branché`;
/** T1-1 : deux vignettes, pour qu'un arrêt de l'étape 7 en laisse une écrite et l'autre non. */
export const VIGNETTE2 = 'ep-ba9876543210.png';
export const DEUX: Record<string, string | Buffer> = { ...CORPUS, [`public/vignettes/${VIGNETTE2}`]: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]) };
export const FAIT2 = FAIT.replace('1 vignette', '2 vignettes');
/** Un renommage qui lève au `n`-ième appel, sans rien renommer : l'arrêt simulé (F15 : ni horloge, ni délai). */
export function arretAu(n: number): (de: string, vers: string) => void {
  let i = 0;
  return (de, vers) => {
    if (++i === n) throw new Error(`arrêt simulé au renommage n° ${n}`);
    renameSync(de, vers);
  };
}

/** Les destinations posées comme AM-8 les admet : `<contenu>` vide, les deux fichiers de publication égaux, la même vignette. */
export function poserDestinations(s: ReturnType<typeof scene>): void {
  mkdirSync(s.p.contenu);
  s.ecrire(join(s.p.publication, 'retraits-episodes.json'), RETRAITS);
  s.ecrire(join(s.p.publication, 'deja-publies.json'), DEJA);
  s.ecrire(join(s.p.vignettes, VIGNETTE), PNG);
}
