/**
 * Le dossier `publication/` de venus (plan PR-07v § 4.2.1 ; `04` § 4 ; PR07v-D8, D13, D35) : ses
 * chemins, l'écriture atomique d'un fichier, l'ajout d'une ligne JSONL, la lecture stricte, et
 * `blocagePresent`, seul juge d'un blocage (F2 : `blocages.ts`, 07v-4a, l'importera).
 *
 * Choix qui peuvent surprendre (PR-07v-2, 18/11) :
 * - PR07v-D69 : l'écriture atomique est celle du site (`ecrireAtomique` de `donneesSite.ts` :
 *   provisoire voisin écrit en entier, `fsync`, renommé, puis `fsync` du dossier, sauf sous
 *   Windows, où un dossier ne s'ouvre pas pour `fsync`), recopiée en synchrone : IMP-1 interdit
 *   au publieur tout module de `src/server/`, et la sortir du site toucherait un module que la PR
 *   ne change pas (§ 6.2). Un provisoire commence par un point, et n'est jamais lu ;
 * - une ligne est du JSON canonique suivi d'un LF (F13), ajoutée puis forcée (`fsync`) ; une
 *   dernière ligne sans LF est en cours d'écriture : elle n'est pas lue (D13), et **un ajout après
 *   elle est refusé** (PR07v-D70) : il la collerait à la ligne neuve, et le registre deviendrait
 *   illisible ;
 * - une ligne illisible ou hors de son schéma arrête la commande, avec le nom du fichier et le
 *   numéro de la ligne, jamais un registre vide (F4, F5) ; un fichier JSON absent se dit absent,
 *   pas illisible, sous le nom que l'appelant lui donne (la préparation : R-8 de la revue 1) ;
 * - un blocage est tout fichier `BLOQUE-*`, ou `RECUPERATION-EN-ATTENTE`, à la racine du dossier
 *   (§ 4.4.5) : un nom posé à la main hors de la liste bloque aussi (la prudence de D3).
 *
 * Revue 1 de 07v-3a (19/11, R-3) : PR07v-D99 : `ajouterLigne(…, { finir })` finit une dernière
 * ligne coupée **qui est le début exact** de la ligne à ajouter, en n'écrivant que sa fin : la
 * ligne finie est celle qu'un ajout sans arrêt aurait écrite, et rien n'est effacé (D70) ; toute
 * autre ligne coupée arrête encore, avec le remède que donne l'appelant.
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8, PR07v-D134) : `exigerFinie` juge d'avance l'arrêt d'un ajout
 * après une ligne coupée (la vérification, avant la reprise) ; `ajouterLigne` reçoit le remède de
 * l'appelant (`remede`), que dit l'arrêt (`alertes.jsonl`, `observations.jsonl`).
 */
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';

export class ErreurDossier extends Error {}

/** La raison d'un échec, pour un message : le code système, sinon le texte de l'erreur (F4 ; F2 : `controle.ts`, `fichiersConflit.ts`). */
export const raisonDe = (e: unknown): string => String((e as { code?: unknown }).code ?? (e as Error).message);

/** Les chemins de `publication/` (§ 4.2.1). */
export const chemins = (d: string) => ({
  approbations: join(d, 'registre', 'approbations.jsonl'),
  publications: join(d, 'registre', 'publications.jsonl'),
  exportDe: (n: number): string => join(d, 'exports', `${n}.export.gz`),
  envois: join(d, 'envois'),
  faits: join(d, 'envois', 'faits'),
  /** Ce qu'a écrit le constructeur pour la préparation `nom` (`<nC>-<12 hex du lotSha256>`). */
  construit: (nom: string): string => join(d, 'preparations', nom, 'construit'),
  /** 07v-3a (D55) : `preparation.json`, à côté de `construit/`. */
  preparation: (nom: string): string => join(d, 'preparations', nom, 'preparation.json'),
  retraits: join(d, 'retraits-episodes.json'),
  episodes: join(d, 'evenements-episodes.jsonl'),
  publies: join(d, 'evenements-publies.jsonl'),
  dejaPublies: join(d, 'deja-publies.json'),
  /** 07v-4a (§ 19.0) : les observations du site, les alertes, les compteurs. */
  observations: join(d, 'observations.jsonl'),
  alertes: join(d, 'alertes.jsonl'),
  compteurs: join(d, 'compteurs.json'),
  /** 07v-4b (§ 20.0, D142) : les conditions sans action déjà dites. */
  conditions: join(d, 'conditions.json'),
  /** 07v-4c (D161, D162) : le dernier envoi au salon de chaque alerte qui dure. */
  rythme: join(d, 'rythme.json'),
  /** 07v-4c (D25, D165) : une ligne par commande des trois étapes de la télémétrie. */
  telemetrie: join(d, 'telemetrie.jsonl'),
});

