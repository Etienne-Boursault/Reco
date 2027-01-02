/**
 * Ce que les pages `/bord` disent des clics d'Étienne, ligne par ligne de la table d'états du § 3 du plan de
 * BV-3 (A1 à A14), et la lecture que chaque onglet fait avant de s'afficher (`lireOnglet`).
 *
 * BORD B V2 (7/12/2026) : le clic part par `POST /bord/action` (`server/bord-action.mjs`), la chaîne le rend
 * dans `resume.actions`, et ces fonctions disent à la page où il en est. Décisions qui s'y lisent :
 * - Q4 A (7/12/2026) : un lien inscrit au registre mais pas encore publié (`en-attente-publication`) est un clic
 *   fait, que la page dit « en attente de publication » et garde « En cours », sans bouton.
 * - Un bouton ne s'affiche que si `cibleProposee` accepte la cible (jamais `cibleValide` seul) : c'est la règle
 *   du clic lui-même (F2), donc le bouton affiché est un clic que le serveur acceptera. Les cas A6 à A9 et A14
 *   n'en dépendent pas : ils disent l'état d'un clic déjà posé.
 * - A5 : à 200 clics gardés (`MAX_ACTIONS`), `ajouter` refuse une cible nouvelle (`trop-d-actions`) : la ligne
 *   le dit au lieu d'offrir un bouton qui échoue. A10 et A12 gardent leur bouton même plein, car `ajouter`
 *   remplace une action déjà faite ou refusée de même identifiant.
 * - A7 : une action déjà remise à la chaîne n'a plus d'Annuler (`annuler` rendrait `prise`).
 * - A14 : sans résumé lu, on ne sait pas si la chaîne a fini : « état inconnu », la ligne ne disparaît pas et
 *   le bouton ne revient pas (F22 : l'inconnu ne se dit jamais « rien »).
 *
 * L'horloge n'est jamais lue ici (PAGE-9, F15) : `lireOnglet` reçoit `maintenant`.
 * Raccourci : une action `faite` d'un type autre que le retrait de lien est « en cours » dès que le résumé la dit
 * `pr-ouverte` ou `en-attente-publication` ; la chaîne n'ouvre de PR que pour un retrait, le cas n'existe pas.
 */
import { MAX_ACTIONS, cibleProposee, cibleValide } from './actions.mjs';
import {
  type EtatActions, type EtatResume, type Qui, type Signalements,
  lireAudienceCourte, lireSignalementsEnAttente, lireTableau, quand, sourceDesPages,
} from './lecture';
import { quiDemande } from './onglets.mjs';
import { MAX_CORPS } from '../../server/bord-action.mjs';

/** Un clic que la chaîne n'a pas fini : `annulable` tant qu'elle ne l'a pas prise. */
export type EnCours = { action: any; annulable: boolean };

/** Ce que la chaîne dit, dans le dernier résumé reçu, de l'action de cet identifiant (`undefined` : rien, ou résumé non lu). */
const rendue = (resume: EtatResume, id: string): any =>
  resume.etat === 'recu' ? resume.resume.actions?.liste.find((x: any) => x.id === id) : undefined;

/**
 * Les clics « en cours » (décision du 2026-12-02 : après un clic, la ligne quitte la liste et les compteurs) :
 * - une action `demandee`, annulable tant qu'elle n'a pas été remise à la chaîne (A6, A7, A13) ;
 * - une action `faite` que le résumé dit encore `pr-ouverte` (A8) ou `en-attente-publication` (A9) ;
 * - une action `faite` quand aucun résumé n'est lu (A14) : on ne sait pas si la chaîne a fini.
 * Une `faite` que le résumé dit `appliquee`, ou qu'il ne liste plus (PR refermée sans fusion, case décochée), n'y
 * est plus : sa ligne revient avec son bouton (A10). Une `echouee` n'y est jamais : elle revient avec sa raison
 * (A12). Fichier des clics illisible : rien n'est dit en cours, la page dit « inconnu » (A1, A2, F22).
 */
