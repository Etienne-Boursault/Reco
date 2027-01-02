/**
 * Tests de `src/lib/audience/agregat-visite.ts` — la porte vers les chiffres de
 * la page /bord (2026-12-01 ; confirmés par défaut, MQ-2 A).
 *
 * Ce qu'ils fixent : le filtre par classe, l'égalité avec `agreger` et avec les
 * colonnes de `classement.ts` sous « tout », les durées rattachées à leur visite,
 * et « pas encore mesuré » (jamais 0 %, F22).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { agreger } from '../../src/lib/audience/agregat';
import { agregerVisite } from '../../src/lib/audience/agregat-visite';
import { TRANCHES } from '../../src/lib/audience/signal.mjs';
import { AUJOURDHUI, SOURCE, clic, ecrire, effacerLaRacine, installerLaRacine, racine, visite } from './_agregat_aide';

beforeEach(installerLaRacine);
afterEach(effacerLaRacine);

const J1 = '2026-08-23';
const J2 = '2026-08-24';
const J3 = '2026-08-25';

/** Une visite qui porte `hebergeur` : le tri peut la confirmer. */
const v = (over: Record<string, unknown> = {}) => visite({ hebergeur: false, ...over });

const signal = (over: Record<string, unknown> = {}) => ({
  ts: '2026-08-25T10:00:00.000Z',
  nature: 'signal',
  chemin: '/un-bon-moment/films',
  hebergeur: false,
  visiteur: 'aaaaaaaaaaaa',
  ...over,
});

const fin = (over: Record<string, unknown> = {}) => ({
  ts: '2026-08-25T10:00:00.000Z',
  nature: 'fin',
  chemin: '/un-bon-moment/films',
  tranche: '10s-1min',
  interagi: true,
  visiteur: 'aaaaaaaaaaaa',
  ...over,
});

const lire = (classe: 'confirmes' | 'tout' | 'avec-robots' | undefined = undefined) =>
  agregerVisite({ racine, sourceId: SOURCE, nbJours: 30, aujourdhui: AUJOURDHUI, classe });

/** Trois jours : un d'avant le signal, deux avec (la bascule tombe sur le dernier). */
function monterUnMelange() {
  ecrire('audience', J1, [
    v({ ts: '2026-08-23T10:00:00.000Z', hebergeur: undefined, visiteur: 'cccccccccccc', chemin: '/un-bon-moment/series', provenance: 'duckduckgo.com', pays: 'FR' }),
    v({ ts: '2026-08-23T11:00:00.000Z', robot: true, visiteur: 'dddddddddddd', chemin: '/wp-login.php', statut: 404 }),
  ]);
  ecrire('audience', J2, [
    v({ ts: '2026-08-24T10:00:00.000Z', visiteur: 'eeeeeeeeeeee', chemin: '/un-bon-moment/films', appareil: 'telephone', systeme: 'ios', pays: 'BE' }),
    signal({ ts: '2026-08-24T10:00:00.000Z', visiteur: 'eeeeeeeeeeee' }),
  ]);
  ecrire('audience', J3, [
    v({ visiteur: 'aaaaaaaaaaaa', provenance: 'google.com', pays: 'FR', systeme: 'windows' }),
    v({ ts: '2026-08-25T10:30:00.000Z', visiteur: 'aaaaaaaaaaaa', chemin: '/un-bon-moment/series', systeme: 'windows' }),
    v({ visiteur: 'bbbbbbbbbbbb', chemin: '/un-bon-moment/livres', provenance: 'bing.com', langue: 'en' }),
    v({ visiteur: 'ffffffffffff', hebergeur: true, chemin: '/un-bon-moment/films' }),
    v({ robot: true, visiteur: 'gggggggggggg', chemin: '/.env', statut: 404 }),
    v({ visiteur: 'hhhhhhhhhhhh', chemin: '/ancien-lien', statut: 404 }),
    v({ visiteur: 'aaaaaaaaaaaa', chemin: '/un-bon-moment/films', prechargement: true }),
    signal({ visiteur: 'aaaaaaaaaaaa' }),
    signal({ visiteur: 'ffffffffffff', hebergeur: true }),
  ]);
  ecrire('clicks', J3, [clic(), clic({ category: 'spotify' })]);
}

