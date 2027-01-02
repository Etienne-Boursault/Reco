/**
 * `reco-poste revenir <numero> [--export <fichier>]`, de R0 à R19 (plan PR-07c § 1.1, § 4.6, § 4.7 ; § 4.8, colonne
 * `revenir`). Assemble la reprise (`reprise.ts`), la lecture (`lecture.ts`), le journal relu depuis un renvoi complet
 * (`lireJournal`), puis la préparation, l'approbation et l'envoi (`publication.ts`), comme `corriger`.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D13 (24/11/2026) : le verrou est pris avant tout et rendu dans un `finally`, même sur exception ;
 * - les refus d'avant le site (terminal, `poste.json`, verrou, phrases, vecteurs) lèvent leur erreur typée, comme `corriger` ;
 * - PR07c-D18 (24/11/2026) : une base en retard est permise (le seul moyen d'effacer le témoin d'un envoi abandonné),
 *   même vers le contenu en ligne ; sans retard, la visée déjà en ligne rend 0, rien à faire ;
 * - PR07c-D5 (24/11/2026) : le retour prend le n° `max(base, aDepasser) + 1` ;
 * - PR07c-D6 (24/11/2026) : la visée se relit dans le journal depuis le dernier renvoi complet à elle ou avant, trouvé sans
 *   décoder les contenus, chaque corps à son modèle ; toute rupture refuse, avec le remède `--export` ;
 * - PR07c-D2 (24/11/2026) : le poste n'écrit aucun retrait ; l'écran annonce les épisodes qui reviennent ;
 * - PR07c-D19 (24/11/2026) : sur une base en retard, l'écran donne la commande de l'atelier, `recuperer --admettre-retour` ;
 * - PR07c-D10 (24/11/2026) : les alertes de R5 et R6 se redisent avant « publier » ;
 * - PR07c-D9 (24/11/2026) : un 409 repart de R7 ; le second tour de l'export est alors rendu, comme dans `corriger` ;
 * - PR07c-D11 (24/11/2026) : avec `--export`, un numéro à ton registre exige son empreinte ; sinon tu tapes ses 8 signes ;
 * - PR07c-D26 (24/11/2026) : la règle de R8a (pas au-delà de ce que le site a vu) vaut aussi pour le fichier, au même endroit ;
 * - PR07c-D21 (24/11/2026) : les vignettes demandées et absentes du départ s'annoncent, sans être renvoyées ;
 * - PR10-D13 (24/11/2026) : un 409 `vignettes-absentes` ne boucle pas : sortie 1, faire ce retour depuis venus ;
 * - PR07c-D27 (24/11/2026, tranche 12a, vu contre le vrai site) : sur une base en retard, l'écran compte contre l'instantané
 *   servi, dont l'export est le seul que le site donne ; après une base perdue (`03` § 10, priorité 4), il est plus récent
 *   que la base, et l'export du n° de la base, demandé avant, rendait 1 (« le site est passé au n° … ») : aucun retour ;
 * - R19 : « publiée » ne se dit qu'une fois `etat` relu à l'arrivée, au contenu visé ;
 * - aucun texte du site ou d'une exception ne va au terminal sans `visible`.
 */
import { readFileSync } from 'node:fs';
import { CLE, TABLES } from '../lib/catalog/empreinte.ts';
import type { Table } from '../lib/catalog/empreinte.ts';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import type { ExportLu } from '../lib/catalog/exportComplet.ts';
import { differences } from '../lib/catalog/lot.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { vignettesDesignees } from '../lib/catalog/vignettesPublication.ts';
import type { Client } from '../publieur/client.ts';
import { raisonDe } from '../publieur/dossier.ts';
import { lireJournal, neSuitPas } from '../publieur/journal.ts';
import type { Etape } from '../publieur/journal.ts';
import { pagesTouchees } from '../publieur/pagesTouchees.ts';
import { compteDesSignalements, lignesDesSignalements, signalementsQuiChangent } from '../publieur/vueSignalements.ts';
import type { PortAlertes } from '../publieur/ports.ts';
import { estConfirmation, lirePublications } from '../publieur/registres.ts';
import type { Point } from '../publieur/registres.ts';
import { visible } from './correction.ts';
import { approuverAuTerminal, departDuSite } from './corriger.ts';
import { prendreVerrou } from './dossier.ts';
import type { Poste } from './dossier.ts';
import { clientDuPoste, lireEtatDuSite, lireExportVerifie } from './lecture.ts';
import type { OptionsPoste } from './lecture.ts';
import { contexteDuPoste, envoyerSurLePoste, preparer } from './publication.ts';
import type { Preparee, Saisie } from './publication.ts';
import { avantDePublier, posteDe } from './reprise.ts';
import { lirePhrase } from './saisie.ts';

