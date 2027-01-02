/**
 * Les commandes de lecture `ecran` et `vue` (plan PR-07b § 1.5, 07b-5a, tranche 5.2a-2 ; `03` § 5) : ce que l'écran
 * « Publier » montre, rendu en `donnees` de la ligne de sortie ; `principal` les branche en 5.2b.
 *
 * Choix qui peuvent surprendre :
 * - PR07b-D29 (22/11) : des lectures, hors de l'interrupteur ; rien n'est écrit sous `publication/` (ECRAN-1).
 * - PR07b-D35 (22/11) : `ecran` rend C, l'envoi en cours, les blocages et leur motif, et ne choisit jamais une
 *   préparation ; seule `vue` en montre une, celle qu'on lui nomme.
 * - PR07b-D38 (22/11) : `vue` ne lit rien avant `formeDuNom`, que `vuePreparation` juge en premier.
 * - Décision PR07b-5.1-a c (23/11) : `EnvoiImpossible` et `ErreurDossier` sont rendus comme un refus dit ; toute autre
 *   erreur remonte, jamais maquillée en refus (F4). Un blocage illisible (posé à la main) garde son nom, et son motif
 *   dit pourquoi on ne le lit pas.
 *
 * PR-07b-7, tranche 7.1 (23/11 ; plan § 1.7, T-SORTIE ; PR07b-D29) : `historique <depuis>`, une lecture comme `ecran` : 30
 * publications confirmées (D45 : la dernière ligne de chaque envoi), de la plus récente, à partir du rang `depuis` (0 : la
 * dernière) ; un refus n'y est pas. Chaque ligne dit le résumé de son approbation, son motif sans approbation au registre,
 * « remise, sans approbation » pour une remise (qui n'en a jamais, D36 ; la ligne ne dit pas si elle était automatique ou manuelle, d'où pas « automatique ») ; `suite` dit s'il en reste de plus anciennes.
 *
 * PR-07b-8, tranche 8.3 (23/11 ; plan § 1.8, T-CONFLIT § 3.15 ; PR07b-D19, D20, D36, D40) : `recuperation` dit ce que l'écran
 * montre sous `BLOQUE-RECUPERATION`, un cas par ligne de K1 à K7, sans rien écrire. Choix qui peuvent surprendre :
 * - `ecran` ne connaît pas la dernière issue `bloque` : le conflit lu est le seul `*.conflit.json` présent ; plusieurs : K4.
 * - La case « j'accepte l'écart » existe si et seulement si `cas` vaut `defauts` (K3, L2 à L4) : ni sous K5, ni sous K7, où
 *   `defauts.json` peut pourtant se lire, car un conflit est alors en jeu ; Python n'a aucune règle à refaire (F2).
 * - K7 se juge sur la présence de `defauts.json`, lisible ou non : le fichier est là ; l'écran dit que lever le blocage l'efface.
 *
 * PR07b-8.T1-a (23/11, revue 07b-8 tour 1) :
 * - T1-2 : le conflit rendu est plafonné à `PLAFOND_VUE` entités (D39), `plus` dit le reste ; le fichier du disque reste entier. Le
 *   motif d'un blocage, qui nomme chaque entité, est borné à `MOTIF_MAX` à la lecture (`borner`), pas à l'écriture : l'alerte et
 *   le fichier du blocage gardent tout ce que la commande a dit. Sans cela, au-delà de `SORTIE_MAX` le fils est tué et l'écran, avec lui.
 * - T1-4 : le motif d'un contrôle en défaut offre d'« accepter l'écart » ; sans `RECUPERATION-EN-ATTENTE`, cette offre est retirée.
 * - T1-5 : `acceptable` (défauts, avec `RECUPERATION-EN-ATTENTE` posé et fichier, comme la garde de `lever`) est calculé ici ; Python le lit (F2).
 *
 * PR-07b-R1, tranche R1.4 (23/11 ; PR07bR-D4, C-2, D-3) : le motif passe par `motifAffiche` après `recuperationDe`, dont il lit `acceptable`,
 * puis par `borner` : l'offre d'accepter n'est plus dite hors de K3 acceptable, ni « le contrôle se refait » sans `RECUPERATION-EN-ATTENTE`.
 *
 * PR-07b-R2, tranche R2.2 (23/11 ; plan PR-07b-R § 3.10, B1 à B5 ; PR07bR-D13, T2-4, L-9, M-5) : K3 montre au plus `PLAFOND_VUE` défauts
 * de `DEFAUT_MAX` caractères, et `defauts.json` de plus de `DEFAUTS_OCTETS_MAX` n'est pas lu (K6) : sans cela, la sortie dépassait
 * `SORTIE_MAX` et l'écran tombait. Des défauts coupés ne s'acceptent pas : la case ne vaut que pour ce qui est montré (T1-1). Leur compte
 * a son champ, `defautsCoupes`, car `plus` est propre aux conflits, où le client exige `plusImpossibles`.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { BLOQUE, estFichier, motifAffiche } from './blocages.ts';
import { rangSur } from './borner.ts';
import { blocagePresent, chemins, ErreurDossier, lireJson, raisonDe } from './dossier.ts';
import { arriveeDe, enCours, EnvoiImpossible } from './envoi.ts';
import { DEFAUT_MAX, DEFAUTS_OCTETS_MAX, FICHIER_DEFAUTS, SCHEMA_CONFLIT, SCHEMA_DEFAUTS, SUFFIXE_CONFLIT } from './fichiersConflit.ts';
import { confirmees, ligneDeC, lireApprobations, lirePublications } from './registres.ts';
import type { LignePublication, Point } from './registres.ts';
import { etatDesRetraits } from './retraits.ts';
import type { Resultat } from './retraits.ts';
import { PLAFOND_VUE, vuePreparation } from './vuePreparation.ts';
import type { Vue } from './vuePreparation.ts';

/** Ce que rend `ecran` en `donnees` ; la source est celle de la commande, que l'écran compare à la sienne (PR07b-D33). */
export interface Ecran {
  source: string; c: LignePublication | null;
  envois: { envoiId: string; arrivee: Point | null }[];
  blocages: { nom: string; le: string | null; motif: string }[];
  /** T2-1, T2-2 : l'état des retraits, à part ; son défaut est dit ici et n'arrête pas le reste. */
  retraits: { erreur: string } | { ok: true };
  /** T-CONFLIT : `null` sans `BLOQUE-RECUPERATION` (K1). */
  recuperation: Recuperation | null;
}
type Conflit = z.infer<typeof SCHEMA_CONFLIT>;
/** T2-4 : `enPlus` : les défauts au-delà du plafond ; `tronques` : ceux montrés mais coupés ; `sansFichier` : `RECUPERATION-EN-ATTENTE` n'est pas posé en fichier. */
export interface DefautsCoupes { enPlus: number; tronques: number; sansFichier: boolean }
/** Une ligne de T-CONFLIT chacun ; le motif de K4, K5 et K6 est celui de `blocages`. */
export type Recuperation =
  | { cas: 'conflit'; conflit: Conflit; plus: number; plusImpossibles: number } // K2 ; `plus` : les entités au-delà du plafond, absentes de `conflit`, `plusImpossibles` : dont les impossibles (T2-2)
  | { cas: 'defauts'; defauts: string[]; defautsCoupes: DefautsCoupes; acceptable: boolean } // K3 : le seul cas qui propose « j'accepte l'écart », si `acceptable`
  | { cas: 'motif' } // K4
  | { cas: 'conflit-illisible'; fichier: string } // K5
  | { cas: 'defauts-illisibles'; fichier: string } // K6
  | { cas: 'conflit-et-defauts'; conflit: Conflit; plus: number; plusImpossibles: number }; // K7
