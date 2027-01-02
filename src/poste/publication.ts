/**
 * Préparer, approuver et envoyer depuis le poste, puis lire l'issue (plan PR-07c § 2.3 ; § 4.3 C11 à C18 ; § 4.5 ;
 * § 4.6 R10 à R18). `corriger` et `revenir` passent tous deux par ici ; la boucle du 409 est la leur.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D1 (24/11/2026) : une seule fabrique, `contexteDuPoste`, pose toujours `sansRenouvellement` et `actif: true`.
 *   L'envoi est celui de l'atelier (`publier`, `reprendre`), sur le dossier du poste : aucune seconde table d'envoi ;
 * - PR07c-D2 (24/11/2026) : le poste n'écrit aucun retrait, d'où `sansRenouvellement` ;
 * - PR07c-D3 (24/11/2026) : la phrase se redemande juste avant de sceller ; elle rouvre la clé, et ce client neuf relit
 *   `etat` (C16), puis scelle l'envoi ;
 * - PR07c-D4 (24/11/2026) : `approuver` reste seule à écrire `approuvee`, méthode `poste`, C étant le départ lu sur le site ;
 *   la preuve humaine : un terminal, le mot « publier », la phrase ;
 * - F17 : `preparer` rejoue, avant d'écrire, les règles que le site rejouera (schéma des lignes, `reglesPublication`) et
 *   ses plafonds (`etat.limites`), l'approbation jointe ; C16 compare à C7 ce que le site juge, avant `approuver` ;
 * - § 4.5 : l'issue se lit au registre du poste, puis dans `envois/` ; aucun texte du site n'est recopié au terminal,
 *   seulement le code écrit au registre (sa forme est `[a-z-]`) ;
 * - PR10-D13 (24/11/2026) : un 409 `vignettes-absentes` n'est pas dans `CONFLITS` (le poste redemanderait l'approbation
 *   sans fin) : c'est un refus en sortie 1, dont le remède vient de la commande (`revenir`, `corriger`).
 */
import { join } from 'node:path';
import { canonique } from '../lib/catalog/canonique.ts';
import { CLE, TABLES } from '../lib/catalog/empreinte.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import { ecrireExport } from '../lib/catalog/exportComplet.ts';
import { calculerComplet, calculerLot, controlerTaille } from '../lib/catalog/lot.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../lib/catalog/plafonds.ts';
import { reglesPublication, trierBloquants } from '../lib/catalog/reglesPublication.ts';
import type { Bloquant, Lignes } from '../lib/catalog/reglesPublication.ts';
import { MODELE } from '../lib/catalog/schemaEnvoi.ts';
import type { Approbation } from '../lib/catalog/schemaEnvoi.ts';
import { problemesDeLigne } from '../lib/catalog/schemaPublication.ts';
import { approuver, RefusApprobation } from '../publieur/approbations.ts';
import type { ContexteApprobation } from '../publieur/approbations.ts';
import type { Client } from '../publieur/client.ts';
import { chemins, ecrireAtomique, ecrireJson, ErreurDossier } from '../publieur/dossier.ts';
import { enCours, EnvoiImpossible, publier } from '../publieur/envoi.ts';
import type { Contexte } from '../publieur/envoi.ts';
import { dernieresParEnvoi, ecrirePreparation, estConfirmation, lireApprobations, lirePublications } from '../publieur/registres.ts';
import type { LigneApprobation, Point } from '../publieur/registres.ts';
import { LIGNES, texteDuDefaut } from '../publieur/reponses.ts';
import type { EtatLu } from '../publieur/reponses.ts';
import type { Terminal } from '../publieur/secours.ts';
import { nommerBloquants } from '../server/catalogue/instantane.ts';
import { visible } from './correction.ts';
import { clientDuPoste, lireEtatDuSite } from './lecture.ts';
import type { OptionsPoste } from './lecture.ts';
import { confirmerPublier, lirePhrase } from './saisie.ts';
import type { Clavier } from './saisie.ts';

export type ContexteDuPoste = Contexte & Omit<ContexteApprobation, 'poste'> & { actif: true; sansRenouvellement: true };
/** Ce que le poste veut publier : un lot (corriger) ou un retour (revenir), sur `etat` lu en C7 ou R7. */
export type Demande = { etat: EtatLu; depart: Point; resume: string } & (
  | { type: 'lot'; lignesDepart: Lignes; arrivee: Lignes }
  | { type: 'complet'; arrivee: Lignes; numero: number }
);
export type Preparee = { issue: 'preparee'; nom: string; arrivee: Point; demande: Demande } | { issue: 'refus'; sortie: 2; texte: string };
export type Saisie = { terminal: Pick<Terminal, 'estTerminal' | 'demander'>; entree: Clavier; ecrire: (texte: string) => void };
export type Approuvee =
  | { issue: 'approuvee'; ctx: ContexteDuPoste; approbation: LigneApprobation }
  | { issue: 'a-bouge'; texte: string }
  | { issue: 'refus'; sortie: 1 | 2; texte: string };
