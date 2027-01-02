/**
 * La seule porte vers les chiffres de la page /bord (BORD B, tranche B3,
 * 2026-12-01).
 *
 * Ce module ne relit rien à sa façon : il se sert de la lecture, des comptes,
 * des sondes et du tri d'`agregat.ts` et de `classement.ts`, et n'ajoute que
 * ce que `agreger` ne sait pas faire (deux lectures qui comptent chacune à sa
 * manière finissent par diverger : familles F2 et F10 du registre des constats).
 *
 * LE FILTRE PAR CLASSE
 *   - `confirmes` (défaut, décision « MQ-2 A » du 2026-12-01) : les seules
 *     visites de visiteurs confirmés par un signal. Avant la bascule du tri,
 *     personne n'est confirmable : ces jours ne comptent rien.
 *   - `tout` : toutes les personnes (ni robot, ni sans langue), comme `agreger`.
 *     Pages, provenances, pays, langues, 404, appareils et systèmes lui sont égaux.
 *   - `avec-robots` : toutes les lignes de visite, robots compris (« tout, robots
 *     compris » de l'onglet Audience de /bord, décision du 2026-12-01).
 *
 * LES CLICS VERS LES PLATEFORMES n'ont aucun identifiant de visiteur : ils ne
 * se filtrent pas par classe (F10). `clicsFiltrables` le dit dans la sortie, pour
 * que la page écrive « tous les clics » sous le filtre « confirmés ».
 *
 * LES DURÉES. Une ligne `fin` n'a pas d'`hebergeur` : elle se rattache à une
 * visite RETENUE par le filtre, du même jour, par `visiteur` et `chemin`, à une
 * heure près (comme le signal, `classement.ts`). Une seule fin par visiteur et
 * par chemin et par jour, la première : un client forgé qui en envoie trente ne
 * pèse pas trente. La page préchargée au survol, puis affichée, envoie sa fin :
 * les lignes de préchargement réussies (statut < 400) accueillent donc des fins,
 * sans compter comme visites. Sans visite correspondante (robot écarté, autre
 * page, visiteur nul, hors fenêtre), la fin est ignorée.
 *
 * Trois états, jamais 0 % sans mesure (F22) : `pas-mesure` (aucune ligne `fin`
 * sur la période), `non-rattachable` (des fins, aucune rattachée : empreinte
 * absente, robot, hors fenêtre) et `mesure` (au moins une fin rattachée).
 * `mesure` n'est vrai que dans ce dernier cas. « A interagi » s'affiche ; il ne
 * trie pas.
 *
 * LES LISTES COUPÉES (F23) sont toutes triées par compte décroissant puis par
 * clé, et chacune porte le total de ses éléments distincts (`…Distinctes`).
 */
import {
  compter,
  compterTout,
  compterVisiteurs,
  estConsultation,
  estHumaine,
  estInterne,
  estSonde,
  joursDisponibles,
  lireJsonl,
  periodeLue,
  type Clic,
  type Compte,
  type Visite,
} from './agregat';
import {
  classer,
  cheminNormalise,
  dateDeBascule,
  estSignal,
  estVisite,
  type Signal,
} from './classement';
import { compterJour, parts, sommer, type Brut, type Part } from './parcours';
import { TRANCHES } from './signal.mjs';
import { join } from 'node:path';

export type ClasseDemandee = 'confirmes' | 'tout' | 'avec-robots';

/** Une ligne de fin de visite (`derive.mjs`, `evenementDeFin`). */
interface Fin {
  nature: 'fin';
  ts: string;
  chemin: string;
  tranche: string;
  interagi: boolean;
  visiteur: string | null;
}

export interface PartInteraction {
  oui: number;
  total: number;
  pct: number;
}

export interface JourVisiteurs {
  jour: string;
  visiteurs: number | null;
}

