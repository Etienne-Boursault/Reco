/**
 * Les registres de venus (plan PR-07v § 4.2.1 ; `03` § 5 ; `04` § 4 ; PR07v-D8, D36, D45, D46) :
 * `registre/approbations.jsonl` et `registre/publications.jsonl`, leurs schémas fermés et leur
 * écrivain ; la dernière publication confirmée (C de `03` § 10), les numéros connus, l'export d'un
 * numéro ; la projection d'une approbation sur `SCHEMA_APPROBATION` du site.
 *
 * Choix qui peuvent surprendre (PR-07v-2, 18/11) :
 * - les clés communes à l'approbation du site se jugent par `SCHEMA_APPROBATION` lui-même (F2) ;
 *   rien n'est écrit qui ne se relirait pas : chaque ligne passe son schéma avant l'ajout ;
 * - PR07v-D71 : une ligne de décision (`utilisee`, `expiree`) recopie l'approbation, `le` et
 *   `expireLe` compris, et ne change que `decision` : l'expiration se juge toujours sur l'heure de
 *   l'approbation, et la dernière ligne d'un `approbationId` dit où il en est ;
 * - PR07v-D36 : `approbationId` est absent pour une remise, et pour elle seule ; `resultat` est
 *   `applique`, `deja-applique`, le code d'un refus du site, le code d'un défaut que venus a vu dans
 *   la réponse (`arrivee`, `hors-schema`, `hors-table`, `non-json`, `redirection` : PR07v-D85, R-5 de
 *   la revue 1 de 07v-2), ou `abandonnee` (une remise que venus abandonne) ;
 * - PR07v-D83 (revue 1 de 07v-2, R-3) : le type et le motif sont liés, dans les deux registres : un
 *   lot a le motif `publication`, et lui seul ; une approbation n'a jamais le motif `remise` (le
 *   site ignore l'approbation d'une remise) : une ligne fausse ne s'écrit pas, plutôt que de faire
 *   lever la ligne de la publication après que le site a appliqué l'envoi ;
 * - PR07v-D45 : plusieurs lignes peuvent porter un même `envoiId` (un refus, puis la confirmation
 *   de la récupération) : **la dernière fait foi** ; une ligne `importee` confirme comme une autre ;
 * - PR07v-D46 : le corps envoyé porte l'approbation projetée sur les sept clés du site, par
 *   `projeterApprobation` seule : le schéma strict du site refuserait `type`, `decision`…
 *
 * PR-07v-3a (19/11) : `preparation.json` (PR07v-D55, V2-14), au schéma fermé `SCHEMA_PREPARATION`,
 * a `ecrirePreparation` pour seul écrivain ; ses `rangs` sont les nombres de lignes complètes lues
 * de chaque journal d'événements, nuls pour un renvoi complet (`03` § 2.3), et ses `caduques` les
 * rangs des lignes caduques que le lot saute (07v-3b, vides d'ici là). Le type et le motif y sont
 * liés comme dans les registres (D83).
 */
