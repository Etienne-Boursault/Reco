/**
 * L'import d'une publication faite ailleurs (plan PR-07v § 4.6.4 ; `03` § 7.3 ; `04` § 4 ; la table de l'import IM1 à
 * IM11 et la table F17 au journal du plan, § 23.2.0) : `importer`, une publication J3 ou J4 bis, dans l'ordre des
 * étapes, chacune rejouable sans effet la seconde fois : le conflit (`conflit.ts`), le plan d'import
 * (`imports/<numero>.json`), les champs par le port d'écriture, les retraits d'épisodes et la marque (`retraits.ts`),
 * les identifiants par le port, puis l'export, l'approbation et la ligne « importée », en dernier. `recuperer`
 * (`classer.ts`) l'appelle devant chaque publication à importer. Le contrôle final et la fin de `recuperer` (§ 4.6.5,
 * § 4.6.6) viennent après (07v-5c, D191) ; l'écriture réelle des données de travail, en 07v-6.
 *
 * Choix qui peuvent surprendre (PR-07v-5b, tranche 2, 19/11) :
 * - DV-07v-4 A (Étienne, 18/11) : un retour récupéré n'entre pas dans le conflit et n'écrit rien dans les données de
 *   travail ; seul `renouvelerApresRetour` écrit, à l'étape 4 ; son plan ne porte que les épisodes qui basculent ;
 * - PR07v-D23, D43 : le conflit se juge par champ sur la projection `W`, avant toute écriture ; un conflit ou un
 *   impossible n'écrit aucun plan ; un plan déjà là, du même `lotSha256`, est repris tel quel (ni conflit ni
 *   correspondance refaits), d'un autre, il arrête (F4) ;
 * - PR07v-D54 : la correspondance d'une publication de venus avec le journal local s'écrit dans le plan, et la reprise
 *   la reprend ; l'étape 4 recalcule l'état (`rejouerImport`) ;
 * - PR07v-D186 : la présence d'une entité dans les données de travail se lit en TS, sur le corpus même que la
 *   projection lit (le modèle de `normaliserCommeLesPages`, la clé d'un lien par `liensDe`), et non par le port ;
 * - PR07v-D187 : `W` se recalcule pour chaque publication, sur l'état assemblé du moment (`dejaPublies` complété des
 *   épisodes de L) : les imports précédents la tiennent à jour par les données mêmes ;
 * - PR07v-D188 : l'écriture passe par le port `EcrivainDeTravail` (les champs, à l'étape 3 ; les identifiants, à
 *   l'étape 5) ; la seule implémentation livrée, `ecrivainNonLivre`, refuse : `recuperer` pose alors
 *   `BLOQUE-RECUPERATION` ; le port n'est appelé que si le plan a quelque chose à écrire (IM7) ;
 * - PR07v-D190, T2-2 : l'étape 6 juge ses deux lignes par leur schéma avant le plan et toute écriture (F17) ; l'approbation
 *   importée n'est écrite qu'une fois (une reprise la retrouve).
 *
 * PR-07v-6b (22/11 ; la table 2 au journal du plan, § 26.1.0) :
 * - le port livré est `ecrivainPython` (`ecrivainPython.ts`, sur `tools/importer_publication.py`) ; `ecrivainNonLivre`
 *   ne reste que comme écrivain par défaut des tests (PR07v-D229) ;
 * - PR07v-D226 : un refus du port aux étapes 3 et 5 se lit par une seule fonction, `issueDuPort` ; « attendre » (le
 *   verrou de la chaîne tenu ailleurs) rend une issue `attendre` : rien n'est posé, la reprise rejoue le plan (RE7, RE8) ;
 * - PR07v-D228 : `Travail.registre`, le registre des identifiants des données de travail, que K8 lira.
 *
 * PR-07b-8, tranche 8.1 (23/11 ; T-FICHIERS, plan PR-07b § 3.16) :
 * - PR07b-D19 : l'issue d'un conflit ou d'un impossible porte `valeursDuConflit` (L, A, W), que `recuperer` écrit ; le type
 *   `Verdict` ne change pas ;
 * - PR07b-D40, X3 : une fois le plan là (écrit ou repris), le conflit et les défauts s'effacent avant l'écrivain : un refus
 *   du port ne laisse jamais l'ancien conflit à l'écran ; un effacement qui échoue arrête, avant l'écrivain (F4, F17).
 *
 * PR-IMPORT, R-18 (B3, 24/11 ; plan PR-IMPORT § 4.2) : le conflit reçoit les œuvres qu'un `supprimer` ou un `fusionner` du
 * journal des identifiants, au-delà de la marque, a retirées ici (`oeuvresRetireesEnAttente`) : C4 et C9 ne les recréent pas.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'astro/zod';
import { ErreurUsage, lireOptions } from '../../scripts/construire-publication-options.ts';
import { construireCatalogue, liensDe } from '../lib/catalog/catalogue.ts';
import { lireSignalements } from '../lib/catalog/creatorFlags.ts';
import { CLE } from '../lib/catalog/empreinte.ts';
import type { Table } from '../lib/catalog/empreinte.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import type { CorpsEnvoi, Evenement } from '../lib/catalog/evenements.ts';
import { ecrireExport } from '../lib/catalog/exportComplet.ts';
import { adresseOeuvre } from '../lib/catalog/invariants.ts';
import type { Corpus } from '../lib/catalog/invariants.ts';
import { indexer } from '../lib/catalog/lecture.ts';
import type { EtatPublication } from '../lib/catalog/publication.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { nouveauJournal } from '../lib/catalog/valeurs.ts';
import { arbitragesDe, ErreurDecisionsLot5, normaliserCommeLesPages } from '../lib/catalog/vuePages.ts';
import type { Classement, Genre } from './classer.ts';
import { jugerPublication, lecteurDeLignes } from './conflit.ts';
import type { Jugement, Verdict } from './conflit.ts';
import { chemins, ecrireAtomique, ecrireJson, ErreurDossier, lireJson } from './dossier.ts';
import type { Contexte } from './envoi.ts';
import { assemblerEtat } from './etatDeTravail.ts';
import { effacerConflit, effacerDefauts } from './fichiersConflit.ts';
import type { EntiteConflit, ValeurConflit } from './fichiersConflit.ts';
import type { PublicationLue } from './journal.ts';
import { ajouterApprobation, ajouterPublication, lireApprobations, SCHEMA_LIGNE_APPROBATION, SCHEMA_LIGNE_PUBLICATION } from './registres.ts';
import { cheminIdentifiants, correspondre, oeuvresRetireesEnAttente, rejouerImport, renouvelerApresRetour, SCHEMA_HEURE } from './retraits.ts';
import type { Resultat } from './retraits.ts';

const entier = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** R-8 (revue 1 de 07v-5b, F4) : un plan relu est jugé par forme de verdict (la table du journal § 23.1.0), pour qu'un plan corrigé à la main ne fasse pas lever une `TypeError` à l'écriture. */
const entite = { table: z.string(), cle: z.string() };
const SCHEMA_VERDICT = z.discriminatedUnion('quoi', [
  z.looseObject({ ...entite, quoi: z.literal('importer'), ligne: z.string(), champs: z.array(z.looseObject({ champ: z.string() })), dejaFaits: z.array(z.string()), marquer: z.boolean() }),
  z.looseObject({ ...entite, quoi: z.literal('creer'), ligne: z.string(), creer: z.record(z.string(), z.unknown()), marquer: z.boolean() }),
  z.looseObject({ ...entite, quoi: z.literal('retirer-lien'), ligne: z.string(), avant: z.record(z.string(), z.unknown()) }),
  z.looseObject({ ...entite, quoi: z.literal('evenement'), ligne: z.string() }),
  z.looseObject({ ...entite, quoi: z.literal('sans-effet'), ligne: z.string(), horsCorriger: z.boolean() }),
  z.looseObject({ ...entite, quoi: z.literal('rien'), ligne: z.string() }),
  z.looseObject({ ...entite, quoi: z.literal('conflit'), ligne: z.string(), champs: z.array(z.string()) }),
  z.looseObject({ ...entite, quoi: z.literal('impossible'), ligne: z.string(), raison: z.string() }),
]);
/** `imports/<numero>.json` (§ 4.6.4, étape 2) : les verdicts du conflit tels quels (D185), les événements, la correspondance d'une J4 bis, les épisodes qu'un retour fait basculer. */
export const SCHEMA_PLAN = z.strictObject({
  v: z.literal(1), numero: entier, envoiId: z.string(), lotSha256: z.string().regex(/^[0-9a-f]{64}$/), type: z.enum(['lot', 'complet']), motif: z.string(),
  classe: z.enum(['J3', 'J4 bis']), genre: z.enum(['conflit-retraits', 'conflit', 'retour']),
  verdicts: z.array(SCHEMA_VERDICT),
  evenements: z.array(z.looseObject({ rang: entier, type: z.string() })),
  correspondance: z.strictObject({ episodes: entier, identifiants: entier, perdus: z.array(entier) }).optional(),
  basculent: z.array(z.string()),
});
export type PlanImport = Omit<z.infer<typeof SCHEMA_PLAN>, 'verdicts' | 'evenements'> & { verdicts: Verdict[]; evenements: Evenement[] };

