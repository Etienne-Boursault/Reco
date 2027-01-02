/**
 * L'export complet et sa relecture (PR-03c, `03` § 2.2 ; PR03-D14, D15) :
 * écrit, il se relit à l'identique ; relu, chaque défaut est nommé, jamais
 * avalé, et la décompression est bornée.
 */
import { Buffer } from 'node:buffer';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte, octetsExport } from '../../src/lib/catalog/empreinte.ts';
import { decompresserBorne, ecrireExport, lireExport, lireOctetsExport } from '../../src/lib/catalog/exportComplet.ts';
import { episodeL, lignes } from './lignesFixture.ts';

const gz = (texte: string | Buffer): Buffer => gzipSync(typeof texte === 'string' ? Buffer.from(texte, 'utf8') : texte);
const texteDe = (): string => octetsExport(lignes()).toString('utf8');
/** Le texte de l'export de la fixture, ligne par ligne, sans le dernier saut de ligne. */
const lignesTexte = (): string[] => texteDe().slice(0, -1).split('\n');

describe('écrire l’export (PR03-D15)', () => {
  it('les octets sont ceux de l’empreinte, compressés en gzip 9 avec l’en-tête fixe', () => {
    const e = ecrireExport(lignes());
    expect(e.octets.equals(octetsExport(lignes()))).toBe(true);
    expect(e.empreinte).toBe(empreinte(lignes()));
    expect(e.compresse.subarray(0, 10).toString('hex')).toBe('1f8b08000000000002ff');
    expect(e.tailles).toEqual({ brut: e.octets.length, compresse: e.compresse.length });
  });

  it('écrit puis relu, l’export redonne les mêmes lignes, triées par clé, et la même empreinte', () => {
    const desordre = lignes();
    desordre.episodes.reverse();
    const e = ecrireExport(desordre);
    const lu = lireExport(e.compresse);
    expect(lu.problemes).toEqual([]);
    expect(lu.lignes?.episodes.map((l) => l.guid)).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(octetsExport(lu.lignes ?? {}).equals(e.octets)).toBe(true);
    expect(lu.empreinte).toBe(e.empreinte);
    expect(lu.tailles).toEqual(e.tailles);
  });

  it('l’export vide se relit : six tables vides, l’empreinte du vide', () => {
    const lu = lireExport(gz(''));
    expect(lu.problemes).toEqual([]);
    expect(lu.empreinte).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(Object.values(lu.lignes ?? {}).every((t) => t.length === 0)).toBe(true);
  });
});

describe('relire l’export : chaque défaut est nommé', () => {
  it('deux lignes d’une table hors d’ordre, ou de même clé', () => {
    const l = lignesTexte();
    const [a, b] = [l.findIndex((x) => x.includes('"guid":"e1"')), l.findIndex((x) => x.includes('"guid":"e2"'))];
    [l[a], l[b]] = [l[b], l[a]];
    expect(lireExport(gz(`${l.join('\n')}\n`)).problemes).toEqual([`ligne ${b + 1} (episodes e1) : clé hors d’ordre ou en double`]);
    const d = lignesTexte();
    d.splice(a + 1, 0, d[a]);
    expect(lireExport(gz(`${d.join('\n')}\n`)).problemes).toEqual([`ligne ${a + 2} (episodes e1) : clé hors d’ordre ou en double`]);
  });

  it('une table hors de l’ordre de l’empreinte, ou inconnue', () => {
    const l = lignesTexte();
    expect(lireExport(gz(`${[...l.slice(1), l[0]].join('\n')}\n`)).problemes).toEqual([`ligne ${l.length} : table sources hors de l’ordre des tables`]);
    expect(lireExport(gz('autres\t{}\n')).problemes).toEqual(['ligne 1 : table inconnue « autres »']);
    expect(lireExport(gz('sources{}\n')).problemes).toEqual(['ligne 1 : sans tabulation entre la table et le JSON']);
  });

  it('une ligne non canonique, ou hors schéma', () => {
    const canon = JSON.stringify(episodeL('e1'));
    expect(lireExport(gz(`episodes\t${canon.replace(',', ', ')}\n`)).problemes).toEqual(['ligne 1 (episodes) : JSON non canonique (CORPS_NON_CANONIQUE, octets)']);
    const hors = JSON.stringify(Object.fromEntries(Object.entries({ ...episodeL('e1'), audioUrl: 'https://x.fr/a.mp3' }).sort()));
    expect(lireExport(gz(`episodes\t${hors}\n`)).problemes).toEqual(['ligne 1 (episodes e1) : audioUrl : champ hors de la liste fermée']);
    expect(lireExport(gz('episodes\t{"title":"x"}\n')).problemes).toEqual(['ligne 1 (episodes) : sans clé « guid » textuelle']);
    expect(lireExport(gz('episodes\t["e1"]\n')).problemes).toEqual(['ligne 1 (episodes) : sans clé « guid » textuelle']);
  });

  it('une ligne trop profonde est nommée par son code, sans étape', () => {
    const profond = `${'['.repeat(33)}${']'.repeat(33)}`;
    expect(lireExport(gz(`sources\t{"id":${profond}}\n`)).problemes).toEqual(['ligne 1 (sources) : JSON non canonique (PROFONDEUR)']);
  });

  it('un export qui a un problème ne rend aucune ligne : un départ faux donnerait un lot faux', () => {
    const lu = lireExport(gz(`episodes\t${JSON.stringify({ ...episodeL('e1'), audioUrl: 'https://x.fr/a.mp3' })}\n`));
    expect(lu.problemes).toHaveLength(1);
    expect(lu.lignes).toBeUndefined();
    expect(lu.empreinte).toBeUndefined();
  });

  it('F1 : un export précédé d’une marque d’ordre des octets (BOM) est refusé : son empreinte ne serait pas celle des lignes', () => {
    const lu = lireExport(gz(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texteDe(), 'utf8')])));
    expect([lu.problemes, lu.lignes]).toEqual([['l’export commence par une marque d’ordre des octets (BOM)'], undefined]);
  });

  it('un export qui ne finit pas par un saut de ligne, ou qui n’est pas de l’UTF-8', () => {
    expect(lireExport(gz(texteDe().slice(0, -1))).problemes).toEqual(['l’export ne finit pas par un saut de ligne']);
    expect(lireExport(gz(Buffer.from([0x73, 0xff, 0x0a]))).problemes).toEqual(['l’export n’est pas de l’UTF-8']);
  });

  it('un gzip tronqué ne se lit pas, et une bombe gzip est arrêtée par la borne', () => {
    const e = ecrireExport(lignes());
    expect(lireExport(e.compresse.subarray(0, e.compresse.length - 8)).problemes[0]).toMatch(/^l’export ne se décompresse pas : /);
    expect(lireExport(gz(Buffer.alloc(2_000)), 1_000).problemes).toEqual(['l’export dépasse 1000 octets décompressés : décompression arrêtée']);
    expect(lireExport(gz(texteDe()), Buffer.byteLength(texteDe())).problemes).toEqual([]);
  });
});

