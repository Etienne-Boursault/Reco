/**
 * Le lot 1 des valeurs (`05` § 3, PR-MC-donnees) : les adresses et les
 * libellés des fichiers de la V1, calculés sans rien écrire.
 *
 * - R-L5, forme fixe, partout (DV-02 A, E9 B, D-3 A) : les liens, liens
 *   personnalisés et diffuseurs, les surcharges et les identifiants qui sont
 *   des adresses, sur les recos (écartées comprises) et sur les œuvres. Steam
 *   garde l'identifiant seul (D-4 A).
 * - R-L6, libellés (E4 B, L-01 B) : la liste validée, puis la nature déduite
 *   de l'adresse, sur les liens des recos non écartées, le périmètre de la
 *   liste, et sur ceux des œuvres.
 * - Une surcharge (`linkOverrides`) se lit par libellé : sa clé est renommée
 *   avec le libellé qu'elle vise, et la nature se lit sur l'adresse qu'elle
 *   affiche. Une surcharge qu'aucun lien ne vise est déjà sans effet : elle
 *   reste telle quelle, et elle est listée. Les contrôles sont dans
 *   `lotControles.ts`.
 *
 * `tmdb` en entier (R-V7) n'est pas ici : c'est un changement de type, que la
 * V1 ne porte pas (`05` § 3, « V2 seule ») ; `normaliser()` le fait déjà.
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit, écrit et rapporte.
 */
import { liensAffichesV1 } from './carteV1.ts';
import type { LienAffiche } from './carteV1.ts';
import { estObjet } from './formes.ts';
import type { Corpus, Entree, Json } from './invariants.ts';
import { formeFixe, libelleRegle, libelleValide, LIBELLES_VALIDES, plateforme, poigneeDesLiens } from './plateforme.ts';
import type { ContexteAdresse, TableLibelles } from './plateforme.ts';

export const REGLES = Object.freeze({
  forme: 'R-L5 : forme fixe (DV-02 A, E9 B, D-3 A, D-4 A)',
  table: 'R-L6 : liste validée (E4 B, « Liste OK » du 5/11)',
  nature: 'R-L6 : nature d’après l’adresse (L-01 B)',
  tableEtNature: 'R-L6 : liste validée, puis nature d’après l’adresse (E4 B, L-01 B)',
  cle: 'R-L6 : clé de surcharge renommée avec son libellé',
});

/** Les identifiants externes qui sont des adresses (ceux de `normaliser`). */
export const IDS_ADRESSES = ['watchPage', 'website', 'deezer', 'spotify'] as const;
const LISTES = ['links', 'customLinks', 'watchProviders'] as const;

export interface Changement {
  fichier: string;
  champ: string;
  avant: string;
  apres: string;
  regle: string;
}

export interface ResultatLot {
  changements: Changement[];
  /** Les fichiers qui changent : chemin (relatif au contenu) → données réécrites. */
  apres: Map<string, Json>;
  /** Clés de surcharge qu'aucun lien du fichier (ou des recos de l'œuvre) ne porte : laissées telles quelles. */
  surchargesInertes: { fichier: string; cle: string }[];
  /** Clés de surcharge dont le libellé visé prend deux libellés différents : laissées, à trancher. */
  surchargesAmbigues: { fichier: string; cle: string; cibles: string[] }[];
  /**
   * Surcharges qui envoient un lien vers une autre plateforme que la sienne :
   * le libellé, réécrit d'après l'adresse du lien, nomme alors une plateforme
   * que la carte ne montre pas (`ubm-1317` : « TMDB — où regarder » vers
   * JustWatch). La clé suit le libellé ; le cas est listé pour le lot 6.
   */
  surchargesAutrePlateforme: { fichier: string; cle: string; lien: string; surcharge: string }[];
  /** Deux clés de surcharge d'un fichier qui viseraient le même libellé : aucune n'est renommée, l'écriture est refusée. */
  surchargesEnConflit: { fichier: string; cles: string[]; cible: string }[];
  /**
   * Cartes de la V1 qui perdent un lien affiché, quelle qu'en soit la cause :
   * la carte dédoublonne par libellé (casse ignorée) et par adresse, avec les
   * `customLinks`, et en garde six (`liensAffichesV1`). Listées, pas tranchées.
   */
  cartesQuiPerdent: { fichier: string; perdus: LienAffiche[]; apres: LienAffiche[] }[];
}

