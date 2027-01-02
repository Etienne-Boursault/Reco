/**
 * La plateforme, la recherche, les équivalences d'adresses et la forme fixe
 * (`02` § 4.3 à § 4.5), la règle des libellés (R-L6, F11). Un test par règle
 * d'équivalence : la liste est fermée, aucune ne joue par ressemblance.
 */
import { describe, expect, it } from 'vitest';
import * as agregateur from '../../src/lib/work/aggregator';
import {
  ALIAS_PLATEFORMES, cleAdresse, entreesHorsRegle, estRecherche, formeFixe, libelleValide, LIBELLES_VALIDES,
  plateforme, respecteRegleLibelle,
} from '../../src/lib/catalog/plateforme.ts';

describe('la plateforme d’un lien (`02` § 4.3)', () => {
  it('est l’hôte sans www. ni m., en minuscules', () => {
    expect(plateforme('https://www.Deezer.com/album/1')).toBe('deezer.com');
    expect(plateforme('https://m.youtube.com/watch?v=x')).toBe('youtube.com');
    expect(plateforme('https://open.spotify.com/album/x')).toBe('open.spotify.com');
  });
  it('ramène youtu.be à youtube.com par la liste fermée d’alias, et garde music.youtube.com à part', () => {
    expect(ALIAS_PLATEFORMES).toEqual({ 'youtu.be': 'youtube.com' });
    expect(plateforme('https://youtu.be/abc')).toBe('youtube.com');
    expect(plateforme('https://music.youtube.com/channel/UCx')).toBe('music.youtube.com');
  });
  it('ne lit pas une clé héritée comme un alias', () => {
    expect(plateforme('https://constructor/x')).toBe('constructor');
  });
  it('rend undefined pour une adresse illisible ou une valeur qui n’est pas du texte (règle C)', () => {
    for (const v of ['pas une url', '', 3, null, undefined, {}, ['https://a.fr']]) expect(plateforme(v)).toBeUndefined();
  });
});

describe('estRecherche (`02` § 4.3)', () => {
  it('est la même fonction que celle qu’exporte l’agrégateur', () => {
    expect(agregateur.estRecherche).toBe(estRecherche);
  });
  it('garde ses règles : segment search ou recherche, paramètres de requête, term[] compris', () => {
    expect(estRecherche('https://www.deezer.com/fr/search/x')).toBe(true);
    expect(estRecherche('https://www.justwatch.com/fr/recherche?q=x')).toBe(true);
    expect(estRecherche('https://sooner.fr/catalogue?term[]=x')).toBe(true);
    expect(estRecherche('https://www.youtube.com/results?search_query=x')).toBe(true);
    expect(estRecherche('https://play.google.com/store/movies?c=movies')).toBe(false);
    expect(estRecherche('https://www.deezer.com/album/1')).toBe(false);
    expect(estRecherche('illisible')).toBe(false);
  });
  it('reconnaît les seuls segments search, recherche et searchOnsite, sans tenir compte de la casse (L8-2 A)', () => {
    expect(estRecherche('https://www.canalplus.com/cmd/searchOnsite?query=x')).toBe(true);
    expect(estRecherche('https://www.canalplus.com/cmd/searchonsite')).toBe(true);
    expect(estRecherche('https://www.primevideo.com/-/fr/search/')).toBe(true);
    expect(estRecherche('https://www.pathehome.com/Recherche')).toBe(true);
    // Le titre d'un film n'est pas une recherche : le seul faux cas du corpus, le 11/11.
    expect(estRecherche('https://www.primevideo.com/-/fr/detail/Searching-for-Sugar-Man/0MRX06M5M9MDAR45FLU44MNGBN')).toBe(false);
    expect(estRecherche('https://exemple.fr/recherches-sur-le-terrain')).toBe(false);
  });
});

