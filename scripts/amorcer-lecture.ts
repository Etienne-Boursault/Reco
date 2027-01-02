/**
 * La lecture de l'amorçage de la V2 (plan PR-IMPORT, tranche A6a ; § 5, IMP-V1 à V3, V5 et V6) : le
 * commit de la V1, les lignes des journaux de liens et le registre des identifiants, validés avant
 * tout calcul. `scripts/amorcer.ts` (A6b) les appelle ; ce module n'écrit rien lui-même.
 *
 * Choix qui peuvent surprendre :
 * - PRIMP-D7 (24/11/2026) : le commit est lu sans être extrait, `git ls-tree -r -z -l`, puis
 *   `git cat-file --batch` sur les objets listés (le procédé de `deriver`). Un chemin non sûr, un mode
 *   autre que 100644 ou un chemin hors liste refusent avant toute lecture ; les noms viennent du seul
 *   `ls-tree` ; les octets sont ceux du commit, quelle que soit la conversion des fins de ligne (F13) ;
 * - écart de A6a à IMP-V1 : un fichier de `src/content/` qui ne finit pas par `.json`
 *   (`sources/README.md` à `main`) est ignoré et listé, comme `lireCorpus` l'ignore, au lieu de
 *   refuser ; les dossiers `__cross_stack_fixture__` sont écartés comme il les écarte (PRIMP-D20) ;
 * - IMP-V2 : un JSON de plus d'1 Mio n'est pas lu, il devient un fichier illisible ; les refus sont les
 *   règles de lecture d'`analyser`, celles que le constructeur garde ;
 * - les fils Python ont les bornes de `lancerPython` (`ecrivainPython.ts`), leurs arguments en liste ;
 *   leur sortie passe un schéma (F5), de forme seulement : `liens_journaux.valider` a jugé chaque ligne
 *   (PRIMP-D21, F2). Un refus cite la dernière ligne de leur erreur standard, la cause qu'ils nomment,
 *   jamais leur sortie (F4). Code 1 : une donnée refusée ; 2 : un usage, Git ou un fils en panne.
 */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'astro/zod';
import type { LigneAdresse } from '../src/lib/catalog/etatDesLiens.ts';
import { analyser, COLLECTIONS, type Collection, type Corpus } from '../src/lib/catalog/invariants.ts';
import { DOSSIERS_EXCLUS, FICHIER_REDIRECTIONS, objetJson } from '../src/lib/catalog/lireCorpus.ts';
import { IMAGE_MAX } from '../src/lib/catalog/plafonds.ts';
import { lireRegistre, type Registre } from '../src/lib/catalog/schemaEnvoi.ts';
import { FORMAT_NOM_VIGNETTE, typeImage } from '../src/lib/catalog/vignettesPublication.ts';
import { commandePython, lancerPython, registreDe, type Lancer } from '../src/publieur/ecrivainPython.ts';

/** Un refus de l'amorçage : `code` est celui que la commande rendra. */
export class RefusAmorcage extends Error {
  readonly code: 1 | 2;
  constructor(message: string, code: 1 | 2) {
    super(message); // champ écrit à la main : Node, qui lance la commande sans la compiler, refuse un `readonly` de paramètre
    this.code = code;
  }
}

const CONTENU = 'src/content/';
const VIGNETTES = 'public/vignettes/';
const JSON_MAX = 1024 * 1024; // IMP-V2
const REGLES_DE_LECTURE = new Set(['lecture', 'sans-id', 'doublon', 'format-identifiant']);
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/g;
const COMMIT = /^[0-9a-f]{40}$/;
const ENTREE = /^(\d{6}) \w+ ([0-9a-f]{40}) +(-|\d+)\t([^]*)$/;

/** IMP-V1 : ni caractère de contrôle, ni chemin absolu, ni segment vide, « . » ou « .. ». */
export const cheminSur = (c: string): boolean => c.search(CONTROLE) < 0 && !/^([A-Za-z]:|\/)/.test(c) && c.split('/').every((s) => !['', '.', '..'].includes(s));
const neutre = (c: string): string => c.replace(CONTROLE, '?');
const derniere = (t: string): string => (t.trim().split(/\r?\n/).pop() ?? '').slice(0, 300);
/** L'ordre du parcours de `lireCorpus` : nom par nom, à chaque niveau. */
function parSegments(a: string, b: string): number {
  const x = a.split('/');
  const y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x.length - y.length;
}

