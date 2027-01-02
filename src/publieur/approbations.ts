/**
 * L'approbation d'une préparation (plan PR-07v § 4.3.3 et § 18.0, table AP-0 à AP-4 ; `03` § 5 ;
 * PR07v-D7, D9, V1-29) : `approuver` est la seule fonction qui écrit une ligne `approuvee` dans
 * `registre/approbations.jsonl` ; l'écran « Publier » et la commande de secours (PR-07b) l'appellent.
 *
 * Choix qui peuvent surprendre (PR-07v-3b, 19/11) :
 * - PR07v-D9 : l'`envoiId` est tiré ici, avec l'`approbationId`, et ne change plus : la reprise
 *   d'un envoi renvoie toujours le même ;
 * - le double clic (`03` § 5) : même départ, même arrivée, même lot (`lotSha256`), une approbation
 *   dont la dernière ligne est `approuvee` et qui n'a pas expiré à l'heure de venus (`expireeA`,
 *   la règle de l'envoi, F2) : elle est rendue telle quelle, rien n'est écrit ; une approbation
 *   expirée, utilisée ou importée n'est jamais rendue (V1-29) : une neuve est écrite ;
 * - F17 (§ 18.0) : la préparation se juge **avant** l'ajout de la ligne : son `preparation.json`,
 *   son nom (le départ et 12 hex du `lotSha256`), sa source (celle de la commande, que l'enveloppe
 *   portera, D98), le `lotSha256` recalculé de son corps (`lotSha256` du catalogue), l'empreinte de
 *   son export, et son départ, qui doit être C (sans C : le départ 0, vide, d'une `premiere`) ;
 * - PR07v-D32 : elle obéit à l'interrupteur : coupée, rien n'est écrit (`actif`, que l'appelant
 *   tire de `lireConfiguration`) ;
 * - PR07v-D107 (historique ; livrée par PR-07b-4, 23/11) : `principal` livre deux commandes qui l'appellent : `approuver`
 *   (la commande de secours, `secours.ts` : un terminal et les 8 caractères de l'empreinte, `03` § 5) et `publier-ecran`
 *   (le bouton de l'écran, `publierEcran.ts`) ; seule cette fonction écrit la ligne `approuvee`.
 *
 * Revue 1 de 07v-3b (19/11, plan § 18.8) :
 * - R-8 : le nom (sa forme, avant toute lecture : un nom venu de l'écran ne lit rien hors de
 *   `preparations/`), la méthode (`ui` ou `cli`) et le résumé (1 à 1000 caractères) se jugent
 *   d'abord : un refus, jamais une erreur de schéma à l'ajout de la ligne ;
 * - PR07v-D117 (R-9, F17) : le corps se compare à l'approbation à écrire par `ecartsDuLot`, la règle
 *   de l'écriture de l'envoi (F2) : sa forme, son type, son motif, son départ et son arrivée, que le
 *   `lotSha256` ne couvre pas ; et sa source à celle de `preparation.json`. Tout ce que `publier`
 *   refuserait à l'écriture de l'envoi est refusé avant l'approbation.
 *
 * PR-07b-4, tranche 4.1 (23/11 ; plan PR-07b § 1.4, PR07b-D15, F17) : le crochet `avantEcriture` du contexte reçoit la
 * ligne à écrire après tous les contrôles, juste avant son ajout ; s'il lève, l'erreur remonte et rien n'est écrit (la
 * commande de secours, `secours.ts`, y écrit l'alerte `approbation-secours`). Le double clic n'écrit rien : il ne
 * l'appelle pas. `formeDuNom` est la règle du nom, exportée pour ses autres lecteurs (PR07b-D38, F2).
 *
 * PR-07b-R1, tranche R1.1a (23/11 ; plan PR-07b-R § 3.1 ; PR07bR-D2, constat C-1) : un lot dont le journal des épisodes a
 * bougé depuis sa préparation ne s'approuve plus, double clic compris : le contrôle joue avant la relecture des
 * approbations. `refusDuSecours` rejoue la même règle pour la commande `publier`, tant que l'envoi n'est pas écrit
 * (T-SECOURS) : entre l'approbation et l'envoi, jusqu'à 24 heures peuvent passer. Il n'est pas dans `envoi.ts`, où
 * `reprendre` passe : une reprise n'est jamais bloquée (D9).
 *
 * PR-07c, tranche 6a (24/11 ; plan PR-07c § 2.2 ; PR07c-D4) : l'option `poste`, éteinte par défaut, sert l'outil du poste :
 * C est le départ lu sur le site (le poste n'a pas le registre de l'atelier), le journal des épisodes n'est pas lu (le
 * poste n'en a pas), et la méthode est `poste` (un terminal, le mot « publier », la phrase), jamais `ui` ni `cli` ; sans
 * l'option, `poste` reste refusée. Tous les autres contrôles jouent de même.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { EMPREINTE_VIDE } from '../lib/catalog/empreinte.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import { SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import { chemins, lireJson } from './dossier.ts';
import { ecartsDuLot, enCours, expireeA, tailleDuCorpsPlein } from './envoi.ts';
import { ajouterApprobation, derniereConfirmee, lireApprobations, lirePreparation, lirePublications } from './registres.ts';
import type { LigneApprobation, Point } from './registres.ts';
import { etatDuJournal } from './retraits.ts';

/** Un refus d'approuver : rien n'est écrit. */
export class RefusApprobation extends Error {}
export interface ContexteApprobation { dossier: string; actif: boolean; source: string; horloge: () => number; nouvelId: () => string; avantEcriture?: (a: LigneApprobation) => void; poste?: { depart: Point } }

