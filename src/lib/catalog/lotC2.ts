/**
 * Le lot 2 des valeurs (`05` § 3, PR-MC-donnees) : les écarts C2, où une
 * seule copie porte la valeur, et les listes « où regarder » vérifiées
 * (R-L7), calculés sans rien écrire.
 *
 * - C2 (`02` § 3.2, « on la garde ») : `normaliser()` décide déjà, champ par
 *   champ, la valeur que l'œuvre ou la citation retient. Le lot l'écrit chez le
 *   propriétaire de la V1 (la fiche d'œuvre ou la mention), puis sur chaque
 *   reco publique dont la vue change : ce sont les miroirs (`02` § 8), dans la
 *   forme des recos (`tmdb` en texte).
 * - SCHÉMA A : `externalIds.deezer`, `externalIds.imdb` et `note` n'ont pas de
 *   place chez le propriétaire de la V1 (le Python les perdrait à la
 *   réécriture suivante). Ils restent en V2 seule ; le lot les liste, sans les
 *   écrire nulle part.
 * - Un créateur suspect (une plateforme) n'est pas recopié : `normaliser()` ne
 *   l'applique pas, le lot ne l'écrit donc pas.
 * - R-L7 : les diffuseurs vérifiés dans le Chrome de l'éditeur passent sur la
 *   fiche (`watchProviders`, avec `name`). Sur les recos, un lien de recherche
 *   remplacé prend l'adresse directe, un lien absent de la plateforme est
 *   retiré, un lien sans compte reste tel quel.
 *
 * Le module est pur : l'outil `scripts/lot-valeurs.ts` lit, écrit et rapporte.
 */
import { estObjet } from './formes.ts';
import type { Corpus, Entree, Json } from './invariants.ts';
import type { VerdictDiffuseur } from './liensOeuvre.ts';
import type { Changement } from './lotLiens.ts';
import { lireCsv } from './lotControles.ts';
import { stable, valeurDe, vueReco } from './modele.ts';
import { normaliser } from './normaliser.ts';
import { estAdresseHttp, estRecherche } from './plateforme.ts';

export const REGLES_LOT2 = Object.freeze({
  c2: 'C2 : la valeur présente (02 § 3.2)',
  miroir: 'C2 : le miroir suit le propriétaire (02 § 8)',
  diffuseurs: 'R-L7 : diffuseurs vérifiés (E3, TQ3 A, COMPTES)',
});

/** SCHÉMA A : sans place chez le propriétaire de la V1, ces champs restent en V2 seule. */
export const HORS_V1 = new Set(['externalIds.deezer', 'externalIds.imdb', 'note']);

/** Une ligne de la vérification des listes « où regarder » : l'adresse de recherche, et les œuvres qui la portent. */
export interface VerdictLu {
  verdict: VerdictDiffuseur;
  oeuvres: Set<string>;
}

const VERDICTS = new Set(['remplace', 'absent', 'sans-compte', 'direct']);

/**
 * Lit le fichier de la passe Chrome (colonnes `adresse`, `oeuvres`, `verdict`,
 * `adresse_directe`). Rend les verdicts par adresse et les problèmes de forme.
 */
