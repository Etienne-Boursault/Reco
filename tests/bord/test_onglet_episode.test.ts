/**
 * Tests de l'onglet « Épisode et réseaux » de `/bord` (conteneur Astro, `OngletEpisode.astro` seul, BV-3, T10) :
 * l'épisode et ses étapes, les sorties à venir (vides contre inconnues, fiches
 * non vérifiées) et les liens des posts des trois derniers épisodes
 * (« pas encore enregistré », jamais « à faire » ; décision du 2026-12-01 ;
 * ADR 0056). Repris de la V1 ; l'aide `rendre` ne pose plus de clé ni de dossier courant.
 */
import { describe, expect, it } from 'vitest';

import { hrefs, rendre, temoin, texte } from './_rendu';

const episode = (resume: unknown) => rendre(resume, 'episode');

describe('Épisode : l’épisode de la semaine et ses étapes', () => {
  it('dit le titre, la date et chaque étape avec son heure', async () => {
    const t = texte(await episode(temoin()));
    expect(t).toContain('S6-E12 · un épisode d\'exemple avec une invitée fictive · 4/12 à 6 h 00');
    expect(t).toMatch(/Détecté fait/);
    expect(t).toMatch(/Transcrit 4\/12 à 7 h 12/);
    expect(t).toMatch(/Finalisé à venir/);
    expect(t).toMatch(/Publié inconnu/);
  });

  it('un titre qui porte son code entre parenthèses ne laisse ni virgule ni parenthèse vide', async () => {
    const r = temoin();
    r.episode.titre = 'Foo et Bar (Un Bon Moment, S6-E12)';
    const t = texte(await episode(r));
    expect(t).toContain('S6-E12 · Foo et Bar (Un Bon Moment) · 4/12');
    expect(t).not.toMatch(/\(Un Bon Moment, \)|\(\s*\)/);
  });

  it('dit les étapes en échec par leur nom', async () => {
    expect(texte(await episode(temoin()))).toContain('Étapes en échec : finaliser.');
  });

  it('dit combien d’étapes en échec ne sont pas listées (F23)', async () => {
    const r = temoin();
    r.episode.enEchec.total = 25;
    expect(texte(await episode(r))).toContain('Étapes en échec : finaliser + 24 autres.');
  });

  it('étapes non lues : « inconnu », pas une frise vide', async () => {
    const r = temoin();
    r.episode.etatLu = false;
    const html = await episode(r);
    expect(texte(html)).toContain('étapes inconnues');
    expect(html).not.toContain('class="frise"');
  });

  it('dit les fiches illisibles et l’attente des bandeaux', async () => {
    const r = temoin();
    r.episode.fichesIllisibles = 2;
    r.episode.attenteBandeaux = 'les bandeaux de l’écran n’ont pas fini';
    const t = texte(await episode(r));
    expect(t).toContain('2 fiches illisibles');
    expect(t).toContain('les bandeaux de l’écran n’ont pas fini');
  });

  it('un épisode inconnu se dit inconnu', async () => {
    const r = temoin();
    r.episode = null;
    expect(texte(await episode(r))).toContain('inconnu : la chaîne n’a pas pu lire l’état de l’épisode');
  });
});

describe('Épisode : les sorties à venir', () => {
  it('liste les sorties avec leur jour, et dit les fiches interrogées et non vérifiées', async () => {
    const t = texte(await episode(temoin()));
    expect(t).toContain('Un film qui sort bientôt mer. 9 déc.');
    expect(t).toContain('Une série sortie hier jeu. 3 déc.');
    expect(t).toContain('40 fiches interrogées');
    expect(t).toContain('1 fiche non vérifiée');
  });

  it('« aucune sortie » seulement quand la liste est lue et vide', async () => {
    const r = temoin();
    Object.assign(r.sorties, { liste: [], total: 0, echecs: 0, illisibles: 0 });
    const t = texte(await episode(r));
    expect(t).toContain('Aucune sortie dans la fenêtre');
    expect(t).not.toContain('non vérifiée');
  });

  it('sorties inconnues (bloc null) : « inconnu », jamais « aucune sortie »', async () => {
    const r = temoin();
    r.sorties = null;
    const t = texte(await episode(r));
    expect(t).toContain('inconnu : la chaîne n’a pas pu lire les sorties');
    expect(t).not.toContain('Aucune sortie');
  });

  it('des fiches non vérifiées se disent même sous une liste vide ; un compte inconnu aussi', async () => {
    const r = temoin();
    Object.assign(r.sorties, { liste: [], total: 0, echecs: 3, illisibles: 2 });
    expect(texte(await episode(r))).toContain('5 fiches non vérifiées');
    r.sorties.echecs = null;
    const t = texte(await episode(r));
    expect(t).toContain('Fiches non vérifiées : inconnu');
    expect(t).not.toMatch(/\d+ fiches? non vérifiées?\./);
  });

  it('dit combien de sorties ne sont pas listées (F23)', async () => {
    const r = temoin();
    r.sorties.total = 15;
    expect(texte(await episode(r))).toContain('+ 13 autres');
  });
});

