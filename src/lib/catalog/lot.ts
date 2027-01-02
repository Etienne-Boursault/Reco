/**
 * Le calcul d'un lot et d'un renvoi complet, et leurs gardes (PR-03c, `03`
 * § 2.3 ; plan `pr-03-constructeur.md` § 6.6, § 16 ; `annexes/constructeur.md`
 * § 7). Le départ est l'export de la publication précédente (relu par
 * `lireExport`), l'arrivée le catalogue que `construireCatalogue` vient de
 * calculer. Le module calcule et contrôle ; il n'écrit rien.
 *
 * Les gardes, chacune bloquante (aucun envoi n'est rendu) :
 * - PR03-D10 (DV-08 A, I9 ; § 16, m2) : un épisode ne sort du public que par
 *   une commande. Les états finaux de `lireEnSequence` se croisent avec
 *   `etat.retires` ; la table d'états est celle de l'annexe, § 7.2. Un même
 *   épisode ne donne qu'un bloquant (F8), et les EVT-4 qui disent la même
 *   chose sur lui sont repris dans ce bloquant ;
 * - PR03-D22 (VAGUE ; § 16, m1) : une table vidée, ou qui perd plus de 25 % de
 *   ses lignes de départ, sauf `--retraits-massifs <table>`. Les épisodes dont
 *   les vignettes changent comptent comme des retraits de la table des
 *   épisodes ;
 * - VIGN (PR03-D11, ADR 0061) : un nom de vignette ne désigne qu'un SHA-256,
 *   dans l'arrivée et entre le départ et l'arrivée. La première moitié est
 *   `indexDesVignettes`, partagée avec le site (PR10-D7, 24/11/2026) ;
 * - EVT-1 à EVT-4 (`evenements.ts`), et le recoupement avec le registre des
 *   identifiants (PR03-D36, tour 2 de la revue de PR-03a ; PR03-D39, 16/11) :
 *   un `emettre`, `supprimer`, `fusionner` ou `scinder` d'une œuvre `absente`
 *   au départ doit laisser l'état que porte le registre, et la cible `absente`
 *   d'une fusion (`vers`) ou d'une scission (`depuis`) doit y être vivante.
 *   Limite : le registre ne date pas les émissions, et l'émission d'une fiche
 *   vivante sans page n'y diffère pas d'une émission neuve ; R-ID-1 reste
 *   tenu, pour ce cas, par l'émission elle-même (`Registre.emettre`).
 *
 * Les bloquants sont rendus triés (`trierBloquants`) : le rapport ne dépend
 * pas de l'ordre des gardes (revue 1 de PR-03c, F9).
 *
 * Un renvoi complet `premiere` ou `migration` part du corpus (PR03-D27) ; un
 * `retour` ou une `remise` part des lignes d'un export, avec un départ et un
 * numéro d'arrivée donnés (`03` § 2.5), **sans** les gardes du corpus : ce ne
 * sont pas des changements du corpus (`03` § 6 ; PR07v-D15, PR-07v-3b, 19/11).
 * Sur venus, `preparer` fabrique le retour, et `renvoyer` (07v-4b) la remise ;
 * PR-07c les reprendra. `reapparitions` dit, en tête, les œuvres supprimées ou
 * fusionnées qu'un retour fait revenir (`03` § 6) ; les épisodes, non : leur
 * règle est le renouvellement (`renouvelerApresRetour` du publieur, PR07v-D116,
 * revue 1 de 07v-3b, 19/11), qui seul sait ce qui bascule.
 * Le contenu de l'envoi suit PR03-D5 (`annexes/constructeur.md` § 3).
 */
import { Buffer } from 'node:buffer';
import { canonique } from './canonique.ts';
import { CLE, empreinte, EMPREINTE_VIDE, TABLES } from './empreinte.ts';
import type { Table } from './empreinte.ts';
import { controlerEvenements, etatInitialOeuvre, lireEnSequence } from './evenements.ts';
import type { Evenement, ProblemeEvenement } from './evenements.ts';
import type { MOTIFS_COMPLET } from './formes.ts';
import { compresser, LIGNES_MAX } from './plafonds.ts';
import type { Tailles } from './plafonds.ts';
import type { EtatPublication } from './publication.ts';
import { trierBloquants } from './reglesPublication.ts';
import type { Bloquant, Lignes } from './reglesPublication.ts';
import { MODELE } from './schemaEnvoi.ts';
import type { Registre } from './schemaEnvoi.ts';
import { indexDesVignettes } from './vignettesPublication.ts';

