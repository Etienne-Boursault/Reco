/**
 * L'envoi d'une publication, écrit sur disque avant l'usage de son approbation, et sa reprise
 * (plan PR-07v § 4.2.2 et § 4.2.3 ; `03` § 3.5, § 4.2, § 5 ; N-03 ; PR07v-D9, D33 à D35) : la table
 * d'états d'un envoi (`ligneDe`, pure, jouée entière par COUPE-T, dans `tableEnvoi.ts` depuis PR-10), puis ce que chaque ligne fait.
 * `reprendre` passe au début de chaque commande qui parle au site ; `publier` part d'une
 * approbation du registre.
 *
 * Choix qui peuvent surprendre (PR-07v-2, 18/11) :
 * - `03` § 3.5 : le corps (approbation projetée comprise, D46), puis le fichier de l'envoi, puis la
 *   ligne `utilisee`, puis la requête ; la présence de `envois/<envoiId>.json` dit l'envoi écrit ;
 * - D35 : un blocage n'arrête jamais une lecture ni une confirmation, et arrête tout envoi ;
 *   l'expiration se juge à l'horloge de venus avant le premier envoi seulement (EV0, EV1) ;
 * - D34, D66 : **relire puis renvoyer** relit `etat` et rejoue la ligne EV2, une fois par commande ;
 * - PR07v-D74 : la lecture d'`etat` a cinq valeurs, pas quatre : « avant » (la base lue sous
 *   l'arrivée, ou en erreur) est la seule qui renvoie ; et une approbation `importee` (venue d'un
 *   autre appareil) a sa ligne, EVi : rien n'est envoyé ;
 * - PR07v-D75 : un envoi confirmé par la lecture d'`etat`, sans réponse du site, s'écrit
 *   `resultat: "applique"`, `dureeMs: 0` ;
 * - PR07v-D76 : l'abandon (abandonner, défaut) écrit la ligne du refus, déplace l'envoi, et alerte
 *   avec le code et le `detail` du site (T2-3 de la revue de 07v-1) ; ce qu'il faut faire ensuite
 *   est « une nouvelle approbation » tant que la vérification (07v-4a) ne le dit pas autrement ;
 * - le déplacement dans `envois/faits/` n'est pas forcé sur le disque : perdu par une coupure, la
 *   reprise retrouve la ligne d'avant (EV1x, EV2c, EV2r) et le refait ;
 * - `apres` est le crochet des tests de coupure (COUPE-V1, COUPE-V5) : il lève pour arrêter là.
 *
 * Revue 1 de 07v-2 (18/11) :
 * - PR07v-D81 (R-1) : l'export de la préparation se vérifie avant l'écriture de l'envoi, qui en
 *   garde une copie (`envois/<envoiId>.export.gz`) : après le marquage, la confirmation ne lit plus
 *   `preparations/`, qu'une préparation de même nom ou un nettoyage peuvent changer ; EV2c ne
 *   refait pas « l'export », que « la ligne » suit ;
 * - PR07v-D82 (R-2) : le corps plein passe les plafonds (`controlerTaille`) avant d'être écrit, et
 *   le corps et l'export de l'envoi se relisent et se jugent en EV1, **avant** le marquage : abîmés,
 *   l'approbation reste `approuvee` et garde ses sorties (l'envoi retiré se réécrit, ou elle
 *   expire) ; en EV2, l'arrêt dit le remède ;
 * - PR07v-D84 (R-4) : confirmé par `etat`, la copie et l'instantané se jugent dans `etat`, à
 *   l'arrivée ; seul un arrêt en EV2c ou avant « l'alerte » perd leur alerte (plan § 4.2.3) ;
 * - PR07v-D86 (R-6) : `ligneDe` suit EV-R3 du plan (`faits/`, sans approbation) ; dans `envois/`,
 *   sans approbation, EV-R arrête jusqu'à 07v-4b, qui ouvre avec elle `SCHEMA_ENVOI` aux remises.
 *
 * PR-07v-3a (19/11, plan § 17.0) :
 * - PR07v-D90 (F17, D81) : `preparation.json` se juge à l'écriture de l'envoi (EV0), avant le
 *   marquage : absent, hors schéma, ou d'un autre type, motif, départ, arrivée, `lotSha256` ou
 *   source que l'approbation et le corps, arrêt, rien n'est écrit ; ses `rangs` sont copiés dans
 *   `envois/<envoiId>.json`, que « la marque » lit : la confirmation ne lit pas `preparations/` ;
 * - « la marque » (§ 4.2.3, étape 3) suit « la ligne » et précède « le déplacement » : un lot
 *   confirmé ajoute ses rangs à `evenements-publies.jsonl`, une fois par `envoiId` (MA-2), si bien
 *   qu'EV2c la pose ou la trouve ; un renvoi complet n'en pose pas (`03` § 2.3).
 *
 * Revue 1 de 07v-3a (19/11, plan § 17.7) :
 * - PR07v-D98 (R-1, F17) : la source de la commande (`Client.source`, celle de l'enveloppe) doit
 *   être celle du lot : jugée à l'écriture de l'envoi (EV0), puis relue dans le corps écrit avant
 *   le marquage (EV1) et avant chaque renvoi (EV2) ; sinon arrêt qui nomme les deux sources, rien
 *   n'est marqué ni envoyé : le site l'aurait refusée (`desaccord`) après l'usage de l'approbation ;
 * - PR07v-D99 (R-3, F17) : `evenements-publies.jsonl` est jugé avant le marquage d'un lot (MQ-0 :
 *   une ligne hors schéma ou coupée, arrêt, l'approbation reste approuvée) ; à la confirmation,
 *   « la marque » finit sa propre ligne coupée (MQ-4) ; une autre ligne coupée, que seule une main
 *   peut y mettre après MQ-0, est le quatrième arrêt possible après le marquage (§ 4.2.2).
 *
 * PR-07v-3b (19/11, plan § 4.2.3 et § 18.0 ; DV-07v-2 A, décidée par Étienne le 18/11) :
 * - PR07v-D49 : « le renouvellement » (`renouvelerApresRetour`) suit « la marque » et précède « le
 *   déplacement », pour un **retour** seulement, jamais pour un lot, une migration ni une remise ;
 *   son départ et son arrivée sont `exports/<base>` et `exports/<n>`, jugés par leur empreinte
 *   (`exportDe`) : la confirmation ne lit pas `preparations/` (D81) ;
 * - F17 : avant le marquage d'un retour (EV1), le renouvellement est joué en essai (rien n'est
 *   écrit) : un export du départ absent, un état des retraits ou un journal illisible, une ligne
 *   impossible, une ligne à écrire hors de son schéma (R-2 de la revue 1 de 07v-3b) arrêtent,
 *   l'approbation reste approuvée ;
 * - PR07v-D112 : le `le` des lignes renouvelées est celui de la ligne de la publication, que la
 *   reprise (EV2c) relit : une ligne coupée pendant son ajout se finit à l'identique.
 *
 * Revue 1 de 07v-3b (19/11, plan § 18.8) : R-9, `ecartsDuLot`, la comparaison du corps à
 * l'approbation, est la règle que reprend `approuver` (F2).
 *
 * PR-07v-4a (19/11, plan § 19, PR07v-D128) : la fin de l'alerte d'abandon, `SUITE_ABANDON`, est
 * exportée : sous `verifier`, la vérification la remplace par la suite que dit sa ligne de décision
 * (une remise, une récupération), comme le veut V1-28 ; ailleurs (`publier`), elle reste.
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8, PR07v-D130) : `arriveeDe`, l'arrivée de l'envoi en cours,
 * que la vérification compare à la base du site : un envoi appliqué mais pas confirmé n'est plus pris
 * pour une publication faite ailleurs.
 *
 * PR-07v-4b (19/11, plan § 4.5 et § 20.0 ; PR07v-D36, D39, D86, D139) :
 * - une remise (motif `remise`) n'a ni approbation ni préparation : `SCHEMA_ENVOI` les veut absentes pour
 *   elle seule, et porte `remet`, le numéro de C qu'elle remet ; un lot ou un complet approuvé sans ligne
 *   d'approbation (un registre restauré) reste impossible ;
 * - ses lignes EV-R, EV-Rc et EV-Rr : lue comme EV2 (la base à l'arrivée, confirmée) ; sinon seul le juge
 *   (`Contexte.jugerRemise`, de la vérification ou de `renvoyer --remise`) la renvoie, la laisse attendre ou
 *   l'abandonne (`abandonnee`, sans envoi) ; sans juge (`publier`, `preparer`), elle attend ;
 * - `echecsRemise` monte à l'abandon d'une remise, et revient à 0 à sa confirmation (`blocages.ts`).
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8.2, la table du juge réécrite, F10) :
 * - PR07v-D147 (R-1) : le juge rend une issue, renvoyer, attendre ou abandonner, et dit pourquoi et si
 *   l'abandon compte (D149 : pas sous V2, V5b, ni pour une autre C) ; attendre n'écrit rien ;
 * - PR07v-D148 (R-2) : une remise de `renvoyer --remise` porte `manuelle: true` ; à la reprise, elle ignore
 *   `BLOQUE-REMISE-INCERTAINE`, comme sa commande (D19) ; la vérification et `renvoyer --remise` la jugent ;
 * - R-4, R-5 (PR07v-D151) : le remède d'une remise au corps abîmé donne la commande, et celui de son export
 *   nomme l'export de C, pas une préparation qu'elle n'a pas.
 *
 * Revue 2 de 07v-4b (19/11, plan § 20.9) :
 * - PR07v-D155, D156 (T2-1) : le remède d'une remise au corps abîmé suit le témoin du site, lu par `etat` à cette
 *   reprise (`temoinDe`) : il ne la porte pas, la retirer et la refaire ; il la porte ou ne se lit pas, ne rien
 *   retirer, restaurer son corps depuis la sauvegarde ou laisser la récupération la juger ; PR07v-D196 (07v-5c, T3-4 de
 *   07v-5a) : si le site l'a publiée, `recuperer` la confirme sans son corps (une remise se juge sur son arrivée) ;
 * - PR07v-D159 (T2-3) : sous `renvoyer --remise` (`Contexte.remiseManuelle`), toute remise reprise ignore
 *   `BLOQUE-REMISE-INCERTAINE`, la remise automatique comprise : la commande est l'approbation (D19).
 * - PR07c-D1, D2 (24/11) : sous `Contexte.sansRenouvellement` (le poste), un retour ne renouvelle aucun retrait ; `abandonner` exporté.
 * - PR10-D13, D18 (24/11/2026) : la conduite `deposer` (409 `vignettes-absentes`), sans décorateur qui dépose, est un abandon :
 *   le registre garde le code seul (le poste le lira, D13), l'alerte dit le nombre, jamais la liste ; sur venus, le décorateur
 *   `avecVignettes` (`vignettes.ts`, D10) la traite avant `envoyer`, et l'abandon ne dit plus « une nouvelle approbation ».
 * - PR10-D11, D20 (24/11/2026) : le port facultatif `controleVignettes`, posé par `principal.ts` seul (le poste ne vérifie rien), juge
 *   le magasin de venus pour les vignettes du corps (`vignettesDuCorps`) avant le marquage (arrêt, l'approbation reste approuvée)
 *   et au début d'`envoyer` pour une remise (rien ne part, elle attend dans `envois/` que son juge la renvoie) : F17.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import { decompresserBorne, lireExport } from '../lib/catalog/exportComplet.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { controlerTaille } from '../lib/catalog/lot.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../lib/catalog/plafonds.ts';
import { modeleDe, POINT, problemesDuCorpsRecu } from '../lib/catalog/schemaEnvoi.ts';
import { vignettesDuCorps } from '../lib/catalog/vignettesPublication.ts';
import type { VignetteDesignee } from '../lib/catalog/vignettesPublication.ts';
import type { Client } from './client.ts';
import { BLOQUE, commandeDeRemise, remiseEchouee, remiseReussie } from './blocages.ts';
import { temoinDe } from './decision.ts';
import { blocagePresent, chemins, ecrireAtomique, ecrireJson, lireJson } from './dossier.ts';
import type { Ports } from './ports.ts';
import type { EtatLu, Issue } from './reponses.ts';
import { ajouterApprobation, ajouterPublication, dernieresParEnvoi, estConfirmation, exportDe, lireApprobations, lirePreparation, lirePublications, projeterApprobation, SCHEMA_LIGNE_APPROBATION, SCHEMA_PREPARATION } from './registres.ts';
import { remedeDuMagasin } from './magasinVignettes.ts';
import type { ManqueDuMagasin } from './magasinVignettes.ts';
import { poserMarque, problemeDesMarques, renouvelerApresRetour } from './retraits.ts';
import type { LigneApprobation, LignePublication, Point } from './registres.ts';
import { classer, expireeA, ligneDe } from './tableEnvoi.ts';
import type { Entrees } from './tableEnvoi.ts';

export class EnvoiImpossible extends Error {}

export * from './tableEnvoi.ts';

const A = SCHEMA_LIGNE_APPROBATION.shape;
/** Le fichier `envois/<envoiId>.json` : ni `cleId` ni `emisLe`, tirés à chaque envoi (D35). */
export const SCHEMA_ENVOI = z.strictObject({
  v: z.literal(1), action: A.type, motif: A.motif, base: POINT, apres: POINT, envoiId: A.envoiId, approbationId: A.approbationId.optional(),
  preparation: z.string().regex(/^(0|[1-9][0-9]*)-[0-9a-f]{12}$/).optional(), corps: z.strictObject({ octets: POINT.shape.numero, sha256: A.lotSha256 }),
  rangs: SCHEMA_PREPARATION.shape.rangs, remet: POINT.shape.numero.optional(), manuelle: z.literal(true).optional(),
}).refine((e) => [e.approbationId, e.preparation].every((x) => (x === undefined) === (e.motif === 'remise')) && [e.remet, e.manuelle].every((x) => x === undefined || e.motif === 'remise') && (e.remet === undefined) === (e.motif !== 'remise'), 'approbationId et preparation absents pour une remise, et pour elle seule ; remet et manuelle pour elle seule');
export type EnvoiEcrit = z.infer<typeof SCHEMA_ENVOI>;