describe('sous « tout »', () => {
  it('égale agreger sur les pages, provenances, pays, langues, 404, appareils et systèmes', () => {
    monterUnMelange();
    const ref = agreger({ racine, sourceId: SOURCE, nbJours: 30, aujourdhui: AUJOURDHUI });
    const a = lire('tout');

    expect(a.topPages).toEqual(ref.topPages);
    expect(a.pagesDistinctes).toBe(ref.pagesDistinctes);
    expect(a.provenances).toEqual(ref.provenances);
    expect(a.provenancesDistinctes).toBe(ref.provenancesDistinctes);
    expect(a.paysConnus).toEqual(ref.paysConnus);
    expect(a.paysIndisponible).toBe(ref.paysIndisponible);
    expect(a.langues).toEqual(ref.langues);
    expect(a.erreurs404).toEqual(ref.erreurs404);
    expect(a.sondes).toBe(ref.sondes);
    expect(a.appareils).toEqual(ref.appareils);
    expect(a.systemes).toEqual(ref.systemes);
    expect(a.plateformes).toEqual(ref.plateformes);
    expect(a.pagesVues).toBe(ref.pagesVues);
    expect(a.visiteurs).toBe(ref.visiteurs);
    expect(a.du).toBe(ref.du);
    expect(a.au).toBe(ref.au);
    expect(a.bascule).toBe(ref.bascule);
    expect(a.bascule).toBe(J3);
  });

  it('compte autant de visiteurs que les colonnes confirmés et incertains de classement.ts', () => {
    monterUnMelange();
    const ref = agreger({ racine, sourceId: SOURCE, nbJours: 30, aujourdhui: AUJOURDHUI });
    const c = ref.colonnes!;

    // Les visiteurs d'avant la bascule (J1, J2) n'ont pas de colonnes : le jour J3 seul est comparable.
    const j3 = ref.jours.find((j) => j.jour === J3)!.colonnes!;
    expect(lire('tout').visiteurs).toBe(
      ref.jours.reduce((n, j) => n + j.visiteurs, 0),
    );
    // Les colonnes comptent aussi « hhhhhhhhhhhh », qui n'a obtenu que des 404 : un visiteur est une personne qui a eu une page.
    expect(j3.confirmes.visiteursJours + j3.incertains.visiteursJours - 1).toBe(
      ref.jours.find((j) => j.jour === J3)!.visiteurs,
    );
    expect(j3.confirmes.visiteursJours + j3.incertains.visiteursJours - 1).toBe(3);
    expect(c.confirmes.visiteursJours).toBe(1);
  });
});

describe('le filtre « confirmés »', () => {
  it('est le défaut (MQ-2 A) et ne garde que les visites de visiteurs confirmés', () => {
    monterUnMelange();
    const defaut = lire();
    const ref = agreger({ racine, sourceId: SOURCE, nbJours: 30, aujourdhui: AUJOURDHUI });

    expect(defaut.classe).toBe('confirmes');
    // Le jour J3 : seul « aaaaaaaaaaaa » a un signal avec sa page. Deux pages, une préchargée écartée.
    expect(defaut.pagesVues).toBe(2);
    expect(defaut.visiteurs).toBe(ref.jours.find((j) => j.jour === J3)!.colonnes!.confirmes.visiteursJours);
    expect(defaut.topPages.map((p) => p.cle).sort()).toEqual(['/un-bon-moment/films', '/un-bon-moment/series']);
    expect(defaut.provenances).toEqual([{ cle: 'google.com', n: 1 }]);
    expect(defaut.systemes).toEqual([{ cle: 'windows', n: 2 }]);
  });

  it('ne laisse passer ni sonde ni 404 de visiteurs non confirmés', () => {
    monterUnMelange();
    const a = lire('confirmes');

    expect(a.erreurs404).toEqual([]);
    expect(a.sondes).toBe(0);
  });

  it('ne compte rien avant la bascule : aucun signal, donc aucun confirmé possible', () => {
    ecrire('audience', J3, [v({ hebergeur: undefined })]);

    expect(lire('confirmes').pagesVues).toBe(0);
    expect(lire('tout').pagesVues).toBe(1);
  });
});

