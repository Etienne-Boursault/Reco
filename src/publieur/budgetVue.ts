/**
 * T-BUDGET (plan PR-07b-R § 3.2 ; PR07bR-D14, 23/11, constats S-1 et L-2) : un budget unique couvre toute la vue, compté en
 * octets UTF-8 de son JSON, là où un guillemet compte double et un caractère de contrôle six fois. Le million restant sous
 * `SORTIE_MAX` (4 Mio) couvre l'enveloppe de la ligne de sortie.
 *
 * La vue se remplit dans cet ordre, et ce qui ne tient plus se dit :
 * 1. le socle (identité, en-tête, comptes, entités sans champs, `enPlus`, et les signalements ⚠️ en entier, SIG-D7) ; B-V6 : s'il ne tient pas, la vue est refusée (F4) ;
 * 2. les adresses, par `EtapeAdresses` (B-V5, LN7 ; la règle est dans `vueLiens.ts`, et leur forme vide compte dans le socle) ;
 * 3. les listes (B-V4) : chacune garde son début, `coupees` et une phrase dans `incomplet`, qui retire le bouton ;
 * 4. les champs des modifications (B-V3) : `champsCoupes` et une phrase dans `incomplet` ;
 * 5. les champs des ajouts et des retraits (B-V2) : `champsCoupes`, et le bouton reste (D14).
 *
 * Une entité garde tous ses champs ou aucun ; une entité trop longue n'empêche pas la suivante de garder les siens.
 */
import { ErreurDossier } from './dossier.ts';
import type { EntiteVue, Vue } from './vuePreparation.ts';

export const BUDGET_VUE = 3 * 1024 * 1024;
/** La place de ce qu'une coupe ajoute : au plus six phrases et quatre compteurs, moins de 1 Kio. */
const RESERVE = 1024;

/** L'étape 2 : reçoit ce qui reste, rend ce qu'elle a pris (au plus ce reste) et, si les adresses ne tiennent pas, sa phrase. */
export type EtapeAdresses = (reste: number) => { octets: number; phrase?: string };

export const octets = (x: unknown): number => Buffer.byteLength(JSON.stringify(x), 'utf8');
const sansChamps = (e: EntiteVue): EntiteVue => ({ ...e, champs: [], champsCoupes: true });

/** `vue` ramenée à `budget` octets de JSON ; une vue qui tient revient entière, sans aucune marque (B-V1). */
export function budgeterVue(vue: Vue, budget = BUDGET_VUE, adresses: EtapeAdresses = () => ({ octets: 0 })): Vue {
  const socle = { ...vue, entites: vue.entites.map(sansChamps), pages: [], evenements: [], alertes: { ...vue.alertes, vignettes: [], liens: [] } };
  let reste = budget - octets(socle) - RESERVE;
  if (reste < 0) throw new ErreurDossier(`préparation ${vue.preparation} : même sans champs ni listes, sa vue dépasse ${budget} octets`);
  const etape2 = adresses(reste);
  reste -= etape2.octets;
  const incomplet = [...vue.incomplet, ...(etape2.phrase === undefined ? [] : [etape2.phrase])];
  const coupees: NonNullable<Vue['coupees']> = {};

  const debut = <T>(nom: keyof NonNullable<Vue['coupees']>, libelle: string, liste: readonly T[]): T[] => {
    let n = 0;
    for (; n < liste.length; n++) {
      const cout = octets(liste[n]) + 1; // sa virgule
      if (cout > reste) break;
      reste -= cout;
    }
    if (n < liste.length) {
      coupees[nom] = liste.length - n;
      incomplet.push(`la liste « ${libelle} » est incomplète, faute de place : il en manque ${liste.length - n}`);
    }
    return liste.slice(0, n);
  };
  const pages = debut('pages', 'pages', vue.pages);
  const evenements = debut('evenements', 'événements', vue.evenements);
  const vignettes = debut('vignettes', 'vignettes manquantes', vue.alertes.vignettes);
  const liens = debut('liens', 'liens à vérifier', vue.alertes.liens);

  const gardees = new Set<EntiteVue>();
  const placer = (entites: readonly EntiteVue[]): void => {
    for (const e of entites) {
      const cout = octets(e.champs) - 2; // le socle compte déjà ses crochets
      if (cout <= reste) {
        reste -= cout;
        gardees.add(e);
      }
    }
  };
  const modifications = vue.entites.filter((e) => e.op === 'modification');
  placer(modifications);
  const manquent = modifications.filter((e) => !gardees.has(e)).length;
  if (manquent > 0) incomplet.push(`faute de place, il manque les champs de ${manquent} modification${manquent > 1 ? 's' : ''}`);
  placer(vue.entites.filter((e) => e.op !== 'modification'));

  return {
    ...vue, incomplet, pages, evenements, alertes: { ...vue.alertes, vignettes, liens },
    entites: vue.entites.map((e) => (gardees.has(e) ? e : sansChamps(e))),
    ...(Object.keys(coupees).length > 0 ? { coupees } : {}),
  };
}