/** La forme d'un nom de préparation, `<départ>-<12 hex du lotSha256>` : jugée avant toute lecture (R-8, PR07b-D38). */
export const formeDuNom = (nom: string): boolean => /^(0|[1-9][0-9]*)-[0-9a-f]{12}$/.test(nom);

const JOUR = 86_400_000;

/** Approuve la préparation `nom` ; rend l'approbation écrite, ou celle du double clic. */
export function approuver(ctx: ContexteApprobation, nom: string, methode: LigneApprobation['methode'], resume: string): LigneApprobation {
  if (!ctx.actif) throw new RefusApprobation('publication coupée (RECO_PUBLICATION ne vaut pas 1) : aucune approbation n’est écrite');
  const refus = (quoi: string): never => {
    throw new RefusApprobation(`préparation ${nom} : ${quoi} ; rien n’est écrit`);
  };
  // R-8 : jugés avant toute lecture.
  if (!formeDuNom(nom)) refus('un nom hors de sa forme (<départ>-<12 hex>)');
  if (ctx.poste === undefined && methode !== 'ui' && methode !== 'cli') refus(`la méthode ${String(methode)} n’est ni ui ni cli`);
  if (ctx.poste !== undefined && methode !== 'poste') refus(`la méthode ${String(methode)} n’est pas poste`);
  if (!SCHEMA_APPROBATION.shape.resume.safeParse(resume).success) refus('un résumé de 1 à 1000 caractères attendu');
  const p = lirePreparation(ctx.dossier, nom);
  if (nom !== `${p.depart.numero}-${p.lotSha256.slice(0, 12)}`) refus('d’un autre nom que son départ et son lotSha256');
  if (p.source !== ctx.source) refus(`de la source ${p.source}, la commande de ${ctx.source}`);
  const construit = chemins(ctx.dossier).construit(nom);
  const corps = lireJson(join(construit, `${p.type}.json`), z.record(z.string(), z.unknown()), `préparation ${nom}, ${p.type}.json`);
  if (lotSha256(corps as never) !== p.lotSha256) refus(`le corps (${p.type}.json) d’un autre lotSha256 que preparation.json`);
  if (corps.source !== p.source) refus(`le corps (${p.type}.json) de la source ${String(corps.source)}, preparation.json de ${p.source}`);
  const gz = join(construit, 'export.gz');
  if (!existsSync(gz)) refus('export.gz absent');
  if (lireExport(readFileSync(gz)).empreinte !== p.arrivee.empreinte) refus('l’export d’une autre empreinte que l’arrivée');
  const c = ctx.poste?.depart ?? derniereConfirmee(lirePublications(ctx.dossier));
  if (canonique(p.depart) !== canonique(c ?? { numero: 0, empreinte: EMPREINTE_VIDE })) {
    refus(`d’un autre départ (n° ${p.depart.numero}) que la publication en ligne (${c === undefined ? 'aucune' : `n° ${c.numero}`}) : à préparer de nouveau`);
  }
  // PR07bR-D2 (T-JOURNAL J1, J2) : avant la relecture des approbations, pour qu'un double clic ne rende pas un lot périmé.
  if (ctx.poste === undefined && etatDuJournal(ctx.dossier, p).bouge) refus('le journal des épisodes a changé depuis cette préparation : à préparer de nouveau');
  const maintenant = ctx.horloge();
  const lignes = lireApprobations(ctx.dossier);
  const meme = (l: LigneApprobation): boolean => l.lotSha256 === p.lotSha256 && l.type === p.type && canonique([l.base, l.apres]) === canonique([p.depart, p.arrivee]);
  for (const id of new Set(lignes.filter(meme).map((l) => l.approbationId))) {
    const siennes = lignes.filter((l) => l.approbationId === id);
    const derniere = siennes.at(-1) as LigneApprobation;
    if (derniere.decision === 'approuvee' && !expireeA(siennes[0].le, maintenant)) return derniere;
  }
  const a: LigneApprobation = {
    approbationId: ctx.nouvelId(), type: p.type, motif: p.motif, base: p.depart, apres: p.arrivee, lotSha256: p.lotSha256, envoiId: ctx.nouvelId(),
    decision: 'approuvee', le: new Date(maintenant).toISOString(), expireLe: new Date(maintenant + JOUR).toISOString(), methode, resume,
  };
  // R-9 (D117, F17) : la règle de l'envoi, avant l'ajout de la ligne.
  const { problemes, champs } = ecartsDuLot(corps, a);
  if (problemes.length + champs.length > 0) refus(`le corps (${p.type}.json) ne porte pas le lot de preparation.json : ${[...problemes, ...champs].join(' ; ')}`);
  // T2-2 de la revue 2 (F17) : les plafonds jugés l'approbation jointe, comme à l'écriture de l'envoi.
  const { bloquants } = tailleDuCorpsPlein(corps, a);
  if (bloquants.length > 0) refus(`le corps plein (${p.type}.json, l’approbation jointe) dépasse un plafond : ${bloquants.map((b) => b.message).join(' ; ')}`);
  ctx.avantEcriture?.(a);
  ajouterApprobation(ctx.dossier, a);
  return a;
}

/**
 * T-SECOURS (PR07bR-D2, L-5) : le refus de la commande `publier <approbationId>`, ou rien. Ne se juge qu'une approbation
 * `approuvee` d'un lot dont l'envoi n'est pas écrit (G5 à G8) : une reprise passe toujours (G2, G4), un complet n'a pas de
 * rangs à comparer (G3). Le nom de la préparation est la règle d'`ecrireEnvoi` ; absente ou illisible, elle lève (G8).
 */
export function refusDuSecours(d: string, approbationId: string): string | undefined {
  const a = lireApprobations(d).filter((l) => l.approbationId === approbationId).at(-1);
  if (a?.decision !== 'approuvee' || a.type !== 'lot' || enCours(d).includes(a.envoiId)) return undefined;
  const p = lirePreparation(d, `${a.base.numero}-${a.lotSha256.slice(0, 12)}`);
  return etatDuJournal(d, p).bouge ? `approbation ${approbationId} : le journal des épisodes a changé depuis l’approbation : à préparer de nouveau ; rien n’est écrit` : undefined;
}