export type Etape = 'ecrit' | 'marque' | 'export' | 'ligne' | 'evenements' | 'renouvellement' | 'deplacement';
/** Ce que fait le juge d'une remise coupée (D147) : `pourquoi` se dit, `compte` faux pour un abandon qui n'est pas un échec (D149). */
export interface Jugement { faire: 'renvoyer' | 'attendre' | 'abandonner'; pourquoi: string; compte: boolean }
/** `jugerRemise` : le juge d'une remise coupée (EV-R), de la vérification ou de `renvoyer --remise` (D139, D148) ; `remiseManuelle` : sous cette commande (D159) ; `controleVignettes` : ce qui manque au magasin de venus (PR10-D11). */
export interface Contexte { dossier: string; client: Client; ports: Ports; cleId: string; horloge: () => number; apres?: (etape: Etape) => void; jugerRemise?: (lu: EtatLu, e: EnvoiEcrit) => Jugement; remiseManuelle?: boolean; sansRenouvellement?: true; controleVignettes?: (v: readonly VignetteDesignee[]) => ManqueDuMagasin | undefined }
/** Ce qu'une commande a fait d'un envoi : `confirme` seulement si la publication est confirmée. */
export interface Fin { confirme: boolean; texte: string }

const sha256 = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
export const fichier = (ctx: Contexte, ou: 'envois' | 'faits', id: string, suffixe = '.json'): string => join(chemins(ctx.dossier)[ou], `${id}${suffixe}`);

