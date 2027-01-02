/**
 * Les réglages de la base et son erreur, sans le pilote (`mysql2`) : la
 * configuration du service (`src/server/catalogue/configuration.ts`, plan
 * PR-04 § 5.9) contrôle `RECO_BDD_*` par la même règle que la connexion (F2),
 * sans charger `mysql2` quand aucun service n'est demandé (ENV-2).
 *
 * Choix qui peuvent surprendre :
 * - PR04-D69 (PR-04b-2, 16/11) : ces fonctions vivaient dans `connexion.ts`
 *   (PR-04a), qui importe `mysql2` ; elles en sont sorties telles quelles, et
 *   `connexion.ts` les réexporte. C'est le seul module de `src/server/bdd/`
 *   que le graphe statique de `server.mjs` et des modules du catalogue a le
 *   droit d'atteindre (`tests/server/catalogue/imports.test.ts`) ;
 * - une valeur fausse est nommée par sa variable, jamais citée (REGLE-C) ;
 * - ce module ne lit jamais `process.env` : il reçoit l'environnement.
 */

export type MotifBase =
  | 'configuration' | 'mode-strict-absent' | 'isolation' | 'delai' | 'injoignable' | 'acces-refuse'
  | 'base-inconnue' | 'check' | 'trop-long' | 'valeur-incorrecte' | 'hors-plage' | 'doublon'
  | 'parent-absent' | 'enfant-present' | 'verrou-attente' | 'interblocage' | 'paquet' | 'autre';

export class ErreurBase extends Error {
  readonly motif: MotifBase;
  readonly numero: number | undefined;
  readonly variable: string | undefined;
  constructor(motif: MotifBase, message: string, details: { numero?: number; variable?: string } = {}) {
    super(message);
    this.name = 'ErreurBase';
    this.motif = motif;
    this.numero = details.numero;
    this.variable = details.variable;
  }
}

export interface ConfigBase {
  hote: string;
  port: number;
  nom: string;
  utilisateur: string;
  motDePasse: string;
}
const CHAMPS = { hote: 'HOTE', port: 'PORT', nom: 'NOM', utilisateur: 'UTILISATEUR', motDePasse: 'MOT_DE_PASSE' } as const;
type Champ = keyof typeof CHAMPS;

/** Le refus d'un réglage, qui nomme la variable et jamais sa valeur. */
export const refusDeConfiguration = (variable: string, raison: string): ErreurBase =>
  new ErreurBase('configuration', `configuration de la base : ${variable} ${raison}`, { variable });
const refus = refusDeConfiguration;

/**
 * La configuration contrôlée champ par champ (REGLE-C) ; `nomDe` donne le nom
 * à citer, celui de la variable quand elle vient de l'environnement. Jamais la
 * valeur. Une clé inconnue, `multipleStatements` comprise, est refusée.
 */
export function verifierConfig(brute: unknown, nomDe: (champ: string) => string = (c) => c): ConfigBase {
  if (brute === null || typeof brute !== 'object' || Array.isArray(brute)) throw refus('configuration', "n'est pas un objet");
  const b = brute as Record<string, unknown>;
  for (const cle of Object.keys(b)) if (!Object.hasOwn(CHAMPS, cle)) throw refus(nomDe(cle), "n'est pas un réglage admis");
  for (const champ of Object.keys(CHAMPS) as Champ[]) {
    const v = b[champ];
    if (v === undefined) throw refus(nomDe(champ), 'est absente');
    if (champ === 'port') {
      if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 65535) throw refus(nomDe(champ), "n'est pas un entier de 1 à 65535");
    } else if (typeof v !== 'string') throw refus(nomDe(champ), "n'est pas un texte");
    else if (v === '') throw refus(nomDe(champ), 'est vide');
  }
  return { hote: b.hote, port: b.port, nom: b.nom, utilisateur: b.utilisateur, motDePasse: b.motDePasse } as ConfigBase;
}

/** La configuration tirée de `<prefixe>HOTE`, `PORT`, `NOM`, `UTILISATEUR` et `MOT_DE_PASSE`. */
export function configDepuis(env: Readonly<Record<string, string | undefined>>, prefixe: string): ConfigBase {
  const brute: Record<string, unknown> = {};
  for (const [champ, suffixe] of Object.entries(CHAMPS)) {
    const v = env[prefixe + suffixe];
    brute[champ] = champ === 'port' && typeof v === 'string' && /^[0-9]{1,5}$/.test(v) ? Number(v) : v;
  }
  return verifierConfig(brute, (c) => prefixe + CHAMPS[c as Champ]);
}
