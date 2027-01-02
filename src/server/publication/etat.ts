/**
 * La lecture `etat` (`03` § 3.1 ; plan PR-07 § 4.4.1, § 19.3.3 ; annexe `publication-site.md`
 * § 7) : ce que venus lit pour comprendre le site avant de publier, ou une panne. La route
 * (`routes.ts`) la sert même quand les vecteurs sont en écart (PR07-D28, D98).
 *
 * Choix qui peuvent surprendre (PR-07-4, 18/11) :
 * - PR07-D100 : le témoin, l'en-tête de la copie, le numéro servi et l'instantané se lisent
 *   **avant** la transaction : le témoin s'écrit avant le COMMIT d'une publication, la copie
 *   après ; lus d'abord, ni l'un ni l'autre ne dépasse à tort une base lue ensuite par une
 *   publication qui **commence** après eux ;
 * - revue 1 de 07-4, R-2 (PR07-D128) : une publication **déjà en cours**, son témoin écrit et son
 *   COMMIT pas encore fait, ferait dire `baseEnRetard: true` à tort ; quand seul le témoin dépasse
 *   la base (`seulLeTemoinDepasse`), la base se relit une fois, et la seconde lecture fait foi. Reste
 *   un COMMIT plus lent que la première lecture : venus relit `etat` avant une remise (PR-07v) ;
 * - la base se lit en une transaction `WITH CONSISTENT SNAPSHOT, READ ONLY` (la ligne d'état,
 *   `@@max_allowed_packet`, toutes les colonnes par `lireColonnes`, PR07-D103, D105), puis tout se
 *   calcule hors connexion ; une `ErreurBase` donne `base: { statut: "erreur", motif }` (le motif,
 *   jamais le message), de même une ligne d'état que juge `analyserLecture` (F2) ;
 * - PR07-D101 : base en erreur, `baseEnRetard` et `colonnesEnDesaccord` valent `null` (`etat` ne
 *   le sait pas), et `aDepasser` se calcule par `etatDuRetard` sur une base au numéro 0 et à
 *   l'empreinte du vide : `H` n'en dépend pas ;
 * - PR07-D102 : une ligne dont `donnees` ne se lit pas rend `empreinteRecalculee` nulle et compte
 *   une fois, colonne `donnees` ; PR07-D104 : avant la comparaison, `leur_oeuvre` lu `0`/`1` se
 *   ramène au booléen, les autres colonnes se comparent telles que lues (vérifié sur MariaDB
 *   10.11.19 le 18/11 : `DATETIME` en texte sans fraction, nombres, `NULL`) ; le nombre est celui
 *   des couples (ligne, colonne), vingt exemples au plus (F8) ; une clé hors de son format se dit
 *   « (hors forme) » (PR04-D60) ;
 * - le témoin et la copie ne disent que leur classe, jamais leur motif (H22 du § 19.2).
 *
 * PR-10 (24/11/2026, PR10-D12, D15, plan § 4.4) : `vignettesAbsentes` dit les vignettes de l'instantané servi (quelle
 * que soit son origine) que le dossier du site n'a pas, ou abîmées, par `absentes` (F2 : la règle de l'étape 0 d'`appliquer`), relues à
 * chaque `etat` : `null` sans instantané ou sans manque, sinon `{ nombre, absentes }`, `ABSENTES_MAX` listées au plus, triées
 * par nom. venus dépose la liste à sa vérification ; une erreur de lecture autre qu'`ENOENT` lève (le 500 de la route, F4).
 *
 * PR-LISTES (L-9, 31/12/2026) : `listes` est le SHA-256 des listes gardées pour la source, ou `null` (aucune ligne,
 * contenu abîmé ou base injoignable) ; venus envoie les siennes quand il diffère.
 */
