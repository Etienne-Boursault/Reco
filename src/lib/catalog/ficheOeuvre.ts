/**
 * Les liens de la fiche d'une œuvre (`02` § 4.4), que montre la V2 depuis le
 * lot 8. La carte a les siens dans `liensOeuvre.ts` (`liensDeCarte`).
 */
import { liensBrutsDeLOeuvre, liensDesRecommandations, tousLesLiens } from '../work/aggregator.ts';
import type { WorkExternalLink } from '../work/aggregator.ts';
import type { Oeuvre } from './modele.ts';
import { estRecherche, plateforme } from './plateforme.ts';

export type LienDeFiche = WorkExternalLink;

/**
 * Les liens de la fiche d'une œuvre (`02` § 4.4) :
 * 1. `customLinks`, `watchProviders`, puis les liens dérivés des identifiants,
 *    dédoublonnés **par adresse** seulement : avec des libellés uniformes
 *    (R-L6), deux liens directs « Deezer » n'en font plus un (R-L1) ;
 * 2. puis `links`, dédoublonnés par adresse ; un lien de recherche s'efface
 *    devant un lien direct du même hôte ;
 * 3. `linkOverrides` ne s'applique pas, comme dans la V1.
 * Les briques sont celles de la fiche de la V1 (`liensBrutsDeLOeuvre`,
 * `liensDesRecommandations`, `tousLesLiens`) : seul le dédoublonnage par
 * libellé de `workExternalLinks` disparaît. Ce changement est listé au lot 5.
 *
 * Puis, par plateforme et non plus par hôte exact : une recherche s'efface
 * devant un lien direct de la même plateforme, où qu'il soit (R-L2), et
 * devant une recherche déjà retenue de la même plateforme (L8-1 A) : deux
 * jeux « où regarder » écrits avec deux graphies du titre ne montrent plus
 * chaque site deux fois. Deux liens directs restent tous les deux (R-L1).
 */
export function liensDeFiche(o: Oeuvre): LienDeFiche[] {
  const liens = tousLesLiens(liensBrutsDeLOeuvre(o), liensDesRecommandations([o.links ?? []]));
  // `tousLesLiens` ne garde que des adresses http(s) : chacune a sa plateforme.
  const de = (l: LienDeFiche): string => plateforme(l.url)!;
  const directs = new Set(liens.filter((l) => !estRecherche(l.url)).map(de));
  const recherches = new Set<string>();
  return liens.filter((l) => {
    if (!estRecherche(l.url)) return true;
    const p = de(l);
    if (directs.has(p) || recherches.has(p)) return false;
    recherches.add(p);
    return true;
  });
}
