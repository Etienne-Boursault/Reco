/**
 * Règle C (`05`, 3 novembre) : la forme attendue de chaque champ que le
 * vérificateur lit. Une valeur d'une autre forme est rapportée, au lieu d'être
 * lue comme absente ou comme une valeur par défaut (un `guestWork` à `'true'`
 * passerait pour faux).
 *
 * Seul le type est vérifié ici. Les bornes et les motifs du schéma (une année
 * entière entre 1800 et 2100, un minutage `hh:mm:ss`…) restent ceux de
 * `src/lib/catalog/schemas.ts`, que le build applique déjà : les recopier ferait
 * deux règles à tenir d'accord. Les deux listes fermées reprises du schéma,
 * statuts et natures, ont leur test de concordance.
 */

type Json = Record<string, unknown>;

export const texte = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
export const estObjet = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
export const objet = (v: unknown): Json => (estObjet(v) ? v : {});
/** Une date AAAA-MM-JJ qui existe : « 2026-13-45 » a la forme, pas l'existence. */
export const dateValide = (v: unknown): boolean => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/**
 * Formats fermés des identifiants (ADR 0058), ceux de `src/lib/catalog/schemas.ts`
 * pour la source, l'œuvre et la mention. L'identifiant d'une reco est celui de
 * sa citation : il suit le format de la mention. Le lien a sa clé de
 * `02` § 9, 16 hexadécimaux (`cleLien`).
 *
 * Ici depuis PR-03a (PR03-D34, 15/11) : `invariants.ts`, qui le réexporte,
 * charge `liens.ts` et ses règles en JSON ; le noyau du constructeur, que le
 * site importera à l'exécution, ne doit charger que ce fichier.
 *
 * La source est bornée à 64 caractères, la taille de sa colonne `CLE(64)`
 * (PR04-D23, 16/11), par une anticipation en tête : le reste du motif est
 * celui de `src/lib/catalog/schemas.ts`, qui n'a pas de borne.
 *
 * L'identifiant d'un envoi ou d'une approbation (PR07-D47, 17/11) : 128 bits
 * en base64url, 22 caractères (`03` § 3.2). `envoi` n'en juge que la forme,
 * comme `ENVOI_ID` du témoin ; la canonicité (`envoiIdCanonique`) ne
 * s'applique qu'à l'enveloppe et à l'approbation reçues, pour qu'un témoin
 * déjà écrit ne devienne pas illisible.
 */
export const FORMATS = {
  source: /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/,
  episode: /^[A-Za-z0-9._~-]{1,300}$/,
  oeuvre: /^[a-z0-9-]{1,64}$/,
  citation: /^[a-z0-9-]{1,64}$/,
  lien: /^[0-9a-f]{16}$/,
  envoi: /^[A-Za-z0-9_-]{22}$/,
} as const;

/**
 * 22 caractères font 132 bits pour 128 : les quatre derniers sont nuls, et le
 * dernier caractère est `A`, `Q`, `g` ou `w`. Sans cela, deux textes
 * porteraient les mêmes 128 bits (PR07-D47).
 */
export const envoiIdCanonique = (id: string): boolean => FORMATS.envoi.test(id) && 'AQgw'.includes(id[21]);

/**
 * Les motifs d'un renvoi complet (`03` § 3.2) : la seule liste, que lisent la structure de
 * l'enveloppe (`enveloppe.ts`) et le schéma du corps (`schemaEnvoi.ts`). Deux copies laisseraient
 * un motif admis d'un côté et refusé de l'autre (revue 1 de PR-07-1, M2, F2).
 */
export const MOTIFS_COMPLET = ['retour', 'remise', 'migration', 'premiere'] as const;

/** Reprises de `src/lib/catalog/schemas.ts` (`status` et `kind` des recos et des mentions). */
export const STATUTS = ['draft', 'validated', 'discarded'] as const;
export const NATURES = ['reco', 'citation'] as const;

type Forme = 'texte' | 'nombre' | 'vrai' | 'textes' | 'statut' | 'kind' | 'ids' | 'liens' | 'sourceRef';
export const FORMES: Record<'recos' | 'items' | 'mentions', Record<string, Forme>> = {
  recos: {
    status: 'statut', episodeGuid: 'texte', title: 'texte', creator: 'texte', types: 'textes', year: 'nombre',
    recommendedBy: 'texte', quote: 'texte', timestamp: 'texte', kind: 'kind', guestWork: 'vrai',
    aliases: 'textes', externalIds: 'ids', links: 'liens',
  },
  items: { title: 'texte', creator: 'texte', types: 'textes', year: 'nombre', aliases: 'textes', externalIds: 'ids' },
  mentions: {
    status: 'statut', itemId: 'texte', sourceRef: 'sourceRef', recommendedBy: 'texte', quote: 'texte',
    kind: 'kind', guestWork: 'vrai',
  },
};

const estTexte = (v: unknown): boolean => typeof v === 'string';
const estNombre = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
/** R-V1 et R-V6 : `null` ou chaîne vide, signalés comme au premier niveau, jamais bloquants. */
const estVide = (v: unknown): boolean => v === null || v === '';
const texteOuVide = (v: unknown): boolean => estTexte(v) || v === null;

/** La forme du champ, une valeur interne vide ou `null` comprise (`videsInternes` la signale). */
export function bienForme(forme: Forme, v: unknown): boolean {
  switch (forme) {
    case 'texte':
      return estTexte(v);
    case 'nombre':
      return estNombre(v);
    case 'vrai': // R-V3 : un drapeau vaut vrai, ou il est absent ; `false` compris, « aucun false ».
      return v === true;
    case 'textes':
      return Array.isArray(v) && v.every(estTexte);
    case 'statut':
      return (STATUTS as readonly unknown[]).includes(v);
    case 'kind':
      return (NATURES as readonly unknown[]).includes(v);
    case 'ids':
      return estObjet(v) && Object.values(v).every((x) => texteOuVide(x) || estNombre(x));
    case 'liens':
      return Array.isArray(v) && v.every((l) => estObjet(l) && texteOuVide(l.url) && (l.label === undefined || texteOuVide(l.label)));
    case 'sourceRef':
      return estObjet(v) && [v.episodeGuid, v.timestamp].every((x) => x === undefined || texteOuVide(x));
  }
}

/** Une valeur bien formée qui porte, à l'intérieur, un `null` ou une chaîne vide. */
export function videsInternes(forme: Forme, v: unknown): boolean {
  switch (forme) {
    case 'ids':
      return Object.values(objet(v)).some(estVide);
    case 'liens':
      return Array.isArray(v) && v.some((l) => [objet(l).url, objet(l).label].some(estVide));
    case 'sourceRef':
      return [objet(v).episodeGuid, objet(v).timestamp].some(estVide);
    default:
      return false;
  }
}
