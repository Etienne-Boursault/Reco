/**
 * Le contrôle final d'une récupération et la fin de `recuperer` (plan PR-07v § 4.6.5 et § 4.6.6 ; `03` § 7.3 ; `04`
 * § 4 et § 5 ; les tables K et FR et la table F17 au journal du plan, § 24.0) : `controleFinal`, pure, juge les seuls
 * champs que les plans des imports non contrôlés changent ; `terminer`, la fin de `recuperer` quand plus rien n'est à
 * importer (R4 à R6), qui lève `RECUPERATION-EN-ATTENTE`, ou pose `BLOQUE-RECUPERATION`, et tient `imports/controle.json`.
 *
 * Choix qui peuvent surprendre (PR-07v-5c, 20/11) :
 * - DV-07v-1 A (Étienne, 18/11), PR07v-D50 : seuls les champs que les plans changent se comparent, jamais la ligne
 *   entière ni l'empreinte de `W` : le travail en attente sur venus ne bloque pas ; une entité absente de `W` se juge
 *   sur `W°` (`retires` vidé), calculée seulement alors ; l'état d'un épisode par `etatAttendu` (`retraits.ts`, F2) ;
 * - PR07v-D53 : le contrôle se refait à chaque `recuperer` sur tous les imports au-delà de `jusqua`, ceux d'une
 *   commande précédente compris ; R5 seule avance `jusqua` (ou `lever RECUPERATION-EN-ATTENTE`, `blocages.ts`) ;
 * - PR07v-D198 : S est l'export de C à la fin (la dernière publication confirmée, J2 comprise), pas la dernière
 *   arrivée importée : « la dernière publication décide » (K4) ;
 * - PR07v-D199 : K2 ne revérifie pas que l'épisode en cause est retiré (`W°` ne diffère de `W` que par `retires`) ;
 *   K3 se juge par la présence seule (sa cause n'est pas recalculée) ; K5 par la présence dans les données, plus
 *   forte que `W°` ; K8 (le registre des identifiants) se juge depuis 07v-6b (D232, plus bas) ;
 * - PR07v-D200 : l'ordre des écritures de R5 : `BLOQUE-APRES-RESTAURATION`, l'alerte, `jusqua`, puis la levée ; un
 *   arrêt fait refaire le contrôle et redire l'alerte (en double plutôt que perdue) ; R4 lève sans alerte.
 *
 * Revue 1 de 07v-5c (20/11, journal § 24.2) :
 * - PR07v-D201 : R6 pose aussi `BLOQUE-APRES-RESTAURATION` (une J4 bis) et `RECUPERATION-EN-ATTENTE` s'il manque : lever ce
 *   dernier reste la sortie « accepter l'écart » ;
 * - PR07v-D202 : une alerte qui ne s'écrit pas n'avance pas `jusqua` et n'efface rien (R5) ; en R6, les blocages restent ;
 * - PR07v-D203, D204 : tout arrêt nommé de la fin garde le texte de la commande ; R4 et R5 reprennent la garde `lstat` de `lever` ;
 * - PR07v-D205 : l'alerte de R5 nomme chaque entité une fois, et seulement une créée que S a encore.
 *
 * Revue 2 de 07v-5c (20/11, journal § 24.3) :
 * - PR07v-D206 : une panne d'écriture après l'alerte (R5 : `imports/controle.json`, l'effacement ; R6 : la pose des blocages) garde l'en-tête de la
 *   commande et corrige l'alerte ; R6 dit l'état réel de `RECUPERATION-EN-ATTENTE` et de relancer `recuperer` après `lever BLOQUE-RECUPERATION`.
 *
 * PR-07v-6b (22/11, table 3 du journal, § 26.1.3, K8-0 à K8-10) :
 * - PR07v-D232 (à accepter par le coordinateur) : K8 lit `Travail.registre` (D228, par `lireRegistre`, F2) seulement si un
 *   plan porte un événement d'identifiant (sinon, toute publication d'avant PR-IMPORT bloquerait) ; absent ou illisible, un
 *   défaut (R6), jamais un registre vide ; chaque identifiant nommé à l'état de son dernier événement, une ligne locale en
 *   attente d'abord (V2-11 : le registre la porte déjà) ; chaque clé émise sur son entrée, et, l'entrée vivante, aucun
 *   autre propriétaire vivant (D225 : le registre garde les clés des entrées retirées). La cible d'une fusion ou d'une
 *   scission n'est pas contrôlée : l'écrivain la juge (« cible morte », D217).
 * - PR07v-D231 (à accepter par le coordinateur) : l'écrivain ne copie pas les fichiers des vignettes (`derives`) ; une
 *   publication qui change les vignettes d'un épisode fait donc un défaut (R6), dont le texte nomme chaque fichier à
 *   copier depuis le poste ou à retirer du dossier des vignettes de venus ; le contrôle suivant le voit fait.
 *
 * PR-07b-8, tranche 8.2 (23/11 ; T-FICHIERS § 3.16, PR07b-D36, D40) : X5, R4 et R5 effacent les deux fichiers d'`imports/`,
 * R5 après `jusqua` et la levée (D200) ; X6, R6 écrit `defauts.json` (les phrases de `controleFinal`, telles quelles) et
 * efface tout conflit, avant sa première pose (D201). Une panne de ces fichiers ne retient ni une pose ni une levée : le
 * texte la dit (K4, F8). R4 sans blocage efface aussi : X5 l'emporte sur le « `rien` » de X7 (aucun blocage n'y montre ces fichiers).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLE } from '../lib/catalog/empreinte.ts';
import type { Table } from '../lib/catalog/empreinte.ts';
import { lireEnSequence } from '../lib/catalog/evenements.ts';
import type { Evenement } from '../lib/catalog/evenements.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { lireRegistre } from '../lib/catalog/schemaEnvoi.ts';
import type { Registre } from '../lib/catalog/schemaEnvoi.ts';
import { ACCEPTER_R6, APRES_RESTAURATION, BLOQUE, CORRIGER_R6, estFichier, jusquaControle, noterControle, poser } from './blocages.ts';
import type { ContexteRecuperer } from './classer.ts';
import { estDerive, valeur } from './conflit.ts';
import { blocagePresent, effacerBlocage, ErreurDossier, lireJson, raisonDe } from './dossier.ts';
import { assemblerEtat } from './etatDeTravail.ts';
import { noterFichiers } from './fichiersConflit.ts';
import { derniereConfirmee, exportDe, lirePublications } from './registres.ts';
import type { LignePublication, Point } from './registres.ts';
import { SCHEMA_PLAN } from './recuperer.ts';
import type { PlanImport, Travail } from './recuperer.ts';
import { cheminIdentifiants, etatAttendu, etatDesRetraits, evenementsEnAttente } from './retraits.ts';

type Json = Record<string, unknown>;

export interface EntreeControle {
  /** Les plans des imports non contrôlés. */
  plans: readonly PlanImport[];
  /** L'export de C (D198), la projection `W`, et `W°` à la demande. */
  S: Lignes;
  W: Lignes;
  sansRetraits: () => Lignes;
  presente: (table: Table, cle: string) => boolean;
  /** L'état de `retraits-episodes.json`, et les événements en attente des deux journaux, numérotés pour le lot. */
  retraits: Readonly<Record<string, { etat: 'retire' | 'retabli' } | undefined>>;
  attente: readonly Evenement[];
  /** K8 : le registre des identifiants, ou pourquoi il ne se lit pas ; appelé seulement si un plan porte un événement d'identifiant. */
  registre: () => { registre?: Registre; problemes: string[] };
}