/** Ce que l'import lit des données de travail (D23, D186) : la projection publique `W` et la présence d'une entité. */
export interface VueDeTravail { W: Lignes; presente(table: Table, cle: string): boolean }
/** Ce que rend le port : `fait` faux, `texte` dit pourquoi ; `attendre` (D226) : rien n'est écrit, le `recuperer` suivant reprend le plan. */
export type ResultatEcrivain = Resultat & { attendre?: true };
/** Le port d'écriture des données de travail (§ 4.6.4, étapes 3 et 5 ; 07v-6b : `ecrivainPython.ts`, sur `tools/importer_publication.py`). */
export interface EcrivainDeTravail { ecrire(plan: PlanImport): ResultatEcrivain; identifiants(plan: PlanImport): ResultatEcrivain }
/** D188 : ce que l'import reçoit de la commande ; `liste` juge la liste des ⚠️ seule ; `registre`, le fichier du registre des identifiants (K8, D228) ; `apres`, appelé après chaque étape, sert aux tests d'arrêt. */
export interface Travail { sortieChaine: string; ecrire: (ligne: string) => void; liste(): void; vue(etat: EtatPublication): VueDeTravail;ecrivain: EcrivainDeTravail; registre: string; apres?: (etape: string) => void }

const NON_LIVRE: Resultat = { fait: false, texte: 'écriture des données de travail non livrée (07v-6)' };
/** L'implémentation du port livrée en 07v-5b : elle refuse tout (RECUP-12) ; depuis 07v-6b, l'écrivain par défaut des tests seulement (D229). */
export const ecrivainNonLivre: EcrivainDeTravail = { ecrire: () => NON_LIVRE, identifiants: () => NON_LIVRE };

