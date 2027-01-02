/**
 * Les retraits d'épisodes, les deux journaux d'événements et leur marque (plan PR-07v § 4.3.2 et
 * § 17.0 ; `02` § 6, DV-08 A ; PR07v-D13, D14, D32, D38) : `retraits-episodes.json` (l'état
 * courant, `jusqua`), `evenements-episodes.jsonl` (le journal des épisodes, écrit ici seul),
 * `evenements-publies.jsonl` (la marque) ; et la lecture du journal des identifiants, écrit par
 * Python (`tools/domain/journal_identifiants.py`, D13).
 *
 * Choix qui peuvent surprendre (PR-07v-3a, 19/11) :
 * - PR07v-D14, D38 : une commande ajoute sa ligne au journal **puis** réécrit l'état ; `jusqua` est
 *   le nombre de lignes du journal que l'état reflète, et toute lecture de l'état rejoue d'abord
 *   les lignes au-delà, puis le réécrit (RE-3) : un arrêt entre la ligne et l'état ne perd rien ;
 * - RE-4 : un `jusqua` plus grand que le journal est impossible (un journal plus court que l'état,
 *   après une restauration partielle) : arrêt, rien n'est écrit ;
 * - PR07v-D32 : `retirer` et `retablir` n'obéissent pas à l'interrupteur : ce sont des données de
 *   travail, sous le verrou du publieur (D4), et le seul moyen de sortir un épisode du public ;
 * - TR-2, TR-4 : un retrait d'un épisode déjà retiré, ou un rétablissement d'un épisode qui ne
 *   l'est pas, est refusé sans rien écrire : le site refuserait le lot (EVT-3, PR03-D26) ;
 * - PR07v-D87 : la marque d'un journal est le **plus grand** rang posé pour lui, jamais la
 *   dernière ligne : une marque ne recule pas ; « la marque » d'un même `envoiId` n'est posée
 *   qu'une fois (MA-2), pour que la reprise d'une confirmation (EV2c) n'en écrive pas deux ;
 * - PR07v-D88 : une ligne de rétablissement ne porte pas de motif (`retablir-episode <guid>`) ;
 * - PR07v-D96 : `retirer` et `retablir` rendent `{ fait, texte }`, `fait` faux pour un refus (TR-2,
 *   TR-4), sans lever ; le GUID et le motif se jugent à la frontière, dans `principal` ;
 * - les lignes en attente : celles des épisodes, puis celles des identifiants, dans l'ordre de
 *   chaque journal, numérotées pour le lot (§ 4.3.2) ; un journal des identifiants absent n'a
 *   aucune ligne (avant PR-IMPORT, personne ne l'écrit, D13).
 *
 * Revue 1 de 07v-3a (19/11, plan § 17.7) :
 * - PR07v-D101 (R-6) : aucune commande ne crée `retraits-episodes.json` : absent, tout s'arrête
 *   (RE-0) ; l'amorçage le crée, avec la source de la chaîne (PRIMP-D8, 24/11/2026, au lieu de
 *   PR-ATELIER : E3 du plan PR-IMPORT). Une `--source` fausse au premier retrait ne peut donc plus
 *   faire naître l'état d'une autre source ;
 * - PR07v-D104 (R-9) : la table des épisodes se lit dans un objet sans prototype : un GUID
 *   `__proto__`, que `FORMATS.episode` admet, y reste une clé ;
 * - PR07v-D105 (R-7) : le message d'une commande dit ce qui est fait (la ligne notée) et à quelle
 *   condition le site change, sans promettre un effet qui peut ne pas avoir lieu ;
 * - PR07v-D99 (R-3) : `problemeDesMarques` juge `evenements-publies.jsonl` avant le marquage d'un
 *   lot (MQ-0) ; « la marque » finit une marque coupée en pleine écriture (MQ-4), et toute autre
 *   ligne coupée l'arrête avec son remède (MQ-5).
 *
 * PR-07v-3b (19/11, plan § 4.3.4 et § 18.0 ; DV-07v-2 A, décidée par Étienne le 18/11) :
 * - PR07v-D49 : `renouvelerApresRetour` est la seule fonction qui écrit le retrait renouvelé
 *   (`renouvele: n`) et la ligne `caduque`, selon la table R-0 à R-5 du § 4.3.4 ; appelée par
 *   l'étape « le renouvellement » de la confirmation d'un retour (`envoi.ts`), et, en essai, avant
 *   son marquage (F17) ; la seconde fois, elle n'écrit rien (R-2, R-3) ;
 * - PR07v-D111 : le rang d'une ligne est son index dans le journal, à partir de 0 ; les lignes en
 *   attente sautent les lignes `caduque` et celles qu'elles nomment ; au rejeu de l'état, ni une
 *   ligne caduque ni un retrait renouvelé ne changent rien (après un retrait renouvelé, l'épisode
 *   est déjà `retire` ; après une ligne caduque, il reste `retabli`, son rétablissement écrit) ;
 * - PR07v-D112 : leur `le` est celui de la ligne de la publication du retour, que la reprise relit :
 *   une ligne coupée par un arrêt pendant son propre ajout se finit à l'identique (`finir`, D99).
 *
 * Revue 1 de 07v-3b (19/11, plan § 18.8) :
 * - PR07v-D116 (R-1) : ce que le retour fait revenir n'a qu'une règle, celle-ci : `preparer` l'appelle
 *   en essai pour son résumé (les retraits renouvelés, les rétablissements qui deviendront caducs) ;
 * - R-2 : chaque ligne à écrire passe son schéma, en essai comme à l'écriture, avant qu'aucune ne
 *   s'écrive ; hors schéma, un arrêt nommé (jamais une erreur de schéma brute après le marquage).
 *
 * PR-07v-5b, tranche 2 (19/11, plan § 4.3.2 et § 4.6.4 ; tables EA, CO et IM8 au journal du plan, § 23.2.0) :
 * - PR07v-D54 : `etatAttendu` est la seule règle de l'état d'un épisode après un import (l'étape 4, puis le contrôle
 *   final) : la dernière ligne en attente, sinon le dernier événement importé ; `rejouerImport` le **recalcule** pour
 *   chaque GUID nommé, et n'applique rien par-dessus l'état courant ;
 * - PR07v-D38 : `correspondre` compare, par famille, les événements d'une publication de venus perdue aux lignes en
 *   attente, par type et cible ; la marque `importee` avance sur celles qui se suivent à l'identique, même sans rang
 *   avancé ; un désaccord est rendu, jamais levé (l'import bloque) ;
 * - PR07v-D190 : l'état n'est réécrit que si sa valeur change ; une ligne locale qui décide garde son heure et son
 *   motif, un événement importé prend l'heure de la publication et « importé de la publication n° … ».
 *
 * PR-07b-R1, tranche R1.1a (23/11 ; plan PR-07b-R § 3.1, T-JOURNAL ; PR07bR-D1, constat C-1) : `etatDuJournal` est la seule
 * règle qui dit si le journal des épisodes a bougé depuis la préparation. Un lot compare son nombre de lignes à ses rangs ;
 * un renvoi complet jamais (ses rangs valent 0, et la table R ne les compare pas). `vu`, le nombre montré par la vue, se
 * compare pour les deux. Écarté : une longueur du journal dans `preparation.json`, que `nommer` comparerait (PR07v-D120) :
 * la re-préparation d'un complet casserait.
 *
 * PR-07b-R1, tranche R1.1b-1 (23/11 ; décision PR07bR-1.1a-a, table J1, J1b, J1c) : une marque illisible n'arrête que ce qui
 * s'en sert pour partir : un lot (MQ-0) et un retour (son renouvellement, jugé avant le marquage, F17). Une `premiere` ou une
 * `migration` ne la lit pas : `attente` vaut alors `null` (inconnue), et `n` comme `bouge` restent jugés. Écarté : le refus
 * pour tout type, qui fermerait la voie de secours d'une migration sur un fichier qu'elle n'utilise pas.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import type { Evenement } from '../lib/catalog/evenements.ts';
import { FORMATS } from '../lib/catalog/formes.ts';
import { SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { ajouterLigne, chemins, ecrireJson, ErreurDossier, ligneCoupee, lireJson, lireLignes } from './dossier.ts';

const entier = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const le = SCHEMA_APPROBATION.shape.le;
/** L'heure d'une ligne ou d'un état des retraits : un instant canonique (R-2 de la revue 1 de 07v-5b). */
export const SCHEMA_HEURE = le;
const guid = z.string().regex(FORMATS.episode);
const oeuvre = z.string().regex(FORMATS.oeuvre);
/** Le motif d'un retrait : de 1 à 1000 caractères. */
export const MOTIF = z.string().min(1).max(1000);

