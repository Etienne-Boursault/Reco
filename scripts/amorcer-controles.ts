/**
 * Les contrôles de l'étape 5 de l'amorçage (plan PR-IMPORT, § 4, « Les contrôles de l'étape 5 » ; tranche A7b,
 * 24/11/2026) : IMP-C5, IMP-C6, puis IMP-C4, tous joués avant `PRET` (étape 6), donc avant toute écriture hors de
 * `.amorcage/` (F17). Un contrôle rouge lève un `RefusAmorcage` (code 1) qui nomme le contrôle, les comptes et un exemple,
 * jamais un contenu entier ; `ecritureReelle` efface alors `.amorcage/` et `<tmp>`.
 *
 * Choix qui peuvent surprendre :
 * - les deux constructions sont celles de `scripts/construire-publication.ts` (`principal`, F2) :
 *   `--complet premiere --amorcage`, les décisions de `--arbitrages` sans `RECO_ARBITRAGES` (comme `arbitragesDe(…, {})`
 *   dans `amorcer.ts`), les vignettes du commit (`<tmp>/commit/vignettes`) pour les deux, chaque sortie dans `<tmp>` ;
 * - l'ordre C5, C6, C4 : C5 ne lit que des fichiers et arrête avant deux constructions ; C5 admet qu'une fiche diffère
 *   par `links`, et C6 puis C4 jugent ce que ces liens font au catalogue (PRIMP-D2) ;
 * - C5 compte d'abord par collection avec `analyser` (la règle de `verifier-corpus`, F2), puis compare les chemins
 *   (le registre de `.amorcage/`, PRIMP-D10, n'a pas d'égal dans le commit) et les octets, fiches hors de `links` ;
 * - IMP-C4 rend l'empreinte de l'export amorcé, que l'étape 6 écrit dans `PRET` puis l'étape 8 dans `AMORCAGE.json` ;
 * - `controlesEtape5(autres)` : A7c y ajoute IMP-C7 à C9, joués après C4 sur les deux exports lus (IMP-C8 les compare) ;
 * - A-4 (PR-MENAGE-IMPORT, 25/11/2026) : un contrôle peut rendre des identifiants (IMP-C7 : les œuvres de D27 tranchées par
 *   le lot 5) ; l'étape 5 les réunit dans `d27`, que l'étape 6 écrit dans `PRET` et que l'étape 8 liste au message.
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { canonique } from '../src/lib/catalog/canonique.ts';
import { CLE, TABLES } from '../src/lib/catalog/empreinte.ts';
import { lireExport, type ExportLu } from '../src/lib/catalog/exportComplet.ts';
import { analyser, COLLECTIONS } from '../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import type { Bloquant } from '../src/lib/catalog/reglesPublication.ts';
import { registreDe } from '../src/publieur/ecrivainPython.ts';
import { RefusAmorcage } from './amorcer-lecture.ts';
import type { Etape5, Lieux } from './amorcer-ecriture.ts';
import { fichiersDuContenu, type Calcul, type Options } from './amorcer.ts';
import { principal as construirePublication } from './construire-publication.ts';

export const RIEN = ' ; rien n’est écrit hors de .amorcage/, effacé';
/** Les deux exports lus, celui du commit et celui de `.amorcage/` ; A7c les reçoit. */
export interface Exports { commit: ExportLu; amorcage: ExportLu }
/** Rend les identifiants à lister au message final (A-4 : les œuvres de D27 qu'IMP-C7 admet), ou rien. */
export type Controle = (o: Options, c: Calcul, l: Lieux, e: Exports) => readonly string[] | void;

const exemple = (l: readonly string[]): string => `${l.length} (dont ${l[0]})`;

/** Par collection : fichiers et identifiants d'`analyser`, et le nombre de redirections. */
function comptes(contenu: string): Record<string, string> {
  const corpus = lireCorpus(contenu);
  const a = analyser(corpus).comptes;
  return { ...Object.fromEntries(COLLECTIONS.map((k) => [k, `${a[k].fichiers} fichiers, ${a[k].idsDistincts} identifiants`])), redirections: `${Object.keys(corpus.redirections).length}` };
}

/** Une fiche lue sans `links` ; une fiche illisible ne vaut rien d'égal (elle diffère, et C5 la nomme). */
function sansLiens(octets: Buffer): string | undefined {
  try {
    const { links: _, ...reste } = JSON.parse(octets.toString('utf8')) as Record<string, unknown>;
    return canonique(reste);
  } catch {
    return undefined;
  }
}