/** Les envois non terminés : les `.json` de `envois/`. */
export function enCours(d: string): string[] {
  const c = chemins(d).envois;
  return existsSync(c) ? readdirSync(c).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).sort() : [];
}

function deplacer(ctx: Contexte, id: string): void {
  mkdirSync(chemins(ctx.dossier).faits, { recursive: true });
  // Le `.json` en dernier : tant qu'il est dans `envois/`, l'envoi n'est pas terminé.
  for (const s of ['.export.gz', '.corps.gz', '.json']) if (existsSync(fichier(ctx, 'envois', id, s))) renameSync(fichier(ctx, 'envois', id, s), fichier(ctx, 'faits', id, s));
}

const PLAFONDS = { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX };
/** D82 : le remède d'un fichier de l'envoi abîmé avant le marquage. */
const avantMarque = (e: EnvoiEcrit): string => `l’approbation reste approuvée : retirer envois/${e.envoiId}.*, et publier le réécrira depuis la préparation ${e.preparation}`;
/**
 * Le remède d'une remise abîmée, selon le témoin du site lu par `etat` à cette reprise (D151, D155, D156) : elle ne se
 * réécrit pas (le gzip dépend de zlib, D82) ; le témoin du site ne la porte pas, elle se retire et se refait par sa commande ;
 * sinon, retirée, son témoin compterait hors base (V4) : son corps se restaure, ou la récupération la juge.
 */