const parCle = (l: Lignes): ((t: Table, cle: string) => Json | undefined) => {
  const index = new Map<Table, Map<string, Json>>();
  return (t, cle) => {
    if (!index.has(t)) index.set(t, new Map(l[t].map((x) => [x[CLE[t]] as string, x])));
    return index.get(t)?.get(cle);
  };
};

type Vignettes = Record<string, { nom: string; sha256: string }>;
/** D231 : l'écrivain ne copie pas les fichiers des vignettes (`derives`) ; le remède d'un écart, fichier par fichier. */
function remedeVignettes(site: Json, ici: Json): string {
  const a = (site.vignettes ?? {}) as Vignettes;
  const b = (ici.vignettes ?? {}) as Vignettes;
  const copier = Object.keys(a).filter((k) => b[k]?.nom !== a[k].nom || b[k].sha256 !== a[k].sha256).map((k) => a[k].nom);
  // T1-5 (D234) : une vignette renommée (même clé, autre fichier) laisse l'ancien fichier à retirer, comme une clé absente du site.
  const retirer = Object.keys(b).filter((k) => a[k] === undefined || a[k].nom !== b[k].nom).map((k) => b[k].nom);
  const remedes = [
    ...(copier.length > 0 ? [`copier depuis le poste, dans le dossier des vignettes de venus, ${copier.join(', ')}`] : []),
    ...(retirer.length > 0 ? [`retirer du dossier des vignettes de venus ${retirer.join(', ')}`] : []),
  ];
  // T1-5 : jamais un remède vide (F8) ; un écart d'une autre propriété que le nom ou l'empreinte se compare à la main.
  if (remedes.length === 0) remedes.push('aucun fichier à copier ni à retirer, comparer les entrées de vignettes de venus et du poste');
  return ` (l’écrivain ne copie pas les fichiers des vignettes, D231 : ${remedes.join(' ; ')})`;
}