/** IMP-C5 : mêmes comptes, mêmes chemins, mêmes octets hors des `links` des fiches. */
export function controlerC5(l: Lieux): void {
  const commit = join(l.tmp, 'commit', 'content');
  const [a, b] = [comptes(commit), comptes(l.provisoire)];
  const ecarts = Object.keys(a).filter((k) => a[k] !== b[k]).map((k) => `${k} : ${a[k]} dans le commit, ${b[k]} dans .amorcage/`);
  if (ecarts.length > 0) throw new RefusAmorcage(`IMP-C5 : les comptes diffèrent : ${ecarts.join(' ; ')}${RIEN}`, 1);
  const registre = relative(l.provisoire, registreDe(l.provisoire)).replaceAll('\\', '/');
  const [du, de] = [fichiersDuContenu(commit), fichiersDuContenu(l.provisoire).filter((f) => f !== registre)];
  const manquants = du.filter((f) => !de.includes(f));
  const enTrop = de.filter((f) => !du.includes(f));
  if (manquants.length + enTrop.length > 0) {
    const dits = [...(manquants.length > 0 ? [`absents de .amorcage/ : ${exemple(manquants)}`] : []), ...(enTrop.length > 0 ? [`en plus dans .amorcage/ : ${exemple(enTrop)}`] : [])];
    throw new RefusAmorcage(`IMP-C5 : les chemins diffèrent : ${dits.join(' ; ')}${RIEN}`, 1);
  }
  const differents = du.filter((f) => {
    const [x, y] = [readFileSync(join(commit, f)), readFileSync(join(l.provisoire, f))];
    if (x.equals(y)) return false;
    if (!f.startsWith('items/')) return true;
    const sx = sansLiens(x);
    return sx === undefined || sx !== sansLiens(y);
  });
  if (differents.length > 0) throw new RefusAmorcage(`IMP-C5 : fichiers différents du commit hors des liens des fiches : ${exemple(differents)}${RIEN}`, 1);
}

/** Une construction par le constructeur des publications ; rend son code, ses bloquants et l'export écrit. */
function construire(o: Options, contenu: string, vignettes: string, sortie: string): { code: number; bloquants: Bloquant[]; lu?: ExportLu } {
  let rapport: Record<string, unknown> = {};
  const code = construirePublication(
    ['--contenu', contenu, '--source', o.source, '--vignettes', vignettes, '--arbitrages', o.arbitrages, '--sortie', sortie, '--complet', 'premiere', '--amorcage'],
    { env: {}, rapporter: (r) => (rapport = r) },
  );
  if (code !== 0) return { code, bloquants: (rapport.bloquants ?? []) as Bloquant[] };
  const lu = lireExport(readFileSync(join(sortie, 'export.gz')));
  // Un export qui ne se relit pas n'a pas d'empreinte : deux `undefined` ne doivent jamais passer pour égaux.
  return lu.empreinte === undefined ? { code: 1, bloquants: lu.problemes.map((message) => ({ regle: 'export', message })) } : { code, bloquants: [], lu };
}

const refusDe = (r: { code: number; bloquants: Bloquant[] }): string => (r.bloquants.length === 0
  ? `sortie ${r.code}, sans rapport (la raison est sur la sortie d’erreur)`
  : `${r.bloquants.length} bloquant${r.bloquants.length > 1 ? 's' : ''}, dont ${[r.bloquants[0].regle, r.bloquants[0].cle, r.bloquants[0].champ].filter((x) => x !== undefined).join(' ')} : ${r.bloquants[0].message}`);

/** IMP-C4 : ce qui sépare deux exports, table par table : le nombre de lignes propres à chacun et une clé en exemple. */
function ecartsDesExports(a: ExportLu, b: ExportLu): string {
  return TABLES.flatMap((t) => {
    const [x, y] = [a.lignes?.[t] ?? [], b.lignes?.[t] ?? []].map((l) => new Map(l.map((ligne) => [canonique(ligne), String((ligne as Record<string, unknown>)[CLE[t]])])));
    const seuls = [...x].filter(([k]) => !y.has(k)).map(([, cle]) => cle).concat([...y].filter(([k]) => !x.has(k)).map(([, cle]) => cle));
    return seuls.length === 0 ? [] : [`${t} : ${x.size} lignes contre ${y.size}, ${seuls.length} différentes (dont ${seuls[0]})`];
  }).join(' ; ');
}

/** L'étape 5 : IMP-C5, C6, C4, puis les `autres` contrôles (A7c) ; rend l'empreinte de l'export amorcé et ce que les `autres` font lister (A-4). */
export function controlesEtape5(autres: readonly Controle[] = []): Etape5 {
  return (o, c, l) => {
    controlerC5(l);
    const vignettes = join(l.tmp, 'commit', 'vignettes');
    const amorcage = construire(o, l.provisoire, vignettes, join(l.tmp, 'sortie-amorcage'));
    if (amorcage.lu === undefined) throw new RefusAmorcage(`IMP-C6 : la construction sur .amorcage/ refuse : ${refusDe(amorcage)}${RIEN}`, 1);
    const commit = construire(o, join(l.tmp, 'commit', 'content'), vignettes, join(l.tmp, 'sortie-commit'));
    if (commit.lu === undefined) throw new RefusAmorcage(`IMP-C4 : la construction sur le commit refuse, rien à quoi comparer : ${refusDe(commit)}${RIEN}`, 1);
    if (amorcage.lu.empreinte !== commit.lu.empreinte) {
      throw new RefusAmorcage(`IMP-C4 : l’export amorcé a l’empreinte ${amorcage.lu.empreinte}, celui du commit ${commit.lu.empreinte} : ${ecartsDesExports(commit.lu, amorcage.lu)}${RIEN}`, 1);
    }
    const [du, de] = [commit.lu, amorcage.lu];
    const d27 = autres.flatMap((controle) => controle(o, c, l, { commit: du, amorcage: de }) ?? []); // un objet `Exports` par contrôle, comme avant
    return { empreinte: amorcage.lu.empreinte, d27 };
  };
}
