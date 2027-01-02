/**
 * L'onglet Audience comme la maquette (décision du 2026-12-02 : « les graphiques de
 * l'audience ne sont pas clairs ») : titres de pages, noms de plateformes, barres
 * empilées dont les parts font le total, jour inconnu, aucune valeur inconnue rendue
 * 0. Le composant seul, avec un agrégat écrit à la main. BV-3, T9 (Q8 A, 7/12/2026) : les
 * titres des pages viennent de `resume.titres.pages`, plus d'une collection simulée ; une
 * page que le résumé ne titre pas garde son chemin.
 */
import { describe, expect, it } from 'vitest';

import { agregat } from './_agregat_visite_aide';
import { rendre, temoin, texte } from './_rendu';

type Titres = { chemin: string; titre: string }[];
/** Le résumé du témoin, avec ces titres de pages (`null` : le résumé n'a pas la brique). */
const resumeAvec = (pages: Titres | null) => {
  const r = temoin();
  if (pages === null) delete r.titres;
  else r.titres = { pages, recos: [] };
  return r;
};
const html = (over: Parameters<typeof agregat>[0] = {}, resume: unknown = temoin()) =>
  rendre(resume, 'audience', {}, (p) => { p.audience = { etat: 'lu', agregat: agregat(over) }; p.qui = 'confirmes'; });
/** Les largeurs (en %) des parts de la barre empilée d'une rangée, et le texte de sa légende. */
const rangee = (h: string, titre: string) => {
  const bloc = new RegExp(`<dt[^>]*>${titre}</dt>\\s*<dd>([\\s\\S]*?)</dd>`).exec(h)?.[1] ?? '';
  return { bloc, largeurs: [...bloc.matchAll(/class="pile"[\s\S]*?<\/div>/g)].flatMap((m) => [...m[0].matchAll(/width:([\d.]+)%/g)].map((x) => Number(x[1]))), legende: texte(bloc) };
};
const nombres = (legende: string) => [...legende.matchAll(/ (\d+) \(\d+ %\)/g)].map((m) => Number(m[1]));
const somme = (n: number[]) => n.reduce((s, x) => s + x, 0);

describe('les pages les plus vues, par leur titre', () => {
  const TOP = [
    { cle: '/un-bon-moment/episode/g11', n: 9 }, { cle: '/', n: 8 }, { cle: '/un-bon-moment/oeuvre/abc123', n: 7 },
    { cle: '/un-bon-moment/films', n: 6 }, { cle: '/un-bon-moment/oeuvre/disparue', n: 5 }, { cle: '/sixieme', n: 4 },
  ];
  const TITRES: Titres = [
    { chemin: '/un-bon-moment/episode/g11', titre: 'Épisode S6-E11 · Kateb et Ménochet' },
    { chemin: '/un-bon-moment/oeuvre/abc123', titre: 'Fiche « Karma »' },
    { chemin: '/sixieme', titre: 'Titre de la sixième' },
    { chemin: '/page-absente-de-l-audience', titre: 'Titre d’une page que personne n’a vue' },
  ];

  it('nomme un épisode et une fiche d’œuvre d’après le résumé, l’accueil, et garde le chemin d’une page que la chaîne n’a pas titrée', async () => {
    const t = texte(await html({ topPages: TOP, pagesDistinctes: 6 }, resumeAvec(TITRES)));

    expect(t).toContain('Épisode S6-E11 · Kateb et Ménochet 9');
    expect(t).toContain('Accueil 8');
    expect(t).toContain('Fiche « Karma » 7');
    expect(t).toContain('/un-bon-moment/films 6'); // pas dans `titres` : son chemin
    expect(t).toContain('/un-bon-moment/oeuvre/disparue 5');
    expect(t).not.toContain('/sixieme'); // la sixième est coupée, et dite
    expect(t).not.toContain('Titre de la sixième');
    expect(t).toContain('+ 1 autre page');
    expect(t).not.toContain('/un-bon-moment/episode/g11'); // titrée : son chemin ne se lit plus
  });

  it('ne montre pas le titre reçu pour une page absente de l’audience', async () => {
    const t = texte(await html({ topPages: TOP.slice(0, 2), pagesDistinctes: 2 }, resumeAvec(TITRES)));

    expect(t).not.toContain('Titre d’une page que personne n’a vue');
  });

  it('garde le chemin de chaque page quand le résumé n’a pas de titres, ou n’existe pas', async () => {
    for (const resume of [resumeAvec(null), null]) {
      const t = texte(await html({ topPages: TOP.slice(0, 3), pagesDistinctes: 3 }, resume));

      expect(t).toContain('/un-bon-moment/episode/g11 9');
      expect(t).toContain('Accueil 8');
      expect(t).toContain('/un-bon-moment/oeuvre/abc123 7');
    }
  });

  it('garde le chemin d’une page dont le titre reçu est vide, et deux pages de même titre restent deux lignes', async () => {
    const t = texte(await html(
      { topPages: [{ cle: '/a', n: 3 }, { cle: '/b', n: 2 }, { cle: '/c', n: 1 }], pagesDistinctes: 3 },
      resumeAvec([{ chemin: '/a', titre: 'Même titre' }, { chemin: '/b', titre: 'Même titre' }, { chemin: '/c', titre: '' }]),
    ));

    expect(t).toContain('Même titre 3 Même titre 2 /c 1');
  });
});

