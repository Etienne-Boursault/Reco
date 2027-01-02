/**
 * Les signalements ⚠️ qu'une publication pose, change ou retire (plan PR-SIGNALEMENTS, SIG-D7 ; décision d'Étienne du
 * 1/1/2027, « SD-Q1 B ») : des accusations contre de vraies personnes, que l'approbation est le seul moment de voir.
 * Pour l'écran « Publier », le terminal de secours et les commandes du poste (`corriger`, `revenir`).
 *
 * - Calculés sur les deux états complets, lignes entières, jamais sur une vue tronquée : ni plafond ni coupe ici.
 * - Une œuvre compte si son signalement est posé (œuvre nouvelle ou non), retiré (œuvre retirée ou non) ou changé,
 *   et si son seul créateur change : le même texte désigne alors une autre personne.
 * - Le compte est celui des œuvres, pas des personnes (F8).
 */
import { canonique, visible } from '../lib/catalog/canonique.ts';
import type { CreatorFlagPublie } from '../lib/catalog/creatorFlags.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';

/** L'œuvre d'un côté : son créateur, et son signalement s'il y en a un. */
export interface CoteSignalement { createur: string; signalement: CreatorFlagPublie | null }
export interface SignalementChange {
  id: string;
  /** Celui de l'arrivée, sinon du départ. */
  titre: string;
  etat: 'pose' | 'change' | 'retire';
  /** `null` : l'œuvre n'est pas dans cet état. */
  avant: CoteSignalement | null;
  apres: CoteSignalement | null;
  /** La phrase du passage d'une accusation à une condamnation, ou l'inverse. */
  passage: string | null;
}

type Oeuvre = Lignes['oeuvres'][number];
const coteDe = (o: Oeuvre | undefined): CoteSignalement | null => (o === undefined ? null : {
  createur: (o.creator as string | undefined) ?? 'sans créateur',
  signalement: (o.creatorFlag as CreatorFlagPublie | undefined) ?? null,
});

const PASSAGES: Record<string, string> = {
  'accusation>condamnation': 'passe d’une accusation à une condamnation',
  'condamnation>accusation': 'passe d’une condamnation à une simple accusation',
};

/** De `depart` à `arrivee`, par identifiant d'œuvre croissant. */
export function signalementsQuiChangent(depart: Lignes, arrivee: Lignes): SignalementChange[] {
  const avant = new Map(depart.oeuvres.map((o) => [o.id as string, o]));
  const apres = new Map(arrivee.oeuvres.map((o) => [o.id as string, o]));
  return [...new Set([...avant.keys(), ...apres.keys()])].sort().flatMap((id): SignalementChange[] => {
    const a = coteDe(avant.get(id));
    const b = coteDe(apres.get(id));
    const de = a?.signalement ?? null;
    const vers = b?.signalement ?? null;
    if ((de === null && vers === null) || canonique(a) === canonique(b)) return [];
    return [{
      id,
      titre: (apres.get(id) ?? avant.get(id))!.title as string,
      etat: de === null ? 'pose' : vers === null ? 'retire' : 'change',
      avant: a,
      apres: b,
      passage: PASSAGES[`${de?.severity}>${vers?.severity}`] ?? null,
    }];
  });
}

/** « signalements : posés n, changés n, retirés n », ou rien : la seule fonction qui écrit ce compte (F2). */
export function compteDesSignalements(liste: readonly SignalementChange[]): string[] {
  const n = (etat: SignalementChange['etat']): number => liste.filter((s) => s.etat === etat).length;
  return liste.length === 0 ? [] : [`signalements : posés ${n('pose')}, changés ${n('change')}, retirés ${n('retire')}`];
}

const MOTS = { pose: 'posé', change: 'changé', retire: 'retiré' } as const;
const direCote = (c: CoteSignalement | null): string => {
  if (c === null) return 'œuvre absente';
  const f = c.signalement;
  return `créateur ${visible(c.createur)} ; ${f === null ? 'aucun signalement' : `${visible(f.severity)} ; ${visible(f.situation)} ; source : ${visible(f.source)}`}`;
};

/** La liste entière pour un terminal : chaque texte venu de la base passe par `visible`. */
export const lignesDesSignalements = (liste: readonly SignalementChange[]): string[] => liste.flatMap((s) => [
  `signalement ${MOTS[s.etat]} : ${visible(s.titre)} (œuvre ${visible(s.id)})`,
  `  avant : ${direCote(s.avant)}`,
  `  après : ${direCote(s.apres)}`,
  ...(s.passage === null ? [] : [`  ${s.passage}`]),
]);