import { z } from 'astro/zod';
import { FORMATS, MOTIFS_COMPLET } from '../lib/catalog/formes.ts';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { POINT, SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import type { Approbation } from '../lib/catalog/schemaEnvoi.ts';
import { ajouterLigne, chemins, ecrireJson, ErreurDossier, lireJson, lireLignes } from './dossier.ts';
import { existsSync, readFileSync } from 'node:fs';

const A = SCHEMA_APPROBATION.shape;
const TYPE = z.enum(['lot', 'complet']);
const MOTIF = z.enum(['publication', ...MOTIFS_COMPLET]);
/** D83 : un lot a le motif `publication`, et lui seul. */
const typeEtMotifLies = (l: { type: string; motif: string }): boolean => (l.type === 'lot') === (l.motif === 'publication');
const LIES = 'motif : publication pour un lot, et pour lui seul';

/** Une ligne d'`approbations.jsonl` (`03` § 5). */
export const SCHEMA_LIGNE_APPROBATION = z.strictObject({
  ...A, type: TYPE, motif: MOTIF, envoiId: A.approbationId, decision: z.enum(['approuvee', 'utilisee', 'expiree', 'importee']), expireLe: A.le,
}).refine(typeEtMotifLies, LIES).refine((l) => l.motif !== 'remise', 'une remise ne porte jamais d’approbation');
/** Une ligne de `publications.jsonl` (`04` § 4, D36). */
export const SCHEMA_LIGNE_PUBLICATION = z.strictObject({
  numero: POINT.shape.numero, type: TYPE, motif: MOTIF, base: POINT, apres: POINT, envoiId: A.approbationId, approbationId: A.approbationId.optional(),
  cleId: z.string().min(1), resultat: z.string().regex(/^[a-z][a-z-]*$/), dureeMs: POINT.shape.numero, le: A.le, importee: z.literal(true).optional(),
}).refine((l) => (l.approbationId === undefined) === (l.motif === 'remise'), 'approbationId absent pour une remise, et pour elle seule').refine(typeEtMotifLies, LIES);
const RANG = POINT.shape.numero;
/** `preparations/<nom>/preparation.json` (§ 4.2.1, D55). */
export const SCHEMA_PREPARATION = z.strictObject({
  v: z.literal(1), source: z.string().regex(FORMATS.source), type: TYPE, motif: MOTIF, depart: POINT, arrivee: POINT, lotSha256: A.lotSha256,
  rangs: z.strictObject({ episodes: RANG, identifiants: RANG }), caduques: z.array(RANG),
}).refine(typeEtMotifLies, LIES).refine((p) => p.type === 'lot' || p.rangs.episodes + p.rangs.identifiants === 0, 'un renvoi complet ne lit aucun événement');
export type Preparation = z.infer<typeof SCHEMA_PREPARATION>;
export type LigneApprobation = z.infer<typeof SCHEMA_LIGNE_APPROBATION>;
export type LignePublication = z.infer<typeof SCHEMA_LIGNE_PUBLICATION>;
export type Point = z.infer<typeof POINT>;

export const lireApprobations = (d: string): LigneApprobation[] => lireLignes(chemins(d).approbations, SCHEMA_LIGNE_APPROBATION);
export const lirePublications = (d: string): LignePublication[] => lireLignes(chemins(d).publications, SCHEMA_LIGNE_PUBLICATION);
/** L'écrivain des deux registres : la ligne passe son schéma, puis s'ajoute. */
export const ajouterApprobation = (d: string, l: LigneApprobation): void => ajouterLigne(chemins(d).approbations, SCHEMA_LIGNE_APPROBATION.parse(l));
export const ajouterPublication = (d: string, l: LignePublication): void => ajouterLigne(chemins(d).publications, SCHEMA_LIGNE_PUBLICATION.parse(l));

/** Le seul écrivain de `preparation.json` : la préparation passe son schéma, puis s'écrit d'un coup. */
export const ecrirePreparation = (d: string, nom: string, p: Preparation): void => ecrireJson(chemins(d).preparation(nom), SCHEMA_PREPARATION.parse(p));
export const lirePreparation = (d: string, nom: string): Preparation => lireJson(chemins(d).preparation(nom), SCHEMA_PREPARATION, `préparation ${nom}, preparation.json`);

export const estConfirmation = (resultat: string): boolean => resultat === 'applique' || resultat === 'deja-applique';

/** La dernière ligne de chaque `envoiId` (D45). */
export function dernieresParEnvoi(pubs: readonly LignePublication[]): Map<string, LignePublication> {
  const m = new Map<string, LignePublication>();
  for (const l of pubs) m.set(l.envoiId, l);
  return m;
}

/** Les publications confirmées : la dernière ligne de chaque envoi, si elle confirme (D45) ; `historique` les liste (PR-07b-7). */
export const confirmees = (pubs: readonly LignePublication[]): LignePublication[] => [...dernieresParEnvoi(pubs).values()].filter((l) => estConfirmation(l.resultat));

/** La ligne de C, la publication confirmée au plus grand numéro, ou rien (son numéro, sa date et son appareil pour `ecran`). */
export const ligneDeC = (pubs: readonly LignePublication[]): LignePublication | undefined =>
  confirmees(pubs).reduce<LignePublication | undefined>((c, l) => (c === undefined || l.numero > c.numero ? l : c), undefined);

/** C : l'arrivée de la publication confirmée au plus grand numéro, ou rien. */
export const derniereConfirmee = (pubs: readonly LignePublication[]): Point | undefined => ligneDeC(pubs)?.apres;

/** Numéro → empreinte de chaque publication confirmée, dans l'ordre du registre. */
export const numerosConnus = (pubs: readonly LignePublication[]): Map<number, string> => new Map(confirmees(pubs).map((l) => [l.numero, l.apres.empreinte]));

/** Les lignes de `exports/<n>.export.gz` ; un export illisible, ou d'une autre `empreinte` que celle attendue, arrête et le nomme (F4). */
export function exportDe(d: string, n: number, empreinte?: string): Lignes {
  if (!existsSync(chemins(d).exportDe(n))) throw new ErreurDossier(`${n}.export.gz absent`);
  const lu = lireExport(readFileSync(chemins(d).exportDe(n)));
  if (lu.lignes === undefined) throw new ErreurDossier(`${n}.export.gz illisible : ${lu.problemes.slice(0, 3).join(' ; ')}`);
  if (empreinte !== undefined && lu.empreinte !== empreinte) throw new ErreurDossier(`${n}.export.gz : d’une autre empreinte que celle du registre`);
  return lu.lignes;
}

/** L'approbation que porte le corps envoyé : la ligne du registre sur les sept clés du site (D46). */
export const projeterApprobation = (l: LigneApprobation): Approbation =>
  ({ approbationId: l.approbationId, le: l.le, methode: l.methode, base: l.base, apres: l.apres, lotSha256: l.lotSha256, resume: l.resume });
