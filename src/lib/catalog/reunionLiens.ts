/**
 * Ce que la construction réunit sur chaque œuvre (plan `plans/2c-3-reunion.md`,
 * § 6.1, 2c-3a, 14/11) : la fixture `tests/fixtures/liens/reunion.json`, que
 * `scripts/reunion-liens.ts` écrit, et que le portage Python
 * (`tools/liens_oeuvre.py`) doit rendre œuvre pour œuvre (`tests/test_liens_oeuvre.py`).
 *
 * Calculée sans `decisionsLiens` (§ 5.1 du plan) : sans décisions, les quatre
 * œuvres du lot 5 ont des attributs divergents, la construction les met en
 * attente, et la réunion les diffère pour la même raison (D27) ; le fichier des
 * décisions vit hors du dépôt (`RECO_ARBITRAGES`), et le test ne dépend pas de lui.
 *
 * Au-delà de `TAILLE_MAX` octets, une œuvre qui n'attend rien n'est plus
 * qu'une empreinte : le SHA-256, en hexadécimal, des octets UTF-8 de sa ligne
 * sérialisée par `stable` (clés triées, sans espace), que le Python reproduit
 * par `json.dumps(…, sort_keys=True, separators=(",", ":"), ensure_ascii=False)`.
 *
 * Rien ici n'est lu par le site.
 */
import { createHash } from 'node:crypto';
import type { Lien } from './modele.ts';
import { stable } from './modele.ts';
import type { ResultatNormalisation } from './normaliser.ts';

/** Au-delà, la fixture garde le détail des seules œuvres en attente (§ 6.1 du plan). */
export const TAILLE_MAX = 2_000_000;

export interface LigneReunion {
  oeuvre: string;
  cartesPrises: string[];
  youtubeChannelId: string | number | null;
  poignee: string | null;
  enAttente: boolean;
  liens: Lien[];
  retraits: unknown[];
  contradictions: unknown[];
  formesReecrites: unknown[];
  formesFixesEcartees: unknown[];
  rejetes: unknown[];
  rejetsIllisibles: number;
}

/** Les œuvres qui ont au moins une carte prise, triées par identifiant. */
export function lignesReunion(r: ResultatNormalisation): LigneReunion[] {
  return [...r.fusionsDesOeuvres].sort(([a], [b]) => (a < b ? -1 : 1)).map(([oeuvre, f]) => ({
    oeuvre,
    cartesPrises: f.cartes,
    youtubeChannelId: r.modele.oeuvres.get(oeuvre)?.externalIds?.youtubeChannelId ?? null,
    poignee: f.contexte.poignee ?? null,
    enAttente: f.enAttente,
    liens: f.fusion.liens,
    retraits: f.fusion.retraits,
    contradictions: f.fusion.contradictions,
    formesReecrites: f.fusion.formesReecrites,
    formesFixesEcartees: f.fusion.formesFixesEcartees,
    rejetes: f.fusion.rejetes,
    rejetsIllisibles: f.fusion.rejetsIllisibles,
  }));
}

/** L'empreinte d'une ligne : SHA-256 de sa sérialisation `stable`. */
export const empreinte = (l: LigneReunion): string => createHash('sha256').update(stable(l), 'utf8').digest('hex');

/**
 * Le fichier de la fixture : une ligne par œuvre, avec son empreinte (le Python
 * vérifie sur elle que sa sérialisation est celle du TS) ; au-delà de `taille`
 * octets, l'empreinte seule pour celles qui n'attendent rien.
 */
export function formaterReunion(lignes: readonly LigneReunion[], commit: string, taille = TAILLE_MAX): string {
  const ecrire = (empreintes: boolean): string => {
    const corps = lignes.map((l) => JSON.stringify(empreintes && !l.enAttente ? { oeuvre: l.oeuvre, empreinte: empreinte(l) } : { ...l, empreinte: empreinte(l) }));
    return `{\n  "description": ${JSON.stringify(
      'Ce que la construction réunit sur chaque œuvre qui a une carte prise, sans decisionsLiens et avec la forme fixe '
        + '(plan 2c-3, § 6.1). Chaque ligne porte son empreinte : le SHA-256 de la ligne sans elle, sérialisée par stable ; '
        + 'au-delà de 2 Mo, une œuvre qui n’attend rien n’est plus que son empreinte. '
        + 'Écrit par scripts/reunion-liens.ts ; Python doit rendre les mêmes lignes (tests/test_liens_oeuvre.py).',
    )},\n  "commit": ${JSON.stringify(commit)},\n  "empreintes": ${empreintes},\n  "oeuvres": [\n${corps.map((c) => `    ${c}`).join(',\n')}\n  ]\n}\n`;
  };
  const complet = ecrire(false);
  return Buffer.byteLength(complet, 'utf8') > taille ? ecrire(true) : complet;
}