type Json = Record<string, unknown>;
export type Changement = { table: Table; op: 'poser'; donnees: Json } | { table: Table; op: 'retirer'; cle: string };
export interface Point {
  numero: number;
  empreinte: string;
}
export interface Resume {
  ajouts: number;
  modifications: number;
  retraits: number;
  retraitsMassifs?: Table[];
}
export type CorpsLot = { v: 1; type: 'lot'; modele: number; source: string; base: Point; apres: Point; changements: Changement[]; evenements: Evenement[]; resume: Resume };
export type CorpsComplet = { v: 1; type: 'complet'; modele: number; source: string; motif: (typeof MOTIFS_COMPLET)[number]; base: Point; apres: Point; lignes: Lignes };

/** La part des lignes de départ au-delà de laquelle une table perd « en vague » (PR03-D22). */
export const PART_VAGUE = 0.25;

const indexer = (lignes: readonly Json[], t: Table): Map<string, Json> => new Map(lignes.map((l) => [l[CLE[t]] as string, l]));
/** Les lignes du départ, par table et par clé. */
export const indexDuDepart = (depart: Lignes): Record<Table, Map<string, Json>> =>
  Object.fromEntries(TABLES.map((t) => [t, indexer(depart[t], t)])) as Record<Table, Map<string, Json>>;

/** La clé de l'entité qu'un changement touche, et sa ligne de départ (absente : un ajout) ; l'écran et les pages touchées la partagent (F2). */
export function surLeDepart(c: Changement, index: Record<Table, Map<string, Json>>): { cle: string; avant: Json | undefined } {
  const cle = c.op === 'retirer' ? c.cle : (c.donnees[CLE[c.table]] as string);
  return { cle, avant: index[c.table].get(cle) };
}
const vignettesDe = (l: Json | undefined): string => (l?.vignettes === undefined ? '' : canonique(l.vignettes));

/** Les changements qui mènent du départ à l'arrivée, triés par table puis par clé (PR03-D5). */
export function differences(depart: Lignes, arrivee: Lignes): { changements: Changement[]; resume: Resume; retraits: Record<Table, number>; vignettes: number } {
  const changements: Changement[] = [];
  const resume: Resume = { ajouts: 0, modifications: 0, retraits: 0 };
  const retraits = Object.fromEntries(TABLES.map((t) => [t, 0])) as Record<Table, number>;
  let vignettes = 0;
  for (const t of TABLES) {
    const avant = indexer(depart[t], t);
    const apres = indexer(arrivee[t], t);
    for (const cle of [...new Set([...avant.keys(), ...apres.keys()])].sort()) {
      const a = avant.get(cle);
      const b = apres.get(cle);
      if (b === undefined) {
        changements.push({ table: t, op: 'retirer', cle });
        resume.retraits += 1;
        retraits[t] += 1;
      } else if (a === undefined || canonique(a) !== canonique(b)) {
        changements.push({ table: t, op: 'poser', donnees: b });
        if (a === undefined) resume.ajouts += 1;
        else resume.modifications += 1;
        if (t === 'episodes' && a !== undefined && vignettesDe(a) !== vignettesDe(b)) vignettes += 1;
      }
    }
  }
  return { changements, resume, retraits, vignettes };
}

/** Le départ, une fois les changements appliqués : ce que fera le site, et ce que rejouera l'outil du poste (`03` § 6). */
export function appliquer(depart: Lignes, changements: readonly Changement[]): Lignes {
  const tables = indexDuDepart(depart);
  for (const c of changements) {
    if (c.op === 'retirer') tables[c.table].delete(c.cle);
    else tables[c.table].set(surLeDepart(c, tables).cle, c.donnees);
  }
  return Object.fromEntries(TABLES.map((t) => [t, [...tables[t].values()]])) as unknown as Lignes;
}

/** PR03-D22 : les tables qui perdent en vague, sauf celles que l'option ouvre. */
function vagues(depart: Lignes, arrivee: Lignes, d: ReturnType<typeof differences>, massifs: readonly Table[]): Bloquant[] {
  const bloquants: Bloquant[] = [];
  for (const t of TABLES) {
    const n = depart[t].length;
    const perdues = d.retraits[t] + (t === 'episodes' ? d.vignettes : 0);
    if (n === 0 || massifs.includes(t) || perdues <= PART_VAGUE * n) continue;
    const vignettes = t === 'episodes' && d.vignettes > 0 ? ` et ${d.vignettes} changement(s) de vignettes` : '';
    const quoi = arrivee[t].length === 0 ? 'table vidée' : `${d.retraits[t]} retrait(s)${vignettes} sur ${n} lignes de départ (${((100 * perdues) / n).toFixed(1).replace('.', ',')} %)`;
    bloquants.push({ regle: 'VAGUE', table: t, message: `${quoi}, au-delà de 25 % : --retraits-massifs ${t} pour le vouloir (PR03-D22)` });
  }
  return bloquants;
}

