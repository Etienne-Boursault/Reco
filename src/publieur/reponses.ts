/**
 * Ce que le publieur fait de chaque réponse du site (plan PR-07v § 4.1 ; annexe
 * `publication-site.md` § 1 et § 7 ; PR07v-D10, D33, D34) : une conduite, et une seule, selon
 * l'action (un envoi ou une lecture), le code et, pour le seul 409 `modele` d'un envoi, le modèle
 * que la réponse porte. La table est fermée : un code absent, un statut sans JSON ou un corps hors
 * schéma est un **défaut**. Les réponses sont des entrées hostiles (F5) : chacune passe son schéma.
 *
 * Choix qui peuvent surprendre (PR-07v-1, 18/11) :
 * - PR07v-D10 : la table est une liste de lignes, une par conduite, et non un objet par code : son
 *   test de totalité (REP-1) voit un code oublié comme un code rangé deux fois ; il la confronte à
 *   `CODES_REFUS` du site, que seul le test importe (F2) ;
 * - PR07v-D33 : 409 `modele` d'un envoi : la réponse au `MODELE` du code de venus et le corps d'un
 *   autre, **abandonner** (un lot recalculé) ; la réponse d'un autre modèle, **reessayer** (venus pas
 *   encore à jour, `03` § 4.5) ; la réponse au modèle du corps, impossible, **défaut** ;
 * - PR07v-D34 : tout échec réseau d'un envoi est **relire puis renvoyer** (le corps est peut-être
 *   parti) ; d'une lecture, **reessayer**, cause `injoignable` ;
 * - un 200 d'un envoi ne confirme que s'il dit l'arrivée de l'envoi, numéro et empreinte (F8) ;
 * - le statut HTTP d'un refus n'est pas rejugé : le code le dit, et recopier la table des statuts
 *   du site ferait deux règles (F2) ;
 * - la cause d'un défaut est `configuration` pour 400 `source` (venus réglée sur une autre source,
 *   PR07-D131, V1-18) et pour une redirection, `defaut` sinon ; celle d'un 401 `fenetre`, `horloge` ;
 * - revue 1 de 07v-1 (18/11) : une redirection (3xx) est un défaut, jamais suivie (R-2) ; un corps
 *   qui n'est pas du JSON se dit `non-json` (R-8), et en 502, 503 ou 504, la panne passagère de
 *   l'hébergeur, il se range comme un échec réseau (PR07v-D66) ; un défaut garde `limite` et
 *   `detail`, et `texteDuDefaut` dit le remède de son code (R-3, PR07-D81) ;
 * - PR-07c (24/11/2026, plan § 3.1, E7) : le remède de `cle-inconnue` dit « cet appareil », car le poste le lit aussi (F8).
 *
 * PR-10 (24/11/2026, PR10-D13, D15, D18) :
 * - D18 : un 409 `vignettes-absentes` d'un envoi est la conduite **deposer**, avec `nombre` et `absentes` (un défaut alerterait
 *   à chaque refus, que venus répare seul) ; sans liste, ou avec une liste vide ou plus longue que `nombre`, c'est un défaut ;
 *   une lecture le range en défaut ; `vignette-ambigue` est un défaut partout ;
 * - D18 : la `Demande` `vignette` a sa colonne `depot` : `deposee` et `deja-deposee` confirment si le 200 passe `RESULTAT_DEPOT`
 *   au SHA-256 demandé (sinon défaut `sha256-autre`) ; les codes de `DEUX_FAMILLES` se réessaient ; un dépôt est idempotent, son
 *   échec réseau se réessaie aussi ;
 * - D15 : `REFUS` admet `nombre` et `absentes` sans les exiger (un site d'avant PR-10 se lit) ; § 5.2 : chaque absente a un nom
 *   au format de D1 et un SHA-256 de 64 hexadécimaux, `ABSENTES_MAX` au plus, sinon hors table : le nom ne touche jamais le disque.
 * - D15 et D12 (tranche 7) : `SCHEMA_ETAT` admet `vignettesAbsentes` absent, `null` ou `{ nombre, absentes }`, la liste sous la
 *   même règle `ABSENTES` que le refus (F2) ; hors de cette forme, l'`etat` entier est hors schéma.
 *
 * PR-LISTES (31/12/2026) : la `Demande` `listes` est un dépôt comme `vignette` (colonne `depot`, `RESULTAT_DEPOT` au SHA-256
 * demandé) ; L-10 : `SCHEMA_ETAT` admet `listes` absent, `null` ou un SHA-256.
 */
