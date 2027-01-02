/**
 * Le décorateur `avecVignettes` du client de venus (plan PR-10 § 4.5 ; PR10-D10, D18, 24/11/2026) : sur la conduite
 * `deposer` d'un envoi (409 `vignettes-absentes`, D18), il lit chaque fichier listé au magasin (`lire`, qui revérifie le
 * SHA-256), le dépose, puis renvoie le même envoi, une fois ; toute autre issue passe telle quelle.
 *
 * Choix qui peuvent surprendre :
 * - D10 : les dépôts s'espacent de 600 ms par une attente injectée (100 par minute, sous les 120 du rythme du site) ;
 * - D10 : un fichier absent du magasin, un dépôt qui ne confirme pas, ou un second `deposer` au renvoi rendent
 *   `reessayer` : l'envoi reste dans `envois/` et la reprise d'`envoi.ts` le renvoie au passage suivant ; la reprise a une
 *   fin, car passé 24 h le site répond `approbation-expiree` (étape 4 bis, avant le refus des vignettes), qui passe ici
 *   telle quelle et qu'`envoi.ts` abandonne. Le décorateur n'alerte pas : la condition `magasin` de la vérification dit le
 *   fichier qui manque (D20) ; un dépôt en défaut, le client l'a déjà alerté (D18) ;
 * - P-2 (PR-MENAGE-IMPORT, 25/11/2026) : une seule entrée par SHA-256 avant les dépôts, et le compte dit « sur <n>
 *   fichier(s) listé(s) », n le nombre de SHA-256 distincts ; sans cela, deux noms de mêmes octets se déposaient deux fois ;
 * - le `code` de ce `reessayer` porte le texte (déposées, déjà là, listées, la raison de l'arrêt), qu'`envoi.ts` rend
 *   tel quel ; sa `cause`, que la vérification compte, est celle du dépôt qui réessaie (`rythme`, `injoignable`), sinon
 *   `vignettes-absentes` ;
 * - F4 : un fichier abîmé au magasin, ou illisible, lève `EnvoiImpossible`, que la vérification dit comme tout arrêt de
 *   la reprise ; l'envoi reste dans `envois/`. Le contrôle d'avant marquage (D11) l'arrête d'ordinaire plus tôt.
 *
 * `controleDuMagasin` (PR10-D11, D20, 24/11/2026) : le port `controleVignettes` du `Contexte` d'`envoi.ts`, que seul
 * `principal.ts` pose (le poste n'a pas de vignettes) ; il dit ce qui manque au magasin, ou rien. Le texte compte toutes
 * les manquantes et n'en nomme que cinq (F8 : un `complet` en désigne des centaines) ; une lecture en échec se dit (F4),
 * pour qu'`envoi.ts` s'arrête ou attende par sa conduite d'un arrêt, jamais par une exception d'un autre type.
 * MENAGE-D1 (25/11/2026) : il rend aussi le nombre des manquantes, que la condition `magasin` compare au plus haut déjà
 * dit ; un texte illisible (le magasin, ou le dossier des vignettes, P-8) n'a pas de nombre.
 *
 * `deposerAbsentes` (PR10-D12, 24/11/2026) : la vérification dépose les absentes qu'`etat` liste, par la boucle du décorateur
 * (mêmes contrôles, même espacement, F2) ; elle passe un fichier qui manque au magasin, au lieu de s'arrêter, car la
 * condition `magasin` de la même vérification le nomme (D20).
 */
import type { Buffer } from 'node:buffer';
import type { Client } from './client.ts';
import { EnvoiImpossible } from './envoi.ts';
import type { VignetteDesignee } from '../lib/catalog/vignettesPublication.ts';
import { DossierVignettesIllisible, lire, MAGASIN_ILLISIBLE, remplir } from './magasinVignettes.ts';
import type { ManqueDuMagasin } from './magasinVignettes.ts';
import type { Issue } from './reponses.ts';

/** D10 : l'espacement de deux dépôts. */
export const ESPACEMENT_MS = 600;
const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Les dépôts des `absentes`, lues au magasin de `d`, 600 ms entre deux dépôts (D10) : la règle du décorateur et de la
 * vérification (D12, F2). `sauter` (la vérification) passe un fichier absent, abîmé ou illisible au lieu de s'arrêter :
 * la condition `magasin` de la même vérification le dit (D20). Rend le compte et, s'il y a lieu, la raison de l'arrêt.
 */