/** Ce que rend l'import : importée, ou arrêtée avant d'être notée, avec sa raison (et si son plan est écrit) ; `attendre` (D226) : `recuperer` ne pose rien ; `valeurs` (PR07b-D19) : un conflit ou un impossible, pour son fichier. */
export type Issue = { importee: true } | { importee: false; raison: string; planEcrit: boolean; attendre?: true; valeurs?: EntiteConflit[] };
/** Le résultat du port, aux étapes 3 et 5 (table 2 de 07v-6b, RE1 à RE6) : rien s'il a écrit, sinon l'issue de l'import, « attendre » compris. */
const issueDuPort = (r: ResultatEcrivain): Issue | undefined => (r.fait ? undefined : { importee: false, raison: r.texte, planEcrit: true, ...(r.attendre === true ? { attendre: true as const } : {}) });

/** Un conflit ou un impossible, pour l'alerte : l'entité, sa ligne et ses champs, ou la raison (D185). */
const nommer = (v: Verdict): string => (v.quoi === 'conflit' ? `${v.table} ${v.cle} (${v.ligne}) : ${v.champs.join(', ')}` : (v as { raison: string }).raison);
const aEcrire = (v: Verdict): boolean => (v.quoi === 'importer' && (v.champs.length > 0 || v.marquer)) || v.quoi === 'creer' || v.quoi === 'retirer-lien';
const estIdentifiant = (e: Evenement): boolean => !('guid' in e);
/** Les épisodes qu'un retour fait apparaître ou disparaître, triés. */
function basculent(L: Lignes, A: Lignes): string[] {
  const l = new Set(L.episodes.map((e) => e.guid as string));
  const a = new Set(A.episodes.map((e) => e.guid as string));
  return [...[...a].filter((g) => !l.has(g)), ...[...l].filter((g) => !a.has(g))].sort();
}