describe('Épisode : les réseaux des trois derniers épisodes', () => {
  const cellules = (html: string, ligne: string) => {
    const tr = html.split('<tr>').find((x) => x.includes(`<td>${ligne}</td>`)) ?? '';
    return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => texte(m[1]).trim());
  };

  it('Instagram : le lien du post quand il est enregistré, « pas encore enregistré » sinon', async () => {
    const html = await episode(temoin());
    expect(hrefs(html)).toContain('https://www.instagram.com/unebonnere.co/p/EXEMPLE123/');
    expect(hrefs(html)).toContain('https://www.threads.com/@unebonnere.co/post/EXEMPLE456');
    expect(cellules(html, 'Instagram')).toEqual(['post ↗', 'post ↗']);
    expect(cellules(html, 'Threads')).toEqual(['pas encore enregistré', 'post ↗']);
  });

  it('un post pas encore enregistré ne se dit jamais « à faire » ; seul le commentaire YouTube le dit', async () => {
    const html = await episode(temoin());
    expect(cellules(html, 'Threads')).not.toContain('à faire');
    expect(cellules(html, 'SensCritique')).toEqual(['pas encore enregistré', '✓']);
    expect(cellules(html, 'Commentaire YouTube')).toEqual(['à faire', '✓']);
    expect(cellules(html, 'Playlists')).toEqual(['✓', '✓']);
  });

  it('une adresse de post hors du préfixe attendu s’affiche en texte, jamais en lien', async () => {
    const r = temoin();
    r.reseaux.episodes[0].instagram.lien = 'https://www.instagram.com.autre.example/p/x/';
    r.reseaux.episodes[1].threads.lien = 'https://www.instagram.com/unebonnere.co/p/mauvais-reseau/'; // un post Instagram sous Threads
    const html = await episode(r);
    expect(hrefs(html).some((h) => h.includes('autre.example') || h.includes('mauvais-reseau'))).toBe(false);
    expect(texte(html)).toContain('https://www.instagram.com.autre.example/p/x/');
  });

  it('une adresse hostile n’entre jamais dans un href', async () => {
    const r = temoin();
    r.reseaux.episodes[0].instagram.lien = 'https://www.instagram.com/p/x/" onclick="alert(1)';
    const html = await episode(r);
    expect(html).not.toContain('" onclick="');
    expect(hrefs(html).some((h) => h.includes('onclick'))).toBe(false);
  });

  it('des réseaux inconnus se disent inconnus, une liste lue et vide se dit vide', async () => {
    const r = temoin();
    r.reseaux = null;
    expect(texte(await episode(r))).toContain('inconnu : la chaîne n’a pas pu lire les réseaux');
    r.reseaux = { episodes: [] };
    expect(texte(await episode(r))).toContain('Aucun épisode récent');
  });

  it('un résumé absent : tout est inconnu, aucun « à faire » ni « aucune sortie »', async () => {
    const t = texte(await episode(null));
    expect(t).toContain('inconnu : la chaîne n’a pas pu lire l’état de l’épisode');
    expect(t).toContain('inconnu : la chaîne n’a pas pu lire les sorties');
    expect(t).toContain('inconnu : la chaîne n’a pas pu lire les réseaux');
    expect(t).not.toContain('Aucune sortie');
  });

  it('aucun script, aucun texte du résumé dans un href hors adresses de posts et de listes', async () => {
    const html = await episode(temoin());
    expect(html).not.toMatch(/<script/i);
    expect(hrefs(html)).toEqual([
      'https://www.instagram.com/unebonnere.co/p/EXEMPLE123/',
      'https://www.instagram.com/unebonnere.co/p/EXEMPLE456/',
      'https://www.threads.com/@unebonnere.co/post/EXEMPLE456',
      ...LIENS_TEMOIN,
    ]);
  });

  it('aucun bouton ni formulaire : le geste du commentaire YouTube se fait dans « À faire »', async () => {
    const html = await episode(temoin());
    expect(html).not.toMatch(/<(button|form|input)\b/i);
  });

  it('accessibilité : le tableau a un nom, chaque colonne aussi (la case d’angle vide comprise)', async () => {
    const html = await episode(temoin());
    expect(html).toContain('<table aria-label="Réseaux des derniers épisodes">');
    const entetes = [...html.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/g)];
    expect(entetes).toHaveLength(3); // l'angle et deux épisodes
    for (const [, attributs, contenu] of entetes) {
      expect(attributs).toContain('scope="col"');
      expect(contenu.trim() !== '' || attributs.includes('aria-label="Réseau"')).toBe(true);
    }
  });
});

