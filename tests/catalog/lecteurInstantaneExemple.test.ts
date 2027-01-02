/**
 * LECT-3 (plan PR-04 § 5.10 et § 7.4) : la parité des collections sur le corpus
 * d'exemple. PR sans données, tranche 6a (31/12/2026) : le vrai corpus quitte Git.
 *
 * D'un côté, ce que les pages de la V1 reçoivent : chaque fichier passé au
 * schéma de `src/lib/catalog/schemas.ts`, les recos après la vue du lot 8
 * (`appliquerVue`), filtré comme les pages (les validées ; tous les épisodes
 * sont publics à l'amorçage). De l'autre, le lecteur sur l'instantané du
 * catalogue construit du même corpus. Tous les champs de la sortie du schéma
 * sont comparés ; seuls diffèrent, écrits en dur ci-dessous, les champs jamais
 * publiés (`annexes/liste-fermee-champs.md` § 2) et `vignettes` (PR04-D88).
 *
 * `entry.id` de la V1 est calculé comme le chargeur `glob` d'Astro 7.4 le
 * fait (`generateIdDefault`, `astro/dist/content/loaders/glob.js`) : le chemin
 * sous le dossier de la collection, sans `.json`, chaque segment passé à
 * `github-slugger`, la bibliothèque qu'Astro appelle. Son ordre est celui
 * relevé le 16/11 dans le magasin du build réel (PR04-D87) : rangé par `entry.id`.
 * Pour les épisodes, dont le nom de fichier n'est pas publié (PR04-D86), la
 * comparaison porte sur les GUID et sur l'ordre que les tris des pages
 * laissent voir.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slug } from 'github-slugger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construireCatalogue } from '../../src/lib/catalog/catalogue.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { COLLECTIONS_LECTEUR, entreesDe } from '../../src/lib/catalog/lecteurInstantane.ts';
import type { EntreeLecteur } from '../../src/lib/catalog/lecteurInstantane.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { etatAmorcageDuCorpus } from '../../src/lib/catalog/publication.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';
import { appliquerVue, calculerVuePages } from '../../src/lib/catalog/vuePages.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';

type Nom = (typeof COLLECTIONS_LECTEUR)[number];
type Schema = { safeParse: (v: unknown) => { success: boolean; data?: Json; error?: unknown } };
const SOURCE = 'veillees-du-phare';
const fixtures = (r: string): string => fileURLToPath(new URL(`../fixtures/${r}`, import.meta.url));

/**
 * Les champs de la sortie du schéma de la V1 que le lecteur ne rend pas : les
 * jamais publiés de l'annexe § 2, collection par collection, avec leur raison.
 */
const NON_PUBLIES: Record<Nom, readonly string[]> = {
  // Lus par le pipeline Python, aucune page (annexe § 2).
  sources: ['siteColorAccent', 'recoPrefix', 'extractionAnchorPatterns', 'youtubeTitleSuffixPatterns', 'spotifyShowId', 'transcriptDefaultSource', 'avoidBrands', 'schemaVersion'],
  // L'audio, le suivi de transcription et l'audit de correspondance restent sur venus (annexe § 2) ;
  // `guestsParsed`, `guestsExcluded` et `transcriptStatus` y sont aussi : le lecteur rend leur défaut
  // (LECT-1), la V1 la valeur du fichier, qu'aucune page ne lit (annexe § 1).
  episodes: ['audioUrl', 'audioDuration', 'youtubeUnavailable', 'guestsParsed', 'guestsExcluded', 'transcriptStatus', 'transcriptModel', 'matchSuspect', 'matchSuspectReasons', 'matchSuspectAuditedAt'],
  // Champs de la reco hors de la vue (`CHAMPS_VUE_RECO`) : l'historique, et ceux qui sont devenus de l'œuvre sans être publiés.
  recos: ['extractionHistory', 'aliases', 'enrichedAt', 'watchProviders'],
  items: ['aliases', 'enrichedAt', 'enrichmentSuspect', 'recommendedBy'],
  mentions: ['extractionHistory'],
};
/**
 * PR04-D89 : la vue du lot 8 d'une œuvre et d'une mention est celle du modèle,
 * comme pour une reco (`appliquerVue`) : les liens et les identifiants de
 * l'œuvre (`02` § 4.2 et § 4.6 : ceux des recos y passent, les diffuseurs de
 * même adresse s'y fondent), et la note de la citation (`02` § 2.2 : celle de
 * la reco y passe). La V1 les lit encore dans le fichier ; les comptes de ce
 * qui change sont imprimés, pour la parité de PR-05. Exception, depuis le
 * corpus a2899360 (26/11) : l'année d'une fiche (`02` § 2.1, C2 « la valeur
 * présente », une carte la portant seule) se voit sur les pages d'œuvres
 * liées ; le lecteur des collections la lit donc déjà sur l'œuvre du modèle
 * (`itemsDeLaVue`, `reader.ts`), comme ici. L'étoile « leur œuvre » d'une
 * mention aussi : « la reco fait foi » (DV-04 A), et une relecture de la V1 ne
 * la pose que sur la reco (`ubm-3408`, corpus du 31/12).
 */