const texte = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const statut = (d: Json): string => texte(d.status) ?? 'draft';

/** Les problèmes qui empêchent le lot de tourner sur un corpus (la cible n'a pas la forme attendue). */
export function problemesDeForme(corpus: Corpus): string[] {
  const p: string[] = [];
  for (const c of ['recos', 'items', 'mentions'] as const) {
    if (corpus[c].length === 0) p.push(`${c} : aucun fichier`);
    const vus = new Map<string, string>();
    for (const e of corpus[c]) {
      if (e.donnees === undefined) p.push(`${e.chemin} : illisible (${e.erreur ?? '?'})`);
      else if (texte(e.donnees.id) === undefined) p.push(`${e.chemin} : sans identifiant`);
      else if (vus.has(e.donnees.id as string)) p.push(`${e.chemin} : identifiant ${String(e.donnees.id)} déjà porté par ${vus.get(e.donnees.id as string)}`);
      else vus.set(e.donnees.id as string, e.chemin);
    }
  }
  return p;
}

/** Le contexte YouTube d'une œuvre, comme `arbitrerLiens` : sa poignée unique, son identifiant de chaîne. */
function contextes(corpus: Corpus): { deReco: Map<string, string>; publiques: Map<string, Json[]>; ctx: Map<string, ContexteAdresse> } {
  const mentions = new Map(corpus.mentions.filter((e) => e.donnees).map((e) => [String(e.donnees!.id), e.donnees!]));
  const items = new Map(corpus.items.filter((e) => e.donnees).map((e) => [String(e.donnees!.id), e.donnees!]));
  const deReco = new Map<string, string>();
  const publiques = new Map<string, Json[]>();
  for (const e of corpus.recos) {
    const r = e.donnees;
    const m = r === undefined ? undefined : mentions.get(String(r.id));
    const o = m === undefined ? undefined : texte(m.itemId);
    if (r === undefined || o === undefined) continue;
    deReco.set(String(r.id), o);
    if (statut(r) === 'validated' && statut(m!) === 'validated') publiques.set(o, [...(publiques.get(o) ?? []), r]);
  }
  const ctx = new Map<string, ContexteAdresse>();
  for (const [o, rs] of publiques) {
    const it = items.get(o);
    const deFiche = estObjet(it?.externalIds) ? texte(it.externalIds.youtubeChannelId) : undefined;
    // La fiche n'a pas encore l'identifiant de chaîne (il vient des recos par
    // une C2 du lot 2) : on prend la valeur unique de ses recos publiques,
    // celle que `normaliser` retient pour l'œuvre.
    const desRecos = new Set(rs.map((r) => (estObjet(r.externalIds) ? texte(r.externalIds.youtubeChannelId) : undefined)).filter((v) => v !== undefined));
    const id = deFiche ?? (desRecos.size === 1 ? [...desRecos][0] : undefined);
    const poignee = poigneeDesLiens(rs.map((r) => r.links));
    ctx.set(o, { ...(poignee === undefined ? {} : { poignee }), ...(id === undefined ? {} : { youtubeChannelId: id }) });
  }
  return { deReco, publiques, ctx };
}

/** Une surcharge non vide portée par le fichier pour ce libellé, lue comme la carte la lit. */
function surchargeDe(surcharges: unknown, libelle: string): string | undefined {
  const s = estObjet(surcharges) && Object.hasOwn(surcharges, libelle) ? surcharges[libelle] : undefined;
  return typeof s === 'string' && s !== '' ? s : undefined;
}

/**
 * Le libellé qu'un lien prend au lot, et la règle qui le fait. La nature se
 * lit sur l'adresse que la carte affiche : celle de la surcharge quand elle
 * reste sur la plateforme du lien. Une surcharge vers une autre plateforme
 * laisse la règle lire l'adresse du lien ; elle est listée à part.
 */
function libelleDuLot(label: string, url: string, surcharges: unknown, contexte: ContexteAdresse, table: TableLibelles): { final: string; regle: string } {
  const s = surchargeDe(surcharges, label);
  const affichee = s !== undefined && plateforme(s) === plateforme(url) ? formeFixe(s, contexte) : url;
  const valide = libelleValide(label, affichee, table) ?? label;
  const final = libelleRegle(label, affichee, table);
  return { final, regle: final === valide ? REGLES.table : valide === label ? REGLES.nature : REGLES.tableEtNature };
}