describe('le filtre « avec robots » (« tout, robots compris » de la page /bord)', () => {
  it('compte aussi les visites que le tri écarte comme robots, que « tout » laisse de côté', () => {
    monterUnMelange();
    ecrire('audience', J3, [
      v({ visiteur: 'aaaaaaaaaaaa' }),
      v({ visiteur: 'rrrrrrrrrrrr', robot: true, chemin: '/un-bon-moment/films' }),
      signal({ visiteur: 'aaaaaaaaaaaa' }),
    ]);
    const tout = lire('tout');
    const avec = lire('avec-robots');

    expect(avec.classe).toBe('avec-robots');
    expect(avec.pagesVues).toBe(tout.pagesVues + 1);
    expect(avec.visiteurs).toBe(tout.visiteurs + 1);
  });
});

describe('les clics vers les plateformes', () => {
  it('ne se filtrent pas : la sortie le dit, sous tous les filtres', () => {
    monterUnMelange();

    for (const classe of ['confirmes', 'tout'] as const) {
      const a = lire(classe);
      expect(a.clicsFiltrables).toBe(false);
      expect(a.plateformes).toEqual([{ cle: 'spotify', n: 1 }, { cle: 'tmdb', n: 1 }]);
    }
  });
});

describe('les durées', () => {
  it('disent « pas encore mesuré » sans aucune ligne fin, jamais 0 %', () => {
    monterUnMelange();
    const d = lire('tout').durees;

    expect(d.mesure).toBe(false);
    expect(d.interagi).toBeNull();
    expect(d.rattachees).toBe(0);
  });

  it('répartissent les tranches des fins rattachées à leur visite, et la part « a interagi »', () => {
    monterUnMelange();
    ecrire('audience', J3, [
      v({ visiteur: 'aaaaaaaaaaaa' }),
      v({ visiteur: 'bbbbbbbbbbbb', chemin: '/un-bon-moment/livres' }),
      signal({ visiteur: 'aaaaaaaaaaaa' }),
      fin({ visiteur: 'aaaaaaaaaaaa', tranche: '1-5min', interagi: true }),
      fin({ visiteur: 'bbbbbbbbbbbb', chemin: '/un-bon-moment/livres', tranche: 'moins-10s', interagi: false }),
    ]);

    const tout = lire('tout').durees;
    expect(tout.mesure).toBe(true);
    expect(tout.rattachees).toBe(2);
    expect(tout.tranches).toEqual([
      { cle: 'moins-10s', n: 1 },
      { cle: '10s-1min', n: 0 },
      { cle: '1-5min', n: 1 },
      { cle: 'plus-5min', n: 0 },
    ]);
    expect(tout.interagi).toEqual({ oui: 1, total: 2, pct: 50 });

    const confirmes = lire('confirmes').durees;
    expect(confirmes.rattachees).toBe(1);
    expect(confirmes.interagi).toEqual({ oui: 1, total: 1, pct: 100 });
  });

  it('ignore une fin sans visite correspondante, d\'un robot ou d\'une autre page', () => {
    ecrire('audience', J3, [
      v({ visiteur: 'aaaaaaaaaaaa' }),
      v({ visiteur: 'rrrrrrrrrrrr', robot: true }),
      fin({ visiteur: 'zzzzzzzzzzzz' }),
      fin({ visiteur: 'rrrrrrrrrrrr' }),
      fin({ visiteur: 'aaaaaaaaaaaa', chemin: '/un-bon-moment/autre' }),
      fin({ visiteur: null }),
    ]);
    const d = lire('tout').durees;

    // Des fins existent, mais aucune ne s'attache : pas « mesuré » (F22), et pas « pas encore mesuré ».
    expect(d.mesure).toBe(false);
    expect(d.etat).toBe('non-rattachable');
    expect(d.rattachees).toBe(0);
    expect(d.interagi).toBeNull();
  });

  it('distingue « pas encore mesuré » (aucune fin), « non rattachable » (fins sans visite) et « mesuré »', () => {
    ecrire('audience', J3, [v()]);
    expect(lire('tout').durees).toMatchObject({ etat: 'pas-mesure', mesure: false });

    // Des fins sans empreinte (pas de sel) : jamais « mesuré » avec quatre tranches à 0.
    ecrire('audience', J3, [v(), fin({ visiteur: null }), fin({ visiteur: null })]);
    expect(lire('tout').durees).toMatchObject({ etat: 'non-rattachable', mesure: false, rattachees: 0 });

    ecrire('audience', J3, [v(), fin()]);
    expect(lire('tout').durees).toMatchObject({ etat: 'mesure', mesure: true, rattachees: 1 });
  });

  it('ne rattache qu\'une fin par visite : trente fins pour une visite n\'en comptent qu\'une, la première', () => {
    ecrire('audience', J3, [
      v(),
      ...Array.from({ length: 30 }, (_, i) =>
        fin({ tranche: i === 0 ? 'moins-10s' : 'plus-5min', interagi: i === 0 }),
      ),
    ]);
    const d = lire('tout').durees;

    expect(d.rattachees).toBe(1);
    expect(d.tranches.find((t) => t.cle === 'moins-10s')!.n).toBe(1);
    expect(d.tranches.find((t) => t.cle === 'plus-5min')!.n).toBe(0);
    expect(d.interagi).toEqual({ oui: 1, total: 1, pct: 100 });
  });

  it('n\'attache une fin qu\'à une heure près de la visite', () => {
    ecrire('audience', J3, [
      v({ ts: '2026-08-25T10:00:00.000Z' }),
      fin({ ts: '2026-08-25T11:00:00.000Z' }), // pile une heure : retenue
    ]);
    expect(lire('tout').durees.rattachees).toBe(1);

    ecrire('audience', J3, [
      v({ ts: '2026-08-25T10:00:00.000Z' }),
      fin({ ts: '2026-08-25T11:00:00.001Z' }), // un peu plus d'une heure : ignorée
      fin({ ts: '2026-08-25T20:00:00.000Z' }),
    ]);
    const d = lire('tout').durees;
    expect(d.rattachees).toBe(0);
    expect(d.etat).toBe('non-rattachable');
  });

  it('rattache une fin à une page préchargée puis affichée, sans la compter comme visite', () => {
    ecrire('audience', J3, [
      v({ chemin: '/un-bon-moment/films', prechargement: true }),
      v({ chemin: '/un-bon-moment/series', prechargement: true, statut: 404 }),
      fin({ chemin: '/un-bon-moment/films' }),
      fin({ chemin: '/un-bon-moment/series' }),
    ]);
    const a = lire('tout');

    expect(a.pagesVues).toBe(0);
    expect(a.durees.rattachees).toBe(1); // le préchargement en erreur n'accueille aucune fin
  });

  it('est rattaché aussi sous « confirmés » quand la page préchargée est celle du signal', () => {
    monterUnMelange();
    ecrire('audience', J3, [
      v({ visiteur: 'aaaaaaaaaaaa', prechargement: true }),
      signal({ visiteur: 'aaaaaaaaaaaa' }),
      fin({ visiteur: 'aaaaaaaaaaaa' }),
    ]);

    expect(lire('confirmes').durees.rattachees).toBe(1);
  });

  it('rattache une fin au chemin même avec une barre finale', () => {
    ecrire('audience', J3, [
      v({ visiteur: 'aaaaaaaaaaaa', chemin: '/un-bon-moment/films/' }),
      fin({ visiteur: 'aaaaaaaaaaaa', chemin: '/un-bon-moment/films' }),
    ]);

    expect(lire('tout').durees.rattachees).toBe(1);
  });

  it('ne compte jamais une ligne fin comme page vue', () => {
    ecrire('audience', J3, [v(), fin()]);

    expect(lire('tout').pagesVues).toBe(1);
  });

  it('ignore une tranche inconnue', () => {
    ecrire('audience', J3, [v(), fin({ tranche: 'une-heure' })]);
    const d = lire('tout').durees;

    expect(d.rattachees).toBe(0);
  });
});