export function remiseARefaire(e: EnvoiEcrit, ctx: Contexte, v: EtatLu): string {
  const t = temoinDe(v, e.envoiId);
  const id = e.envoiId;
  return `le témoin du site (lu par etat à cette reprise) ${t.dit} : ${t.retirer ? `retirer envois/${id}.*, puis lancer ${commandeDeRemise(e.apres.empreinte, ctx.client.source)}` : `ne rien retirer (son témoin compterait comme une publication inconnue) : restaurer envois/${id}.corps.gz depuis la sauvegarde de venus (le SHA-256 écrit dans envois/${id}.json le vérifie) si la sauvegarde a ce fichier ; sinon, laisser la récupération la juger : si le site l’a publiée, recuperer la confirme sans son corps (son arrivée la porte entière) ; chaque vérification relit le témoin`}`;
}

/** L'export à `chemin`, s'il est celui de l'arrivée ; sinon un arrêt qui nomme `quoi`, puis dit `remede` (D81). */
export function exportJuge(chemin: string, apres: Point, quoi: string, remede = ''): Buffer {
  if (!existsSync(chemin)) throw new EnvoiImpossible(`${quoi} : export absent${remede}`);
  const gz = readFileSync(chemin);
  const lu = lireExport(gz);
  if (lu.empreinte !== apres.empreinte) throw new EnvoiImpossible(`${quoi} : export ${lu.empreinte === undefined ? `illisible (${lu.problemes.slice(0, 2).join(' ; ')})` : 'd’une autre empreinte que l’arrivée'}${remede}`);
  return gz;
}

const sourceAutre = (lot: string, ctx: Contexte): string => `le lot est de la source ${lot}, la commande de ${ctx.client.source} (--source)`;

/** Un corps jugé : ses octets, son modèle, et les vignettes qu'il désigne (PR10-D11, D20). */
type Juge = { corps: Buffer; modele: number; vignettes: readonly VignetteDesignee[] };
/** Le corps écrit de l'envoi, relu et jugé (D82) : sa décompression bornée, son SHA-256, son modèle, sa source (D98) ; `v`, l'`etat` de la reprise d'une remise (D156). */
export function corpsJuge(ctx: Contexte, e: EnvoiEcrit, marque: boolean, v?: EtatLu): Juge {
  const f = fichier(ctx, 'envois', e.envoiId, '.corps.gz');
  const corps = existsSync(f) ? readFileSync(f) : undefined;
  const d: { octets?: Buffer; probleme?: string } = corps === undefined ? { probleme: 'absent' } : decompresserBorne(corps, ENVOI_DECOMPRESSE_MAX, 'il');
  const probleme = d.probleme ?? (sha256(corps as Buffer) === e.corps.sha256 ? undefined : 'un autre SHA-256 que celui de l’envoi');
  // H12 : le modèle se lit dans le corps écrit (jugé à l'écriture, il y est), sans un champ de plus dans le fichier de l'envoi.
  if (probleme === undefined) {
    const lu = JSON.parse((d.octets as Buffer).toString('utf8')) as { source: string };
    // D98 (R-1, F17) : relue avant le marquage (EV1) et avant chaque renvoi (EV2) : une reprise sous une autre source n'envoie rien.
    if (lu.source !== ctx.client.source) {
      throw new EnvoiImpossible(`envoi ${e.envoiId} : ${sourceAutre(lu.source, ctx)} : relancer avec --source ${lu.source} ; rien n’est envoyé${marque ? '' : ', l’approbation reste approuvée'}`);
    }
    return { corps: corps as Buffer, modele: modeleDe(lu) as number, vignettes: vignettesDuCorps(lu as never) };
  }
  const remede = e.motif === 'remise' ? remiseARefaire(e, ctx, v as EtatLu) : marque ? `à réécrire depuis la préparation ${e.preparation}, que le SHA-256 écrit dans envois/${e.envoiId}.json vérifie` : avantMarque(e);
  throw new EnvoiImpossible(`envoi ${e.envoiId} : son corps écrit est abîmé (${probleme}) : ${remede}`);
}

/**
 * Ce qui, dans le corps d'une préparation (l'approbation `a` projetée dedans), ne porte pas le lot de
 * `a` : ses problèmes de forme (trois au plus), sinon les champs en écart (`lotSha256`, `type`,
 * `base`, `apres`, `motif`, R-8 de 07v-2) ; vide s'il le porte. La règle de l'écriture de l'envoi
 * (EV0), que reprend `approuver` avant d'écrire (R-9 de la revue 1 de 07v-3b, F2, F17).
 */