/** Une ligne de `evenements-episodes.jsonl`. */
export const LIGNE_EPISODE = z.union([
  z.strictObject({ type: z.literal('retirerEpisode'), guid, motif: MOTIF, le, renouvele: entier.optional() }),
  z.strictObject({ type: z.literal('retablirEpisode'), guid, le }),
  z.strictObject({ type: z.literal('caduque'), guid, rang: entier, motif: MOTIF, le, renouvele: entier }),
]);
export type LigneEpisode = z.infer<typeof LIGNE_EPISODE>;
/** Une ligne de `evenements-identifiants.jsonl`, écrite par `journal_identifiants.noter` (Python). */
export const LIGNE_IDENTIFIANT = z.union([
  z.strictObject({ type: z.literal('emettre'), id: oeuvre, cles: z.array(z.tuple([z.string(), z.string()])).min(1), le }),
  z.strictObject({ type: z.literal('fusionner'), id: oeuvre, vers: oeuvre, le }),
  z.strictObject({ type: z.literal('scinder'), id: oeuvre, depuis: oeuvre, le }),
  z.strictObject({ type: z.literal('supprimer'), id: oeuvre, le }),
]);
const EPISODE = z.strictObject({ etat: z.enum(['retire', 'retabli']), le, motif: MOTIF.optional() });
type Episodes = Record<string, z.infer<typeof EPISODE>>;
/** R-9 (D104) : la table des épisodes, sans prototype : un GUID `__proto__` y reste une clé (`z.record` le perdrait). */
const EPISODES = z.custom<Episodes>((v) => typeof v === 'object' && v !== null && !Array.isArray(v)
  && Object.entries(v).every(([g, e]) => guid.safeParse(g).success && EPISODE.safeParse(e).success))
  .transform((v): Episodes => Object.assign(Object.create(null) as Episodes, v));