/** Une entité des plans : l'union de ses champs, si la récupération l'a créée ou marquée finalisée, si un plan retire ce lien. */
interface Touchee { table: Table; cle: string; champs: Set<string>; publique: boolean; lien: boolean; cree?: Record<string, unknown> }

/** Le contrôle final (§ 4.6.5 ; la table K du journal, § 24.0), pur : les défauts, entité par entité et champ par champ ; vide, il passe. */
export function controleFinal(e: EntreeControle): string[] {
  const plans = [...e.plans].sort((a, b) => a.numero - b.numero);
  const touchees = new Map<string, Touchee>();
  for (const v of plans.flatMap((p) => p.verdicts)) {
    if (v.quoi !== 'importer' && v.quoi !== 'creer' && v.quoi !== 'retirer-lien') continue; // KH : C5a (par K6), C5b, C6
    const x = touchees.get(`${v.table} ${v.cle}`) ?? { table: v.table, cle: v.cle, champs: new Set<string>(), publique: false, lien: false };
    touchees.set(`${v.table} ${v.cle}`, x);
    if (v.quoi === 'retirer-lien') x.lien = true;
    else if (v.quoi === 'creer') {
      x.cree = v.creer;
      for (const f of Object.keys(v.creer).filter((f) => f !== CLE[v.table])) x.champs.add(f);
    }
    else for (const f of [...v.champs.map((c) => c.champ), ...v.dejaFaits]) x.champs.add(f);
    x.publique ||= v.quoi === 'creer' || (v.quoi === 'importer' && v.marquer);
  }
  const s = parCle(e.S);
  const w = parCle(e.W);
  let wo: ReturnType<typeof parCle> | undefined;
  const defauts: string[] = [];
  for (const x of touchees.values()) {
    const nom = `${x.table} ${x.cle}`;
    const site = s(x.table, x.cle);
    if (site === undefined) {
      // K4, K5 : la dernière publication décide ; un lien qu'elle n'a plus doit avoir quitté les données.
      if (x.lien && (w(x.table, x.cle) !== undefined || e.presente(x.table, x.cle))) defauts.push(`${nom} : retiré par le poste, encore dans les données de travail`);
      continue;
    }
    const enW = w(x.table, x.cle);
    const ici = enW ?? (wo ??= parCle(e.sansRetraits()))(x.table, x.cle); // K1, K2
    if (ici === undefined) {
      // K3 : ni dans W ni dans W° ; une entité créée ou marquée finalisée y serait.
      if (x.publique) defauts.push(`${nom} : absente de la projection, alors que la récupération l’a créée ou marquée finalisée`);
      else if (!e.presente(x.table, x.cle)) defauts.push(`${nom} : absente de la projection et des données de travail`);
      continue;
    }
    // SIG-D8 : un champ calculé (le ⚠️) vient de la liste de venus, que l'import n'écrit pas : il ne se compare pas.
    const ecarts = [...x.champs].filter((f) => !estDerive(x.table, f)).sort().filter((f) => valeur(ici, f) !== valeur(f === 'itemId' && x.table === 'citations' && x.cree !== undefined ? x.cree : site, f)); // T1-B4 : une citation repointée vers la gardée d'une fusion en attente vaut son plan, non la ligne publiée
    if (ecarts.length > 0) defauts.push(`${nom}${enW === undefined ? ' (W°)' : ''} : ${ecarts.join(', ')}${ecarts.includes('vignettes') ? remedeVignettes(site, ici) : ''}`);
  }
  // K6 : chaque épisode nommé par un événement importé, ou qu'un retour fait basculer.
  const importes = plans.flatMap((p) => [...p.evenements].sort((a, b) => a.rang - b.rang));
  const guids = new Set([...importes.flatMap((ev) => ('guid' in ev ? [ev.guid] : [])), ...plans.flatMap((p) => p.basculent)]);
  for (const g of [...guids].sort()) {
    const vise = etatAttendu(g, e.attente, importes);
    const vu = e.retraits[g]?.etat;
    if (vise !== undefined && vu !== vise) defauts.push(`episodes ${g} : retraits-episodes.json dit ${vu ?? 'aucun état'}, attendu ${vise}`);
  }
  // K7 : le lot suivant (départ S, arrivée la projection) passera ses lignes en attente.
  for (const p of lireEnSequence(e.attente, e.S, e.W).problemes) defauts.push(`en attente : ${p.message}`);
  // K8 (D232) : chaque identifiant nommé, à l'état de son dernier événement (une ligne locale en attente d'abord, V2-11) ; le registre lu seulement alors (K8-0).
  const ids = importes.filter((ev): ev is EvenementId => !('guid' in ev));
  if (ids.length === 0) return defauts;
  const { registre, problemes } = e.registre();
  if (registre === undefined) return [...defauts, `identifiants : registre-oeuvres.json ${problemes.join(', ')}`]; // K8-1, K8-2
  for (const id of uniques(ids.map((ev) => ev.id)).sort()) {
    const ev = [...ids, ...e.attente].filter((x): x is EvenementId => 'id' in x && x.id === id).at(-1) as EvenementId;
    const vise = { etat: AU_REGISTRE[ev.type], vers: ev.type === 'fusionner' ? ev.vers : undefined };
    const vu = registre.ids.get(id);
    if (vu === undefined || vu.etat !== vise.etat || vu.vers !== vise.vers) {
      defauts.push(`identifiants ${id} : le registre dit ${dire(vu)}, attendu ${dire(vise)}`); // K8-4, K8-6
      continue;
    }
    // K8-8, K8-9 : chaque clé émise est à lui ; D225, seul un autre propriétaire vivant compte (le registre garde les clés des entrées retirées).
    for (const c of uniques(ids.flatMap((x) => (x.type === 'emettre' && x.id === id ? x.cles.map(cle) : [])))) {
      const nom = (JSON.parse(c) as string[]).join(' ');
      const autre = [...registre.ids].find(([j, y]) => j !== id && y.etat === 'vivant' && y.cles.some((k) => cle(k) === c))?.[0];
      if (!vu.cles.some((k) => cle(k) === c)) defauts.push(`identifiants ${id} : la clé « ${nom} » manque au registre`);
      else if (vise.etat === 'vivant' && autre !== undefined) defauts.push(`identifiants ${id} : la clé « ${nom} » est aussi celle de ${autre}, vivant (D225)`);
    }
  }
  return defauts;
}

