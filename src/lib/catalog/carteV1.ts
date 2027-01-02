/**
 * Les liens qu'affiche une carte de la V1, avec l'origine de chacun.
 *
 * C'est la règle de `liensDeCarteActuelle` (`liensOeuvre.ts`), celle de
 * `RecoCard.astro` dans Reco, reprise sans les liens dérivés : `liensOeuvre.ts` importe
 * `merchants` sans extension et ne se charge pas dans Node sans Vite, où
 * tourne l'outil des lots. Un test compare les deux sur tout le corpus.
 *
 * - la base est `links` ; une carte sans `links` affiche des liens dérivés
 *   (`resolveLinks`), que le lot 1 ne déplace pas : `undefined` ;
 * - `linkOverrides` remplace une adresse par libellé, lu sans `Object.hasOwn`,
 *   comme dans le composant ;
 * - `customLinks` passe devant ;
 * - seules les adresses `http` et `https` restent (`isSafeUrl`) ;
 * - un lien dont le libellé (casse ignorée) ou l'adresse est déjà vu est retiré ;
 * - six liens au plus.
 */
import type { Json } from './invariants.ts';

export interface LienAffiche {
  label: string;
  url: string;
  /** `links[i]` ou `customLinks[i]` : le lien du fichier qui est affiché. */
  origine: string;
}

const estObjet = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);

function sure(u: unknown): boolean {
  if (typeof u !== 'string' || u.length === 0) return false;
  try {
    const p = new URL(u);
    return p.protocol === 'http:' || p.protocol === 'https:';
  } catch {
    return false;
  }
}

export function liensAffichesV1(reco: Json): LienAffiche[] | undefined {
  const liens = Array.isArray(reco.links) ? reco.links : [];
  if (liens.length === 0) return undefined;
  const surcharges = (estObjet(reco.linkOverrides) ? reco.linkOverrides : {}) as Record<string, unknown>;
  const base: LienAffiche[] = liens.flatMap((l, i) => {
    if (!estObjet(l) || typeof l.label !== 'string' || typeof l.url !== 'string') return [];
    const s = surcharges[l.label];
    return [{ label: l.label, url: s ? (s as string) : l.url, origine: `links[${i}]` }];
  });
  const perso: LienAffiche[] = (Array.isArray(reco.customLinks) ? reco.customLinks : []).flatMap((l, i) =>
    estObjet(l) && typeof l.label === 'string' && typeof l.url === 'string' ? [{ label: l.label, url: l.url, origine: `customLinks[${i}]` }] : []);
  const libelles = new Set<string>();
  const adresses = new Set<string>();
  const vus: LienAffiche[] = [];
  for (const l of [...perso, ...base].filter((x) => sure(x.url))) {
    const k = l.label.toLowerCase();
    if (libelles.has(k) || adresses.has(l.url)) continue;
    libelles.add(k);
    adresses.add(l.url);
    vus.push(l);
  }
  return vus.slice(0, 6);
}