import { EMPREINTE_VIDE, empreinteDeTextes, ErreurCatalogue, TABLES } from '../../lib/catalog/empreinte.ts';
import type { Table } from '../../lib/catalog/empreinte.ts';
import type { Tailles } from '../../lib/catalog/plafonds.ts';
import { avecConnexion, ErreurBase } from '../bdd/connexion.ts';
import type { Base, LigneBrute, MotifBase } from '../bdd/connexion.ts';
import { analyserLecture, DELAI_LECTURE, LIRE_LIGNE_ETAT, lireColonnes } from '../bdd/lecture.ts';
import type { MotifLecture } from '../bdd/lecture.ts';
import { COLONNES, colonnesDeLecture, ErreurLigne, PRIMAIRE } from '../bdd/lignes.ts';
import type { Valeur } from '../bdd/lignes.ts';
import { vignettesDesignees } from '../../lib/catalog/vignettesPublication.ts';
import type { VignetteDesignee } from '../../lib/catalog/vignettesPublication.ts';
import { dossierVignettes, lireEnteteCopie, lireTemoin } from '../catalogue/donneesSite.ts';
import type { EnteteCopieLu, OptionsDonnees, TemoinLu } from '../catalogue/donneesSite.ts';
import type { Instantane, Origine } from '../catalogue/instantane.ts';
import type { Etat } from '../catalogue/service.ts';
import { etatDuRetard } from './baseEnRetard.ts';
import { LIRE_SHA_LISTES } from './depot.ts';
import { absentes } from './vignettesPresentes.ts';

/** Ce que la configuration dit aux lectures, lu au démarrage (PR07-D106). */
export interface ContexteLecture { ferme: boolean; buildId: string; mesure: Tailles | null; mesureMalFormee: boolean }
export interface ServiceLecture { numeroServiMax(): number; publicationsPermises(): boolean; courant(): Instantane | null; etat(): Etat }
export interface ContexteEtat {
  base: Base;
  source: string;
  modele: number;
  service: ServiceLecture;
  donnees: OptionsDonnees;
  limites: Tailles;
  lecture: ContexteLecture;
  journal: { info(m: string): void };
}
/** Les tests seulement (ETAT-6, PR07-D120) : `n = 1` entre les fichiers et la transaction, `n = 2` avant la relecture (R-2). */
export interface OptionsEtat { entreLesLectures?: (n: 1 | 2) => unknown }

type Desaccord = { table: Table; cle: string; colonne: string };
export type BaseVue =
  | { statut: 'lue'; numero: number; empreinteEnregistree: string; empreinteRecalculee: string | null; modele: number; publieLe: string; paquetMax: number | null }
  | { statut: 'erreur'; motif: MotifBase | MotifLecture };
export interface EtatPublication {
  v: 1; source: string; modele: number; catalogueFerme: boolean; publicationsPermises: boolean; aDepasser: number; baseEnRetard: boolean | null;
  base: BaseVue; colonnesEnDesaccord: { nombre: number; exemples: Desaccord[] } | null;
  instantane: { numero: number; empreinte: string; origine: Origine; publieLe: string | null } | null;
  copie: { classe: 'absente' | 'illisible' } | { classe: 'lue'; numero: number; empreinte: string };
  temoin: { classe: 'absent' | 'illisible' } | { classe: 'lu'; numero: number; empreinte: string; envoiId: string };
  service: Etat;
  limites: Tailles & { mesure: Tailles | null; mesureMalFormee: boolean };
  buildId: string; buildIdVide: boolean;
  vignettesAbsentes: { nombre: number; absentes: VignetteDesignee[] } | null;
  listes: string | null;
}

const EXEMPLES_MAX = 20;
/** PR07-D104 : les valeurs lues ramenées au type de la règle (`colonnesDeLecture`) avant la comparaison. */
const RAMENEE: Readonly<Record<string, (v: unknown) => unknown>> = {
  'citations.leur_oeuvre': (v) => (v === 1 ? true : v === 0 ? false : v),
};

