/**
 * `publier-ecran <préparation> --lot <64 hex> --arrivee <64 hex> --journal <n> --resume <texte> --source <id>` (plan PR-07b § 1.4 et
 * § 3.10 T-PUBLIER ; `03` § 5 ; PR07b-D13, D16, D17, D27) : le bouton « Approuver et publier » de l'écran, une seule
 * commande sous le verrou que le fils tient déjà (PR07b-D2, D34) ; entre l'approbation et l'envoi, rien ne peut poser un
 * blocage qui laisserait une approbation expirer (D13).
 *
 * Choix qui peuvent surprendre (PR-07b-4, tranche 4.2a, 23/11) :
 * - T-PREUVE P1, P2 : la preuve `ui` (`preuveHumaine`) d'abord, puis la forme du nom (`formeDuNom`), avant toute
 *   lecture : refusées, code 2 (l'issue `configuration`, celle que la ligne de sortie tire du code) ;
 * - F17, D17 : tout ce qui refuse sans rien écrire se juge **avant** `approuver` : la préparation vue (le `lotSha256` et
 *   l'arrivée qu'Étienne a vus, comparés à `preparation.json`), « rien ne change », le départ qui n'est plus C, les
 *   blocages, l'envoi en cours ; puis `approuver(…, 'ui', résumé)` et `publier`, appelées telles quelles (F2, D2) ;
 * - T1-6 (revue 1) : une approbation `cli` déjà là pour la même préparation (la commande de secours, non publiée) est
 *   rendue par `approuver` et publiée telle quelle ; son résumé et sa méthode restent ceux du secours (PUBEC-S n'est vrai
 *   que pour une approbation écrite par l'écran) ;
 * - D16 (U4) : le second clic, quand le premier a fini, trouve C à l'arrivée de la préparation, par une publication
 *   confirmée dont l'approbation porte ce `lotSha256` : `deja-publiee`, jamais une erreur ;
 * - U9 à U15 : l'issue se lit dans le registre (la dernière ligne de l'`envoiId` de l'approbation, D45), pas dans ce que
 *   `publier` rend ni dans l'exception qu'elle lève (`EnvoiImpossible`, `ErreurDossier`, revue 1, T1-1) : aucune ligne et
 *   l'envoi dans `envois/` : `en-cours` (son texte : T-SUSPENS, plus bas) ; aucune ligne et aucun envoi : `refus` (T1-3) ;
 * - D27 : le résumé est celui de la vue (ses comptes), rejugé par U7 ter ; ni le jeton ni la session n'entrent au registre ;
 * - codes : 0 pour `publiee` et `deja-publiee`, 1 pour `refus` et `en-cours` (rien n'est encore confirmé, comme
 *   `publier`, PR07v-D73), 2 pour la preuve ou le nom. Un arrêt du dossier avant `approuver` (`preparation.json`
 *   illisible) remonte, que `principal` rend en 1 ; un refus d'`approuver` est un `refus` avec son texte ;
 * - l'interrupteur et le verrou sont ceux de `principal` (PR07v-D57, D4) ; `approuver` rejuge l'interrupteur (`actif`).
 *
 * PR-07b-R1, tranche R1.1b-1 (23/11 ; plan PR-07b-R § 3.1, U7 bis ; PR07bR-D1, constat C-1) : `vue.journal` est le nombre de
 * lignes du journal des épisodes que la page a montré. Le clic le juge par `etatDuJournal`, après l'envoi en cours et avant
 * `approuver` : un lot se refait par « Actualiser » (nouveau nom), un complet garde son nom et sa page se relit (F8).
 *
 * PR-07b-R1, tranche R1.3b (23/11 ; plan PR-07b-R § 3.10, U7 ter ; PR07bR-D12, constat S-8) : aucune vue incomplète ne se publie,
 * même par un formulaire resté ouvert ou une requête écrite à la main. Après U7 bis et avant `approuver`, le clic recalcule la vue :
 * un export qui ne dit plus l'arrivée, une vue incomplète ou un autre résumé sont refusés ; un arrêt du dossier remonte (code 1).
 * La vue se calcule pour la source de la préparation : une autre source reste le refus d'`approuver` (U8).
 *
 * PR-07b-R1, tranche R1.5 (23/11 ; plan PR-07b-R § 3.5, T-SUSPENS ; PR07bR-D7, constat C-5) : « la vérification le confirmera » n'est
 * dit que si l'approbation de cet envoi est `utilisee` (U14a). Avant le marquage (U14b), ou si le registre ne se lit plus (U14c, dit au
 * journal), c'est la phrase neutre : une reprise peut lever sans rien envoyer. L'issue reste `en-cours`.
 */