/** VIGN : un nom de vignette ne désigne qu'un SHA-256, dans l'arrivée et depuis le départ. */
function vignettesAmbigues(depart: Lignes, arrivee: Lignes): Bloquant[] {
  // Un nom, un seul bloquant (revue 1 de PR-03c, F10) : deux fichiers dans l'arrivée, sinon un autre qu'au départ.
  // La règle « un nom, un SHA-256 » est celle du site (`indexDesVignettes`, PR10-D7) ; la comparaison au départ reste ici.
  const { index, ambigus } = indexDesVignettes(arrivee);
  const avant = indexDesVignettes(depart).index;
  const bloquants: Bloquant[] = ambigus.map(({ nom, shas, guids }) => ({ regle: 'VIGN', table: 'episodes', cle: nom, champ: 'vignettes', message: `${nom} désigne ${shas.length} fichiers dans l’arrivée (épisodes ${guids.join(', ')})` }));
  for (const [nom, sha] of index) {
    const a = avant.get(nom);
    if (a !== undefined && a !== sha) bloquants.push({ regle: 'VIGN', table: 'episodes', cle: nom, champ: 'vignettes', message: `${nom} a changé d’octets depuis le départ (${a.slice(0, 12)}… → ${sha.slice(0, 12)}…) : le site garderait deux fichiers sous un nom` });
  }
  return bloquants;
}

/** PR03-D10 : les épisodes qui sortent, croisés avec les événements et `etat.retires` ; un bloquant par épisode. */
function sortiesSansCommande(depart: Lignes, arrivee: Lignes, finals: ReadonlyMap<string, string>, retires: ReadonlySet<string>, complet: boolean): Bloquant[] {
  const D = new Set(depart.episodes.map((e) => e.guid as string));
  const A = new Set(arrivee.episodes.map((e) => e.guid as string));
  const bloquants: Bloquant[] = [];
  for (const g of [...new Set([...D, ...finals.keys(), ...retires])].sort()) {
    const S = finals.get(g);
    const R = retires.has(g);
    const manque: string[] = [];
    let regle: string | undefined;
    if (D.has(g) && !A.has(g)) {
      if (S !== 'retire') manque.push('sans retirerEpisode dans le lot');
      if (!R) manque.push('absent de etat.retires');
      if (S === 'retabli' && R) manque.push('rétabli, et pourtant dans etat.retires');
      if (complet) manque.splice(0, manque.length, 'un renvoi complet ne retire aucun épisode : passer par un lot');
      if (manque.length > 0) regle = 'episode-sorti-sans-retrait';
    } else if (S === 'retire' && !R) [regle, manque[0]] = ['retrait-hors-etat', 'retiré par le lot, absent de etat.retires'];
    else if (S === 'retabli' && R) [regle, manque[0]] = ['retabli-dans-retires', 'rétabli par le lot, encore dans etat.retires'];
    else if (D.has(g) && R && S !== 'retire') [regle, manque[0]] = ['desaccord-etat-evenements', 'dans etat.retires, sans retirerEpisode dans le lot'];
    if (regle !== undefined) bloquants.push({ regle, table: 'episodes', cle: g, message: `${manque.join(' ; ')} (PR03-D10)` });
  }
  return bloquants;
}

const ATTENDU_AU_REGISTRE = { emise: 'vivant', vivante: 'vivant', supprimee: 'supprime', fusionnee: 'fusionne' } as const;

/**
 * PR03-D36 et D39 : les œuvres `absente` au départ que nomme un événement,
 * recoupées avec le registre ; les cibles d'une fusion ou d'une scission, que
 * le lot ne nomme pas autrement, doivent y être vivantes (revue 1, M1 et F2).
 */