export interface Durees {
  /** `pas-mesure` : aucune fin ; `non-rattachable` : des fins, aucune rattachée ; `mesure`. */
  etat: 'pas-mesure' | 'non-rattachable' | 'mesure';
  /** Vrai seulement avec au moins une fin rattachée (jamais « mesuré » à vide). */
  mesure: boolean;
  /** Les fins rattachées à une visite retenue par le filtre. */
  rattachees: number;
  /** Les quatre tranches, dans l'ordre, y compris à 0. */
  tranches: Compte[];
  /** `null` sans fin rattachée : jamais 0 %. */
  interagi: PartInteraction | null;
}

export interface AgregatVisite {
  classe: ClasseDemandee;
  du: string | null;
  au: string | null;
  bascule: string | null;
  pagesVues: number;
  visiteurs: number;
  /**
   * Les visiteurs de chaque jour de la période, du plus ancien au plus récent, jours sans
   * fichier compris : `null` = inconnu (jour sans mesure, ou « confirmés » avant la bascule
   * du tri où personne n'est confirmable), jamais 0 (F22).
   */
  jours: JourVisiteurs[];
  /** La part de revenants parmi les confirmés (`parcours.ts`) ; `null` sous le seuil : jamais 0 %. */
  revenants: Part | null;
  topPages: Compte[];
  pagesDistinctes: number;
  /**
   * La provenance compte des ARRIVÉES, pas des pages vues (décision du 2026-12-02) : pour chaque visiteur
   * d'un jour, la provenance de sa première page du jour. La navigation interne (`null` dans la mesure)
   * ne se mêle donc pas aux gens qui ont tapé l'adresse.
   */
  provenances: Compte[];
  provenancesDistinctes: number;
  /** Les arrivées des provenances au-delà de la coupe de `provenances` (la part « autres » de la barre). */
  provenancesAutres: number;
  /** Les arrivées sans provenance ou venues de nos domaines : « adresse tapée ou favori ». */
  sansProvenance: number;
  /**
   * Le nombre d'arrivées : un visiteur et un jour, avec au moins une page vue. `provenances`, `provenancesAutres`
   * et `sansProvenance` en font le total. Une visite sans identifiant de visiteur n'est pas comptée
   * (raccourci : son jour d'arrivée ne se lit pas ; sous « robots compris » le total peut être plus petit que les pages vues).
   */
  arrivees: number;
  appareils: Compte[];
  systemes: Compte[];
  langues: Compte[];
  languesDistinctes: number;
  paysConnus: Compte[];
  paysDistincts: number;
  /** Les pages vues des pays au-delà de la coupe de `paysConnus` (la part « autres » de la barre). */
  paysAutres: number;
  paysIndisponible: boolean;
  erreurs404: Compte[];
  erreurs404Distinctes: number;
  /** Toutes les requêtes 404 de la période, sondes exclues : la somme de la liste entière, pas des 12 premières. */
  erreurs404Total: number;
  sondes: number;
  plateformes: Compte[];
  plateformesDistinctes: number;
  /** Toujours `false` : un clic ne porte pas de visiteur, il se compte en entier. */
  clicsFiltrables: false;
  durees: Durees;
}

const estFin = (ligne: object): ligne is Fin => (ligne as { nature?: string }).nature === 'fin';

/** Une fin se rattache à sa visite à une heure près, comme le signal (`classement.ts`). */
const FENETRE_FIN_MS = 3_600_000;

/**
 * Chaque jour civil de la fenêtre, du premier (`depuis`) au jour d'aujourd'hui (ou au dernier jour lu
 * s'il lui est postérieur) : un jour sans fichier de visites vaut `null` (inconnu), au début comme à
 * la fin de la fenêtre.
 */
