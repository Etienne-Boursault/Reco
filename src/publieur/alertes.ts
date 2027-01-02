/**
 * Le port réel des alertes, `publication/alertes.jsonl` (plan PR-07v § 3 et § 19.0 ; `04` § 5 ;
 * PR07v-D20, D48) : une ligne `{ le, cause, texte }` par alerte, ajoutée et forcée ; et `portsReels`,
 * les deux ports que `principal` branche pour toute commande, à la place des ports de secours.
 *
 * Choix qui peuvent surprendre (PR-07v-4a, 19/11) :
 * - une alerte qui ne s'écrit pas (une cause hors de sa forme, une dernière ligne coupée, un disque
 *   plein) **ne fait pas tomber la commande** : elle part au journal d'erreurs, avec sa cause, son
 *   texte et la raison (F4 : jamais perdue en silence) ; la commande qui l'émettait continue ;
 * - le dédoublonnage (une alerte à l'apparition, une à la disparition) et l'envoi Matrix viennent en
 *   07v-4b (D20) ; d'ici là, chaque alerte s'écrit à chaque fois.
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8) : `signaler` rend vrai si la ligne est écrite (R-6, D135) ;
 * l'heure se calcule dans le `try` (R-13) ; après une dernière ligne coupée, le journal d'erreurs dit
 * le remède (R-7). 07v-4b, qui lira ce fichier pour Matrix, doit le savoir : tant que la ligne reste,
 * aucune alerte n'y entre.
 *
 * PR-07v-4b (19/11, plan § 4.4.4 et § 20.0 ; PR07v-D20, D22, D142, PR07-D105) : les alertes sans action
 * (`conditionsDe`) et leur dédoublonnage (`annoncer`, `conditions.json`) : une condition se dit à son
 * apparition, à un changement de son texte, et « terminé » à sa disparition ; une alerte qui ne s'écrit
 * pas n'est pas notée dite (elle se redit). Seules ces conditions se dédoublonnent : un événement (une
 * publication, une remise, un abandon, `leve`, un arrêt) se dit à chaque fois (T3-2 de la revue 3 de
 * 07v-4a), et les causes du client n'y passent pas (R-13 de la revue de 07v-1 sans objet).
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8, PR07v-D150, R-3) : une base qui ne se lit pas ne juge ni les
 * colonnes, ni la copie lue sous la base, ni `paquetMax` : dites, elles restent dites (`dites`), sans alerte ni
 * « terminé », jusqu'à la base relue ; D154 (R-11) : l'export de C d'une autre empreinte a la condition `export`.
 *
 * PR-07v-4c (19/11, journal § 21.1.0 ; PR07v-D20, D47, D161 à D163) :
 * - chaque alerte écrite part au salon Matrix des signalements (`salonMatrix`, par `envoyerMatrix` de `notify.ts`,
 *   F2), **après** sa ligne d'`alertes.jsonl` : une alerte qui ne s'écrit pas ne part pas (ALERT-1) ; sous
 *   l'en-tête « Publication — », que la purge des signalements ne rédige pas (D47, ALERT-2) ;
 * - D163 : un envoi en échec va au journal d'erreurs, sans faire échouer la commande ; `principal` attend chaque
 *   envoi ; retouchée par le coordinateur le 19/11 (PR07v-D164) : pour le rythme, un envoi en échec **ne compte pas
 *   comme parti** : `clore` attend les envois de la vérification et n'écrit dans `rythme.json` que ceux qui sont
 *   partis ; la vérification suivante retente l'alerte, au lieu d'attendre 24 h ;
 * - `rythmer` : une alerte qui dure (la ligne de décision, D161 ; une cause comptée, une reprise arrêtée, D162)
 *   part au salon à son apparition, à un texte changé, puis au plus une fois par 24 h ; `alertes.jsonl` les a
 *   toutes. Les événements partent chaque fois ; les alertes sans action gardent D142.
 *
 * Revue 1 de 07v-4c (19/11, journal § 21.5) :
 * - PR07v-D168 (R-2, R-4) : les envois d'une commande partent l'un après l'autre, dans l'ordre des lignes, chaque promesse
 *   restant celle de son envoi ; le message d'une erreur du salon ne cite ni l'adresse du serveur ni le salon ;
 * - PR07v-D169 (R-6) : sans les `RECO_MATRIX_*`, l'alerte n'est pas « partie » : le rythme ne la note pas ;
 * - PR07v-D167, D170 (R-1, R-14) : `rythmeSur` ouvre le rythme même quand `rythme.json` est illisible (état vide, arrêt
 *   qui dit son remède) ; `garder()` sans famille garde toutes les clés d'avant.
 */