describe('les clics et les 404', () => {
  it('donne aux plateformes un nom lisible, et au total un nombre, jamais un taux', async () => {
    const t = texte(await html({ plateformes: [{ cle: 'other', n: 5 }, { cle: 'youtube', n: 2 }, { cle: 'spotify', n: 1 }], plateformesDistinctes: 3 }));

    expect(t).toContain('Clics vers les plateformes Autres 5 YouTube 2 Spotify 1');
    expect(t).not.toMatch(/\bother\b/);
    expect(t).toContain('8 clics vers une plateforme');
    expect(t).not.toMatch(/100 visiteurs/);
  });

  it('range les explications longues dans des infobulles : le texte visible reste court', async () => {
    const h = await html({ plateformes: [{ cle: 'spotify', n: 1 }] });

    expect(h).toContain('title="Tous les clics de la période, quel que soit le filtre : un clic ne porte aucun identifiant de visiteur."');
    expect(texte(h)).not.toContain('Tous les clics');
    expect(texte(h)).not.toContain('comptés jour par jour');
  });

  it('dit les 404 de la semaine avec leur total, coupés selon leur ordre (F23)', async () => {
    const t = texte(await html({
      erreurs404: ['/a', '/b', '/c', '/d'].map((cle, i) => ({ cle, n: 4 - i })), erreurs404Distinctes: 6, erreurs404Total: 14, sondes: 2,
    }));

    expect(t).toContain('Pages introuvables (404) 7 derniers jours 14 /a 4 /b 3 /c 2');
    expect(t).not.toContain('/d');
    expect(t).toContain('+ 3 autres pages');
    expect(t).toContain('2 sondes de robots');
  });

  it('ne dit ni « 0 » ni « aucun » pour ce qui n’a pas pu être mesuré', async () => {
    const t = texte(await html({ bascule: null }));

    expect(t).toContain('personne n’est confirmable'); // sans signal, rien n'est confirmable : pas de graphique, pas de zéro
    expect(t).not.toMatch(/ 0 \(0 %\)/);
  });
});