/** `retraits-episodes.json` (`02` § 6). */
export const SCHEMA_RETRAITS = z.strictObject({ v: z.literal(1), source: z.string().regex(FORMATS.source), jusqua: entier, episodes: EPISODES });
/** Une ligne de `evenements-publies.jsonl` : les rangs absolus publiés par un envoi (D38) ; `importee` : posée par l'import d'une publication de venus (07v-5b, D54). */
export const SCHEMA_MARQUE = z.strictObject({ envoiId: SCHEMA_APPROBATION.shape.approbationId, numero: entier, episodes: entier, identifiants: entier, importee: z.literal(true).optional() });
export type Retraits = z.infer<typeof SCHEMA_RETRAITS>;
export type LigneIdentifiant = z.infer<typeof LIGNE_IDENTIFIANT>;
export type Marque = z.infer<typeof SCHEMA_MARQUE>;
/** Ce qu'une commande a fait : `fait` faux pour un refus (code 1). */
export interface Resultat { fait: boolean; texte: string }

/**
 * L'état après le rejeu des lignes au-delà de `jusqua` (RE-0 à RE-4), réécrit s'il a changé ; absent : arrêt (D101).
 * `essai` rejoue en mémoire sans rien écrire : les lectures (`ecran`, `vue`, l'essai du renouvellement) n'écrivent
 * rien sous `publication/` (PR07b-D29 ; T1-1 du tour 1 de 07b-5a). Sans `essai`, l'appelant écrit comme avant.
 */
