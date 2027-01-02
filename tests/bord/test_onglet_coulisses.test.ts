/**
 * Tests de rendu de l'onglet Coulisses de `/bord` (conteneur Astro, `OngletCoulisses.astro` seul, BV-3, T10) :
 * sur le résumé témoin, avec un dernier passage en échec, avec un envoi refusé, avec chaque bloc à `null`
 * (« inconnu », F22), avec des listes coupées (F23), et la garde contre l'injection (texte échappé, aucun texte
 * du résumé dans un `href`). Repris de `test_page_general_marche` de la V1 ; les cas « à regarder » du bloc
 * Général sont dans `test_page_general_marche`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { hrefs, rendre, temoin, texte } from './_rendu';

const coulisses = (resume: unknown) => rendre(resume, 'coulisses');

describe('Coulisses sur le témoin', () => {
  it('dit les passages, l’envoi, le système et les graphies', async () => {
    const t = texte(await coulisses(temoin()));
    expect(t).toContain('Dernier passage ✓ réussi · 4/12 à 11 h 04 · 4 min 38 s');
    expect(t).toContain('Dernier passage sans erreur ✓ le même');
    expect(t).toContain('Envoi du résumé ✓ reçu par le site · 4/12 à 9 h 00');
    expect(t).toContain('Contrôles du code ✓ réussi · 4/12 à 10 h 00');
    expect(t).toContain('Dernier déploiement ✓ réussi · 4/12 à 10 h 10');
    expect(t).toContain('Coût des modèles, 7 jours 3,14 $ · 120 appels (dont 2 sans prix connu)');
    expect(t).toContain('Modèle d’extraction modele-exemple · vu au dernier appel');
    expect(t).toContain('Modèle de secours coupé');
    expect(t).toContain('Exemple Faux → Exemple Juste vue 7 fois');
    expect(t).toContain('+ 41 autres');
    expect(t).toContain('1 entrée mal formée ignorée');
  });

  it('dit « rien à traiter » pour un passage qui n’a rien lancé, et « en cours » quand il l’est', async () => {
    const r = temoin();
    r.passages.liste[0].lancees = [];
    r.passages.enCours = '2026-12-04T10:20:00+00:00';
    const t = texte(await coulisses(r));
    expect(t).toContain('✓ réussi · 4/12 à 11 h 04 · rien à traiter');
    expect(t).toContain('En cours depuis 4/12 à 11 h 20');
  });

  it('dit un dernier passage en échec avec ses étapes, et depuis quand tout allait bien', async () => {
    const r = temoin();
    r.passages.liste[0] = { ...r.passages.liste[0], echecs: ['liens', 'rapprocher'] };
    r.passages.dernierSansErreur = { debut: '2026-12-04T08:00:03+00:00', fin: '2026-12-04T08:02:00+00:00' };
    const html = await coulisses(r);
    const t = texte(html);
    expect(t).toContain('✕ échec · 4/12 à 11 h 04');
    expect(t).toContain('Étapes en échec : liens, rapprocher. Tout allait bien jusqu’au 4/12 à 9 h 02.');
    expect(t).toContain('Dernier passage sans erreur ✓ 4/12 à 9 h 02');
    expect(html).toMatch(/class="ko"[^>]*>\s*✕ échec/);
  });

  it('coupe la liste des étapes en échec et dit ce qui reste (F23)', async () => {
    const r = temoin();
    r.passages.liste[0].echecs = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
    expect(texte(await coulisses(r))).toContain('a5 + 2 autres.');
  });

  it.each([
    ['refusé', { etat: 'refuse', quand: '2026-12-04T10:30:00+00:00', raison: 'format refusé' }, '✕ refusé par le site · 4/12 à 11 h 30', 'Raison format refusé'],
    ['en panne', { etat: 'panne', quand: '2026-12-04T10:30:00+00:00', raison: null }, '✕ le site n’a pas répondu', ''],
    ['d’issue inconnue', { etat: 'inconnu', quand: null, raison: null }, 'issue inconnue', ''],
  ])('dit un envoi %s', async (_nom, envoi, attendu, raison) => {
    const r = temoin();
    r.envoi = envoi;
    const t = texte(await coulisses(r));
    expect(t).toContain(attendu);
    if (raison) expect(t).toContain(raison);
  });

  it('dit des contrôles et un déploiement en échec, et GitHub non lu avec sa dernière lecture', async () => {
    const r = temoin();
    r.systeme.github.ci.conclusion = 'failure';
    r.systeme.github.deploiement.conclusion = 'cancelled';
    r.systeme.github.etat = 'panne';
    const t = texte(await coulisses(r));
    expect(t).toContain('Contrôles du code ✕ échec · 4/12 à 10 h 00');
    expect(t).toContain('Dernier déploiement – annulé');
    expect(t).toContain('GitHub n’a pas répondu : les contrôles et déploiements datent de la lecture du 4/12 à 11 h 20.');
  });

  it('un déploiement annulé, sauté ou neutre n’est pas un échec : dit pour ce qu’il est', async () => {
    for (const [conclusion, dit] of [['cancelled', 'annulé'], ['skipped', 'sauté'], ['neutral', 'neutre']]) {
      const r = temoin();
      r.systeme.github.deploiement.conclusion = conclusion;
      const t = texte(await coulisses(r));
      expect(t).toContain(`Dernier déploiement – ${dit}`);
      expect(t).not.toContain('en échec');
      expect(t).not.toContain('✕');
    }
  });

  it('dit inconnu pour chaque bloc à null, et jamais « aucun passage » ni « tout va bien »', async () => {
    const r = temoin();
    Object.assign(r, { passages: null, systeme: null, graphies: null, envoi: null });
    const t = texte(await coulisses(r));
    expect(t).toContain('la chaîne n’a pas pu lire son journal de passages');
    expect(t).toContain('la chaîne ne sait pas ce que le site a répondu');
    expect(t).toContain('la chaîne n’a pas pu lire l’état du code');
    expect(t).toContain('la chaîne n’a pas pu lire les graphies');
    expect(t).not.toMatch(/aucun passage|Tout va bien|Aucune graphie/);
  });

  it('un résumé absent : chaque bloc dit inconnu, aucun ne dit « aucun passage » ni « aucune graphie » (F22)', async () => {
    const t = texte(await coulisses(null));
    expect((t.match(/inconnu : la chaîne/g) ?? []).length).toBe(4);
    expect(t).not.toMatch(/aucun passage|Tout va bien|Aucune graphie/);
  });

  it('dit un contrôle absent « inconnu » et un journal vide sans en faire un passage réussi', async () => {
    const r = temoin();
    r.systeme.github.ci = null;
    r.passages.liste = [];
    r.passages.dernierSansErreur = null;
    const t = texte(await coulisses(r));
    expect(t).toMatch(/Contrôles du code inconnu/);
    expect(t).toContain('Dernier passage aucun passage dans le journal');
    expect(t).toContain('Dernier passage sans erreur aucun dans les derniers passages lus');
  });

  it('dit « Aucune graphie apprise » seulement quand le total lu est zéro', async () => {
    const r = temoin();
    Object.assign(r.graphies, { total: 0, ecartees: 0, plusVues: [] });
    expect(texte(await coulisses(r))).toContain('Aucune graphie apprise');
    const inconnue = temoin();
    inconnue.graphies = null;
    expect(texte(await coulisses(inconnue))).not.toContain('Aucune graphie apprise');
  });

  it('aucun bouton ni formulaire : l’onglet se lit, il ne se clique pas', async () => {
    expect(await coulisses(temoin())).not.toMatch(/<(button|form|input|a)\b/i);
  });
});

describe('Coulisses : ce que le texte du résumé ne peut pas faire', () => {
  const piege = '<img src=x onerror=alert(1)>';

  it('est échappé : aucune balise ne sort d’une graphie ou d’une raison d’envoi', async () => {
    const r = temoin();
    r.graphies.plusVues[0] = { fausse: piege, juste: '<b>juste</b>', vu: 1 };
    r.envoi = { etat: 'refuse', quand: null, raison: piege };
    const html = await coulisses(r);
    expect(texte(html)).toContain(`Raison ${piege}`); // le résumé est accepté et le texte rendu, mais échappé
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>juste</b>');
    expect(html).toContain('&lt;');
  });

  it('ne met aucun texte du résumé dans un href : l’onglet n’a aucun lien', async () => {
    const r = temoin();
    r.systeme.github.ci.adresse = 'https://exemple.test/ci';
    r.afaire.liste[1].href = 'https://exemple.test/pr';
    const html = await coulisses(r);
    expect(hrefs(html)).toEqual([]);
    expect(html).not.toContain('exemple.test');
  });

  it('ne contient ni script ni set:html', async () => {
    const html = await coulisses(temoin());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onclick|onerror|javascript:/i);
    for (const f of ['OngletCoulisses', 'OngletEpisode']) {
      expect(readFileSync(`src/components/bord/${f}.astro`, 'utf8')).not.toMatch(/set:html\s*=/); // la tête dit « aucun set:html »
    }
  });
});
