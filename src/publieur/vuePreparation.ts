/**
 * La vue d'une préparation (plan PR-07b § 1.5, 07b-5a, tranche 5.1 ; `03` § 5, « Ce que tu vois ») :
 * ce que tu approuves, calculé côté Node et rendu par l'écran en Python (PR07b-D21, 23/11).
 *
 * - Ce qui change, entité par entité (table, clé, opération ; pour une modification, chaque champ
 *   de la ligne, avant et après), vient de `differences` (`lot.ts`) entre l'export de C, le départ
 *   de la préparation, et son `construit/export.gz`, pour un lot comme pour un renvoi complet (F2) :
 *   un corps complet n'a pas de `changements`. Une `premiere` part de rien.
 * - PR07b-D39 (22/11) : 200 entités au plus par table et par opération, puis « et N de plus » ;
 *   les comptes restent entiers. Le reste tient sous la sortie de 4 Mio du fils de l'écoute par
 *   `budgeterVue` (T-BUDGET, tranche R1.2b).
 * - Les pages touchées, par `pagesTouchees` (PR07b-D22, tranche 5.2a-2 ; sans les adresses du sitemap, PR07b-5.2a-1-a).
 * - Les événements du lot, tous, même ceux qui ne touchent aucune page (`lot.json`).
 * - Les alertes : une vignette nommée (`nommerVignette`) mais jamais récupérée sur un épisode posé
 *   (ADR 0052) ; une carte qui change de lien, par `adressesAVerifier` : un lien de même œuvre, même
 *   liste et même rang, d'une autre adresse (sa clé change avec l'adresse : un retrait et un ajout,
 *   jamais une modification). Limite : un lien inséré décale les rangs, et chaque lien décalé est
 *   dit. Un écart nouveau n'a pas d'alerte ici : c'est un bloquant du constructeur (`ecart-nouveau`,
 *   `catalogue.ts`), et une préparation n'existe que sans bloquant.
 * - En tête : les rétablissements caducs que le lot saute (`caduques` de `preparation.json`, dits
 *   par `direCaduque`) ; pour un retour, les réapparitions (`reapparitions`) et le renouvellement
 *   essayé sur le journal du moment (`renouvelerApresRetour`, dit par `dire`), comme `preparer`.
 * - Le nom est jugé par `formeDuNom` avant toute lecture (PR07b-D38). Rien n'est écrit ; un fichier
 *   absent ou illisible arrête et se nomme (`ErreurDossier` ; l'export de l'arrivée, `EnvoiImpossible`
 *   par `exportJuge`, la règle de l'envoi), jamais une vue vide (F4).
 * - PR-07b-R1, tranche R1.1a (23/11 ; plan PR-07b-R § 3.1, T-JOURNAL ; PR07bR-D1, constat C-1) : `journal` dit l'état du
 *   journal des épisodes (`etatDuJournal`), que le rendu lira en R1.1b. `enTete.enAttente` porte, pour un renvoi complet, la
 *   phrase de ce qu'il ne porte pas et qui partira au prochain lot ; une ligne qui deviendra caduque n'y compte pas : elle
 *   est déjà dite dans `renouvellement` (L-4). Une marque illisible sur un complet qui ne s'en sert pas (J1c,
 *   PR07bR-1.1a-a) : la vue se montre, sans compte, et dit que ce qui reste en attente est inconnu.
 * - PR-07b-R1, tranche R1.2a (23/11 ; plan PR-07b-R § 3.2, T-VALEUR ; PR07bR-D14, constats S-1, L-1) : les valeurs passent par
 *   `borner.ts`. Un ajout ou un retrait porte désormais ses champs publics. Une modification dont l'écart ne se montre pas (V3)
 *   met sa phrase dans `incomplet`, qui retire le bouton.
 * - PR-07b-R1, tranche R1.2b (23/11 ; plan PR-07b-R § 3.2, T-BUDGET ; PR07bR-D14, constats S-1, L-2) : toute la vue passe par
 *   `budgeterVue`, en octets de son JSON ; ce qui n'y tient pas se dit (`champsCoupes`, `coupees`, `incomplet`).
 * - PR-07b-R1, tranche R1.3 (23/11 ; plan PR-07b-R § 3.2, T-LIENS-NOUVEAUX ; PR07bR-D14, constats S-1, L-3) : `alertes.adresses`
 *   dit toute adresse nouvelle des lignes ajoutées ou modifiées, même au-delà du plafond (`vueLiens.ts`).
 * - PR-07b-R1, tranche R1.3b (23/11 ; plan PR-07b-R § 3.10 ; PR07bR-D12, constat S-8) : `resume`, le résumé de l'approbation, se
 *   calcule ici, sur les comptes entiers. L'écran le renvoie tel quel, et `publierEcran` le compare à la vue recalculée (U7 ter).
 * - PR10-D17 (tranche 12b, décision de la session du 24/11/2026) : `alertes.magasin` nomme les vignettes du corps
 *   (`vignettesDuCorps`, la règle du contrôle d'avant marquage, D11) que le magasin de venus n'a pas intactes (`manquantes`) :
 *   sans elles, la publication s'arrête avant d'user l'approbation. Un magasin illisible arrête et se nomme (F4).
 * - SIG-D7 (PR-SIGNALEMENTS, « SD-Q1 B », 1/1/2027) : `alertes.signalements` dit en entier chaque signalement ⚠️ posé,
 *   changé ou retiré (`vueSignalements.ts`), sans plafond ni coupe ; le budget le compte dans son socle. `resume` en porte le compte.
 */
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { TABLES } from '../lib/catalog/empreinte.ts';
import type { Table } from '../lib/catalog/empreinte.ts';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import { differences, indexDuDepart, reapparitions, surLeDepart } from '../lib/catalog/lot.ts';
import type { Changement } from '../lib/catalog/lot.ts';
import { adressesAVerifier, REGLES } from '../lib/catalog/lotLiens.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { nommerVignette } from '../lib/catalog/vignettesCatalogue.ts';
import { vignettesDuCorps } from '../lib/catalog/vignettesPublication.ts';
import type { VignetteDesignee } from '../lib/catalog/vignettesPublication.ts';
import { formeDuNom } from './approbations.ts';
import { montrerModification, montrerSeul } from './borner.ts';
import type { ChampVue } from './borner.ts';
import { BUDGET_VUE, budgeterVue } from './budgetVue.ts';
import { exportJuge } from './envoi.ts';
import { manquantes } from './magasinVignettes.ts';
import { pagesTouchees } from './pagesTouchees.ts';
import { chemins, ErreurDossier, lireJson, lireLignes } from './dossier.ts';
import { dire, direCaduque } from './preparer.ts';
import { exportDe, lirePreparation } from './registres.ts';
import type { Point } from './registres.ts';
import { etatDuJournal, LIGNE_EPISODE, renouvelerApresRetour } from './retraits.ts';
import { ADRESSES_VIDES, adressesNouvelles, placerAdresses } from './vueLiens.ts';
import type { AdressesVue } from './vueLiens.ts';
import { compteDesSignalements, signalementsQuiChangent } from './vueSignalements.ts';
import type { SignalementChange } from './vueSignalements.ts';