describe('les barres empilées', () => {
  const base = {
    pagesVues: 300, arrivees: 100,
    provenances: [{ cle: 'www.google.com', n: 40 }, { cle: 'www.instagram.com', n: 10 }, { cle: 'l.instagram.com', n: 4 }, { cle: 'www.youtube.com', n: 11 }, { cle: 'www.bing.com', n: 5 }, { cle: 'www.ecosia.org', n: 3 }, { cle: 'duckduckgo.com', n: 2 }],
    provenancesDistinctes: 10, provenancesAutres: 5, sansProvenance: 20,
  };

  it('fait des parts de provenance qui totalisent les arrivées, « adresse tapée » comprise, sous des noms lisibles', async () => {
    const r = rangee(await html(base), 'Provenance');

    expect(nombres(r.legende)).toEqual([40, 20, 14, 11, 15]); // les quatre plus grandes (les deux hôtes d'Instagram additionnés), puis « autres » : 5 + 3 + 2 + 5 déjà coupés
    expect(somme(nombres(r.legende))).toBe(base.arrivees);
    expect(somme(r.largeurs)).toBeCloseTo(100, 1);
    expect(r.legende).toContain('Google 40 (40 %)');
    expect(r.legende).toContain('Instagram 14 (14 %)');
    expect(r.legende).toContain('adresse tapée ou favori 20 (20 %)');
    expect(r.legende).toContain('autres 15 (15 %)');
    expect(r.legende).not.toMatch(/www\.|l\.instagram/);
    expect(r.legende).toContain('+ 6 autres provenances'); // 10 hôtes distincts, 4 nommés (google, deux d'instagram, youtube)
    expect(r.bloc).toContain('class="pile" aria-hidden="true"'); // la légende porte les nombres en clair
  });

  it('dit sous un nom connu ou, sinon, sous l’hôte sans « www. »', async () => {
    const r = rangee(await html({ ...base, provenances: [{ cle: 'l.facebook.com', n: 5 }, { cle: 'www.qwant.com', n: 4 }, { cle: 'www.exemple.test', n: 3 }, { cle: 'exemple.fr', n: 2 }], provenancesDistinctes: 4, provenancesAutres: 0, sansProvenance: 1 }), 'Provenance');

    expect(r.legende).toContain('Facebook 5');
    expect(r.legende).toContain('Qwant 4');
    expect(r.legende).toContain('exemple.test 3');
    expect(r.legende).toContain('exemple.fr 2');
    expect(r.legende).not.toContain('+ ');
  });

  it('prend pour base des pays les pays connus et « autres », et dit à part les visites sans pays', async () => {
    const h = await html({ ...base, paysConnus: [{ cle: 'FR', n: 60 }, { cle: 'BE', n: 10 }], paysDistincts: 4, paysAutres: 10 });
    const r = rangee(h, 'Pays');

    expect(nombres(r.legende)).toEqual([60, 10, 10]); // France, Belgique, autres
    expect(r.legende).toContain('France 60 (75 %)');
    expect(somme(r.largeurs)).toBeCloseTo(100, 1);
    expect(texte(h)).toContain('20 pages vues sans pays connu');
    expect(r.legende).not.toContain('20 (');
  });

  it('répartit la durée en quatre tranches colorées du gris au jaune, avec la part qui a interagi', async () => {
    const h = await html({ durees: { etat: 'mesure', mesure: true, rattachees: 10, interagi: { oui: 6, total: 10, pct: 60 }, tranches: ['moins-10s', '10s-1min', '1-5min', 'plus-5min'].map((cle, i) => ({ cle, n: [1, 2, 3, 4][i] })) } });
    const r = rangee(h, 'Durée de visite');

    expect(nombres(r.legende)).toEqual([1, 2, 3, 4]);
    expect(r.bloc.match(/<span class="(k\d)"/g)).toEqual(['<span class="k5"', '<span class="k4"', '<span class="k2"', '<span class="k1"']);
    expect(r.legende).toContain('a interagi 60 % (6 sur 10)');
    expect(somme(r.largeurs)).toBeCloseTo(100, 1);
  });

  it('dit l’appareil ; le système reste sur /audience, il n’a pas de rangée ici', async () => {
    const h = await html({ appareils: [{ cle: 'telephone', n: 7 }, { cle: 'ordinateur', n: 3 }], systemes: [{ cle: 'ios', n: 4 }, { cle: 'android', n: 3 }, { cle: 'windows', n: 3 }] });

    expect(rangee(h, 'Appareil').legende).toContain('Téléphone 7 (70 %) · Ordinateur 3 (30 %)');
    expect(h).not.toContain('<dt title="">Système');
    expect(h).not.toMatch(/<dt[^>]*>Système/);
    expect(texte(h)).not.toContain('iPhone');
  });

  it('ne met ni couleur ni zéro quand la durée n’est pas mesurée', async () => {
    const h = await html({ appareils: [{ cle: 'mobile', n: 3 }] });

    expect(rangee(h, 'Durée de visite').largeurs).toEqual([]);
    expect(rangee(h, 'Durée de visite').legende).toContain('pas encore mesuré');
    expect(texte(h)).not.toMatch(/ 0 \(0 %\)/);
  });

  it('une seule note en bas, celle des pages vues sans pays ; les autres explications sont des infobulles', async () => {
    const h = await html({ ...base, paysConnus: [{ cle: 'FR', n: 60 }], paysDistincts: 1, durees: { etat: 'mesure', mesure: true, rattachees: 2, interagi: { oui: 1, total: 2, pct: 50 }, tranches: [{ cle: 'moins-10s', n: 2 }] }, appareils: [{ cle: 'mobile (avant)', n: 3 }] });

    expect(h.match(/<p class="petit">/g)).toHaveLength(1);
    expect(h).toContain('title="Tablette : presque seulement des tablettes Android');
    expect(h).toContain('title="Compté en visites. A interagi : la personne a défilé');
    expect(texte(h)).not.toContain('iPad');
  });

  it('dit « inconnu » pour le pays quand aucune visite n’en porte, jamais une barre vide', async () => {
    const r = rangee(await html({ paysIndisponible: true }), 'Pays');

    expect(r.largeurs).toEqual([]);
    expect(r.legende).toContain('inconnu : aucune visite ne porte de pays');
  });
});

