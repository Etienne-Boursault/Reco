/**
 * Le lancement du service du catalogue, d'après sa configuration (plan PR-04
 * § 5.11, PR04-D30) : `server.mjs` l'importe **dynamiquement**, une fois
 * `serviceDepuisEnv` lue et une source configurée, si bien que sans
 * `RECO_CATALOGUE_SOURCE` ni `mysql2` ni ce module ne se chargent (ENV-2).
 *
 * Le lancement monte le pool de la base (`ouvrirBase`, sans connexion encore),
 * l'accès du service (`bdd/acces.ts`), le témoin et la copie du dossier de
 * données, et les listes (`publication/listes.ts`, PR-LISTES L-6), que le
 * serveur publie ou non.
 *
 * Le service est rendu sans être démarré : `server.mjs` ouvre le port
 * d'abord, puis appelle `demarrer` sans l'attendre (état « démarrage »,
 * PR04-D30). `fermer` arrête les minuteries, puis le pool.
 *
 * Ce module est hors de `catalogue/`, parce qu'il tire `mysql2` (SQL-18, tour 2
 * de PR-04b-1 ; PR04-D69, 16/11).
 *
 * La publication (PR-07-3, 17/11 ; plan PR-07 § 4.3.1 à § 4.3.3) : avec
 * `RECO_PUBLICATION_CLES`, `creerService` crée aussi les routes, sur le même
 * pool, le même service et le même dossier de données (F2) ; `fermer` les
 * arrête (PR07-D88). Sans la variable, aucune publication (le serveur répond
 * 404 `inconnue`). Une configuration fausse donne la publication en panne,
 * 503 `configuration`, et une ligne de journal qui nomme la variable et le
 * rang, jamais la valeur (PR07-D73). Le modèle du site est la version de la
 * dernière migration passée à `accesBase` (PR07-D41, MODL-1) ; les vecteurs se
 * rejouent une fois, ici (PR07-D28). PR-07-4 (PR07-D106) : les lectures reçoivent
 * le catalogue fermé, le `buildId` de `chargerCatalogue` et la mesure lue ; une
 * publication configurée planifie aussi les purges des journaux (`purges.ts`,
 * PR07-D109), que `fermer` arrête avec elle.
 *
 * PR-10 (PR10-D8, 24/11/2026) : `vignettes` est le dossier
 * `<données>/vignettes` (`dossierVignettes`, celui des dépôts), que le rang
 * 3 bis de `serveur.mjs` lit.
 *
 * PR-LISTES (L-6, 31/12/2026) : la route `listes` de la publication passe ses
 * dépôts au service des listes, et `fermer` l'arrête avant le pool.
 */
import { rejouerVecteurs } from '../lib/catalog/vecteurs.ts';
import type { FichiersVecteurs } from '../lib/catalog/vecteurs.ts';
import { accesBase } from './bdd/acces.ts';
import { ouvrirBase } from './bdd/connexion.ts';
import type { Base, OptionsBase } from './bdd/connexion.ts';
import type { ConfigurationService } from './catalogue/configuration.ts';
import { dossierVignettes, lireCopie, lireTemoin } from './catalogue/donneesSite.ts';
import type { OptionsDonnees } from './catalogue/donneesSite.ts';
import { publicationEnPanne } from './catalogue/routes.mjs';
import { JOURNAL, MINUTERIES, ServiceCatalogue } from './catalogue/service.ts';
import type { OptionsService } from './catalogue/service.ts';
import { creerFileCopie } from './publication/appliquer.ts';
import { lirePublication } from './publication/configuration.ts';
import { creerJournalEnvois } from './publication/journalEnvois.ts';
import { creerServiceListes } from './publication/listes.ts';
import type { ServiceListes } from './publication/listes.ts';
import { MIGRATIONS } from './publication/migrations/index.ts';
import type { Migration } from './publication/migrations/index.ts';
import { planifierPurges } from './publication/purges.ts';
import { creerPublication } from './publication/routes.ts';
import type { Publication } from './publication/routes.ts';
import { creerRythme } from './publication/rythme.ts';

