/**
 * L'export complet d'une publication et sa relecture (PR-03c, `03` § 2.2 et
 * § 6 ; plan `pr-03-constructeur.md` § 6.6). L'export est exactement la suite
 * d'octets que hache l'empreinte (`octetsExport`, PR-03a), compressée par
 * `compresser` (gzip 9) : son SHA-256 décompressé est l'empreinte de la
 * publication. Le constructeur l'écrit (`export.gz`), il relit celui du
 * départ (`--depuis`), et `--verifier-seulement` relit celui d'une copie de
 * sauvegarde (PR03-D14, `04` § 3).
 *
 * Choix qui peuvent surprendre (PR-03c, 16/11) :
 * - PR03-D15 : le contenu n'est pas du JSON mais des lignes `<table> TAB
 *   <JSON> LF` ; le fichier s'appelle `export.gz`, et `03` § 6 dit
 *   `<numero>.export.gz` ;
 * - la relecture ne fait confiance à rien : la décompression est bornée (une
 *   bombe gzip s'arrête à la borne, par défaut le plafond d'un envoi
 *   décompressé : un export plus gros ne pourrait pas être renvoyé en entier) ;
 *   le texte est de l'UTF-8 strict ; chaque ligne est sa propre forme
 *   canonique (`verifierCorps`) et passe le schéma strict de sa table ; les
 *   tables sont dans l'ordre de l'empreinte et les clés strictement
 *   croissantes, ce qui écarte aussi une ligne en double ;
 * - les lignes ne sont rendues que sans aucun problème : un export de départ
 *   faux donnerait un lot faux ;
 * - PR-04b-1 (16/11, plan PR-04 § 4.1, F2) : la relecture est coupée en deux,
 *   la décompression bornée (`decompresserBorne`) puis la lecture des octets
 *   (`lireOctetsExport`). La copie locale du site (`donneesSite.ts`) porte une
 *   ligne d'en-tête avant l'export : elle se décompresse par la première,
 *   puis relit le reste par la seconde, jamais par un second lecteur.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { ErreurCanonique, verifierCorps } from './canonique.ts';
import { CLE, octetsExport, TABLES } from './empreinte.ts';
import type { Catalogue, Table } from './empreinte.ts';
import { estObjet } from './formes.ts';
import { compresser, ENVOI_DECOMPRESSE_MAX } from './plafonds.ts';
import type { Lignes } from './reglesPublication.ts';
import { champNomme, problemesDeLigne } from './schemaPublication.ts';

export interface TaillesExport {
  brut: number;
  compresse: number;
}

export interface Export {
  octets: Buffer;
  compresse: Buffer;
  empreinte: string;
  tailles: TaillesExport;
}

const sha256 = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');

/** L'export des lignes : ses octets, compressés, et son empreinte ; les lignes en lecture seule (l'instantané servi, PR07-D108). */
export function ecrireExport(lignes: Catalogue): Export {
  const octets = octetsExport(lignes);
  const compresse = compresser(octets);
  return { octets, compresse, empreinte: sha256(octets), tailles: { brut: octets.length, compresse: compresse.length } };
}

export interface ExportLu {
  /** Les lignes, présentes seulement sans aucun problème. */
  lignes?: Lignes;
  empreinte?: string;
  tailles?: TaillesExport;
  problemes: string[];
}

/**
 * La décompression bornée ; `quoi` nomme ce qui se décompresse dans le problème (l'export, la copie).
 * `trop` dit que la borne est atteinte, sans lire le texte du message (PR07-D19 : 413 au lieu de 400 `gzip`).
 */
