/**
 * La préparation d'une publication (plan PR-07v § 4.3.3 et § 18.0, table PR-0 à PR-9 ; `03` § 2.5,
 * § 4.3, § 5 et § 6 ; PR07v-D12, D41, D56) : `preparer <mode>`, où le mode est `lot`, `premiere`,
 * `migration` ou `retour:<n>`. Elle écrit `preparations/<nC>-<12 hex du lotSha256>/` : ce qu'écrit
 * le constructeur sous `construit/`, et `preparation.json` (`ecrirePreparation`, D55) ; elle rend un
 * résumé JSON, pour l'écran (PR-07b).
 *
 * Choix qui peuvent surprendre (PR-07v-3b, 19/11) :
 * - PR07v-D12 : `reprendre` d'abord, puis `etat` : la base doit être à C (numéro et empreinte
 *   enregistrée), sans `baseEnRetard`, publications permises ; sinon rien n'est préparé (la
 *   vérification décide) : un lot se calcule toujours sur la publication en ligne (`03` § 4.3) ;
 *   un blocage arrête avant toute lecture propre à la préparation ; la reprise d'un envoi en cours,
 *   qui la précède, lit `etat` comme partout (D35 : une lecture est permise sous un blocage) ;
 * - PR07v-D106 : un envoi encore dans `envois/` après la reprise arrête aussi : préparé sur un départ
 *   qu'il va changer, le lot serait périmé dès son approbation ;
 * - sans C, seule une `premiere` se prépare, et sur un site vide : sa base sans ligne d'état, ou au n° 0
 *   avec les deux empreintes du catalogue vide, l'état que pose le démarrage du site (31/12/2026 : ce
 *   second cas, le seul d'un vrai site neuf, était refusé) ;
 * - PR07v-D12, D41 : le lot, la `premiere` et la `migration` passent par `principal` du constructeur,
 *   dans le processus, sur l'état assemblé et les événements en attente écrits dans un provisoire
 *   (`etat.json`, `evenements.json`), `--sortie` sur son sous-dossier vide `construit/` ; le rapport,
 *   bloquants compris, vient par `rapporter`, jamais par la console ; `--mesure` est `<c>,<d>`
 *   d'`etat.limites.mesure`, absente si elle est nulle ou mal formée ;
 * - PR07v-D15, D56 : un retour se calcule par `calculerComplet` sur les lignes de
 *   `exports/<n>.export.gz` (`exportDe`, jugé par son empreinte), base C, arrivée au plus grand
 *   numéro connu plus un (`03` § 2.5) ; ses fichiers s'écrivent par `ecrireSortie`, l'écriture du
 *   constructeur (provisoires, renommages, provisoires effacés sur un échec), après les plafonds
 *   (PR07v-D113 : la forme de ses lignes, jugée par `lireExport`, se rejuge en entier par
 *   `problemesDuCorpsRecu` à l'écriture de l'envoi, avant le marquage) ;
 * - PR07v-D110 : `preparation.json` s'écrit **dans le provisoire**, puis le provisoire est renommé :
 *   une préparation n'existe que complète. Le provisoire (`.provisoire-<aléa>`) est toujours effacé.
 *
 * Revue 1 de 07v-3b (19/11, plan § 18.8) :
 * - PR07v-D116 (R-1) : ce qu'un retour fait revenir n'a qu'une règle, `renouvelerApresRetour`,
 *   jouée ici en essai (rien n'est écrit) : le résumé dit les retraits renouvelés et les
 *   rétablissements qui deviendront caducs (`renouvellement`), calculés sur le journal du moment, que
 *   la confirmation recalcule ; `reapparitions` ne dit que les œuvres ;
 * - PR07v-D118 (R-4, R-7) : un arrêt nommé du dossier pendant la préparation (`ErreurDossier` : un
 *   export absent ou faux, un journal impossible, un dossier d'une autre préparation ou sans export)
 *   rend le refus en JSON, code 1, comme les autres refus ;
 * - PR07v-D119 (R-5) : un refus du constructeur sans rapport garde son code (2 usage ou
 *   configuration, 3 vecteurs en écart), que `principal` rend ;
 * - PR07v-D120 (R-6) : un dossier de même nom n'est rendu que si son `preparation.json` dit
 *   exactement la même préparation (type, motif, départ, arrivée, source, `lotSha256`, rangs,
 *   caduques) et son export les mêmes octets (jamais `rapport.json`, qui porte des durées, D41) ;
 *   sinon arrêt. Le résumé rendu est alors celui du dossier gardé, son `rapport.json` compris ;
 * - PR07v-D121 (R-17) : `retour:<C>` est refusé : un retour revient à une publication antérieure ;
 * - R-13 : une mesure mal formée laisse une ligne au journal, en attendant l'alerte de 07v-4b.
 *
 * PR10-D17, D19 (24/11/2026) : avant que la préparation existe, chaque vignette désignée par son arrivée
 * (`construit/export.gz`) est copiée au magasin de venus (`magasinVignettes.ts`) depuis le dossier des vignettes
 * du constructeur (`vignettes` du contexte, D19) ; celles qui n'ont pu l'être (fichier absent, d'un autre SHA-256,
 * pas une image) sont nommées dans le résumé (`vignettesManquantes`). Seule une lecture du magasin en échec arrête sans préparation (F4) ; un fichier source illisible est listé dans `vignettesManquantes`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { EMPREINTE_VIDE } from '../lib/catalog/empreinte.ts';
import { lotSha256 } from '../lib/catalog/evenements.ts';
import { ecrireExport, lireExport } from '../lib/catalog/exportComplet.ts';
import { calculerComplet, controlerTaille, reapparitions } from '../lib/catalog/lot.ts';
import type { CorpsComplet } from '../lib/catalog/lot.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX, limitesAppliquees } from '../lib/catalog/plafonds.ts';
import type { Tailles } from '../lib/catalog/plafonds.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { vignettesDesignees } from '../lib/catalog/vignettesPublication.ts';
import { ecrireSortie, principal as construire } from '../../scripts/construire-publication.ts';
import type { Dependances } from '../../scripts/construire-publication.ts';
import { blocagePresent, chemins, ErreurDossier, lireJson } from './dossier.ts';
import { enCours, reprendre } from './envoi.ts';
import type { Contexte } from './envoi.ts';
import { assemblerEtat } from './etatDeTravail.ts';
import { remplir } from './magasinVignettes.ts';
import { derniereConfirmee, ecrirePreparation, exportDe, lirePreparation, lirePublications, numerosConnus } from './registres.ts';
import type { Point, Preparation } from './registres.ts';
import type { EtatLu } from './reponses.ts';
import { cheminIdentifiants, evenementsEnAttente, renouvelerApresRetour } from './retraits.ts';
import type { Caduque, LigneEpisode } from './retraits.ts';

/**
 * `communes` : des options du constructeur en plus (le corpus de test) ; `constructeur` : ses écritures et son rejeu des vecteurs, injectés par les tests ;
 * `vignettes` : le dossier des vignettes que lit le constructeur (PR10-D19), d'où se remplit le magasin.
 */
