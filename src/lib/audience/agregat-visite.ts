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
 *
 * LES CLICS VERS LES PLATEFORMES n'ont aucun identifiant de visiteur : ils ne
 * se filtrent pas par classe (F10). `clicsFiltrables` le dit dans la sortie, pour
 * que la page écrive « tous les clics » sous le filtre « confirmés ».
 *
 * LES DURÉES. Une ligne `fin` n'a pas d'`hebergeur` : elle se rattache à une
 * visite RETENUE par le filtre, du même jour, par `visiteur` et `chemin`. Sans
 * visite correspondante (robot écarté, autre page, visiteur nul), elle est
 * ignorée. Aucune ligne `fin` dans la période : « pas encore mesuré »
 * (`mesure: false`), jamais 0 % (F22). « A interagi » s'affiche ; il ne trie pas.
 */
import {
  compter,
  compterTout,
  compterVisiteurs,
  estConsultation,
  estHumaine,
  estInterne,
  estSonde,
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
import { TRANCHES } from './signal.mjs';
import { join } from 'node:path';

export type ClasseDemandee = 'confirmes' | 'tout';

/** Une ligne de fin de visite (`derive.mjs`, `evenementDeFin`). */
interface Fin {
  nature: 'fin';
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

export interface Durees {
  /** `false` : aucune ligne `fin` sur la période, « pas encore mesuré ». */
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
  topPages: Compte[];
  pagesDistinctes: number;
  provenances: Compte[];
  provenancesDistinctes: number;
  appareils: Compte[];
  systemes: Compte[];
  langues: Compte[];
  paysConnus: Compte[];
  paysIndisponible: boolean;
  erreurs404: Compte[];
  sondes: number;
  plateformes: Compte[];
  /** Toujours `false` : un clic ne porte pas de visiteur, il se compte en entier. */
  clicsFiltrables: false;
  durees: Durees;
}

const estFin = (ligne: object): ligne is Fin => (ligne as { nature?: string }).nature === 'fin';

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
  const { dossiers, jours } = periodeLue(racine, sourceId, nbJours, aujourdhui);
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
  let visiteurs = 0;
  let nbFins = 0;

  for (const { jour, v, signaux, fins, clics: c } of lus) {
    const classes = bascule !== null && jour >= bascule ? classer(v, signaux) : null;
    const dujour =
      classe === 'confirmes'
        ? v.filter((_, i) => classes?.[i] === 'confirme')
        : classes
          ? v.filter((_, i) => classes[i] !== 'robot')
          : v.filter(estHumaine);
    retenues.push(...dujour);
    // Sous « tout », les 404 et les sondes viennent de toutes les lignes, robots compris, comme `agreger`.
    introuvables.push(...(classe === 'tout' ? v : dujour).filter((x) => x.statut === 404));
    visiteurs += compterVisiteurs(dujour);
    clics.push(...c);

    nbFins += fins.length;
    const pages = new Set(
      dujour.filter(estConsultation).map((x) => `${x.visiteur}|${cheminNormalise(x.chemin)}`),
    );
    for (const f of fins) {
      if (!f.visiteur || !TRANCHES.includes(f.tranche)) continue;
      if (!pages.has(`${f.visiteur}|${cheminNormalise(f.chemin)}`)) continue;
      tranches.push(f.tranche);
      interagis.push(f.interagi === true);
    }
  }

  const consultees = retenues.filter(estConsultation);
  const pages = compterTout(consultees.filter((x) => x.statut === 200).map((x) => cheminNormalise(x.chemin)));
  const provenances = compterTout(
    consultees.map((x) => (estInterne(x.provenance, hoteDuSite) ? null : x.provenance)),
  );
  const parTranche = new Map(compterTout(tranches).map((t) => [t.cle, t.n]));
  const oui = interagis.filter(Boolean).length;

  return {
    classe,
    du: jours[0] ?? null,
    au: jours[jours.length - 1] ?? null,
    bascule,
    pagesVues: consultees.length,
    visiteurs,
    topPages: pages.slice(0, 12),
    pagesDistinctes: pages.length,
    provenances: provenances.slice(0, 12),
    provenancesDistinctes: provenances.length,
    appareils: compter(consultees.map((x) => (x.appareil === 'mobile' ? 'mobile (avant)' : x.appareil)), 5),
    systemes: compter(consultees.map((x) => x.systeme ?? 'inconnu'), 7),
    langues: compter(consultees.map((x) => x.langue), 8),
    paysConnus: compter(consultees.map((x) => x.pays), 12),
    paysIndisponible: consultees.length > 0 && consultees.every((x) => !x.pays),
    erreurs404: compter(
      introuvables.filter((x) => !estSonde(x.chemin)).map((x) => cheminNormalise(x.chemin)),
    ),
    sondes: introuvables.filter((x) => estSonde(x.chemin)).length,
    plateformes: compter(clics.map((x) => x.category), 10),
    clicsFiltrables: false,
    durees: {
      mesure: nbFins > 0,
      rattachees: tranches.length,
      tranches: TRANCHES.map((cle) => ({ cle, n: parTranche.get(cle) ?? 0 })),
      interagi: tranches.length
        ? { oui, total: tranches.length, pct: Math.round((oui / tranches.length) * 100) }
        : null,
    },
  };
}