import { z } from 'astro/zod';
import { ABSENTES_MAX } from '../lib/catalog/plafonds.ts';
import { MODELE, POINT } from '../lib/catalog/schemaEnvoi.ts';
import { FORMAT_NOM_VIGNETTE } from '../lib/catalog/vignettesPublication.ts';

export type Point = z.infer<typeof POINT>;
export type Demande = { action: 'etat' | 'journal' | 'export' } | { action: 'lot' | 'complet'; apres: Point; modele: number } | { action: 'vignette' | 'listes'; sha256: string };
/** Une vignette que le site n'a pas, ou abîmée (PR10-D6) : son nom ne sert qu'au texte, son SHA-256 au magasin. */
export interface Absente { nom: string; sha256: string }
export type Issue<T = unknown> =
  | { conduite: 'confirmer'; valeur: T }
  | { conduite: 'reessayer'; code: string; cause: string }
  | { conduite: 'relire-puis-renvoyer'; code: string }
  | { conduite: 'abandonner'; code: string; aDepasser?: number }
  | { conduite: 'deposer'; code: 'vignettes-absentes'; nombre: number; absentes: Absente[] }
  | { conduite: 'defaut'; code: string; cause: string; limite?: number; detail?: string[] };
type Conduite = Issue['conduite'];
export type IssueDefaut = Extract<Issue, { conduite: 'defaut' }>;

const DEUX_FAMILLES = ['rythme', 'base', 'publications-refusees', 'configuration', 'vecteurs', 'temoin', 'interne', 'fenetre', 'inconnue'];
const ABANDON = ['depart', 'approbation-perimee', 'approbation-expiree', 'base-en-retard'];
const QUATRE_CENTS = [
  'enveloppe-illisible', 'enveloppe-non-canonique', 'enveloppe-profonde', 'enveloppe-schema', 'formats', 'longueur', 'sha256', 'gzip', 'corps-non-canonique',
  'profondeur', 'schema', 'corps-forme', 'desaccord', 'evenements-interdits', 'evenements', 'cle-lien', 'ligne', 'resume', 'source',
];
const DEFAUT_DES_DEUX = [...QUATRE_CENTS, 'cle-inconnue', 'sceau', 'remise-refusee', 'methode', 'longueur-requise', 'ecart', 'regles', 'envoi-en-conflit', 'trop-gros'];
const VIGNETTES = ['depot-refuse', 'image-type', 'dossier-plein', 'vignette-ambigue'];
const DEPOT = ['deposee', 'deja-deposee'];
/** Ce qu'une lecture et un dépôt rangent en défaut, hors de leurs résultats (D18). */
const AUTRES = [...DEFAUT_DES_DEUX, ...ABANDON, ...VIGNETTES, 'vignettes-absentes', 'modele', 'commit-incertain'];

/** La table du § 4.1 : chaque code, pour un envoi, une lecture et un dépôt (D18) ; `modele` d'un envoi suit D33. */
export const LIGNES: readonly { conduite: Conduite; envoi: readonly string[]; lecture: readonly string[]; depot: readonly string[] }[] = [
  { conduite: 'confirmer', envoi: ['applique', 'deja-applique'], lecture: [], depot: DEPOT },
  { conduite: 'reessayer', envoi: DEUX_FAMILLES, lecture: [...DEUX_FAMILLES, 'rien-a-servir'], depot: DEUX_FAMILLES },
  { conduite: 'relire-puis-renvoyer', envoi: ['commit-incertain'], lecture: [], depot: [] },
  { conduite: 'abandonner', envoi: ABANDON, lecture: [], depot: [] },
  { conduite: 'deposer', envoi: ['vignettes-absentes'], lecture: [], depot: [] },
  {
    conduite: 'defaut', envoi: [...DEFAUT_DES_DEUX, ...VIGNETTES, 'rien-a-servir', ...DEPOT], lecture: [...AUTRES, 'applique', 'deja-applique', ...DEPOT],
    depot: [...AUTRES, 'rien-a-servir', 'applique', 'deja-applique'],
  },
];