export interface ContextePreparer extends Contexte {
  contenu: string; sortieChaine: string; env: Readonly<Record<string, string | undefined>>; ecrire: (ligne: string) => void;
  communes: readonly string[]; constructeur?: Pick<Dependances, 'renommer' | 'ecrireFichier' | 'rejouer'>;
  vignettes: string;
}
/** `texte` : le résumé JSON, ou `{ refus, bloquants? }` ; `code` : celui du constructeur qui refuse sans rapport (D119). */
export interface Preparee { fait: boolean; texte: string; code?: number }
type Attente = ReturnType<typeof evenementsEnAttente>;
interface Construit { type: 'lot' | 'complet'; motif: string; att: Attente; rapport: Record<string, unknown>; reapparitions: unknown[]; renouvellement: string[] }

const AUCUNE: Attente = { evenements: [], rangs: { episodes: 0, identifiants: 0 }, caduques: [] };
const PLAFONDS = { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX };
const refus = (texte: string, plus: Record<string, unknown> = {}, code?: number): Preparee =>
  ({ fait: false, texte: JSON.stringify({ refus: `${texte} : rien n’est préparé`, ...plus }), ...(code === undefined ? {} : { code }) });
const bloque = (code: number, bloquants: unknown[]): Preparee => refus(`le constructeur refuse (code ${code}) : ${bloquants.length} bloquant(s)`, { bloquants });