export function ecartsDuLot(corps: Record<string, unknown>, a: LigneApprobation): { problemes: string[]; champs: string[] } {
  const plein = { ...corps, approbation: projeterApprobation(a) };
  const problemes = problemesDuCorpsRecu(plein, modeleDe(plein) ?? -1).slice(0, 3);
  if (problemes.length > 0) return { problemes, champs: [] };
  return {
    problemes,
    champs: [
      ...(lotSha256(plein as never) === a.lotSha256 ? [] : ['lotSha256']),
      ...(['type', 'base', 'apres', 'motif'] as const).filter((k) => canonique(k === 'motif' ? (corps.motif ?? 'publication') : corps[k]) !== canonique(a[k])),
    ],
  };
}

/**
 * Les plafonds du corps plein, l'approbation `a` jointe (D82) : la règle de l'écriture de l'envoi,
 * que reprend `approuver` avant d'écrire (T2-2 de la revue 2 de 07v-3b, F2, F17).
 */
export function tailleDuCorpsPlein(corps: Record<string, unknown>, a: LigneApprobation): ReturnType<typeof controlerTaille> {
  return controlerTaille({ ...corps, approbation: projeterApprobation(a) } as never, PLAFONDS, PLAFONDS);
}

/** EV0 → EV1 : la préparation jugée (D78, D81, D82), puis la copie de son export, le corps et le fichier de l'envoi. */
function ecrireEnvoi(ctx: Contexte, a: LigneApprobation): void {
  const preparation = `${a.base.numero}-${a.lotSha256.slice(0, 12)}`;
  const quoi = `approbation ${a.approbationId} : la préparation ${preparation}`;
  const construit = chemins(ctx.dossier).construit(preparation);
  const corps = lireJson(join(construit, `${a.type}.json`), z.record(z.string(), z.unknown()), `préparation ${preparation}, ${a.type}.json`);
  const { problemes, champs } = ecartsDuLot(corps, a);
  if (problemes.length + champs.length > 0) throw new EnvoiImpossible(`${quoi} ne porte pas le lot approuvé : ${problemes.length > 0 ? problemes.join(' ; ') : `${champs.join(', ')} autres que dans l’approbation`}`);
  // D90 (F17) : la préparation jugée avant l'écriture ; ses rangs vont dans l'envoi.
  const p = lirePreparation(ctx.dossier, preparation);
  const attendu = { type: a.type, motif: a.motif, depart: a.base, arrivee: a.apres, lotSha256: a.lotSha256, source: corps.source };
  const differents = (Object.keys(attendu) as (keyof typeof attendu)[]).filter((k) => canonique(p[k]) !== canonique(attendu[k]));
  if (differents.length > 0) throw new EnvoiImpossible(`${quoi} : preparation.json ne dit pas l’approbation : ${differents.join(', ')}`);
  // D98 (R-1, F17) : la source de la commande, celle de l'enveloppe, est celle du lot ; sinon le site refuserait après le marquage.
  if (corps.source !== ctx.client.source) throw new EnvoiImpossible(`${quoi} : ${sourceAutre(String(corps.source), ctx)} : rien n’est écrit, l’approbation reste approuvée`);
  const taille = tailleDuCorpsPlein(corps, a);
  if (taille.bloquants.length > 0) throw new EnvoiImpossible(`${quoi} dépasse un plafond : ${taille.bloquants.map((b) => b.message).join(' ; ')}`);
  ecrireAtomique(fichier(ctx, 'envois', a.envoiId, '.export.gz'), exportJuge(join(construit, 'export.gz'), a.apres, quoi));
  const gz = taille.compresse;
  ecrireAtomique(fichier(ctx, 'envois', a.envoiId, '.corps.gz'), gz);
  ecrireJson(fichier(ctx, 'envois', a.envoiId), SCHEMA_ENVOI.parse({
    v: 1, action: a.type, motif: a.motif, base: a.base, apres: a.apres, envoiId: a.envoiId, approbationId: a.approbationId, preparation, corps: { octets: gz.length, sha256: sha256(gz) }, rangs: p.rangs,
  }));
}

const ligneDePublication = (ctx: Contexte, e: EnvoiEcrit, resultat: string, dureeMs: number): LignePublication => ({
  numero: e.apres.numero, type: e.action, motif: e.motif, base: e.base, apres: e.apres, envoiId: e.envoiId, ...(e.approbationId === undefined ? {} : { approbationId: e.approbationId }),
  cleId: ctx.cleId, resultat, dureeMs, le: new Date(ctx.horloge()).toISOString(),
});
/** Une remise se dit par ce qu'elle remet (`03` § 10 : « l'alerte de remise dit quelle publication a été remise »). */
const remiseDe = (e: EnvoiEcrit): string => `remise de la publication n° ${e.remet} sous le n° ${e.apres.numero}`;

/** Ce que dit une confirmation : sa ligne, et la copie ou l'instantané du site manqués, à alerter (CONFIRM-A). */
export interface Confirmation { resultat: string; dureeMs: number; copieEchec: boolean; instantaneRefuse: boolean }
const aLArrivee = (p: { numero: number; empreinte: string } | null, apres: Point): boolean => p?.numero === apres.numero && p.empreinte === apres.empreinte;
/** D84 : confirmé par `etat`, sans réponse du site, la copie et l'instantané se lisent dans `etat`, à l'arrivée. */
const parEtat = (v: EtatLu, apres: Point): Confirmation => ({
  resultat: 'applique', dureeMs: 0, copieEchec: !(v.copie.classe === 'lue' && aLArrivee(v.copie, apres)), instantaneRefuse: !aLArrivee(v.instantane, apres),
});

