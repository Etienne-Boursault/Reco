/**
 * Les créateurs signalés (⚠️ : accusation ou condamnation) : la seule règle de lecture du fichier curé à la main
 * `tools/data/creator-flags.json` (PR-SIGNALEMENTS, SIG-D2 à D4 ; « SD-Q1 B » d'Étienne, 1/1/2027).
 *
 * Ce sont des accusations contre des personnes : un fichier absent ou faux est refusé en entier, jamais lu comme
 * « aucun signalement ». Les problèmes nomment l'entrée par son rang, jamais par le nom de la personne.
 *
 * `tools/creator_flags.py` applique la même règle : la table `tests/fixtures/creator-flags-cas.json` joue les deux
 * (F2), et celle d'ici fait foi (SIG-D6).
 */
import { readFileSync } from 'node:fs';
import { estObjet } from './formes.ts';

export const SEVERITES_SIGNALEMENT = ['accusation', 'condamnation'] as const;
export type FlagSeverity = (typeof SEVERITES_SIGNALEMENT)[number];
/** La forme d'une source, au fichier comme à la publication. */
export const SOURCE_SIGNALEMENT = /^https:\/\/[^\s/]\S*$/;

/** Le signalement publié sur la ligne d'une œuvre (SIG-D1) : sans les noms. */
export type CreatorFlagPublie = Omit<CreatorFlag, 'names'>;

export interface CreatorFlag {
  /** Orthographes du créateur à faire correspondre (casse et accents ignorés). */
  names: string[];
  /** Texte factuel et sourcé affiché dans la bulle. */
  situation: string;
  /** L'adresse `https` de la source. */
  source: string;
  /** `accusation` (présomption d'innocence) ou `condamnation` : obligatoire, un oubli ne se devine pas. */
  severity: FlagSeverity;
}

/** Le fichier lu : un index par nom normalisé, ou des problèmes et aucun index. */
export type LectureSignalements =
  | { ok: true; index: ReadonlyMap<string, CreatorFlag> }
  | { ok: false; problemes: string[] };

const CLES: readonly string[] = ['names', 'situation', 'source', 'severity'];
const SEVERITES: readonly unknown[] = SEVERITES_SIGNALEMENT;

/**
 * Commandes, mise en forme invisible (inversion du sens de lecture, largeur nulle) et séparateurs de ligne : Étienne
 * lirait à l'écran autre chose que ce qui sera publié.
 */
const TROMPEUR = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const code = (c: string): string => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/** Normalise un nom pour la comparaison : minuscules, sans accents ni ponctuation. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Juge le contenu déjà lu du fichier. */
export function validerSignalements(valeur: unknown): LectureSignalements {
  if (!estObjet(valeur) || Object.keys(valeur).join() !== 'flags' || !Array.isArray(valeur.flags) || valeur.flags.length === 0) {
    return { ok: false, problemes: ['forme inattendue : `{ "flags": [...] }` avec au moins une entrée attendu'] };
  }
  const problemes: string[] = [];
  const index = new Map<string, CreatorFlag>();
  const rangs = new Map<string, number>();
  valeur.flags.forEach((entree: unknown, i) => {
    const rang = i + 1;
    const signaler = (quoi: string): void => void problemes.push(`entrée ${rang} : ${quoi}`);
    if (!estObjet(entree)) return signaler('n’est pas un objet');
    // Jugé avant le reste : `trim` et `\s` n'entendent pas ces caractères comme Python.
    const trompeur = (v: unknown, ou: string): boolean => {
      const c = typeof v === 'string' ? TROMPEUR.exec(v)?.[0] : undefined;
      if (c) signaler(`${ou} : caractère de commande ou invisible (${code(c)})`);
      return c !== undefined;
    };
    for (const cle of Object.keys(entree)) {
      if (!CLES.includes(cle)) signaler(`clé inconnue « ${Array.from(cle, (c) => (TROMPEUR.test(c) ? code(c) : c)).join('')} »`);
    }
    const { names, situation, source, severity } = entree;
    if (!Array.isArray(names) || names.length === 0) signaler('`names` vide ou absent');
    else {
      names.forEach((nom: unknown, j) => {
        if (trompeur(nom, `nom ${j + 1}`)) return;
        const cle = typeof nom === 'string' ? normalizeName(nom) : '';
        const autre = rangs.get(cle);
        if (!cle) signaler(`nom ${j + 1} vide une fois normalisé, ou pas un texte`);
        else if (autre !== undefined && autre !== rang) signaler(`nom ${j + 1} déjà déclaré par l’entrée ${autre}`);
        else {
          rangs.set(cle, rang);
          index.set(cle, entree as unknown as CreatorFlag);
        }
      });
    }
    if (!trompeur(situation, '`situation`') && (typeof situation !== 'string' || !situation.trim())) signaler('`situation` vide ou absente');
    if (!trompeur(source, '`source`') && (typeof source !== 'string' || !SOURCE_SIGNALEMENT.test(source))) signaler('`source` absente ou non https');
    if (!SEVERITES.includes(severity)) signaler('`severity` doit valoir « accusation » ou « condamnation »');
  });
  return problemes.length ? { ok: false, problemes } : { ok: true, index };
}

/** Lit et juge le fichier : absent ou illisible est un problème comme un autre. */
export function lireSignalements(chemin: string): LectureSignalements {
  let valeur: unknown;
  try {
    // UTF-8 strict, marque d'ordre gardée, comme Python : un fichier en latin-1 publierait une situation abîmée.
    valeur = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(chemin)));
  } catch (erreur) {
    // Le code seul : le message de `JSON.parse` recopie un extrait du fichier, donc des noms.
    const cause = (erreur as NodeJS.ErrnoException).code ?? 'JSON invalide';
    return { ok: false, problemes: [`fichier absent ou illisible (${cause})`] };
  }
  return validerSignalements(valeur);
}

/** Le signalement d'un créateur, ou `null`. */
export function signalementPour(index: ReadonlyMap<string, CreatorFlag>, nom: string | null | undefined): CreatorFlag | null {
  return (nom ? index.get(normalizeName(nom)) : undefined) ?? null;
}
