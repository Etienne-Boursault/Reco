/**
 * Les aides des tests du service du catalogue (plan PR-04 § 7.3) : une
 * horloge et des minuteries simulées (PR04-D25, F15 : aucun test ne dépend de
 * l'horloge réelle ni de la charge), une base simulée derrière `AccesBase`, et
 * des publications, copies et témoins tirés de `lignesFixture.ts`.
 */
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { empreinte, TABLES } from '../../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../../src/lib/catalog/reglesPublication.ts';
import type { CopieLue, TemoinLu } from '../../../src/server/catalogue/donneesSite.ts';
import { ServiceCatalogue } from '../../../src/server/catalogue/service.ts';
import type { AccesBase, LecturePublication, LigneEtat, Minuteries, OptionsService, ResultatMigrer } from '../../../src/server/catalogue/service.ts';
import { lignes, oeuvreL, SRC } from '../../catalog/lignesFixture.ts';

export interface Horloge {
  maintenant: () => number;
  minuteries: Minuteries;
  /** Avance de `ms`, en jouant chaque minuterie échue dans l'ordre, et en attendant chacune. */
  avancer(ms: number): Promise<void>;
  /** Les délais des minuteries en attente, depuis maintenant. */
  enAttente(): number[];
}

export function horlogeDeTest(depart = 1_000_000): Horloge {
  let maintenant = depart;
  const file: { quand: number; fn: () => Promise<void>; actif: boolean }[] = [];
  return {
    maintenant: () => maintenant,
    minuteries: {
      planifier(ms, fn) {
        const e = { quand: maintenant + ms, fn, actif: true };
        file.push(e);
        return () => { e.actif = false; };
      },
    },
    async avancer(ms) {
      const fin = maintenant + ms;
      for (;;) {
        const prochain = file.filter((e) => e.actif && e.quand <= fin).sort((a, b) => a.quand - b.quand)[0];
        if (prochain === undefined) break;
        prochain.actif = false;
        maintenant = Math.max(maintenant, prochain.quand);
        await prochain.fn();
      }
      maintenant = Math.max(maintenant, fin);
    },
    enAttente: () => file.filter((e) => e.actif).map((e) => e.quand - maintenant).sort((a, b) => a - b),
  };
}

export const textesDe = (l: Lignes): Record<Table, string[]> =>
  Object.fromEntries(TABLES.map((t) => [t, l[t].map((x) => canonique(x))])) as Record<Table, string[]>;

/** Un catalogue distinct par graine : le titre de l'œuvre `a` change. */
export const catalogue = (graine: number): Lignes => lignes({ oeuvres: ['a', 'b', 'c', 'd'].map((id) => oeuvreL(id, id === 'a' ? { title: `Œuvre a, version ${graine}` } : {})) });

/** La date de publication que donne la ligne d'état de `publication()` (PR06-D2). */
export const PUBLIE_LE = '2026-11-17T02:10:00.123Z';
/** Une lecture de la base ; l'empreinte enregistrée est celle des lignes, sauf mention. */
export const publication = (numero: number, l: Lignes = catalogue(numero), enregistree = empreinte(l)): LecturePublication =>
  ({ statut: 'lue', numero, empreinteEnregistree: enregistree, modele: 1, publieLe: PUBLIE_LE, textes: textesDe(l) });
export const copie = (numero: number, l: Lignes = catalogue(numero)): CopieLue => ({ classe: 'lue', numero, empreinte: empreinte(l), lignes: l });
export const temoin = (numero: number, l: Lignes = catalogue(numero)): TemoinLu => ({ classe: 'lu', numero, empreinte: empreinte(l), envoiId: 'A'.repeat(22) });

export interface FausseBase extends AccesBase {
  migration: ResultatMigrer | (() => Promise<ResultatMigrer>);
  publication: LecturePublication | (() => Promise<LecturePublication>);
  /** La ligne d'état ; par défaut, celle de la publication. */
  etat: LigneEtat | (() => Promise<LigneEtat>) | undefined;
  migrations: number;
  lectures: number;
  lecturesEtat: number;
  enCours: number;
  maxEnCours: number;
}

export function fausseBase(depart: LecturePublication = publication(1)): FausseBase {
  const b: FausseBase = {
    migration: { statut: 'ok' }, publication: depart, etat: undefined, migrations: 0, lectures: 0, lecturesEtat: 0, enCours: 0, maxEnCours: 0,
    async migrer() {
      b.migrations += 1;
      return typeof b.migration === 'function' ? b.migration() : b.migration;
    },
    async lireEtat() {
      b.lecturesEtat += 1;
      if (typeof b.etat === 'function') return b.etat();
      if (b.etat !== undefined) return b.etat;
      const p = typeof b.publication === 'function' ? undefined : b.publication;
      return p?.statut === 'lue' ? { statut: 'lue', numero: p.numero, empreinte: p.empreinteEnregistree } : { statut: 'aucune' };
    },
    async lirePublication() {
      b.lectures += 1;
      b.enCours += 1;
      b.maxEnCours = Math.max(b.maxEnCours, b.enCours);
      try {
        return typeof b.publication === 'function' ? await b.publication() : b.publication;
      } finally {
        b.enCours -= 1;
      }
    },
  };
  return b;
}

export interface Monte {
  s: ServiceCatalogue;
  h: Horloge;
  base: FausseBase;
  journal: string[];
  erreurs: unknown[];
  fichiers: { temoin: TemoinLu; copie: CopieLue };
}

/** Un service de la source `base` sur une base simulée ; témoin et copie absents par défaut. */
export function monter(o: { base?: FausseBase; temoin?: TemoinLu; copie?: CopieLue; options?: Partial<OptionsService> } = {}): Monte {
  const h = horlogeDeTest();
  const journal: string[] = [];
  const erreurs: unknown[] = [];
  const fichiers = { temoin: o.temoin ?? { classe: 'absent' } as TemoinLu, copie: o.copie ?? { classe: 'absente' } as CopieLue };
  const base = o.base ?? fausseBase();
  const s = new ServiceCatalogue({
    source: SRC, acces: base,
    lireTemoin: async () => fichiers.temoin, lireCopie: async () => fichiers.copie,
    maintenant: h.maintenant, minuteries: h.minuteries,
    journal: { info: (m) => journal.push(m), erreur: (m, e) => { journal.push(m); erreurs.push(e); } },
    ...o.options,
  });
  return { s, h, base, journal, erreurs, fichiers };
}

export const causes = (s: ServiceCatalogue): string[] => s.etat().causes.map((c) => c.cause);
export const servi = (s: ServiceCatalogue): [string, number] | null => {
  const c = s.courant();
  return c && [c.origine, c.numero];
};
