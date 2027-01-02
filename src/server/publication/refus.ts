/**
 * Les refus des routes de publication : la table fermée des codes d'erreur,
 * avec leur statut HTTP et leur message (plan PR-07 § 4.5, PR07-D19 ; annexe
 * `publication-site.md`). Un code ajouté est un changement de l'annexe, que
 * le publieur de venus (PR-07v) et l'outil du poste (PR-07c) relisent.
 *
 * Choix qui peuvent surprendre (PR-07-1, 17/11) :
 * - le message vient de la table, jamais de l'appelant : il ne peut donc
 *   porter aucune valeur lue dans la requête ; les champs en plus (`limite`,
 *   `modele`, `detail`) sont ceux que nomme l'annexe ;
 * - `scelle` dit si le refus vient après le sceau vérifié (il s'écrit alors
 *   dans `envois`, sinon il se compte dans `refus_par_heure`, PR07-D24) ;
 * - `fermer` dit si le refus est rendu avant la fin du corps : la route pose
 *   alors `Connection: close` et détruit la connexion après la réponse
 *   (PR07-D49), pour que Node ne lise pas le reste du corps ;
 * - le code `concurrence` n'existe pas : le doublon impossible de l'étape 8
 *   est un 500 `interne` (PR07-D54) ;
 * - PR07-D68 (revue 1 de 07-2, 17/11) : `source`, un envoi d'une autre source
 *   que celle du site, refusé à l'étape 0 de l'application, seule comparaison
 *   de la source du corps à celle du site (F2) ; une lecture d'une autre
 *   source aussi, par la même fonction (`autreSource`, revue 1 de 07-4) ;
 * - PR07-D71 (PR-07-3, 17/11) : un refus scellé du guichet porte l'enveloppe
 *   dont le sceau est vérifié ; la route en tire `action`, `cle_id` et
 *   `envoi_id` pour `envois`, sans relire l'en-tête (F2).
 *
 * PR-10 (24/11/2026, PR10-D3, D4, D6, D7, D18) : cinq codes des vignettes, que le site rend
 * (R1.12) : 400 `image-type`, 403 `depot-refuse`, 409 `vignettes-absentes` (champs `nombre` et
 * `absentes`) et `vignette-ambigue`, 507 `dossier-plein`.
 */
import type { Enveloppe } from '../../lib/catalog/enveloppe.ts';