/** Les `donnees` d'une ligne en colonnes calculées, ou `undefined` si elles ne se lisent pas (§ 19.3.3). */
function calculer(table: Table, donnees: string, source: string): Valeur[] | undefined {
  let d: unknown;
  try {
    d = JSON.parse(donnees);
  } catch {
    // Le message de JSON.parse cite le texte lu : la ligne compte, sans rien dire de sa valeur.
    return undefined;
  }
  try {
    return colonnesDeLecture(table, d, source);
  } catch (e) {
    if (!(e instanceof ErreurLigne)) throw e;
    return undefined;
  }
}

/** Les couples (ligne, colonne) dont la valeur lue diffère de celle que calcule `colonnesDeLecture` (§ 19.3.3). */
function desaccords(lues: Readonly<Record<Table, LigneBrute[]>>, source: string): { nombre: number; exemples: Desaccord[] } {
  let nombre = 0;
  const exemples: Desaccord[] = [];
  for (const table of TABLES) {
    const nomCle = PRIMAIRE[table].at(-1) as string;
    const format = COLONNES[table].filter((c) => c.nom === nomCle)[0].format as RegExp;
    for (const ligne of lues[table]) {
      const lue = ligne[nomCle];
      const cle = typeof lue === 'string' && format.test(lue) ? lue : '(hors forme)';
      const noter = (colonne: string): void => {
        nombre += 1;
        if (exemples.length < EXEMPLES_MAX) exemples.push({ table, cle, colonne });
      };
      const calculees = calculer(table, ligne.donnees as string, source);
      if (calculees === undefined) {
        noter('donnees');
        continue;
      }
      COLONNES[table].forEach((c, i) => {
        const ramener = RAMENEE[`${table}.${c.nom}`];
        if ((ramener === undefined ? ligne[c.nom] : ramener(ligne[c.nom])) !== calculees[i]) noter(c.nom);
      });
    }
  }
  return { nombre, exemples };
}

/** PR07-D102 : l'empreinte des `donnees` lues, ou `null` si l'une ne se lit pas. */
function recalculee(textes: Readonly<Record<Table, readonly string[]>>): string | null {
  try {
    return empreinteDeTextes(textes);
  } catch (e) {
    if (!(e instanceof ErreurCatalogue)) throw e;
    return null;
  }
}

type Lu = { etats: LigneBrute[]; paquet: unknown; colonnes: Record<Table, LigneBrute[]>; listes: unknown } | { motif: MotifBase };