async function deposerListe(client: Client, d: string, listees: readonly VignetteDesignee[], attendre: (ms: number) => Promise<void>, sauter: boolean): Promise<{ compte: string; arret?: { raison: string; cause?: string } }> {
  // P-2 : le site range par SHA-256 ; deux noms de mêmes octets ne se déposent qu'une fois, même face à un site d'avant.
  const absentes = [...new Map(listees.map((a) => [a.sha256, a])).values()];
  const n = { deposee: 0, 'deja-deposee': 0 };
  const compte = (): string => `${n.deposee} déposée(s), ${n['deja-deposee']} déjà sur le site, sur ${absentes.length} fichier(s) listé(s)`;
  for (const a of absentes) {
    let octets: Buffer | undefined;
    try {
      octets = lire(d, a.sha256);
    } catch (x) {
      if (sauter) continue;
      throw new EnvoiImpossible(`vignette ${a.nom} : ${(x as Error).message} : rien n’est déposé, l’envoi reste dans envois/ et reprend au passage suivant`);
    }
    if (octets === undefined) {
      if (sauter) continue;
      return { compte: compte(), arret: { raison: `${a.nom} (${a.sha256}) absent du magasin de venus` } };
    }
    if (n.deposee + n['deja-deposee'] > 0) await attendre(ESPACEMENT_MS);
    const r = await client.deposer(octets);
    if (r.conduite !== 'confirmer') return { compte: compte(), arret: { raison: `le dépôt de ${a.nom} : ${r.conduite} ${r.code}`, cause: r.conduite === 'reessayer' ? r.cause : undefined } };
    n[r.valeur.resultat] += 1;
  }
  return { compte: compte() };
}

/** Le client `client`, dont les envois déposent les vignettes absentes depuis le magasin du dossier `publication/` `d`. */
export function avecVignettes(client: Client, d: string, attendre: (ms: number) => Promise<void> = dormir): Client {
  return {
    ...client,
    envoyer: async (e) => {
      const i = await client.envoyer(e);
      if (i.conduite !== 'deposer') return i;
      const { compte, arret } = await deposerListe(client, d, i.absentes, attendre, false);
      const reessayer = (raison: string, cause = 'vignettes-absentes'): Issue<never> => ({ conduite: 'reessayer', cause, code: `vignettes-absentes : ${compte} ; ${raison}` });
      if (arret !== undefined) return reessayer(arret.raison, arret.cause);
      const renvoi = await client.envoyer(e);
      return renvoi.conduite === 'deposer' ? reessayer(`le site en dit encore ${renvoi.nombre} absente(s) au renvoi`) : renvoi;
    },
  };
}

/** D12 : les dépôts de la vérification, des absentes qu'`etat` liste ; un dépôt qui ne confirme pas l'arrête, la suivante reprend, sans alerte. */
export async function deposerAbsentes(client: Client, d: string, absentes: readonly VignetteDesignee[], attendre: (ms: number) => Promise<void> = dormir): Promise<void> {
  await deposerListe(client, d, absentes, attendre, true);
}

/**
 * D11, D20 : ce qui manque au magasin du dossier `publication/` `d` pour les vignettes `v`, ou `undefined` s'il les a toutes, intactes.
 * R1.1 (tour 1) : il range d'abord au magasin, depuis `dossierVignettes` (D19), les fichiers que le remède dit de recopier : sans cela,
 * `preparer`, qui reprend l'envoi avant de remplir, ne le ferait jamais.
 */
export function controleDuMagasin(d: string, dossierVignettes: string): (v: readonly VignetteDesignee[]) => ManqueDuMagasin | undefined {
  return (v) => {
    let m: VignetteDesignee[];
    try {
      m = remplir(d, dossierVignettes, v);
    } catch (x) {
      return { texte: x instanceof DossierVignettesIllisible ? x.message : `${MAGASIN_ILLISIBLE} (${(x as Error).message})` };
    }
    if (m.length === 0) return undefined;
    const noms = m.slice(0, 5).map((x) => `${x.nom} (${x.sha256})`).join(', ');
    return { texte: `le magasin des vignettes de venus n’a pas ${m.length} vignette(s) intacte(s) : ${noms}${m.length > 5 ? `, et ${m.length - 5} autre(s)` : ''}`, nombre: m.length };
  };
}