/** PR07b-D39 : les entités montrées au plus, par table et par opération. */
export const PLAFOND_VUE = 200;
type Json = Record<string, unknown>;
export type Operation = 'ajout' | 'modification' | 'retrait';
export interface EntiteVue { table: Table; cle: string; op: Operation; champs: ChampVue[]; champsCoupes?: true }
export interface Vue {
  preparation: string; type: 'lot' | 'complet'; motif: string; depart: Point; arrivee: Point; lotSha256: string;
  /** S-8 (PR07bR-D12) : le résumé de l'approbation, que l'écran renvoie sans le recalculer. */
  resume: string;
  /** Les pages touchées (`pagesTouchees`, PR07b-D22, repli PR07b-5.2a-1-a), entières sauf coupe du budget (`coupees`, B-V4). */
  pages: string[];
  enTete: { caduques: string[]; reapparitions: ReturnType<typeof reapparitions>; renouvellement: string[]; enAttente: string[] };
  /** T-JOURNAL : les lignes du journal, s'il a bougé, ce qui partira au prochain lot, ce qui deviendra caduc. */
  journal: { lignes: number; bouge: boolean; partiront: number; caducs: number };
  /** T-VALEUR (V3) : ce que la vue ne peut pas montrer ; une phrase ici retire le bouton. Vide le plus souvent. */
  incomplet: string[];
  /** T-BUDGET (B-V4) : ce qui manque à chaque liste coupée ; absent si aucune ne l'est. */
  coupees?: Partial<Record<'pages' | 'evenements' | 'vignettes' | 'liens', number>>;
  comptes: Record<Table, Record<Operation, number>>;
  entites: EntiteVue[];
  enPlus: { table: Table; op: Operation; nombre: number; texte: string }[];
  evenements: unknown[];
  alertes: { signalements: SignalementChange[]; vignettes: { guid: string; manquantes: string[] }[]; magasin: VignetteDesignee[]; liens: ReturnType<typeof adressesAVerifier>; adresses: AdressesVue };
}

const VIDE = Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes;
const CORPS_LOT = z.object({ evenements: z.array(z.unknown()) });
const valeur = (x: unknown): string => (x === undefined ? '' : canonique(x));