function recouperRegistre(evenements: readonly Evenement[], depart: Lignes, finals: ReadonlyMap<string, { etat: string; vers?: string }>, registre?: Registre): Bloquant[] {
  const initiale = etatInitialOeuvre(depart);
  const absente = (id: string): boolean => initiale(id).etat === 'absente';
  const ids = [...new Set(evenements.flatMap((e) => ('id' in e && absente(e.id) ? [e.id] : [])))].sort();
  const cibles = [...new Set(evenements.flatMap((e) => (e.type === 'fusionner' ? [e.vers] : e.type === 'scinder' ? [e.depuis] : [])))]
    .filter((c) => absente(c) && !ids.includes(c)).sort();
  if (ids.length + cibles.length === 0) return [];
  if (registre === undefined) {
    const quoi = [ids.length > 0 ? `les événements de ${ids.join(', ')}` : '', cibles.length > 0 ? `les cibles ${cibles.join(', ')}` : ''].filter((x) => x !== '').join(' et ');
    return [{ regle: 'registre-requis', table: 'oeuvres', message: `${quoi}, absentes du départ, se recoupent avec le registre : --registre manque (PR03-D36, D39)` }];
  }
  const bloquants: Bloquant[] = [];
  const inconnu = (id: string): Bloquant => ({ regle: 'registre-inconnu', table: 'oeuvres', cle: id, message: 'identifiant inconnu du registre : jamais émis, ou mal tapé (PR03-D36)' });
  for (const c of cibles) {
    const inscrit = registre.ids.get(c);
    if (inscrit === undefined) bloquants.push(inconnu(c));
    else if (inscrit.etat !== 'vivant') bloquants.push({ regle: 'registre-desaccord', table: 'oeuvres', cle: c, message: `cible d’un événement du lot, le registre la dit « ${inscrit.etat} » au lieu de « vivant » (PR03-D39)` });
  }
  for (const id of ids) {
    const final = finals.get(id) as { etat: keyof typeof ATTENDU_AU_REGISTRE; vers?: string };
    const inscrit = registre.ids.get(id);
    const attendu = ATTENDU_AU_REGISTRE[final.etat];
    // Un événement refusé laisse l'œuvre `absente` : EVT-3 l'a déjà dit, un défaut ne compte qu'une fois (F8).
    if (attendu === undefined) continue;
    if (inscrit === undefined) bloquants.push(inconnu(id));
    else if (inscrit.etat !== attendu || inscrit.vers !== final.vers) {
      const a = `${attendu}${final.vers === undefined ? '' : ` vers ${final.vers}`}`;
      const r = `${inscrit.etat}${inscrit.vers === undefined ? '' : ` vers ${inscrit.vers}`}`;
      bloquants.push({ regle: 'registre-desaccord', table: 'oeuvres', cle: id, message: `le lot le laisse « ${a} », le registre le dit « ${r} » (PR03-D36)` });
    }
  }
  return bloquants;
}

const enBloquant = (p: ProblemeEvenement): Bloquant => ({ regle: p.regle, ...(p.identifiant === undefined ? {} : { cle: p.identifiant }), message: p.message });

export interface EntreeLot {
  depart: Lignes;
  arrivee: Lignes;
  etat: EtatPublication;
  evenements: unknown;
  base: Point;
  source: string;
  retraitsMassifs?: readonly Table[];
  registre?: Registre;
}

/** Les gardes communes au lot et à la migration : sorties d'épisodes, vagues, vignettes. */
function gardes(depart: Lignes, arrivee: Lignes, d: ReturnType<typeof differences>, finals: ReadonlyMap<string, string> | undefined, e: Pick<EntreeLot, 'etat' | 'retraitsMassifs'>): Bloquant[] {
  return [...sortiesSansCommande(depart, arrivee, finals ?? new Map(), e.etat.retires, finals === undefined), ...vagues(depart, arrivee, d, e.retraitsMassifs ?? []), ...vignettesAmbigues(depart, arrivee)];
}

/** Un lot de `base` à `base + 1` ; aucun corps sans aucun bloquant. */
export function calculerLot(e: EntreeLot): { corps?: CorpsLot; bloquants: Bloquant[] } {
  const d = differences(e.depart, e.arrivee);
  const lus = controlerEvenements(e.evenements);
  const bloquants = lus.problemes.map(enBloquant);
  const sequence = lireEnSequence(lus.evenements, e.depart, e.arrivee);
  const d10 = gardes(e.depart, e.arrivee, d, sequence.episodes, e);
  const repris = new Set(d10.filter((b) => b.table === 'episodes' && b.regle !== 'VAGUE' && b.regle !== 'VIGN').map((b) => b.cle));
  // Seuls les EVT-4 d'un épisode (`retire`) : une œuvre peut porter le même identifiant (revue 1, F5).
  bloquants.push(...sequence.problemes.filter((p) => !(p.regle === 'EVT-4' && p.etat === 'retire' && repris.has(p.identifiant))).map(enBloquant), ...d10);
  bloquants.push(...recouperRegistre(lus.evenements, e.depart, sequence.oeuvres, e.registre));
  if (bloquants.length > 0) return { bloquants: trierBloquants(bloquants) };
  const massifs = [...(e.retraitsMassifs ?? [])].sort();
  const resume = massifs.length > 0 ? { ...d.resume, retraitsMassifs: massifs } : d.resume;
  return {
    bloquants,
    corps: {
      v: 1, type: 'lot', modele: MODELE, source: e.source, base: e.base, apres: { numero: e.base.numero + 1, empreinte: empreinte(e.arrivee) },
      changements: d.changements, evenements: lus.evenements, resume,
    },
  };
}