type Options = Omit<OptionsPoste, 'phrase' | 'poste'>;
type Refus = { sortie: 1 | 2; texte: string };

const NOMS: Record<Table, string> = { sources: 'source', episodes: 'épisode', oeuvres: 'œuvre', liens: 'lien', citations: 'citation', redirections: 'redirection' };
const compte = (n: number, nom: string): string => `${n} ${nom}${n > 1 ? 's' : ''}`;
/** Le départ de la relecture : le numéro d'avant le complet, d'empreinte `''` ; seul un complet ouvre la chaîne (D6), ces lignes ne servent jamais. */
const SANS_LIGNES = Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes;

/** R8c (D11) : la question des 8 signes, quand le numéro n'est pas au registre du poste. */
export const QUESTION_HUIT = 'Ce numéro n’est pas à ton registre : les 8 premiers signes de l’empreinte du fichier, lus ailleurs : ';

const muet = (code: string): Refus => ({ sortie: 1, texte: `le journal du site ne répond pas (${visible(code)}) : rien n’est envoyé, relance` });
const remede = (vise: number, cause: string): Refus => ({ sortie: 2, texte: `${cause} : rien n’est envoyé ; pour revenir quand même : reco-poste revenir ${vise} --export <fichier>` });
const absent = (vise: number): Refus => remede(vise, `le n° ${vise} n’est pas dans le journal du site`);
const rompue = (vise: number, raison: string): Refus => remede(vise, `le journal du site ne se relit pas jusqu’au n° ${vise} (${visible(raison)})`);

/** R8b, la recherche : le dernier renvoi complet au n° `vise` ou avant, lu page par page sans décoder les contenus (D6). */
async function dernierComplet(client: Pick<Client, 'journal'>, vise: number): Promise<number | Refus> {
  let dernier = 0;
  let complet: number | undefined;
  for (;;) {
    const i = await client.journal(dernier);
    if (i.conduite !== 'confirmer') return muet(i.code);
    const { publications, suite } = i.valeur;
    if (publications.length === 0 && suite) return muet('page-vide');
    for (const p of publications) {
      if (neSuitPas(p, dernier)) return rompue(vise, `n° ${p.numero} : la réponse du site se contredit`);
      if (p.numero > vise) return absent(vise);
      if (p.type === 'complet') complet = p.numero;
      if (p.numero === vise) return complet ?? remede(vise, `le journal du site n’a aucun renvoi complet au n° ${vise} ou avant`);
      dernier = p.numero;
    }
    if (!suite) return absent(vise);
  }
}

/** R8b : la visée, relue depuis le dernier complet par `lireJournal` (`depuisComplet`), empreintes vérifiées ; ou le refus. */
async function laVisee(client: Pick<Client, 'journal' | 'source'>, vise: number, alertes: PortAlertes): Promise<Etape | Refus> {
  const k = await dernierComplet(client, vise);
  if (typeof k !== 'number') return k;
  const lu = await lireJournal({
    client, depart: { point: { numero: k - 1, empreinte: '' }, lignes: SANS_LIGNES }, remises: new Map(), alertes,
    arreter: (p) => p.numero === vise, depuisComplet: true,
  });
  if (lu.issue === 'sans-reponse') return muet(lu.code);
  if (lu.issue === 'rompue') return rompue(vise, lu.raison);
  return lu.coupee === true ? lu.fin : absent(vise); // la visée a disparu entre la recherche et la relecture
}

