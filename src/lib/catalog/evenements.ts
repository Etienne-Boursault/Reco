/**
 * Les événements d'un lot (`03` § 2.3, Q-03, R-ID-9) et `lotSha256` (`03` § 5).
 * Une seule implémentation : le constructeur l'appelle avant de rendre un lot,
 * le site l'appelle dans sa transaction (`appliquer`, étape 4 ter, PR-07-2).
 *
 * - EVT-1 : le schéma fermé, un objet strict par type (`z.strictObject`) ;
 * - EVT-2 : les rangs valent exactement 0 … n − 1 ;
 * - EVT-3 : la lecture en séquence (PR03-D26, arbitrée le 15/11, I7). L'ordre
 *   du lot fait foi : chaque événement se lit contre l'état laissé par ceux qui
 *   le précèdent, en partant du départ, puis le change. « Deux fois le même
 *   événement » de `03` § 2.3 se lit « un événement sans effet sur cet état » :
 *   retrait, rétablissement puis retrait d'un même épisode passe, deux retraits
 *   de suite non. La table d'états est `TRANSITIONS` ci-dessous, celle du plan
 *   (§ 6.3) et de `annexes/constructeur.md` § 4 ;
 * - EVT-4 : l'état final (et lui seul) contre l'arrivée (P-04, Q-02).
 *
 * Choix qui peuvent surprendre :
 * - l'état initial d'une œuvre distingue `cible`, la cible d'une redirection
 *   sans ligne d'œuvre (I8) : elle a été émise, `emettre` la refuse ;
 * - une œuvre absente du départ est `absente` : jamais émise, ou vivante sans
 *   page (Q-02 : sa dernière citation publique est partie), le départ ne dit
 *   pas lequel, comme `hors` pour un épisode. `supprimer`, `fusionner` et
 *   `scinder` l'acceptent, sans quoi il faudrait publier une ligne fantôme
 *   avant de la supprimer ; `emettre` aussi, seul état qu'il accepte
 *   (PR03-D36, revue 1 de PR-03a, 16/11) ;
 * - la cible d'une fusion (`vers`) ou d'une scission (`depuis`) ne doit être
 *   ni supprimée ni fusionnée à ce rang : c'est aussi ce qui refuse la boucle
 *   `fusionner(a, b)` puis `fusionner(b, a)` (revue 1, F2, 16/11). La règle ne
 *   regarde que l'état à ce rang : une cible supprimée ou fusionnée plus tard
 *   dans le lot relève des invariants de l'arrivée (`redirection-chaine`, les
 *   contrôles des redirections de PR-03b) ; et `absente` ne distingue pas une
 *   fiche vivante sans page d'un identifiant mal tapé, que le registre
 *   recoupera (PR-03c) ;
 * - un événement refusé ne change pas l'état ; la lecture continue, pour tout
 *   rapporter ;
 * - `lireEnSequence` rend l'état final de chaque identifiant nommé par un
 *   événement (§ 16 du plan, m2) : le calcul du lot (PR-03c) y croise
 *   `etat.retires` (PR03-D10) ;
 * - `lotSha256` hache `{ changements, evenements }` d'un lot, les deux clés
 *   toujours présentes, ou `lignes` d'un renvoi complet (PR03-D5) : il ne trie
 *   rien et n'omet rien ; une liste absente lève (`VALEUR_NON_JSON`).
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { z } from 'astro/zod';
import { canonique } from './canonique.ts';
import type { Catalogue } from './empreinte.ts';
import { estObjet, FORMATS } from './formes.ts';

export type Evenement =
  | { rang: number; type: 'retirerEpisode' | 'retablirEpisode'; guid: string }
  | { rang: number; type: 'emettre'; id: string; cles: [string, string][] }
  | { rang: number; type: 'fusionner'; id: string; vers: string }
  | { rang: number; type: 'scinder'; id: string; depuis: string }
  | { rang: number; type: 'supprimer'; id: string };

export interface ProblemeEvenement {
  regle: 'EVT-1' | 'EVT-2' | 'EVT-3' | 'EVT-4';
  message: string;
  rang?: number;
  identifiant?: string;
  /** L'état courant de `identifiant` (EVT-3), ou son état final (EVT-4). */
  etat?: string;
  /** Pour un refus dû à la cible d'une fusion ou d'une scission : la cible et son état à ce rang (tour 2 de la revue, 16/11). */
  cible?: string;
  etatCible?: string;
}