/** PR07b-D19 : chaque conflit et chaque impossible, avec pour chaque champ sa valeur dans L (`avant`), A (`publiee`) et W (`venus`), `null` quand la ligne ou le champ manque (un lien retiré, C5d). */
export function valeursDuConflit(j: Jugement, L: Lignes, A: Lignes, W: Lignes): EntiteConflit[] {
  const [deL, deA, deW] = [lecteurDeLignes(L), lecteurDeLignes(A), lecteurDeLignes(W)];
  const lire = (l: Record<string, unknown> | undefined, f: string): ValeurConflit => (l?.[f] ?? null) as ValeurConflit;
  return [...j.conflits, ...j.impossibles].map((v) => {
    const id = { table: v.table, cle: v.cle };
    if (v.quoi !== 'conflit') return { ...id, ligne: v.ligne as 'I1' | 'I2', raison: (v as { raison: string }).raison };
    const [l, a, w] = [deL(v.table, v.cle), deA(v.table, v.cle), deW(v.table, v.cle)];
    return { ...id, ligne: v.ligne, champs: v.champs.map((champ) => ({ champ, avant: lire(l, champ), publiee: lire(a, champ), venus: lire(w, champ) })) };
  });
}

/** Étapes 1 et 2 : le conflit (sauf un retour) et la correspondance (une J4 bis), puis le plan ; ou la raison de l'arrêt, avant toute écriture. */
function planifierImport(ctx: Contexte, travail: Travail, p: PublicationLue, k: Classement, sha: string): PlanImport | { raison: string; valeurs?: EntiteConflit[] } {
  const d = ctx.dossier;
  const genre = k.genre as Genre;
  const L = p.depart.lignes;
  const A = p.arrivee.lignes;
  const evenements = p.corps.type === 'lot' ? p.corps.evenements : [];
  let verdicts: Verdict[] = [];
  if (genre !== 'retour') {
    const { etat } = assemblerEtat(d, ctx.client.source, travail.sortieChaine, travail.ecrire);
    const vue = travail.vue({ ...etat, dejaPublies: new Set([...etat.dejaPublies, ...L.episodes.map((e) => e.guid as string)]) });
    const retireesEnAttente = oeuvresRetireesEnAttente(d, cheminIdentifiants(travail.sortieChaine)); // R-18
    const j = jugerPublication({ genre, depart: L, arrivee: A, evenements, W: vue.W, presente: (t, c) => vue.presente(t, c), retires: etat.retires, retireesEnAttente });
    // R-10 : un conflit (un champ modifié sur venus) et une incohérence (W et la présence se contredisent) ne s'annoncent pas pareil ; R-6 : `assemblerEtat` a pu réécrire ses deux caches (`deja-publies.json`, `retraits-episodes.json`), rien d'autre.
    const arrets = [
      ...(j.conflits.length > 0 ? [`conflit avec les données de travail : ${j.conflits.map(nommer).join(' ; ')}`] : []),
      ...(j.impossibles.length > 0 ? [`incohérence des données de travail : ${j.impossibles.map(nommer).join(' ; ')}`] : []),
    ];
    if (arrets.length > 0) return { raison: arrets.join(' ; '), valeurs: valeursDuConflit(j, L, A, vue.W) };
    verdicts = j.verdicts;
  }
  // D38, D54 : un lot de venus (J4 bis) a sa correspondance, même sans événement (la marque `importee` s'écrit quand même) ; un renvoi complet n'a ni événement ni marque.
  let correspondance: PlanImport['correspondance'];
  if (k.classe === 'J4 bis' && p.corps.type === 'lot') {
    const c = correspondre(d, cheminIdentifiants(travail.sortieChaine), evenements);
    if ('desaccord' in c) return { raison: `journal local et publication de venus en désaccord : ${c.desaccord}` };
    correspondance = c;
  }
  return {
    v: 1, numero: p.numero, envoiId: p.envoiId, lotSha256: sha, type: p.type, motif: p.motif, classe: k.classe as 'J3' | 'J4 bis', genre, verdicts, evenements,
    ...(correspondance === undefined ? {} : { correspondance }), basculent: genre === 'retour' ? basculent(L, A) : [],
  };
}