export function etatDesRetraits(d: string, source: string, o: { essai?: boolean } = {}): Retraits {
  const c = chemins(d);
  if (!existsSync(c.retraits)) {
    throw new ErreurDossier('retraits-episodes.json : absent ; l’amorçage (node scripts/amorcer.ts) le crée, avec la source de la chaîne (à la main : {"v":1,"source":"<la source>","jusqua":0,"episodes":{}}) ; rien n’est écrit');
  }
  const lignes = lireLignes(c.episodes, LIGNE_EPISODE);
  const etat = lireJson(c.retraits, SCHEMA_RETRAITS);
  if (etat.source !== source) throw new ErreurDossier(`retraits-episodes.json : d’une autre source (${etat.source}), pas de ${source}`);
  if (etat.jusqua > lignes.length) {
    throw new ErreurDossier(`retraits-episodes.json reflète ${etat.jusqua} lignes, evenements-episodes.jsonl n’en a que ${lignes.length} : un journal plus court que l’état (une restauration ?), à réparer`);
  }
  if (etat.jusqua === lignes.length) return etat;
  for (const l of lignes.slice(etat.jusqua)) {
    if (l.type === 'caduque' || 'renouvele' in l) continue; // D111 : l'épisode est déjà `retire`, ou son rétablissement reste écrit
    etat.episodes[l.guid] = l.type === 'retirerEpisode' ? { etat: 'retire', le: l.le, motif: l.motif } : { etat: 'retabli', le: l.le };
  }
  etat.jusqua = lignes.length;
  if (o.essai !== true) ecrireJson(c.retraits, etat);
  return etat;
}

/** Ajoute la ligne de `g`, puis réécrit l'état (D14) ; un retrait de `g` retiré, ou un rétablissement de `g` non retiré, est refusé. */
function noter(d: string, source: string, ligne: Exclude<LigneEpisode, { type: 'caduque' }>, refus: string, fait: string): Resultat {
  const etat = etatDesRetraits(d, source);
  const retire = etat.episodes[ligne.guid]?.etat === 'retire';
  if (retire === (ligne.type === 'retirerEpisode')) return { fait: false, texte: `épisode ${ligne.guid} ${refus} : rien n’est écrit` };
  ajouterLigne(chemins(d).episodes, LIGNE_EPISODE.parse(ligne));
  etatDesRetraits(d, source);
  return { fait: true, texte: `épisode ${ligne.guid} : ${fait}` };
}

/** `retirer-episode <guid> --motif <texte>` (TR-1, TR-2). */
export const retirer = (d: string, source: string, g: string, motif: string, maintenant: number): Resultat =>
  noter(d, source, { type: 'retirerEpisode', guid: g, motif, le: new Date(maintenant).toISOString() }, 'déjà retiré',
    'retrait noté au journal ; le site ne le retire qu’à la confirmation d’un lot qui porte cet événement');

/** `retablir-episode <guid>` (TR-3, TR-4). */
export const retablir = (d: string, source: string, g: string, maintenant: number): Resultat =>
  noter(d, source, { type: 'retablirEpisode', guid: g, le: new Date(maintenant).toISOString() }, 'pas retiré',
    'rétablissement noté au journal ; le site ne le rétablit qu’à la confirmation d’un lot qui porte cet événement, et seulement s’il est déjà publié ou finalisé');