describe('les listes coupées disent leur total (F23)', () => {
  it('langues, pays, 404 et plateformes : coupés par compte décroissant, avec le nombre total', () => {
    const langues = Array.from({ length: 10 }, (_, i) => `l${i}`);
    const lignes = [
      // Plus une langue est tardive dans la liste, plus elle est vue : l'ordre voulu est le compte, pas l'ordre d'arrivée.
      ...langues.flatMap((l, i) =>
        Array.from({ length: i + 1 }, (_, k) =>
          v({ langue: l, pays: `P${i}`, visiteur: `${l}${k}`.padEnd(12, 'x') }),
        ),
      ),
      ...Array.from({ length: 14 }, (_, i) =>
        v({ chemin: `/introuvable-${i}`, statut: 404, visiteur: `n${i}`.padEnd(12, 'x') }),
      ),
    ];
    ecrire('audience', J3, lignes);
    ecrire('clicks', J3, Array.from({ length: 12 }, (_, i) => clic({ category: `plateforme-${i}` })));

    const a = lire('tout');

    expect(a.langues).toHaveLength(8);
    expect(a.languesDistinctes).toBe(10);
    expect(a.langues[0]).toEqual({ cle: 'l9', n: 10 });
    expect(a.langues.map((x) => x.n)).toEqual([...a.langues.map((x) => x.n)].sort((x, y) => y - x));
    expect(a.paysConnus).toHaveLength(10);
    expect(a.paysDistincts).toBe(10);
    expect(a.erreurs404).toHaveLength(12);
    expect(a.erreurs404Distinctes).toBe(14);
    expect(a.plateformes).toHaveLength(10);
    expect(a.plateformesDistinctes).toBe(12);
  });

  it('pays : au-delà de douze, coupe à douze et donne le total', () => {
    ecrire(
      'audience',
      J3,
      Array.from({ length: 15 }, (_, i) => v({ pays: `P${String(i).padStart(2, '0')}`, visiteur: `p${i}`.padEnd(12, 'x') })),
    );
    const a = lire('tout');

    expect(a.paysConnus).toHaveLength(12);
    expect(a.paysDistincts).toBe(15);
    expect(a.paysAutres).toBe(3);
  });
});