/** Le nouveau libellé de chaque libellé de liens, s'il est unique ; les ambigus à part. */
function renommages(sources: { liens: unknown; surcharges: unknown }[], contexte: ContexteAdresse, table: TableLibelles, reecrits: boolean): { uniques: Map<string, string>; ambigus: Map<string, string[]> } {
  const cibles = new Map<string, Set<string>>();
  for (const { liens, surcharges } of sources) {
    for (const l of Array.isArray(liens) ? liens : []) {
      if (!estObjet(l) || typeof l.url !== 'string' || typeof l.label !== 'string') continue;
      // Un libellé qui n'est pas réécrit (reco écartée) garde sa surcharge telle quelle.
      const vers = reecrits ? libelleDuLot(l.label, formeFixe(l.url, contexte), surcharges, contexte, table).final : l.label;
      cibles.set(l.label, (cibles.get(l.label) ?? new Set()).add(vers));
    }
  }
  const uniques = new Map<string, string>();
  const ambigus = new Map<string, string[]>();
  for (const [de, vers] of cibles) {
    if (vers.size === 1) uniques.set(de, [...vers][0]);
    else ambigus.set(de, [...vers].sort());
  }
  return { uniques, ambigus };
}

/**
 * Calcule le lot 1 sur un corpus lu par `lireCorpus` : chaque changement, et
 * les données réécrites des seuls fichiers qui changent. Rien n'est écrit.
 */