export function gestesEnCours(resume: EtatResume, actions: EtatActions): EnCours[] {
  if (actions.etat !== 'ok') return [];
  const faiteEnCours = (a: any) => {
    if (resume.etat !== 'recu') return true;
    const etat = rendue(resume, a.id)?.etat;
    return etat === 'pr-ouverte' || etat === 'en-attente-publication';
  };
  return actions.actions
    .filter((a: any) => a.etat === 'demandee' || (a.etat === 'faite' && faiteEnCours(a)))
    .map((a: any) => ({ action: a, annulable: a.etat === 'demandee' && (a.remise ?? null) === null }));
}

/** Une ligne « réseaux de S6-E12 : Commentaire YouTube » ne dit que ce commentaire ; avec d'autres réseaux elle reste (onglet À faire et `ligneEnCours`, F2). */
export const neDitQueYoutube = (ligne: any): boolean => ligne.guid !== null && ligne.texte.endsWith(' : Commentaire YouTube');

/** La ligne de la chaîne est-elle déjà portée par un clic en cours ? (pour ne pas la compter deux fois) */
function ligneEnCours(ligne: any, r: any, enCours: EnCours[]): boolean {
  const cibles = (type: string) => new Set(enCours.filter((e) => e.action.type === type).map((e) => e.action.cible));
  if (ligne.bloc === 'reseaux') return neDitQueYoutube(ligne) && cibles('youtube-fait').has(ligne.guid);
  // « N liens morts » ne tombe que si CHAQUE lien mort de la liste est en cours et qu'aucun n'est hors liste.
  if (ligne.bloc === 'liens' && ligne.href === null && r.liensMorts) {
    const { liste, morts } = r.liensMorts;
    const urls = cibles('retirer-lien');
    return morts > 0 && liste.length === morts && liste.every((l: any) => urls.has(l.url));
  }
  return false;
}

/**
 * Ce qui attend un geste : les lignes de la chaîne qui ne sont ni « inconnu » ni une note, plus les
 * signalements. `auMoins` : une source manque, la liste est coupée (F23) ou une ligne « inconnu »
 * n'est pas comptée : le nombre est un plancher. `total` vaut `null` quand rien n'a pu être lu.
 * `inconnu` : rien de sûr n'est compté (`total` nul, ou zéro avec un plancher) ; Général et la pastille
 * de la barre disent alors « inconnu » (« ? »), jamais 0 (F22). La ligne d'un clic en cours ne compte plus.
 */
export function gestesAttendus(resume: any, signalements: Signalements, actions: EtatActions = { etat: 'ok', actions: [] }) {
  const afaire = resume.etat === 'recu' ? resume.resume.afaire : null;
  const enCours = gestesEnCours(resume, actions);
  const lignes: any[] = afaire ? afaire.liste.filter((l: any) => !l.inconnu && !l.note && !ligneEnCours(l, resume.resume, enCours)) : [];
  const lignesInconnues = afaire ? afaire.liste.some((l: any) => l.inconnu) : false;
  const reste = afaire ? afaire.total - afaire.liste.length : 0;
  const lu = [afaire !== null, signalements.etat === 'lu'];
  const total = lu.some(Boolean) ? lignes.length + (signalements.etat === 'lu' ? signalements.attente : 0) : null;
  const auMoins = !lu.every(Boolean) || reste > 0 || lignesInconnues;
  return { lignes, reste, total, auMoins, inconnu: total === null || (total === 0 && auMoins), enCours };
}

/**
 * Ce que la page dit d'un clic possible sur une cible : `bouton` (le formulaire s'affiche), le texte de son
 * état, l'adresse de la PR si la chaîne en a ouverte une (à passer par `lienSur`), `refuse` (le texte dit un
 * refus). `null` : les clics sont illisibles (A1, A2) : ni bouton, ni « demandé ».
 * Le bouton n'est offert que pour une cible que `cibleProposee` accepte (A3, A4a, A4b, A10, A12) ; une cible
 * demandée, remise, en PR ou en attente de publication n'en a pas (A6 à A9, A14).
 */