describe('les parts des barres retombent sur le total', () => {
  it('provenances : les douze premières, « autres » et « adresse tapée » font toutes les pages vues ; nos domaines sont internes', () => {
    ecrire('audience', J3, [
      // Quatorze provenances extérieures : la 13e et la 14e tombent dans « autres ».
      ...Array.from({ length: 14 }, (_, i) => v({ provenance: `site-${String(i).padStart(2, '0')}.test`, visiteur: `s${i}`.padEnd(12, 'x') })),
      v({ provenance: 'site-00.test', visiteur: 'zzzzzzzzzzzz' }),
      // Sans provenance, puis nos deux domaines : tous dans « adresse tapée ou lien direct ».
      v({ provenance: null, visiteur: 'n1xxxxxxxxxx' }),
      v({ provenance: 'unebonnere.co', visiteur: 'n2xxxxxxxxxx' }),
      v({ provenance: 'www.unebonnereco.fr', visiteur: 'n3xxxxxxxxxx' }),
    ]);
    const a = lire('tout');

    expect(a.provenances).toHaveLength(12);
    expect(a.provenancesDistinctes).toBe(14);
    expect(a.provenances.some((p) => p.cle.includes('unebonnere'))).toBe(false);
    expect(a.provenancesAutres).toBe(2);
    expect(a.sansProvenance).toBe(3);
    const parts = a.provenances.reduce((n, p) => n + p.n, 0) + a.provenancesAutres + a.sansProvenance;
    expect(parts).toBe(a.arrivees);
    expect(a.arrivees).toBe(18); // un visiteur par ligne, donc autant d'arrivées que de pages vues
  });

  it('la provenance compte les arrivées : la navigation interne d’un visiteur ne devient pas « adresse tapée »', () => {
    ecrire('audience', J3, [
      // Marie arrive de Google, puis navigue sur le site (provenance null, ou un de nos domaines) : une seule arrivée.
      v({ ts: '2026-08-25T10:00:00.000Z', provenance: 'www.google.com', visiteur: 'marie0000000' }),
      v({ ts: '2026-08-25T10:01:00.000Z', provenance: null, visiteur: 'marie0000000', chemin: '/un-bon-moment/series' }),
      v({ ts: '2026-08-25T10:02:00.000Z', provenance: 'unebonnere.co', visiteur: 'marie0000000', chemin: '/un-bon-moment/livres' }),
      // Paul tape l'adresse : la première page n'a pas de provenance, la suivante en a une (écrite dans le désordre du fichier).
      v({ ts: '2026-08-25T11:05:00.000Z', provenance: 'www.instagram.com', visiteur: 'paul00000000', chemin: '/un-bon-moment/series' }),
      v({ ts: '2026-08-25T11:00:00.000Z', provenance: null, visiteur: 'paul00000000' }),
    ]);
    const a = lire('tout');

    expect(a.pagesVues).toBe(5);
    expect(a.arrivees).toBe(2);
    expect(a.provenances).toEqual([{ cle: 'www.google.com', n: 1 }]);
    expect(a.sansProvenance).toBe(1);
    expect(a.provenancesAutres).toBe(0);
  });

  it('sans visite, « autres » et « adresse tapée » valent 0 et le total des 404 aussi', () => {
    const a = lire('tout');

    expect(a.provenancesAutres).toBe(0);
    expect(a.sansProvenance).toBe(0);
    expect(a.paysAutres).toBe(0);
    expect(a.erreurs404Total).toBe(0);
  });

  it('404 : le total est la somme de toute la liste, pas des douze premières, sondes exclues', () => {
    ecrire('audience', J3, [
      ...Array.from({ length: 14 }, (_, i) => v({ chemin: `/introuvable-${i}`, statut: 404, visiteur: `n${i}`.padEnd(12, 'x') })),
      v({ chemin: '/introuvable-0', statut: 404, visiteur: 'mmmmmmmmmmmm' }),
      v({ chemin: '/.env', statut: 404, robot: true, visiteur: 'rrrrrrrrrrrr' }),
    ]);
    const a = lire('tout');

    expect(a.erreurs404).toHaveLength(12);
    expect(a.erreurs404Total).toBe(15);
    expect(a.sondes).toBe(1);
  });
});