type EvenementId = Exclude<Evenement, { guid: string }>;
/** L'état au registre que laisse le dernier événement d'un identifiant (ID1 à ID4 de l'écrivain, `importer_publication.py`). */
export const AU_REGISTRE = { emettre: 'vivant', scinder: 'vivant', fusionner: 'fusionne', supprimer: 'supprime' } as const;
const dire = (x?: { etat: string; vers?: string }): string => (x === undefined ? 'absent' : `${x.etat}${x.vers === undefined ? '' : ` vers ${x.vers}`}`);
const cle = (c: readonly [string, string]): string => JSON.stringify(c);

/** K8-1, K8-2 : le registre des identifiants des données de travail (D228), ou pourquoi il ne se lit pas ; jamais un registre vide (F4). */
function registreLu(chemin: string, source: string): { registre?: Registre; problemes: string[] } {
  let texte: string;
  try {
    texte = readFileSync(chemin, 'utf8');
  } catch (e) {
    return { problemes: [(e as { code?: unknown }).code === 'ENOENT' ? 'absent' : `illisible : ${raisonDe(e)}`] };
  }
  const lu = lireRegistre(texte, source);
  return lu.registre === undefined ? { problemes: [`illisible : ${lu.problemes.join(', ')}`] } : lu;
}

const selon = (n: number, un: string, plusieurs: string): string => (n > 1 ? plusieurs : un);
const nommer = (v: { table: string; cle: string }): string => `${v.table} ${v.cle}`;