/** R2 : le fichier `--export`, lu et décodé avant la phrase ; ni l'exception ni les problèmes (le contenu) ne vont tels quels au terminal. */
function lireFichier(chemin: string): ExportLu | Refus {
  let octets: Uint8Array;
  try {
    octets = readFileSync(chemin);
  } catch (e) {
    return { sortie: 2, texte: `le fichier --export ne se lit pas (${visible(raisonDe(e))}) : rien n’est envoyé` };
  }
  const lu = lireExport(octets);
  return lu.lignes === undefined ? { sortie: 2, texte: 'le fichier --export n’est pas un export lisible : rien n’est envoyé' } : lu;
}

/** R8c : la visée du fichier, si son numéro confirmé au registre a son empreinte, ou si ses 8 signes sont tapés (D11). */
async function laViseeDuFichier(vise: number, lu: ExportLu, dossier: string, t: Saisie['terminal']): Promise<Etape | Refus> {
  const e = lu.empreinte as string;
  const connue = lirePublications(dossier).filter((l) => estConfirmation(l.resultat) && l.apres.numero === vise).at(-1);
  if (connue !== undefined && connue.apres.empreinte !== e) {
    return { sortie: 2, texte: `le fichier --export n’a pas l’empreinte de ta publication n° ${vise} (${connue.apres.empreinte.slice(0, 8)}) : rien n’est envoyé` };
  }
  if (connue === undefined) {
    const tape = await t.demander(QUESTION_HUIT);
    if (tape === undefined) return { sortie: 2, texte: 'fin de saisie ou délai dépassé, sans les 8 signes : rien n’est envoyé' };
    if (tape.trim() !== e.slice(0, 8)) return { sortie: 2, texte: 'ce ne sont pas les 8 premiers signes de l’empreinte du fichier : rien n’est envoyé' };
  }
  return { point: { numero: vise, empreinte: e }, lignes: lu.lignes as Lignes };
}

/** D21 : les noms de vignettes désignés par les épisodes de `l`, lus par la règle commune (F2). */
const vignettesDe = (l: Lignes): Set<string> => new Set(vignettesDesignees(l.episodes).map((v) => v.nom));

/** PR10-D13 (24/11/2026) : un retour garde ses vignettes au magasin de venus, qui les dépose ; le poste n'en a pas. */
const REMEDE_VIGNETTES = 'le site n’a pas toutes les vignettes de cette publication : fais ce retour depuis venus, qui les déposera';

type Ecran = { enLigne: string; lue: string; vise: number; cible: Etape; depuis: Lignes; servi: Point; depart: Point; arrivee: number; aDepasser: number; retard: boolean; source: string };
/** R14 : ce qui change, les épisodes qui reviennent (D2), le rappel DV-07v-4 et, sur une base en retard, la conduite de l'atelier (D19). */
function ecran(e: Ecran): string[] {
  const l = [e.enLigne, `Visée : n° ${e.vise} (${e.cible.point.empreinte.slice(0, 8)}), ${e.lue}.`];
  if (e.retard) l.push(`La base du site est en retard : ce retour part du n° ${e.depart.numero} et prendra le n° ${e.arrivee}, au-delà du n° ${e.aDepasser} que le site a déjà vu.`);
  if (e.servi.numero !== e.depart.numero) l.push(`Le site sert le n° ${e.servi.numero} (${e.servi.empreinte.slice(0, 8)}), que sa base n’a plus : ce qui change se compte contre les pages servies.`);
  const { changements } = differences(e.depuis, e.cible.lignes);
  if (changements.length === 0) l.push('Même contenu, renvoyé pour effacer le témoin d’un envoi abandonné.');
  else {
    const parTable = TABLES.flatMap((t) => { const n = changements.filter((c) => c.table === t).length; return n === 0 ? [] : [compte(n, NOMS[t])]; });
    l.push(`Ce qui change : ${parTable.join(', ')}. Pages touchées : ${pagesTouchees(e.source, e.depuis, changements).length}.`);
  }
  const ici = new Set(e.depuis.episodes.map((x) => x[CLE.episodes]));
  const reviennent = e.cible.lignes.episodes.filter((x) => !ici.has(x[CLE.episodes])).map((x) => visible(String(x[CLE.episodes])));
  if (reviennent.length === 1) l.push(`ATTENTION : 1 épisode revient (${reviennent[0]}). S’il avait été retiré, il restera en ligne jusqu’à la prochaine publication que tu approuveras sur l’atelier.`);
  if (reviennent.length > 1) l.push(`ATTENTION : ${reviennent.length} épisodes reviennent (${reviennent.join(', ')}). S’ils avaient été retirés, ils resteront en ligne jusqu’à la prochaine publication que tu approuveras sur l’atelier.`);
  const vues = vignettesDe(e.depuis);
  const manquent = [...vignettesDe(e.cible.lignes)].filter((n) => !vues.has(n)).length;
  if (manquent === 1) l.push('ATTENTION : 1 vignette demandée n’est pas dans la publication en ligne. Si le site ne l’a plus, cette image restera absente.');
  if (manquent > 1) l.push(`ATTENTION : ${manquent} vignettes demandées ne sont pas dans la publication en ligne. Si le site ne les a plus, ces images resteront absentes.`);
  l.push('Les données de travail de l’atelier ne changent pas : la prochaine publication y remontrera ce que ce retour retire.');
  if (e.retard) {
    l.push(`Si l’atelier est plus loin que le n° ${e.depart.numero}, sa récupération s’arrêtera sur ce retour, sans perte : une fois ce retour vérifié, lance sur l’atelier recuperer avec ses options habituelles et --admettre-retour ${e.arrivee}:${e.cible.point.empreinte.slice(0, 8)}.`);
  }
  return l;
}