/** Un blocage posé par `poser` (`blocages.ts`). */
const BLOCAGE = z.strictObject({ v: z.literal(1), le: z.string(), motif: z.string() });

/** La longueur au plus d'un motif rendu (T1-2) : une page de texte, sans compter ce que dit le fichier du blocage. */
export const MOTIF_MAX = 2000;

/**
 * Un motif trop long garde sa tête (les défauts) et sa fin (la conduite, la panne « défauts non écrits »), et coupe le milieu :
 * « … N caractères de plus … », N étant ce qui est réellement coupé (PR07b-8.T2-a, T2-1). Le résultat tient dans `MOTIF_MAX`,
 * marque comprise ; une coupe ne tombe jamais au milieu d'une paire de substituts (T2-3 : un demi-substitut ne s'encode plus
 * en UTF-8 et faisait échouer tout l'écran).
 */
function borner(motif: string): string {
  if (motif.length <= MOTIF_MAX) return motif;
  const marque = (n: number): string => ` … ${n} caractères de plus … `;
  const garde = MOTIF_MAX - marque(motif.length).length; // N est plus petit que la longueur : sa marque tient dans cette place
  const fin = Math.floor(garde / 2);
  const tete = rangSur(motif, garde - fin);
  const coupe = motif.length - fin;
  const debutFin = rangSur(motif, coupe) === coupe ? coupe : coupe + 1; // la fin avance, sinon le résultat dépasserait `MOTIF_MAX`
  return `${motif.slice(0, tete)}${marque(debutFin - tete)}${motif.slice(debutFin)}`;
}