/** Le journal des identifiants sous la sortie de la chaîne, où Python l'écrit (D13) ; lu par `preparer` et par l'import (F2). */
export const cheminIdentifiants = (sortieChaine: string): string => join(sortieChaine, 'publication', 'evenements-identifiants.jsonl');

/** Les lignes complètes du journal des identifiants ; absent : aucune (D13). */
export const lireIdentifiants = (chemin: string): LigneIdentifiant[] => lireLignes(chemin, LIGNE_IDENTIFIANT);

/** La marque de chaque journal : le plus grand rang posé pour lui (D87). */
function marque(d: string, k: 'episodes' | 'identifiants'): number {
  return Math.max(0, ...lireLignes(chemins(d).publies, SCHEMA_MARQUE).map((m) => m[k]));
}

/** R-18 (PR-IMPORT, B3) : les œuvres dont la dernière ligne du journal des identifiants au-delà de la marque est un `supprimer` ou un `fusionner` (un `scinder` après eux la fait revivre). */
export function oeuvresRetireesEnAttente(d: string, identifiants: string): Map<string, string | null> {
  const retirees = new Map<string, string | null>();
  for (const l of lireIdentifiants(identifiants).slice(marque(d, 'identifiants'))) {
    if (l.type === 'supprimer') retirees.set(l.id, null);
    else if (l.type === 'fusionner') retirees.set(l.id, l.vers);
    else retirees.delete(l.id);
  }
  // T1-B4 : chaque œuvre rend le bout de sa chaîne de fusions en attente, ou `null` : supprimée, ou chaîne qui boucle ou finit sur une suppression.
  return new Map([...retirees.keys()].map((id): [string, string | null] => {
    const vus = new Set([id]);
    let cur = retirees.get(id) as string | null;
    while (cur !== null && retirees.has(cur)) {
      if (vus.has(cur)) return [id, null];
      vus.add(cur);
      cur = retirees.get(cur) as string | null;
    }
    return [id, cur];
  }));
}

/** Une ligne en attente que le lot saute : son rang, son épisode, le retour qui l'a rendue caduque (D111). */
export interface Caduque { rang: number; guid: string; retour: number }

/** Le journal des épisodes et ses lignes en attente, avec leur rang ; `caduques` : celles que nomment les lignes caduques (D111). */
function attenteDesEpisodes(d: string): { journal: LigneEpisode[]; attente: { rang: number; ligne: Exclude<LigneEpisode, { type: 'caduque' }> }[]; caduques: Caduque[] } {
  const journal = lireLignes(chemins(d).episodes, LIGNE_EPISODE);
  const depuis = marque(d, 'episodes');
  const nommees = new Set(journal.flatMap((l) => (l.type === 'caduque' ? [l.rang] : [])));
  const attente = journal.flatMap((ligne, rang) => (rang < depuis || ligne.type === 'caduque' || nommees.has(rang) ? [] : [{ rang, ligne }]));
  // Dans l'ordre des lignes caduques du journal.
  return { journal, attente, caduques: journal.flatMap((l) => (l.type === 'caduque' && l.rang >= depuis ? [{ rang: l.rang, guid: l.guid, retour: l.renouvele }] : [])) };
}

/** Les événements en attente, `rangs` (le nombre de lignes complètes lues de chaque journal) et `caduques` (les lignes sautées) (§ 4.3.2). */
export function evenementsEnAttente(d: string, identifiants: string): { evenements: Evenement[]; rangs: { episodes: number; identifiants: number }; caduques: Caduque[] } {
  const { journal, attente, caduques } = attenteDesEpisodes(d);
  const ids = lireIdentifiants(identifiants);
  // `le` et `motif` restent dans les journaux : un événement du lot n'a que son type et sa cible.
  const enAttente = [
    ...attente.map(({ ligne: { type, guid: g } }) => ({ type, guid: g })),
    ...ids.slice(marque(d, 'identifiants')).map(({ le: _le, ...e }) => e),
  ];
  return { evenements: enAttente.map((e, rang) => ({ rang, ...e }) as Evenement), rangs: { episodes: journal.length, identifiants: ids.length }, caduques };
}