export function git(depot: string, args: string[], o: { input?: string; maxBuffer?: number } = {}): Buffer {
  try {
    return execFileSync('git', ['-C', depot, ...args], { input: o.input, maxBuffer: o.maxBuffer ?? 256 * 1024 * 1024, stdio: 'pipe', windowsHide: true });
  } catch (e) {
    throw new RefusAmorcage(`git ${args[0]} : ${derniere(String((e as { stderr?: unknown }).stderr ?? '')) || (e as Error).message}`, 2);
  }
}

type Sorte = 'json' | 'redirections' | 'vignette' | 'ignore' | 'exclu' | 'hors';
function classer(chemin: string): Sorte {
  if (chemin.startsWith(VIGNETTES)) return chemin.slice(VIGNETTES.length).includes('/') ? 'hors' : 'vignette';
  if (!chemin.startsWith(CONTENU)) return 'hors';
  const rel = chemin.slice(CONTENU.length);
  if (!rel.endsWith('.json')) return 'ignore';
  if (rel === FICHIER_REDIRECTIONS) return 'redirections';
  const [collection, ...reste] = rel.split('/');
  if (!(COLLECTIONS as readonly string[]).includes(collection) || reste.length === 0) return 'hors';
  return reste.slice(0, -1).some((s) => DOSSIERS_EXCLUS[collection]?.has(s)) ? 'exclu' : 'json';
}

export interface CommitLu {
  /** Ce que `lireCorpus` lirait des fichiers du commit : chemins relatifs à `src/content`, même ordre. */
  corpus: Corpus;
  /** Chemin relatif à `src/content` → octets du commit : les JSON du corpus et la table des redirections. */
  contenu: Map<string, Buffer>;
  /** Nom → octets, les vignettes de `public/vignettes`. */
  vignettes: Map<string, Buffer>;
  /** Les fichiers de `src/content` qui ne sont pas du JSON : ni lus, ni copiés. */
  ignores: string[];
  /** Les fichiers des dossiers `__cross_stack_fixture__`, écartés (PRIMP-D20) : le rapport les compte. */
  exclus: string[];
}

