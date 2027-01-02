/**
 * La décision au démarrage du site de la V2 (TEMOIN, TEMOIN-PERDU, N-01, I-8 ;
 * `03` § 8.2 ; plan PR-04 § 5.5 ; `annexes/instantane-base.md` § 4.2) : avec la
 * source `base`, la seule, ce que le site sert, de la base, de la copie locale
 * ou de rien (503), d'après les trois entrées lues au démarrage et à chaque nouvel
 * essai de 30 s : la base, la copie et le témoin de validation. Une fonction
 * pure et totale : elle ne lit rien, elle range. Les lectures sont à
 * `lecture.ts` et `donneesSite.ts`, le service qui l'appelle à 04b-2.
 *
 * Les prédicats sont ceux de l'annexe :
 * - `aJour(n, e)` : `n > nT`, ou `n = nT` et `e = eT`, le témoin lu ;
 * - `conflit` : base saine et copie intègre au même numéro, d'empreintes
 *   différentes (deux contenus sous un même numéro) ;
 * - la base passe avant la copie ; sinon la copie ; sinon 503.
 *
 * Choix qui peuvent surprendre :
 * - PR04-D12 (le coordinateur, 16/11, relecture 1 du plan ; étendue à la
 *   ligne 8 au § 16, point 5) : sans témoin lisible, une base saine au moins
 *   au numéro de la copie, et de même empreinte à numéro égal, est servie,
 *   état `degrade`, cause `temoin-perdu` (lignes 8 et 9). `03` § 8.2 ne le dit
 *   que de la copie, qu'un témoin perdu interdit de servir ;
 * - N-01 A : sans rien à servir, un 503, jamais un autre catalogue ; I-8 : un
 *   503 n'est jamais un catalogue vide ;
 * - l'état public est l'union des causes (PR04-D26) : `degrade` dès qu'une
 *   cause est présente. `vide` n'est rendu que si rien n'a jamais été publié
 *   (ligne 23). Les causes de la décision sont fixées par PR04-D54 (§ 18 du
 *   plan) : les lignes 16 à 20 portent `deux-contenus` (§ 16, point 4), et la
 *   ligne 10, le même conflit sans témoin, aussi ;
 * - PR04-D58 : la décision rend aussi le numéro de sa ligne, pour le journal
 *   et pour le test de totalité ; une entrée d'une classe inconnue, ou un
 *   numéro qui n'est pas un entier sûr ≥ 1, lève : c'est un défaut du code qui
 *   l'appelle, jamais un repli (F4).
 */

/** Ce que la lecture de la base a donné (`lirePublication`, puis `construireInstantane`). */
export type EntreeBase =
  | { classe: 'saine'; numero: number; empreinte: string }
  | { classe: 'vide' }
  | { classe: 'injoignable' | 'migration-echec' | 'invalide'; motif: string };
export type EntreeCopie = { classe: 'absente' } | { classe: 'illisible'; motif: string } | { classe: 'integre'; numero: number; empreinte: string };
export type EntreeTemoin = { classe: 'absent' } | { classe: 'illisible'; motif: string } | { classe: 'lu'; numero: number; empreinte: string };

export type Entrees =
  | { source: 'base'; base: EntreeBase; copie: EntreeCopie; temoin: EntreeTemoin }
  | { source: 'invalide'; motif: string };

/** Les causes de l'état, dans l'ordre où elles sont rendues. */
export const CAUSES = [
  'base-perdue', 'migration-echec', 'lecture-refusee', 'base-vide', 'base-en-retard', 'deux-contenus',
  'temoin-illisible', 'temoin-perdu', 'copie-illisible', 'origine-copie', 'configuration',
] as const;
export type Cause = (typeof CAUSES)[number];