/** L'import de `p` (§ 4.6.4 ; IM1 à IM11), une J3 ou une J4 bis classée par `k` ; il ne pose ni blocage ni alerte : `recuperer` le fait sur l'issue. */
export function importer(ctx: Contexte, travail: Travail, p: PublicationLue, k: Classement): Issue {
  const d = ctx.dossier;
  const n = p.numero;
  const apres = (etape: string): void => travail.apres?.(etape);
  // D190, R-2 (F4, F17) : l'heure de l'état et des lignes de retraits est celle de la publication (la même à la reprise, D112) ; le site peut ne pas l'avoir (une ligne ancienne) : celle de sa réception, sinon l'heure de la commande. Jugée avant toute écriture : une heure du site qui n'est pas un instant canonique rendrait `retraits-episodes.json` illisible pour toutes les commandes.
  const le = p.emisLe ?? p.recuLe ?? new Date(ctx.horloge()).toISOString();
  if (!SCHEMA_HEURE.safeParse(le).success) throw new ErreurDossier(`publication n° ${n} : ${p.emisLe === null ? 'recuLe' : 'emisLe'} ${le} n’est pas un instant canonique (AAAA-MM-JJThh:mm:ss.sssZ) : à vérifier sur le site ; rien n’est écrit`);
  // T2-2 (F17) : les deux lignes de l'étape 6 ne dépendent que de `p` et de l'horloge : jugées ici, avant le plan et toute écriture des étapes 3 à 5, pour qu'un défaut du site n'arrête pas chaque reprise après des écritures qu'elle refait.
  const juger = <T>(schema: z.ZodType<T>, ligne: unknown, nom: string): T => {
    const r = schema.safeParse(ligne);
    if (!r.success) throw new ErreurDossier(`publication n° ${n} : la ligne de ${nom} ne passerait pas son schéma (${[...new Set(r.error.issues.map((i) => i.path.join('.')))].join(', ')}) : rien n’est écrit ; aucun plan n’a été posé`);
    return r.data;
  };
  const approbation = p.approbation === undefined ? undefined : juger(SCHEMA_LIGNE_APPROBATION, { ...p.approbation, type: p.type, motif: p.motif, envoiId: p.envoiId, decision: 'importee', expireLe: p.approbation.le }, 'approbations.jsonl');
  const publication = juger(SCHEMA_LIGNE_PUBLICATION, {
    numero: n, type: p.type, motif: p.motif, base: p.base, apres: p.apres, envoiId: p.envoiId, ...(p.approbationId === undefined ? {} : { approbationId: p.approbationId }),
    cleId: p.cleId, resultat: 'applique', dureeMs: 0, le: new Date(ctx.horloge()).toISOString(), importee: true,
  }, 'publications.jsonl');
  const sha = lotSha256(p.corps as unknown as CorpsEnvoi);
  const fichier = join(d, 'imports', `${n}.json`);
  let plan: PlanImport;
  // F17 (« SD-Q1 B ») : un retour ne construit pas la vue, et un plan repris non plus : une liste des ⚠️ fausse n'y arrêtait qu'au contrôle final, après des écritures.
  travail.liste();
  // F17-I3 (IM1, IM2, D43) : un plan déjà là se reprend tel quel, s'il est celui de cette publication.
  const deja = existsSync(fichier) ? (lireJson(fichier, SCHEMA_PLAN, `imports/${n}.json`) as PlanImport) : undefined;
  if (deja !== undefined) {
    if (deja.lotSha256 !== sha) throw new ErreurDossier(`imports/${n}.json : le plan d’une autre publication (lotSha256 ${deja.lotSha256.slice(0, 12)}…), pas de celle que le site porte au n° ${n} : le retirer après vérification ; rien n’est écrit`);
    plan = deja;
  } else {
    const r = planifierImport(ctx, travail, p, k, sha); // F17-I2, I4, I5
    if ('raison' in r) return { importee: false, planEcrit: false, ...r };
    mkdirSync(dirname(fichier), { recursive: true });
    ecrireJson(fichier, SCHEMA_PLAN.parse(r));
    plan = r;
    apres('plan');
  }
  // X3 (PR07b-D40) : à la reprise aussi (un arrêt juste après le plan), avant le lancement de l'écrivain.
  effacerConflit(d);
  effacerDefauts(d);
  // Étape 3 (F17-I6, I7) : le port, s'il y a quelque chose à écrire (IM6, IM7).
  if (plan.verdicts.some(aEcrire)) {
    const i = issueDuPort(travail.ecrivain.ecrire(plan));
    if (i !== undefined) return i;
  }
  apres('champs');
  // Étape 4 (IM8, IM8b ; D49, D54). R-13 : l'heure `le` (D190) est celle de l'état et des lignes de retraits ; la ligne de `publications.jsonl` prend celle de la commande.
  if (plan.genre === 'retour') renouvelerApresRetour(d, ctx.client.source, p.depart.lignes, p.arrivee.lignes, n, le);
  else rejouerImport(d, ctx.client.source, { envoiId: p.envoiId, numero: n, le, evenements: plan.evenements, ...(plan.correspondance === undefined ? {} : { correspondance: plan.correspondance }) });
  apres('retraits');
  // Étape 5 (IM9).
  if (plan.evenements.some(estIdentifiant)) {
    const i = issueDuPort(travail.ecrivain.identifiants(plan));
    if (i !== undefined) return i;
  }
  apres('identifiants');
  // Étape 6 (IM10, F17-I10, O-01) : les deux lignes ont été jugées d'abord (T2-2) ; l'export, l'approbation, puis la publication, en dernier.
  mkdirSync(dirname(chemins(d).exportDe(n)), { recursive: true });
  ecrireAtomique(chemins(d).exportDe(n), ecrireExport(p.arrivee.lignes).compresse);
  apres('export');
  if (approbation !== undefined && !lireApprobations(d).some((a) => a.envoiId === p.envoiId && a.decision === 'importee')) ajouterApprobation(d, approbation);
  apres('approbation');
  ajouterPublication(d, publication);
  return { importee: true };
}