import { existsSync } from 'node:fs';
import { canonique } from '../lib/catalog/canonique.ts';
import { EMPREINTE_VIDE } from '../lib/catalog/empreinte.ts';
import { approuver, formeDuNom, RefusApprobation } from './approbations.ts';
import { blocagePresent, chemins, ErreurDossier } from './dossier.ts';
import { enCours, EnvoiImpossible, publier } from './envoi.ts';
import type { Contexte } from './envoi.ts';
import { preuveHumaine } from './preuve.ts';
import { derniereConfirmee, dernieresParEnvoi, estConfirmation, lireApprobations, lirePreparation, lirePublications } from './registres.ts';
import { etatDuJournal } from './retraits.ts';
import { vuePreparation } from './vuePreparation.ts';

export interface ContextePublierEcran extends Contexte { actif: boolean; env: Readonly<Record<string, string | undefined>>; ecrire: (ligne: string) => void }
/** Ce qu'Étienne a vu à l'écran : le `lotSha256`, l'empreinte d'arrivée, le nombre de lignes du journal des épisodes, et le résumé de la vue, renvoyé par le formulaire. */
export interface VueEcran { lot: string; arrivee: string; journal: number; resume: string }
export type IssueEcran = 'publiee' | 'deja-publiee' | 'en-cours' | 'refus' | 'configuration';
export interface FinEcran { fait: boolean; code: 0 | 1 | 2; issue: IssueEcran; texte: string; numero?: number }

const CODE: Readonly<Record<IssueEcran, 0 | 1 | 2>> = { publiee: 0, 'deja-publiee': 0, 'en-cours': 1, refus: 1, configuration: 2 };
const fin = (issue: IssueEcran, texte: string, numero?: number): FinEcran => ({ fait: CODE[issue] === 0, code: CODE[issue], issue, texte, ...(numero === undefined ? {} : { numero }) });
const SUSPENS = 'la vérification des 10 minutes le confirmera';
/** Un envoi en cours dont l'état n'est pas jugé (U7, U14b, U14c ; O12 et O15, `actualiser.ts`, F2) : aucune promesse sur sa fin. */
export const SUSPENS_NEUTRE = 'la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs';
/** « Rien ne change » : l'arrivée est le départ (U3) ; l'actualisation la rejoue (O17, `actualiser.ts`, F2). */
export const rienNeChange = (p: { depart: { empreinte: string }; arrivee: { empreinte: string } }): boolean => p.arrivee.empreinte === p.depart.empreinte;

/**
 * T-PREUVE P1, P2 : la preuve `ui`, puis la forme du nom ; rend le refus (code 2), ou `undefined`. Une seule règle, que
 * `principal` joue **avant** de créer le client (les vecteurs, la clé, T1-4) et que `publierEcran` rejoue en tête.
 */
export function refusDeLaPreuve(nom: string, env: ContextePublierEcran['env']): FinEcran | undefined {
  const preuve = preuveHumaine('ui', env, false);
  if (preuve !== undefined) return fin('configuration', preuve);
  if (!formeDuNom(nom)) return fin('configuration', `préparation ${nom} : un nom hors de sa forme (<départ>-<12 hex>) ; rien n’est écrit`);
  return undefined;
}

/** T-SUSPENS, U14a à c : ce que l'écran peut dire de l'envoi `envoiId`, resté en suspens. */
function suspensDe(ctx: ContextePublierEcran, envoiId: string): string {
  try {
    return lireApprobations(ctx.dossier).filter((l) => l.envoiId === envoiId).at(-1)?.decision === 'utilisee' ? SUSPENS : SUSPENS_NEUTRE;
  } catch (e) {
    // U14c (F4) : l'envoi reste en cours quoi qu'il arrive ; seule la promesse tombe.
    ctx.ecrire(`[publieur] publier-ecran : envoi ${envoiId} en cours, approbations illisibles (${(e as Error).message}) : l’écran ne promet pas sa confirmation`);
    return SUSPENS_NEUTRE;
  }
}