const entier = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
/** § 5.2 : la liste d'absentes que rend le site, contrainte avant d'atteindre le magasin de venus. */
const ABSENTES = z.array(z.strictObject({ nom: z.string().regex(FORMAT_NOM_VIGNETTE), sha256: hex })).max(ABSENTES_MAX);
const REFUS = z.strictObject({
  erreur: z.string(), message: z.string(), detail: z.array(z.string()).optional(), limite: entier.optional(), modele: entier.optional(), etat: POINT.optional(), aDepasser: entier.optional(),
  nombre: entier.optional(), absentes: ABSENTES.optional(),
});
const RESULTAT = z.discriminatedUnion('resultat', [
  z.strictObject({ resultat: z.literal('applique'), numero: entier, empreinte: hex, copie: z.enum(['ecrite', 'echec', 'inchangee']), instantane: z.enum(['servi', 'refuse']) }),
  z.strictObject({ resultat: z.literal('deja-applique'), numero: entier, empreinte: hex, copie: z.enum(['inchangee', 'ecrite', 'echec']) }),
]);
/** Le 200 d'un dépôt (PR10-D18) : son `sha256` doit être celui demandé. */
export const RESULTAT_DEPOT = z.strictObject({ resultat: z.enum(['deposee', 'deja-deposee']), sha256: hex });
const tailles = z.strictObject({ compresse: entier, decompresse: entier });
/** La réponse d'`etat` (annexe § 7), stricte à chaque niveau : un champ inconnu, retiré ou d'un autre type est un défaut (REP-2). */
export const SCHEMA_ETAT = z.strictObject({
  v: z.literal(1), source: z.string(), modele: entier, catalogueFerme: z.boolean(), publicationsPermises: z.boolean(), aDepasser: entier, baseEnRetard: z.boolean().nullable(),
  base: z.discriminatedUnion('statut', [
    z.strictObject({ statut: z.literal('lue'), numero: entier, empreinteEnregistree: hex, empreinteRecalculee: hex.nullable(), modele: entier, publieLe: z.string(), paquetMax: entier.nullable() }),
    z.strictObject({ statut: z.literal('erreur'), motif: z.string() }),
  ]),
  colonnesEnDesaccord: z.strictObject({ nombre: entier, exemples: z.array(z.strictObject({ table: z.string(), cle: z.string(), colonne: z.string() })) }).nullable(),
  instantane: z.strictObject({ numero: entier, empreinte: hex, origine: z.enum(['base', 'copie']), publieLe: z.string().nullable() }).nullable(),
  copie: z.union([z.strictObject({ classe: z.enum(['absente', 'illisible']) }), z.strictObject({ classe: z.literal('lue'), numero: entier, empreinte: hex })]),
  temoin: z.union([z.strictObject({ classe: z.enum(['absent', 'illisible']) }), z.strictObject({ classe: z.literal('lu'), numero: entier, empreinte: hex, envoiId: z.string() })]),
  service: z.strictObject({ etat: z.enum(['ok', 'degrade', 'vide']), causes: z.array(z.strictObject({ cause: z.string(), motif: z.string() })) }),
  limites: z.strictObject({ ...tailles.shape, mesure: tailles.nullable(), mesureMalFormee: z.boolean() }),
  buildId: z.string(), buildIdVide: z.boolean(),
  // PR10-D15 : facultatif tant qu'un site d'avant PR-10 peut répondre ; obligatoire dans la PR de ménage.
  vignettesAbsentes: z.strictObject({ nombre: entier, absentes: ABSENTES }).nullable().optional(),
  // PR-LISTES L-10 : facultatif pour la même raison (un site d'avant PR-LISTES).
  listes: hex.nullable().optional(),
});
/** La réponse de `journal` (annexe § 7) ; `contenu` est le corps compressé, en base64. */
export const SCHEMA_JOURNAL = z.strictObject({
  v: z.literal(1), suite: z.boolean(),
  publications: z.array(z.strictObject({
    numero: entier, type: z.enum(['lot', 'complet']), motif: z.string(), base: POINT, apres: POINT, cleId: z.string(), envoiId: z.string(), approbationId: z.string().optional(),
    emisLe: z.string().nullable(), recuLe: z.string().nullable(), ajouts: entier, modifications: entier, retraits: entier, contenu: z.string(),
  })),
});
export type EtatLu = z.infer<typeof SCHEMA_ETAT>;
export type JournalLu = z.infer<typeof SCHEMA_JOURNAL>;
export type ResultatLu = z.infer<typeof RESULTAT>;
export type ResultatDepot = z.infer<typeof RESULTAT_DEPOT>;

const defaut = (code: string, cause = 'defaut'): Issue<never> => ({ conduite: 'defaut', code, cause });
const estEnvoi = (d: Demande): d is Extract<Demande, { apres: Point }> => d.action === 'lot' || d.action === 'complet';
const colonneDe = (d: Demande): 'envoi' | 'lecture' | 'depot' => (estEnvoi(d) ? 'envoi' : 'sha256' in d ? 'depot' : 'lecture');

