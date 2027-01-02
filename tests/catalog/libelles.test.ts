/**
 * R-L6 au lot 1 : la liste validée (« Liste OK », 5/11), la nature déduite de
 * l'adresse (L-01 B), et le classement en C3 d'un attribut de lien divergent
 * (C100 A). Les comptes sur les vraies données sont dans
 * `tests/donnees-reelles/libelles.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { classerLiens } from '../../src/lib/catalog/liens.ts';
import { libelleRegle, LIBELLES_VALIDES, natureDeAdresse, NATURES_ADRESSE } from '../../src/lib/catalog/plateforme.ts';

describe('la liste validée des libellés', () => {
  it('est stable : chaque cible est une entrée qui se donne elle-même', () => {
    for (const [p, site] of Object.entries(LIBELLES_VALIDES)) {
      for (const cible of Object.values(site)) expect(Object.hasOwn(site, cible) ? site[cible] : undefined, `${p} : ${cible}`).toBe(cible);
    }
    for (const r of NATURES_ADRESSE) expect(LIBELLES_VALIDES[r.plateforme][`${r.nom} — ${r.nature}`], `${r.plateforme} ${r.nature}`).toBe(`${r.nom} — ${r.nature}`);
  });

  it('DBL B : un second « Site officiel » prend le nom de son site', () => {
    expect(libelleRegle('Site officiel', 'https://www.peacefulcuisine.com/')).toBe('Site officiel — Peaceful Cuisine');
    expect(libelleRegle('Site officiel', 'https://paris.celinedion.com/')).toBe('Site officiel — Paris');
  });
});

describe('L-01 B : la nature de la page, d’après l’adresse', () => {
  it('ajoute « page artiste » à un lien « Deezer » vers une page d’artiste (ubm-0111, Radiohead)', () => {
    expect(libelleRegle('Deezer', 'https://www.deezer.com/artist/399')).toBe('Deezer — page artiste');
    expect(libelleRegle('Qobuz', 'https://www.qobuz.com/fr-fr/interpreter/radiohead/43840')).toBe('Qobuz — page artiste');
    expect(libelleRegle('Deezer', 'https://www.deezer.com/album/1')).toBe('Deezer');
  });
  it('ajoute « chaîne » à un lien « YouTube » vers une chaîne (ubm-0460, Bref), « playlist » vers une playlist (ubm-0626)', () => {
    expect(libelleRegle('YouTube', 'https://www.youtube.com/@Bref')).toBe('YouTube — chaîne');
    expect(libelleRegle('YouTube', 'https://www.youtube.com/irosef')).toBe('YouTube — chaîne');
    expect(libelleRegle('YouTube', 'https://www.youtube.com/playlist?list=PL104EsRb09mW9L4mbUzxlv1Z-lk71Y9lN')).toBe('YouTube — playlist');
    expect(libelleRegle('YouTube', 'https://www.youtube.com/watch?v=u41ujNodvnM')).toBe('YouTube');
  });
  it('ne touche ni un libellé qui a déjà sa précision, ni un libellé qui n’est pas le nom de la plateforme', () => {
    expect(libelleRegle('Chaîne YouTube Fouloscopie', 'https://www.youtube.com/@Fouloscopie')).toBe('YouTube — chaîne');
    expect(libelleRegle('YouTube — chaîne Axolot', 'https://www.youtube.com/@patrick_baud')).toBe('YouTube — chaîne Axolot');
    expect(libelleRegle('Site officiel', 'https://www.youtube.com/@x')).toBe('Site officiel');
    expect(natureDeAdresse('pas une adresse', 'YouTube')).toBeUndefined();
    expect(new Set(NATURES_ADRESSE.map((r) => r.nature))).toEqual(new Set(['chaîne', 'playlist', 'page artiste', 'où regarder', 'filmographie']));
  });
});

describe('C100 A : un attribut de lien divergent est un C3', () => {
  const url = 'https://www.youtube.com/@Sylvqin';
  it('classerLiens rend C3 quand deux recos donnent deux valeurs à un même lien, défaut du schéma compris', () => {
    expect(classerLiens([{ links: [{ label: 'YouTube', url, kind: 'streaming' }] }, { links: [{ label: 'YouTube', url, kind: 'social' }] }], new Set()).classe).toBe('C3');
    expect(classerLiens([{ links: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1' }] }, { links: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1', ethics: 'indie' }] }], new Set()).classe).toBe('C3');
    expect(classerLiens([{ links: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1' }] }, { links: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'info', ethics: 'neutral' }] }], new Set()).classe).toBeNull();
  });
  it('ne confond pas la chaîne YouTube Music et la chaîne YouTube du même UC… : deux liens, pas un C3', () => {
    const uc = 'UCaaaaaaaaaaaaaaaaaaaaaa';
    const recos = [
      { links: [{ label: 'YouTube Music', url: `https://music.youtube.com/channel/${uc}`, kind: 'streaming' }] },
      { links: [{ label: 'YouTube', url: `https://www.youtube.com/channel/${uc}`, kind: 'official' }] },
    ];
    expect(classerLiens(recos, new Set([uc])).classe).toBe('C2');
  });
});