/**
 * T-JOURNAL (PR07bR-D1) : le nombre de lignes complètes, s'il a bougé, et les rangs en attente. Un journal illisible lève
 * (J1) ; une marque illisible aussi pour un lot ou un retour (J1b), et laisse `attente` à `null` pour les autres (J1c).
 */
export function etatDuJournal(d: string, p: { type: 'lot' | 'complet'; motif: string; rangs: { episodes: number } }, vu?: number): { lignes: number; bouge: boolean; attente: number[] | null } {
  const n = lireLignes(chemins(d).episodes, LIGNE_EPISODE).length;
  let attente: number[] | null = null;
  try {
    attente = attenteDesEpisodes(d).attente.map((a) => a.rang);
  } catch (e) {
    if (!(e instanceof ErreurDossier) || p.type === 'lot' || p.motif === 'retour') throw e;
  }
  return { lignes: n, bouge: (p.type === 'lot' && n !== p.rangs.episodes) || (vu !== undefined && n !== vu), attente };
}

/**
 * « Le renouvellement » d'un retour n° `n` (§ 4.3.4, D49) : pour chaque épisode qui revient (absent
 * de `depart`, présent dans `arrivee`), sans ligne en attente et retiré, un retrait renouvelé (R-1) ;
 * dont la première ligne en attente est un rétablissement, une ligne caduque qui la nomme (R-4) ;
 * sinon rien (R-0, R-2, R-3, R-5). `essai` n'écrit rien : il juge, avant le marquage (F17), que les
 * fichiers se lisent et qu'une ligne à écrire le pourra. Rend les lignes écrites, ou à écrire.
 */
export function renouvelerApresRetour(d: string, source: string, depart: Lignes, arrivee: Lignes, n: number, le: string, o: { essai?: boolean } = {}): LigneEpisode[] {
  const retires = etatDesRetraits(d, source, { essai: o.essai === true }).episodes;
  const { attente } = attenteDesEpisodes(d);
  const avant = new Set(depart.episodes.map((e) => e.guid as string));
  const lignes: LigneEpisode[] = [];
  for (const g of arrivee.episodes.map((e) => e.guid as string).filter((x) => !avant.has(x)).sort()) {
    const pg = attente.filter((a) => a.ligne.guid === g);
    const double = pg.find((a, i) => i > 0 && a.ligne.type === pg[i - 1].ligne.type);
    if (double !== undefined) throw new ErreurDossier(`evenements-episodes.jsonl : épisode ${g}, deux lignes ${double.ligne.type} de suite en attente (rang ${double.rang}) : impossible, à réparer`);
    if (pg.length === 0 && retires[g]?.etat === 'retire') lignes.push({ type: 'retirerEpisode', guid: g, motif: `retrait renouvelé après le retour n° ${n}`, le, renouvele: n });
    else if (pg[0]?.ligne.type === 'retablirEpisode') lignes.push({ type: 'caduque', guid: g, rang: pg[0].rang, motif: `rendu sans objet par le retour n° ${n}`, le, renouvele: n });
  }
  // R-2 : jugées avant d'en écrire aucune, en essai comme à l'écriture.
  const jugees = lignes.map((l) => {
    const r = LIGNE_EPISODE.safeParse(l);
    if (!r.success) throw new ErreurDossier(`evenements-episodes.jsonl : la ligne ${l.type} de ${l.guid} ne passerait pas son schéma (${[...new Set(r.error.issues.map((i) => i.path.join('.')))].join(', ')}) : rien n’est écrit`);
    return r.data;
  });
  const retirer = 'la retirer, elle seule (un retirer-episode arrêté pendant son ajout)';
  // R-14 : avant le marquage, aucune reprise : la commande suivante recommence. L'essai sert à `preparer`
  // (sans approbation) comme à `publier` : le remède les dit tous deux (T2-1 de la revue 2 de 07v-3b, F8).
  if (o.essai === true && jugees.length > 0 && ligneCoupee(chemins(d).episodes) !== '') {
    throw new ErreurDossier(`evenements-episodes.jsonl : la dernière ligne n’est pas finie : ${retirer}, puis relancer la commande : rien n’est écrit, et une approbation reste approuvée`);
  }
  if (o.essai !== true) for (const l of jugees) ajouterLigne(chemins(d).episodes, l, { finir: { remede: `${retirer}, puis la reprise renouvellera` } });
  return jugees;
}