describe('les visiteurs par jour', () => {
  it('écrit « inconnu » sous un jour sans mesure, sans lui donner une barre à 0', async () => {
    const h = await html({ jours: [{ jour: '2026-12-01', visiteurs: null }, { jour: '2026-12-02', visiteurs: 12 }] });
    const jours = /class="jours" aria-hidden="true">([\s\S]*?)<\/div>\s*<div class="jours-l">([\s\S]*?)<\/div>/.exec(h) ?? [];

    expect(jours[1]).toContain('<i class="vide">');
    expect(jours[1]).toContain('height:100%');
    expect(texte(jours[2])).toMatch(/inconnu .* 12/);
    expect(texte(jours[2])).not.toMatch(/ 0\b/);
  });
});

describe('les grands chiffres', () => {
  it('dit visiteurs, pages vues, clics et revenants, sans aucun identifiant de visiteur', async () => {
    const h = await html({ visiteurs: 286, pagesVues: 1020, plateformes: [{ cle: 'spotify', n: 41 }], revenants: { oui: 11, total: 29, pct: 38 } });
    const t = texte(h);

    expect(t).toMatch(/286 visiteurs/);
    expect(t).toMatch(/1\s020 pages vues/);
    expect(t).toMatch(/41 clics vers une plateforme/);
    expect(t).toContain('38 % revenants');
    expect(h).toContain('title="11 des 29 visiteurs confirmés étaient déjà venus."');
    expect(h).not.toMatch(/visiteur=|"visiteur"/);
  });

  it('met les quatre chiffres sur une ligne, avec des légendes d’un à quatre mots', async () => {
    const h = await html({ visiteurs: 286, pagesVues: 1020, plateformes: [{ cle: 'spotify', n: 41 }], revenants: { oui: 11, total: 29, pct: 38 } });
    const legendes = [...h.matchAll(/<div class="cle"[^>]*><b>[^<]*<\/b><span>([^<]*)<\/span>/g)].map((m) => m[1]);

    expect(legendes).toEqual(['visiteurs', 'pages vues', 'clics vers une plateforme', 'revenants']);
  });
});