export function decompresserBorne(gz: Uint8Array, borne: number, quoi = 'l’export'): { octets?: Buffer; probleme?: string; trop?: true } {
  try {
    return { octets: gunzipSync(gz, { maxOutputLength: borne }) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') return { probleme: `${quoi} dépasse ${borne} octets décompressés : décompression arrêtée`, trop: true };
    return { probleme: `${quoi} ne se décompresse pas : ${(e as Error).message}` };
  }
}

/** Les octets décompressés d'un export : ses lignes et son empreinte, présentes seulement sans aucun problème. */
export interface OctetsLus {
  lignes?: Lignes;
  empreinte?: string;
  problemes: string[];
  /**
   * Avec des problèmes, où ils sont, sans aucune valeur lue : la ligne, la
   * table si elle est connue, le champ s'il est de la liste fermée, sinon
   * « champ inconnu » (son nom est lu dans le fichier). Le site les journalise
   * à la place des problèmes, qui citent un nom de table ou un message de Zod
   * (PR04-D60, revue 1 de PR-04b-1, tour 2).
   */
  lieux?: string[];
}

/** Un problème qui ne cite rien de lu : il est aussi son propre lieu. */
const seul = (probleme: string): OctetsLus => ({ problemes: [probleme], lieux: [probleme] });

/** Relit les octets décompressés d'un export (la seconde moitié de `lireExport`). */
export function lireOctetsExport(octets: Uint8Array): OctetsLus {
  let texte: string;
  try {
    // `ignoreBOM` garde la marque dans le texte : sans lui, TextDecoder l'effacerait en silence (revue 1, F1).
    texte = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(octets);
  } catch {
    return seul('l’export n’est pas de l’UTF-8');
  }
  if (texte.startsWith('\uFEFF')) return seul('l’export commence par une marque d’ordre des octets (BOM)');
  if (texte !== '' && !texte.endsWith('\n')) return seul('l’export ne finit pas par un saut de ligne');
  const problemes: string[] = [];
  const lieux: string[] = [];
  const noter = (probleme: string, lieu: string): void => {
    problemes.push(probleme);
    lieux.push(lieu);
  };
  const lignes = Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes;
  let rangTable = 0;
  let cleAvant: string | undefined;
  const textes = texte === '' ? [] : texte.slice(0, -1).split('\n');
  textes.forEach((ligne, i) => {
    const n = i + 1;
    const tab = ligne.indexOf('\t');
    if (tab < 0) return noter(`ligne ${n} : sans tabulation entre la table et le JSON`, `ligne ${n}`);
    const table = ligne.slice(0, tab) as Table;
    const rang = TABLES.indexOf(table);
    if (rang < 0) return noter(`ligne ${n} : table inconnue « ${table} »`, `ligne ${n}`);
    if (rang < rangTable) return noter(`ligne ${n} : table ${table} hors de l’ordre des tables`, `ligne ${n} (${table})`);
    if (rang > rangTable) cleAvant = undefined;
    rangTable = rang;
    let donnees: unknown;
    try {
      donnees = verifierCorps(Buffer.from(ligne.slice(tab + 1), 'utf8'));
    } catch (e) {
      if (!(e instanceof ErreurCanonique)) throw e;
      return noter(`ligne ${n} (${table}) : JSON non canonique (${e.code}${e.detail === undefined ? '' : `, ${e.detail}`})`, `ligne ${n} (${table})`);
    }
    const cle = estObjet(donnees) ? donnees[CLE[table]] : undefined;
    if (typeof cle !== 'string') return noter(`ligne ${n} (${table}) : sans clé « ${CLE[table]} » textuelle`, `ligne ${n} (${table}) ${CLE[table]}`);
    if (cleAvant !== undefined && !(cleAvant < cle)) noter(`ligne ${n} (${table} ${cle}) : clé hors d’ordre ou en double`, `ligne ${n} (${table})`);
    cleAvant = cle;
    for (const p of problemesDeLigne(table, donnees)) noter(`ligne ${n} (${table} ${cle}) : ${p.champ} : ${p.message}`, `ligne ${n} (${table}) ${champNomme(p)}`);
    lignes[table].push(donnees as Record<string, unknown>);
  });
  if (problemes.length > 0) return { problemes, lieux };
  return { lignes, empreinte: sha256(octets), problemes };
}

/** Relit un export compressé ; `borne` limite la décompression. */
export function lireExport(gz: Uint8Array, borne: number = ENVOI_DECOMPRESSE_MAX): ExportLu {
  const { octets, probleme } = decompresserBorne(gz, borne);
  if (octets === undefined) return { problemes: [probleme as string] };
  const lu = lireOctetsExport(octets);
  if (lu.lignes === undefined) return { problemes: lu.problemes };
  return { lignes: lu.lignes, empreinte: lu.empreinte, tailles: { brut: octets.length, compresse: gz.length }, problemes: [] };
}
