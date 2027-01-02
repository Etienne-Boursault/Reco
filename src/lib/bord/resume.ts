/**
 * Ce que `GET /api/bord` rend au tableau de bord de venus (tableau de bord,
 * R2 B du 27/11/2026 ; TB-1 C du 28/11/2026, l'audience au centre).
 *
 * UN MODULE PUR
 * -------------
 * Il reçoit deux lectures de `lireAudience` (7 et 30 jours) et les
 * signalements déjà lus, et choisit ce qui part. Il ne lit ni le disque ni
 * l'horloge : la route le fait pour lui.
 *
 * IL NE RECOMPTE RIEN
 * -------------------
 * Les chiffres sont ceux de l'agrégat, donc du tri de `classement.ts`, tels
 * quels : deux comptes écrits chacun de son côté finissent par diverger.
 * Un test vérifie que `/audience` et `/api/bord` donnent les mêmes chiffres.
 *
 * L'ANCIEN TRI
 * ------------
 * Avant la bascule (premier jour complet qui porte des signaux), il n'y a pas
 * de colonnes : `tri` vaut `ancien`, `colonnes` vaut `null`, et seuls
 * `visiteurs` et `robots` ont un sens (la courbe humains/robots).
 *
 * LES SIGNALEMENTS
 * ----------------
 * Le fichier d'un signalement porte le nom, l'adresse et le texte de la
 * personne qui l'a envoyé. Seuls l'identifiant, la source, la reco, la catégorie
 * et la date sortent d'ici, champ par champ : jamais l'objet entier. Des
 * signalements illisibles sont dits `inconnu`, jamais « rien en attente ».
 */
import type { Agregat, Compte } from '../audience/agregat';
import type { Colonnes } from '../audience/classement';
import type { LectureAudience } from '../audience/vue';
import type { Report } from '../reports/types';
import { estCheminInterne } from './resume-recu.mjs';

/** Les listes du tableau de bord : les 5 premières seulement. */
const PREMIERES = 5;

/** Les signalements que l'onglet À faire liste, et que `/api/bord` donne à titrer (BORD B V2, 7/12/2026). */
export const SIGNALEMENTS_LISTES = 10;

export type Tri = 'ancien' | 'trois-colonnes';

export interface FenetreBord {
  du: string | null;
  au: string | null;
  tri: Tri;
  bascule: string | null;
  panneSignal: string[];
  /** Sommées sur les jours d'après la bascule ; `null` avant. */
  colonnes: Colonnes | null;
  pagesVues: number;
  visiteurs: number;
  visitesRobots: number;
  clics: number;
  clicsPour100Visiteurs: number | null;
  pages: Compte[];
  /** Le nombre de pages de la fenêtre, pour que le rendu dise « + N autres ». */
  pagesTotal: number;
  provenances: Compte[];
  provenancesTotal: number;
}

export interface JourBord {
  jour: string;
  tri: Tri;
  /** Visiteurs du jour (ancien tri avant la bascule, confirmés + incertains après). */
  visiteurs: number;
  /** Passages de robots du jour. */
  robots: number;
  colonnes: Colonnes | null;
}

export interface SignalementBord {
  id: string;
  /** La source de la reco : la chaîne en a besoin pour la titrer (R-1). */
  source: string;
  recoId: string;
  categorie: string;
  /** ISO 8601, celle de l'envoi. */
  date: string;
}

export interface ResumeBord {
  /** ISO 8601 : l'heure où le résumé a été fait. */
  genere: string;
  perimetre: string;
  sept: FenetreBord | null;
  trente: FenetreBord | null;
  /** Les jours de la fenêtre de 7 jours qui ont des mesures, du plus ancien au plus récent. */
  jours: JourBord[];
  /** Le message d'une lecture en échec (7 jours d'abord) ; `null` si tout a été lu. */
  erreur: string | null;
  /**
   * `enAttente` : les `SIGNALEMENTS_LISTES` plus récents seulement (ceux que l'onglet À faire
   * liste, `choisirEnAttente`) ; `total` : combien attendent.
   * Un cache plus ancien n'a pas `total` : le côté Python se rabat alors sur
   * la longueur de la liste.
   */
  signalements: { etat: 'lu' | 'inconnu'; total: number; enAttente: SignalementBord[] };
  /** Les pages que les onglets montrent, à titrer par la chaîne (`pagesATitrer`) ; au plus 25. */
  pagesATitrer: string[];
}