describe('équivalences d’adresses (`02` § 4.5), une règle par test', () => {
  it('Steam : même <n>, avec ou sans nom ni barre finale', () => {
    expect(cleAdresse('https://store.steampowered.com/app/620/Portal_2/')).toBe(cleAdresse('https://store.steampowered.com/app/620'));
    expect(cleAdresse('https://store.steampowered.com/app/620')).not.toBe(cleAdresse('https://store.steampowered.com/app/621'));
  });
  it('TMDB : même type, même <n>, même suite', () => {
    expect(cleAdresse('https://www.themoviedb.org/movie/603-matrix/watch')).toBe(cleAdresse('https://www.themoviedb.org/movie/603/watch'));
    expect(cleAdresse('https://www.themoviedb.org/movie/603')).not.toBe(cleAdresse('https://www.themoviedb.org/tv/603'));
    expect(cleAdresse('https://www.themoviedb.org/movie/603/watch')).not.toBe(cleAdresse('https://www.themoviedb.org/movie/603'));
  });
  it('Deezer : même type et même <n>, avec ou sans langue', () => {
    expect(cleAdresse('https://www.deezer.com/fr/album/111')).toBe(cleAdresse('https://www.deezer.com/album/111'));
    expect(cleAdresse('https://www.deezer.com/album/111')).not.toBe(cleAdresse('https://www.deezer.com/album/222'));
    expect(cleAdresse('https://www.deezer.com/album/111')).not.toBe(cleAdresse('https://www.deezer.com/track/111'));
  });
  it('Spotify : même type et même <id>, avec ou sans intl-<langue>', () => {
    expect(cleAdresse('https://open.spotify.com/intl-fr/album/abc')).toBe(cleAdresse('https://open.spotify.com/album/abc'));
    expect(cleAdresse('https://open.spotify.com/album/abc')).not.toBe(cleAdresse('https://open.spotify.com/artist/abc'));
  });
  it('Instagram : même poignée, sans tenir compte de la casse ni des paramètres', () => {
    expect(cleAdresse('https://instagram.com/Kyan/?hl=fr')).toBe(cleAdresse('https://www.instagram.com/kyan'));
    expect(cleAdresse('https://www.instagram.com/kyan')).not.toBe(cleAdresse('https://www.instagram.com/navo'));
  });
  it('YouTube (chaîne) : /@poignée vaut /channel/UC… seulement si l’identifiant enregistré vaut cet UC…', () => {
    const ctx = { youtubeChannelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', poignee: 'Nardwuar' };
    expect(cleAdresse('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa', ctx)).toBe(cleAdresse('https://www.youtube.com/@nardwuar', ctx));
    expect(cleAdresse('https://www.youtube.com/channel/UCbbbbbbbbbbbbbbbbbbbbbb', ctx)).not.toBe(cleAdresse('https://www.youtube.com/@nardwuar', ctx));
    expect(cleAdresse('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa')).not.toBe(cleAdresse('https://www.youtube.com/@nardwuar'));
  });
  it('YouTube Music reste à part : sa chaîne n’est pas celle de YouTube', () => {
    expect(cleAdresse('https://music.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa')).not.toBe(cleAdresse('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa'));
  });
  it('toutes : on retire seulement hl, utm_* et si', () => {
    expect(cleAdresse('https://exemple.fr/a?x=1&hl=fr&utm_source=b&si=c')).toBe(cleAdresse('https://exemple.fr/a?x=1'));
    expect(cleAdresse('https://exemple.fr/a?x=1')).not.toBe(cleAdresse('https://exemple.fr/a?x=2'));
  });
  it('aucune règle par ressemblance : deux sites voisins restent deux adresses', () => {
    expect(cleAdresse('https://www.deezer.com/album/1')).not.toBe(cleAdresse('https://www.deezer.fr/album/1'));
  });
});

describe('R-L5 : la forme fixe', () => {
  it('garde l’identifiant seul pour Steam, TMDB et Deezer', () => {
    expect(formeFixe('https://store.steampowered.com/app/620/Portal_2')).toBe('https://store.steampowered.com/app/620/');
    expect(formeFixe('https://www.themoviedb.org/movie/603-matrix')).toBe('https://www.themoviedb.org/movie/603');
    expect(formeFixe('https://www.deezer.com/fr/album/111')).toBe('https://www.deezer.com/album/111');
  });
  it('garde la forme courte pour Spotify et le profil sans paramètre pour Instagram', () => {
    expect(formeFixe('https://open.spotify.com/intl-fr/album/abc?si=x')).toBe('https://open.spotify.com/album/abc');
    expect(formeFixe('https://instagram.com/Kyan/?hl=fr')).toBe('https://www.instagram.com/kyan/');
  });
  it('garde la @poignée pour YouTube, telle qu’écrite, et ramène la chaîne connue à sa poignée', () => {
    expect(formeFixe('https://youtube.com/@Nardwuar?si=x')).toBe('https://www.youtube.com/@Nardwuar');
    const ctx = { youtubeChannelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', poignee: 'Nardwuar' };
    expect(formeFixe('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa', ctx)).toBe('https://www.youtube.com/@Nardwuar');
    expect(formeFixe('https://youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa')).toBe('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  });
  it('ne touche ailleurs qu’aux paramètres retirés, et rend telle quelle une adresse illisible', () => {
    expect(formeFixe('https://music.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa?si=x')).toBe('https://music.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
    expect(formeFixe('https://exemple.fr/a?x=1')).toBe('https://exemple.fr/a?x=1');
    expect(formeFixe('pas une url')).toBe('pas une url');
  });
});

describe('R-L6 : la règle des libellés', () => {
  it('accepte « Plateforme » et « Plateforme — précision », refuse le reste', () => {
    for (const l of ['Deezer', 'AlloCiné — fiche série', 'YouTube — spectacle intégral']) expect(respecteRegleLibelle(l), l).toBe(true);
    for (const l of ['', ' Deezer', 'Deezer ', 'Deezer —', '— fiche', 'A — b — c', 3, null]) expect(respecteRegleLibelle(l), String(l)).toBe(false);
  });
  it('F11 : « AlloCine (fiche serie) » et « Fiche série AlloCiné » donnent le libellé validé de la liste', () => {
    const table = { 'allocine.fr': { 'AlloCine (fiche serie)': 'AlloCiné — fiche série', 'Fiche série AlloCiné': 'AlloCiné — fiche série' } };
    const url = 'https://www.allocine.fr/series/ficheserie_gen_cserie=1.html';
    expect(libelleValide('AlloCine (fiche serie)', url, table)).toBe('AlloCiné — fiche série');
    expect(libelleValide(' Fiche série AlloCiné ', url, table)).toBe('AlloCiné — fiche série');
    expect(libelleValide('AlloCiné', url, table)).toBeUndefined();
    expect(libelleValide('AlloCine (fiche serie)', 'https://www.imdb.com/title/tt1', table)).toBeUndefined();
  });
  it('lit par défaut la liste validée au lot 1 (1 148 entrées), plus S6-E08 (LIB12 A, LIB12-BLOG B : 3 libellés et 1 cible), plus le 26/11 (L1 B, LIB A : 6 libellés), plus le 16/12 (PR 5, tour 1, R3 : « Ticketac » de la billetterie des spectacles), plus le 31/12 (contenu de la V1 à 188c8a9a : 15 libellés) : 416 sites et 1 174 libellés, tous dans la règle', () => {
    expect(Object.keys(LIBELLES_VALIDES)).toHaveLength(416);
    expect(Object.values(LIBELLES_VALIDES).reduce((n, site) => n + Object.keys(site).length, 0)).toBe(1174);
    // 31/12 : les deux seuls libellés nouveaux qui changent, ramenés à la graphie déjà validée du site.
    expect(libelleValide('IMDB', 'https://www.imdb.com/title/tt1')).toBe('IMDb');
    expect(libelleValide('Youtube', 'https://www.youtube.com/watch?v=x')).toBe('YouTube');
    expect(libelleValide('Ticketac', 'https://www.ticketac.com/spectacles/blandine-lehout-4')).toBe('Ticketac');
    // LIB A (26/11) : le seul libellé nouveau qui change, ramené au nom déjà validé d'une adresse de chaîne.
    expect(libelleValide('YouTube Music — page artiste', 'https://music.youtube.com/channel/x')).toBe('YouTube Music — chaîne');
    // Plus aucune carte ne porte le libellé daté : seul ce test garde sa cible sans la date.
    expect(libelleValide('LeBlogTVNews — Canal+, 18 novembre à 21 h 10', 'https://www.leblogtvnews.com/x')).toBe('LeBlogTVNews — Canal+');
    expect(libelleValide("L'Officiel des spectacles — Théâtre Marigny", 'https://www.offi.fr/x')).toBe("L'Officiel des spectacles — Théâtre Marigny");
    expect(entreesHorsRegle(LIBELLES_VALIDES)).toEqual([]);
    expect(Object.isFrozen(LIBELLES_VALIDES['deezer.com'])).toBe(true);
    expect(libelleValide('Où regarder', 'https://www.themoviedb.org/tv/1/watch?locale=FR')).toBe('TMDB — où regarder');
    expect(libelleValide('YT Music', 'https://music.youtube.com/browse/x')).toBe('YouTube Music');
    expect(libelleValide('Deezer', 'https://www.deezer.com/album/1')).toBe('Deezer');
    expect(libelleValide('Deezer', 'illisible', { 'deezer.com': { Deezer: 'Deezer' } })).toBeUndefined();
  });
  it('ne lit pas une clé héritée comme une entrée de la table', () => {
    expect(libelleValide('constructor', 'https://www.deezer.com/album/1', { 'deezer.com': {} })).toBeUndefined();
    expect(libelleValide('x', 'https://constructor/x', {})).toBeUndefined();
  });
  it('signale une entrée de la table dont le libellé validé sort de la règle', () => {
    expect(entreesHorsRegle({ 'deezer.com': { deezer: 'Deezer', 'Deezer (album)': 'Deezer (album) ' } })).toEqual(['deezer.com : Deezer (album) → Deezer (album) ']);
  });
});