/** IMP-V1 à V3 : `src/content` et `public/vignettes` du commit `commit` de `depot`, validés. */
export function lireCommit(depot: string, commit: string): CommitLu {
  if (!COMMIT.test(commit)) throw new RefusAmorcage(`commit : 40 hexadécimaux attendus, pas « ${neutre(commit)} »`, 2);
  let liste: string;
  try {
    liste = new TextDecoder('utf-8', { fatal: true }).decode(git(depot, ['ls-tree', '-r', '-z', '-l', commit, '--', 'src/content', 'public/vignettes']));
  } catch (e) {
    if (e instanceof RefusAmorcage) throw e;
    throw new RefusAmorcage('un chemin du commit n’est pas de l’UTF-8', 1);
  }
  const lus: { chemin: string; objet: string; taille: number; sorte: Sorte }[] = [];
  const ignores: string[] = [];
  const exclus: string[] = [];
  for (const ligne of liste.split('\0').filter((l) => l !== '')) {
    const [, mode, objet, taille, chemin] = ENTREE.exec(ligne) ?? [];
    if (chemin === undefined) throw new RefusAmorcage('git ls-tree : sortie illisible', 2);
    if (!cheminSur(chemin)) throw new RefusAmorcage(`${neutre(chemin)} : chemin non sûr`, 1);
    if (mode !== '100644') throw new RefusAmorcage(`${chemin} : mode ${mode}, seul 100644 est lu`, 1);
    const sorte = classer(chemin);
    if (sorte === 'hors') throw new RefusAmorcage(`${chemin} : chemin hors de ceux que l’amorçage copie`, 1);
    if (sorte === 'ignore') ignores.push(chemin);
    if (sorte === 'exclu') exclus.push(chemin);
    if (sorte === 'ignore' || sorte === 'exclu') continue;
    if (sorte === 'vignette' && !FORMAT_NOM_VIGNETTE.test(chemin.slice(VIGNETTES.length))) throw new RefusAmorcage(`${chemin} : nom hors du format des vignettes`, 1);
    if (sorte === 'vignette' && Number(taille) > IMAGE_MAX) throw new RefusAmorcage(`${chemin} : ${taille} octets, au-delà de ${IMAGE_MAX}`, 1);
    lus.push({ chemin, objet, taille: Number(taille), sorte });
  }
  const aLire = lus.filter((l) => l.sorte === 'vignette' || l.taille <= JSON_MAX);
  const octets = new Map<string, Buffer>();
  lireObjets(depot, aLire).forEach((o, i) => octets.set(aLire[i].chemin, o));

  const corpus: Corpus = { sources: [], episodes: [], recos: [], items: [], mentions: [], redirections: {} };
  const contenu = new Map<string, Buffer>();
  const vignettes = new Map<string, Buffer>();
  for (const { chemin, taille, sorte } of [...lus].sort((a, b) => parSegments(a.chemin, b.chemin))) {
    const o = octets.get(chemin);
    if (sorte === 'vignette') {
      if (typeImage(o!) === undefined) throw new RefusAmorcage(`${chemin} : ni WebP, ni JPEG, ni PNG à ses premiers octets`, 1);
      vignettes.set(chemin.slice(VIGNETTES.length), o!);
      continue;
    }
    const rel = chemin.slice(CONTENU.length);
    const lu = o === undefined ? { erreur: `${taille} octets, au-delà de ${JSON_MAX}` } : objetJson(o.toString('utf8'));
    if (o !== undefined) contenu.set(rel, o);
    if (sorte === 'json') corpus[rel.split('/')[0] as Collection].push({ chemin: rel, ...lu });
    else if (lu.donnees !== undefined) corpus.redirections = lu.donnees;
    else corpus.erreurRedirections = lu.erreur;
  }
  const refus = analyser(corpus).bloquants.filter((b) => REGLES_DE_LECTURE.has(b.regle));
  if (refus.length > 0) {
    const ids = (l: string[]): string => (l.length === 0 ? '' : ` : ${l.slice(0, 10).join(', ')}${l.length > 10 ? ` … et ${l.length - 10} de plus` : ''}`);
    throw new RefusAmorcage(refus.map((b) => `${b.message}${ids(b.ids)}`).join(' ; '), 1);
  }
  return { corpus, contenu, vignettes, ignores, exclus };
}

/** Les octets des objets donnés, par `git cat-file --batch` ; un en-tête inattendu est une panne de Git. */
function lireObjets(depot: string, objets: readonly { objet: string; taille: number }[]): Buffer[] {
  if (objets.length === 0) return [];
  const total = objets.reduce((s, o) => s + o.taille + 128, 1024);
  const sortie = git(depot, ['cat-file', '--batch'], { input: `${objets.map((o) => o.objet).join('\n')}\n`, maxBuffer: total });
  const rendus: Buffer[] = [];
  let pos = 0;
  for (const { objet, taille } of objets) {
    const fin = sortie.indexOf(0x0a, pos);
    if (fin < 0 || sortie.subarray(pos, fin).toString('latin1') !== `${objet} blob ${taille}`) throw new RefusAmorcage(`git cat-file : l’objet ${objet} ne se lit pas`, 2);
    rendus.push(sortie.subarray(fin + 1, fin + 1 + taille));
    pos = fin + 1 + taille + 1;
  }
  return rendus;
}

export interface OptionsFils {
  env?: Readonly<Record<string, string | undefined>>;
  lancer?: Lancer;
}
const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tools');