/** « Le renouvellement » d'un retour (D49) ; avec `arrivee` (les lignes de l'envoi, avant le marquage), un essai qui n'écrit rien (F17). */
function renouveler(ctx: Contexte, e: EnvoiEcrit, arrivee?: Lignes): void {
  if (e.motif !== 'retour' || ctx.sansRenouvellement === true) return;
  // D112 : le `le` de la ligne de la publication, le même à la reprise ; en essai, aucune ligne n'est écrite.
  const le = arrivee === undefined ? (dernieresParEnvoi(lirePublications(ctx.dossier)).get(e.envoiId) as LignePublication).le : new Date(ctx.horloge()).toISOString();
  const depart = exportDe(ctx.dossier, e.base.numero, e.base.empreinte);
  renouvelerApresRetour(ctx.dossier, ctx.client.source, depart, arrivee ?? exportDe(ctx.dossier, e.apres.numero, e.apres.empreinte), e.apres.numero, le, { essai: arrivee !== undefined });
}

/** La confirmation (§ 4.2.3), de « l'export » à « l'alerte », chaque étape sans effet double ; sans `r`, EV2c la finit depuis « la marque » (D81, D90). */
export function confirmer(ctx: Contexte, e: EnvoiEcrit, r?: Confirmation): Fin {
  const n = e.apres.numero;
  if (r !== undefined) {
    const remede = ` : à recopier depuis ${e.motif === 'remise' ? `exports/${e.remet}.export.gz` : `la préparation ${e.preparation}`}, que l’empreinte de l’arrivée vérifie`;
    ecrireAtomique(chemins(ctx.dossier).exportDe(n), exportJuge(fichier(ctx, 'envois', e.envoiId, '.export.gz'), e.apres, `envoi ${e.envoiId}`, remede));
    ctx.apres?.('export');
    ajouterPublication(ctx.dossier, ligneDePublication(ctx, e, r.resultat, r.dureeMs));
    ctx.apres?.('ligne');
  }
  if (e.action === 'lot') poserMarque(ctx.dossier, { envoiId: e.envoiId, numero: n, ...e.rangs });
  ctx.apres?.('evenements');
  renouveler(ctx, e);
  ctx.apres?.('renouvellement');
  deplacer(ctx, e.envoiId);
  ctx.apres?.('deplacement');
  if (e.motif === 'remise') {
    remiseReussie(ctx.ports.compteurs);
    ctx.ports.alertes.signaler('remise', `la publication n° ${e.remet} (${e.apres.empreinte.slice(0, 8)}) remise sous le n° ${n}, envoyée par ${ctx.cleId}`);
  } else ctx.ports.alertes.signaler('publication', `publication n° ${n} en ligne, envoyée par ${ctx.cleId}`);
  if (r?.copieEchec === true) ctx.ports.alertes.signaler('copie', `publication n° ${n} : le site n’a pas écrit sa copie locale ; la publication reste confirmée`);
  if (r?.instantaneRefuse === true) ctx.ports.alertes.signaler('instantane', `publication n° ${n} : le site n’a pas pris son instantané ; la publication reste confirmée`);
  return { confirme: true, texte: `publication n° ${n} confirmée` };
}

/** La fin de l'alerte d'abandon, que la vérification remplace par la suite de sa ligne de décision (07v-4a, PR07v-D128, V1-28). */
export const SUITE_ABANDON = ' : une nouvelle approbation est demandée';
/** D10, D13 : sans `avecVignettes` (le poste), une nouvelle approbation buterait sur les mêmes vignettes absentes. */
const SUITE_VIGNETTES = ' : seul venus dépose les vignettes ; relancer une fois qu’il les a déposées';

/** L'envoi passe à EV4 : la ligne du refus, le déplacement, l'alerte (D76) ; `j`, le juge d'une remise abandonnée sans envoi (D147). */
export function abandonner(ctx: Contexte, e: EnvoiEcrit, i: Extract<Issue, { conduite: 'abandonner' | 'defaut' | 'deposer' }>, dureeMs: number, j?: Jugement): Fin {
  ajouterPublication(ctx.dossier, ligneDePublication(ctx, e, i.code, dureeMs));
  deplacer(ctx, e.envoiId);
  const detail = i.conduite === 'deposer' ? ` ; vignettes absentes du site : ${i.nombre}` : i.conduite === 'defaut' && i.detail !== undefined ? ` ; détail du site : ${i.detail.join(' ; ')}` : '';
  if (e.motif === 'remise') {
    // D39 : un abandon de remise compte, sauf quand le juge dit qu'il n'est pas un échec (D149) ; un arrêt entre la ligne et ce compte le perd (§ 20.0).
    const texte = `${remiseDe(e)} abandonnée ${j === undefined ? `(${i.conduite} ${i.code})${detail}` : `sans envoi : ${j.pourquoi}`}`;
    ctx.ports.alertes.signaler('remise', texte);
    // D153 (R-9) : l'alerte du blocage qui ne s'écrit pas se dit dans ce que rend la commande.
    const dite = j?.compte === false || remiseEchouee(ctx.dossier, ctx.ports, ctx.horloge(), commandeDeRemise(e.apres.empreinte, ctx.client.source));
    return { confirme: false, texte: dite ? texte : `${texte} ; l’alerte de BLOQUE-ECHECS-REMISE ne s’est pas écrite (voir le journal d’erreurs)` };
  }
  const texte = `approbation ${e.approbationId} abandonnée (${i.conduite} ${i.code})${detail}${i.conduite === 'deposer' ? SUITE_VIGNETTES : SUITE_ABANDON}`;
  ctx.ports.alertes.signaler('abandon', texte);
  return { confirme: false, texte };
}

