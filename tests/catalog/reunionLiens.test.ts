/**
 * La construction, telle que la réunion de la finalisation devra la refaire
 * (plan 2c-3, § 7.1, 2c-3a, 14/11) :
 * - l'idempotence (point du ménage de 2c-1) : une fusion qui reprend sa propre
 *   sortie comme liens de la fiche rend les mêmes liens, contradictions,
 *   retraits, attributs et libellés divergents, et la même suspension ;
 * - la garde de D27 : sur les cas et sur le corpus, la fiche du modèle est la
 *   liste réunie quand rien n'attend, et une fusion en attente laisse toujours
 *   un écart `links` non appliqué.
 * Les compteurs ne se comparent pas d'une fusion à la suivante : `formesReecrites`
 * se vide (la fiche porte déjà la forme fixe), `formesEquivalentes` et
 * `libellesReecrits` augmentent (les formes et libellés bruts des cartes
 * s'ajoutent à ceux de la fiche), `ouRegarderAvances` tombe à 0, `doublons` peut bouger.
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { stable } from '../../src/lib/catalog/modele.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import type { FusionDeLOeuvre } from '../../src/lib/catalog/normaliserOeuvre.ts';
import { empreinte, formaterReunion, lignesReunion, TAILLE_MAX } from '../../src/lib/catalog/reunionLiens.ts';
import cas from '../fixtures/liens/cas.json' with { type: 'json' };
import reunion from '../fixtures/liens/reunion.json' with { type: 'json' };
import { construire } from './oeuvreEnMemoire.ts';
import type { OeuvreEnMemoire } from './oeuvreEnMemoire.ts';
import { d27Fausses } from './surLeCorpus.ts';

const CAS = (cas as unknown as { fusionOeuvre: { nom: string; entree: OeuvreEnMemoire }[] }).fusionOeuvre;

/** Les champs que l'idempotence garde (plan 2c-3, § 7.1, I7). */
const gardes = (f: FusionDeLOeuvre): unknown => ({
  liens: f.fusion.liens, contradictions: f.fusion.contradictions, retraits: f.fusion.retraits,
  attributsDivergents: f.fusion.attributsDivergents, libellesDivergents: f.fusion.libellesDivergents, enAttente: f.enAttente,
});

describe('l’idempotence de la fusion de l’œuvre (plan 2c-3, § 7.1)', () => {
  it.each(CAS.filter((c) => construire(c.entree).fusion !== undefined).map((c) => [c.nom, c.entree] as const))('%s', (_nom, e) => {
    const premiere = construire(e).fusion!;
    const seconde = construire({ ...e, fiche: { ...e.fiche, links: premiere.fusion.liens } }).fusion!;
    expect(gardes(seconde)).toEqual(gardes(premiere));
  });
});

describe('D27 : la fiche du modèle est la liste réunie, sauf quand la réunion attend', () => {
  it.each(CAS.map((c) => [c.nom, c.entree] as const))('%s', (_nom, e) => {
    const { resultat, fusion, liensDuModele, ficheLue } = construire(e);
    if (fusion === undefined) return;
    if (!fusion.enAttente) expect(liensDuModele).toEqual(fusion.fusion.liens);
    else {
      expect(liensDuModele).toEqual(ficheLue);
      expect(resultat.ecarts.find((x) => x.cle === `${String(e.fiche.id)}|links`)?.appliquee).toBe(false);
    }
  });
});

describe('le journal de la construction signale ce que les rejets ont fait (C2, D18, B1)', () => {
  const signaux = (debut: string): string[] =>
    construire(CAS.find((c) => c.nom.startsWith(debut))!.entree).resultat.signalements.filter((s) => s.regle.includes('rejet') || s.regle.includes('forme-fixe')).map((s) => `${s.regle} ${s.detail}`);
  it('le rejet qui retire le lien d’une autre carte, pas celui qui le retire de la fiche', () => {
    expect(signaux('D18 : le rejet d’une carte')).toEqual(['rejet-autre-carte https://www.deezer.com/album/2 : rejeté par a, porté par b']);
  });
  it('la forme fixe écartée (B1), et le rejet illisible', () => {
    expect(signaux('B1 : la carte garde')).toEqual([
      'forme-fixe-ecartee https://www.deezer.com/fr/album/4 : sa forme fixe https://www.deezer.com/album/4 est rejetée par a, non écrite (B1)']);
    expect(signaux('règle C : un rejet illisible')).toEqual(['rejet-illisible 1 rejet(s) illisible(s), ignoré(s)']);
  });
});

describe('D27 sur le corpus : la fiche du modèle est la liste réunie, sauf quand la réunion attend', () => {
  it('chaque œuvre citée', () => {
    // Corpus d'exemple ; les vraies œuvres sont jugées par `controle:donnees` (`tests/donnees-reelles/liens.test.ts`).
    const r = normaliser(lireCorpus(fileURLToPath(new URL('../fixtures/corpus-exemple', import.meta.url))), { formeFixe: true });
    expect(r.fusionsDesOeuvres.size).toBe(15);
    expect(d27Fausses(r)).toEqual([]);
    // La fixture du test croisé dit encore ce que fait le TS, ligne pour ligne (comme `fidelite.json`).
    expect(JSON.parse(formaterReunion(lignesReunion(r), reunion.commit))).toEqual(reunion);
  });
});

describe('la fixture du test croisé (scripts/reunion-liens.ts)', () => {
  const { resultat } = construire(CAS.find((c) => c.nom.startsWith('D27 : deux libellés'))!.entree);
  const autre = construire(CAS.find((c) => c.nom.startsWith('D18 : le rejet'))!.entree).resultat;
  const lignes = [...lignesReunion(autre), ...lignesReunion(resultat).map((l) => ({ ...l, oeuvre: 'f2' }))];
  it('rend une ligne par œuvre qui a une carte prise, avec ce que la fusion a fait', () => {
    expect(lignes.map((l) => [l.oeuvre, l.cartesPrises, l.enAttente, l.rejetes.length, l.poignee, l.youtubeChannelId])).toEqual([
      ['f1', ['b', 'a'], false, 2, null, null], ['f2', ['a', 'b'], true, 0, null, null],
    ]);
  });
  it('l’empreinte est le SHA-256 de la ligne sérialisée par stable', () => {
    expect(empreinte(lignes[0])).toBe(createHash('sha256').update(stable(lignes[0])).digest('hex'));
    expect(empreinte(lignes[0])).toMatch(/^[0-9a-f]{64}$/);
  });
  it('sous la taille limite, chaque ligne est détaillée, avec son empreinte', () => {
    const f = JSON.parse(formaterReunion(lignes, 'abc'));
    expect(f).toMatchObject({ commit: 'abc', empreintes: false });
    expect(f.oeuvres).toEqual(lignes.map((l) => JSON.parse(JSON.stringify({ ...l, empreinte: empreinte(l) }))));
    expect(TAILLE_MAX).toBe(2_000_000);
  });
  it('au-delà, une œuvre qui n’attend rien n’est plus que son empreinte', () => {
    const f = JSON.parse(formaterReunion(lignes, 'abc', 10));
    expect(f.empreintes).toBe(true);
    expect(f.oeuvres[0]).toEqual({ oeuvre: 'f1', empreinte: empreinte(lignes[0]) });
    expect(f.oeuvres[1]).toMatchObject({ oeuvre: 'f2', enAttente: true, empreinte: empreinte(lignes[1]) });
  });
});
