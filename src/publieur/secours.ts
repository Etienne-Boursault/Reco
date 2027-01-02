/**
 * La commande de secours `approuver <préparation> --source <id>` (plan PR-07b § 1.4 et § 3.9 T-PREUVE ; `03` § 5 ;
 * `04` § 5 ; PR07b-D14, D15) : quand l'écran « Publier » ne répond pas, Étienne approuve une préparation au terminal de
 * venus ; la commande ne publie pas, elle affiche la commande `publier` à lancer ensuite.
 *
 * Choix qui peuvent surprendre (PR-07b-4, tranche 4.1, 23/11) :
 * - T-PREUVE P5 : la preuve `cli` d'abord (`preuveHumaine`), puis la forme du nom (`formeDuNom`), avant toute lecture :
 *   sans terminal, code 2, rien n'est lu ni demandé ; la tâche planifiée ne peut pas approuver ;
 * - P3, P4 : la préparation se montre (type, motif, départ, arrivée, le résumé du lot, ses événements), puis les 8 premiers
 *   caractères de l'empreinte d'arrivée se demandent ; faux, vides, ou la fin de saisie : code 1, rien n'est écrit ;
 *   les espaces autour sont retirés, la casse compte ;
 * - SIG-D7 (PR-SIGNALEMENTS, « SD-Q1 B », 1/1/2027) : chaque signalement ⚠️ posé, changé ou retiré se montre en entier
 *   avant la question, renvoi complet compris ; le départ et l'arrivée se lisent avant tout affichage, un export
 *   illisible arrête sans rien écrire (F17) ;
 * - PR07b-D15, F17 : l'alerte `approbation-secours` (au journal des alertes, puis au salon) s'écrit par le crochet
 *   `avantEcriture` d'`approuver`, après tous ses contrôles et **avant** la ligne de l'approbation ; une alerte qui ne
 *   s'écrit pas refuse : jamais une approbation sans trace ; une ligne qui ne s'écrit pas ensuite (un registre abîmé)
 *   laisse l'alerte sans approbation, le sens sûr. Le double clic (une approbation déjà là, rendue sans rien écrire) n'en
 *   écrit pas de seconde ;
 * - le résumé de l'approbation se compose des comptes du lot (comme PR07b-D27 pour l'écran), jamais d'un texte libre ;
 * - un refus d'`approuver` sort en 1 avec son texte ; ses arrêts du dossier (une préparation absente) remontent tels
 *   quels, que `principal` rend en 1 ;
 * - l'interrupteur et le verrou sont ceux de `principal`, avant cette fonction (PR07v-D57, D4) ; la commande est branchée
 *   dans `principal` (`approuver`, tranche 4.2b), qui exige `RECO_PUBLICATION_VERROU=1` ;
 * - revue 1, T1-2 (23/11) : la question des 8 caractères est bornée à 5 minutes (`DELAI_SAISIE_MS`), car le verrou de
 *   `publication/` est tenu pendant qu'elle attend (la vérification des 10 minutes et l'écran attendraient) : au-delà, la
 *   fin de saisie, donc code 1 et rien d'écrit ;
 * - revue 1, T1-6 : une approbation déjà là (le double clic, rendue sans l'alerte) se dit « déjà approuvée (<méthode>, le
 *   <date>) », jamais « approuvée par la commande de secours » : le message ne promet pas une alerte qui n'a pas eu lieu.
 */
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { approuver, formeDuNom, RefusApprobation } from './approbations.ts';
import type { ContexteApprobation } from './approbations.ts';
import { chemins, lireJson } from './dossier.ts';
import type { PortAlertes } from './ports.ts';
import { preuveHumaine } from './preuve.ts';
import { lirePreparation } from './registres.ts';
import { etatsDeLaPreparation } from './vuePreparation.ts';
import { compteDesSignalements, lignesDesSignalements, signalementsQuiChangent } from './vueSignalements.ts';

/** Le terminal d'Étienne : `ecrire` une ligne ; `demander` rend la ligne tapée, ou `undefined` à la fin de saisie. */
export interface Terminal { estTerminal: boolean; ecrire(texte: string): void; demander(question: string): Promise<string | undefined> }
export interface ContexteSecours extends ContexteApprobation { env: Readonly<Record<string, string | undefined>>; terminal: Terminal; alertes: PortAlertes }
export interface FinSecours { fait: boolean; texte: string; code?: number }

/** T1-2 : la durée au bout de laquelle la question des 8 caractères est abandonnée. */
export const DELAI_SAISIE_MS = 300_000;

/** Le terminal du processus : `entree` (l'entrée standard) est un terminal si son `isTTY` le dit ; `demander` abandonne après `DELAI_SAISIE_MS`. */
export function terminalDe(entree: NodeJS.ReadableStream & { isTTY?: boolean }, ecrire: (texte: string) => void): Terminal {
  return {
    estTerminal: entree.isTTY === true,
    ecrire,
    demander: (question) => new Promise((rendre) => {
      ecrire(question);
      const rl = createInterface({ input: entree, terminal: false });
      const borne = setTimeout(() => rl.close(), DELAI_SAISIE_MS);
      rl.once('line', (ligne) => {
        clearTimeout(borne);
        rendre(ligne);
        rl.close();
      });
      rl.once('close', () => {
        clearTimeout(borne);
        rendre(undefined);
      });
    }),
  };
}

