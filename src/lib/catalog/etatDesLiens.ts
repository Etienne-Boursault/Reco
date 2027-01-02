/**
 * `etat` et `verifieLe` des liens de chaque œuvre, tirés du journal des adresses
 * (PR-IMPORT, PRIMP-D6, 24/11/2026 ; `05`, ligne PR-IMPORT) : une photographie
 * prise à l'amorçage, que les écrivains gardent ensuite.
 *
 * - Les lignes viennent de `tools/liens_journaux_json.py`, qui les a validées
 *   (PRIMP-D21) et filtrées par source : rien n'est rejugé ici (F2).
 * - La clé d'un lien de l'œuvre se calcule dans le contexte du porteur de la
 *   ligne, avec sa région : celui de la carte pour une ligne de carte, la carte
 *   étant rapportée à son œuvre par sa mention ; celui de la fusion de l'œuvre
 *   pour une ligne d'œuvre. Une même adresse a donc deux clés selon la ligne,
 *   et une clé peut désigner plusieurs liens de l'œuvre : chacun la reçoit.
 * - `etat` est le dernier événement, dans l'ordre du journal ; `verifieLe` le
 *   `le` du dernier `ok`, `mort` ou `douteux`. Un lien sans événement n'a aucun
 *   des deux. Une ligne dont la clé n'est plus sur l'œuvre, ou dont le porteur
 *   n'a pas d'œuvre, est ignorée et comptée ; `retraits.jsonl` n'est pas lu.
 *
 * 25/11/2026, PR-MENAGE-IMPORT, A-3 (T1-F9) : `contexteDeLOeuvre` est partagé avec `planAmorcage`, qui juge par lui la
 * perte d'un lien de la V1 ; changer ce contexte change aussi ce jugement.
 */
import type { Corpus, Json } from './invariants.ts';
import { cleSure, rejetsDe } from './liensCommuns.ts';
import type { Lien } from './modele.ts';
import type { ResultatNormalisation } from './normaliser.ts';
import type { ContexteAdresse } from './plateforme.ts';
import { poigneeDesLiens } from './plateforme.ts';

export type EtatAdresse = 'non-verifie' | 'ok' | 'mort' | 'douteux';

/** Une ligne de `adresses.jsonl`, telle que la rend `liens_journaux_json.py`. */
export interface LigneAdresse {
  le: string;
  etape: string;
  sourceId: string;
  cle: string;
  url: string;
  etat: EtatAdresse;
  region?: string;
  avant?: string;
  carte?: string;
  oeuvre?: string;
}

export interface EtatLien {
  etat: EtatAdresse;
  verifieLe?: string;
}

export interface EtatDesLiens {
  /** Œuvre → ses liens du modèle, dans leur ordre, chacun avec son état s'il en a un ; seules les œuvres qui en ont un. */
  liens: Map<string, (Lien & Partial<EtatLien>)[]>;
  /** Les lignes ignorées : clé absente de l'œuvre, ou porteur sans œuvre. */
  ignorees: number;
}

const texte = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Le contexte de la carte seule : son `youtubeChannelId` et la seule `@poignée` de ses liens non rejetés (`contexte_de_carte(doc, doc, doc)`, T1-4). */
export function contexteDeCarte(r: Json): ContexteAdresse {
  const ids = r.externalIds !== null && typeof r.externalIds === 'object' ? (r.externalIds as Json) : {};
  const id = texte(ids.youtubeChannelId);
  const ctx0: ContexteAdresse = id === undefined ? {} : { youtubeChannelId: id };
  const rejets = rejetsDe(r.linksRejected, ctx0).cles;
  const liens = Array.isArray(r.links) ? r.links.filter((l) => { const c = cleSure((l as { url?: unknown } | null)?.url, ctx0); return c === undefined || !rejets.has(c); }) : [];
  const poignee = poigneeDesLiens([liens]);
  return { ...(poignee === undefined ? {} : { poignee }), ...(id === undefined ? {} : { youtubeChannelId: id }) };
}

/** Le contexte d'une adresse de l'œuvre, celui de sa fusion ; une œuvre sans carte n'a pas de fusion, son contexte est vide, comme celui de `fusionDeLOeuvre` sans poignée (A-3, F2 : partagé avec `planAmorcage`). */
export const contexteDeLOeuvre = (n: ResultatNormalisation, oeuvre: string): ContexteAdresse => n.fusionsDesOeuvres.get(oeuvre)?.contexte ?? {};

export function etatDesLiens(lignes: readonly LigneAdresse[], corpus: Corpus, n: ResultatNormalisation): EtatDesLiens {
  const oeuvreDeCarte = new Map(corpus.mentions.map((m) => [texte(m.donnees?.id), texte(m.donnees?.itemId)]));
  const cartes = new Map(corpus.recos.map((r) => [texte(r.donnees?.id), r.donnees]));
  const etats = new Map<string, Map<number, EtatLien>>();
  let ignorees = 0;
  for (const l of lignes) {
    const oeuvre = l.oeuvre ?? oeuvreDeCarte.get(l.carte);
    const liens = oeuvre === undefined ? undefined : n.modele.oeuvres.get(oeuvre)?.links;
    const carte = cartes.get(l.carte);
    const contexte = l.carte === undefined ? contexteDeLOeuvre(n, oeuvre!) : carte && contexteDeCarte(carte);
    const vises = contexte === undefined ? [] : (liens ?? []).flatMap((x, i) => (cleSure(x.url, contexte) === l.cle && (x.region ?? '') === (l.region ?? '') ? [i] : []));
    if (vises.length === 0) {
      ignorees += 1;
      continue;
    }
    const parLien = etats.get(oeuvre!) ?? new Map<number, EtatLien>();
    etats.set(oeuvre!, parLien);
    for (const i of vises) {
      const verifieLe = l.etat === 'non-verifie' ? parLien.get(i)?.verifieLe : l.le;
      parLien.set(i, { etat: l.etat, ...(verifieLe === undefined ? {} : { verifieLe }) });
    }
  }
  const sortie = new Map<string, (Lien & Partial<EtatLien>)[]>();
  for (const [oeuvre, parLien] of etats) {
    sortie.set(oeuvre, n.modele.oeuvres.get(oeuvre)!.links!.map((x, i) => ({ ...x, ...parLien.get(i) })));
  }
  return { liens: sortie, ignorees };
}