function fenetre(a: Agregat | null): FenetreBord | null {
  if (!a) return null;
  return {
    du: a.du,
    au: a.au,
    tri: a.bascule ? 'trois-colonnes' : 'ancien',
    bascule: a.bascule,
    panneSignal: a.panneSignal,
    colonnes: a.colonnes,
    pagesVues: a.pagesVues,
    visiteurs: a.visiteurs,
    visitesRobots: a.visitesRobots,
    clics: a.clics,
    clicsPour100Visiteurs: a.clicsPour100Visiteurs,
    pages: a.topPages.slice(0, PREMIERES),
    pagesTotal: a.pagesDistinctes,
    provenances: a.provenances.slice(0, PREMIERES),
    provenancesTotal: a.provenancesDistinctes,
  };
}

const comparer = (a: string, b: string) => Number(a > b) - Number(a < b);

/**
 * LA sélection des signalements que l'onglet À faire liste, partagée avec `/api/bord` (F2, R-5) :
 * ceux en attente, du plus récent au plus ancien, une égalité de date départagée par l'id
 * (sans quoi deux signalements de même date au bord de la coupe changeraient de côté d'un
 * appel à l'autre), coupés à `SIGNALEMENTS_LISTES`. `total` : combien attendent avant la coupe.
 */
export function choisirEnAttente(signalements: Report[]): { total: number; liste: Report[] } {
  const attente = signalements
    .filter((s) => s.status === 'pending')
    .sort((a, b) => comparer(b.submittedAt, a.submittedAt) || comparer(a.id, b.id));
  return { total: attente.length, liste: attente.slice(0, SIGNALEMENTS_LISTES) };
}

/**
 * Les signalements lus dans le dossier `dossier`, avec ce dossier pour source : le clic « Traité » ou
 * « Écarté » n'ouvre que le dossier, et le `sourceId` du fichier n'est pas contrôlé (BV-3, revue, tour 1).
 * Les deux lectures du disque (la page, `/api/bord`) passent par ici (F2).
 */
export const duDossier = (dossier: string, rapports: Report[]): Report[] => rapports.map((r) => ({ ...r, sourceId: dossier }));

function resumerSignalements(signalements: Report[] | null): ResumeBord['signalements'] {
  if (!signalements) return { etat: 'inconnu', total: 0, enAttente: [] };
  const { total, liste } = choisirEnAttente(signalements);
  const enAttente = liste.map((s) => ({
    id: s.id, source: s.sourceId, recoId: s.recoId, categorie: s.category, date: s.submittedAt,
  }));
  return { etat: 'lu', total, enAttente };
}

/**
 * Les pages à titrer : la réunion, sans doublon, des `PREMIERES` premières pages de chaque liste
 * (les fenêtres de 7 et 30 jours du résumé, et les trois classes de `?qui=` sur 7 jours, que
 * l'onglet Audience montre) : 25 au plus. Un chemin que la chaîne ne pourrait pas rendre (`estCheminInterne` :
 * 300 signes, sans espace) est écarté : il ferait refuser tout le résumé au retour (BV-3, revue, tour 1).
 */
export function pagesATitrer(listes: Compte[][]): string[] {
  return [...new Set(listes.flatMap((l) => l.slice(0, PREMIERES).map((c) => c.cle)).filter(estCheminInterne))];
}

export function resumerBord({
  sept,
  trente,
  signalements,
  pagesParClasse,
  maintenant,
}: {
  sept: LectureAudience;
  trente: LectureAudience;
  /** Tous les signalements lus, ou `null` s'ils n'ont pas pu l'être. */
  signalements: Report[] | null;
  /** Les pages classées de chaque classe de `?qui=` sur 7 jours, lues par `agregerVisite`. */
  pagesParClasse: Compte[][];
  maintenant: Date;
}): ResumeBord {
  return {
    genere: maintenant.toISOString(),
    perimetre: sept.libelle,
    sept: fenetre(sept.donnees),
    trente: fenetre(trente.donnees),
    jours: (sept.donnees?.jours ?? []).map((j) => ({
      jour: j.jour,
      tri: j.colonnes ? 'trois-colonnes' : 'ancien',
      visiteurs: j.visiteurs,
      robots: j.robots,
      colonnes: j.colonnes,
    })),
    erreur: sept.erreur ?? trente.erreur,
    signalements: resumerSignalements(signalements),
    pagesATitrer: pagesATitrer([
      sept.donnees?.topPages ?? [], trente.donnees?.topPages ?? [], ...pagesParClasse,
    ]),
  };
}
