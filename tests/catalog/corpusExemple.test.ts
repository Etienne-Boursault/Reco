/**
 * PR sans données, tranche 1 (plan du 31/12/2026 ; question SD-Q3, pas encore
 * tranchée) : le corpus d'exemple, entièrement fictif, et l'instantané que l'aide en tire (`tests/aides/instantaneExemple.ts`). Les tranches
 * suivantes y portent les tests qui lisent le vrai corpus. Les attendus sont
 * écrits en dur, un cas par règle.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';
import { instantaneExemple } from '../aides/instantaneExemple.ts';

const EXEMPLE = fileURLToPath(new URL('../fixtures/corpus-exemple', import.meta.url));
const corpus = lireCorpus(EXEMPLE);
const oeuvreA = (id: string) => `/veillees-du-phare/oeuvre/${id}`;

type Schema = { safeParse: (v: unknown) => { success: boolean; error?: unknown } };
type Nom = keyof typeof SCHEMAS;

/** Les 16 types d'œuvre du schéma de la V1 (`ITEM_TYPES`), écrits en dur. */
const TYPES = [
  'album', 'application', 'article', 'artiste', 'autre', 'bd', 'chaine', 'film',
  'jeu', 'lieu', 'livre', 'musique', 'podcast', 'serie', 'spectacle', 'video',
];

/** Le texte de tous les fichiers du corpus d'exemple. */
const fichiers = (dossier: string): string[] => readdirSync(dossier, { withFileTypes: true })
  .flatMap((f) => (f.isDirectory() ? fichiers(join(dossier, f.name)) : [readFileSync(join(dossier, f.name), 'utf8')]));

describe('le corpus d’exemple', () => {
  it('passe le schéma des pages, fichier par fichier', () => {
    const refuses: string[] = [];
    const comptes: Record<string, number> = {};
    for (const nom of Object.keys(SCHEMAS) as Nom[]) {
      const schema = SCHEMAS[nom] as unknown as Schema;
      comptes[nom] = corpus[nom].length;
      for (const e of corpus[nom]) if (!schema.safeParse(e.donnees).success) refuses.push(e.chemin);
    }
    expect(refuses).toEqual([]);
    expect(comptes).toEqual({ sources: 1, episodes: 10, recos: 19, items: 16, mentions: 19 });
  });

  it('a une fiche par type d’œuvre du schéma', () => {
    expect([...new Set(corpus.items.flatMap((e) => e.donnees?.types as string[]))].sort()).toEqual(TYPES);
  });

  it('ne nomme que des adresses d’exemple (`example.org` ou `.test`)', () => {
    const hotes = fichiers(EXEMPLE).flatMap((t) => [...t.matchAll(/https?:\/\/([^/"\s]+)/g)].map((m) => m[1]));
    expect(hotes.length).toBeGreaterThan(0);
    expect(hotes.filter((h) => !/(^|\.)example\.org$|\.test$/.test(h))).toEqual([]);
  });
});

describe('l’instantané d’exemple', () => {
  const inst = instantaneExemple();
  const citations = [...inst.index.citations.keys()].sort();
  const liensDe = (oeuvre: string): string[] => (inst.index.liensParOeuvre.get(oeuvre)?.lien ?? []).map((l) => String(l.url));

  it('se construit, avec la source, les épisodes et les œuvres publics', () => {
    expect([...inst.index.sources.keys()]).toEqual(['veillees-du-phare']);
    expect(inst.index.episodes.size).toBe(9);
    expect([inst.index.oeuvres.size, citations.length]).toEqual([15, 16]);
  });

  it('publie un type d’œuvre par fiche citée, sauf l’article, cité en brouillon seulement', () => {
    const publies = [...inst.index.oeuvres.values()].flatMap((o) => o.types as string[]).sort();
    expect(publies).toEqual(TYPES.filter((t) => t !== 'article'));
  });

  it('tait la reco en brouillon (0017) et la reco écartée (0018)', () => {
    expect(citations).not.toContain('vdp-0017');
    expect(citations).not.toContain('vdp-0018');
    expect(inst.index.oeuvres.has('article-phares')).toBe(false);
  });

  it('tait l’épisode en pause et sa citation (0019)', () => {
    expect(inst.index.episodes.has('veillee-10')).toBe(false);
    expect(citations).not.toContain('vdp-0019');
    expect((inst.index.citationsParOeuvre.get('film-marees') ?? []).map((c) => c.id).sort()).toEqual(['vdp-0001', 'vdp-0016']);
  });

  it('garde l’épisode sans date', () => {
    expect(inst.index.episodes.get('veillee-09')).toMatchObject({ title: 'La veillée sans date' });
    expect(inst.index.episodes.get('veillee-09')?.date).toBeUndefined();
    expect(inst.index.episodes.get('veillee-01')?.date).toBe('2023-01-10T00:00:00.000Z');
  });

  it('redirige la fiche fusionnée vers sa survivante', () => {
    expect([...inst.index.redirections]).toEqual([[oeuvreA('film-marees-double'), oeuvreA('film-marees')]]);
  });

  it('porte l’œuvre à deux créateurs et la citation d’une œuvre d’invité', () => {
    expect(inst.index.oeuvres.get('spectacle-deux-voix')?.creator).toBe('Bertille Oudin et Gaspard Lemoullec');
    expect(inst.index.citations.get('vdp-0009')).toMatchObject({ guestWork: true, kind: 'citation', recommendedBy: 'Bertille Oudin' });
    expect(inst.index.citations.get('vdp-0001')?.kind).toBe('reco');
  });

  it('retire de la fiche le lien qu’une carte refuse', () => {
    const fiche = corpus.items.find((e) => e.donnees?.id === 'album-brisants')?.donnees as { links: { url: string }[] };
    expect(fiche.links.map((l) => l.url)).toContain('https://boutique.example.org/album/refuse');
    expect(liensDe('album-brisants')).toEqual(['https://boutique.example.org/album/brisants']);
  });

  it('désigne la vignette présente, et aucune pour le fichier absent', () => {
    expect(inst.index.episodes.get('veillee-01')?.vignettes).toMatchObject({
      mq: { nom: 'ep-a9cca5f09ee2.webp' }, hq: { nom: 'ep-a9cca5f09ee2.webp' },
    });
    expect(inst.index.episodes.get('veillee-02')?.imageUrl).toBe('https://veillees.example.org/images/veillee-02.webp');
    expect(inst.index.episodes.get('veillee-02')?.vignettes).toBeUndefined();
    expect([...inst.index.vignettes.keys()]).toEqual(['ep-a9cca5f09ee2.webp']);
  });
});
