/**
 * Le rechargement côté page (`03` § 8.3 ; plan PR-06 § 5.6 ; PR06-D23).
 *
 * Une page de la V2 porte le `p` de sa publication (`data-publication` sur
 * `<html>`, posé par `Layout`). Les scripts qui chargent `/search.json` ou le
 * fragment des recos composent l'adresse `?p=<p>` au moment de la requête :
 * le serveur sert alors la publication de la page, ou répond 410 si elle n'est
 * plus gardée. Au premier 410, la page se recharge une fois, pour repartir
 * avec ses ressources sur la même publication ; au second pour ce même `p`, le
 * message propose de recharger. La marque vit dans `sessionStorage` (l'onglet),
 * par valeur de `p`, et ne se retire pas : une seconde mise à jour dans la même
 * visite recharge encore une fois. Sans stockage (navigation privée stricte),
 * aucun rechargement automatique : le message, pour ne jamais boucler.
 *
 * Une page de la V1 n'a pas l'attribut : l'adresse reste celle d'aujourd'hui.
 *
 * Les deux messages vivent ici, et non dans `i18n/fr.ts` (PR06-D69) : aucun
 * script de page n'importe le dictionnaire, qui entrerait entier dans le
 * paquet JavaScript du client ; `chargerFragment` garde déjà ses textes ainsi.
 * La logique vit dans un `.ts`, que v8 instrumente, et non dans les `<script>`
 * des `.astro` (règle de `vitest.config.ts`).
 */

export const MESSAGE_MAJ_RECHERCHE = 'Le site vient d’être mis à jour. Rechargez la page pour chercher dans la dernière version.';
export const MESSAGE_MAJ_RECOS = 'Le site vient d’être mis à jour. Rechargez la page pour voir toutes les recommandations.';

/** Le début du nom de la marque de rechargement, suivi du `p` de la page ; `/mentions-legales` le cite. */
export const CLE_RECHARGE = 'reco-recharge:';

/** Ce que rend un chargement : la réponse, ou ce qui s'est passé sur un 410. */
export type ResultatPublication = Response | 'recharge' | 'indisponible';

export interface OptionsPublication {
  recuperer?: (adresse: string) => Promise<Response>;
  stockage?: () => Storage;
  recharger?: () => void;
  doc?: Document;
}

/** L'adresse `base`, avec le seul paramètre `p` de la page, sur la même origine ; `base` telle quelle sans `p`. */
export function adresseAvecPublication(base: string, doc: Document = document): string {
  const p = doc.documentElement.dataset.publication;
  if (!p) return base;
  const u = new URL(base, doc.baseURI);
  u.search = '';
  u.searchParams.set('p', p);
  return `${u.pathname}${u.search}`;
}

/** Charge `base` sous le `p` de la page ; un 410 recharge la page une fois par `p`, puis rend `'indisponible'`. */
export async function chargerAvecPublication(base: string, o: OptionsPublication = {}): Promise<ResultatPublication> {
  const doc = o.doc ?? document;
  const reponse = await (o.recuperer ?? ((a: string) => fetch(a)))(adresseAvecPublication(base, doc));
  if (reponse.status !== 410) return reponse;
  const cle = `${CLE_RECHARGE}${doc.documentElement.dataset.publication ?? ''}`;
  try {
    const stockage = (o.stockage ?? (() => sessionStorage))();
    if (stockage.getItem(cle) !== null) return 'indisponible';
    stockage.setItem(cle, '1');
  } catch (e) {
    // F4 : sans stockage, pas de garde, donc pas de rechargement automatique (une boucle possible) : le message.
    console.warn('[publication] sessionStorage indisponible : pas de rechargement automatique', e);
    return 'indisponible';
  }
  (o.recharger ?? (() => location.reload()))();
  return 'recharge';
}

/** L'erreur d'une publication qui n'est plus servie ; son message est celui que la page montre. */
export class MiseAJourDuSite extends Error {}

/** Le message à montrer pour une erreur de chargement : celui de la mise à jour, sinon `defaut`. */
export const messageDe = (erreur: unknown, defaut: string): string => (erreur instanceof MiseAJourDuSite ? erreur.message : defaut);

/** Pour la palette et `/recherche` : le JSON d'un 200, `null` si la page se recharge ; lève sur un autre code, ou `MiseAJourDuSite`. */
export async function chargerJsonAvecPublication<T>(base: string, message: string, o: OptionsPublication = {}): Promise<T | null> {
  const r = await chargerAvecPublication(base, o);
  if (r === 'recharge') return null;
  if (r === 'indisponible') throw new MiseAJourDuSite(message);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}