/** Le conflit rendu : `PLAFOND_VUE` entités au plus, le nombre des autres, et combien de celles-ci sont des impossibles (D39, T2-2). */
const plafonne = (conflit: Conflit): { conflit: Conflit; plus: number; plusImpossibles: number } => {
  const coupees = conflit.entites.slice(PLAFOND_VUE);
  return { conflit: { ...conflit, entites: conflit.entites.slice(0, PLAFOND_VUE) }, plus: coupees.length, plusImpossibles: coupees.filter((e) => 'raison' in e).length };
};

/** K3 (T2-4) : les défauts montrés, ce qui en est coupé, et `acceptable` : la garde de `lever`, et rien de coupé. */
function k3(defauts: string[], attente: boolean): Extract<Recuperation, { cas: 'defauts' }> {
  const montres = defauts.slice(0, PLAFOND_VUE);
  const enPlus = defauts.length - montres.length;
  const tronques = montres.filter((x) => x.length > DEFAUT_MAX).length;
  return {
    cas: 'defauts',
    defauts: montres.map((x) => (x.length > DEFAUT_MAX ? `${x.slice(0, rangSur(x, DEFAUT_MAX - 1))}…` : x)),
    defautsCoupes: { enPlus, tronques, sansFichier: !attente },
    acceptable: attente && enPlus === 0 && tronques === 0,
  };
}

/** Les deux arrêts nommés du publieur, rendus comme un refus dit ; toute autre erreur remonte. */
function dite(e: unknown): Resultat {
  if (e instanceof EnvoiImpossible || e instanceof ErreurDossier) return { fait: false, texte: e.message };
  throw e;
}

/**
 * L'état des retraits pour l'écran (T2-1, T2-2 ; PR07b-5a-T2). Absent alors que C est nul : un dossier neuf, pas une erreur.
 * Absent avec C, d'une autre source, ou journal en défaut : une erreur dite ici (F4). En essai : cette lecture n'écrit rien (D29).
 */
function retraitsDe(d: string, source: string, c: LignePublication | null): Ecran['retraits'] {
  if (c === null && !existsSync(chemins(d).retraits)) return { ok: true };
  try {
    etatDesRetraits(d, source, { essai: true });
    return { ok: true };
  } catch (e) {
    return { erreur: dite(e).texte };
  }
}

/** K2 à K7, sous `BLOQUE-RECUPERATION` : un fichier coupé ou hors schéma est dit illisible, jamais une liste vide (F4). */
function recuperationDe(d: string, ecrire: (ligne: string) => void, attente: boolean): Recuperation {
  const imports = join(d, 'imports');
  const lire = <S extends z.ZodType>(nom: string, schema: S, octetsMax = Infinity): z.infer<S> | null => {
    try {
      if (statSync(join(imports, nom)).size > octetsMax) throw new ErreurDossier(`imports/${nom} : plus de ${octetsMax} octets, non lu`);
      return lireJson(join(imports, nom), schema, `imports/${nom}`);
    } catch (e) {
      ecrire(`[publieur] ${(e as Error).message}`);
      return null;
    }
  };
  let noms: string[];
  try {
    noms = existsSync(imports) ? readdirSync(imports).filter((n) => n.endsWith(SUFFIXE_CONFLIT)).sort() : [];
  } catch (e) {
    ecrire(`[publieur] imports/ : la lecture du dossier échoue (${raisonDe(e)})`);
    return { cas: 'conflit-illisible', fichier: 'imports/' };
  }
  if (noms.length > 1) {
    ecrire(`[publieur] imports/ : plusieurs conflits (${noms.join(', ')}), aucun choisi : l’écran dit le motif du blocage`);
    return { cas: 'motif' };
  }
  const aDesDefauts = existsSync(join(imports, FICHIER_DEFAUTS));
  if (noms.length === 1) {
    const nom = noms[0];
    const conflit = lire(nom, SCHEMA_CONFLIT.refine((c) => `${c.numero}${SUFFIXE_CONFLIT}` === nom)); // F17 : le numéro du nom
    if (conflit === null) return { cas: 'conflit-illisible', fichier: `imports/${nom}` };
    if (!aDesDefauts) return { cas: 'conflit', ...plafonne(conflit) };
    ecrire(`[publieur] imports/${nom} et imports/${FICHIER_DEFAUTS} présents ensemble : un arrêt les a laissés, l’écran montre le conflit`);
    return { cas: 'conflit-et-defauts', ...plafonne(conflit) };
  }
  if (!aDesDefauts) return { cas: 'motif' };
  const lus = lire(FICHIER_DEFAUTS, SCHEMA_DEFAUTS, DEFAUTS_OCTETS_MAX);
  return lus === null ? { cas: 'defauts-illisibles', fichier: `imports/${FICHIER_DEFAUTS}` } : k3(lus.defauts, attente);
}