/** Une base jamais publiée : sans ligne d'état, ou celle que les migrations du site posent, au n° 0 et vide (PR04-D7). */
const baseVide = (b: EtatLu['base']): boolean => (b.statut === 'erreur'
  ? b.motif === 'sans-ligne-d-etat'
  : b.numero === 0 && b.empreinteEnregistree === EMPREINTE_VIDE && b.empreinteRecalculee === EMPREINTE_VIDE);

/** Pourquoi `etat` ne laisse pas préparer sur C (PR-3, PR-4), ou rien. */
function pourquoiPas(e: EtatLu, c: Point | undefined): string | undefined {
  const b = e.base;
  if (c === undefined) {
    if (!baseVide(b)) return 'le site n’est pas vide';
  } else if (b.statut !== 'lue') return `la base du site est en erreur (${b.motif})`;
  else if (b.numero !== c.numero || b.empreinteEnregistree !== c.empreinte) return `le site est au n° ${b.numero}, pas à la publication confirmée n° ${c.numero}`;
  if (e.baseEnRetard === true) return 'la base du site est en retard';
  return e.publicationsPermises ? undefined : 'le site refuse les publications';
}

/** Lot, `premiere`, `migration` : le constructeur écrit sous `construit/` (D12), son rapport rendu par `rapporter` (D41). */
function parLeConstructeur(ctx: ContextePreparer, mode: string, c: Point | undefined, m: Tailles | undefined, provisoire: string): Construit | Preparee {
  const att = mode === 'lot' ? evenementsEnAttente(ctx.dossier, cheminIdentifiants(ctx.sortieChaine)) : AUCUNE;
  const depuis = (p: Point): string[] => ['--depuis', chemins(ctx.dossier).exportDe(p.numero), '--numero', String(p.numero), '--etat', join(provisoire, 'etat.json'), '--empreinte-depart', p.empreinte];
  if (c !== undefined) {
    writeFileSync(join(provisoire, 'etat.json'), assemblerEtat(ctx.dossier, ctx.client.source, ctx.sortieChaine, ctx.ecrire).texte);
    writeFileSync(join(provisoire, 'evenements.json'), canonique(att.evenements));
  }
  const args = c === undefined ? ['--complet', 'premiere', '--amorcage'] : mode === 'migration' ? ['--complet', 'migration', ...depuis(c)] : [...depuis(c), '--evenements', join(provisoire, 'evenements.json')];
  let rapport: Record<string, unknown> | undefined;
  const code = construire(
    ['--contenu', ctx.contenu, '--source', ctx.client.source, ...ctx.communes, '--sortie', join(provisoire, 'construit'), ...args, ...(m === undefined ? [] : ['--mesure', `${m.compresse},${m.decompresse}`])],
    { env: ctx.env, rapporter: (r) => void (rapport = r), ...ctx.constructeur },
  );
  if (code !== 0) return rapport === undefined ? refus(`le constructeur refuse (code ${code}), sans rapport : son message est au journal d’erreurs`, {}, code) : bloque(code, rapport.bloquants as unknown[]);
  return { type: mode === 'lot' ? 'lot' : 'complet', motif: mode === 'lot' ? 'publication' : mode, att, rapport: rapport as Record<string, unknown>, reapparitions: [], renouvellement: [] };
}

/** D116 : ce que la confirmation du retour n° `n` écrirait aujourd'hui, dit pour l'écran (et pour la vue, `vuePreparation`). */
export const dire = (n: number) => (l: LigneEpisode): string => (l.type === 'caduque'
  ? `rétablissement de ${l.guid} en attente (rang ${l.rang}) : sans objet après le retour n° ${n}, il ne sera pas envoyé (ligne caduque écrite à sa confirmation)`
  : `épisode ${l.guid} retiré que le retour n° ${n} fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)`);

/** Un rétablissement que le lot saute (D111), dit pour l'écran (et pour la vue, `vuePreparation`). */
export const direCaduque = (k: Caduque): string => `rétablissement de ${k.guid} sans objet depuis le retour n° ${k.retour}`;