const refus2 = (texte: string): FinSecours => ({ fait: false, code: 2, texte: `[publieur] ${texte} ; rien n’est écrit` });
/**
 * T-PREUVE P5 : la preuve `cli`, puis la forme du nom ; rend le refus (code 2), ou `undefined`. Une seule règle, que
 * `principal` joue **avant** de créer le client (les vecteurs, la clé, T1-4) et que `approuverEnSecours` rejoue en tête.
 */
export function refusDeLaPreuve(nom: string, env: ContexteSecours['env'], estTerminal: boolean): FinSecours | undefined {
  const preuve = preuveHumaine('cli', env, estTerminal);
  if (preuve !== undefined) return refus2(preuve);
  return formeDuNom(nom) ? undefined : refus2(`préparation ${nom} : un nom hors de sa forme (<départ>-<12 hex>)`);
}

/** `approuver <nom>` au terminal : la preuve, la préparation montrée, les 8 caractères, l'alerte, puis la ligne. */
export async function approuverEnSecours(ctx: ContexteSecours, nom: string): Promise<FinSecours> {
  const refus = refusDeLaPreuve(nom, ctx.env, ctx.terminal.estTerminal);
  if (refus !== undefined) return refus;
  const non = (texte: string): FinSecours => ({ fait: false, code: 1, texte: `[publieur] ${texte} ; rien n’est écrit` });
  const p = lirePreparation(ctx.dossier, nom);
  const corps = lireJson(join(chemins(ctx.dossier).construit(nom), `${p.type}.json`), z.record(z.string(), z.unknown()), `préparation ${nom}, ${p.type}.json`);
  const evenements = Array.isArray(corps.evenements) ? corps.evenements : [];
  const { depart, arrivee } = etatsDeLaPreparation(ctx.dossier, nom, p);
  const signalements = signalementsQuiChangent(depart, arrivee);
  const compte = compteDesSignalements(signalements);
  const t = ctx.terminal;
  t.ecrire(`préparation ${nom}`);
  t.ecrire(`type : ${p.type}`);
  t.ecrire(`motif : ${p.motif}`);
  t.ecrire(`départ : n° ${p.depart.numero} (${p.depart.empreinte})`);
  t.ecrire(`arrivée : n° ${p.arrivee.numero} (${p.arrivee.empreinte})`);
  if (p.type === 'lot') t.ecrire(`résumé : ${canonique(corps.resume)}`);
  t.ecrire(`événements : ${evenements.length}`);
  for (const e of evenements) t.ecrire(`  ${canonique(e)}`);
  for (const ligne of [...compte, ...lignesDesSignalements(signalements)]) t.ecrire(ligne);
  const tape = await t.demander('les 8 premiers caractères de l’empreinte d’arrivée : ');
  if (tape === undefined) return non(`préparation ${nom} : fin de saisie ou délai de 5 minutes dépassé, sans les 8 caractères`);
  if (tape.trim() !== p.arrivee.empreinte.slice(0, 8)) return non(`préparation ${nom} : ce ne sont pas les 8 premiers caractères de l’empreinte d’arrivée`);
  const r = corps.resume as { ajouts: number; modifications: number; retraits: number };
  const resume = `${[p.type === 'lot'
    ? `Commande de secours : ${r.ajouts} ajout(s), ${r.modifications} modification(s), ${r.retraits} retrait(s), ${evenements.length} événement(s)`
    : `Commande de secours : renvoi complet (${p.motif})`, ...compte].join(' ; ')}.`;
  let alerte = false;
  const alerter = (a: Parameters<NonNullable<ContexteApprobation['avantEcriture']>>[0]): void => {
    const texte = `approbation ${a.approbationId} par la commande de secours (méthode cli) : préparation ${nom}, du n° ${a.base.numero} au n° ${a.apres.numero}`;
    if (!ctx.alertes.signaler('approbation-secours', texte)) throw new RefusApprobation(`préparation ${nom} : l’alerte approbation-secours ne s’écrit pas ; rien n’est écrit`);
    alerte = true;
  };
  try {
    const a = approuver({ ...ctx, avantEcriture: alerter }, nom, 'cli', resume);
    const suite = `pour publier : publier ${a.approbationId} --source ${ctx.source}`;
    return { fait: true, texte: alerte ? `approuvée par la commande de secours : ${a.approbationId} ; ${suite}` : `déjà approuvée (${a.methode}, le ${a.le}) : aucune alerte écrite ; ${suite}` };
  } catch (e) {
    if (e instanceof RefusApprobation) return { fait: false, code: 1, texte: `[publieur] ${e.message}` };
    throw e;
  }
}