/** Le contrôle des imports `numeros` (F17-C2, C3) : tout est lu, puis jugé, avant la moindre écriture ; `publications`, ce que `terminer` a lu (R-14). */
function controler(ctx: ContexteRecuperer, travail: Travail, numeros: readonly number[], publications: readonly LignePublication[]): { plans: PlanImport[]; defauts: string[]; S: Lignes } {
  const d = ctx.dossier;
  const plans = numeros.map((n) => {
    const f = join(d, 'imports', `${n}.json`);
    if (!existsSync(f)) throw new ErreurDossier(`imports/${n}.json : absent, alors que la publication n° ${n} est notée importée : le contrôle final ne peut pas la juger ; rien n’est écrit`);
    return lireJson(f, SCHEMA_PLAN, `imports/${n}.json`) as PlanImport;
  });
  const c = derniereConfirmee(publications) as Point; // un import noté importé est une publication confirmée
  const S = exportDe(d, c.numero, c.empreinte);
  const { etat } = assemblerEtat(d, ctx.client.source, travail.sortieChaine, travail.ecrire);
  const vue = travail.vue(etat);
  const defauts = controleFinal({
    plans, S, W: vue.W, sansRetraits: () => travail.vue({ ...etat, retires: new Set() }).W, presente: vue.presente,
    retraits: etatDesRetraits(d, ctx.client.source).episodes, attente: evenementsEnAttente(d, cheminIdentifiants(travail.sortieChaine)).evenements,
    registre: () => registreLu(travail.registre, ctx.client.source),
  });
  return { plans, defauts, S };
}

/**
 * Pose `BLOQUE-APRES-RESTAURATION` si un des plans est une J4 bis (R-1, D201 : en R6 comme en R5, avant l'alerte, F17-C5),
 * et rend la phrase qui le dit ; rien s'il n'y en a pas.
 */
function apresRestauration(ctx: ContexteRecuperer, plans: readonly PlanImport[]): string | undefined {
  const venus = plans.filter((p) => p.classe === 'J4 bis').map((p) => p.numero);
  if (venus.length === 0) return undefined;
  const motif = `${selon(venus.length, 'la publication de venus', 'les publications de venus')} n° ${venus.join(', ')} ${selon(venus.length, 'lui était inconnue', 'lui étaient inconnues')} (venus restaurée en retard) : vérifier la restauration, puis le lever`;
  return `${APRES_RESTAURATION} ${poser(ctx.dossier, APRES_RESTAURATION, ctx.horloge(), motif) ? 'posé' : 'toujours posé'} : ${motif}`;
}

const uniques = (noms: readonly string[]): string[] => [...new Set(noms)];