/** `conflit` : un 409 que la boucle de `corriger` ou de `revenir` reprend (§ 4.5) ; son code est celui du registre. */
export type IssueDuPoste =
  | { issue: 'publiee'; sortie: 0; numero: number; texte: string }
  | { issue: 'en-suspens' | 'refus'; sortie: 1; texte: string }
  | { issue: 'conflit'; code: string; texte: string };

const PLAFONDS = { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX };
/** Le lot du poste n'a pas d'événements : trois ensembles vides, et un `retires` vide refuse toute sortie d'épisode (§ 2.1). */
const SANS_EVENEMENT = { retires: new Set<string>(), dejaPublies: new Set<string>(), finalises: new Set<string>() };
/** Les abandons d'un envoi que le site refuse parce qu'il a bougé (`reponses.ts`), plus le 409 `modele` d'un corps ancien (D33). */
const CONFLITS = new Set([...LIGNES.filter((l) => l.conduite === 'abandonner').flatMap((l) => l.envoi), 'modele']);

/** D1 : le contexte de toute commande du poste, pour l'envoi comme pour l'approbation. */
export function contexteDuPoste(o: Pick<OptionsPoste, 'dossier' | 'poste' | 'ports' | 'horloge'>, client: Client): ContexteDuPoste {
  return {
    dossier: o.dossier, client, ports: o.ports, cleId: o.poste.cleId, horloge: o.horloge ?? Date.now,
    source: client.source, nouvelId: () => client.nouvelId(), actif: true, sansRenouvellement: true,
  };
}

/** « Marqué » (§ 4.8) : la dernière ligne de l'approbation vaut `utilisee`, la requête a pu partir ; un registre illisible lève. */
export const estMarque = (d: string, approbationId: string | undefined): boolean =>
  lireApprobations(d).filter((l) => l.approbationId === approbationId).at(-1)?.decision === 'utilisee';

/** P7 (§ 4.8) : le site et le clone n'ont pas le même modèle ; le texte dit qui doit se mettre à jour. */
export const texteDuModele = (site: number): string =>
  `le site est au modèle ${site}, ton clone au modèle ${MODELE} : ${site < MODELE ? 'attends sa mise en service, puis relance' : 'mets ton clone à jour, puis relance'}`;

/** C11 à C13, R10 à R13 : l'arrivée jugée comme le site la jugera, les plafonds, puis la préparation écrite. */
export function preparer(ctx: ContexteDuPoste, d: Demande): Preparee {
  const source = ctx.client.source;
  const refus = (quoi: string, detail: string): Preparee => ({ issue: 'refus', sortie: 2, texte: `${quoi} : ${visible(detail)} ; rien n’est envoyé` });
  const schema = TABLES.flatMap((t) => d.arrivee[t].flatMap((l): Bloquant[] =>
    problemesDeLigne(t, l).map((p) => ({ regle: 'schema', table: t, cle: String(l[CLE[t]]), champ: p.champ, message: p.message }))));
  const calcul = d.type === 'lot'
    ? calculerLot({ depart: d.lignesDepart, arrivee: d.arrivee, etat: SANS_EVENEMENT, evenements: [], base: d.depart, source })
    : calculerComplet({ motif: 'retour', arrivee: d.arrivee, base: d.depart, numero: d.numero, source });
  const bloquants = [...schema, ...reglesPublication(d.arrivee, source).bloquants, ...calcul.bloquants];
  if (bloquants.length > 0 || calcul.corps === undefined) return refus('l’arrivée enfreint une règle du site', nommerBloquants(trierBloquants(bloquants)));
  const corps = calcul.corps;
  const lot = lotSha256(corps);
  // Le corps plein d'essai : l'identifiant et l'heure ont la longueur des vrais, le résumé est celui qui sera approuvé.
  const essai: Approbation = { approbationId: ctx.nouvelId(), le: new Date(ctx.horloge()).toISOString(), methode: 'poste', base: corps.base, apres: corps.apres, lotSha256: lot, resume: d.resume };
  const plafonds = controlerTaille({ ...corps, approbation: essai } as never, d.etat.limites, PLAFONDS).bloquants;
  if (plafonds.length > 0) return refus('l’envoi dépasse les plafonds du site', plafonds.map((b) => b.message).join(' ; '));
  const nom = `${corps.base.numero}-${lot.slice(0, 12)}`;
  const construit = chemins(ctx.dossier).construit(nom);
  ecrireJson(join(construit, `${corps.type}.json`), corps);
  ecrireAtomique(join(construit, 'export.gz'), ecrireExport(d.arrivee).compresse);
  // En dernier : une préparation coupée n'a pas de preparation.json, et la suivante réécrit tout.
  ecrirePreparation(ctx.dossier, nom, {
    v: 1, source, type: corps.type, motif: corps.type === 'lot' ? 'publication' : 'retour', depart: corps.base, arrivee: corps.apres, lotSha256: lot,
    rangs: { episodes: 0, identifiants: 0 }, caduques: [],
  });
  return { issue: 'preparee', nom, arrivee: corps.apres, demande: d };
}

