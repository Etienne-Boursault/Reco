/**
 * L'empreinte du catalogue et l'export complet (EMP, `03` § 2.2), et la clé
 * d'un lien (CLE-LIEN, `02` § 9). Le même module calcule l'empreinte sur
 * venus, sur le site et sur le poste ; ses résultats sont figés par les
 * vecteurs E00 à E04, K01 et K02.
 *
 * L'export est la suite, pour chaque table dans l'ordre de `TABLES` et pour
 * chaque ligne triée par sa clé (unités de code UTF-16, jamais
 * `localeCompare` : PR03-D18), de `<table> TAB <JSON canonique> LF`, en UTF-8.
 * Son SHA-256 est l'empreinte ; le catalogue vide a `e3b0c442…b855`.
 *
 * Choix qui peuvent surprendre (PR-03a, 15/11, M7) :
 * - une table absente vaut une table vide ; une table qui n'est pas des six
 *   lève `ErreurCatalogue`, qui la nomme. La référence Python de l'annexe
 *   ignore une table inconnue : le TypeScript est plus strict, aucun vecteur
 *   n'en dépend ;
 * - une ligne sans clé textuelle, ou deux lignes de même clé, lèvent aussi :
 *   le tri deviendrait arbitraire, et deux constructions pourraient donner
 *   deux empreintes ;
 * - `empreinteDeTextes` relit et recanonicalise chaque texte : une base qui a
 *   reformaté `donnees` (espaces, ordre des clés) donne la même empreinte
 *   (`05` § 4, « Empreinte »). PR-04 s'en sert, jamais d'une seconde version ;
 * - revue 1 de PR-04b-1 (16/11, F5) : un texte illisible, ou que la règle
 *   canonique refuse (un décimal, une substitution isolée, un entier hors
 *   plage, trop de niveaux), lève une `ErreurCatalogue` qui nomme la table,
 *   l'indice et le code, jamais le texte : le site range alors la base dans
 *   « invalide » au lieu de lever, et son journal ne recopie pas une donnée.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { canonique, ErreurCanonique } from './canonique.ts';
import { estObjet } from './formes.ts';

export const TABLES = ['sources', 'episodes', 'oeuvres', 'liens', 'citations', 'redirections'] as const;
export type Table = (typeof TABLES)[number];
/** La clé que porte `donnees` dans chaque table (`02` § 9). */
export const CLE: Readonly<Record<Table, string>> = {
  sources: 'id', episodes: 'guid', oeuvres: 'id', liens: 'id', citations: 'id', redirections: 'de',
};

/** Les lignes de chaque table ; une table absente est vide. */
export type Catalogue = Readonly<Partial<Record<Table, readonly unknown[]>>>;

export class ErreurCatalogue extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurCatalogue';
  }
}

const parCle = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function tablesConnues(noms: readonly string[]): void {
  for (const nom of noms) {
    if (!(TABLES as readonly string[]).includes(nom)) throw new ErreurCatalogue(`table inconnue : « ${nom} »`);
  }
}

function lignesTriees(table: Table, lignes: unknown): { cle: string; ligne: unknown }[] {
  if (lignes === undefined) return [];
  if (!Array.isArray(lignes)) throw new ErreurCatalogue(`table ${table} : ses lignes ne sont pas une liste`);
  const cle = CLE[table];
  const avecCle = lignes.map((ligne, i) => {
    const valeur = estObjet(ligne) ? ligne[cle] : undefined;
    if (typeof valeur !== 'string') throw new ErreurCatalogue(`table ${table} : la ligne ${i} n'a pas de clé « ${cle} » textuelle`);
    return { cle: valeur, ligne };
  });
  avecCle.sort((a, b) => parCle(a.cle, b.cle));
  for (let i = 1; i < avecCle.length; i += 1) {
    if (avecCle[i].cle === avecCle[i - 1].cle) throw new ErreurCatalogue(`table ${table} : deux lignes de clé « ${avecCle[i].cle} »`);
  }
  return avecCle;
}

/** Les octets de l'export complet : la suite que hache l'empreinte. */
export function octetsExport(catalogue: Catalogue): Buffer {
  tablesConnues(Object.keys(catalogue));
  const morceaux: string[] = [];
  for (const table of TABLES) {
    for (const { ligne } of lignesTriees(table, catalogue[table])) morceaux.push(`${table}\t${canonique(ligne)}\n`);
  }
  return Buffer.from(morceaux.join(''), 'utf8');
}

/** Le SHA-256, en hexadécimal, de l'export complet. */
export function empreinte(catalogue: Catalogue): string {
  return createHash('sha256').update(octetsExport(catalogue)).digest('hex');
}

/** L'empreinte du catalogue vide, `e3b0c442…b855` : la seule définition (tour 2 de la revue de PR-04b-1). */
export const EMPREINTE_VIDE = empreinte({});

/** L'empreinte de textes JSON, table par table, relus puis recanonicalisés. */
export function empreinteDeTextes(textes: Readonly<Record<string, readonly string[]>>): string {
  tablesConnues(Object.keys(textes));
  const catalogue: Partial<Record<Table, unknown[]>> = {};
  for (const table of TABLES) {
    const liste = textes[table];
    if (liste === undefined) continue;
    // Revue 1 de PR-03a, F4 (16/11) : une forme inattendue est nommée, jamais une TypeError.
    if (!Array.isArray(liste)) throw new ErreurCatalogue(`table ${table} : ses textes ne sont pas une liste`);
    catalogue[table] = liste.map((texte: unknown, i) => {
      if (typeof texte !== 'string') throw new ErreurCatalogue(`table ${table} : le texte ${i} n’est pas une chaîne`);
      let valeur: unknown;
      try {
        valeur = JSON.parse(texte);
      } catch {
        throw new ErreurCatalogue(`table ${table} : le texte ${i} n’est pas du JSON`);
      }
      try {
        canonique(valeur);
      } catch (e) {
        if (!(e instanceof ErreurCanonique)) throw e;
        throw new ErreurCatalogue(`table ${table} : le texte ${i} hors de la règle canonique (${e.code})`);
      }
      return valeur;
    });
  }
  return empreinte(catalogue);
}

/** La clé d'un lien : 16 premiers hex du SHA-256 de `canonique([oeuvreId, liste, url, region ?? ""])`. */
export function cleLien(lien: { oeuvreId: string; liste: string; url: string; region?: string }): string {
  const texte = canonique([lien.oeuvreId, lien.liste, lien.url, lien.region ?? '']);
  return createHash('sha256').update(texte, 'utf8').digest('hex').slice(0, 16);
}
