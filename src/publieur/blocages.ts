/**
 * Les blocages et les compteurs du publieur (plan PR-07v § 4.4.5 et § 19.0 ; `03` § 10 ; `04` § 3 et
 * § 5 ; PR07v-D17, D21, D35, D48) : un blocage est un fichier à la racine de `publication/`, que
 * `blocagePresent` (`dossier.ts`, la seule règle des portes, F2) voit ; la vérification et
 * `recuperer` posent ceux de `BLOQUE` (PR07v-D183, R-13 : D181 en a ajouté un), les remises `BLOQUE-ECHECS-REMISE`,
 * `lever` les retire tous ; `compteurs.json`, le port réel des compteurs.
 *
 * Choix qui peuvent surprendre (PR-07v-4a, 19/11) :
 * - D35 : un blocage arrête tout envoi (`preparer`, `publier`, les renvois, la remise), jamais une
 *   lecture ni une confirmation ; c'est `blocagePresent` qui le dit, partout ;
 * - `poser` n'écrit qu'une fois : un blocage déjà là garde son heure et son motif ;
 * - `lever` (LE-1, LE-2) ne lève qu'un blocage posé, et écrit son alerte « levé par toi » **avant**
 *   d'effacer le fichier : un arrêt entre les deux laisse le blocage, et le `lever` suivant redit
 *   l'alerte ; un blocage effacé à la main vaut levé, sans alerte (§ 4.4.5) ; `lever` n'obéit pas à
 *   l'interrupteur (D32) ;
 * - PR07v-D127 : `compteurs.json`, `{ v: 1, comptes }`, s'écrit d'un coup à chaque changement ;
 *   `causes()` liste les causes comptées, pour que la vérification remette celles qu'elle n'a pas
 *   vues (D67) ; illisible, il arrête (F4).
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8, PR07v-D135) : `lever` refuse un `BLOQUE-*` qui n'est pas un
 * fichier avant toute alerte (R-14), et n'efface le blocage que si l'alerte « levé par toi » est écrite
 * (R-6 : le port réel ne lève jamais, il rend faux).
 *
 * Revue 2 de 07v-4a (19/11, plan § 19.9, PR07v-D138, T2-5) : un lien, même cassé, n'est pas un fichier
 * (`lstatSync`) ; un effacement qui échoue après l'alerte laisse une seconde alerte, qui la corrige.
 *
 * PR-07v-4b (19/11, plan § 4.4.5 et § 20.0 ; PR07v-D39) : `echecsRemise`, le compte des remises qui
 * échouent, dans `compteurs.json` sous la cause `echecs-remise` ; à deux de suite, `BLOQUE-ECHECS-REMISE`
 * et son alerte ; une remise confirmée et `lever BLOQUE-ECHECS-REMISE` le remettent à 0 (la vérification
 * aussi, sur une observation `conforme`), jamais « une cause qu'elle n'a pas vue » (D127).
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8) :
 * - PR07v-D151 (R-4, F17) : le remède de `BLOQUE-ECHECS-REMISE` donne la commande que `renvoyer --remise`
 *   accepte (`commandeDeRemise`, la seule forme, F2) : passé 30 minutes sans observation conforme, la
 *   vérification ne remet plus d'elle-même ;
 * - PR07v-D152 (R-8) : un `BLOQUE-ECHECS-REMISE` effacé à la main vaut levé : l'échec suivant repart de 1 ;
 * - PR07v-D153 (R-9) : le fichier du blocage garde le texte de son alerte et son remède ; une alerte qui ne
 *   s'écrit pas fait rendre faux à `remiseEchouee` (le journal d'erreurs l'a, F4).
 *
 * PR-07v-5c (20/11, plan § 4.6.6 ; table F17 au journal du plan, § 24.0) :
 * - PR07v-D53 : `lever RECUPERATION-EN-ATTENTE` tient pour contrôlés les imports jusqu'à nC (la dernière publication
 *   confirmée) : `imports/controle.json` y est porté après l'alerte qui le dit, et avant l'effacement ; `jusqua` ne
 *   recule jamais. Un effacement à la main ne l'avance pas : le `recuperer` suivant refait le contrôle ;
 * - `BLOQUE-APRES-RESTAURATION` (`APRES_RESTAURATION`) : posé aussi par la fin de `recuperer`, après l'import d'une
 *   publication de venus qu'elle ne connaissait pas (J4 bis, ligne R5 du § 4.6.6, `controle.ts`).
 *
 * Revue 1 de 07v-5c (20/11, journal § 24.2) : PR07v-D204, D205 : `estFichier`, la garde `lstat` que reprend la fin de `recuperer` ;
 * `lever` lit le registre et `controle.json` avant l'alerte, et écrit `controle.json` sous le même `try` que l'effacement ;
 * `jusquaControle` dit le remède d'un `controle.json` illisible (le retirer fait tout recontrôler, D203).
 *
 * PR-07b-8, tranche 8.2 (23/11 ; T-LEVER § 3.14, T-FICHIERS § 3.16, PR07b-D40) : `lever BLOQUE-RECUPERATION` réussi efface les
 * deux fichiers d'`imports/`, après le blocage (X9, LE-1) ; une panne ne le repose pas, le texte la dit. `lever
 * RECUPERATION-EN-ATTENTE` efface `defauts.json` après `jusqua`, sous le même `try` (X10) : dans l'autre ordre, un `jusqua`
 * en panne ôterait à l'écran « J'accepte l'écart » (L2) ; le conflit reste. Un refus (X8) et tout autre blocage (X11) n'y touchent pas.
 *
 * PR-07b-R1, tranche R1.4 (23/11 ; PR07bR-D4, C-2, D-3) : `motifAffiche`, la seule règle de ce que le motif de R6 dit encore de vrai
 * à l'affichage ; le fichier du blocage ne change pas. Le motif d'un conflit d'import, qui ne porte pas `CORRIGER_R6`, reste intact.
 */
import { existsSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'astro/zod';
import { blocagePresent, chemins, ecrireJson, effacerBlocage, ErreurDossier, lireJson, raisonDe } from './dossier.ts';
import { effacerDefauts, noterFichiers } from './fichiersConflit.ts';
import type { PortAlertes, PortCompteurs, Ports } from './ports.ts';
import { derniereConfirmee, lirePublications } from './registres.ts';
import type { Resultat } from './retraits.ts';

/** Les blocages que pose la vérification (V4, V5b, V3), et `BLOQUE-RECUPERATION`, que posent `recuperer` et V3 (07v-5a, `classer.ts`). */
export const BLOQUE = { inconnue: 'BLOQUE-PUBLICATION-INCONNUE', incertaine: 'BLOQUE-REMISE-INCERTAINE', recuperation: 'RECUPERATION-EN-ATTENTE', recuperationBloquee: 'BLOQUE-RECUPERATION' } as const;
/** Posé à la restauration (`04` § 3), ou par `recuperer` après une J4 bis importée (R5, 07v-5c). */
export const APRES_RESTAURATION = 'BLOQUE-APRES-RESTAURATION';

const SCHEMA_CONTROLE = z.strictObject({ v: z.literal(1), jusqua: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
const cheminControle = (d: string): string => join(d, 'imports', 'controle.json');
/** `imports/controle.json` (D53) : le dernier numéro importé que couvre un contrôle passé, ou que tu as tenu pour contrôlé ; absent : 0 ; illisible : arrêt (F4). */
export function jusquaControle(d: string): number {
  if (!existsSync(cheminControle(d))) return 0;
  try {
    return lireJson(cheminControle(d), SCHEMA_CONTROLE, 'imports/controle.json').jusqua;
  } catch (e) {
    // `lireJson` ne lève que des `ErreurDossier` : le fichier est illisible, ou hors de son schéma.
    throw new ErreurDossier(`${(e as Error).message} ; le retirer fait tout recontrôler, et un champ corrigé depuis son import compte alors comme un écart ; l’accepter, une fois le fichier retiré : lever RECUPERATION-EN-ATTENTE`); // R-4 : le remède (PR07v-D203)
  }
}
/** Écrit `imports/controle.json` à `jusqua` (atomique) ; l'appelant le fait avancer seulement. */
export function noterControle(d: string, jusqua: number): void {
  mkdirSync(dirname(cheminControle(d)), { recursive: true });
  ecrireJson(cheminControle(d), { v: 1, jusqua });
}

/** `echecsRemise` (D39) : sa cause dans `compteurs.json`, et le blocage qu'il pose à deux. */
export const ECHECS = 'echecs-remise';
export const ECHECS_REMISE = 'BLOQUE-ECHECS-REMISE';

/**
 * Ce que dit le motif de `BLOQUE-RECUPERATION` d'un contrôle en défaut (R6) de l'issue « accepter l'écart » ; `motifAffiche` le retire
 * là où l'écran ne peut plus l'offrir (PR07b-8.T1-a, T1-4 ; PR07bR-D4 : le motif stocké ne change pas).
 */
export const ACCEPTER_R6 = ' ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';
/** Ce que R6 dit de l'autre sortie (D201, R-3 : `RECUPERATION-EN-ATTENTE` est alors posé) et de la limite du contrôle (R-8, `03` § 7.3, T2-6). */
export const CORRIGER_R6 = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart)';
// « avant de », pas « pour » : un autre blocage (`BLOQUE-APRES-RESTAURATION`, posé avec R6) peut retenir encore les publications (F8).
const RESTE_A_LEVER = 'RECUPERATION-EN-ATTENTE n’est plus posé : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications';

/**
 * T-MOTIF, M1 à M4 (PR07bR-D4) : sans `CORRIGER_R6`, le motif reste intact (M1). Sinon l'offre ne reste que sous K3 acceptable (M2, M3) ;
 * sans `RECUPERATION-EN-ATTENTE`, `recuperer` n'est plus relancé et la conduite est remplacée (M4), par une phrase vraie aussi après un
 * effacement à la main : seule la réponse de `/publier/lever` dit « écart accepté ». Pour l'affichage seulement : aucune décision ne le lit.
 */
export function motifAffiche(motif: string, { attentePosee, acceptable }: { attentePosee: boolean; acceptable: boolean }): string {
  if (!motif.includes(CORRIGER_R6)) return motif;
  // raccourci : un défaut qui citerait mot pour mot ces phrases serait remplacé à leur place (affichage seul), à revoir si le motif devient structuré.
  if (!attentePosee) return motif.replace(ACCEPTER_R6, '').replace(CORRIGER_R6, RESTE_A_LEVER);
  return acceptable ? motif : motif.replace(ACCEPTER_R6, '');
}

/** Un blocage posé est un fichier, ni un dossier ni un lien, même cassé (R-14, T2-5, R-7 : la garde de `lever`, reprise par la fin de `recuperer`, F2). */
export const estFichier = (d: string, nom: string): boolean => lstatSync(join(d, nom)).isFile();

/** Pose le blocage `nom` s'il n'y est pas ; rend vrai s'il vient d'être posé. */
export function poser(d: string, nom: string, le: number, motif: string): boolean {
  if (existsSync(join(d, nom))) return false;
  ecrireJson(join(d, nom), { v: 1, le: new Date(le).toISOString(), motif });
  return true;
}

/** La commande de la remise à la main (D19, D151) : les huit premiers caractères de l'empreinte de C, la source. */
export const commandeDeRemise = (empreinte: string, source: string): string => `renvoyer --remise --empreinte ${empreinte.slice(0, 8)} --source ${source}`;

/**
 * Une remise qui échoue (D39) : le compte monte ; à deux de suite, `BLOQUE-ECHECS-REMISE` et son alerte, une
 * fois ; `commande`, celle de `commandeDeRemise` ; faux seulement si l'alerte du blocage ne s'est pas écrite (D153).
 */
export function remiseEchouee(d: string, ports: Ports, le: number, commande: string): boolean {
  let n = ports.compteurs.monter(ECHECS);
  // D152 (R-8) : au-delà de deux, le blocage absent a été effacé à la main ; il vaut levé : le compte repart de cet échec.
  if (n > 2 && !existsSync(join(d, ECHECS_REMISE))) {
    ports.compteurs.remettre(ECHECS);
    n = ports.compteurs.monter(ECHECS);
  }
  const texte = `${n} remises de suite ont échoué : ${ECHECS_REMISE} posé, aucune remise tant qu’il reste ; vérifier le site et sa base, puis lever ${ECHECS_REMISE} et lancer ${commande} (passé 30 minutes sans observation conforme, la vérification ne remet plus d’elle-même)`;
  return !(n >= 2 && poser(d, ECHECS_REMISE, le, texte)) || ports.alertes.signaler(ECHECS, texte);
}

/** Une remise confirmée, ou une observation `conforme` : `echecsRemise` revient à 0 (D39). */
export const remiseReussie = (compteurs: PortCompteurs): void => compteurs.remettre(ECHECS);

/** `lever <nom>` : l'alerte, puis l'effacement (LE-1, LE-2) ; `BLOQUE-ECHECS-REMISE` levé remet `echecsRemise` à 0 (D39). */
export function lever(d: string, nom: string, alertes: PortAlertes, compteurs?: PortCompteurs): Resultat {
  if (!blocagePresent(d).includes(nom)) return { fait: false, texte: `${nom} n’est pas posé : rien à lever` };
  // R-14, T2-5 : un dossier ou un lien (même cassé) de ce nom bloque aussi (D3), mais ne s'efface pas comme un blocage.
  if (!estFichier(d, nom)) return { fait: false, texte: `${nom} n’est pas un fichier : rien n’est levé ; le retirer à la main` };
  // D53 (F17-C8, R-6) : le registre et `imports/controle.json` lus avant l'alerte (un refus nommé s'ils échouent) ; `jusqua` porté à nC après elle, s'il avance.
  let nC: number | undefined;
  let avance = false;
  try {
    nC = nom === BLOQUE.recuperation ? (derniereConfirmee(lirePublications(d))?.numero ?? 0) : undefined;
    avance = nC !== undefined && nC > jusquaControle(d);
  } catch (e) {
    if (!(e instanceof ErreurDossier)) throw e;
    return { fait: false, texte: `${nom} reste posé : ${e.message} ; rien n’est levé` };
  }
  // R-6 : sans la trace « levé par toi », le blocage reste.
  if (!alertes.signaler('leve', `${nom} levé par toi${nC === undefined ? '' : ` : imports jusqu’au n° ${nC} tenus pour contrôlés par toi`}`)) return { fait: false, texte: `${nom} reste posé : l’alerte « levé par toi » ne s’écrit pas (voir le journal d’erreurs) ; réparer alertes.jsonl, puis relancer lever` };
  // T2-5 (D138), R-6 (D205) : ni l'écriture de `controle.json` ni l'effacement ne se jugent d'avance ; s'ils échouent, l'alerte est corrigée (F4, F8).
  const refuser = (quoi: string, remede: string, e: unknown): Resultat => {
    const code = raisonDe(e);
    alertes.signaler('leve', `${nom} n’est pas levé : ${quoi} échoue (${code}) ; il reste posé`);
    return { fait: false, texte: `${nom} reste posé : ${quoi} échoue (${code}), après l’alerte « levé par toi », que suit sa correction ; ${remede}` };
  };
  let etape = 'l’écriture de imports/controle.json';
  let remede = 'réparer imports, puis relancer lever';
  try {
    if (avance) noterControle(d, nC as number);
    if (nC !== undefined) {
      etape = 'l’effacement de imports/defauts.json'; // X10
      remede = `les imports jusqu’au n° ${nC} sont déjà tenus pour contrôlés ; ${remede}`;
      effacerDefauts(d);
    }
  } catch (e) {
    return refuser(etape, remede, e);
  }
  try {
    effacerBlocage(d, nom);
  } catch (e) {
    return refuser('son effacement', 'le retirer à la main', e);
  }
  if (nom === ECHECS_REMISE && compteurs !== undefined) remiseReussie(compteurs);
  return { fait: true, texte: `${nom} levé${nom === BLOQUE.recuperationBloquee ? noterFichiers(d) : ''}` }; // X9
}

const SCHEMA_COMPTEURS = z.strictObject({ v: z.literal(1), comptes: z.record(z.string(), z.number().int().min(1)) });

/** Le port réel des compteurs, `compteurs.json` (D21, D48). */
export function portCompteurs(d: string): PortCompteurs {
  const f = chemins(d).compteurs;
  const lire = (): Record<string, number> => (existsSync(f) ? lireJson(f, SCHEMA_COMPTEURS).comptes : {});
  return {
    monter(cause) {
      const comptes = lire();
      comptes[cause] = (comptes[cause] ?? 0) + 1;
      ecrireJson(f, { v: 1, comptes });
      return comptes[cause];
    },
    remettre(cause) {
      const comptes = lire();
      if (comptes[cause] === undefined) return;
      delete comptes[cause];
      ecrireJson(f, { v: 1, comptes });
    },
    causes: () => Object.keys(lire()).sort(),
  };
}