export function calculerLot1(corpus: Corpus, table: TableLibelles = LIBELLES_VALIDES): ResultatLot {
  const res: ResultatLot = {
    changements: [], apres: new Map(), surchargesInertes: [], surchargesAmbigues: [], surchargesAutrePlateforme: [],
    surchargesEnConflit: [], cartesQuiPerdent: [],
  };
  const { deReco, ctx } = contextes(corpus);
  const recosDe = new Map<string, Json[]>();
  for (const e of corpus.recos) {
    const r = e.donnees;
    const o = r === undefined ? undefined : deReco.get(String(r.id));
    if (r !== undefined && o !== undefined && statut(r) !== 'discarded') recosDe.set(o, [...(recosDe.get(o) ?? []), r]);
  }

  const traiter = (e: Entree, contexte: ContexteAdresse, libelles: boolean, sources: () => { liens: unknown; surcharges: unknown }[]): void => {
    if (e.donnees === undefined) return;
    const d = structuredClone(e.donnees);
    const noter = (champ: string, avant: string, apres: string, regle: string): void => {
      res.changements.push({ fichier: e.chemin, champ, avant, apres, regle });
    };
    for (const liste of LISTES) {
      const ls = d[liste];
      if (!Array.isArray(ls)) continue;
      ls.forEach((l, i) => {
        if (!estObjet(l) || typeof l.url !== 'string') return;
        const fixe = formeFixe(l.url, contexte);
        if (fixe !== l.url) noter(`${liste}[${i}].url`, l.url, fixe, REGLES.forme);
        if (liste === 'links' && libelles && typeof l.label === 'string') {
          const { final, regle } = libelleDuLot(l.label, fixe, e.donnees!.linkOverrides, contexte, table);
          if (final !== l.label) {
            noter(`${liste}[${i}].label`, l.label, final, regle);
            l.label = final;
          }
        }
        l.url = fixe;
      });
    }
    if (estObjet(d.linkOverrides)) {
      const surcharges = d.linkOverrides;
      for (const [cle, url] of Object.entries(surcharges)) {
        const fixe = typeof url === 'string' ? formeFixe(url, contexte) : url;
        if (typeof url === 'string' && fixe !== url) {
          noter(`linkOverrides[${JSON.stringify(cle)}]`, url, fixe as string, REGLES.forme);
          surcharges[cle] = fixe;
        }
      }
      const src = sources();
      for (const { liens, surcharges: s } of src) {
        for (const l of Array.isArray(liens) ? liens : []) {
          if (!estObjet(l) || typeof l.label !== 'string' || typeof l.url !== 'string') continue;
          const vers = surchargeDe(s, l.label);
          if (vers !== undefined && plateforme(vers) !== plateforme(l.url)) res.surchargesAutrePlateforme.push({ fichier: e.chemin, cle: l.label, lien: l.url, surcharge: vers });
        }
      }
      // Tous les renommages se calculent sur les clés d'origine, ensemble : le
      // résultat ne dépend pas de leur ordre. Deux clés qui viseraient un même
      // libellé ne sont pas renommées : le fichier est listé, et l'outil refuse
      // d'écrire le lot tant que le conflit reste.
      const { uniques, ambigus } = renommages(src, contexte, table, libelles);
      const cles = Object.keys(surcharges);
      const nouvelles = cles.map((k) => (ambigus.has(k) ? k : uniques.get(k) ?? k));
      for (const k of cles) {
        if (ambigus.has(k)) res.surchargesAmbigues.push({ fichier: e.chemin, cle: k, cibles: ambigus.get(k)! });
        else if (!uniques.has(k)) res.surchargesInertes.push({ fichier: e.chemin, cle: k });
      }
      const enConflit = [...new Set(nouvelles.filter((n, i) => nouvelles.indexOf(n) !== i))].sort();
      for (const cible of enConflit) res.surchargesEnConflit.push({ fichier: e.chemin, cles: cles.filter((_, i) => nouvelles[i] === cible), cible });
      if (enConflit.length === 0 && nouvelles.some((n, i) => n !== cles[i])) {
        cles.forEach((k, i) => {
          if (nouvelles[i] !== k) noter(`linkOverrides : clé ${JSON.stringify(k)}`, k, nouvelles[i], REGLES.cle);
        });
        d.linkOverrides = Object.fromEntries(cles.map((k, i) => [nouvelles[i], surcharges[k]]));
      }
    }
    if (estObjet(d.externalIds)) {
      for (const k of IDS_ADRESSES) {
        const v = d.externalIds[k];
        if (typeof v !== 'string') continue;
        const fixe = formeFixe(v, contexte);
        if (fixe !== v) {
          noter(`externalIds.${k}`, v, fixe, REGLES.forme);
          d.externalIds[k] = fixe;
        }
      }
    }
    if (!res.changements.some((c) => c.fichier === e.chemin)) return;
    res.apres.set(e.chemin, d);
  };

  for (const e of corpus.recos) {
    const r = e.donnees;
    if (r === undefined) continue;
    const o = deReco.get(String(r.id));
    traiter(e, (o === undefined ? undefined : ctx.get(o)) ?? {}, statut(r) !== 'discarded', () => [{ liens: r.links, surcharges: r.linkOverrides }]);
    // La carte de la V1 avant et après : chaque lien affiché qui ne l'est plus.
    const apres = res.apres.get(e.chemin);
    if (apres === undefined || statut(r) === 'discarded') continue;
    const avant = liensAffichesV1(r);
    const ensuite = liensAffichesV1(apres);
    if (avant === undefined || ensuite === undefined) continue;
    const restent = new Set(ensuite.map((l) => l.origine));
    const perdus = avant.filter((l) => !restent.has(l.origine));
    if (perdus.length > 0) res.cartesQuiPerdent.push({ fichier: e.chemin, perdus, apres: ensuite });
  }
  for (const e of corpus.items) {
    const it = e.donnees;
    if (it === undefined) continue;
    const o = String(it.id);
    traiter(e, ctx.get(o) ?? {}, true, () => [
      { liens: it.links, surcharges: it.linkOverrides },
      ...(recosDe.get(o) ?? []).map((r) => ({ liens: r.links, surcharges: r.linkOverrides })),
    ]);
  }
  return res;
}

/** Les adresses réécrites, une par couple avant/après, avec leurs occurrences : la liste à vérifier dans un navigateur (R-L5). */
export function adressesAVerifier(changements: Changement[]): { avant: string; apres: string; plateforme: string; occurrences: number; exemple: string }[] {
  const parCouple = new Map<string, { avant: string; apres: string; plateforme: string; occurrences: number; exemple: string }>();
  for (const c of changements) {
    if (c.regle !== REGLES.forme) continue;
    const k = `${c.avant}\u0000${c.apres}`;
    const e = parCouple.get(k) ?? { avant: c.avant, apres: c.apres, plateforme: plateforme(c.avant) ?? '', occurrences: 0, exemple: `${c.fichier} ${c.champ}` };
    e.occurrences += 1;
    parCouple.set(k, e);
  }
  return [...parCouple.values()].sort((a, b) => (a.plateforme < b.plateforme ? -1 : a.plateforme > b.plateforme ? 1 : a.avant < b.avant ? -1 : 1));
}