describe('les visiteurs jour par jour', () => {
  const sept = (classe: 'confirmes' | 'tout' | 'avec-robots' = 'tout') =>
    agregerVisite({ racine, sourceId: SOURCE, nbJours: 7, aujourdhui: AUJOURDHUI, classe });

  it('parcourt les sept jours de la fenêtre : un jour sans fichier au début ou à la fin est « inconnu », jamais absent', () => {
    ecrire('audience', J2, [v({ ts: '2026-08-24T10:00:00.000Z', visiteur: 'eeeeeeeeeeee' })]);
    const a = sept();

    expect(a.jours.map((j) => j.jour)).toEqual([
      '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23', J2, J3,
    ]);
    expect(a.jours.map((j) => j.visiteurs)).toEqual([null, null, null, null, null, 1, null]);
  });

  it('un jour qui n’a qu’un fichier de clics est « inconnu » en visiteurs, jamais 0', () => {
    ecrire('audience', J1, [v({ ts: '2026-08-23T10:00:00.000Z' })]);
    ecrire('clicks', J2, [clic({ ts: '2026-08-24T10:00:00.000Z' })]);
    const a = sept();

    expect(a.jours.find((j) => j.jour === J1)!.visiteurs).toBe(1);
    expect(a.jours.find((j) => j.jour === J2)!.visiteurs).toBeNull();
    expect(a.plateformes).toHaveLength(1); // le clic, lui, est bien compté
  });

  it('un fichier de visites lu compte 0 quand il n’a personne ; avant la bascule, les confirmés restent « inconnu »', () => {
    ecrire('audience', J3, [v({ robot: true, visiteur: 'gggggggggggg' })]);

    expect(sept('confirmes').jours.at(-1)!.visiteurs).toBeNull();
    expect(sept('tout').jours.at(-1)!.visiteurs).toBe(0);
  });

  it('sans aucun fichier, les sept jours sont tous « inconnu »', () => {
    const a = sept();

    expect(a.jours).toHaveLength(7);
    expect(a.jours.every((j) => j.visiteurs === null)).toBe(true);
  });
});

describe('les tranches', () => {
  it('sont les mêmes que celles que le serveur accepte', () => {
    ecrire('audience', J3, [v(), fin()]);

    expect(lire('tout').durees.tranches.map((t) => t.cle)).toEqual(TRANCHES);
  });
});