/** `retour:<n>` (D15, D56) : `calculerComplet` sur l'export de `n`, base C, l'arrivée à C + 1 ; écrit par `ecrireSortie`. */
function parLeRetour(ctx: ContextePreparer, c: Point, n: number, m: Tailles | undefined, provisoire: string): Construit | Preparee {
  if (n === c.numero) return refus(`le n° ${n} est la publication en ligne : un retour revient à une publication antérieure`);
  const empreinte = numerosConnus(lirePublications(ctx.dossier)).get(n);
  if (empreinte === undefined) return refus(`le n° ${n} n’est pas une publication connue de venus`);
  const lignes = exportDe(ctx.dossier, n, empreinte);
  // C est le plus grand numéro confirmé (`derniereConfirmee`) : l'arrivée passe toujours la base, `calculerComplet` ne rend pas de bloquant ici.
  const numero = c.numero + 1;
  const corps = calculerComplet({ motif: 'retour', arrivee: lignes, base: c, numero, source: ctx.client.source }).corps as CorpsComplet;
  // D113 : les plafonds seuls ; la forme des lignes, déjà jugée par `lireExport`, se rejuge en entier à l'écriture de l'envoi (EV0).
  const taille = controlerTaille(corps, limitesAppliquees(m), PLAFONDS);
  if (taille.bloquants.length > 0) return bloque(1, taille.bloquants);
  // D116 (R-1) : la règle de la confirmation, en essai ; une ligne impossible ou coupée arrête déjà ici.
  const depart = exportDe(ctx.dossier, c.numero, c.empreinte);
  const renouvellement = renouvelerApresRetour(ctx.dossier, ctx.client.source, depart, lignes, numero, new Date(ctx.horloge()).toISOString(), { essai: true }).map(dire(numero));
  const reapp = reapparitions(lignes);
  const ex = ecrireExport(lignes);
  const rapport = {
    v: 1, mode: 'retour', source: ctx.client.source, base: corps.base, apres: corps.apres, motif: 'retour', reapparitions: reapp,
    tailles: { export: ex.tailles, envoi: { brut: taille.octets.length, compresse: taille.compresse.length } }, limites: limitesAppliquees(m), bloquants: [],
    ecrits: ['export.gz', 'complet.json', 'complet.lotSha256', 'rapport.json'],
  };
  ecrireSortie(join(provisoire, 'construit'), [
    ['export.gz', ex.compresse], ['complet.json', taille.octets], ['complet.lotSha256', `${lotSha256(corps)}\n`], ['rapport.json', `${JSON.stringify(rapport, null, 2)}\n`],
  ], ctx.constructeur ?? {});
  return { type: 'complet', motif: 'retour', att: AUCUNE, rapport, reapparitions: reapp, renouvellement };
}

/** `preparation.json` dans le provisoire, puis le provisoire renommé, ou le dossier de même nom rendu, ou l'arrêt (PR-7 à PR-9, D110, D120). */
function nommer(ctx: ContextePreparer, provisoire: string, x: Construit): Preparee {
  const construit = join(provisoire, 'construit');
  const corps = JSON.parse(readFileSync(join(construit, `${x.type}.json`), 'utf8')) as { base: Point; apres: Point };
  const lot = readFileSync(join(construit, `${x.type}.lotSha256`), 'utf8').trim();
  const nom = `${corps.base.numero}-${lot.slice(0, 12)}`;
  // D17 : le magasin se remplit avant que la préparation existe ; il n'efface rien, une préparation refusée ensuite n'y laisse que des copies justes.
  const designees = vignettesDesignees((lireExport(readFileSync(join(construit, 'export.gz'))).lignes as Lignes).episodes);
  const vignettesManquantes = remplir(ctx.dossier, ctx.vignettes, designees);
  const neuve: Preparation = {
    v: 1, source: ctx.client.source, type: x.type, motif: x.motif as 'publication', depart: corps.base, arrivee: corps.apres, lotSha256: lot,
    rangs: x.att.rangs, caduques: x.att.caduques.map((k) => k.rang),
  };
  ecrirePreparation(ctx.dossier, basename(provisoire), neuve);
  const final = join(ctx.dossier, 'preparations', nom);
  const exportSha = (d: string): string => createHash('sha256').update(readFileSync(join(d, 'construit', 'export.gz'))).digest('hex');
  let rapport = x.rapport;
  if (!existsSync(final)) renameSync(provisoire, final);
  else {
    // D120 (R-6, R-7) : rendu seulement s'il dit la même préparation, à l'octet de son export ; le résumé est alors le sien.
    const deja = `preparations/${nom} : déjà là`;
    const gardee = lirePreparation(ctx.dossier, nom);
    if (!existsSync(join(final, 'construit', 'export.gz'))) throw new ErreurDossier(`${deja}, sans construit/export.gz : à retirer à la main s’il n’est pas approuvé`);
    const ecarts = [...(Object.keys(neuve) as (keyof Preparation)[]).filter((k) => canonique(gardee[k]) !== canonique(neuve[k])), ...(exportSha(final) === exportSha(provisoire) ? [] : ['export.gz'])];
    if (ecarts.length > 0) throw new ErreurDossier(`${deja}, d’une autre préparation (${ecarts.join(', ')}) : à retirer à la main s’il n’est pas approuvé`);
    rapport = lireJson(join(final, 'construit', 'rapport.json'), z.record(z.string(), z.unknown()), `${deja}, rapport.json`);
  }
  return {
    fait: true,
    texte: JSON.stringify({
      preparation: nom, type: x.type, motif: x.motif, depart: corps.base, arrivee: corps.apres, lotSha256: lot, evenements: x.att.evenements,
      caduques: x.att.caduques.map(direCaduque), reapparitions: x.reapparitions,
      renouvellement: x.renouvellement, vignettesManquantes, rapport,
    }),
  };
}