/** R3 à R19, sous le verrou. */
async function sousLeVerrou(vise: number, o: Options, poste: Poste, s: Saisie, chemin: string | undefined): Promise<number> {
  const dire = (t: string): void => s.ecrire(`${t}\n`);
  const lu = chemin === undefined ? undefined : lireFichier(chemin);
  if (lu !== undefined && 'texte' in lu) {
    dire(lu.texte);
    return lu.sortie;
  }
  let duFichier: Promise<Etape | Refus> | undefined; // R8c ne se juge qu'une fois : les tours suivants ne redemandent pas les 8 signes
  const client = clientDuPoste({ ...o, poste, phrase: await lirePhrase(s.entree, s.ecrire, 'Phrase secrète : ') });
  s.ecrire('\n');
  const ctx = contexteDuPoste({ ...o, poste }, client);
  const alertes = await avantDePublier(ctx, s);
  if (alertes === 1) return 1;

  let secondTour = true;
  for (;;) {
    const site = await lireEtatDuSite(client);
    if (site.sortie !== 0) {
      dire(site.texte);
      return 1;
    }
    const depart = departDuSite(site.etat, poste.source, true);
    if (typeof depart === 'string') {
      dire(`${depart} : rien n’est envoyé`);
      return 2;
    }
    const retard = site.etat.baseEnRetard === true;
    const limite = retard ? Math.max(depart.numero, site.etat.aDepasser) : depart.numero;
    if (vise > limite) {
      dire(`le n° ${vise} n’existe pas encore : le site est au n° ${limite} ; rien n’est envoyé`);
      return 2;
    }
    // R8a vient de jouer pour les deux sources (D26) ; avec `--export`, la visée est le fichier (R8c), à la place du journal.
    const cible = await (lu === undefined ? laVisee(client, vise, o.ports.alertes) : (duFichier ??= laViseeDuFichier(vise, lu, o.dossier, s.terminal)));
    if ('texte' in cible) {
      dire(cible.texte);
      return cible.sortie;
    }
    if (!retard && cible.point.empreinte === depart.empreinte) {
      dire(`le n° ${vise} est déjà en ligne : rien à faire`);
      return 0;
    }
    // D27 : en retard, l'export est celui de l'instantané servi, que la base n'a plus après sa perte (`03` § 10, priorité 4).
    const servi = retard && site.etat.instantane !== null ? { numero: site.etat.instantane.numero, empreinte: site.etat.instantane.empreinte } : depart;
    const x = await lireExportVerifie(client, servi);
    if (x.issue === 'autre-numero' && secondTour) {
      secondTour = false;
      continue;
    }
    if (x.issue !== 'lu') {
      dire(x.texte);
      return x.sortie;
    }
    const arrivee = Math.max(depart.numero, site.etat.aDepasser) + 1;
    // « SD-Q1 B » (SIG-D7) : les ⚠️ entre l'instantané servi et la visée, comme l'écran « Publier ».
    const signalements = signalementsQuiChangent(x.lignes, cible.lignes);
    const compte = compteDesSignalements(signalements);
    let prep: Preparee;
    try {
      // R10 à R13 ; l'empreinte du corps est celle de la visée : `lireJournal` l'a vérifiée sur ces lignes.
      prep = preparer(ctx, { type: 'complet', etat: site.etat, depart, resume: [`revenir au n° ${vise}`, ...compte].join(' ; '), arrivee: cible.lignes, numero: arrivee });
    } catch (e) {
      dire(`la préparation ne s’écrit pas (${visible(raisonDe(e))}) : rien n’est envoyé`);
      return 1;
    }
    if (prep.issue === 'refus') {
      dire(prep.texte);
      return prep.sortie;
    }
    const e = { enLigne: site.texte, lue: lu === undefined ? 'lue dans le journal du site, empreintes vérifiées' : 'lue dans le fichier --export, empreinte vérifiée', vise, cible, depuis: x.lignes, servi, depart, arrivee, aDepasser: site.etat.aDepasser, retard, source: poste.source };
    dire([...ecran(e), ...compte, ...lignesDesSignalements(signalements), ...alertes].join('\n'));
    const a = await approuverAuTerminal({ ...o, poste }, prep, s);
    if (a.issue === 'a-bouge') {
      dire(a.texte);
      secondTour = true;
      continue;
    }
    if (a.issue === 'refus') {
      dire(a.texte);
      return a.sortie;
    }
    const i = await envoyerSurLePoste(a.ctx, a.approbation, REMEDE_VIGNETTES);
    if (i.issue === 'conflit') {
      // § 4.5 : retour en R7 ; le second tour de l'export est rendu (journal du plan, § 8b bis).
      dire(i.texte);
      secondTour = true;
      continue;
    }
    if (i.issue !== 'publiee') {
      dire(i.texte);
      return i.sortie;
    }
    // R19 : l'état relu doit montrer l'arrivée, au contenu de la visée.
    const apres = await lireEtatDuSite(a.ctx.client);
    const base = apres.sortie === 0 ? apres.etat.base : undefined;
    if (base?.statut === 'lue' && base.numero === i.numero && base.empreinteEnregistree === cible.point.empreinte) {
      dire(`${i.texte}\nC’est le contenu du n° ${vise} (${cible.point.empreinte.slice(0, 8)}) : l’état du site le montre.\nL’atelier la récupérera à sa prochaine vérification.`);
      return 0;
    }
    dire(`la publication n° ${i.numero} est confirmée par la réponse du site, mais son état ne la montre pas au contenu du n° ${vise} : vérifie avec reco-poste etat`);
    return 1;
  }
}

/**
 * `reco-poste revenir <numero> [--export <chemin>]` : rend le code de sortie (0 publié ou rien à faire, 1 panne ou en suspens, 2 refus).
 * R0 (le numéro, le terminal, `poste.json`) et R1 avant tout, puis le reste sous le verrou, rendu même sur exception.
 */
export async function revenir(numero: string, o: Options, s: Saisie, chemin?: string): Promise<number> {
  const vise = /^[1-9]\d*$/.test(numero) ? Number(numero) : Number.NaN;
  if (!Number.isSafeInteger(vise)) {
    s.ecrire(`le numéro « ${visible(numero)} » n’est pas un entier de 1 ou plus : rien n’est envoyé\n`);
    return 2;
  }
  const poste = posteDe(o, s);
  const rendre = prendreVerrou(o.dossier, o.horloge ?? Date.now);
  try {
    return await sousLeVerrou(vise, o, poste, s, chemin);
  } finally {
    rendre();
  }
}