/** L'état de `d` (`publication/`) pour l'écran, sans aucune préparation ; `ecrire` : le journal (la sortie d'erreur). */
export function ecran(d: string, source: string, ecrire: (ligne: string) => void = console.error): Resultat & { donnees?: Ecran } {
  try {
    const c = ligneDeC(lirePublications(d)) ?? null;
    const retraits = retraitsDe(d, source, c);
    const envois = enCours(d).map((envoiId) => ({ envoiId, arrivee: arriveeDe(d, envoiId) ?? null }));
    const blocages = blocagePresent(d).map((nom) => {
      try {
        const b = lireJson(join(d, nom), BLOCAGE);
        return { nom, le: b.le, motif: b.motif };
      } catch (e) {
        return { nom, le: null, motif: dite(e).texte };
      }
    });
    const posee = (nom: string): boolean => blocages.some((b) => b.nom === nom);
    const attente = posee(BLOQUE.recuperation) && estFichier(d, BLOQUE.recuperation); // T1-5 : la garde de `lever` (R-14)
    const recuperation = posee(BLOQUE.recuperationBloquee) ? recuperationDe(d, ecrire, attente) : null; // K1 : rien n'est lu
    const acceptable = recuperation?.cas === 'defauts' && recuperation.acceptable;
    for (const b of blocages) b.motif = borner(motifAffiche(b.motif, { attentePosee: posee(BLOQUE.recuperation), acceptable })); // T1-2, PR07bR-D4
    const texte = [
      `C : ${c === null ? 'aucune publication confirmée' : `n° ${c.numero} du ${c.le} (${c.cleId})`}`,
      `envoi en cours : ${envois.map((e) => `${e.envoiId}${e.arrivee === null ? ' (illisible)' : ` vers le n° ${e.arrivee.numero}`}`).join(', ') || 'aucun'}`,
      `blocages : ${blocages.map((b) => `${b.nom} (${b.motif})`).join(', ') || 'aucun'}`,
      ...('erreur' in retraits ? [`retraits : ${retraits.erreur}`] : []),
    ].join(' ; ');
    return { fait: true, texte, donnees: { source, c, envois, blocages, retraits, recuperation } };
  } catch (e) {
    return dite(e);
  }
}

/** La vue de la préparation `nom`, nommée par l'écran (jamais choisie ici). */
export function vue(d: string, nom: string, source: string, horloge: () => number): Resultat & { donnees?: Vue } {
  try {
    const v = vuePreparation(d, nom, source, horloge);
    return { fait: true, texte: `préparation ${nom} : ${v.type} ${v.motif}, du n° ${v.depart.numero} au n° ${v.arrivee.numero}`, donnees: v };
  } catch (e) {
    return dite(e);
  }
}

/** Les lignes d'une page de l'historique. */
export const PAGE_HISTORIQUE = 30;
export interface LigneHistorique { numero: number; le: string; cleId: string; texte: string }

/** Une page de l'historique de `d`, à partir du rang `depuis`, la plus récente d'abord. */
export function historique(d: string, depuis: number): Resultat & { donnees?: { lignes: LigneHistorique[]; suite: boolean } } {
  try {
    const toutes = confirmees(lirePublications(d)).sort((a, b) => b.numero - a.numero);
    const resumes = new Map(lireApprobations(d).map((a) => [a.approbationId, a.resume]));
    const lignes = toutes.slice(depuis, depuis + PAGE_HISTORIQUE).map((l) => ({
      numero: l.numero, le: l.le, cleId: l.cleId, // D36 : une remise, et elle seule, n'a pas d'approbation.
      texte: l.approbationId === undefined ? 'remise, sans approbation' : (resumes.get(l.approbationId) ?? l.motif),
    }));
    const texte = lignes.length === 0 ? `historique : aucune publication confirmée à partir du rang ${depuis}` : `historique : du n° ${lignes[0].numero} au n° ${lignes[lignes.length - 1].numero}`;
    return { fait: true, texte, donnees: { lignes, suite: toutes.length > depuis + PAGE_HISTORIQUE } };
  } catch (e) {
    return dite(e);
  }
}