/** Ce que le site juge d'un envoi : s'il a changé entre C7 et C16, rien n'est approuvé. */
const ceQueJugeLeSite = (e: EtatLu): string =>
  canonique([e.source, e.modele, e.catalogueFerme, e.publicationsPermises, e.aDepasser, e.baseEnRetard, e.base, e.instantane, e.limites]);

/** C14 à C17, R15 à R17 : « publier », la seconde phrase, `etat` relu, puis `approuver`. L'écran est écrit avant. */
export async function approuverSurLePoste(o: Omit<OptionsPoste, 'phrase'>, p: Extract<Preparee, { issue: 'preparee' }>, s: Saisie): Promise<Approuvee> {
  if (!(await confirmerPublier(s.terminal))) return { issue: 'refus', sortie: 2, texte: 'abandonné à ta demande : rien n’est envoyé' };
  // D3 : une phrase fausse lève `CleRefusee` (sortie 2), une saisie coupée `SaisieInterrompue` ; rien n'est écrit.
  const client = clientDuPoste({ ...o, phrase: await lirePhrase(s.entree, s.ecrire, 'Phrase secrète, pour sceller : ') });
  const ctx = contexteDuPoste(o, client);
  const relu = await lireEtatDuSite(client);
  if (relu.sortie !== 0) return { issue: 'refus', sortie: 1, texte: `${relu.texte} ; rien n’est envoyé` };
  if (ceQueJugeLeSite(relu.etat) !== ceQueJugeLeSite(p.demande.etat)) return { issue: 'a-bouge', texte: 'le site a changé depuis ta lecture : rien n’est approuvé, on relit' };
  try {
    return { issue: 'approuvee', ctx, approbation: approuver({ ...ctx, poste: { depart: p.demande.depart } }, p.nom, 'poste', p.demande.resume) };
  } catch (e) {
    if (e instanceof RefusApprobation) return { issue: 'refus', sortie: 2, texte: visible(e.message) };
    throw e;
  }
}

/**
 * C18, R18 : l'envoi par `publier`, puis son issue (§ 4.5), lue au registre, dans `envois/`, puis dans `etat`.
 * `remedeVignettes` : ce que dit un 409 `vignettes-absentes`, propre à chaque commande (PR10-D13, 24/11/2026).
 */
export async function envoyerSurLePoste(ctx: ContexteDuPoste, a: LigneApprobation, remedeVignettes: string): Promise<IssueDuPoste> {
  const n = a.apres.numero;
  try {
    await publier(ctx, a.approbationId);
  } catch (e) {
    if (!(e instanceof EnvoiImpossible || e instanceof ErreurDossier)) throw e;
    return estMarque(ctx.dossier, a.approbationId)
      ? { issue: 'en-suspens', sortie: 1, texte: `${visible(e.message)} : l’envoi n° ${n} est en suspens : relance la même commande` }
      : { issue: 'refus', sortie: 1, texte: `${visible(e.message)} : rien n’est parti` };
  }
  const ligne = dernieresParEnvoi(lirePublications(ctx.dossier)).get(a.envoiId);
  if (ligne !== undefined && estConfirmation(ligne.resultat)) {
    return { issue: 'publiee', sortie: 0, numero: ligne.numero, texte: `Publication n° ${ligne.numero} (${ligne.apres.empreinte.slice(0, 8)}) en ligne, scellée par ${ctx.cleId}.` };
  }
  if (ligne !== undefined && CONFLITS.has(ligne.resultat)) return { issue: 'conflit', code: ligne.resultat, texte: 'le site a changé pendant ton envoi : rien n’est publié' };
  // D13 : le poste n'a pas de vignettes ; seul venus les dépose, d'où un refus et jamais un conflit (pas de boucle d'approbation).
  if (ligne?.resultat === 'vignettes-absentes') return { issue: 'refus', sortie: 1, texte: `${remedeVignettes} ; rien n’est publié` };
  // raccourci : le registre ne garde que le code, pas la `limite` d'un `trop-gros` ; C12 rend ce refus improbable. À revoir si l'essai le montre.
  if (ligne !== undefined) return { issue: 'refus', sortie: 1, texte: `le site refuse l’envoi n° ${n} (${ligne.resultat}) : ${texteDuDefaut({ conduite: 'defaut', code: ligne.resultat, cause: 'defaut' })} ; rien n’est publié` };
  // Le `texte` de `publier` est une formule de l'atelier (EV4) : le poste dit la sienne.
  if (!enCours(ctx.dossier).includes(a.envoiId)) return { issue: 'refus', sortie: 1, texte: `l’envoi n° ${n} n’est pas parti : relance la commande` };
  const lu = await ctx.client.etat();
  if (lu.conduite === 'confirmer' && lu.valeur.modele !== MODELE) return { issue: 'en-suspens', sortie: 1, texte: texteDuModele(lu.valeur.modele) };
  return { issue: 'en-suspens', sortie: 1, texte: `on ne sait pas si l’envoi n° ${n} est arrivé : relance la même commande` };
}