/**
 * La fin de `recuperer` quand plus rien n'est à importer et que `BLOQUE-RECUPERATION` n'est pas posé (FR9 à FR14 du
 * journal, § 24.0 et § 24.2) ; rend son texte. `entete` : ce que la commande a déjà dit, que garde tout arrêt nommé,
 * de la lecture du contrôle à la levée (R-7 de 07v-5c, R-4 du tour 1, F4, F8). PR-07b-5b (T-SORTIE) : rend aussi l'issue
 * de la ligne de sortie de `recuperer` : `rien` (R4), `conclu` (R5, le contrôle a passé, même si son alerte ne s'écrit
 * pas), `bloque` (R6).
 */
export function terminer(ctx: ContexteRecuperer, entete: string): Fin {
  try {
    return finir(ctx, entete);
  } catch (e) {
    if (!(e instanceof ErreurDossier)) throw e; // une panne remonte avec sa pile (F4)
    throw new ErreurDossier(`${entete}${e.message}`); // FR11
  }
}

type Fin = { issue: 'rien' | 'conclu' | 'bloque'; texte: string };
function finir(ctx: ContexteRecuperer, entete: string): Fin {
  const d = ctx.dossier;
  const jusqua = jusquaControle(d);
  const publications = lirePublications(d);
  const numeros = publications.filter((l) => l.importee === true && l.numero > jusqua).map((l) => l.numero).sort((a, b) => a - b);
  const enAttente = blocagePresent(d).includes(BLOQUE.recuperation);
  const pasUnFichier = `${BLOQUE.recuperation} n’est pas un fichier : le retirer à la main`; // R-7 : la garde de `lever`
  if (numeros.length === 0) {
    // R4 (FR9) : rien à contrôler ; le `verifier` suivant repose le blocage si le site est encore en avance.
    if (enAttente && !estFichier(d, BLOQUE.recuperation)) throw new ErreurDossier(pasUnFichier);
    if (enAttente) effacerBlocage(d, BLOQUE.recuperation);
    return { issue: 'rien', texte: `rien à importer ni à contrôler${enAttente ? ' : RECUPERATION-EN-ATTENTE levé' : ''}${noterFichiers(d)}` }; // X5
  }
  const liste = `n° ${numeros.join(', ')}`;
  if (ctx.travail === undefined) throw new Error(`${entete}le contrôle final des publications importées ${liste} demande les données de travail, que la commande n’a pas reçues`); // FR10 (F4)
  const r = controler(ctx, ctx.travail, numeros, publications);
  if (r.defauts.length > 0) {
    // R6 (FR12, D201) : `BLOQUE-APRES-RESTAURATION` (une J4 bis), `RECUPERATION-EN-ATTENTE` s'il manque, `BLOQUE-RECUPERATION`, puis l'alerte (F17-C4) ; `jusqua` reste (D53).
    const defauts = `contrôle final des publications importées ${liste} : en défaut : ${r.defauts.join(' ; ')}`;
    const panne = noterFichiers(d, { defauts: r.defauts }); // X6 : avant la première pose (F17), qu'une panne ne retient pas (K4)
    let texte: string;
    try {
      const restauration = apresRestauration(ctx, r.plans);
      // T2-6 : l'état réel de RECUPERATION-EN-ATTENTE ; un dossier de ce nom ne se lève pas (D204), « accepter l'écart » est alors faux.
      const posable = poser(d, BLOQUE.recuperation, ctx.horloge(), 'contrôle final en défaut : le lever tient les imports pour contrôlés sans les contrôler (D53) ; voir BLOQUE-RECUPERATION');
      const fichier = posable || estFichier(d, BLOQUE.recuperation);
      const attente = posable ? 'posé' : fichier ? 'déjà posé' : 'est là, mais n’est pas un fichier : le retirer à la main';
      texte = `${defauts} : BLOQUE-RECUPERATION posé, RECUPERATION-EN-ATTENTE ${attente}${restauration === undefined ? '' : ` ; ${restauration}`} ; ${CORRIGER_R6}${fichier ? ACCEPTER_R6 : ''}${panne}`;
      poser(d, BLOQUE.recuperationBloquee, ctx.horloge(), texte);
    } catch (e) {
      throw new ErreurDossier(`${defauts} ; la pose des blocages échoue (${raisonDe(e)}) : certains peuvent manquer ; réparer le dossier, puis relancer recuperer, qui refera le contrôle${panne}`); // T2-4 (F4, F8)
    }
    if (!ctx.ports.alertes.signaler('controle', `recuperer : ${texte}`)) return { issue: 'bloque', texte: `${texte} ; l’alerte « controle » ne s’écrit pas (voir le journal d’erreurs) ; les blocages restent posés` }; // D202 : le fichier du blocage porte le motif
    return { issue: 'bloque', texte };
  }
  // R5 (FR13, FR14 ; D24, DV-07v-3 A, F8 : le compte est celui des publications contrôlées, pas des entités).
  if (enAttente && !estFichier(d, BLOQUE.recuperation)) throw new ErreurDossier(pasUnFichier); // R-7 : avant toute écriture
  const verdicts = r.plans.flatMap((p) => p.verdicts);
  const dansS = parCle(r.S);
  // R-10 : chaque entité une fois ; une créée que S n'a plus ne se complète pas, une sortie déjà nommée créée ne se redit pas.
  const creees = uniques(verdicts.filter((v) => v.quoi === 'creer' && dansS(v.table, v.cle) !== undefined).map(nommer));
  const sorties = uniques(verdicts.filter((v) => v.quoi === 'sans-effet').map(nommer)).filter((n) => !creees.includes(n));
  const parties = [`contrôle final passé : ${numeros.length} ${selon(numeros.length, 'publication importée', 'publications importées')} (${liste})`];
  if (creees.length > 0) parties.push(`créées depuis leur ligne publique, à compléter dans l’atelier (DV-07v-3 A) : ${creees.join(', ')}`);
  if (sorties.length > 0) parties.push(`sorties sans effet (C5b), gardées dans les données de travail : ${sorties.join(', ')}`);
  for (const p of r.plans.filter((x) => x.genre === 'retour')) parties.push(`le retour n° ${p.numero} : les données de travail gardent ce qu’il retire (D24)`);
  const venus = apresRestauration(ctx, r.plans); // F17-C5 : posé avant l'alerte, `jusqua` et la levée
  if (venus !== undefined) parties.push(venus);
  const texte = parties.join(' ; ');
  const levee = enAttente ? ' ; RECUPERATION-EN-ATTENTE levé' : '';
  // F17-C6, D202 : l'alerte écrite d'abord ; sinon rien n'avance ni ne s'efface, et le `recuperer` suivant refait le contrôle.
  if (!ctx.ports.alertes.signaler('import', `recuperer : ${texte}${levee}`)) {
    return { issue: 'conclu', texte: `${texte} ; l’alerte « import » ne s’écrit pas (voir le journal d’erreurs) : jusqua n’avance pas${enAttente ? ' et RECUPERATION-EN-ATTENTE reste posé' : ''} ; réparer alertes.jsonl, puis relancer recuperer, qui refera le contrôle` };
  }
  // T2-4 (F4, F8) : une panne d'écriture après l'alerte garde ce que la commande a dit, et corrige l'alerte, qui a pu dire « levé ».
  const ecrire = (quoi: string, reste: string, remede: string, f: () => void): void => {
    try {
      f();
    } catch (e) {
      const dit = `${quoi} échoue (${raisonDe(e)}) : ${reste}`;
      ctx.ports.alertes.signaler('import', `recuperer : ${dit}`);
      throw new ErreurDossier(`${texte} ; ${dit} ; ${remede}`);
    }
  };
  ecrire('l’écriture de imports/controle.json', 'jusqua n’avance pas et rien n’est levé', 'réparer imports, puis relancer recuperer, qui refera le contrôle', () => noterControle(d, numeros[numeros.length - 1]));
  if (enAttente) ecrire('son effacement', 'jusqua est avancé, RECUPERATION-EN-ATTENTE reste posé', 'le retirer à la main', () => effacerBlocage(d, BLOQUE.recuperation)); // F17-C7 : `jusqua`, puis la levée
  return { issue: 'conclu', texte: `${texte}${levee}${noterFichiers(d)}` }; // X5 : après `jusqua` et la levée (D200)
}