/** R-12 de la revue 1 de 07v-5b : une marque de cet `envoiId`, importée ou non ; la règle du saut de `rejouerImport` et de `poserMarque`, écrite une fois (F2). */
const marqueDeLEnvoi = (d: string, envoiId: string): boolean => lireLignes(chemins(d).publies, SCHEMA_MARQUE).some((l) => l.envoiId === envoiId);

/** « La marque » de la confirmation (§ 4.2.3, § 17.7.0) : posée une fois par `envoiId` (MA-2, MQ-3) ; une marque coupée se finit (MQ-4, D99). */
export function poserMarque(d: string, m: Marque): void {
  if (marqueDeLEnvoi(d, m.envoiId)) return;
  const remede = `elle n’est pas le début de la marque de l’envoi ${m.envoiId} ; la retirer (elle seule), et la reprise posera la marque`;
  ajouterLigne(chemins(d).publies, SCHEMA_MARQUE.parse(m), { finir: { remede } });
}

type Cible = { type: string; guid?: string; id?: string; vers?: string; depuis?: string };
const estEpisode = (e: Cible): boolean => e.type === 'retirerEpisode' || e.type === 'retablirEpisode';
const dire = (e: Cible): string => `${e.type} ${e.guid ?? e.id}${e.vers === undefined ? '' : ` vers ${e.vers}`}${e.depuis === undefined ? '' : ` depuis ${e.depuis}`}`;

/** L'état attendu d'un épisode (§ 4.3.2, D54 ; table EA, journal § 23.2.0), pur : la dernière ligne en attente de `g`, sinon le dernier événement importé qui le nomme, sinon rien. */
export function etatAttendu(g: string, attente: readonly Cible[], importes: readonly Cible[]): 'retire' | 'retabli' | undefined {
  const e = attente.filter((l) => l.guid === g).at(-1) ?? importes.filter((l) => estEpisode(l) && l.guid === g).at(-1);
  return e === undefined ? undefined : e.type === 'retirerEpisode' ? 'retire' : 'retabli';
}

/** La correspondance d'une publication de venus avec le journal local (§ 4.3.2, D38, D54) : jusqu'où chaque marque avance, et les rangs des événements perdus. */
export interface Correspondance { episodes: number; identifiants: number; perdus: number[] }

/** CO1 à CO4 (journal § 23.2.0), par famille : les événements de la publication, dans l'ordre des rangs, contre les lignes en attente, par type et cible. */
export function correspondre(d: string, identifiants: string, evenements: readonly Evenement[]): Correspondance | { desaccord: string } {
  const tries = [...evenements].sort((a, b) => a.rang - b.rang);
  const familles = [
    { nom: 'evenements-episodes.jsonl', depuis: marque(d, 'episodes'), lignes: attenteDesEpisodes(d).attente, evts: tries.filter(estEpisode) },
    { nom: 'evenements-identifiants.jsonl', depuis: marque(d, 'identifiants'), lignes: lireIdentifiants(identifiants).map((ligne, rang) => ({ rang, ligne })).slice(marque(d, 'identifiants')), evts: tries.filter((e) => !estEpisode(e)) },
  ];
  const rangs: number[] = [];
  const perdus: number[] = [];
  for (const f of familles) {
    const k = Math.min(f.lignes.length, f.evts.length);
    for (let i = 0; i < k; i += 1) {
      const { rang, ligne } = f.lignes[i];
      if (dire(ligne) !== dire(f.evts[i])) return { desaccord: `${f.nom}, rang ${rang} (${dire(ligne)}) : la publication porte à sa place ${dire(f.evts[i])} (son rang ${f.evts[i].rang})` };
    }
    rangs.push(k === 0 ? f.depuis : f.lignes[k - 1].rang + 1);
    perdus.push(...f.evts.slice(k).map((e) => e.rang));
  }
  return { episodes: rangs[0], identifiants: rangs[1], perdus: perdus.sort((a, b) => a - b) };
}