export function etatDuClic(actions: EtatActions, resume: EtatResume, type: string, cible: string):
  { bouton: boolean; texte: string | null; pr: string | null; refuse: boolean } | null {
  if (actions.etat !== 'ok') return null;
  const proposee = resume.etat === 'recu' && cibleProposee(resume.resume, type, cible);
  const a = actions.actions.find((x: any) => x.type === type && x.cible === cible);
  if (!a) {
    if (proposee && actions.actions.length >= MAX_ACTIONS) {
      return { bouton: false, texte: `historique des clics plein (${MAX_ACTIONS}) : pas de nouveau clic pour l’instant`, pr: null, refuse: false };
    }
    return { bouton: proposee, texte: null, pr: null, refuse: false };
  }
  if (a.etat === 'echouee') return { bouton: proposee, texte: `refusé : ${a.raison ?? 'raison non donnée'}`, pr: null, refuse: true };
  if (a.etat === 'demandee') {
    const texte = (a.remise ?? null) === null
      ? `demandé le ${quand(a.heure)} : la chaîne l’applique à son prochain passage`
      : `remis à la chaîne le ${quand(a.remise)} : elle l’applique à son prochain passage`;
    return { bouton: false, texte, pr: null, refuse: false };
  }
  if (resume.etat !== 'recu') return { bouton: false, texte: 'état inconnu : on attend un résumé de la chaîne', pr: null, refuse: false };
  const dite = rendue(resume, a.id);
  const le = a.acquittee ? ` · ${quand(a.acquittee)}` : '';
  if (dite?.etat === 'pr-ouverte') {
    return { bouton: false, texte: `PR ouverte${dite.raison ? ` (${dite.raison})` : ''}${le}`, pr: dite.pr ?? null, refuse: false };
  }
  if (dite?.etat === 'en-attente-publication') {
    return { bouton: false, texte: `inscrit au registre, en attente de publication${le}`, pr: null, refuse: false };
  }
  return { bouton: proposee, texte: a.acquittee ? `appliqué le ${quand(a.acquittee)}` : 'appliqué', pr: dite?.pr ?? null, refuse: false };
}

/**
 * Pourquoi le formulaire d'un clic ne serait pas proposé, ou `null` s'il l'est : le serveur le refuserait
 * (cible que `actions.mjs` ne valide pas, comme une adresse qui n'est pas en http(s) : 400 ; corps encodé
 * du formulaire au-delà de `MAX_CORPS` : 404). La ligne dit alors pourquoi, au lieu d'offrir un bouton qui échoue.
 */
export function empechementDuClic(type: string, cle: string, cible: string): string | null {
  if (!cibleValide(type, cible)) return 'adresse refusée : elle n’est pas en http(s), ou dépasse 500 signes';
  const corps = new URLSearchParams({ cle, type, cible, onglet: 'a-faire' }).toString(); // ASCII : 1 signe, 1 octet
  return corps.length > MAX_CORPS ? 'adresse trop longue pour le formulaire : pas de bouton' : null;
}

/**
 * Tout ce qu'un onglet lit avant de s'afficher (le même enchaînement pour les cinq) : le résumé et les clics
 * (`lireTableau`), les signalements en attente et la pastille de la barre, l'audience des 7 derniers jours pour
 * Général et Audience seulement, la source des pages pour À faire seulement. `qui` est le `?qui=` brut :
 * Audience le suit, Général lit toujours les confirmés ; toute valeur inconnue retombe sur les confirmés.
 * `maintenant` vient de l'appelant : ce module ne lit jamais l'horloge (PAGE-9).
 */
export function lireOnglet(racine: string, cle: string, qui: string | null | undefined, hote: string | null, maintenant: Date) {
  const { resume, actions } = lireTableau(racine, maintenant);
  const signalements = lireSignalementsEnAttente(racine);
  const quiLu = (cle === 'audience' ? quiDemande(qui) : 'confirmes') as Qui;
  const avecAudience = cle === 'general' || cle === 'audience';
  return {
    resume,
    actions,
    signalements,
    compteur: gestesAttendus(resume, signalements, actions),
    qui: quiLu,
    audience: avecAudience ? lireAudienceCourte(racine, hote, maintenant, quiLu) : null,
    source: cle === 'a-faire' ? sourceDesPages(racine) : null,
  };
}