/** Un retour ou une remise (PR07v-D15) : les lignes d'un export, un départ et un numéro d'arrivée donnés, sans les gardes du corpus. */
type EntreeExport = { motif: 'retour' | 'remise'; arrivee: Lignes; base: Point; numero: number; source: string };
type EntreeCorpus = Omit<EntreeLot, 'evenements' | 'registre' | 'depart' | 'base'> & ({ motif: 'premiere' } | { motif: 'migration'; depart: Lignes; base: Point });

/** Un renvoi complet : `premiere` sans départ, `migration` depuis l'export en ligne (PR03-D27) ; `retour` et `remise` depuis un export (D15). */
export function calculerComplet(e: EntreeCorpus | EntreeExport): { corps?: CorpsComplet; bloquants: Bloquant[] } {
  const depart = e.motif === 'migration' ? e.depart : (Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Lignes);
  const base = e.motif === 'premiere' ? { numero: 0, empreinte: EMPREINTE_VIDE } : e.base;
  const numero = 'numero' in e ? e.numero : base.numero + 1;
  const bloquants = !('numero' in e) ? gardes(depart, e.arrivee, differences(depart, e.arrivee), undefined, e)
    : numero > base.numero ? [] : [{ regle: 'numero', message: `l’arrivée n° ${numero} ne passe pas le départ n° ${base.numero} (03 § 2.5)` }];
  if (bloquants.length > 0) return { bloquants: trierBloquants(bloquants) };
  const lignes = Object.fromEntries(TABLES.map((t) => {
    const m = indexer(e.arrivee[t], t);
    return [t, [...m.keys()].sort().map((k) => m.get(k) as Json)];
  })) as unknown as Lignes;
  return { bloquants, corps: { v: 1, type: 'complet', modele: MODELE, source: e.source, motif: e.motif, base, apres: { numero, empreinte: empreinte(e.arrivee) }, lignes } };
}

/** `03` § 6 : les œuvres supprimées ou fusionnées au registre qu'un retour fait revenir ; aucune sans registre (PR07v-D116 : les épisodes, par le renouvellement). */
export function reapparitions(lignes: Lignes, registre?: Registre): { table: Table; cle: string; message: string }[] {
  const QUOI: Readonly<Record<string, string>> = { supprime: 'supprimée', fusionne: 'fusionnée' };
  return lignes.oeuvres.map((l) => l[CLE.oeuvres] as string).sort().flatMap((id) => {
    const q = QUOI[registre?.ids.get(id)?.etat ?? ''];
    return q === undefined ? [] : [{ table: 'oeuvres' as Table, cle: id, message: `œuvre ${q} au registre que le retour fait revenir` }];
  });
}

/** Les octets d'un envoi, compressés, et les plafonds qu'il dépasse (PR03-D13) : la limite, la taille, le plafond. */
export function controlerTaille(corps: CorpsLot | CorpsComplet, limites: Tailles, plafonds: Tailles): { octets: Buffer; compresse: Buffer; bloquants: Bloquant[] } {
  const octets = Buffer.from(canonique(corps), 'utf8');
  const compresse = compresser(octets);
  const nombre = corps.type === 'lot' ? corps.changements.length : TABLES.reduce((n, t) => n + corps.lignes[t].length, 0);
  const bloquants: Bloquant[] = [];
  const dire = (quoi: string, taille: number, limite: number, plafond: number): void =>
    void bloquants.push({ regle: 'PLAF', message: `${quoi} : ${taille}, au-delà de la limite ${limite} (plafond ${plafond}${limite < plafond ? ', quatre fois --mesure' : ''})` });
  if (nombre > LIGNES_MAX) dire('lignes de l’envoi', nombre, LIGNES_MAX, LIGNES_MAX);
  if (octets.length > limites.decompresse) dire('octets décompressés', octets.length, limites.decompresse, plafonds.decompresse);
  if (compresse.length > limites.compresse) dire('octets compressés', compresse.length, limites.compresse, plafonds.compresse);
  return { octets, compresse, bloquants };
}