describe('lireExport coupé en deux (PR-04b-1, EXP-1) : la copie relit le reste par lireOctetsExport (F2)', () => {
  it('EXP-1 : les octets décompressés rendent les mêmes lignes et la même empreinte que lireExport du gzip', () => {
    const e = ecrireExport(lignes());
    const lu = lireExport(e.compresse);
    expect(lireOctetsExport(e.octets)).toEqual({ lignes: lu.lignes, empreinte: e.empreinte, problemes: [] });
  });

  it('EXP-1 : un défaut des octets est nommé comme par lireExport, et aucune ligne n’est rendue', () => {
    const faux = Buffer.from(`episodes\t${JSON.stringify({ ...episodeL('e1'), audioUrl: 'https://x.fr/a.mp3' })}\n`);
    expect(lireOctetsExport(faux)).toEqual({ problemes: ['ligne 1 (episodes) : JSON non canonique (CORPS_NON_CANONIQUE, octets)'], lieux: ['ligne 1 (episodes)'] });
    expect(lireOctetsExport(faux).problemes).toEqual(lireExport(gz(faux)).problemes);
    // PR04-D60 (revue 1) : les lieux ne citent ni une table inconnue, ni une clé, ni un message de Zod.
    const lu = lireOctetsExport(Buffer.from(`secret\t{}\nepisodes\t${canonique({ ...episodeL('e1'), title: 7 })}\n`));
    expect(lu.lieux).toEqual(['ligne 1', 'ligne 2 (episodes) title']);
    // Tour 2 : le nom d'un champ hors de la liste fermée est lu dans le fichier : « champ inconnu » à sa place.
    const inconnu = lireOctetsExport(Buffer.from(`episodes\t${canonique({ ...episodeL('e1'), secret: 1 })}\n`));
    expect(inconnu.lieux).toEqual(['ligne 1 (episodes) champ inconnu']);
    expect(JSON.stringify(inconnu.lieux)).not.toContain('secret');
    expect(lireOctetsExport(Buffer.from([0xff])).lieux).toEqual(['l’export n’est pas de l’UTF-8']);
  });

  it('decompresserBorne nomme ce qu’elle décompresse : l’export par défaut, la copie pour le site', () => {
    expect(decompresserBorne(gz(Buffer.alloc(2_000)), 1_000)).toEqual({ probleme: 'l’export dépasse 1000 octets décompressés : décompression arrêtée', trop: true });
    expect(decompresserBorne(gz(Buffer.alloc(2_000)), 1_000, 'la copie')).toEqual({ probleme: 'la copie dépasse 1000 octets décompressés : décompression arrêtée', trop: true });
    expect(decompresserBorne(Buffer.from('pas du gzip'), 1_000, 'la copie').probleme).toMatch(/^la copie ne se décompresse pas : /);
    expect(decompresserBorne(gz('abc'), 1_000).octets?.toString('utf8')).toBe('abc');
  });
});