export interface Lancement {
  service: ServiceCatalogue;
  /** Les routes de publication ; absentes sans `RECO_PUBLICATION_CLES`. */
  publication?: Publication;
  /** `<données>/vignettes`, pour le rang 3 bis (PR10-D8). */
  vignettes: string;
  /** Les listes que les pages affichent (PR-LISTES L-6). */
  listes: ServiceListes;
  fermer(): Promise<void>;
}
export interface OptionsLancement extends Pick<OptionsService, 'maintenant' | 'minuteries' | 'journal'> {
  /** Les tests seulement : un pool qui enveloppe celui de `mysql2` (la base perdue, LEC-7). */
  base?: OptionsBase;
  /** Les variables de la publication (`RECO_PUBLICATION_*`) ; aucune par défaut. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Les migrations du site, dont la dernière fait le modèle (PR07-D41) ; `MIGRATIONS` en service. */
  migrations?: readonly Migration[];
  /** Les tests seulement : les fichiers des vecteurs (ceux du dépôt par défaut). */
  vecteurs?: FichiersVecteurs;
  /** Le `buildId` du catalogue, lu une fois par `chargerCatalogue` ; la route `etat` le rend (PR07-D106). */
  buildId?: string;
}

const PANNE = ' : 503 configuration sur les routes';

/** Les routes de publication sur la base, ou la panne de leur configuration, ou rien (PR07-D23, D73). */
function publier(conf: ConfigurationService, base: Base, service: ServiceCatalogue, listes: ServiceListes, donnees: OptionsDonnees, migrations: readonly Migration[], o: OptionsLancement): Publication | undefined {
  const journal = o.journal ?? JOURNAL;
  const lue = lirePublication(o.env ?? {});
  if (lue.statut === 'absente') return undefined;
  if (lue.statut === 'erreur') {
    journal.info(`[publication] configuration fausse, ${lue.variable}${lue.rang === undefined ? '' : `, entrée ${lue.rang}`} : ${lue.motif}${PANNE}`);
    return publicationEnPanne();
  }
  for (const a of lue.avertissements) journal.info(`[publication] ${a}`);
  const maintenant = o.maintenant ?? Date.now;
  const minuteries = o.minuteries ?? MINUTERIES;
  const publication = creerPublication({
    cles: lue.cles, remise: lue.remise, limites: lue.limites, modele: (migrations.at(-1) as Migration).version, maintenant, rythme: creerRythme(maintenant),
    base, source: conf.id, service, listes, donnees, file: creerFileCopie(conf.id, donnees), journal,
    lecture: { ferme: conf.ferme, buildId: o.buildId ?? '', mesure: lue.mesure, mesureMalFormee: lue.mesureMalFormee },
    vecteurs: rejouerVecteurs(o.vecteurs), envois: creerJournalEnvois({ base, maintenant, minuteries, journal }),
  });
  // PR07-D109 (PR-07-4) : les purges des journaux, arrêtées avec la publication.
  const purges = planifierPurges({ base, service, maintenant, minuteries, journal });
  return {
    traiter: publication.traiter,
    arreter() {
      publication.arreter();
      purges.arreter();
    },
  };
}

/** Le service de la configuration, prêt à démarrer. */
export function creerService(conf: ConfigurationService, o: OptionsLancement = {}): Lancement {
  // Le dossier de données tel que la configuration l'a lu, résolu à chaque lecture (PR04-D67).
  const env = { RECO_DONNEES_DIR: conf.donnees };
  const migrations = o.migrations ?? MIGRATIONS;
  const base = ouvrirBase(conf.bdd, o.base);
  const service = new ServiceCatalogue({
    source: conf.id,
    maintenant: o.maintenant,
    minuteries: o.minuteries,
    journal: o.journal,
    acces: accesBase(base, conf.id, migrations),
    lireTemoin: () => lireTemoin(conf.id, { env }),
    lireCopie: () => lireCopie(conf.id, { env }),
  });
  const listes = creerServiceListes({
    base, source: conf.id, donnees: { env }, service, minuteries: o.minuteries ?? MINUTERIES, journal: o.journal ?? JOURNAL,
  });
  const publication = publier(conf, base, service, listes, { env }, migrations, o);
  return {
    service,
    publication,
    vignettes: dossierVignettes(env),
    listes,
    async fermer() {
      publication?.arreter();
      listes.arreter();
      service.arreter();
      await base.fermer();
    },
  };
}