/** Les champs d'une ligne qui changent, avant et après (T-VALEUR) ; la phrase de ceux dont l'écart ne se montre pas va dans `incomplet`. */
const champsModifies = (a: Json, b: Json, nom: string, incomplet: string[]): ChampVue[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((k) => valeur(a[k]) !== valeur(b[k])).map((k) => {
    const m = montrerModification(k, a[k], b[k]);
    if (m.phrase !== undefined) incomplet.push(`${nom}, ${m.phrase}`);
    return m.champ;
  });
/** Les champs d'un ajout (`apres`) ou d'un retrait (`avant`), triés. */
const champsSeuls = (l: Json, cote: 'avant' | 'apres'): ChampVue[] => Object.keys(l).sort().map((k) => montrerSeul(k, cote, l[k]));

/** Les épisodes posés dont une vignette a un nom, mais aucun fichier désigné (ADR 0052). */
const vignettesManquantes = (changements: readonly Changement[]): Vue['alertes']['vignettes'] => changements.flatMap((c) => {
  if (c.op !== 'poser' || c.table !== 'episodes') return [];
  const v = (c.donnees.vignettes ?? {}) as Json;
  const manquantes = (['mq', 'hq'] as const).flatMap((t) => {
    const nom = nommerVignette(c.donnees, t).nom;
    return nom !== undefined && v[t] === undefined ? [`${t} : ${nom}`] : [];
  });
  return manquantes.length === 0 ? [] : [{ guid: c.donnees.guid as string, manquantes }];
});

/** La phrase A de T-JOURNAL (F8) : ce qu'un renvoi complet ne porte pas. */
const direEnAttente = (n: number): string => (n === 1
  ? 'ce renvoi complet ne porte pas ce retrait ou ce rétablissement en attente : il partira avec le prochain lot publié'
  : `ce renvoi complet ne porte pas ces ${n} retraits ou rétablissements en attente : ils partiront avec le prochain lot publié`);

/** J1c (PR07bR-1.1a-a) : la marque ne se lit pas, ce qui reste en attente n'a pas de compte. */
const MARQUE_ILLISIBLE = 'la marque (evenements-publies.jsonl) est illisible : ce qui reste en attente est inconnu, et ce renvoi complet ne le porte pas';

/** PR07b-D27, PR07bR-D12 : le type, le motif, le départ, l'arrivée, les comptes non nuls table par table, puis les signalements. */
const resumeDe = (p: Pick<Vue, 'type' | 'motif' | 'depart' | 'arrivee'>, comptes: Vue['comptes'], signalements: readonly SignalementChange[]): string => [
  `${p.type} ${p.motif}, du n° ${p.depart.numero} au n° ${p.arrivee.numero}`,
  ...TABLES.flatMap((t) => {
    const ops = Object.entries(comptes[t]).filter(([, n]) => n > 0).map(([op, n]) => `${op} ${n}`);
    return ops.length === 0 ? [] : [`${t} : ${ops.join(', ')}`];
  }),
  ...compteDesSignalements(signalements),
].join(' ; ');

/** Les deux états complets de la préparation `p` : le départ (vide pour une `premiere`) et l'arrivée, par la règle de l'envoi (D81, F2). */
export function etatsDeLaPreparation(d: string, nom: string, p: ReturnType<typeof lirePreparation>): { depart: Lignes; arrivee: Lignes } {
  return {
    depart: p.motif === 'premiere' ? VIDE : exportDe(d, p.depart.numero, p.depart.empreinte),
    arrivee: lireExport(exportJuge(join(chemins(d).construit(nom), 'export.gz'), p.arrivee, `préparation ${nom}`)).lignes as Lignes,
  };
}

/** Les liens d'une même place (œuvre, liste, rang) qui changent d'adresse, à vérifier (`adressesAVerifier`). */
function liensQuiChangent(depart: Lignes, arrivee: Lignes): Vue['alertes']['liens'] {
  const place = (l: Json): string => canonique([l.oeuvreId, l.liste, l.rang]);
  const avant = new Map(depart.liens.map((l) => [place(l), l]));
  return adressesAVerifier(arrivee.liens.flatMap((b) => {
    const a = avant.get(place(b));
    return a === undefined || a.url === b.url ? [] : [{ fichier: `oeuvre ${b.oeuvreId as string}`, champ: `${b.liste as string}[${b.rang as number}]`, avant: a.url as string, apres: b.url as string, regle: REGLES.forme }];
  }));
}

/**
 * La vue de la préparation `nom` de `d` (`publication/`), pour la commande de `source` (T1-2 : une autre source est refusée).
 * `horloge` est celle de la commande, injectée (PAGE-9) : l'heure ne sert qu'à juger les lignes que l'essai n'écrit pas.
 */
export function vuePreparation(d: string, nom: string, source: string, horloge: () => number): Vue {
  if (!formeDuNom(nom)) throw new ErreurDossier('un nom hors de sa forme (<départ>-<12 hex>) : rien n’est lu');
  const p = lirePreparation(d, nom);
  if (p.source !== source) throw new ErreurDossier(`préparation ${nom} : de la source ${p.source}, la commande de ${source}`);
  const construit = chemins(d).construit(nom);
  const { depart, arrivee } = etatsDeLaPreparation(d, nom, p);
  const signalements = signalementsQuiChangent(depart, arrivee);
  const { changements } = differences(depart, arrivee);
  const index = indexDuDepart(depart);
  const comptes = Object.fromEntries(TABLES.map((t) => [t, { ajout: 0, modification: 0, retrait: 0 }])) as Vue['comptes'];
  const entites: EntiteVue[] = [];
  const incomplet: string[] = [];
  for (const c of changements) {
    const { cle, avant: a } = surLeDepart(c, index);
    const op: Operation = c.op === 'retirer' ? 'retrait' : a === undefined ? 'ajout' : 'modification';
    comptes[c.table][op] += 1;
    if (comptes[c.table][op] > PLAFOND_VUE) continue;
    const b = (c as { donnees?: Json }).donnees as Json;
    entites.push({ table: c.table, cle, op, champs: op === 'modification' ? champsModifies(a as Json, b, `${c.table} ${cle}`, incomplet) : op === 'ajout' ? champsSeuls(b, 'apres') : champsSeuls(a as Json, 'avant') });
  }
  const enPlus = TABLES.flatMap((t) => (Object.keys(comptes[t]) as Operation[]).flatMap((op) => {
    const nombre = comptes[t][op] - PLAFOND_VUE;
    return nombre > 0 ? [{ table: t, op, nombre, texte: `et ${nombre} de plus` }] : [];
  }));
  const retour = p.motif === 'retour';
  const journal = p.caduques.length === 0 ? [] : lireLignes(chemins(d).episodes, LIGNE_EPISODE);
  // L'heure ne sert qu'aux lignes que la confirmation écrirait ; l'essai n'écrit rien, et `dire` ne la dit pas.
  const renouvellement = retour ? renouvelerApresRetour(d, p.source, depart, arrivee, p.arrivee.numero, new Date(horloge()).toISOString(), { essai: true }) : [];
  const etat = etatDuJournal(d, p);
  // L-4 : une ligne qui deviendra caduque a sa phrase dans `renouvellement`, jamais aussi la phrase A.
  const caducs = new Set(renouvellement.flatMap((l) => (l.type === 'caduque' ? [l.rang] : [])));
  const partiront = (etat.attente ?? []).filter((r) => !caducs.has(r)).length;
  const liens = liensQuiChangent(depart, arrivee);
  let magasin: VignetteDesignee[];
  try {
    magasin = manquantes(d, vignettesDuCorps(p.type === 'complet' ? { type: 'complet', lignes: arrivee } : { type: 'lot', changements } as never));
  } catch (e) {
    throw new ErreurDossier(`préparation ${nom} : le magasin des vignettes ne se lit pas (${(e as Error).message})`);
  }
  let adresses = ADRESSES_VIDES;
  const vue = budgeterVue({
    preparation: nom, type: p.type, motif: p.motif, depart: p.depart, arrivee: p.arrivee, lotSha256: p.lotSha256, resume: resumeDe(p, comptes, signalements),
    enTete: {
      caduques: journal.flatMap((l) => (l.type === 'caduque' && p.caduques.includes(l.rang) ? [direCaduque({ rang: l.rang, guid: l.guid, retour: l.renouvele })] : [])),
      reapparitions: retour ? reapparitions(arrivee) : [],
      renouvellement: renouvellement.map(dire(p.arrivee.numero)),
      enAttente: etat.attente === null ? [MARQUE_ILLISIBLE] : p.type === 'complet' && partiront > 0 ? [direEnAttente(partiront)] : [],
    },
    journal: { lignes: etat.lignes, bouge: etat.bouge, partiront, caducs: caducs.size },
    incomplet,
    comptes, entites, enPlus, pages: pagesTouchees(p.source, depart, changements),
    evenements: p.type === 'lot' ? lireJson(join(construit, 'lot.json'), CORPS_LOT, `preparations/${nom}/construit/lot.json`).evenements : [],
    alertes: { signalements, vignettes: vignettesManquantes(changements), magasin, liens, adresses },
  }, BUDGET_VUE, (reste) => {
    const place = placerAdresses(adressesNouvelles(depart, changements, liens), reste);
    adresses = place.adresses;
    return place;
  });
  return { ...vue, alertes: { ...vue.alertes, adresses } };
}