/** Approuve et publie la préparation `nom` vue à l'écran (T-PUBLIER, U1 à U15). */
export async function publierEcran(ctx: ContextePublierEcran, nom: string, vue: VueEcran): Promise<FinEcran> {
  const refus = refusDeLaPreuve(nom, ctx.env);
  if (refus !== undefined) return refus;
  const d = ctx.dossier;
  if (!existsSync(chemins(d).preparation(nom))) return fin('refus', `préparation ${nom} absente : à préparer de nouveau ; rien n’est écrit`);
  const p = lirePreparation(d, nom);
  if (vue.lot !== p.lotSha256 || vue.arrivee !== p.arrivee.empreinte) return fin('refus', `préparation ${nom} : ce que tu as vu n’est plus cette préparation (son lot ou son arrivée a changé) : à actualiser ; rien n’est écrit`);
  if (rienNeChange(p)) return fin('refus', `préparation ${nom} : rien ne change (l’arrivée est le départ) ; rien n’est écrit`);
  const pubs = lirePublications(d);
  const c = derniereConfirmee(pubs) ?? { numero: 0, empreinte: EMPREINTE_VIDE };
  if (canonique(p.depart) !== canonique(c)) {
    const parCeLot = (envoiId: string): boolean => lireApprobations(d).some((a) => a.envoiId === envoiId && a.lotSha256 === p.lotSha256);
    const deCeLot = [...dernieresParEnvoi(pubs).values()].some((l) => estConfirmation(l.resultat) && canonique(l.apres) === canonique(c) && parCeLot(l.envoiId));
    if (canonique(c) === canonique(p.arrivee) && deCeLot) return fin('deja-publiee', `préparation ${nom} : déjà publiée sous le n° ${c.numero}`, c.numero);
    return fin('refus', `préparation ${nom} : la publication en ligne a changé (n° ${c.numero}, la préparation part du n° ${p.depart.numero}) : à préparer de nouveau ; rien n’est écrit`);
  }
  const blocages = blocagePresent(d);
  if (blocages.length > 0) return fin('refus', `rien n’est approuvé sous ${blocages.join(', ')}`);
  const ids = enCours(d);
  if (ids.length > 0) return fin('en-cours', `un envoi est en cours (${ids.join(', ')}) : ${SUSPENS_NEUTRE} ; rien n’est approuvé`);
  // U7 bis (J1 à J5) : un journal illisible lève, l'arrêt du dossier que `principal` rend en 1.
  if (etatDuJournal(d, p, vue.journal).bouge) return fin('refus', `préparation ${nom} : le journal des épisodes a changé depuis ce que tu as vu : ${p.type === 'lot' ? 'Actualise pour préparer un nouveau lot' : 'relis cette page'} ; rien n’est écrit`);
  // U7 ter (S-8, PR07bR-D12) : la vue recalculée juge ce qui a été montré, avant toute écriture (F17).
  let calculee;
  try {
    calculee = vuePreparation(d, nom, p.source, ctx.horloge);
  } catch (e) {
    if (e instanceof EnvoiImpossible) return fin('refus', `préparation ${nom} : l’export de cette préparation ne correspond plus : à préparer de nouveau ; rien n’est écrit`);
    throw e;
  }
  if (calculee.incomplet.length > 0) return fin('refus', `préparation ${nom} : cette préparation ne se montre pas en entier : elle ne se publie pas ici ; rien n’est écrit`);
  if (calculee.resume !== vue.resume) return fin('refus', `préparation ${nom} : ce résumé n’est pas celui de cette préparation ; rien n’est écrit`);
  let a;
  try {
    a = approuver({ dossier: d, actif: ctx.actif, source: ctx.client.source, horloge: ctx.horloge, nouvelId: () => ctx.client.nouvelId() }, nom, 'ui', vue.resume);
  } catch (e) {
    if (e instanceof RefusApprobation) return fin('refus', e.message);
    throw e;
  }
  // T1-1, T1-3 (revue 1 de 07b-4) : `publier` peut lever après l'envoi ; l'issue se décide alors par le registre et par
  // l'envoi en suspens, comme après un retour normal (U9 à U15).
  let texte: string;
  try {
    texte = (await publier(ctx, a.approbationId)).texte;
  } catch (e) {
    if (!(e instanceof EnvoiImpossible || e instanceof ErreurDossier)) throw e;
    texte = e.message;
  }
  const ligne = dernieresParEnvoi(lirePublications(d)).get(a.envoiId);
  if (ligne !== undefined) return estConfirmation(ligne.resultat) ? fin('publiee', `publiée sous le n° ${ligne.numero}`, ligne.numero) : fin('refus', texte);
  return enCours(d).includes(a.envoiId) ? fin('en-cours', `${texte} : ${suspensDe(ctx, a.envoiId)}`) : fin('refus', texte);
}