import { z } from 'astro/zod';
import { envoyerMatrix, SalonIncertain, SalonMuet } from '../lib/reports/notify.ts';
import { doitRefaireLaMesure } from '../lib/catalog/plafonds.ts';
import type { Tailles } from '../lib/catalog/plafonds.ts';
import { SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import { portCompteurs } from './blocages.ts';
import { ajouterLigne, chemins, ecrireJson, ErreurDossier, lireJson } from './dossier.ts';
import { remedeDuMagasin, sorteDuMagasin } from './magasinVignettes.ts';
import type { ManqueDuMagasin } from './magasinVignettes.ts';
import type { EtatLu } from './reponses.ts';
import { existsSync } from 'node:fs';
import type { EnvoiSalon, PortAlertes, Ports } from './ports.ts';

export const SCHEMA_ALERTE = z.strictObject({ le: SCHEMA_APPROBATION.shape.le, cause: z.string().regex(/^[a-z][a-z-]*$/), texte: z.string().min(1) });

/** R-7 : une dernière ligne coupée envoie toutes les alertes au journal d'erreurs ; le message dit le remède. */
const REMEDE = 'retirer cette ligne pas finie, elle seule ; d’ici là, chaque alerte va au journal d’erreurs';

/** D47 : l'en-tête des alertes du publieur au salon, qui ne commence jamais par `ENTETE_SIGNALEMENT`. */
const ENTETE = 'Publication — ';

/** Le port réel : la ligne d'`alertes.jsonl`, puis, si elle est écrite et `auSalon`, le message au salon (`salon`, D20). */
export function portAlertes(d: string, horloge: () => number, ecrire: (ligne: string) => void, salon?: (texte: string) => Promise<EnvoiSalon>): PortAlertes {
  return {
    signaler(cause, texte, auSalon = true, suivre) {
      try {
        // R-13 : l'heure se calcule ici, une horloge invalide ne fait pas tomber la commande.
        const ligne = SCHEMA_ALERTE.safeParse({ le: new Date(horloge()).toISOString(), cause, texte });
        if (!ligne.success) throw new Error('cause ou texte hors de leur forme');
        ajouterLigne(chemins(d).alertes, ligne.data, { remede: REMEDE });
      } catch (e) {
        ecrire(`[publieur] alerte non écrite dans alertes.jsonl (${(e as Error).message}) : ${cause} : ${texte}`);
        return false;
      }
      const parti = auSalon ? salon?.(`${ENTETE}${cause} : ${texte}`) : undefined;
      if (parti !== undefined) suivre?.(parti);
      return true;
    },
  };
}

/** Les ports réels sous le dossier `d` (D48) ; `salon` : l'envoi au salon Matrix (D20). */
export const portsReels = (d: string, horloge: () => number, ecrire: (ligne: string) => void, salon?: (texte: string) => Promise<EnvoiSalon>): Ports => ({ alertes: portAlertes(d, horloge, ecrire, salon), compteurs: portCompteurs(d) });

/**
 * Le salon Matrix des signalements (`RECO_MATRIX_*`, D20) : `envoyer` rend sa promesse, vraie si l'envoi est parti (D164),
 * fausse s'il a échoué ou si rien n'est configuré (R-6, D169) ; les envois partent **l'un après l'autre**, dans l'ordre
 * des appels : la correction d'une alerte (D138) ne peut pas arriver avant elle, et une rafale ne se jette pas d'un coup
 * sur le salon (R-2, D168 ; chaque envoi est borné à 10 s) ; un échec va au journal d'erreurs, avec le message (F4) ;
 * `fini` attend chaque envoi, et ne lève jamais ; après un échec du salon qui ne répond pas (`SalonMuet`), les envois suivants de la
 * commande ne partent pas, au lieu d'attendre 10 s chacun sous le verrou (T2-8, D173) : faux tout de suite, au journal ; le rythme
 * renverra à la vérification suivante les alertes qu'il suit (D164), mais un événement, ou une condition d'`annoncer`, ne repart
 * pas au salon : il reste dans `alertes.jsonl` et au journal d'erreurs (T3-1 de la revue 3 de 07v-4c) ; une réponse HTTP en erreur
 * ne coupe rien, sauf 502 et 504, incertaines comme un délai (PR07bR-2.T1-b). R2.3b (24/11, journal § 34) : `null` si l'envoi a pu arriver (`SalonIncertain`) ; le rythme le compte comme non parti
 * (D164) : un doublon au salon vaut mieux qu'une alerte perdue.
 */
export function salonMatrix(env: Readonly<Record<string, string | undefined>>, fetchImpl: typeof fetch | undefined, ecrire: (ligne: string) => void): { envoyer: (texte: string) => Promise<EnvoiSalon>; fini: () => Promise<void> } {
  const envois: Promise<EnvoiSalon>[] = [];
  let dernier: Promise<EnvoiSalon> = Promise.resolve(true);
  let muet = false;
  return {
    envoyer(texte) {
      const p = dernier.then(() => (muet ? Promise.reject(new Error('le salon ne répond pas : un envoi de cette commande a échoué')) : envoyerMatrix({ ...env }, { msgtype: 'm.notice', body: texte }, { fetchImpl }))).then((parti) => parti, (e: unknown) => {
        muet ||= e instanceof SalonMuet;
        const incertain = e instanceof SalonIncertain;
        ecrire(`[publieur] alerte ${incertain ? 'non confirmée au salon Matrix, peut-être reçue' : 'non envoyée au salon Matrix'} (${(e as Error).message}) : ${texte}`);
        return incertain ? null : false;
      });
      dernier = p;
      envois.push(p);
      return p;
    },
    fini: async () => void (await Promise.all(envois)),
  };
}

const SCHEMA_RYTHME = z.strictObject({ v: z.literal(1), envoyees: z.record(z.string(), z.strictObject({ texte: SCHEMA_ALERTE.shape.texte, le: z.number().int().nonnegative() })) });
type Envoyees = z.infer<typeof SCHEMA_RYTHME>['envoyees'];
const JOUR = 24 * 3_600_000;

/** Le dernier envoi au salon de chaque alerte qui dure ; hors schéma, arrêt qui le nomme (F4, F17 : lu avec les lectures de la vérification). */
export const lireRythme = (d: string): Envoyees => (existsSync(chemins(d).rythme) ? lireJson(chemins(d).rythme, SCHEMA_RYTHME).envoyees : {});

/** Le rythme d'une vérification : `garder` sans famille garde toutes les clés d'avant (un arrêt avant `clore`, D170). */
export interface Rythme { port: (famille: string, parTexte?: boolean) => PortAlertes; garder: (famille?: string) => void; clore: () => Promise<void> }
/** Un rythme dont `rythme.json` n'a pas pu se lire : `illisible`, l'arrêt que `verifier` lève avec son remède (R-14). */
export type RythmeLu = Rythme & { illisible?: ErreurDossier };

/**
 * D161, D162 (journal § 21.1.0) : `port(famille)` écrit chaque alerte, et ne l'envoie au salon qu'à son apparition,
 * à un texte changé ou 24 h après son dernier envoi ; la clé est `<famille>:<cause>`, ou `<famille>:<cause>:<texte>` avec
 * `parTexte` (les défauts du client, D172, T2-1 : presque tous de cause `defaut`, plusieurs textes par vérification) ; un texte déjà
 * vu par cette vérification ne repart pas. Une clé que la vérification ne
 * redit pas s'efface (sa réapparition repartira), sauf celles que `garder` retient ; `clore` attend les envois au salon,
 * remet l'état d'avant de chaque clé dont l'envoi a échoué (D164 : la suivante la retente), puis écrit `rythme.json`.
 */
export function rythmer(d: string, alertes: PortAlertes, avant: Readonly<Envoyees>, maintenant: number): Rythme {
  const apres: Envoyees = {};
  const envois: Promise<void>[] = [];
  const redites = new Map<string, string>(); // clé → texte déjà dit par cette vérification (`garder` n'y compte pas)
  return {
    port: (famille, parTexte = false) => ({
      signaler(cause, texte) {
        const cle = parTexte ? `${famille}:${cause}:${texte}` : `${famille}:${cause}`;
        const a = avant[cle];
        const deja = redites.get(cle) === texte;
        redites.set(cle, texte);
        const auSalon = !deja && (a === undefined || a.texte !== texte || maintenant - a.le >= JOUR);
        const suivre = (parti: Promise<EnvoiSalon>): void => void envois.push(parti.then((ok) => {
          if (ok) return;
          if (a === undefined) delete apres[cle];
          else apres[cle] = a;
        }));
        const ecrite = alertes.signaler(cause, texte, auSalon, suivre);
        if (ecrite && auSalon) apres[cle] = { texte, le: maintenant };
        else if (a !== undefined && !deja) apres[cle] = a;
        return ecrite;
      },
    }),
    garder(famille) {
      for (const [cle, a] of Object.entries(avant)) if (famille === undefined || cle.startsWith(`${famille}:`)) apres[cle] ??= a;
    },
    async clore() {
      await Promise.all(envois);
      if (JSON.stringify(apres) !== JSON.stringify(avant)) ecrireJson(chemins(d).rythme, { v: 1, envoyees: apres });
    },
  };
}

/**
 * D170 (D167, R-1, R-14) : le rythme sur `rythme.json`, même illisible. Illisible, il part d'un état vide (l'alerte de
 * l'arrêt part une fois, `clore` recrée le fichier, et la vérification suivante repart) et porte l'arrêt, dont le
 * message dit le remède : `verifier` le lève à la place de la lecture, F17.
 */
export function rythmeSur(d: string, alertes: PortAlertes, maintenant: number): RythmeLu {
  try {
    return rythmer(d, alertes, lireRythme(d), maintenant);
  } catch (e) {
    // `lireRythme` ne lève que `ErreurDossier` : `lireJson` y ramène toute exception de lecture (T2-3).
    return { ...rythmer(d, alertes, {}, maintenant), illisible: new ErreurDossier(`${(e as ErreurDossier).message} : l’effacer (la vérification le recrée, et chaque alerte qui dure repart alors une fois)`) };
  }
}

// `nombre` : le plus haut nombre d'absentes que la condition `vignettes` a dit (PR10-D12).
const SCHEMA_CONDITION = z.strictObject({ cause: SCHEMA_ALERTE.shape.cause, texte: SCHEMA_ALERTE.shape.texte, nombre: z.number().int().positive().optional() });
export type Condition = z.infer<typeof SCHEMA_CONDITION>;
const SCHEMA_CONDITIONS = z.strictObject({ v: z.literal(1), conditions: z.record(z.string(), SCHEMA_CONDITION) });

/**
 * Les conditions sans action d'une réponse d'`etat` (§ 4.4.4) ; `c` : C, et les tailles de son export
 * (absentes : l'export ne se lit pas) ; sans C, ni la mesure ni l'export ne se jugent ; `dites` : celles
 * déjà dites, gardées telles quelles quand la base ne permet pas de les juger (D150) ; `magasin` : ce qui manque au
 * magasin de venus (`controleDuMagasin`), que la vérification calcule (PR10-D20).
 *
 * PR10-D12 (24/11/2026, relecture 1, remarque 20) : la condition `vignettes` ne change de texte qu'au-delà du plus haut
 * nombre d'absentes déjà dit (gardé dans `nombre`) : un texte au nombre courant changerait à chaque passage d'une liste
 * que des dépôts coupés par un 429 raccourcissent, et se redirait ; `{ nombre: 0 }` vaut `null` (le site ne le rend
 * jamais) ; absent (un site d'avant PR-10, ou V0 et V0b, que la vérification ne juge pas), elle reste telle que dite.
 *
 * MENAGE-D1 (PR-MENAGE-IMPORT, P-1, 25/11/2026) : la condition `magasin` suit la même règle, plus la sorte (manque ou
 * magasin illisible ou dossier illisible, `sorteDuMagasin`) : redite si la sorte change ou si le nombre dépasse le plus haut déjà dit, sinon gardée telle
 * que dite (ranger un fichier sur dix ne la redit pas) ; une sorte illisible n'écrit jamais `nombre` (`positive()`), et
 * une condition dite avant la PR, sans `nombre`, compte 0.
 */
export function conditionsDe(e: EtatLu, c?: { numero: number; tailles?: Tailles }, dites: Readonly<Record<string, Condition>> = {}, magasin?: ManqueDuMagasin): Record<string, Condition> {
  const r: Record<string, Condition> = {};
  const dire = (cle: string, cause: string, texte: string): void => void (r[cle] = { cause, texte });
  const col = e.colonnesEnDesaccord;
  if (col !== null && col.nombre > 0) dire('colonnes', 'colonnes', `${col.nombre} colonne(s) de lecture modifiée(s) à la main dans la base (${col.exemples.slice(0, 3).map((x) => `${x.table}.${x.colonne}`).join(', ')}) : aucune remise (03 § 4.4) ; le prochain renvoi complet les réécrit`);
  const b = e.base.statut === 'lue' ? e.base : undefined;
  if (e.copie.classe === 'illisible') dire('copie', 'copie', 'la copie locale du site est illisible : la publication suivante la réécrit');
  else if (e.copie.classe === 'lue' && b !== undefined && e.copie.numero < b.numero) dire('copie', 'copie', `la copie locale du site est au n° ${e.copie.numero}, sous sa base (n° ${b.numero}) : la publication suivante la réécrit`);
  for (const s of e.service.causes) dire(`service:${s.cause}`, 'service', `le service du site signale « ${s.cause} » : ${s.motif}`);
  // PR07-D105 : la base doit admettre deux fois la limite compressée appliquée.
  if (b !== undefined && b.paquetMax !== null && b.paquetMax < 2 * e.limites.compresse) dire('paquet', 'paquet', `le max_allowed_packet de la base du site (${b.paquetMax} octets) est sous deux fois la limite compressée (${2 * e.limites.compresse}) : le régler chez l’hébergeur (PR07-D105)`);
  if (c !== undefined && c.tailles === undefined) dire('export', 'export', `exports/${c.numero}.export.gz absent, illisible ou d’une autre empreinte : la remise de la publication n° ${c.numero} ne pourrait pas partir`);
  if (c?.tailles !== undefined && doitRefaireLaMesure(e.limites.mesure ?? undefined, c.tailles)) dire('mesure', 'mesure', `l’export de la publication n° ${c.numero} dépasse deux fois la mesure du site : refaire la mesure (03 § 3.4)`);
  if (e.limites.mesureMalFormee) dire('mesure-mal-formee', 'mesure', 'la mesure du site (RECO_PUBLICATION_MESURE) est mal formée : le site applique les plafonds seuls ; la corriger dans le Manager');
  if (e.buildIdVide) dire('build-id-vide', 'build', 'le buildId du site est vide : à corriger au prochain déploiement');
  const va = e.vignettesAbsentes;
  if (va && va.nombre > (dites.vignettes?.nombre ?? 0)) r.vignettes = { cause: 'vignettes', texte: `le site a signalé ${va.nombre} vignette(s) absente(s) de la publication qu’il sert : venus les dépose depuis son magasin à chaque vérification, jusqu’à ce qu’il n’en manque plus`, nombre: va.nombre };
  else if (va?.nombre) r.vignettes = dites.vignettes as Condition;
  const dm = dites.magasin;
  if (magasin !== undefined && dm !== undefined && sorteDuMagasin(dm.texte) === sorteDuMagasin(magasin.texte) && (magasin.nombre ?? 0) <= (dm.nombre ?? 0)) r.magasin = dm;
  else if (magasin !== undefined) r.magasin = { cause: 'magasin', texte: `${magasin.texte} : la publication servie par le site ou un envoi en cours en a besoin, et rien ne part sans elles (une remise attend sans fin, même celle d’une publication préparée avant PR-10, dont le magasin n’a jamais eu les octets) : ${remedeDuMagasin(magasin.texte)}`, ...(magasin.nombre === undefined ? {} : { nombre: magasin.nombre }) };
  // D150 (R-3) : les colonnes sans leur compte (`null`, la base en erreur), et sans la base, la copie lue sous elle et le paquet, ne se jugent pas.
  const inconnues = [...(col === null ? ['colonnes'] : []), ...(b === undefined ? [...(e.copie.classe === 'lue' ? ['copie'] : []), 'paquet'] : []), ...(va === undefined ? ['vignettes'] : [])];
  for (const cle of inconnues) if (dites[cle] !== undefined) r[cle] = dites[cle];
  return r;
}

/** Les conditions déjà dites ; hors schéma, arrêt qui le nomme (F4, F17 : lu avec les lectures de la vérification). */
export const lireConditions = (d: string): Record<string, Condition> => (existsSync(chemins(d).conditions) ? lireJson(chemins(d).conditions, SCHEMA_CONDITIONS).conditions : {});

/** D20 : chaque condition nouvelle ou changée se dit, chaque condition partie se dit « terminé » ; seules les alertes écrites sont notées. */
export function annoncer(d: string, alertes: PortAlertes, avant: Readonly<Record<string, Condition>>, maintenant: Readonly<Record<string, Condition>>): void {
  const dites: Record<string, Condition> = {};
  for (const [cle, c] of Object.entries(maintenant)) {
    const deja = avant[cle]?.texte === c.texte;
    if (deja || alertes.signaler(c.cause, c.texte)) dites[cle] = c;
    else if (avant[cle] !== undefined) dites[cle] = avant[cle];
  }
  for (const [cle, c] of Object.entries(avant)) if (maintenant[cle] === undefined && !alertes.signaler(c.cause, `terminé : ${c.texte}`)) dites[cle] = c;
  if (JSON.stringify(dites) !== JSON.stringify(avant)) ecrireJson(chemins(d).conditions, { v: 1, conditions: dites });
}