/** PR-07b-5b, T1-4 (F2) : ce qui empêche de préparer, la règle de `preparer` et de l'étape O15 de l'écran : un envoi d'abord, puis un blocage. */
export const obstacleAPreparer = (a: { blocages: readonly string[]; envoiEnCours: boolean }): 'envoi' | 'blocage' | undefined => (a.envoiEnCours ? 'envoi' : a.blocages.length > 0 ? 'blocage' : undefined);

/** `preparer <mode>` : la table PR-0 à PR-9 du § 18.0. */
export async function preparer(ctx: ContextePreparer, mode: string): Promise<Preparee> {
  await reprendre(ctx);
  const envoi = enCours(ctx.dossier)[0];
  const blocages = blocagePresent(ctx.dossier);
  const obstacle = obstacleAPreparer({ blocages, envoiEnCours: envoi !== undefined });
  if (obstacle === 'envoi') return refus(`l’envoi ${envoi} n’est pas terminé (D9)`);
  if (obstacle === 'blocage') return refus(`sous ${blocages.join(', ')}`);
  const c = derniereConfirmee(lirePublications(ctx.dossier));
  if ((mode === 'premiere') !== (c === undefined)) {
    return refus(c === undefined ? 'aucune publication confirmée : seule une premiere se prépare' : `une premiere ne se prépare que sans publication confirmée (C : n° ${c.numero})`);
  }
  const lu = await ctx.client.etat();
  if (lu.conduite !== 'confirmer') return refus(`etat sans réponse utile (${lu.conduite} ${lu.code})`);
  const pas = pourquoiPas(lu.valeur, c);
  if (pas !== undefined) return refus(`${pas} (la vérification décide)`);
  const { mesure, mesureMalFormee } = lu.valeur.limites;
  // R-13 : une trace, en attendant l'alerte du § 4.4.4 (07v-4b).
  if (mesureMalFormee) ctx.ecrire('[publieur] etat.limites.mesure mal formée : préparé sans --mesure, aux plafonds par défaut');
  const m = mesure === null || mesureMalFormee ? undefined : mesure;
  const provisoire = join(ctx.dossier, 'preparations', `.provisoire-${randomBytes(6).toString('hex')}`);
  try {
    mkdirSync(provisoire, { recursive: true });
    const x = mode.startsWith('retour:') ? parLeRetour(ctx, c as Point, Number(mode.slice(7)), m, provisoire) : parLeConstructeur(ctx, mode, c, m, provisoire);
    return 'fait' in x ? x : nommer(ctx, provisoire, x);
  } catch (e) {
    // D118 (R-4, R-7) : un arrêt nommé du dossier, rendu comme les autres refus (F8) ; toute autre erreur remonte (F4).
    // Il demande une main : il reste aussi au journal d'erreurs (T2-4 de la revue 2 de 07v-3b, F4).
    if (e instanceof ErreurDossier) {
      ctx.ecrire(`[publieur] preparer : ${e.message}`);
      return refus(e.message);
    }
    throw e;
  } finally {
    rmSync(provisoire, { recursive: true, force: true });
  }
}