/** La conduite d'un 200 : le corps passe son schéma, un envoi dit son arrivée, un dépôt le SHA-256 demandé. */
function servie(d: Demande, json: unknown): Issue {
  const schema = estEnvoi(d) ? RESULTAT : 'sha256' in d ? RESULTAT_DEPOT : d.action === 'etat' ? SCHEMA_ETAT : SCHEMA_JOURNAL;
  const r = schema.safeParse(json);
  if (!r.success) return defaut('hors-schema');
  if (estEnvoi(d) && 'numero' in r.data && (r.data.numero !== d.apres.numero || r.data.empreinte !== d.apres.empreinte)) return defaut('arrivee');
  if ('sha256' in d && 'sha256' in r.data && r.data.sha256 !== d.sha256) return defaut('sha256-autre');
  return { conduite: 'confirmer', valeur: r.data };
}

/** La conduite d'une réponse de statut `statut` et de corps JSON `json` (`undefined` s'il n'en est pas), § 4.1. */
export function conduiteDe(d: Demande, statut: number, json: unknown): Issue {
  if (statut >= 300 && statut < 400) return defaut('redirection', 'configuration');
  if (json === undefined && [502, 503, 504].includes(statut)) return estEnvoi(d) ? { conduite: 'relire-puis-renvoyer', code: 'non-json' } : { conduite: 'reessayer', code: 'non-json', cause: 'injoignable' };
  if (json === undefined) return defaut('non-json');
  if (statut === 200) return servie(d, json);
  const r = REFUS.safeParse(json);
  if (!r.success) return defaut('hors-table');
  const { erreur: code, modele, aDepasser, limite, detail, nombre, absentes } = r.data;
  if (estEnvoi(d) && code === 'modele') {
    if (modele === undefined) return defaut(code);
    if (modele !== MODELE) return { conduite: 'reessayer', code, cause: 'modele' };
    return modele === d.modele ? defaut(code) : { conduite: 'abandonner', code };
  }
  const ligne = LIGNES.find((l) => l[colonneDe(d)].includes(code) && l.conduite !== 'confirmer');
  switch (ligne?.conduite) {
    case 'reessayer':
      return { conduite: 'reessayer', code, cause: code === 'fenetre' ? 'horloge' : code };
    case 'relire-puis-renvoyer':
      return { conduite: 'relire-puis-renvoyer', code };
    case 'abandonner':
      return aDepasser === undefined ? { conduite: 'abandonner', code } : { conduite: 'abandonner', code, aDepasser };
    case 'deposer': // une liste vide, ou plus longue que le nombre, ne dit rien à déposer
      return nombre === undefined || absentes === undefined || absentes.length === 0 || nombre < absentes.length ? defaut(code) : { conduite: 'deposer', code: 'vignettes-absentes', nombre, absentes };
    case 'defaut':
      return { ...defaut(code, code === 'source' ? 'configuration' : 'defaut'), ...(limite === undefined ? {} : { limite }), ...(detail === undefined ? {} : { detail }) } as IssueDefaut;
    default:
      return defaut('hors-table');
  }
}

const REMEDES: Readonly<Record<string, string>> = {
  'cle-inconnue': 'la clé de cet appareil n’est plus dans RECO_PUBLICATION_CLES du site : retirée du Manager ?',
  redirection: 'le site redirige : RECO_PUBLICATION_URL à corriger',
  'non-json': 'la réponse n’est pas du JSON : à corriger dans le code ou la configuration',
  // R1.10 (tour 1) : les trois refus propres aux vignettes.
  'depot-refuse': 'la clé de venus manque à la liste des clés de remise du site (RECO_PUBLICATION_REMISE) : l’y ajouter dans le Manager',
  'dossier-plein': 'le dossier des vignettes du site a atteint son quota : en vider les fichiers que plus aucune publication ne désigne, ou relever QUOTA dans le code du site',
  'image-type': 'le fichier n’est pas un JPEG, un PNG ni un WebP : le remplacer dans le dossier des vignettes',
};

/** Ce que dit l'alerte d'un défaut (§ 4.1) : le remède de son code, sinon la phrase commune. */
export function texteDuDefaut(i: IssueDefaut): string {
  if (i.code === 'trop-gros') {
    return i.limite === undefined
      ? 'défaut, un paquet dépasse le max_allowed_packet de la base du site : le régler chez l’hébergeur (PR07-D81)'
      : `défaut, l’envoi dépasse une limite du site (${i.limite}) : refaire la mesure`; // octets ou lignes (T2-1)
  }
  return `défaut, ${REMEDES[i.code] ?? 'à corriger dans le code ou la configuration'}`;
}

/** La conduite d'un échec réseau, avant ou après l'envoi du corps, ou d'un délai dépassé (D34). */
export const conduiteDuReseau = (d: Demande): Issue<never> =>
  (estEnvoi(d) ? { conduite: 'relire-puis-renvoyer', code: 'reseau' } : { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' });
