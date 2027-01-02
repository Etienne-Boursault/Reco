/**
 * Les règles bloquantes des lignes publiées (PR03-D20, PR-03b) : elles
 * portent sur les six tables que le constructeur vient de calculer, et non sur
 * le corpus, que garde `analyser` (`invariants.ts`, ADR 0061). Le module ne
 * lit ni n'écrit aucun fichier.
 *
 * - LISTE-FERMEE : chaque ligne passe le schéma strict de sa table
 *   (`schemaPublication.ts`) ;
 * - R-V1 : aucun `null`, à quelque niveau que ce soit (`cheminsNull`) ;
 * - FMT : chaque clé et chaque clé étrangère (`itemId`, `episodeGuid`,
 *   `oeuvreId`, `vers`) suit son format fermé (`FORMATS`, ADR 0058) ;
 * - CLE-DOUBLE : deux lignes d'une table n'ont jamais la même clé ;
 * - SOURCE : le `sourceId` de chaque épisode et de chaque citation, et la
 *   ligne de la source, égalent la source du catalogue ;
 * - CLE-LIEN et RANGS (`02` § 9) : la clé d'un lien égale `cleLien` de sa
 *   ligne ; dans chaque liste d'une œuvre, les rangs valent 0, 1, 2… sans trou ;
 * - les clés étrangères : une citation vers une œuvre et un épisode publiés, un
 *   lien vers une œuvre publiée ;
 * - COPIE-INTERDITE (`02` § 11, ADR 0055) : aucun champ de l'œuvre hors de
 *   l'œuvre, aucun lien sur la ligne de l'œuvre ;
 * - REDIR : une redirection ne part pas d'une œuvre publiée (sa page serait
 *   masquée) ; une cible sans page reste un avertissement, comme aujourd'hui.
 *
 * Choix qui peuvent surprendre (PR-03b, 16/11) :
 * - un défaut ne se compte qu'une fois (F8) : une clé hors format est un
 *   bloquant FMT, et ni le problème que le schéma voit sur ce même champ, ni
 *   la clé étrangère introuvable ne sont repris ; un `null` est un bloquant
 *   R-V1, sans son problème de schéma ; un champ de COPIE-INTERDITE n'est pas
 *   compté une seconde fois par LISTE-FERMEE (revue 1 de PR-03b, point 2) ;
 * - le `title` d'un épisode ou d'une source est le leur : COPIE-INTERDITE ne
 *   le cherche que dans les citations, les liens et les redirections.
 */
import { cleLien, CLE, TABLES } from './empreinte.ts';
import type { Table } from './empreinte.ts';
import { FORMATS } from './formes.ts';
import { problemesDeLigne } from './schemaPublication.ts';
import { cheminsNull } from './valeurs.ts';
import type { Signalement } from './valeurs.ts';

type Json = Record<string, unknown>;
export type Lignes = Record<Table, Json[]>;

/** Un défaut qui interdit de publier : la règle, et ce qui permet de le retrouver. */
export interface Bloquant {
  regle: string;
  table?: Table;
  cle?: string;
  champ?: string;
  message: string;
}

/** Les champs soumis à FMT, par table : la clé d'abord, puis les clés étrangères. */
const CHAMPS_FMT: Readonly<Record<Table, readonly (readonly [string, RegExp])[]>> = {
  sources: [['id', FORMATS.source]],
  episodes: [['guid', FORMATS.episode]],
  oeuvres: [['id', FORMATS.oeuvre]],
  liens: [['id', FORMATS.lien], ['oeuvreId', FORMATS.oeuvre]],
  citations: [['id', FORMATS.citation], ['itemId', FORMATS.oeuvre], ['episodeGuid', FORMATS.episode]],
  redirections: [['de', FORMATS.oeuvre], ['vers', FORMATS.oeuvre]],
};
// R4 B (27/11) : `releaseDate` est de l'œuvre ; sur toute autre table, il est interdit. De même `creatorFlag` (SIG-D1).
const CHAMPS_OEUVRE = ['creator', 'types', 'year', 'releaseDate', 'externalIds', 'aliases', 'links', 'customLinks', 'watchProviders', 'linkOverrides', 'creatorFlag'];
const INTERDITS: Readonly<Record<Table, readonly string[]>> = {
  sources: CHAMPS_OEUVRE,
  episodes: CHAMPS_OEUVRE,
  oeuvres: ['links', 'customLinks', 'watchProviders'],
  liens: ['title', ...CHAMPS_OEUVRE],
  citations: ['title', ...CHAMPS_OEUVRE],
  redirections: ['title', ...CHAMPS_OEUVRE],
};

const cleDe = (table: Table, l: Json): string => (typeof l[CLE[table]] === 'string' ? (l[CLE[table]] as string) : '?');

export interface ResultatRegles {
  bloquants: Bloquant[];
  signalements: Signalement[];
  /** FMT : les clés primaires et étrangères vérifiées. */
  comptes: { cles: number; etrangeres: number };
}