export interface Decision {
  /** La ligne de la table de l'annexe, pour la source `base`. */
  ligne?: number;
  servi: 'base' | 'copie' | null;
  etat: 'ok' | 'degrade' | 'vide';
  /** Le motif de la ligne, à journaliser ; absent quand rien n'est à dire. */
  motif?: string;
  causes: { cause: Cause; motif: string }[];
}

type Couple = { numero: number; empreinte: string };

const MOTIFS: Readonly<Record<number, string>> = {
  2: 'témoin illisible',
  5: 'base de même numéro que le témoin, autre empreinte',
  6: 'base en retard sur le témoin',
  7: 'copie illisible, sans témoin',
  8: 'témoin perdu',
  9: 'témoin perdu',
  10: 'deux contenus sous un même numéro, sans témoin',
  11: 'copie plus récente sans témoin',
  13: 'base en retard sur le témoin (la copie l’est aussi)',
  15: 'base et copie en retard sur le témoin',
  16: 'copie d’un autre contenu au même numéro',
  17: 'base d’un autre contenu au même numéro',
  18: 'trois contenus au même numéro',
  19: 'deux contenus sous un même numéro',
  20: 'base et copie en retard sur le témoin',
  21: 'base en retard sur la copie',
  22: 'base et copie en retard sur le témoin',
  23: 'aucune publication encore',
  24: 'base vide, alors qu’un témoin dit qu’une publication a existé',
  25: 'base vide, copie illisible',
  27: 'copie sans témoin',
  29: 'copie en retard sur le témoin',
};
const MOTIF_B: Readonly<Record<string, string>> = {
  injoignable: 'base injoignable', 'migration-echec': 'migrations en échec', invalide: 'lecture de la base refusée', vide: 'base vide',
};
const CAUSE_B: Readonly<Record<string, Cause>> = {
  injoignable: 'base-perdue', 'migration-echec': 'migration-echec', invalide: 'lecture-refusee', vide: 'base-vide',
};

function exigerCouple(quoi: string, x: Couple): void {
  if (!Number.isSafeInteger(x.numero) || x.numero < 1 || typeof x.empreinte !== 'string') {
    throw new TypeError(`choisirSource : ${quoi} sans numéro entier ≥ 1 ni empreinte`);
  }
}

function exigerClasse(quoi: string, classe: unknown, admises: readonly string[]): void {
  if (!admises.includes(classe as string)) throw new TypeError(`choisirSource : classe inconnue pour ${quoi} : ${String(classe)}`);
}

const aJour = (t: Couple, x: Couple): boolean => x.numero > t.numero || (x.numero === t.numero && x.empreinte === t.empreinte);
const comparer = (a: number, b: number): '<' | '=' | '>' => (a < b ? '<' : a === b ? '=' : '>');

/** La ligne de la table : une seule pour chaque combinaison (le test de totalité, DEM-T, le vérifie). */
function ligneDe(b: EntreeBase, c: EntreeCopie, t: EntreeTemoin): number {
  if (b.classe === 'saine') {
    if (c.classe !== 'integre') {
      if (t.classe !== 'lu') return c.classe === 'illisible' ? 7 : t.classe === 'absent' ? 1 : 2;
      return { '>': 3, '=': b.empreinte === t.empreinte ? 4 : 5, '<': 6 }[comparer(b.numero, t.numero)];
    }
    if (t.classe !== 'lu') return { '>': 8, '=': b.empreinte === c.empreinte ? 9 : 10, '<': 11 }[comparer(b.numero, c.numero)];
    if (c.numero < b.numero) return aJour(t, b) ? 12 : 13;
    if (c.numero > b.numero) return aJour(t, c) ? 21 : 22;
    if (c.empreinte === b.empreinte) return aJour(t, b) ? 14 : 15;
    if (t.numero < b.numero) return 19;
    if (t.numero > b.numero) return 20;
    return t.empreinte === b.empreinte ? 16 : t.empreinte === c.empreinte ? 17 : 18;
  }
  if (c.classe !== 'integre') {
    if (b.classe !== 'vide') return 26;
    if (c.classe === 'illisible') return 25;
    return t.classe === 'absent' ? 23 : 24;
  }
  if (t.classe !== 'lu') return 27;
  return aJour(t, c) ? 28 : 29;
}