const DU_MODELE = { items: ['links', 'customLinks', 'watchProviders', 'externalIds', 'year'], mentions: ['note', 'guestWork'] } as const;
/** Publiés pour une autre PR, inconnus du schéma de la V1 (PR04-D88 ; `creatorFlag` : SIG-D1). */
const PUBLIES_EN_PLUS: Record<Nom, readonly string[]> = { sources: [], episodes: ['vignettes'], recos: ['creatorFlag'], items: ['creatorFlag'], mentions: [] };
/** Les épisodes, dont `entry.id` n'est pas redonnable, se comparent par GUID. */
const cleDe = (nom: Nom, e: { id: string; data: Json }): string => (nom === 'episodes' ? String(e.data.guid) : e.id);

interface EntreeV1 {
  id: string;
  data: Json;
}

/** La forme JSON d'une valeur (une date devient son instant), pour la comparer champ par champ. */
const json = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x as Json).sort().map((k) => [k, (x as Json)[k]])) : x));

/** Les champs où deux entrées diffèrent, hors des listes écrites en dur. */
function differences(nom: Nom, v1: Json, lu: Json): string[] {
  const ignores = new Set([...NON_PUBLIES[nom], ...PUBLIES_EN_PLUS[nom]]);
  const champs = [...new Set([...Object.keys(v1), ...Object.keys(lu)])].filter((c) => !ignores.has(c)).sort();
  return champs.filter((c) => json(v1[c]) !== json(lu[c]));
}