function joursDeLaPeriode(depuis: string, aujourdhui: Date, lus: string[], parJour: Map<string, number | null>): JourVisiteurs[] {
  const resultat: JourVisiteurs[] = [];
  const dernier = [aujourdhui.toISOString().slice(0, 10), ...lus].sort().at(-1)!;
  const fin = Date.parse(`${dernier}T00:00:00Z`);
  for (let t = Date.parse(`${depuis}T00:00:00Z`); t <= fin; t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    resultat.push({ jour, visiteurs: parJour.get(jour) ?? null });
  }
  return resultat;
}

export function agregerVisite({
  racine,
  sourceId,
  nbJours = 30,
  aujourdhui = new Date(),
  hoteDuSite = null,
  classe = 'confirmes',
}: {
  racine: string;
  sourceId: string | string[];
  nbJours?: number;
  aujourdhui?: Date;
  hoteDuSite?: string | null;
  classe?: ClasseDemandee;
}): AgregatVisite {
  const { dossiers, jours, depuis } = periodeLue(racine, sourceId, nbJours, aujourdhui);
  // Les jours qui ont un fichier de VISITES : un jour qui n'a que des clics n'a aucune mesure de visiteurs.
  const avecVisites = new Set(dossiers.flatMap((d) => joursDisponibles(d.visites)));
  const lus = jours.map((jour) => {
    const lignes = dossiers.flatMap((d) => lireJsonl<object>(join(d.visites, `${jour}.jsonl`)));
    return {
      jour,
      v: lignes.filter(estVisite) as Visite[],
      signaux: lignes.filter(estSignal) as Signal[],
      fins: lignes.filter(estFin),
      clics: dossiers.flatMap((d) => lireJsonl<Clic>(join(d.clics, `${jour}.jsonl`))),
    };
  });
  const bascule = dateDeBascule(lus.map((l) => ({ jour: l.jour, signaux: l.signaux.length })));

  const retenues: Visite[] = []; // les visites des personnes du filtre
  const introuvables: Visite[] = [];
  const clics: Clic[] = [];
  const tranches: string[] = [];
  const interagis: boolean[] = [];
  const arrivees: (string | null)[] = []; // la provenance de la première page de chaque visiteur, jour par jour
  let visiteurs = 0;
  const parJour = new Map<string, number | null>();
  const brutsParcours: Brut[] = [];
  let nbFins = 0;

  for (const { jour, v, signaux, fins, clics: c } of lus) {
    const classes = bascule !== null && jour >= bascule ? classer(v, signaux) : null;
    const dujour =
      classe === 'confirmes'
        ? v.filter((_, i) => classes?.[i] === 'confirme')
        : classe === 'avec-robots'
          ? v
          : classes
            ? v.filter((_, i) => classes[i] !== 'robot')
            : v.filter(estHumaine);
    retenues.push(...dujour);
    const premieres = new Map<string, Visite>();
    for (const x of dujour.filter(estConsultation)) {
      const p = x.visiteur ? premieres.get(x.visiteur) : undefined;
      if (x.visiteur && (!p || Date.parse(x.ts) < Date.parse(p.ts))) premieres.set(x.visiteur, x);
    }
    arrivees.push(...[...premieres.values()].map((x) => (estInterne(x.provenance, hoteDuSite) ? null : x.provenance)));
    // Sous « tout », les 404 et les sondes viennent de toutes les lignes, robots compris, comme `agreger`.
    introuvables.push(...(classe === 'confirmes' ? dujour : v).filter((x) => x.statut === 404));
    const duJour = compterVisiteurs(dujour);
    visiteurs += duJour;
    // Avant la bascule, « confirmés » ne compte rien faute de tri : inconnu, pas 0.
    // Sans fichier de visites (que des clics ce jour-là), pas de mesure de visiteurs : inconnu, pas 0.
    parJour.set(jour, !avecVisites.has(jour) || (classe === 'confirmes' && classes === null) ? null : duJour);
    // Les revenants se lisent sur les seuls confirmés, quel que soit le filtre (`parcours.ts`).
    brutsParcours.push(compterJour(v, classes, signaux, []));
    clics.push(...c);

    nbFins += fins.length;
    // Les visites qui accueillent une fin : les consultations et les préchargements réussis
    // (la page préchargée au survol, puis affichée, envoie sa fin).
    const pages = new Map<string, number[]>();
    for (const x of dujour.filter((y) => y.statut < 400)) {
      const cle = `${x.visiteur}|${cheminNormalise(x.chemin)}`;
      pages.set(cle, [...(pages.get(cle) ?? []), Date.parse(x.ts)]);
    }
    const prises = new Set<string>(); // une fin au plus par visiteur et par chemin : la première
    for (const f of fins) {
      if (!f.visiteur || !TRANCHES.includes(f.tranche)) continue;
      const cle = `${f.visiteur}|${cheminNormalise(f.chemin)}`;
      if (prises.has(cle)) continue;
      const quand = Date.parse(f.ts);
      if (!pages.get(cle)?.some((t) => Math.abs(t - quand) <= FENETRE_FIN_MS)) continue;
      prises.add(cle);
      tranches.push(f.tranche);
      interagis.push(f.interagi === true);
    }
  }

  const consultees = retenues.filter(estConsultation);
  const pages = compterTout(consultees.filter((x) => x.statut === 200).map((x) => cheminNormalise(x.chemin)));
  const provenances = compterTout(arrivees);
  const parTranche = new Map(compterTout(tranches).map((t) => [t.cle, t.n]));
  const oui = interagis.filter(Boolean).length;
  const langues = compterTout(consultees.map((x) => x.langue));
  const pays = compterTout(consultees.map((x) => x.pays));
  const nonTrouvees = compterTout(
    introuvables.filter((x) => !estSonde(x.chemin)).map((x) => cheminNormalise(x.chemin)),
  );
  const plateformes = compterTout(clics.map((x) => x.category));
  const somme = (liste: Compte[]) => liste.reduce((n, c) => n + c.n, 0);

  return {
    classe,
    du: jours[0] ?? null,
    au: jours[jours.length - 1] ?? null,
    bascule,
    pagesVues: consultees.length,
    visiteurs,
    jours: joursDeLaPeriode(depuis, aujourdhui, jours, parJour),
    revenants: parts(sommer(brutsParcours)).revenants,
    topPages: pages.slice(0, 12),
    pagesDistinctes: pages.length,
    provenances: provenances.slice(0, 12),
    provenancesDistinctes: provenances.length,
    provenancesAutres: somme(provenances.slice(12)),
    sansProvenance: arrivees.length - somme(provenances),
    arrivees: arrivees.length,
    appareils: compter(consultees.map((x) => (x.appareil === 'mobile' ? 'mobile (avant)' : x.appareil)), 5),
    systemes: compter(consultees.map((x) => x.systeme ?? 'inconnu'), 7),
    langues: langues.slice(0, 8),
    languesDistinctes: langues.length,
    paysConnus: pays.slice(0, 12),
    paysDistincts: pays.length,
    paysAutres: somme(pays.slice(12)),
    paysIndisponible: consultees.length > 0 && consultees.every((x) => !x.pays),
    erreurs404: nonTrouvees.slice(0, 12),
    erreurs404Distinctes: nonTrouvees.length,
    erreurs404Total: somme(nonTrouvees),
    sondes: introuvables.filter((x) => estSonde(x.chemin)).length,
    plateformes: plateformes.slice(0, 10),
    plateformesDistinctes: plateformes.length,
    clicsFiltrables: false,
    durees: {
      etat: nbFins === 0 ? 'pas-mesure' : tranches.length > 0 ? 'mesure' : 'non-rattachable',
      mesure: tranches.length > 0,
      rattachees: tranches.length,
      tranches: TRANCHES.map((cle) => ({ cle, n: parTranche.get(cle) ?? 0 })),
      interagi: tranches.length
        ? { oui, total: tranches.length, pct: Math.round((oui / tranches.length) * 100) }
        : null,
    },
  };
}
