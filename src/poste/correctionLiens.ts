/**
 * Les liens du fichier de correction (plan PR-07c § 3.3, § 4.4, § 4.3 C10 et C11) : juger chaque ligne `liens` contre la
 * liste en ligne, puis les règles de liste, et calculer l'arrivée. Fonctions pures. La forme d'un lien (schéma, clé) se
 * lit en C2, dans `correction.ts`, qui refuse toute ligne des listes `lien` et `perso` (PR07c-D24, 24/11/2026) : depuis
 * le fichier, seules des lignes `diffuseur` arrivent ici ; les règles de `lien` et `perso` restent jouées par leurs tests.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D8 (24/11/2026) : un ajout va en fin de liste, et il est refusé si son adresse, comparée par `cleAdresse`
 *   (F11), est déjà celle d'un lien de la même liste avec la même région ;
 * - PR07c-D16 (24/11/2026) : un lien se compare sans son rang, et un retrait recalcule les rangs de sa liste ;
 * - tranche 5b (24/11/2026) : une œuvre dont les rangs en ligne sont faux (règle RANGS) bloque toute ligne de ses liens :
 *   l'arrivée les renumérotait sans le dire ;
 * - PR07c-D17 (24/11/2026) : l'atelier écrit `perso` et `diffuseur` par adresse, sans la région : une adresse portée par
 *   un autre lien gardé ne se retire ni ne se modifie, et un ajout ne reprend l'adresse d'aucun lien gardé, quelle que
 *   soit sa région ; retirer une adresse puis l'ajouter sous une autre région, dans le même fichier, reste permis.
 */
import { canonique } from '../lib/catalog/canonique.ts';
import { indexDuDepart } from '../lib/catalog/lot.ts';
import { cleAdresse } from '../lib/catalog/plateforme.ts';
import { reglesPublication } from '../lib/catalog/reglesPublication.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { montre, visible } from './correction.ts';
import type { Jugee, LigneLien } from './correction.ts';

type Lien = Record<string, unknown>;

const sansRang = ({ rang: _rang, ...l }: Lien): Lien => l;
const liste = (l: Lien): string => canonique([l.oeuvreId, l.liste]);
const cote = (l: LigneLien): Lien => (l.apres ?? l.avant)!;

/** C10, § 4.4 : chaque ligne `liens` contre la liste en ligne, puis les règles de liste sur ce qui s'applique (D8, D17). */
export function jugerLiens(lignes: readonly LigneLien[], enLigne: Lignes): Jugee[] {
  const index = indexDuDepart(enLigne);
  const jugees = lignes.map(({ n, id, avant, apres }): Jugee => {
    const nom = `ligne ${n} : lien ${visible(id)}`;
    if (apres !== null && !index.oeuvres.has(apres.oeuvreId as string)) {
      return { n, etat: 'bloque', texte: `${nom} : œuvre ${visible(apres.oeuvreId)} introuvable : créer est refusé` };
    }
    const en = index.liens.get(id);
    const l = en === undefined ? null : sansRang(en);
    if (canonique(l) === canonique(avant)) return { n, etat: 'applique' };
    if (canonique(l) === canonique(apres)) return { n, etat: 'deja', texte: `ligne ${n} : déjà à la valeur voulue : retire cette ligne du fichier` };
    return { n, etat: 'bloque', texte: `${nom} : en ligne ${montre(l)}, ton fichier attendait ${montre(avant)} pour écrire ${montre(apres)} : rien n’est envoyé` };
  });
  const appliquees = lignes.filter((_, i) => jugees[i].etat === 'applique');
  const arrivee = appliquerLiens(enLigne, appliquees).liens;
  const nouveaux = new Set(appliquees.filter((l) => l.avant === null).map((l) => l.id));
  // La règle RANGS du constructeur, telle quelle (F2) ; la source n'y sert qu'à d'autres règles, écartées ici.
  const rangsFaux = new Set(reglesPublication(enLigne, '').bloquants.filter((b) => b.regle === 'RANGS').map((b) => b.cle));
  return jugees.map((j, i) => {
    const oeuvre = cote(lignes[i]).oeuvreId as string;
    const faux = `en ligne, les rangs des liens de l’œuvre ${visible(oeuvre)} ne vont pas de 0 à n − 1 : le site est incohérent, rien n’est envoyé`;
    const conflit = j.etat !== 'applique' ? undefined : rangsFaux.has(oeuvre) ? faux : conflitDeListe(lignes[i], arrivee, nouveaux);
    return conflit === undefined ? j : { n: j.n, etat: 'bloque', texte: `ligne ${j.n} : lien ${visible(lignes[i].id)} : ${conflit}` };
  });
}

/** Les règles de liste (§ 4.4) d'une ligne qui s'applique, contre l'arrivée ; « gardé » : un lien déjà en ligne. */
function conflitDeListe(l: LigneLien, arrivee: readonly Lien[], nouveaux: ReadonlySet<string>): string | undefined {
  const c = cote(l);
  const parAdresse = c.liste !== 'lien';
  if (l.avant !== null && !parAdresse) return undefined;
  const adresse = cleAdresse(c.url as string);
  const autre = arrivee.find((x) => x.id !== l.id && liste(x) === liste(c) && (l.avant === null || !nouveaux.has(x.id as string))
    && cleAdresse(x.url as string) === adresse && (parAdresse || x.region === c.region));
  if (autre === undefined) return undefined;
  const raison = `l’atelier écrit la liste ${visible(c.liste)} par adresse, sans la région`;
  if (l.avant !== null) return `son adresse est aussi celle du lien ${visible(autre.id)}, gardé : ${raison}`;
  if (!parAdresse) return `la liste lien a déjà cette adresse pour la même région, au lien ${visible(autre.id)}`;
  return `la liste ${visible(c.liste)} a déjà cette adresse, au lien ${visible(autre.id)} : ${raison}`;
}

/**
 * C11 : l'arrivée des liens jugés « applique », une copie. Une modification garde son rang, un ajout va en fin de liste
 * dans l'ordre du fichier, et les rangs des listes touchées se recalculent depuis 0 (D8, D16).
 */
export function appliquerLiens(depart: Lignes, lignes: readonly LigneLien[]): Lignes {
  const gardes = new Map(depart.liens.map((l) => [l.id as string, { ...l }]));
  const ajouts: Lien[] = [];
  const touchees = new Set<string>();
  for (const l of lignes) {
    const cible = gardes.get(l.id);
    if ((l.avant === null) !== (cible === undefined)) throw new Error(`appliquerLiens : lien ${l.id} ${cible === undefined ? 'introuvable' : 'déjà là'}`);
    touchees.add(liste(cote(l)));
    if (l.apres === null) gardes.delete(l.id);
    else if (cible === undefined) ajouts.push({ ...l.apres });
    else gardes.set(l.id, { ...l.apres, rang: cible.rang });
  }
  for (const t of touchees) {
    const enPlace = [...gardes.values()].filter((x) => liste(x) === t).sort((a, b) => (a.rang as number) - (b.rang as number));
    [...enPlace, ...ajouts.filter((x) => liste(x) === t)].forEach((x, rang) => { x.rang = rang; });
  }
  return { ...depart, liens: [...gardes.values(), ...ajouts] };
}