export type EtatEpisode = 'public' | 'hors' | 'retire' | 'retabli';
export type EtatOeuvre = 'vivante' | 'cible' | 'absente' | 'emise' | 'fusionnee' | 'supprimee';

const rang = z.number().int().min(0);
const guid = z.string().regex(FORMATS.episode);
const oeuvre = z.string().regex(FORMATS.oeuvre);
const SCHEMAS = {
  retirerEpisode: z.strictObject({ rang, type: z.literal('retirerEpisode'), guid }),
  retablirEpisode: z.strictObject({ rang, type: z.literal('retablirEpisode'), guid }),
  emettre: z.strictObject({ rang, type: z.literal('emettre'), id: oeuvre, cles: z.array(z.tuple([z.string(), z.string()])).min(1) }),
  fusionner: z.strictObject({ rang, type: z.literal('fusionner'), id: oeuvre, vers: oeuvre }),
  scinder: z.strictObject({ rang, type: z.literal('scinder'), id: oeuvre, depuis: oeuvre }),
  supprimer: z.strictObject({ rang, type: z.literal('supprimer'), id: oeuvre }),
} as const;
type Type = keyof typeof SCHEMAS;
/** Les types réels, pour la fixture que l'écran « Publier » met en phrase (PR-07b-R2, D-7). */
export const TYPES_EVENEMENT = Object.keys(SCHEMAS) as Type[];

const estType = (t: unknown): t is Type => typeof t === 'string' && Object.hasOwn(SCHEMAS, t);
const rangDe = (e: unknown): number | undefined =>
  estObjet(e) && typeof e.rang === 'number' && Number.isSafeInteger(e.rang) && e.rang >= 0 ? e.rang : undefined;

function valeurA(o: unknown, chemin: readonly PropertyKey[]): unknown {
  // Zod ne rend que des chemins qui traversent des objets ou des listes : seul le dernier pas peut manquer.
  return chemin.reduce<unknown>((v, k) => (v as Record<PropertyKey, unknown> | undefined)?.[k], o);
}

/** EVT-1 pour un élément : les problèmes, ou l'événement lu. */
function lireUn(e: unknown): { evenement?: Evenement; problemes: string[] } {
  if (!estObjet(e)) return { problemes: ['n’est pas un objet'] };
  if (!estType(e.type)) return { problemes: [`type inconnu « ${String(e.type)} »`] };
  const r = SCHEMAS[e.type].safeParse(e);
  if (!r.success) {
    const problemes = r.error.issues.flatMap((p) => {
      if (p.code === 'unrecognized_keys') return p.keys.map((k) => `champ inconnu « ${k} »`);
      const chemin = p.path.join('.');
      return [valeurA(e, p.path) === undefined ? `champ manquant « ${chemin} »` : `champ « ${chemin} » mal formé`];
    });
    return { problemes };
  }
  const evenement = r.data as Evenement;
  if ('vers' in evenement && evenement.vers === evenement.id) return { problemes: ['« vers » égale « id »'] };
  if ('depuis' in evenement && evenement.depuis === evenement.id) return { problemes: ['« depuis » égale « id »'] };
  return { evenement, problemes: [] };
}

/** EVT-1 et EVT-2 : les problèmes, et les événements valides triés par rang. */
export function controlerEvenements(liste: unknown): { evenements: Evenement[]; problemes: ProblemeEvenement[] } {
  if (!Array.isArray(liste)) return { evenements: [], problemes: [{ regle: 'EVT-1', message: 'les événements ne sont pas une liste' }] };
  const problemes: ProblemeEvenement[] = [];
  const evenements: Evenement[] = [];
  liste.forEach((e, i) => {
    const lu = lireUn(e);
    const r = rangDe(e);
    for (const message of lu.problemes) problemes.push({ regle: 'EVT-1', message: `événement ${i} : ${message}`, ...(r === undefined ? {} : { rang: r }) });
    if (lu.evenement) evenements.push(lu.evenement);
  });
  const vus = new Map<number, number>();
  for (const e of liste) {
    const r = rangDe(e);
    if (r !== undefined) vus.set(r, (vus.get(r) ?? 0) + 1);
  }
  for (const [r, n] of [...vus].sort((a, b) => a[0] - b[0])) {
    if (n > 1) problemes.push({ regle: 'EVT-2', message: `rang en double : ${r}`, rang: r });
    if (r >= liste.length) problemes.push({ regle: 'EVT-2', message: `rang hors de 0 … n − 1 : ${r}`, rang: r });
  }
  for (let r = 0; r < liste.length; r += 1) {
    if (!vus.has(r)) problemes.push({ regle: 'EVT-2', message: `rang manquant : ${r}`, rang: r });
  }
  evenements.sort((a, b) => a.rang - b.rang);
  return { evenements, problemes };
}