function depuisBase(b: EntreeBase, c: EntreeCopie, t: EntreeTemoin): Decision {
  exigerClasse('la base', b.classe, ['saine', 'vide', 'injoignable', 'migration-echec', 'invalide']);
  exigerClasse('la copie', c.classe, ['absente', 'illisible', 'integre']);
  exigerClasse('le témoin', t.classe, ['absent', 'illisible', 'lu']);
  const saine = b.classe === 'saine' ? b : undefined;
  const integre = c.classe === 'integre' ? c : undefined;
  const lu = t.classe === 'lu' ? t : undefined;
  if (saine) exigerCouple('la base saine', saine);
  if (integre) exigerCouple('la copie intègre', integre);
  if (lu) exigerCouple('le témoin lu', lu);

  const conflit = saine !== undefined && integre !== undefined && saine.numero === integre.numero && saine.empreinte !== integre.empreinte;
  const baseServable = saine !== undefined
    && (lu === undefined || aJour(lu, saine))
    && (integre === undefined || saine.numero >= integre.numero)
    && (!conflit || (lu !== undefined && lu.numero === saine.numero));
  const copieServable = integre !== undefined && lu !== undefined && aJour(lu, integre) && (!conflit || lu.numero === integre.numero);
  const servi = baseServable ? 'base' : copieServable ? 'copie' : null;
  const ligne = ligneDe(b, c, t);

  const causes: { cause: Cause; motif: string }[] = [];
  const poser = (cause: Cause, motif: string): void => void causes.push({ cause, motif });
  if (b.classe !== 'saine' && ligne !== 23) poser(CAUSE_B[b.classe], b.classe === 'vide' ? 'base au numéro 0' : b.motif);
  if (saine && ((lu && !aJour(lu, saine)) || (integre && saine.numero < integre.numero))) {
    poser('base-en-retard', [`base ${saine.numero}`, lu && `témoin ${lu.numero}`, integre && `copie ${integre.numero}`].filter(Boolean).join(', '));
  }
  if (conflit) poser('deux-contenus', `base et copie au numéro ${(saine as Couple).numero}, d’empreintes différentes`);
  if (t.classe === 'illisible') poser('temoin-illisible', t.motif);
  if (integre && !lu) poser('temoin-perdu', `copie ${integre.numero} sans témoin lisible`);
  if (c.classe === 'illisible') poser('copie-illisible', c.motif);
  if (servi === 'copie') poser('origine-copie', `copie ${integre?.numero} servie`);
  causes.sort((x, y) => CAUSES.indexOf(x.cause) - CAUSES.indexOf(y.cause));

  const motif = MOTIFS[ligne]
    ?? (ligne === 26 ? `${MOTIF_B[b.classe]}, copie ${c.classe}` : ligne === 28 ? MOTIF_B[b.classe] : undefined);
  const decision: Decision = { ligne, servi, etat: ligne === 23 ? 'vide' : causes.length > 0 ? 'degrade' : 'ok', causes };
  if (motif !== undefined) decision.motif = motif;
  return decision;
}

/** Ce que le site sert au démarrage, d'après la source configurée et ce qu'il a lu. */
export function choisirSource(entrees: Entrees): Decision {
  switch (entrees.source) {
    case 'base':
      return depuisBase(entrees.base, entrees.copie, entrees.temoin);
    case 'invalide':
      return { servi: null, etat: 'degrade', motif: 'configuration fausse', causes: [{ cause: 'configuration', motif: entrees.motif }] };
    default:
      throw new TypeError(`choisirSource : source inconnue : ${String((entrees as { source: unknown }).source)}`);
  }
}