/** Les règles bloquantes des lignes d'un catalogue de la source `source`. */
export function reglesPublication(lignes: Lignes, source: string): ResultatRegles {
  const bloquants: Bloquant[] = [];
  const signalements: Signalement[] = [];
  const comptes = { cles: 0, etrangeres: 0 };
  const bloquer = (regle: string, table: Table, cle: string, message: string, champ?: string): void => {
    bloquants.push(champ === undefined ? { regle, table, cle, message } : { regle, table, cle, champ, message });
  };
  const cles = Object.fromEntries(TABLES.map((t) => [t, new Set<string>()])) as Record<Table, Set<string>>;

  for (const table of TABLES) {
    for (const l of lignes[table]) {
      const cle = cleDe(table, l);
      const nulls = cheminsNull(l);
      for (const champ of nulls) bloquer('R-V1', table, cle, 'un null dans une donnée publique', champ);
      const fmt = new Set<string>();
      for (const [i, [champ, format]] of CHAMPS_FMT[table].entries()) {
        if (i === 0) comptes.cles += 1;
        else comptes.etrangeres += 1;
        fmt.add(champ);
        const v = l[champ];
        if (typeof v !== 'string' || !format.test(v)) bloquer('FMT', table, cle, `${JSON.stringify(v)} hors du format fermé ${format}`, champ);
      }
      for (const p of problemesDeLigne(table, l)) {
        if (fmt.has(p.champ) || nulls.includes(p.champ) || INTERDITS[table].includes(p.champ)) continue;
        bloquer('LISTE-FERMEE', table, cle, p.message, p.champ);
      }
      for (const champ of INTERDITS[table]) {
        if (champ in l) bloquer('COPIE-INTERDITE', table, cle, 'champ de l’œuvre recopié hors de l’œuvre, ou lien sur l’œuvre', champ);
      }
      if (cle !== '?') {
        if (cles[table].has(cle)) bloquer('CLE-DOUBLE', table, cle, 'deux lignes de même clé');
        cles[table].add(cle);
      }
    }
  }

  for (const table of ['episodes', 'citations'] as const) {
    for (const l of lignes[table]) {
      if (l.sourceId !== source) bloquer('SOURCE', table, cleDe(table, l), `sourceId ${JSON.stringify(l.sourceId)} au lieu de « ${source} »`, 'sourceId');
    }
  }
  for (const l of lignes.sources) if (l.id !== source) bloquer('SOURCE', 'sources', cleDe('sources', l), `une autre source que « ${source} »`);

  for (const l of lignes.citations) {
    const cle = cleDe('citations', l);
    if (FORMATS.oeuvre.test(String(l.itemId)) && !cles.oeuvres.has(l.itemId as string)) bloquer('CLE-ETRANGERE', 'citations', cle, `œuvre ${l.itemId} non publiée`, 'itemId');
    if (FORMATS.episode.test(String(l.episodeGuid)) && !cles.episodes.has(l.episodeGuid as string)) {
      bloquer('CLE-ETRANGERE', 'citations', cle, `épisode ${l.episodeGuid} non publié`, 'episodeGuid');
    }
  }

  const rangs = new Map<string, number[]>();
  for (const l of lignes.liens) {
    const cle = cleDe('liens', l);
    if (FORMATS.oeuvre.test(String(l.oeuvreId)) && !cles.oeuvres.has(l.oeuvreId as string)) bloquer('CLE-ETRANGERE', 'liens', cle, `œuvre ${l.oeuvreId} non publiée`, 'oeuvreId');
    if (typeof l.oeuvreId === 'string' && typeof l.liste === 'string' && typeof l.url === 'string' && (l.region === undefined || typeof l.region === 'string')) {
      const attendue = cleLien({ oeuvreId: l.oeuvreId, liste: l.liste, url: l.url, region: l.region as string | undefined });
      if (cle !== attendue) bloquer('CLE-LIEN', 'liens', cle, `la clé de cette ligne est ${attendue}`, 'id');
    }
    if (typeof l.oeuvreId === 'string' && typeof l.liste === 'string' && Number.isInteger(l.rang)) {
      const groupe = `${l.oeuvreId}|${l.liste}`;
      rangs.set(groupe, [...(rangs.get(groupe) ?? []), l.rang as number]);
    }
  }
  for (const [groupe, rs] of [...rangs].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const tries = [...rs].sort((a, b) => a - b);
    if (tries.some((r, i) => r !== i)) {
      const [oeuvre, liste] = groupe.split('|');
      bloquer('RANGS', 'liens', oeuvre, `liste ${liste} : rangs ${tries.join(', ')} au lieu de 0 à ${tries.length - 1}`, 'rang');
    }
  }

  for (const l of lignes.redirections) {
    const cle = cleDe('redirections', l);
    if (typeof l.de === 'string' && cles.oeuvres.has(l.de)) bloquer('REDIR', 'redirections', cle, 'redirection depuis une œuvre publiée : sa page serait masquée', 'de');
    if (typeof l.vers === 'string' && !cles.oeuvres.has(l.vers)) {
      signalements.push({ regle: 'redirection-cible-non-publiee', entite: cle, detail: `vers ${l.vers}, qui n’a pas de page (404)` });
    }
  }
  return { bloquants, signalements, comptes };
}

const parTexte = (a = '', b = ''): number => (a < b ? -1 : a > b ? 1 : 0);

/** L'ordre des bloquants du rapport : table, clé, règle, champ, message (le rapport est déterministe). */
export function trierBloquants(bs: readonly Bloquant[]): Bloquant[] {
  return [...bs].sort((a, b) => parTexte(a.table, b.table) || parTexte(a.cle, b.cle) || parTexte(a.regle, b.regle) || parTexte(a.champ, b.champ) || parTexte(a.message, b.message));
}

/** L'ordre des signalements du rapport : règle, entité, détail. */
export function trierSignalements(ss: readonly Signalement[]): Signalement[] {
  return [...ss].sort((a, b) => parTexte(a.regle, b.regle) || parTexte(a.entite, b.entite) || parTexte(a.detail, b.detail));
}