const LIENS_TEMOIN = [
  'https://open.spotify.com/playlist/EXEMPLEspotify123',
  'https://www.deezer.com/playlist/1000000001',
  'https://www.deezer.com/playlist/1000000002',
  'https://www.senscritique.com/liste/les_films_exemple/1000001',
  'https://www.senscritique.com/liste/les_series_exemple/1000002',
  'https://www.senscritique.com/liste/les_livres_exemple/1000003',
];

describe('Épisode : les liens des playlists et des listes (décision du 2026-12-02)', () => {
  it('Spotify et Deezer vers la playlist de la saison, Deezer « toutes les recos », SensCritique une liste par type', async () => {
    const html = await episode(temoin());
    expect(hrefs(html).filter((h) => LIENS_TEMOIN.includes(h))).toEqual(LIENS_TEMOIN);
    const t = texte(html);
    expect(t).toContain('Spotify Playlist Saison 6 ↗');
    expect(t).toContain('Deezer Playlist Saison 6 ↗ · Toutes les recos musicales ↗');
    expect(t).toContain('SensCritique Films ↗ · Séries ↗ · Livres ↗');
  });

  it('un type sans liste (null) n’a pas de lien, et ne s’écrit pas', async () => {
    expect(texte(await episode(temoin()))).not.toContain('BD ↗');
  });

  it('sans saison, la playlist se dit « de la saison »', async () => {
    const r = temoin();
    r.reseaux.playlists.saison = null;
    expect(texte(await episode(r))).toContain('Playlist de la saison ↗');
  });

  it('un résumé sans `playlists` n’affiche aucun lien de liste, ni ne casse la page', async () => {
    const r = temoin();
    delete r.reseaux.playlists;
    const html = await episode(r);
    expect(hrefs(html).filter((h) => LIENS_TEMOIN.includes(h))).toEqual([]);
    expect(texte(html)).not.toContain('Spotify');
    expect(texte(html)).toContain('Instagram');
    expect(texte(html)).not.toContain('inconnu : la chaîne n’a pas pu lire les liens des playlists'); // absent n'est pas illisible
  });

  it('`playlists: null` (tables illisibles côté chaîne) se dit « inconnu », sans lien ni « aucune playlist » (F22)', async () => {
    const r = temoin();
    r.reseaux.playlists = null;
    const html = await episode(r);
    expect(texte(html)).toContain('inconnu : la chaîne n’a pas pu lire les liens des playlists et des listes SensCritique');
    expect(hrefs(html).filter((h) => LIENS_TEMOIN.includes(h))).toEqual([]);
    expect(texte(html)).toContain('Instagram'); // les épisodes restent
  });

  it('une adresse hors de sa plateforme (garde : acceptée) n’est pas affichée', async () => {
    const r = temoin();
    r.reseaux.playlists.spotify = 'https://www.deezer.com/playlist/1'; // une adresse Deezer sous Spotify
    r.reseaux.playlists.deezer = 'https://open.spotify.com/playlist/x'; // et l'inverse
    r.reseaux.playlists.deezerTout = 'https://exemple.invalid/';
    r.reseaux.playlists.senscritique.film = 'https://www.senscritique.com/film/x'; // pas une liste
    r.reseaux.playlists.senscritique.serie = 'https://www.senscritique.com.autre.example/liste/x';
    const html = await episode(r);
    const lus = hrefs(html);
    expect(lus.some((h) => h.includes('exemple.invalid') || h.includes('autre.example') || h.endsWith('/film/x'))).toBe(false);
    expect(lus).not.toContain('https://www.deezer.com/playlist/1');
    expect(lus).not.toContain('https://open.spotify.com/playlist/x');
    expect(texte(html)).not.toContain('Spotify Playlist');
    expect(lus).toContain('https://www.senscritique.com/liste/les_livres_exemple/1000003');
  });

  it('un lien de liste ne sort jamais en texte brut ni dans un attribut piégé', async () => {
    const r = temoin();
    r.reseaux.playlists.senscritique.bd = 'https://www.senscritique.com/liste/x/" onclick="alert(1)';
    const html = await episode(r);
    expect(html).not.toContain('" onclick="');
  });
});