/** Ouvre `chemin` et le force sur le disque. */
export function forcer(chemin: string): void {
  const fd = openSync(chemin, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function ecrireEtForcer(chemin: string, drapeaux: string, octets: Uint8Array): void {
  const fd = openSync(chemin, drapeaux);
  try {
    writeFileSync(fd, octets);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Ce que les tests remplacent : le renommage, le forçage d'un dossier, la plateforme. */
export interface Operations { renommer: (de: string, vers: string) => void; forcer: (chemin: string) => void; plateforme: string }

/** Écrit `octets` dans `chemin` d'un coup : l'ancien fichier reste entier jusqu'au renommage. */
export function ecrireAtomique(chemin: string, octets: Uint8Array, o: Partial<Operations> = {}): void {
  const ops: Operations = { renommer: renameSync, forcer, plateforme: process.platform, ...o };
  const dossier = dirname(chemin);
  mkdirSync(dossier, { recursive: true });
  const provisoire = join(dossier, `.${basename(chemin)}.${process.pid}.${randomBytes(6).toString('hex')}`);
  try {
    ecrireEtForcer(provisoire, 'wx', octets);
    ops.renommer(provisoire, chemin);
  } catch (e) {
    rmSync(provisoire, { force: true });
    throw e;
  }
  if (ops.plateforme !== 'win32') ops.forcer(dossier);
}

/** Un objet en JSON canonique et LF, écrit d'un coup. */
export const ecrireJson = (chemin: string, valeur: unknown): void => ecrireAtomique(chemin, Buffer.from(`${canonique(valeur)}\n`, 'utf8'));

/** La dernière ligne de `chemin` qu'un arrêt a coupée (sans LF), ou `''` (D13, D70). */
export function ligneCoupee(chemin: string): string {
  const texte = existsSync(chemin) ? readFileSync(chemin, 'utf8') : '';
  return texte.slice(texte.lastIndexOf('\n') + 1);
}

const nonFinie = (chemin: string, remede = 'à réparer avant tout ajout'): ErreurDossier => new ErreurDossier(`${basename(chemin)} : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : ${remede}`);

/** D70 jugé d'avance : l'arrêt d'`ajouterLigne` après une ligne coupée, avant toute écriture de l'appelant (F17 ; R-4 de la revue 1 de 07v-4a). */
export function exigerFinie(chemin: string, remede?: string): void {
  if (ligneCoupee(chemin) !== '') throw nonFinie(chemin, remede);
}

/** Ajoute une ligne à un journal JSONL, puis la force ; après une ligne coupée, refuse (D70) avec `remede`, sauf `finir`, qui finit la sienne (D99). */
export function ajouterLigne(chemin: string, valeur: unknown, o: { finir?: { remede: string }; remede?: string } = {}): void {
  mkdirSync(dirname(chemin), { recursive: true });
  const ligne = `${canonique(valeur)}\n`;
  const coupee = ligneCoupee(chemin);
  if (coupee !== '' && !(o.finir !== undefined && ligne.startsWith(coupee))) throw nonFinie(chemin, o.finir?.remede ?? o.remede);
  ecrireEtForcer(chemin, 'a', Buffer.from(ligne.slice(coupee.length), 'utf8'));
}

/** Les lignes complètes d'un journal JSONL, chacune jugée par `schema` ; un fichier absent : aucune. */
export function lireLignes<S extends z.ZodType>(chemin: string, schema: S): z.infer<S>[] {
  if (!existsSync(chemin)) return [];
  const morceaux = readFileSync(chemin, 'utf8').split('\n');
  morceaux.pop(); // vide après le dernier LF, ou la ligne en cours d'écriture (D13)
  return morceaux.map((l, i) => {
    try {
      return schema.parse(JSON.parse(l));
    } catch {
      // Ni le message de JSON ni celui de Zod ne sont repris : ils citeraient la ligne.
      throw new ErreurDossier(`${basename(chemin)}, ligne ${i + 1} : illisible ou hors de son schéma`);
    }
  });
}

/** Un fichier JSON écrit par `ecrireJson`, jugé par `schema` ; `nom` le désigne dans l'arrêt (absent, ou illisible : R-8). */
export function lireJson<S extends z.ZodType>(chemin: string, schema: S, nom = basename(chemin)): z.infer<S> {
  if (!existsSync(chemin)) throw new ErreurDossier(`${nom} : absent`);
  try {
    return schema.parse(JSON.parse(readFileSync(chemin, 'utf8')));
  } catch {
    throw new ErreurDossier(`${nom} : illisible ou hors de son schéma`);
  }
}

/** Efface le blocage `nom`, à la racine de `d` : un fichier de blocage, jamais une fiche (R-ID-8) ; seul `lever` l'appelle (07v-4a). */
export const effacerBlocage = (d: string, nom: string): void => rmSync(join(d, nom));

/** Efface un fichier d'`imports/` qui décrit un blocage (PR07b-D40), jamais une fiche (R-ID-8) ; absent, rien. */
export const effacerFichier = (chemin: string): void => rmSync(chemin, { force: true });

/** Les blocages posés, triés : tout `BLOQUE-*`, et `RECUPERATION-EN-ATTENTE` (§ 4.4.5). */
export function blocagePresent(d: string): string[] {
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((n) => n.startsWith('BLOQUE-') || n === 'RECUPERATION-EN-ATTENTE').sort();
}