/** Le statut HTTP et le message de chaque code, par statut. */
const TABLE = {
  'enveloppe-illisible': [400, 'L’enveloppe est absente, doublée, trop longue, hors du base64url strict ou illisible.'],
  'enveloppe-non-canonique': [400, 'L’enveloppe n’est pas sa propre forme canonique.'],
  'enveloppe-profonde': [400, 'L’enveloppe dépasse quatre niveaux.'],
  'enveloppe-schema': [400, 'L’enveloppe n’a pas la structure de son action.'],
  formats: [400, 'Un champ de l’enveloppe n’a pas sa forme.'],
  longueur: [400, 'La longueur du corps est mal formée, ou diffère de celle de l’enveloppe.'],
  sha256: [400, 'Le SHA-256 du corps diffère de celui de l’enveloppe.'],
  gzip: [400, 'Le corps ne se décompresse pas.'],
  'corps-non-canonique': [400, 'Le corps n’est pas du JSON canonique.'],
  profondeur: [400, 'Le corps dépasse 32 niveaux.'],
  schema: [400, 'Le corps n’a pas le schéma du modèle du site.'],
  'corps-forme': [400, 'Le corps n’a pas la forme de son action.'],
  desaccord: [400, 'Le corps et l’enveloppe sont en désaccord.'],
  'evenements-interdits': [400, 'Seule une clé de remise peut envoyer des événements.'],
  evenements: [400, 'Les événements contredisent le départ ou l’arrivée.'],
  'cle-lien': [400, 'La clé d’un lien ne correspond pas à sa ligne.'],
  ligne: [400, 'Une ligne ne correspond pas à ses colonnes.'],
  resume: [400, 'Le résumé du lot ne compte pas ses changements.'],
  source: [400, 'La source de l’envoi n’est pas celle du site.'],
  'image-type': [400, 'Le corps n’est pas une image admise (JPEG, PNG ou WebP), ou il est vide.'],
  'cle-inconnue': [401, 'La clé du sceau n’est pas dans la liste.'],
  sceau: [401, 'Le sceau est mal formé ou faux.'],
  fenetre: [401, 'L’enveloppe est émise à plus de 5 minutes de l’heure du site.'],
  'remise-refusee': [403, 'Cette clé ne peut pas sceller une remise.'],
  'depot-refuse': [403, 'Seule une clé de remise peut déposer une vignette ou les listes.'],
  inconnue: [404, 'Cette route n’existe pas.'],
  methode: [405, 'Seule la méthode POST est admise.'],
  modele: [409, 'Le modèle de l’envoi n’est pas celui du site.'],
  'base-en-retard': [409, 'La base est en retard sur ce que le site a déjà servi.'],
  'envoi-en-conflit': [409, 'Cet envoi est déjà au journal pour une autre arrivée.'],
  depart: [409, 'Le départ de l’envoi n’est pas la publication en ligne.'],
  'approbation-perimee': [409, 'L’approbation manque, ne correspond pas à l’envoi, ou a déjà servi.'],
  'approbation-expiree': [409, 'L’approbation a plus de 24 heures.'],
  ecart: [409, 'L’arrivée relue n’a pas l’empreinte attendue.'],
  regles: [409, 'L’arrivée relue ne passe pas les règles du site.'],
  'vignettes-absentes': [409, 'Le site n’a pas toutes les vignettes que l’envoi désigne.'],
  'vignette-ambigue': [409, 'Un nom de vignette désigne deux contenus dans l’arrivée.'],
  'longueur-requise': [411, 'La longueur du corps (Content-Length) est exigée.'],
  'trop-gros': [413, 'L’envoi dépasse une limite.'],
  rythme: [429, 'Trop d’envois scellés dans la dernière minute.'],
  interne: [500, 'Erreur interne du site.'],
  configuration: [503, 'La publication est mal configurée.'],
  vecteurs: [503, 'Les vecteurs du JSON canonique ne se rejouent pas.'],
  'publications-refusees': [503, 'Le site refuse les publications.'],
  base: [503, 'La base est indisponible.'],
  temoin: [503, 'Le témoin de validation ne s’écrit pas.'],
  'commit-incertain': [503, 'L’issue de la validation est inconnue.'],
  'rien-a-servir': [503, 'Le site n’a rien à servir.'],
  'dossier-plein': [507, 'Le dossier des vignettes est plein.'],
} as const satisfies Record<string, readonly [number, string]>;

export type CodeRefus = keyof typeof TABLE;
export const CODES_REFUS = Object.keys(TABLE) as CodeRefus[];

/** Un refus : son statut, son code, son message, les champs que nomme l'annexe. */
export class Refus {
  readonly statut: number;
  readonly code: CodeRefus;
  readonly message: string;
  readonly champs: Readonly<Record<string, unknown>>;
  readonly scelle: boolean;
  readonly fermer: boolean;
  /** L'enveloppe scellée d'un refus du guichet d'après le sceau (PR07-D71). */
  readonly enveloppe: Enveloppe | undefined;
  /** Le code de l'erreur d'un flux qui a rejeté (`ECONNRESET`, ou « sans code »), pour le journal (PR07-D69). */
  readonly cause: string | undefined;

  constructor(code: CodeRefus, champs: Record<string, unknown>, options: { scelle: boolean; fermer: boolean; enveloppe?: Enveloppe; cause?: string }) {
    [this.statut, this.message] = TABLE[code];
    this.code = code;
    this.champs = champs;
    this.scelle = options.scelle;
    this.fermer = options.fermer;
    this.enveloppe = options.enveloppe;
    this.cause = options.cause;
  }
}
