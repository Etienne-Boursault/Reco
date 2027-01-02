/**
 * Lecture défensive des données de la V1 pour la normalisation (règle C de
 * `05` § 0) : chaque valeur d'une autre forme que celle attendue est
 * signalée, puis lue comme absente. Rien ne s'arrête sur une donnée mal formée.
 */
import { estObjet, NATURES, STATUTS } from './formes.ts';
import type { Entree } from './invariants.ts';
import type { Json, Nature, Statut } from './modele.ts';
import { compter, signaler } from './valeurs.ts';
import type { Journal } from './valeurs.ts';

const parOrdre = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Indexe une collection par identifiant, le premier fichier par ordre de
 * chemin l'emportant, comme le vérificateur ; un fichier illisible, sans
 * identifiant ou en double est signalé.
 */
export function indexer(entrees: Entree[], cle: string, collection: string, journal: Journal): Map<string, Json> {
  const parId = new Map<string, Json>();
  for (const e of [...entrees].sort((a, b) => parOrdre(a.chemin, b.chemin))) {
    if (e.donnees === undefined) {
      signaler(journal, 'lecture', e.chemin, e.erreur ?? 'illisible');
      continue;
    }
    const id = e.donnees[cle];
    if (typeof id !== 'string' || id === '') signaler(journal, 'sans-id', e.chemin, `${collection} : ${cle} absent ou mal formé`);
    else if (parId.has(id)) signaler(journal, 'doublon', id, `${collection} : ${e.chemin} porte un identifiant déjà lu`);
    else parId.set(id, e.donnees);
  }
  return parId;
}

/** Les lecteurs d'une donnée, liés à son entité et au journal. */
export function lecteur(d: Json, entite: string, journal: Journal) {
  const mauvais = (champ: string, attendu: string, source: Json = d): undefined => {
    signaler(journal, 'type-champ', entite, `${champ} : ${JSON.stringify(source[champ])?.slice(0, 80)} au lieu ${attendu}`);
    return undefined;
  };
  return {
    texte(champ: string, source: Json = d): string | undefined {
      const v = source[champ];
      if (v === undefined || typeof v === 'string') return v;
      return mauvais(champ, 'd’un texte', source);
    },
    entier(champ: string): number | undefined {
      const v = d[champ];
      if (v === undefined || (typeof v === 'number' && Number.isInteger(v))) return v;
      return mauvais(champ, 'd’un entier');
    },
    textes(champ: string): string[] | undefined {
      const v = d[champ];
      if (v === undefined) return undefined;
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
      return mauvais(champ, 'd’une liste de textes');
    },
    objet(champ: string): Json | undefined {
      const v = d[champ];
      if (v === undefined || estObjet(v)) return v;
      return mauvais(champ, 'd’un objet');
    },
    liste(champ: string): unknown[] | undefined {
      const v = d[champ];
      if (v === undefined || Array.isArray(v)) return v;
      return mauvais(champ, 'd’une liste');
    },
    /** R-V5 : `kind` toujours écrit ; absent, il vaut `reco`, et la correction est comptée. */
    nature(): Nature {
      const v = d.kind;
      if ((NATURES as readonly unknown[]).includes(v)) return v as Nature;
      if (v === undefined) compter(journal, 'R-V5 kind');
      else mauvais('kind', '« reco » ou « citation »');
      return 'reco';
    },
    /** R-V5 : `status` toujours écrit ; absent, il vaut `draft`, comme dans le schéma. */
    statut(): Statut {
      const v = d.status;
      if ((STATUTS as readonly unknown[]).includes(v)) return v as Statut;
      if (v === undefined) compter(journal, 'R-V5 status');
      else mauvais('status', 'd’un statut');
      return 'draft';
    },
  };
}

/** Plateformes ou bouche-trous pris pour un créateur : signalés, jamais recopiés (ADR 0055, C2). */
export const CREATEURS_SUSPECTS = [
  'youtube', 'netflix', 'disney+', 'disney plus', 'hbo', 'apple tv+', 'prime video', 'canal+', 'arte',
  'spotify', 'deezer', 'twitch', 'tf1', 'france 2', 'm6', 'non précisé', 'inconnu', 'dailyo',
] as const;

export function createurSuspect(createur: unknown): boolean {
  if (typeof createur !== 'string') return false;
  const c = createur.trim().toLocaleLowerCase('fr');
  return CREATEURS_SUSPECTS.some((p) => c === p || c.startsWith(`${p} (`));
}