/**
 * L'étape 4 de l'import (§ 4.6.4, D54 ; IM8, IM8b) : sautée si une marque de cet `envoiId` existe (PR07v-D193 : la marque
 * `importee` de l'import, ou une autre, qu'une restauration partielle aurait laissée : `poserMarque` n'en poserait pas
 * de seconde, et l'étape se rejouerait à chaque reprise sans rien changer) ; sinon,
 * chaque GUID que nomment les événements de la publication prend son `etatAttendu`, l'état n'étant réécrit que si sa
 * valeur change (une ligne locale qui décide garde son `le` et son motif ; un événement importé a l'heure de la
 * publication) ; puis, avec une correspondance (une J4 bis), la marque `importee`, même sans rang avancé.
 */
export function rejouerImport(d: string, source: string, p: { envoiId: string; numero: number; le: string; evenements: readonly Evenement[]; correspondance?: Correspondance }): void {
  if (marqueDeLEnvoi(d, p.envoiId)) return; // R-12 : la même garde que `poserMarque`
  const etat = etatDesRetraits(d, source);
  const attente = attenteDesEpisodes(d).attente.filter((a) => a.rang >= (p.correspondance?.episodes ?? 0)).map((a) => a.ligne);
  const importes = [...p.evenements].sort((a, b) => a.rang - b.rang).filter(estEpisode) as Extract<Evenement, { guid: string }>[];
  let change = false;
  for (const g of new Set(importes.map((e) => e.guid))) {
    const vise = etatAttendu(g, attente, importes) as 'retire' | 'retabli';
    if (etat.episodes[g]?.etat === vise) continue;
    const ligne = attente.filter((l) => l.guid === g).at(-1);
    etat.episodes[g] = ligne === undefined
      ? (vise === 'retire' ? { etat: vise, le: p.le, motif: `importé de la publication n° ${p.numero}` } : { etat: vise, le: p.le })
      : (ligne.type === 'retirerEpisode' ? { etat: vise, le: ligne.le, motif: ligne.motif } : { etat: vise, le: ligne.le });
    change = true;
  }
  if (change) ecrireJson(chemins(d).retraits, etat);
  // F17-I8 : l'état avant la marque ; un arrêt entre les deux refait l'étape, qui recalcule le même état.
  if (p.correspondance !== undefined) poserMarque(d, { envoiId: p.envoiId, numero: p.numero, episodes: p.correspondance.episodes, identifiants: p.correspondance.identifiants, importee: true });
}

/** MQ-0 (R-3, F17, D99) : ce qui empêcherait de poser une marque (une ligne hors schéma, une dernière ligne coupée), jugé avant le marquage d'un lot ; rien sinon. */
export function problemeDesMarques(d: string): string | undefined {
  try {
    lireLignes(chemins(d).publies, SCHEMA_MARQUE);
  } catch (e) {
    // Une ligne hors schéma seulement ; une panne du disque (EACCES, EISDIR) remonte avec sa pile (F4, T2-2).
    if (e instanceof ErreurDossier) return e.message;
    throw e;
  }
  return ligneCoupee(chemins(d).publies) === '' ? undefined : 'evenements-publies.jsonl : la dernière ligne n’est pas finie';
}