/** La table d'états (§ 6.3) : les états où l'événement a un effet, et l'état ensuite. */
const TRANSITIONS: Record<Type, { de: readonly string[]; vers: EtatEpisode | EtatOeuvre }> = {
  retirerEpisode: { de: ['public', 'hors', 'retabli'], vers: 'retire' },
  retablirEpisode: { de: ['hors', 'retire'], vers: 'retabli' },
  emettre: { de: ['absente'], vers: 'emise' },
  supprimer: { de: ['vivante', 'emise', 'cible', 'absente'], vers: 'supprimee' },
  fusionner: { de: ['vivante', 'emise', 'cible', 'absente'], vers: 'fusionnee' },
  scinder: { de: ['fusionnee', 'emise', 'absente'], vers: 'vivante' },
};

/** Les valeurs textuelles d'un champ, ligne par ligne ; une ligne d'une autre forme est ignorée. */
function valeurs(lignes: readonly unknown[] | undefined, champ: string): string[] {
  return (lignes ?? []).flatMap((l) => (estObjet(l) && typeof l[champ] === 'string' ? [l[champ] as string] : []));
}

function redirections(c: Catalogue): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of c.redirections ?? []) {
    if (estObjet(l) && typeof l.de === 'string' && typeof l.vers === 'string') m.set(l.de, l.vers);
  }
  return m;
}

export interface LectureSequence {
  problemes: ProblemeEvenement[];
  /** L'état final de chaque épisode nommé par un événement. */
  episodes: Map<string, EtatEpisode>;
  /** L'état final de chaque œuvre nommée par un événement, et la cible d'une fusion. */
  oeuvres: Map<string, { etat: EtatOeuvre; vers?: string }>;
}

/**
 * L'état initial d'une œuvre, tiré du départ (§ 6.3, I8, PR03-D36). Exporté
 * pour le calcul du lot (PR-03c), qui recoupe avec le registre les œuvres
 * `absente` : une seule règle de l'état initial (F2).
 */
export function etatInitialOeuvre(depart: Catalogue): (id: string) => { etat: EtatOeuvre; vers?: string } {
  const oeuvresDepart = new Set(valeurs(depart.oeuvres, 'id'));
  const sources = redirections(depart);
  const cibles = new Set(sources.values());
  return (id) => {
    if (oeuvresDepart.has(id)) return { etat: 'vivante' };
    const vers = sources.get(id);
    if (vers !== undefined) return { etat: 'fusionnee', vers };
    return { etat: cibles.has(id) ? 'cible' : 'absente' };
  };
}