describe('LECT-3 : la parité des collections sur le corpus d’exemple', () => {
  let v1: Record<Nom, EntreeV1[]>;
  let inst: Instantane;
  let lignes: Lignes;
  const changes: Record<string, number> = {};
  /** Les entrées de chaque collection que les pages reçoivent, lues dans le corpus d'exemple (F6). */
  const ATTENDUES: Record<Nom, number> = { sources: 1, episodes: 10, recos: 17, items: 15, mentions: 17 };

  /** La variante : le corpus d'exemple n'a aucune note, et une note perdue ne se verrait pas. */
  const NOTE = 'Version restaurée.';
  const copie = mkdtempSync(join(tmpdir(), 'lect3-note-'));
  afterAll(() => rmSync(copie, { recursive: true, force: true }));

  beforeAll(() => {
    const contenu = join(copie, 'content');
    cpSync(fixtures('corpus-exemple'), contenu, { recursive: true });
    // La même note sur la mention et sur sa reco : deux valeurs différentes seraient un écart à arbitrer.
    for (const f of [`mentions/${SOURCE}/vdp-0001.json`, `recos/${SOURCE}/0001.json`]) {
      const p = join(contenu, f);
      writeFileSync(p, JSON.stringify({ ...(JSON.parse(readFileSync(p, 'utf8')) as Json), note: NOTE }));
    }
    const corpus = lireCorpus(contenu);
    const decisions = new Map();
    const r = construireCatalogue(contenu, etatAmorcageDuCorpus, {
      source: SOURCE, vignettes: fixtures('vignettes-exemple'), reference: fixtures('corpus-exemple/divergences-connues.json'),
      creatorFlags: fixtures('corpus-exemple/creator-flags.json'), decisionsLiens: decisions, variablePosee: false,
    });
    expect(r.bloquants).toEqual([]);
    lignes = r.catalogue as Lignes;
    const c = construireInstantane('copie',{ source: SOURCE, numero: 0, empreinte: empreinte(lignes) }, { lignes });
    if (c.statut !== 'construit') throw new Error(`instantané refusé : ${c.motif} ${c.detail}`);
    inst = c.instantane;
    const vue = calculerVuePages(corpus, decisions, false);
    v1 = Object.fromEntries(COLLECTIONS_LECTEUR.map((nom) => {
      const schema = SCHEMAS[nom] as unknown as Schema;
      const lire = (d: unknown, chemin: string): Json => {
        const res = schema.safeParse(d);
        if (!res.success) throw new Error(`${chemin} refusé par le schéma de la V1`);
        return res.data as Json;
      };
      const entrees = corpus[nom].map((e) => {
        const brut = lire(e.donnees, e.chemin);
        const id = String(brut.id);
        let data = brut;
        if (nom === 'recos') data = appliquerVue(brut, vue.recos.get(id) ?? {});
        const modele = nom === 'items' ? vue.oeuvres.get(id) as unknown as Json | undefined : nom === 'mentions' ? vue.recos.get(id) : undefined;
        if (modele !== undefined && (nom === 'items' || nom === 'mentions')) {
          data = lire({ ...e.donnees, ...Object.fromEntries(DU_MODELE[nom].map((c) => [c, modele[c]])) }, e.chemin);
          for (const c of DU_MODELE[nom]) if (json(brut[c]) !== json(data[c])) changes[`${nom}.${c}`] = (changes[`${nom}.${c}`] ?? 0) + 1;
        }
        const sous = e.chemin.slice(nom.length + 1).replace(/\.json$/, '');
        return { id: sous.split('/').map((x) => slug(x)).join('/'), data };
      });
      return [nom, entrees.sort((a, b) => (a.id < b.id ? -1 : 1))];
    })) as Record<Nom, EntreeV1[]>;
  });

  it('le modèle ne change que les liens d’un album (PR04-D89), par rapport aux fichiers de la V1', () => {
    expect(changes).toEqual({ 'items.links': 1 });
  });

  /** L'ensemble de la V1 que le § 5.10 compare, filtré comme les pages. */
  function ensembleV1(nom: Nom): EntreeV1[] {
    const valide = (e: EntreeV1) => e.data.status === 'validated';
    if (nom === 'recos' || nom === 'mentions') return v1[nom].filter(valide);
    if (nom !== 'items') return v1[nom];
    const recos = new Set(v1.recos.filter(valide).map((e) => e.data.id));
    const citees = new Set(v1.mentions.filter((m) => valide(m) && recos.has(m.data.id)).map((m) => m.data.itemId));
    return v1.items.filter((e) => citees.has(e.data.id));
  }

  for (const nom of COLLECTIONS_LECTEUR) {
    it(`${nom} : mêmes entrées, même ordre, mêmes champs hors des non publiés`, () => {
      const attendu = ensembleV1(nom);
      const lu: EntreeLecteur[] = entreesDe(inst, nom);
      expect(attendu).toHaveLength(ATTENDUES[nom]);
      if (nom === 'episodes') {
        expect(lu.map((e) => cleDe(nom, e)).sort()).toEqual(attendu.map((e) => cleDe(nom, e)).sort());
        expect(lu.every((e) => e.id === `${SOURCE}/${String(e.data.guid)}`)).toBe(true);
      } else {
        expect(lu.map((e) => e.id)).toEqual(attendu.map((e) => e.id));
      }
      const parCle = new Map(lu.map((e) => [cleDe(nom, e), e.data]));
      const ecarts = attendu.flatMap((e) => differences(nom, e.data, parCle.get(cleDe(nom, e)) ?? {}).map((c) => `${cleDe(nom, e)} ${c}`));
      expect(ecarts.slice(0, 20)).toEqual([]);
    });
  }

  it('SIG-D1 : le signalement arrive aux pages sur les œuvres des deux créateurs signalés et sur leurs recos, et sur elles seules', () => {
    const signales = (nom: Nom) => entreesDe(inst, nom).filter((e) => e.data.creatorFlag !== undefined).map((e) => e.id);
    expect(signales('items')).toEqual(['veillees-du-phare/album-brisants', 'veillees-du-phare/livre-herbier', 'veillees-du-phare/musique-ressac']);
    expect(signales('recos')).toEqual(['veillees-du-phare/0003', 'veillees-du-phare/0005', 'veillees-du-phare/0006']);
  });

  it('mentions : la note ajoutée par la variante arrive aux pages', () => {
    expect(entreesDe(inst, 'mentions').find((e) => e.data.id === 'vdp-0001')?.data.note).toBe(NOTE);
  });

  it('episodes : les tris des pages rendent le même ordre (SourceCatalog par date, la page d’épisode par saison et numéro)', () => {
    const tris: Record<string, (a: Json, b: Json) => number> = {
      date: (a, b) => ((b.date as Date | undefined)?.getTime() ?? 0) - ((a.date as Date | undefined)?.getTime() ?? 0),
      saison: (a, b) => ((a.season as number) ?? 0) - ((b.season as number) ?? 0) || ((a.number as number) ?? 9999) - ((b.number as number) ?? 9999),
    };
    for (const [nom, tri] of Object.entries(tris)) {
      const ordre = (l: readonly { data: Json }[]) => [...l].map((e) => e.data).sort(tri).map((d) => d.guid);
      expect(ordre(entreesDe(inst, 'episodes')), nom).toEqual(ordre(ensembleV1('episodes')));
    }
  });
});
