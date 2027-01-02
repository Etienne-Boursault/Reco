/**
 * Les écarts de la normalisation et la façon de les trancher (`02` § 3.2, § 3.3).
 *
 * - C1, la même chose écrite autrement : une correction de représentation sans
 *   effet sur une page est faite et comptée (`valeurs.ts`). Celle qui change ce
 *   qu'une page montre (une forme d'adresse, un libellé, un ordre) attend
 *   l'approbation de la liste des règles C1 au lot 1 : c'est un écart.
 * - C2, une seule copie porte la valeur : la règle « on la garde » est décidée
 *   (`02` § 3.2), elle s'applique ; un créateur suspect venu de la fiche ne
 *   reçoit pas de proposition.
 * - C3, deux valeurs : une proposition, jamais appliquée sans décision, sauf
 *   les deux règles que la documentation a déjà tranchées, l'étoile « la reco
 *   fait foi » (DV-04 A) et les types réunis (E6 A).
 *
 * Un écart non appliqué garde la valeur du propriétaire dans le modèle, et la
 * reco garde la sienne dans sa vue (le gel) : rien ne change à l'écran sans
 * décision.
 */
import { dateValide } from './formes.ts';
import { stable } from './modele.ts';

/**
 * Les contrôles d'en-tête d'un fichier de décisions (`02` § 3.3) que partagent
 * les lots 5 et 6 : le lot attendu, la règle quand elle est écrite, le rôle qui
 * décide et la date. Le lot 4, qui accepte aussi un lot en texte, garde les siens.
 */
export function problemesEnTete(d: Record<string, unknown>, lot: number, regle?: string): string[] {
  const p: string[] = [];
  if (d.lot !== lot) p.push(`fichier de décisions du lot ${JSON.stringify(d.lot)} : le lot ${lot} est attendu`);
  if (regle !== undefined && d.regle !== undefined && d.regle !== regle) p.push(`regle ${JSON.stringify(d.regle)} : le lot ${lot} tranche des écarts ${regle}`);
  return [...p, ...problemesRoleEtDate(d)];
}

/** Le rôle qui décide et la date de la décision, que tout fichier de décisions porte (`02` § 3.3), lot 4 compris. */
export function problemesRoleEtDate(d: Record<string, unknown>): string[] {
  const p: string[] = [];
  if (typeof d.decidePar !== 'string' || d.decidePar === '') p.push('decidePar manque : le rôle qui décide (02 § 3.3)');
  if (!dateValide(d.le)) p.push('le manque ou n’est pas une date : la date de la décision, AAAA-MM-JJ');
  return p;
}

/**
 * Un en-tête faux ne rend aucune décision, ni rôle, ni date : un appelant qui oublierait
 * `problemes` n'appliquerait rien. Commune aux lecteurs des lots 4, 5 et 6.
 */
export function selonEnTete<T extends object>(enTete: readonly string[], d: Record<string, unknown>, lues: T, vides: T): T & { le?: string; decidePar?: string } {
  return enTete.length > 0 ? { ...vides } : { ...lues, le: d.le as string, decidePar: d.decidePar as string };
}

export type ClasseModele = 'C1' | 'C2' | 'C3';

/**
 * `decide` (par défaut) : seules les règles déjà décidées et les décisions
 * reçues s'appliquent. `simulation` : toute proposition s'applique, pour en
 * mesurer l'effet ; ce n'est pas une décision.
 */
export type Mode = 'decide' | 'simulation';

export interface EcartModele {
  /** `<entité>|<champ>` : la clé d'une décision dans un fichier d'arbitrage. */
  cle: string;
  classe: ClasseModele;
  sorte: 'oeuvre' | 'citation';
  entite: string;
  champ: string;
  valeurs: { source: string; valeur: unknown }[];
  /** Absente : aucune règle ne propose de valeur, la décision revient à l'éditeur. */
  proposition?: unknown;
  regle: string;
  /** La documentation a déjà tranché la règle qui fait la proposition. */
  decidee: boolean;
  appliquee: boolean;
  /**
   * La valeur que le modèle retient diffère de celle du propriétaire dans la
   * V1 : la fiche ou la mention change, et elle est listée (une citation
   * publique ne change jamais sans être comptée).
   */
  proprietaireChange: boolean;
  lot: number;
  /** Les recos dont la vue change parce que l'écart est appliqué. */
  cartesChangees: string[];
  /** Les recos dont la vue garde sa valeur, l'écart étant en attente. */
  cartesGelees: string[];
}

export interface SpecEcart {
  classe: ClasseModele;
  sorte: 'oeuvre' | 'citation';
  entite: string;
  champ: string;
  valeurs: { source: string; valeur: unknown }[];
  /** La valeur du propriétaire, gardée tant que l'écart n'est pas appliqué. */
  garde: unknown;
  proposition?: unknown;
  regle: string;
  decidee: boolean;
  lot: number;
}

export type Arbitre = (spec: SpecEcart) => unknown;

/**
 * Enregistre un écart et rend la valeur que le modèle retient : la décision
 * reçue pour sa clé, sinon la proposition si elle s'applique, sinon la valeur
 * du propriétaire.
 */
export function creerArbitre(ecarts: Map<string, EcartModele>, mode: Mode, decisions: ReadonlyMap<string, unknown>): Arbitre {
  return (s) => {
    const cle = `${s.entite}|${s.champ}`;
    const decide = decisions.has(cle);
    const appliquee = decide || (s.proposition !== undefined && (mode === 'simulation' || s.decidee));
    const { garde, proposition, ...reste } = s;
    const valeur = decide ? decisions.get(cle) : appliquee ? proposition : garde;
    ecarts.set(cle, {
      ...reste, ...(proposition === undefined ? {} : { proposition }), cle, appliquee,
      proprietaireChange: stable(valeur) !== stable(garde), cartesChangees: [], cartesGelees: [],
    });
    return valeur;
  };
}

const absente = (v: unknown): boolean =>
  v === undefined || (Array.isArray(v) && v.length === 0);

/**
 * La valeur la plus fréquente des recos ; à égalité, celle de la reco de
 * l'épisode le plus récent (règle de l'essai, `poc/lib/normaliser.mjs`).
 */
export function majorite(valeurs: { source: string; valeur: unknown }[], rang: (source: string) => number): unknown {
  const parValeur = new Map<string, { valeur: unknown; n: number; rang: number }>();
  for (const { source, valeur } of valeurs) {
    if (absente(valeur)) continue;
    const k = JSON.stringify(valeur);
    const e = parValeur.get(k) ?? { valeur, n: 0, rang: -Infinity };
    e.n += 1;
    e.rang = Math.max(e.rang, rang(source));
    parValeur.set(k, e);
  }
  const tri = [...parValeur.values()].sort((a, b) => b.n - a.n || b.rang - a.rang);
  return tri[0]?.valeur;
}