/** EVT-3 et EVT-4 : lit des événements valides (`controlerEvenements`) contre le départ, puis l'arrivée. */
export function lireEnSequence(evenements: readonly Evenement[], depart: Catalogue, arrivee: Catalogue): LectureSequence {
  const episodesDepart = new Set(valeurs(depart.episodes, 'guid'));
  const initiale = etatInitialOeuvre(depart);
  const problemes: ProblemeEvenement[] = [];
  const episodes = new Map<string, EtatEpisode>();
  const oeuvres = new Map<string, { etat: EtatOeuvre; vers?: string }>();

  for (const e of [...evenements].sort((a, b) => a.rang - b.rang)) {
    const t = TRANSITIONS[e.type];
    const identifiant = 'guid' in e ? e.guid : e.id;
    const oeuvreAvant = 'guid' in e ? undefined : (oeuvres.get(e.id) ?? initiale(e.id));
    const courant = 'guid' in e
      ? (episodes.get(e.guid) ?? (episodesDepart.has(e.guid) ? 'public' : 'hors'))
      : (oeuvreAvant as { etat: EtatOeuvre }).etat;
    const cible = e.type === 'fusionner' ? e.vers : e.type === 'scinder' ? e.depuis : undefined;
    const etatCible = cible === undefined ? undefined : (oeuvres.get(cible) ?? initiale(cible)).etat;
    const cibleMorte = etatCible === 'supprimee' || etatCible === 'fusionnee';
    const accepte = t.de.includes(courant) && !cibleMorte;
    if (!accepte) {
      const parCible = t.de.includes(courant);
      const raison = parCible
        ? `sa cible « ${cible as string} » est « ${etatCible as string} »`
        : `sans effet ou contraire à son état courant, « ${courant} »`;
      problemes.push({ regle: 'EVT-3', rang: e.rang, identifiant, etat: courant, ...(parCible ? { cible, etatCible } : {}),
        message: `rang ${e.rang} : ${e.type} de « ${identifiant} » refusé, ${raison}` });
    }
    if ('guid' in e) episodes.set(e.guid, accepte ? (t.vers as EtatEpisode) : (courant as EtatEpisode));
    else if (!accepte) oeuvres.set(e.id, oeuvreAvant as { etat: EtatOeuvre; vers?: string });
    else oeuvres.set(e.id, e.type === 'fusionner' ? { etat: 'fusionnee', vers: e.vers } : { etat: t.vers as EtatOeuvre });
  }

  const lignesEpisode = new Set(valeurs(arrivee.episodes, 'guid'));
  const citationsEpisode = new Set(valeurs(arrivee.citations, 'episodeGuid'));
  for (const [g, etat] of episodes) {
    if (etat !== 'retire') continue;
    if (lignesEpisode.has(g)) problemes.push({ regle: 'EVT-4', identifiant: g, etat, message: `l’épisode « ${g} » est retiré, et sa ligne d’épisode est dans l’arrivée` });
    if (citationsEpisode.has(g)) problemes.push({ regle: 'EVT-4', identifiant: g, etat, message: `l’épisode « ${g} » est retiré, et une citation de cet épisode est dans l’arrivée` });
  }
  const lignesOeuvre = new Set(valeurs(arrivee.oeuvres, 'id'));
  const redirArrivee = redirections(arrivee);
  for (const [id, { etat, vers }] of oeuvres) {
    if (etat !== 'supprimee' && etat !== 'fusionnee') continue;
    if (lignesOeuvre.has(id)) problemes.push({ regle: 'EVT-4', identifiant: id, etat, message: `l’œuvre « ${id} » est ${etat}, et sa ligne d’œuvre est dans l’arrivée` });
    if (etat === 'fusionnee' && initiale(id).etat === 'vivante' && redirArrivee.get(id) !== vers) {
      problemes.push({ regle: 'EVT-4', identifiant: id, etat, message: `l’œuvre « ${id} », qui avait une page, est fusionnée sans sa redirection vers « ${vers} » dans l’arrivée` });
    }
  }
  return { problemes, episodes, oeuvres };
}

/** Un corps d'envoi, sans l'approbation : ses autres champs n'entrent pas dans `lotSha256`. */
export type CorpsEnvoi =
  | ({ type: 'lot'; changements: unknown; evenements: unknown } & Record<string, unknown>)
  | ({ type: 'complet'; lignes: unknown } & Record<string, unknown>);

/** Un corps d'envoi d'un type ni `lot` ni `complet` (revue 1 de PR-03a, F5, 16/11). */
export class ErreurEnvoi extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurEnvoi';
  }
}

/** Les octets que couvre `lotSha256` (PR03-D5). */
export function octetsCouverts(corps: CorpsEnvoi): Buffer {
  if (corps.type === 'lot') return Buffer.from(canonique({ changements: corps.changements, evenements: corps.evenements }), 'utf8');
  if (corps.type === 'complet') return Buffer.from(canonique(corps.lignes), 'utf8');
  throw new ErreurEnvoi(`lotSha256 : type d’envoi inconnu « ${String((corps as { type: unknown }).type)} »`);
}

/** Le SHA-256, en hexadécimal, de ce que l'approbation engage (`03` § 5). */
export function lotSha256(corps: CorpsEnvoi): string {
  return createHash('sha256').update(octetsCouverts(corps)).digest('hex');
}