export function lireVerdicts(csv: string): { verdicts: Map<string, VerdictLu>; problemes: string[] } {
  const [entete, ...lignes] = lireCsv(csv);
  const verdicts = new Map<string, VerdictLu>();
  const problemes: string[] = [];
  if (entete === undefined) return { verdicts, problemes: ['fichier des diffuseurs vide'] };
  const col = (nom: string) => entete.indexOf(nom);
  const [iA, iO, iV, iD] = [col('adresse'), col('oeuvres'), col('verdict'), col('adresse_directe')];
  if ([iA, iO, iV, iD].some((i) => i < 0)) return { verdicts, problemes: ['colonnes attendues : adresse, oeuvres, verdict, adresse_directe'] };
  for (const l of lignes) {
    const cellule = (i: number): string => (l[i] ?? '').trim();
    const [adresse, etat, directe] = [cellule(iA), cellule(iV), cellule(iD)];
    const oeuvres = new Set(cellule(iO).split(';').map((x) => x.trim()).filter((x) => x !== ''));
    if (verdicts.has(adresse)) problemes.push(`en double : ${adresse}`);
    else if (!VERDICTS.has(etat)) problemes.push(`verdict inconnu « ${etat} » : ${adresse}`);
    else if (etat === 'remplace' && (!estAdresseHttp(directe) || estRecherche(directe))) problemes.push(`remplacée sans adresse directe valable : ${adresse} → « ${directe} »`);
    else if (oeuvres.size === 0) problemes.push(`sans œuvre : ${adresse}`);
    else {
      const verdict: VerdictDiffuseur = etat === 'remplace' ? { etat, url: directe } : ({ etat } as VerdictDiffuseur);
      verdicts.set(adresse, { verdict, oeuvres });
    }
  }
  return { verdicts, problemes };
}

export interface ResultatLot2 {
  changements: Changement[];
  /** Les fichiers qui changent : chemin (relatif au contenu) → données réécrites. */
  apres: Map<string, Json>;
  /** SCHÉMA A : les écarts gardés en V2 seule, non écrits. */
  horsV1: { entite: string; champ: string }[];
  /** C2 sans proposition (créateur suspect) : non écrits, listés. */
  nonAppliques: { entite: string; champ: string; regle: string }[];
  /** Diffuseurs de cartes publiques encore sans verdict : rien n'en est publié. */
  diffuseursSansVerdict: number;
  /** Un verdict lu pour une adresse que porte une œuvre absente de sa ligne : l'écriture est refusée. */
  verdictsAmbigus: { adresse: string; oeuvre: string }[];
  /** Un verdict pour une adresse qu'aucune carte publique ne porte (une faute de frappe le perdrait) : l'écriture est refusée. */
  verdictsSansDiffuseur: string[];
  /** Les pages qui changent (`05` § 3) : fiches d'œuvre et cartes, à comparer à la différence de `dist/`. */
  pages: { fiches: string[]; cartes: string[] };
  /** Valeurs que le schéma de la V1 refuserait chez le propriétaire : l'écriture est refusée. */
  horsSchema: { fichier: string; champ: string; valeur: unknown }[];
}

export const montrer = (v: unknown): string => (v === undefined ? '(absent)' : typeof v === 'string' ? v : stable(v));

export type Sorte = 'oeuvre' | 'citation' | 'reco';

/** Les champs d'une mention de la V1 rangés dans `sourceRef` (`content.config.ts`, `mentions`). */
const DANS_SOURCE_REF = new Set(['sourceId', 'episodeGuid', 'timestamp', 'transcriptSource']);

/** Écrit `valeur` à `champ` (un écart C2 a toujours une valeur), dans `externalIds` ou, pour une mention, `sourceRef` ; rend la valeur d'avant. */
export function poser(d: Json, sorte: Sorte, champ: string, valeur: unknown): unknown {
  const externe = champ.startsWith('externalIds.');
  const parent = externe ? 'externalIds' : sorte === 'citation' && DANS_SOURCE_REF.has(champ) ? 'sourceRef' : undefined;
  const cle = externe ? champ.slice('externalIds.'.length) : champ;
  const objet = parent === undefined ? d : estObjet(d[parent]) ? { ...d[parent] } : {};
  const avant = objet[cle];
  objet[cle] = valeur;
  if (parent !== undefined) d[parent] = objet;
  return avant;
}

/** Les clés `externalIds` du schéma des œuvres de la V1 (`itemExternalIds`). */
const IDS_FICHE_V1 = new Set(['tmdb', 'tmdbType', 'spotify', 'musicbrainz', 'openlibrary', 'isbn', 'watchPage', 'youtubeChannelId', 'instagram', 'tiktok']);
const listeDeTextes = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Les contraintes du schéma de la V1 (`content.config.ts`) sur une valeur que
 * le lot écrit chez le propriétaire : la fiche (`items`) ou la mention
 * (`mentions`). Un champ que ce schéma n'a pas est refusé : Zod le retirerait
 * et le Python le perdrait à la réécriture suivante.
 */