/** La requête de l'envoi écrit, son corps déjà jugé, sous une enveloppe neuve (D35), puis la conduite de sa réponse (§ 4.1). */
export async function envoyer(ctx: Contexte, e: EnvoiEcrit, { corps, modele, vignettes }: Juge, relu: boolean): Promise<Fin> {
  // D20 (F17) : une remise n'a pas de marquage ; le magasin se juge avant son envoi, et elle attend son juge dans `envois/`.
  const manque = e.motif === 'remise' ? ctx.controleVignettes?.(vignettes)?.texte : undefined;
  if (manque !== undefined) return { confirme: false, texte: `envoi ${e.envoiId} : remise en attente : ${manque} ; rien n’est envoyé, la vérification la reprend` };
  const debut = ctx.horloge();
  const i = await ctx.client.envoyer({ action: e.action, envoiId: e.envoiId, base: e.base, apres: e.apres, motif: e.motif, approbationId: e.approbationId, corps, modele });
  const dureeMs = Math.max(0, ctx.horloge() - debut);
  switch (i.conduite) {
    case 'confirmer': {
      const v = i.valeur;
      return confirmer(ctx, e, { resultat: v.resultat, dureeMs, copieEchec: v.copie === 'echec', instantaneRefuse: 'instantane' in v && v.instantane === 'refuse' });
    }
    case 'reessayer': return { confirme: false, texte: `envoi ${e.envoiId} : ${i.code}, repris à la commande suivante` };
    case 'relire-puis-renvoyer':
      return relu ? { confirme: false, texte: `envoi ${e.envoiId} : ${i.code} une seconde fois, repris à la commande suivante` } : traiter(ctx, e.envoiId, e.approbationId, true);
    default: return abandonner(ctx, e, i, dureeMs);
  }
}

const TEXTES: Readonly<Record<string, string>> = {
  EV3: 'confirmé', EV4: 'abandonné : une nouvelle approbation est demandée', EVi: 'une approbation importée, publiée par un autre appareil', 'EV-R3': 'une remise terminée',
};

