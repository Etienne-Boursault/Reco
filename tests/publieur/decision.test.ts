/**
 * VERIF-T (plan PR-07v § 4.4.3, § 7.5, § 19.0 et § 19.8.2, F10) : la table de décision de la
 * vérification, sur toutes les combinaisons de ses entrées quand `etat` est lue (la base, ses deux
 * empreintes, le site hors de sa base : instantané, copie, témoin, de l'envoi en cours, d'un envoi
 * abandonné de venus ou du poste ; l'envoi en cours, son arrivée lue ou illisible ; une observation
 * récente, un blocage, le modèle), puis les lectures sans réponse utile (V0) et le site sans C.
 * L'attendu est écrit ici à la main depuis le plan, **chaque ligne par une condition exclusive des
 * autres** (et non dans l'ordre de la table) : chaque combinaison a exactement une ligne, et `decider`
 * rend cette ligne, sa classe d'observation et sa cause comptée. Sans base de test.
 *
 * Revue 1 de 07v-4a (19/11, § 19.8) : les sorties de la reprise que la table ne connaissait pas, V1b
 * (l'envoi appliqué, pas confirmé), V1c (son arrivée illisible) et V2b (le témoin d'un envoi abandonné
 * de venus) ; V1 exige `eR = eE` et rien d'autre hors base (R-8) ; `retenir` (R-11).
 */
import { describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { decider, temoinDe } from '../../src/publieur/decision.ts';
import type { Connaissance, Decision, LigneDeVerification } from '../../src/publieur/decision.ts';
import { issueDuJuge, jugerRemise } from '../../src/publieur/remise.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import { retenir, suite } from '../../src/publieur/verifier.ts';
import type { EtatLu, Issue } from '../../src/publieur/reponses.ts';

const h = (c: string): string => c.repeat(64);
const E = { 40: h('4'), 41: h('a'), autre: h('f'), x: h('9') } as const;
const C = { numero: 41, empreinte: E[41] };
const CONNUS = new Map([[40, E[40]], [41, E[41]]]);
const VENUS = 'EnvoiDeVenusxxxxxxxxA';
const ABANDON = 'EnvoiAbandonnexxxxxxA';
const ID = { encours: VENUS, abandon: ABANDON, poste: 'EnvoiDuPostexxxxxxxxxA' } as const;

/** Une réponse d'`etat` complète, la base à C, rien hors de la base au-delà ; `plus` la change. */
function etat(plus: Partial<EtatLu> = {}): EtatLu {
  return SCHEMA_ETAT.parse({
    v: 1, source: 'un', modele: MODELE, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
    base: { statut: 'lue', numero: 41, empreinteEnregistree: E[41], empreinteRecalculee: E[41], modele: 1, publieLe: '2026-11-17T12:00:00.000Z', paquetMax: null },
    colonnesEnDesaccord: null, instantane: { numero: 41, empreinte: E[41], origine: 'base', publieLe: null }, copie: { classe: 'lue', numero: 41, empreinte: E[41] },
    temoin: { classe: 'lu', numero: 41, empreinte: E[41], envoiId: 'T' }, service: { etat: 'ok', causes: [] },
    limites: { compresse: 1, decompresse: 1, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false, ...plus,
  });
}
const lue = (e: EtatLu): Issue<EtatLu> => ({ conduite: 'confirmer', valeur: e });
/** La connaissance de venus : C, l'envoi `ABANDON` au registre, et `plus`. */
/** Les envois de venus connus, chacun à son arrivée (PR07v-D140) : ici nC + 1. */
const venus = (...ids: string[]): Map<string, number> => new Map(ids.map((i) => [i, 42]));
const savoir = (plus: Partial<Connaissance> = {}): Connaissance => {
  const enCours = plus.envoi === undefined ? [] : [plus.envoi];
  return { c: C, connus: CONNUS, enCours, deVenus: venus(ABANDON, ...enCours), recente: true, blocage: false, ...plus };
};

type Envoi = 'aucun' | 'connu' | 'illisible';
interface Site { nB: number; eE: 'egale' | 'autre'; eR: 'egale' | 'autre' | 'nulle'; i: number | null; cp: number | null; t: { n: number; de: keyof typeof ID } | null; modele: number }
interface Cas extends Site { envoi: Envoi; recente: boolean; blocage: boolean }

/** L'empreinte enregistrée « égale » : celle que venus connaît pour nB, le vide pour 0, E.x pour 42 (l'arrivée de l'envoi en cours) ou un numéro inconnu. */
const egale = (n: number): string => (n === 0 ? EMPREINTE_VIDE : n === 40 ? E[40] : n === 41 ? E[41] : E.x);
const ARRIVEE = { numero: 42, empreinte: E.x };

function etatDuSite(c: Site): EtatLu {
  const eE = c.eE === 'egale' ? egale(c.nB) : E.autre;
  const eR = c.eR === 'egale' ? eE : c.eR === 'autre' ? h('b') : null;
  return etat({
    modele: c.modele,
    base: { statut: 'lue', numero: c.nB, empreinteEnregistree: eE, empreinteRecalculee: eR, modele: 1, publieLe: '2026-11-17T12:00:00.000Z', paquetMax: null },
    instantane: c.i === null ? null : { numero: c.i, empreinte: E.x, origine: 'base', publieLe: null },
    copie: c.cp === null ? { classe: 'absente' } : { classe: 'lue', numero: c.cp, empreinte: E.x },
    temoin: c.t === null ? { classe: 'absent' } : { classe: 'lu', numero: c.t.n, empreinte: E.x, envoiId: ID[c.t.de] },
  });
}
const connaissanceDu = (c: Cas): Connaissance => savoir({
  envoi: c.envoi === 'aucun' ? undefined : VENUS, arrivee: c.envoi === 'connu' ? ARRIVEE : undefined, recente: c.recente, blocage: c.blocage,
});

/** L'attendu, une condition exclusive par ligne, écrite depuis le § 4.4.3, le § 19.0 et le § 19.8.2. */
function attendus(c: Cas): Decision[] {
  const nC = 41;
  const eE = c.eE === 'egale' ? egale(c.nB) : E.autre;
  const eRegal = c.eR === 'egale';
  // 2 : le modèle du code ; 1 : un site pas encore mis à jour.
  const M = c.modele === 2;
  const enCours = c.envoi !== 'aucun';
  // Un envoi de venus connu : l'abandonné du registre, ou celui en cours (s'il y en a un).
  const deVenus = c.t !== null && (c.t.de === 'abandon' || (c.t.de === 'encours' && enCours));
  const temoinExclu = c.t !== null && c.t.n === nC + 1 && deVenus;
  const horsBase = (c.i ?? 0) > nC || (c.cp ?? 0) > nC || (c.t !== null && c.t.n > nC && !temoinExclu);
  const aC = c.nB === nC && eE === E[41] && eRegal;
  const v1 = M && aC && !horsBase && temoinExclu && c.t?.de === 'encours';
  const v2b = M && aC && !horsBase && temoinExclu && c.t?.de === 'abandon';
  const v2 = M && aC && !horsBase && !temoinExclu;
  const enAvance = M && c.nB > nC && eRegal;
  const v1c = enAvance && c.envoi === 'illisible';
  const v1b = enAvance && c.envoi === 'connu' && c.nB === 42 && eE === E.x;
  const v3 = enAvance && !v1c && !v1b;
  const v4 = M && !aC && !enAvance && horsBase;
  const s5 = c.nB === 0 || (c.nB > 0 && c.nB < nC && CONNUS.has(c.nB)) || (c.nB === nC && (!eRegal || eE !== E[41]));
  const reste = M && !aC && !enAvance && !horsBase;
  const lignes: [boolean, Decision][] = [
    [!M, { ligne: 'V0b', classe: 'anomalie', cause: 'modele' }],
    [v1, { ligne: 'V1', classe: 'conforme' }],
    [v2b, { ligne: 'V2b', classe: 'conforme' }],
    [v2, { ligne: 'V2', classe: 'conforme' }],
    [M && aC && horsBase, { ligne: 'V4', classe: 'anomalie' }],
    [v1c, { ligne: 'V1c', classe: 'avance' }],
    [v1b, { ligne: 'V1b', classe: 'anomalie' }],
    [v3, { ligne: 'V3', classe: 'avance' }],
    [v4, { ligne: 'V4', classe: 'anomalie' }],
    [reste && s5 && c.recente && !c.blocage && !enCours, { ligne: 'V5', classe: 'anomalie' }],
    [reste && s5 && !c.recente, { ligne: 'V5b', classe: 'anomalie' }],
    [reste && s5 && c.recente && c.blocage, { ligne: 'V5c', classe: 'anomalie' }],
    [reste && s5 && c.recente && !c.blocage && enCours, { ligne: 'V5d', classe: 'anomalie' }],
    [reste && !s5, { ligne: 'V6', classe: 'anomalie' }],
  ];
  return lignes.filter(([vrai]) => vrai).map(([, d]) => d);
}

const TEMOINS: Site['t'][] = [null, { n: 41, de: 'poste' }, { n: 42, de: 'encours' }, { n: 42, de: 'abandon' }, { n: 42, de: 'poste' }, { n: 43, de: 'encours' }, { n: 43, de: 'abandon' }];
function* sites(): Generator<Site> {
  for (const nB of [0, 39, 40, 41, 42]) for (const eE of ['egale', 'autre'] as const) for (const eR of ['egale', 'autre', 'nulle'] as const) {
    for (const i of [null, 40, 41, 42]) for (const cp of [null, 40, 41, 42]) for (const t of TEMOINS) for (const modele of [1, 2]) yield { nB, eE, eR, i, cp, t, modele };
  }
}

describe('D128 : la suite d’un abandon, dite par la ligne de décision (V1-28)', () => {
  it('D128 : V5 à V5d, la remise d’abord, puis une nouvelle approbation (R-10) ; V2b, la remise d’abord (T2-1) ; V3, la récupération ; V4, le poste ; V6, rien ; les autres lignes gardent « une nouvelle approbation »', () => {
    // R-6 (revue 1 de 07v-4b) : chaque ligne nomme l'alerte qu'elle écrit vraiment (remise, remise-incertaine, blocage).
    expect(suite('V5')).toBe(' : la vérification voit la base à remettre (V5) : d’abord la publication confirmée remise (voir l’alerte remise de la vérification), puis une nouvelle approbation pour ces changements');
    expect(suite('V5b')).toBe(' : la vérification voit la base à remettre sans observation récente (V5b) : d’abord la bonne publication remise (voir l’alerte remise-incertaine), puis une nouvelle approbation pour ces changements');
    expect(suite('V5c')).toBe(' : la vérification voit la base à remettre sous un blocage (V5c) : d’abord le blocage levé et la publication confirmée remise (voir l’alerte blocage), puis une nouvelle approbation pour ces changements');
    expect(suite('V5d')).toBe(' : la vérification voit la base à remettre, un envoi encore en cours (V5d) : d’abord la publication confirmée remise (voir l’alerte remise, « remise différée »), puis une nouvelle approbation pour ces changements');
    expect(suite('V3')).toBe(' : la vérification voit le site en avance (V3) : récupérer d’abord les publications faites ailleurs');
    expect(suite('V4')).toBe(' : la vérification voit une publication inconnue hors de la base (V4) : republier depuis le poste');
    expect(suite('V6')).toBe(' : la vérification voit un historique inexplicable (V6) : aucune action');
    // T2-1 (PR07v-D137) : V2b, le témoin de l'envoi resté sur le site, refuse tout lot (BR3) : la remise d'abord.
    expect(suite('V2b')).toBe(' : la vérification voit le témoin de cet envoi resté sur le site (V2b) : aucune publication ne passe tant que ce témoin reste sur le site : voir l’alerte temoin');
    // T3-1 (PR07v-D160) : la suite ne connaît pas C ; sans publication confirmée, V2b n'a rien à remettre : aucune commande promise.
    expect(suite('V2b')).not.toMatch(/renvoyer --remise/);
    for (const l of ['V0', 'V0b', 'V1', 'V1b', 'V1c', 'V2'] as const) expect(suite(l), l).toBe(' : une nouvelle approbation est demandée');
  });

  it('R-11 : retenir garde l’alerte d’abandon sans sa fin « une nouvelle approbation » ; une alerte d’abandon d’une autre forme, et toute autre cause, partent telles quelles', () => {
    const vues: string[] = [];
    const retenues: string[] = [];
    const p = retenir({ signaler: (cause, texte) => (vues.push(`${cause} : ${texte}`), true) }, retenues);
    expect(p.signaler('abandon', 'approbation A abandonnée (abandonner depart) : une nouvelle approbation est demandée')).toBe(true);
    expect(p.signaler('abandon', 'une autre forme')).toBe(true);
    expect(p.signaler('envoi', 'un texte : une nouvelle approbation est demandée')).toBe(true);
    expect([retenues, vues]).toEqual([['approbation A abandonnée (abandonner depart)'], ['abandon : une autre forme', 'envoi : un texte : une nouvelle approbation est demandée']]);
  });
});

describe('VERIF-T : la table de décision, toute entière', () => {
  it('VERIF-T : chaque combinaison des entrées, `etat` lue, a une seule ligne, et decider rend cette ligne, sa classe et sa cause', () => {
    let n = 0;
    const vues = new Set<string>();
    for (const s of sites()) {
      const lu = lue(etatDuSite(s));
      for (const envoi of ['aucun', 'connu', 'illisible'] as const) for (const recente of [false, true]) for (const blocage of [false, true]) {
        const c: Cas = { ...s, envoi, recente, blocage };
        const a = attendus(c);
        const dit = JSON.stringify(c);
        expect(a, dit).toHaveLength(1);
        expect(decider(connaissanceDu(c), lu), dit).toEqual(a[0]);
        vues.add(a[0].ligne);
        n += 1;
      }
    }
    expect(n).toBe(5 * 2 * 3 * 4 * 4 * 7 * 2 * 3 * 2 * 2);
    expect([...vues].sort()).toEqual(['V0b', 'V1', 'V1b', 'V1c', 'V2', 'V2b', 'V3', 'V4', 'V5', 'V5b', 'V5c', 'V5d', 'V6']);
  });

  it('V0 : etat sans réponse utile, en défaut, la base en erreur, ou les publications refusées : rien, la classe et la cause de chacun, quelle que soit la connaissance', () => {
    const cas: [Issue<EtatLu>, Decision][] = [
      [{ conduite: 'reessayer', code: 'reseau', cause: 'injoignable' }, { ligne: 'V0', cause: 'injoignable' }],
      [{ conduite: 'reessayer', code: 'rythme', cause: 'rythme' }, { ligne: 'V0', cause: 'rythme' }],
      [{ conduite: 'defaut', code: 'source', cause: 'configuration' }, { ligne: 'V0' }],
      [lue(etat({ base: { statut: 'erreur', motif: 'sans-ligne-d-etat' } })), { ligne: 'V0', classe: 'base-en-erreur', cause: 'base' }],
      [lue(etat({ base: { statut: 'erreur', motif: 'x' }, publicationsPermises: false })), { ligne: 'V0', classe: 'base-en-erreur', cause: 'base' }],
      [lue(etat({ publicationsPermises: false })), { ligne: 'V0', classe: 'anomalie', cause: 'publications-refusees' }],
      // V0 passe avant V0b : un modèle autre et publications refusées, c'est d'abord le refus.
      [lue(etat({ publicationsPermises: false, modele: 1 })),{ ligne: 'V0', classe: 'anomalie', cause: 'publications-refusees' }],
    ];
    for (const [lu, d] of cas) {
      for (const recente of [false, true]) for (const blocage of [false, true]) for (const envoi of [undefined, VENUS]) {
        expect(decider(savoir({ envoi, recente, blocage }), lu), JSON.stringify(lu)).toEqual(d);
      }
    }
  });

  it('les sorties de la règle : V5 ne voit jamais un site au-delà de C (D42) ; baseEnRetard et catalogueFerme ne changent aucune ligne', () => {
    const k = savoir();
    const base = (numero: number, eR: string | null, eE = E.x) => ({ statut: 'lue' as const, numero, empreinteEnregistree: eE, empreinteRecalculee: eR, modele: 1, publieLe: 'x', paquetMax: null });
    expect(decider(k, lue(etat({ base: base(42, null) }))).ligne).toBe('V6');
    expect(decider(k, lue(etat({ base: base(42, h('b')) }))).ligne).toBe('V6');
    expect(decider(k, lue(etat({ base: base(40, E[40], E[40]), baseEnRetard: true, catalogueFerme: true }))).ligne).toBe('V5');
    expect(decider(k, lue(etat({ catalogueFerme: true }))).ligne).toBe('V2');
  });

  it('les sorties de la reprise (§ 19.8.2) : le témoin d’un envoi inconnu de venus compte hors base ; V1b exige l’arrivée exacte (numéro et empreinte) ; V2b vaut pour un témoin à nC + 1 seulement, et jamais pour celui d’un second envoi en cours (T2-6)', () => {
    const temoin = (n: number, envoiId: string) => ({ classe: 'lu' as const, numero: n, empreinte: E.x, envoiId });
    const base = (numero: number, eE: string) => ({ statut: 'lue' as const, numero, empreinteEnregistree: eE, empreinteRecalculee: eE, modele: 1, publieLe: 'x', paquetMax: null });
    const sans = { instantane: null, copie: { classe: 'absente' as const } };
    // Le témoin d'un envoi que venus ne connaît pas (le poste) compte hors base : V4.
    expect(decider(savoir({ deVenus: new Map() }), lue(etat({ ...sans, temoin: temoin(42, ABANDON) }))).ligne).toBe('V4');
    expect(decider(savoir(), lue(etat({ ...sans, temoin: temoin(42, ABANDON) })))).toEqual({ ligne: 'V2b', classe: 'conforme' });
    expect(decider(savoir(), lue(etat({ ...sans, temoin: temoin(43, ABANDON) }))).ligne).toBe('V4');
    const enCours = savoir({ envoi: VENUS, arrivee: ARRIVEE });
    expect(decider(enCours, lue(etat({ ...sans, temoin: temoin(42, VENUS), base: base(42, E.x) })))).toEqual({ ligne: 'V1b', classe: 'anomalie' });
    expect(decider(enCours, lue(etat({ ...sans, temoin: temoin(42, VENUS), base: base(42, E.autre) })))).toEqual({ ligne: 'V3', classe: 'avance' });
    expect(decider(savoir({ envoi: VENUS, arrivee: { numero: 43, empreinte: E.x } }), lue(etat({ ...sans, base: base(42, E.x) }))).ligne).toBe('V3');
    // T2-6 : deux envois en cours (l'arrêt D125 déjà alerté) : le témoin du second n'est pas celui d'un envoi abandonné (V1, pas V2b).
    const deux = savoir({ envoi: VENUS, enCours: [VENUS, ID.poste], deVenus: venus(ABANDON, VENUS, ID.poste) });
    expect(decider(deux, lue(etat({ ...sans, temoin: temoin(42, ID.poste) })))).toEqual({ ligne: 'V1', classe: 'conforme' });
    // R-8 : V1 exige eR = eE ; un site à C incohérent, l'envoi en cours, la base à remettre attend (V5d).
    expect(decider(enCours, lue(etat({ ...sans, temoin: temoin(42, VENUS), base: { ...base(41, E[41]), empreinteRecalculee: null } }))).ligne).toBe('V5d');
  });

  it('sans C : un site neuf (n° 0, empreinte vide) est V2 ; la base en retard ou altérée sans C n’a pas les signes S5 (rien à remettre) : V6 ; en avance : V3 ; un témoin au-delà : V4', () => {
    const k: Connaissance = { connus: new Map(), enCours: [], deVenus: new Map(), recente: true, blocage: false };
    const base = (numero: number, eE: string, eR: string | null) => ({ statut: 'lue' as const, numero, empreinteEnregistree: eE, empreinteRecalculee: eR, modele: 1, publieLe: 'x', paquetMax: null });
    const neuf = { instantane: null, copie: { classe: 'absente' as const }, temoin: { classe: 'absent' as const } };
    expect(decider(k, lue(etat({ ...neuf, base: base(0, EMPREINTE_VIDE, EMPREINTE_VIDE) })))).toEqual({ ligne: 'V2', classe: 'conforme' });
    expect(decider(k, lue(etat({ ...neuf, base: base(0, EMPREINTE_VIDE, h('b')) })))).toEqual({ ligne: 'V6', classe: 'anomalie' });
    expect(decider(k, lue(etat({ ...neuf, base: base(0, E.x, E.x) })))).toEqual({ ligne: 'V6', classe: 'anomalie' });
    expect(decider(k, lue(etat({ ...neuf, base: base(3, E.x, E.x) })))).toEqual({ ligne: 'V3', classe: 'avance' });
    expect(decider(k, lue(etat({ ...neuf, base: base(0, EMPREINTE_VIDE, EMPREINTE_VIDE), copie: { classe: 'lue', numero: 1, empreinte: E.x } })))).toEqual({ ligne: 'V4', classe: 'anomalie' });
  });
  it('PR07v-D140 : le témoin d’une remise de venus compte à l’arrivée de cette remise, pas à nC + 1 : en cours, V1 ; abandonnée, V2b ; la base vide sous lui, V5d ; à un autre numéro que son arrivée, V4', () => {
    const R = 'RemiseDeVenusxxxxxxxxA';
    const t43 = (envoiId: string) => ({ instantane: null, copie: { classe: 'absente' as const }, temoin: { classe: 'lu' as const, numero: 43, empreinte: E[41], envoiId } });
    const vide = { statut: 'lue' as const, numero: 0, empreinteEnregistree: EMPREINTE_VIDE, empreinteRecalculee: EMPREINTE_VIDE, modele: 1, publieLe: 'x', paquetMax: null };
    const avecR = (enCours: string[]) => savoir({ envoi: enCours[0], enCours, arrivee: enCours.length > 0 ? { numero: 43, empreinte: E[41] } : undefined, deVenus: new Map([[ABANDON, 42], [R, 43]]) });
    expect(decider(avecR([R]), lue(etat(t43(R))))).toEqual({ ligne: 'V1', classe: 'conforme' });
    expect(decider(avecR([]), lue(etat(t43(R))))).toEqual({ ligne: 'V2b', classe: 'conforme' });
    expect(decider(avecR([R]), lue(etat({ ...t43(R), base: vide })))).toEqual({ ligne: 'V5d', classe: 'anomalie' });
    expect(decider(avecR([]), lue(etat(t43(ABANDON))))).toEqual({ ligne: 'V4', classe: 'anomalie' });
    // Un témoin à nC, celui de C elle-même (son envoi au registre, à son arrivée) : rien hors base, V2.
    const t41 = { ...t43('CdeVenusxxxxxxxxxxxxxA'), temoin: { classe: 'lu' as const, numero: 41, empreinte: E[41], envoiId: 'CdeVenusxxxxxxxxxxxxxA' } };
    expect(decider(savoir({ deVenus: new Map([['CdeVenusxxxxxxxxxxxxxA', 41]]) }), lue(etat(t41)))).toEqual({ ligne: 'V2', classe: 'conforme' });
  });
});

describe('JUGE-T : le juge d’une remise coupée (plan § 20.8.2, F10 ; R-1, R-2 et E-4 de la revue 1 de 07v-4b)', () => {
  it('JUGE-T : chaque sortie de la vérification a son issue : attendre sous V0, V0b et les lignes impossibles ; renvoyer sous V5 et V2b à la même C ; abandonner sans compte sous V2, V5b ou une autre C ; abandonner et compter sous V3, V4, V6', () => {
    // [l'issue, l'arrivée à l'empreinte de C ; l'issue, une autre C ; compté, à la même C]
    const attendu: Record<LigneDeVerification, [string, string, boolean]> = {
      V0: ['attendre', 'attendre', false], V0b: ['attendre', 'attendre', false], V1: ['attendre', 'attendre', false], V1b: ['attendre', 'attendre', false],
      V1c: ['attendre', 'attendre', false], V5c: ['attendre', 'attendre', false], V5d: ['attendre', 'attendre', false],
      V5: ['renvoyer', 'abandonner', false], V2b: ['renvoyer', 'abandonner', false], V2: ['abandonner', 'abandonner', false], V5b: ['abandonner', 'abandonner', false],
      V3: ['abandonner', 'abandonner', true], V4: ['abandonner', 'abandonner', true], V6: ['abandonner', 'abandonner', true],
    };
    for (const [l, [meme, autre, compte]] of Object.entries(attendu) as [LigneDeVerification, [string, string, boolean]][]) {
      expect([issueDuJuge(l, true, 41).faire, issueDuJuge(l, false, 41).faire, issueDuJuge(l, true, 41).compte, issueDuJuge(l, false, 41).compte], l).toEqual([meme, autre, compte, false]);
    }
    expect(issueDuJuge('V0', true, 41).pourquoi).toBe('le site ne se juge pas (V0) : on ne sait pas si elle est passée ; elle attend la vérification suivante');
    expect(issueDuJuge('V2', true, 41).pourquoi).toBe('le site est revenu de lui-même à la publication n° 41 (V2) : ce n’est pas un échec de la remise');
    expect(issueDuJuge('V5b', true, 41).pourquoi).toBe('elle n’est pas passée, et sans observation récente la vérification ne remet plus d’elle-même (V5b : voir l’alerte remise-incertaine) ; ce n’est pas un échec de la remise');
    expect(issueDuJuge('V3', true, 41).pourquoi).toBe('le site ne montre plus la base à remettre (V3)');
    expect(issueDuJuge('V5', false, 41).pourquoi).toBe('la publication confirmée n’est plus celle qu’elle remet (n° 41) : ce n’est pas un échec de la remise');
  });

  it('JUGE-T : une ligne par appelant : sans observation récente, ou sous un blocage, la remise automatique ne se renvoie pas et la manuelle (renvoyer --remise) se renvoie ; la base en erreur, les deux attendent ; la connaissance d’avant la reprise, cette remise mise à part', () => {
    const vide = { statut: 'lue' as const, numero: 0, empreinteEnregistree: EMPREINTE_VIDE, empreinteRecalculee: EMPREINTE_VIDE, modele: 1, publieLe: 'x', paquetMax: null };
    const aVider = etat({ instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' }, base: vide });
    const auto = { apres: { numero: 42, empreinte: E[41] } };
    const manuelle = { ...auto, manuelle: true as const };
    const issues = (k: Connaissance, v: EtatLu) => [jugerRemise(k, v, auto).faire, jugerRemise(k, v, manuelle).faire];
    expect(issues(savoir(), aVider)).toEqual(['renvoyer', 'renvoyer']);
    expect(issues(savoir({ recente: false }), aVider)).toEqual(['abandonner', 'renvoyer']);
    expect(issues(savoir({ blocage: true }), aVider)).toEqual(['attendre', 'renvoyer']);
    expect(issues(savoir({ recente: false }), etat({ base: { statut: 'erreur', motif: 'injoignable' } }))).toEqual(['attendre', 'attendre']);
    expect(issues(savoir(), etat({ instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' } }))).toEqual(['abandonner', 'abandonner']);
    expect(jugerRemise(savoir({ recente: false }), aVider, auto).compte).toBe(false);
    // Sans C (un registre perdu après l'écriture de la remise) : elle ne remet plus la publication confirmée, abandonnée sans compte.
    expect(jugerRemise(savoir({ c: undefined }), aVider, auto)).toMatchObject({ faire: 'abandonner', compte: false, pourquoi: 'la publication confirmée n’est plus celle qu’elle remet (n° 0) : ce n’est pas un échec de la remise' });
  });
});

describe('TEMOIN-T : ce que le témoin du site dit d’un envoi de venus (revue 2 de 07v-4b, T2-1, PR07v-D155, D156)', () => {
  it('TEMOIN-T : il porte l’envoi, ne se lit pas (comme s’il le portait : rien ne se retire), ou ne le porte pas (un autre envoi, ou absent : l’envoi peut se retirer)', () => {
    expect(temoinDe(etat({ temoin: { classe: 'lu', numero: 42, empreinte: E.x, envoiId: VENUS } }), VENUS)).toEqual({ retirer: false, dit: `porte l’envoi ${VENUS}` });
    expect(temoinDe(etat({ temoin: { classe: 'illisible' } }), VENUS)).toEqual({ retirer: false, dit: 'ne se lit pas' });
    expect(temoinDe(etat({ temoin: { classe: 'lu', numero: 42, empreinte: E.x, envoiId: ABANDON } }), VENUS)).toEqual({ retirer: true, dit: `ne porte pas l’envoi ${VENUS}` });
    expect(temoinDe(etat({ temoin: { classe: 'absent' } }), VENUS)).toEqual({ retirer: true, dit: `ne porte pas l’envoi ${VENUS}` });
  });
});