/** La racine du dépôt : les chemins par défaut des vignettes et de la référence datée (`cheminsParDefaut`) ; exportée pour `principal.ts` (PR10-D19, F2). */
export const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * R-1, T2-1 (F4) : les bloquants après lesquels une entité manquerait à `W` et à la présence (fichier illisible, sans identifiant ou à l'identifiant hors format, source absente) : elle se lirait « absente », et C4 la créerait.
 * SIG-D8 : `signalements` de même, la liste des créateurs signalés fausse : `W` perdrait tous les ⚠️ sans que rien ne le
 * dise, le contrôle final ne les comparant pas ; l'arrêt nomme le fichier, avant tout plan (F17).
 */
const REGLES_QUI_MANQUENT: ReadonlySet<string> = new Set(['source-manquante', 'lecture', 'sans-id', 'format-identifiant', 'signalements']);
type OuLire = { contenu: string; source: string; communes: readonly string[]; env: Readonly<Record<string, string | undefined>> };
const illisibles = (quoi: readonly string[]): ErreurDossier => new ErreurDossier(`les données de travail ne se lisent pas : ${quoi.join(' ; ')}`);

/** Le mode `--verifier-seulement` est le seul qui n'exige que `--etat`, jamais lu ici : les chemins et les arbitrages se lisent comme le constructeur les lit (F2). */
function optionsDuCorpus(o: OuLire): ReturnType<typeof lireOptions> {
  try {
    return lireOptions(['--contenu', o.contenu, '--source', o.source, ...o.communes, '--verifier-seulement', '--etat', o.contenu], o.env, RACINE);
  } catch (e) {
    // R-16 (F4) : le mode de cette lecture est interne ; l'erreur d'usage, qui le nomme, ne se rend pas telle quelle à l'opérateur.
    /* v8 ignore next */
    if (!(e instanceof ErreurUsage)) throw e; // une panne du disque remonte avec sa pile (F4)
    throw new ErreurDossier(`les données de travail ne se projettent pas : une option est refusée à la lecture interne du corpus : ${e.message}`);
  }
}

/** F17 : la liste des ⚠️ jugée seule, sans construire le corpus, avec l'arrêt de la vue. */
export function listeDuCorpus(o: OuLire): () => void {
  return () => {
    const { creatorFlags } = optionsDuCorpus(o);
    const lu = lireSignalements(creatorFlags);
    if (!lu.ok) throw illisibles(lu.problemes.map((p) => `${creatorFlags} ${p}`));
  };
}

/**
 * La vue réelle des données de travail (D23, D186) : `W` par `construireCatalogue` sur `contenu`, et la présence d'une
 * entité sur le même corpus (les sources et les épisodes indexés, les œuvres et les citations du modèle normalisé, les
 * liens par `liensDe`, les redirections de la source). Un chemin du corpus illisible arrête (F4).
 */
export function vueDuCorpus(o: OuLire):(etat: EtatPublication) => VueDeTravail {
  return (etat) => {
    const opt = optionsDuCorpus(o);
    let arbitrages: ReturnType<typeof arbitragesDe>;
    try {
      arbitrages = arbitragesDe(opt.arbitrages, o.env); // R-3 de 07v-5b : la règle du constructeur, écrite une fois
    } catch (e) {
      // `decisionsDuLot5` ne lève qu'`ErreurDecisionsLot5` (ses lectures sont gardées) ; une autre exception remonte telle quelle (F4).
      /* v8 ignore next */
      if (!(e instanceof ErreurDecisionsLot5)) throw e;
      throw new ErreurDossier(`les données de travail ne se projettent pas : ${e.message}`);
    }
    let corpus = undefined as unknown as Corpus;
    const r = construireCatalogue(opt.contenu, (c) => ((corpus = c), etat), { source: o.source, vignettes: opt.vignettes, reference: opt.reference, creatorFlags: opt.creatorFlags, ...arbitrages });
    // R-1 (F4) : un fichier illisible (`lecture`) manquerait aussi à `W` et à la présence : l'entité se lirait « absente », et C4 la créerait par-dessus celle de l'éditeur.
    const manque = r.bloquants.filter((b) => REGLES_QUI_MANQUENT.has(b.regle));
    if (manque.length > 0) throw illisibles(manque.map((b) => [b.cle, b.message].filter(Boolean).join(' ')));
    const modele = normaliserCommeLesPages(corpus, arbitrages.decisionsLiens).modele;
    const j = nouveauJournal();
    const presentes: Record<Table, ReadonlySet<string>> = {
      sources: new Set(indexer(corpus.sources, 'id', 'sources', j).keys()),
      episodes: new Set(indexer(corpus.episodes, 'guid', 'episodes', j).keys()),
      oeuvres: new Set(modele.oeuvres.keys()),
      citations: new Set(modele.citations.keys()),
      liens: new Set([...modele.oeuvres.values()].flatMap((oe) => liensDe(oe).map((l) => l[CLE.liens] as string))),
      redirections: new Set(Object.keys(corpus.redirections).flatMap((de) => (adresseOeuvre(de)?.source === o.source ? [(adresseOeuvre(de) as { oeuvre: string }).oeuvre] : []))),
    };
    return { W: r.lignes, presente: (t, cle) => presentes[t].has(cle) };
  };
}