/** La sortie d'un fils Python qui a rendu un code d'`admis` (0 par défaut) ; sinon le refus, qui nomme `nom` et la cause. */
export function fils(nom: string, args: string[], o: OptionsFils, admis: readonly number[] = [0]): string {
  const env = o.env ?? process.env;
  const p = (o.lancer ?? lancerPython)(commandePython(env), args, { cwd: TOOLS, env: { ...env, PYTHONIOENCODING: 'utf-8' } });
  if (p.error !== undefined) throw new RefusAmorcage(`${nom} : ne se lance pas ou ne finit pas : ${p.error.message}`, 2);
  if (p.status === null) throw new RefusAmorcage(`${nom} : arrêté (${p.signal})`, 2);
  if (admis.includes(p.status)) return p.stdout;
  if (p.status === 1 || p.status === 2) throw new RefusAmorcage(`${nom} : ${derniere(p.stderr) || `code ${p.status}`}`, p.status);
  throw new RefusAmorcage(`${nom} : code ${p.status} inconnu`, 2);
}

const TEXTE = z.string();
const LIGNE = z.strictObject({ le: TEXTE, etape: TEXTE, sourceId: TEXTE, cle: TEXTE, url: TEXTE, etat: TEXTE, region: TEXTE.optional(), avant: TEXTE.optional(), carte: TEXTE.optional(), oeuvre: TEXTE.optional() });
const JOURNAUX = z.strictObject({ lignes: z.array(LIGNE), sautees: z.union([z.literal(0), z.literal(1)]) });

/** IMP-V5 : les lignes de `source` dans `<dossier>/adresses.jsonl`, par `tools/liens_journaux_json.py`. */
export function lireJournaux(dossier: string, source: string, o: OptionsFils = {}): { lignes: LigneAdresse[]; sautees: 0 | 1 } {
  const nom = 'les journaux de liens';
  const sortie = fils(nom, ['liens_journaux_json.py', '--dossier', dossier, '--source', source], o);
  let valeur: unknown;
  try {
    valeur = JSON.parse(sortie);
  } catch {
    valeur = undefined; // refusé par le schéma ci-dessous, sans citer la sortie
  }
  const r = JOURNAUX.safeParse(valeur);
  if (!r.success || r.data.lignes.some((l) => l.sourceId !== source)) throw new RefusAmorcage(`${nom} : sortie hors du schéma attendu`, 1);
  return r.data as { lignes: LigneAdresse[]; sautees: 0 | 1 };
}

const NOMBRE = z.number().int().nonnegative();
/** T1-6 (F5) : les comptes que `domain.registre_fichier` imprime (`RegistreOeuvres.comptes`). */
const COMPTES = z.strictObject({ vivants: NOMBRE, fusionnes: NOMBRE, supprimes: NOMBRE, retires: NOMBRE });
export type ComptesRegistre = z.infer<typeof COMPTES>;

/**
 * IMP-V6 : le registre que `domain.registre_fichier --ecrire` tire du commit et écrit dans `dossier`
 * (qui doit exister et ne pas le porter), relu par `lireRegistre` pour `source` ; ses octets, à recopier.
 */
export function lireRegistreDuFils(o: OptionsFils & { depot: string; source: string; commit: string; dossier: string }): { registre: Registre; octets: Buffer; comptes: ComptesRegistre } {
  const nom = 'le registre des identifiants';
  const sortie = fils(nom, ['-m', 'domain.registre_fichier', '--ecrire', '--depot', o.depot, '--source', o.source, '--commit', o.commit, '--contenu', o.dossier], o);
  let octets: Buffer;
  try {
    octets = readFileSync(registreDe(o.dossier));
  } catch (e) {
    throw new RefusAmorcage(`${nom} : registre-oeuvres.json illisible après le fils : ${(e as Error).message}`, 2);
  }
  const { registre, problemes } = lireRegistre(octets.toString('utf8'), o.source);
  if (registre === undefined) throw new RefusAmorcage(`${nom} : ${problemes.slice(0, 5).join(' ; ')}`, 1);
  let valeur: unknown;
  try {
    valeur = JSON.parse(sortie);
  } catch {
    valeur = undefined; // refusé par le schéma ci-dessous, sans citer la sortie
  }
  const comptes = COMPTES.safeParse(valeur);
  if (!comptes.success) throw new RefusAmorcage(`${nom} : les comptes du fils sont hors du schéma attendu`, 1);
  return { registre, octets, comptes: comptes.data };
}
