/**
 * Tests de rendu de l'onglet Général de `/bord` (conteneur Astro, `Recap.astro` seul, BV-3, T7) : sur le
 * résumé témoin, sur un résumé absent, illisible ou d'une version inconnue, avec chaque bloc à `null`
 * (« inconnu », F22), avec des listes coupées (F23), et la garde contre l'injection (texte échappé, aucun
 * texte du résumé dans un `href`). La partie Coulisses (onglet seul) est dans `test_onglet_coulisses` (T10), l'en-tête et la barre (état du résumé,
 * pastille) avec la page en T12.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CLE, hrefs, rendre, temoin, texte } from './_rendu';

/** Les blocs de l'onglet Général, du premier au sixième. */
const blocs = (html: string) => html.split('<a class="recap').slice(1);

describe('Général sur le témoin', () => {
  it('montre six blocs, chacun un lien vers son onglet avec la clé', async () => {
    const html = await rendre(temoin());
    const liens = [...html.matchAll(/<a class="recap[^"]*" href="([^"]+)"/g)].map((m) => m[1]);
    expect(liens).toEqual(
      ['audience', 'a-faire', 'episode', 'episode', 'coulisses', 'coulisses'].map((o) => `/bord/${o}?cle=${CLE}`),
    );
    expect(blocs(html)).toHaveLength(6);
  });

  it('dit le chiffre clé et les lignes de chaque bloc', async () => {
    const t = texte(await rendre(temoin()));
    // À faire : 5 lignes de la chaîne, 0 signalement en attente (aucun dossier lu : zéro lu, pas inconnu)
    expect(t).toMatch(/5 choses attendent ton geste(?! \(au moins\))/);
    expect(t).toContain('aucun en attente');
    // Épisode : le code de l'épisode, la dernière étape faite, les réseaux
    expect(t).toContain('S6-E12 Extrait');
    expect(t).toContain('2 sur 5 · Commentaire YouTube à faire');
    expect(t).toContain('Étapes en échec 1');
    // Sorties : le jour en français, les fiches non vérifiées (1 échec + 0 illisible)
    expect(t).toContain('Un film qui sort bientôt mer. 9 déc.');
    expect(t).toMatch(/Fiches non vérifiées 1/);
    // Coulisses
    expect(t).toContain('Tout va bien');
    expect(t).toContain('3,14 $ · 120 appels (dont 2 sans prix connu)');
    // Graphies : le total, la plus vue, et ce qui reste (F23)
    expect(t).toMatch(/42 au total/);
    expect(t).toContain('Exemple Faux → Exemple Juste vue 7 fois');
    expect(t).toContain('+ 41 autres');
  });

  it('les réseaux sont ceux de l’épisode de la semaine (même guid), pas ceux de la première ligne', async () => {
    const r = temoin();
    r.reseaux.episodes.reverse(); // l'épisode de la semaine passe en seconde position
    expect(texte(await rendre(r))).toContain('2 sur 5 · Commentaire YouTube à faire');
  });

  it('une liste de réseaux lue et vide (ou sans cet épisode) se dit « aucun suivi », pas « inconnu »', async () => {
    const r = temoin();
    r.reseaux.episodes = [];
    const t = texte(await rendre(r));
    expect(t).toContain('Réseaux aucun suivi pour cet épisode');
    expect(t).not.toMatch(/Réseaux inconnu/);
    const autre = temoin();
    autre.reseaux.episodes = autre.reseaux.episodes.slice(1); // reste l'épisode précédent seulement
    expect(texte(await rendre(autre))).toContain('Réseaux aucun suivi pour cet épisode');
    const nul = temoin();
    nul.reseaux = null;
    expect(texte(await rendre(nul))).toMatch(/Réseaux inconnu/);
  });

  it('dit « pas encore mesuré » pour l’audience tant qu’aucun signal n’est arrivé, jamais 0', async () => {
    const [audience] = blocs(await rendre(temoin()));
    expect(texte(audience)).toContain('pas encore mesuré');
    expect(texte(audience)).not.toMatch(/\b0 visiteurs/);
  });

  it('compte les signalements en attente que le site lit lui-même', async () => {
    const id = 'rep-11111111-4a5b-4c6d-8e7f-0123456789ab'; // la forme `rep-<uuid>` : `listReports` saute les autres
    const rapport = JSON.stringify({ id, sourceId: 'un-bon-moment', recoId: 'r', category: 'autre', status: 'pending', submittedAt: '2026-12-01T10:00:00.000Z' });
    const t = texte(await rendre(temoin(), 'general', { [`tools/output/reports/un-bon-moment/${id}.json`]: rapport }));
    expect(t).toMatch(/6 choses attendent ton geste/);
    expect(t).toContain('1 en attente');
  });

  it('dit « inconnu » et « au moins » quand un signalement est illisible, sans dire « aucun »', async () => {
    const t = texte(await rendre(temoin(), 'general', { 'tools/output/reports/un-bon-moment/rep-1.json': '{ cassé' }));
    expect(t).toMatch(/5 choses attendent ton geste \(au moins\)/);
    expect(t).toMatch(/Signalements inconnu/);
    expect(t).not.toContain('aucun en attente');
  });

  it('dit combien de lignes d’« À faire » sont coupées (F23)', async () => {
    const r = temoin();
    r.afaire.total = 30;
    const t = texte(await rendre(r));
    expect(t).toContain('+ 27 autres lignes'); // 5 lignes, 3 montrées, 25 non envoyées
    expect(t).toMatch(/5 choses attendent ton geste \(au moins\)/);
  });

  it('une ligne de la chaîne « inconnu » retirée du compte : « au moins », et « inconnu » quand rien d’autre n’est compté', async () => {
    const r = temoin();
    r.afaire.liste[0].inconnu = true;
    expect(texte(await rendre(r))).toMatch(/4 choses attendent ton geste \(au moins\)/);
    r.afaire = { liste: [r.afaire.liste[0]], total: 1 };
    const html = await rendre(r);
    expect(blocs(html)[1]).toContain('class="gros inconnu">inconnu<');
    expect(texte(html)).not.toContain('rien n’attend ton geste');
  });
});

describe('Général : le résumé manque ou ne dit pas tout', () => {
  const inconnus = (html: string) => (html.match(/class="gros inconnu"/g) ?? []).length;

  it.each([
    ['absent', null],
    ['illisible', '{ cassé'],
    ['d’une version inconnue', { ...temoin(), version: 99 }],
  ])('un résumé %s : chaque bloc de la chaîne dit « inconnu », aucun ne dit « tout va bien »', async (_nom, resume) => {
    const html = await rendre(resume);
    const t = texte(html);
    expect(t).not.toContain('Tout va bien');
    expect(t).not.toMatch(/choses? attendent? ton geste/);
    // le bloc « À faire » dit « inconnu », pas un grand « 0 »
    expect(blocs(html)[1]).toContain('class="gros inconnu">inconnu<');
    expect(t).not.toContain('rien de lu, une source est inconnue');
    // Épisode, sorties, graphies, marche et lignes de la chaîne : tous inconnus
    expect(inconnus(html)).toBeGreaterThanOrEqual(4);
    expect(t).toContain('Inconnu');
  });

  it('chaque bloc à null se dit inconnu, jamais zéro ni aucun', async () => {
    const r = temoin();
    Object.assign(r, { passages: null, episode: null, reseaux: null, afaire: null, sorties: null, systeme: null, graphies: null, envoi: null });
    const t = texte(await rendre(r));
    expect(t).not.toContain('Tout va bien');
    expect(t).toMatch(/Lignes de la chaîne inconnu/);
    expect(t).toMatch(/Dernier passage inconnu/);
    expect(t).toMatch(/Contrôles et déploiement inconnu/);
    expect(t).toMatch(/Coût des modèles, 7 jours inconnu/);
    expect(t).toMatch(/Sorties à venir inconnu/);
    expect(t).toMatch(/Graphies apprises inconnu/);
    expect(t).toMatch(/Épisode de la semaine inconnu/);
    expect(t).not.toMatch(/Aucune sortie/);
  });

  it('dit « aucune sortie » seulement quand la liste est lue et vide', async () => {
    const r = temoin();
    Object.assign(r.sorties, { liste: [], total: 0, echecs: 0, illisibles: 0 });
    const t = texte(await rendre(r));
    expect(t).toContain('Aucune sortie dans la fenêtre');
    expect(t).toMatch(/Fiches non vérifiées 0/);
    r.sorties.echecs = null;
    expect(texte(await rendre(r))).toMatch(/Fiches non vérifiées inconnu/);
  });

  it('un déploiement annulé, sauté ou neutre n’est pas un échec : dit pour ce qu’il est, sans « à regarder »', async () => {
    for (const [conclusion, dit] of [['cancelled', 'annulé'], ['skipped', 'sauté'], ['neutral', 'neutre']]) {
      const r = temoin();
      r.systeme.github.deploiement.conclusion = conclusion;
      const general = texte(await rendre(r));
      expect(general).toContain(`– déploiement : ${dit}`);
      expect(general).not.toContain('À regarder');
      expect(general).not.toContain('Tout va bien');
      expect(general).not.toContain('✕ échec');
    }
  });

  it('un dernier passage en échec ou un envoi refusé se dit « à regarder » dans Coulisses', async () => {
    const r = temoin();
    r.passages.liste[0] = { ...r.passages.liste[0], echecs: ['liens', 'rapprocher'] };
    expect(texte(await rendre(r))).toContain('À regarder');
    const refuse = temoin();
    refuse.envoi = { etat: 'refuse', quand: '2026-12-04T10:30:00+00:00', raison: 'format refusé' };
    expect(texte(await rendre(refuse))).toContain('À regarder');
  });
});

describe('ce que le texte du résumé ne peut pas faire', () => {
  const piege = '<img src=x onerror=alert(1)>';

  it('est échappé : aucune balise ne sort d’un titre, d’une graphie ou d’une ligne de la chaîne', async () => {
    const r = temoin();
    r.graphies.plusVues[0] = { fausse: piege, juste: '<b>juste</b>', vu: 1 };
    r.afaire.liste[0].texte = piege;
    r.sorties.liste[0].titre = piege;
    const html = await rendre(r);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>juste</b>');
    expect(html).toContain('&lt;');
  });

  it('ne met aucun texte du résumé dans un href : seuls les onglets et la clé y sont', async () => {
    const r = temoin();
    r.systeme.github.ci.adresse = 'https://exemple.test/ci';
    r.afaire.liste[1].href = 'https://exemple.test/pr';
    const html = await rendre(r);
    expect(hrefs(html)).toHaveLength(6);
    for (const h of hrefs(html)) expect(h).toMatch(new RegExp(`^/bord(/[a-z-]+)?\\?cle=${CLE}$`));
    expect(html).not.toContain('exemple.test');
  });

  it('ne contient ni script ni set:html', async () => {
    const html = await rendre(temoin());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onclick|onerror|javascript:/i);
    expect(readFileSync('src/components/bord/Recap.astro', 'utf8')).not.toContain('set:html');
  });
});