/** Lit les six entrées de la table pour cet envoi, puis fait ce que dit sa ligne. */
async function traiter(ctx: Contexte, envoiId: string, approbationId: string | undefined, relu: boolean): Promise<Fin> {
  const lignes = lireApprobations(ctx.dossier).filter((l) => l.approbationId === approbationId);
  const derniere = lignes.at(-1) as LigneApprobation;
  const p = dernieresParEnvoi(lirePublications(ctx.dossier)).get(envoiId);
  const blocages = blocagePresent(ctx.dossier);
  const lieu = existsSync(fichier(ctx, 'envois', envoiId)) ? 'envois' : existsSync(fichier(ctx, 'faits', envoiId)) ? 'faits' : 'absent';
  const e: Entrees = {
    lieu, approbation: derniere?.decision ?? 'aucune', registre: p === undefined ? 'aucune' : estConfirmation(p.resultat) ? 'confirmation' : 'refus',
    blocage: blocages.length > 0, expiree: lignes.length > 0 && expireeA(lignes[0].le, ctx.horloge()), etat: 'avant',
  };
  // Lu seulement dans `envois/` : ailleurs, aucune ligne ne s'en sert.
  const envoi = (lieu === 'envois' ? lireJson(fichier(ctx, 'envois', envoiId), SCHEMA_ENVOI) : undefined) as EnvoiEcrit;
  // D148 (D19) : une remise lancée à la main ignore BLOQUE-REMISE-INCERTAINE, comme sa commande ; D159 : toute remise, sous elle.
  if (envoi?.manuelle === true || (ctx.remiseManuelle === true && envoi?.motif === 'remise')) e.blocage = blocages.some((n) => n !== BLOQUE.incertaine);
  let lu: Issue<EtatLu> | undefined;
  if (['EV2', 'EV-R'].includes(ligneDe(e).ligne)) e.etat = classer((lu = await ctx.client.etat()), envoi.apres);
  const { ligne, action } = ligneDe(e);
  const nom = `envoi ${envoiId} (${ligne})`;
  // D139 : sans ligne d'approbation, seule une remise est un état possible (un registre restauré, sinon).
  if (ligne.startsWith('EV-R') && envoi !== undefined && envoi.motif !== 'remise') throw new EnvoiImpossible(`${nom} : un lot ou un complet approuvé sans ligne d’approbation au registre : un registre restauré plus ancien que l’envoi ; impossible (07v-4b, D139)`);
  switch (action) {
    case 'impossible': throw new EnvoiImpossible(`${nom} : état impossible : ${lieu}, approbation ${e.approbation}, registre ${e.registre}`);
    case 'remise': {
      const v = (lu as Extract<Issue<EtatLu>, { conduite: 'confirmer' }>).valeur;
      const j = ctx.jugerRemise?.(v, envoi);
      if (j === undefined || j.faire === 'attendre') return { confirme: false, texte: `${nom} : une remise en attente${j === undefined ? ' de la vérification' : ` : ${j.pourquoi}`} (etat : ${e.etat})` };
      if (j.faire === 'renvoyer') return envoyer(ctx, envoi, corpsJuge(ctx, envoi, true, v), relu);
      return abandonner(ctx, envoi, { conduite: 'abandonner', code: 'abandonnee' }, 0, j);
    }
    case 'refuser': return { confirme: false, texte: `${nom} : rien n’est écrit sous ${blocages.join(', ')}` };
    case 'expirer':
      ajouterApprobation(ctx.dossier, { ...derniere, decision: 'expiree' });
      deplacer(ctx, envoiId);
      ctx.ports.alertes.signaler('approbation', `approbation ${approbationId} expirée, jamais envoyée : une nouvelle approbation est demandée`);
      return { confirme: false, texte: `${nom} : approbation expirée, rien n’est envoyé` };
    case 'deplacer':
      deplacer(ctx, envoiId);
      return { confirme: false, texte: `${nom} : terminé, déplacé dans envois/faits/` };
    case 'ecrire':
      ecrireEnvoi(ctx, derniere);
      ctx.apres?.('ecrit');
      return traiter(ctx, envoiId, approbationId, relu);
    case 'marquer': {
      // D82 : le corps et l'export de l'envoi jugés avant le marquage, qui use l'approbation.
      const corps = corpsJuge(ctx, envoi, false);
      const gz = exportJuge(fichier(ctx, 'envois', envoiId, '.export.gz'), envoi.apres, `envoi ${envoiId}`, ` : ${avantMarque(envoi)}`);
      renouveler(ctx, envoi, lireExport(gz).lignes as Lignes); // F17 : jugé avant que l'approbation soit usée
      // D99 (R-3, MQ-0) : le fichier que « la marque » complétera, jugé avant que l'approbation soit usée.
      const marques = envoi.action === 'lot' ? problemeDesMarques(ctx.dossier) : undefined;
      if (marques !== undefined) throw new EnvoiImpossible(`envoi ${envoiId} : ${marques} : à réparer avant le marquage ; l’approbation reste approuvée (sinon elle expire à 24 h)`);
      // D11 (F17) : sur venus, le magasin a chaque vignette du corps avant que l'approbation soit usée ; le poste n'a pas ce port.
      const manque = ctx.controleVignettes?.(corps.vignettes)?.texte;
      if (manque !== undefined) throw new EnvoiImpossible(`envoi ${envoiId} : ${manque} : rien n’est marqué ni envoyé, l’approbation reste approuvée (sinon elle expire à 24 h) : ${remedeDuMagasin(manque)}`);
      ajouterApprobation(ctx.dossier, { ...derniere, decision: 'utilisee' });
      ctx.apres?.('marque');
      return envoyer(ctx, envoi, corps, relu);
    }
    case 'renvoyer': return envoyer(ctx, envoi, corpsJuge(ctx, envoi, true), relu);
    case 'confirmer': return confirmer(ctx, envoi, parEtat((lu as Extract<Issue<EtatLu>, { conduite: 'confirmer' }>).valeur, envoi.apres));
    case 'finir': return confirmer(ctx, envoi);
    default: return { confirme: ligne === 'EV3', texte: `${nom} : ${TEXTES[ligne] ?? `en attente${e.blocage ? ` sous ${blocages.join(', ')}` : ''}${ligne === 'EV2' ? ` (etat : ${e.etat})` : ''}`}` };
  }
}

/**
 * L'arrivée de l'envoi non terminé `id`, que la vérification compare à la base (R-1 de la revue 1 de
 * 07v-4a, PR07v-D130) ; son fichier illisible, rien : la reprise, qui le lit d'abord, s'est arrêtée sur
 * lui et l'a dit (D125), et la table voit V1c (D131).
 */
export function arriveeDe(d: string, id: string): Point | undefined {
  try {
    return lireJson(join(chemins(d).envois, `${id}.json`), SCHEMA_ENVOI).apres;
  } catch {
    return undefined; // `lireJson` ne lève qu'une ErreurDossier (absent, illisible, hors schéma)
  }
}

/** La reprise de l'envoi non terminé, s'il y en a un (D9 : deux à la fois est impossible). */
export async function reprendre(ctx: Contexte): Promise<{ envoiId: string; fin: Fin } | undefined> {
  const ids = enCours(ctx.dossier);
  if (ids.length > 1) throw new EnvoiImpossible(`deux envois non terminés à la fois (${ids.join(', ')}) : impossible (D9)`);
  if (ids.length === 0) return undefined;
  const envoi = lireJson(fichier(ctx, 'envois', ids[0]), SCHEMA_ENVOI);
  return { envoiId: ids[0], fin: await traiter(ctx, ids[0], envoi.approbationId, false) };
}

/** `publier <approbationId>` : la reprise, puis l'envoi de cette approbation, seul envoi en cours (PUB-2). */
export async function publier(ctx: Contexte, approbationId: string): Promise<Fin> {
  const repris = await reprendre(ctx);
  const a = lireApprobations(ctx.dossier).filter((l) => l.approbationId === approbationId).at(-1);
  if (a === undefined) return { confirme: false, texte: `approbation ${approbationId} inconnue du registre` };
  if (repris?.envoiId === a.envoiId) return repris.fin;
  const autre = enCours(ctx.dossier)[0];
  if (autre !== undefined) return { confirme: false, texte: `l’envoi ${autre} n’est pas terminé : publier attend qu’il soit confirmé ou abandonné (D9)` };
  return traiter(ctx, a.envoiId, approbationId, false);
}