/** La transaction de lecture : la ligne d'état, `@@max_allowed_packet`, les colonnes, le sha256 des listes ; ou le motif d'une `ErreurBase`. */
async function lireBase(base: Base, source: string): Promise<Lu> {
  try {
    return await avecConnexion(base, async (s) => {
      await s.requete('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const etats = await s.requete(LIRE_LIGNE_ETAT, [source]);
      const [p] = await s.requete('SELECT @@max_allowed_packet AS paquet');
      const colonnes = await lireColonnes(s, source);
      const [l] = await s.requete(LIRE_SHA_LISTES, [source]);
      await s.requete('COMMIT');
      return { etats, paquet: p?.paquet, colonnes, listes: l?.sha256 };
    }, { delai: DELAI_LECTURE });
  } catch (e) {
    if (!(e instanceof ErreurBase)) throw e;
    return { motif: e.motif };
  }
}

const analyser = (lu: Lu): ReturnType<typeof analyserLecture> | undefined =>
  ('motif' in lu ? undefined : analyserLecture(lu.etats, Object.fromEntries(TABLES.map((t) => [t, lu.colonnes[t].map((l) => l.donnees)])) as Record<Table, unknown[]>));

/**
 * Revue 1 de 07-4, R-2 (la table du plan § 19.10.1) : le témoin dépasse la base, et ni le numéro
 * servi ni la copie, qui ne s'écrivent qu'après un COMMIT ; c'est peut-être une publication en cours.
 */
function seulLeTemoinDepasse(numero: number, e: { temoin: TemoinLu; copie: EnteteCopieLu; servi: number }): boolean {
  return e.temoin.classe === 'lu' && e.temoin.numero > numero && e.servi <= numero && (e.copie.classe !== 'lue' || e.copie.numero <= numero);
}

/** Le corps de la réponse `etat` (annexe § 7). */
export async function lireEtat(ctx: ContexteEtat, o: OptionsEtat = {}): Promise<EtatPublication> {
  const temoin = await lireTemoin(ctx.source, ctx.donnees);
  const copie = await lireEnteteCopie(ctx.source, ctx.donnees);
  const servi = ctx.service.numeroServiMax();
  const courant = ctx.service.courant();
  const manque = courant === null ? null : await absentes(vignettesDesignees(courant.lignes.episodes), dossierVignettes(ctx.donnees.env), ctx.journal);
  await o.entreLesLectures?.(1);
  let lu = await lireBase(ctx.base, ctx.source);
  const entrees = { temoin, copie, servi };
  let vue: Pick<EtatPublication, 'aDepasser' | 'baseEnRetard' | 'base' | 'colonnesEnDesaccord'>;
  let lecture = analyser(lu);
  if (lecture?.statut === 'lue' && seulLeTemoinDepasse(lecture.numero, entrees)) {
    // R-2 : une publication entre son témoin et son COMMIT ; la seconde lecture seule fait foi (un seul instantané).
    await o.entreLesLectures?.(2);
    lu = await lireBase(ctx.base, ctx.source);
    lecture = analyser(lu);
  }
  if (lecture === undefined || lecture.statut === 'invalide') {
    const motif = lecture === undefined ? (lu as { motif: MotifBase }).motif : lecture.motif;
    const { aDepasser } = etatDuRetard({ base: { numero: 0, empreinte: EMPREINTE_VIDE }, ...entrees });
    vue = { aDepasser, baseEnRetard: null, base: { statut: 'erreur', motif }, colonnesEnDesaccord: null };
  } else {
    const { colonnes, paquet } = lu as Exclude<Lu, { motif: MotifBase }>;
    const r = etatDuRetard({ base: { numero: lecture.numero, empreinte: lecture.empreinteEnregistree }, ...entrees });
    vue = {
      aDepasser: r.aDepasser, baseEnRetard: r.enRetard,
      base: {
        statut: 'lue', numero: lecture.numero, empreinteEnregistree: lecture.empreinteEnregistree, empreinteRecalculee: recalculee(lecture.textes),
        modele: lecture.modele, publieLe: lecture.publieLe, paquetMax: Number.isSafeInteger(paquet) ? (paquet as number) : null,
      },
      colonnesEnDesaccord: desaccords(colonnes, ctx.source),
    };
  }
  const { ferme, buildId, mesure, mesureMalFormee } = ctx.lecture;
  return {
    v: 1, source: ctx.source, modele: ctx.modele, catalogueFerme: ferme, publicationsPermises: ctx.service.publicationsPermises(), ...vue,
    instantane: courant === null ? null : { numero: courant.numero, empreinte: courant.empreinte, origine: courant.origine, publieLe: courant.publieLe },
    copie: copie.classe === 'lue' ? { classe: 'lue', numero: copie.numero, empreinte: copie.empreinte } : { classe: copie.classe },
    temoin: temoin.classe === 'lu' ? { classe: 'lu', numero: temoin.numero, empreinte: temoin.empreinte, envoiId: temoin.envoiId } : { classe: temoin.classe },
    service: ctx.service.etat(),
    limites: { compresse: ctx.limites.compresse, decompresse: ctx.limites.decompresse, mesure, mesureMalFormee },
    buildId, buildIdVide: buildId === '',
    vignettesAbsentes: manque === null || manque.nombre === 0 ? null : manque,
    listes: 'motif' in lu || typeof lu.listes !== 'string' ? null : lu.listes,
  };
}