export function refuseeParLaV1(sorte: 'oeuvre' | 'citation', champ: string, v: unknown): boolean {
  if (champ.startsWith('externalIds.')) {
    const cle = champ.slice('externalIds.'.length);
    if (sorte === 'citation' || !IDS_FICHE_V1.has(cle)) return true;
    if (cle === 'tmdb') return !Number.isInteger(v);
    if (cle === 'tmdbType') return v !== 'movie' && v !== 'tv';
    return typeof v !== 'string';
  }
  if (sorte === 'oeuvre') {
    if (champ === 'year') return !Number.isInteger(v) || (v as number) < 1800 || (v as number) > 2100;
    if (champ === 'aliases') return !listeDeTextes(v);
    return champ !== 'creator' || typeof v !== 'string';
  }
  if (champ === 'timestamp') return typeof v !== 'string' || !/^\d{2}:\d{2}:\d{2}$/.test(v);
  if (champ === 'transcriptSource') return v !== 'youtube' && v !== 'acast';
  if (champ === 'extractors') return !listeDeTextes(v);
  return !['sourceId', 'episodeGuid', 'recommendedBy', 'quote'].includes(champ) || typeof v !== 'string';
}

export function calculerLot2(corpus: Corpus, verdicts: ReadonlyMap<string, VerdictLu> = new Map()): ResultatLot2 {
  const res: ResultatLot2 = {
    changements: [], apres: new Map(), horsV1: [], nonAppliques: [], diffuseursSansVerdict: 0,
    verdictsAmbigus: [], verdictsSansDiffuseur: [], horsSchema: [], pages: { fiches: [], cartes: [] },
  };
  // Le corpus a passé `problemesDeForme` : un identifiant par fichier.
  const index = (es: Entree[]) => new Map(es.filter((e) => e.donnees !== undefined).map((e) => [String(e.donnees!.id), e]));
  const items = index(corpus.items);
  const mentions = index(corpus.mentions);
  const recos = index(corpus.recos);

  const n = normaliser(corpus, { verdictsDiffuseurs: new Map([...verdicts].map(([u, v]) => [u, v.verdict])) });
  res.diffuseursSansVerdict = n.comptes.diffuseursAVerifier;

  // Les cartes publiques sont celles que `normaliser()` arbitre, et leurs
  // diffuseurs lisibles (une adresse, un libellé) les candidats de R-L7. Un
  // verdict s'applique par adresse : il n'est sûr que si chaque œuvre publique
  // qui porte cette adresse figure dans sa ligne, et il vise au moins une carte.
  const publiques = new Map<string, string>();
  for (const [id, c] of n.modele.citations) {
    if (c.status === 'validated' && recos.get(id)?.donnees?.status === 'validated' && n.modele.oeuvres.has(c.itemId)) publiques.set(id, c.itemId);
  }
  const lisible = (w: unknown): w is Json => estObjet(w) && typeof w.url === 'string' && typeof w.label === 'string';
  const portees = new Set<string>();
  for (const [id, o] of publiques) {
    const ws = recos.get(id)!.donnees!.watchProviders;
    for (const w of (Array.isArray(ws) ? ws : []).filter(lisible)) {
      portees.add(String(w.url));
      const v = verdicts.get(String(w.url));
      if (v !== undefined && !v.oeuvres.has(o)) res.verdictsAmbigus.push({ adresse: String(w.url), oeuvre: o });
    }
  }
  res.verdictsSansDiffuseur = [...verdicts.keys()].filter((a) => !portees.has(a));

  const copies = new Map<string, Json>();
  const copie = (e: Entree): Json => {
    if (!copies.has(e.chemin)) copies.set(e.chemin, structuredClone(e.donnees!));
    return copies.get(e.chemin)!;
  };
  // `normaliser()` ne rend un écart que si la valeur retenue diffère de celle
  // du fichier (propriétaire changé, ou carte changée) : chaque appel change.
  const ecrire = (e: Entree, sorte: Sorte, champ: string, valeur: unknown, regle: string): void => {
    const avant = poser(copie(e), sorte, champ, valeur);
    res.changements.push({ fichier: e.chemin, champ, avant: montrer(avant), apres: montrer(valeur), regle });
  };

  for (const e of [...n.ecarts].sort((a, b) => a.cle.localeCompare(b.cle))) {
    if (e.lot !== 2) continue;
    if (HORS_V1.has(e.champ)) {
      res.horsV1.push({ entite: e.entite, champ: e.champ });
      continue;
    }
    if (!e.appliquee) {
      res.nonAppliques.push({ entite: e.entite, champ: e.champ, regle: e.regle });
      continue;
    }
    const regle = e.champ === 'watchProviders' ? REGLES_LOT2.diffuseurs : REGLES_LOT2.c2;
    if (e.proprietaireChange) {
      const proprio = (e.sorte === 'oeuvre' ? items : mentions).get(e.entite)!;
      const valeur = e.sorte === 'oeuvre'
        ? e.champ === 'watchProviders' ? n.modele.oeuvres.get(e.entite)?.watchProviders : valeurDe(n.modele.oeuvres.get(e.entite) as unknown as Json, e.champ)
        : (n.modele.citations.get(e.entite) as unknown as Json)[e.champ];
      if (e.champ !== 'watchProviders' && refuseeParLaV1(e.sorte, e.champ, valeur)) {
        res.horsSchema.push({ fichier: proprio.chemin, champ: e.champ, valeur });
        continue;
      }
      ecrire(proprio, e.sorte, e.champ, valeur, regle);
    }
    // Une carte changée est une reco publique : sa citation et son œuvre sont dans le modèle.
    for (const id of e.cartesChangees) {
      const c = n.modele.citations.get(id)!;
      ecrire(recos.get(id)!, 'reco', e.champ, valeurDe(vueReco(c, n.modele.oeuvres.get(c.itemId)!), e.champ), REGLES_LOT2.miroir);
    }
  }

  // R-L7 sur les cartes publiques : la recherche remplacée prend l'adresse
  // directe, l'absente est retirée ; « sans compte » ne change rien.
  for (const [id] of publiques) {
    const e = recos.get(id)!;
    const ws = e.donnees!.watchProviders;
    const juge = (w: unknown) => (lisible(w) ? verdicts.get(String(w.url))?.verdict : undefined);
    if (!Array.isArray(ws) || !ws.some((w) => ['remplace', 'absent'].includes(juge(w)?.etat ?? ''))) continue;
    const d = copie(e);
    const nouvelles: unknown[] = [];
    (d.watchProviders as unknown[]).forEach((w, i) => {
      const v = juge(w);
      if (v?.etat === 'remplace' && lisible(w)) {
        res.changements.push({ fichier: e.chemin, champ: `watchProviders[${i}].url`, avant: String(w.url), apres: v.url, regle: REGLES_LOT2.diffuseurs });
        nouvelles.push({ ...w, url: v.url });
      } else if (v?.etat === 'absent' && lisible(w)) {
        res.changements.push({ fichier: e.chemin, champ: `watchProviders[${i}]`, avant: `${String(w.label)} ${String(w.url)}`, apres: '(retiré)', regle: REGLES_LOT2.diffuseurs });
      } else nouvelles.push(w);
    });
    d.watchProviders = nouvelles;
  }

  // Une copie n'est faite que pour un fichier qui change. Une carte ne change à
  // l'écran que par ses champs affichés : ses diffuseurs ne le sont pas.
  res.apres = copies;
  const ids = (dossier: string, garder: (c: Changement) => boolean) =>
    [...new Set(res.changements.filter((c) => c.fichier.startsWith(`${dossier}/`) && garder(c)).map((c) => String(copies.get(c.fichier)!.id)))].sort();
  res.pages = { fiches: ids('items', () => true), cartes: ids('recos', (c) => !c.champ.startsWith('watchProviders')) };
  return res;
}
