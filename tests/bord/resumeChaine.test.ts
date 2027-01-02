/**
 * Le résumé que la chaîne envoie, relu par le site (BV-4a, T9, plan § 2 « Les preuves », 2 ; F1, F13).
 *
 * `tests/fixtures/bord/resume-chaine.json` est écrit par le vrai `tools/bord_resume.py` (`tests/test_bord_resume.py`,
 * sur des données d'essai : guid sale écarté, emoji, montant, GitHub inconnu, passage en cours). Ce test le passe à
 * `validerResume`, le même contrôle que le site applique à la réception : un champ ajouté au site, ou une clé
 * renommée par la chaîne, le fait rougir ici avant d'être refusé en production par un 400.
 * Le témoin `resume-exemple.json` (BV-2) reste inchangé : il ne dit pas ce que la chaîne écrit.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validerResume } from '../../src/lib/bord/resume-recu.mjs';

const FIXTURE = new URL('../fixtures/bord/resume-chaine.json', import.meta.url);
const lire = (): Record<string, unknown> => JSON.parse(readFileSync(FIXTURE, 'utf8'));
const FIXTURE_CLICS = new URL('../fixtures/bord/resume-chaine-clics.json', import.meta.url);
const FIXTURE_RESEAUX = new URL('../fixtures/bord/resume-chaine-reseaux.json', import.meta.url);

describe('BV-4a, T9 : le résumé écrit par la chaîne est celui que le site accepte', () => {
  it('validerResume accepte resume-chaine.json', () => {
    const verdict = validerResume(lire());
    expect(verdict.ok, verdict.ok ? '' : verdict.raison).toBe(true);
  });

  it('la fixture porte ce que la chaîne remplit et laisse à null ce que BV-4b remplira (Q-B4a-5, option A)', () => {
    const r = lire() as Record<string, any>;
    expect([r.reseaux, r.sorties, r.actions]).toEqual([null, null, null]);
    for (const bloc of ['passages', 'episode', 'afaire', 'liensMorts', 'systeme', 'graphies', 'titres']) {
      expect(r[bloc], bloc).toBeDefined();
      expect(r[bloc], bloc).not.toBeNull();
    }
    for (const lien of r.liensMorts.liste) expect(lien.retirable).toBe(false);
    expect(r.systeme.github.etat).toBe('inconnu');
  });

  it('une clé renommée par la chaîne est refusée par le site', () => {
    const r = lire() as Record<string, any>;
    r.passage = r.passages;
    delete r.passages;
    expect(validerResume(r).ok).toBe(false);
  });
});

describe('BV-4b-1, T3 : le résumé de la chaîne, interrupteur des clics allumé', () => {
  // `resume-chaine-clics.json` : écrit par `tests/test_bord_resume.py` (un rapport « refusée », un état « en attente de publication »).
  const lireClics = (): Record<string, any> => JSON.parse(readFileSync(FIXTURE_CLICS, 'utf8'));

  it('validerResume accepte le bloc actions écrit par la chaîne', () => {
    const verdict = validerResume(lireClics());
    expect(verdict.ok, verdict.ok ? '' : verdict.raison).toBe(true);
  });

  it('les rapports viennent avant les états dérivés, et pr vaut null', () => {
    const { actions } = lireClics();
    expect(actions.total).toBe(2);
    expect(actions.liste.map((a: { etat: string }) => a.etat)).toEqual(['refusee', 'en-attente-publication']);
    for (const a of actions.liste) expect(a.pr).toBeNull();
  });

  it('un état de rapport inconnu du site est refusé', () => {
    const r = lireClics();
    r.actions.liste[0].etat = 'inventee';
    expect(validerResume(r).ok).toBe(false);
  });
});

describe('BV-4b-1, T5 : le bloc reseaux écrit par la chaîne est celui que le site accepte', () => {
  // `resume-chaine-reseaux.json` : écrit par `tests/test_bord_resume.py` (un épisode à faire avec son commentaire, un épisode coché).
  const lireReseaux = (): Record<string, any> => JSON.parse(readFileSync(FIXTURE_RESEAUX, 'utf8'));

  it('validerResume accepte le bloc reseaux', () => {
    const verdict = validerResume(lireReseaux());
    expect(verdict.ok, verdict.ok ? '' : verdict.raison).toBe(true);
  });

  it('le site garde les six réseaux de chaque épisode, liens et dates des posts enregistrés compris', () => {
    const verdict = validerResume(lireReseaux());
    const reseaux = (verdict.ok ? verdict.resume.reseaux : null) as any;
    expect(reseaux.episodes.map((e: { guid: string }) => e.guid)).toEqual(['yt-ep12', 'yt-ep11']);
    const [recent, ancien] = reseaux.episodes;
    const rien = { etat: 'pas-enregistre', lien: null, date: null };
    const fait = { etat: 'fait', lien: null, date: '2026-12-11T00:00:00+00:00' };
    expect(recent.instagram).toEqual({ ...fait, lien: 'https://www.instagram.com/unebonnere.co/p/abc/' });
    expect([recent.threads, recent.spotify, recent.deezer, recent.senscritique]).toEqual([rien, fait, fait, rien]);
    expect(ancien.threads).toEqual({ etat: 'fait', lien: 'https://www.threads.com/@unebonnere.co/post/abc', date: null });
    expect(ancien.senscritique).toEqual({ etat: 'fait', lien: null, date: null });
    expect([ancien.instagram, ancien.spotify, ancien.deezer]).toEqual([rien, rien, rien]);
    expect(reseaux.episodes.map((e: any) => e.youtube.etat)).toEqual(['a-faire', 'fait']);
  });

  it('un état de réseau inconnu du site est refusé', () => {
    const r = lireReseaux();
    r.reseaux.episodes[0].youtube.etat = 'inventé';
    expect(validerResume(r).ok).toBe(false);
  });

  it('un épisode à faire sur YouTube dont le guid est refusé par cibleValide fait refuser tout le résumé', () => {
    const r = lireReseaux();
    r.reseaux.episodes[0].guid = 'x'.repeat(121);
    expect(validerResume(r).ok).toBe(false);
  });

  // BV-4b-1, mutation V03 : le guid de 121 signes est déjà refusé par la forme du champ ; un caractère de contrôle ne l'est que par `cibleValide`.
  it('un guid à caractère de contrôle, épisode à faire, est refusé ; le même guid pour un épisode déjà fait est accepté', () => {
    const r = lireReseaux();
    r.reseaux.episodes[0].guid = 'yt-ep\u0007';
    expect(r.reseaux.episodes[0].youtube.etat).toBe('a-faire');
    expect(validerResume(r)).toEqual({ ok: false, raison: 'resume.reseaux.episodes[0].guid : identifiant refusé par le clic' });
    r.reseaux.episodes[0].youtube.etat = 'fait';
    r.reseaux.episodes[0].youtube.date = '2026-12-09T08:00:00+00:00';
    expect(validerResume(r).ok).toBe(true);
  });

  // BV-4b-1, mutation V06 : « inventé » (avec accent) n'était pas l'état que la mutation ajoutait ; chaque réseau refuse tout état hors des trois.
  it.each(['youtube', 'instagram', 'threads', 'spotify', 'deezer', 'senscritique'])('l\'état « inventee » du réseau %s est refusé', (reseau) => {
    const r = lireReseaux();
    r.reseaux.episodes[0][reseau].etat = 'inventee';
    expect(validerResume(r).ok).toBe(false);
  });
});

describe('BV-4b-2, T2 : le bloc sorties écrit par la chaîne est celui que le site accepte', () => {
  // `resume-chaine-sorties.json` : écrit par `tests/test_bord_sorties.py` (le vrai `sorties_tmdb`, puis le vrai `construire`).
  const lireSorties = (): Record<string, any> => JSON.parse(readFileSync(new URL('../fixtures/bord/resume-chaine-sorties.json', import.meta.url), 'utf8'));

  it('validerResume accepte le bloc sorties', () => {
    const verdict = validerResume(lireSorties());
    expect(verdict.ok, verdict.ok ? '' : verdict.raison).toBe(true);
  });

  it('les à venir passent avant les passées, avec jours et relancee', () => {
    const { sorties } = lireSorties();
    expect(sorties.liste.map((s: { id: string }) => s.id)).toEqual(['ubm-0100', 'ubm-0102', 'ubm-0101', 'ubm-0103']);
    expect(sorties.liste.map((s: { jours: number }) => s.jours)).toEqual([5, 10, 20, -3]);
    expect(sorties.liste.map((s: { relancee: boolean }) => s.relancee)).toEqual([false, false, true, false]);
    expect([sorties.total, sorties.interroges, sorties.echecs, sorties.illisibles]).toEqual([4, 4, 1, 1]);
  });

  it('une clé renommée, une date de forme voisine ou un total trop petit sont refusés par le site', () => {
    const renomme = lireSorties();
    renomme.sorties.liste[0].jour = renomme.sorties.liste[0].jours;
    delete renomme.sorties.liste[0].jours;
    expect(validerResume(renomme).ok).toBe(false);
    const voisine = lireSorties();
    voisine.sorties.liste[0].date = '20261213';
    expect(validerResume(voisine).ok).toBe(false);
    const petit = lireSorties();
    petit.sorties.total = 3;
    expect(validerResume(petit).ok).toBe(false);
  });
});

describe('BV-4b-2, revue du tour 1, constat 4 : un fichier de sorties qui n\'a pas été renouvelé dit « inconnu », jamais « 0 non vérifiée »', () => {
  // `resume-chaine-sorties-ancien.json` : le vrai producteur a passé il y a dix jours (`tests/test_bord_sorties.py`, F1).
  const lireAncien = (): Record<string, any> => JSON.parse(readFileSync(new URL('../fixtures/bord/resume-chaine-sorties-ancien.json', import.meta.url), 'utf8'));

  it('validerResume accepte les comptes nuls et la liste reste', () => {
    const verdict = validerResume(lireAncien());
    expect(verdict.ok, verdict.ok ? '' : verdict.raison).toBe(true);
    const { sorties } = lireAncien();
    expect([sorties.interroges, sorties.echecs]).toEqual([null, null]);
    expect(sorties.liste.length).toBe(4);
  });

  it('la liste « à faire » dit « sorties : inconnu » et le rappel du dimanche la lira comme telle', () => {
    const lignes = lireAncien().afaire.liste.filter((e: { bloc: string }) => e.bloc === 'sorties');
    expect(lignes.map((e: { texte: string; inconnu: boolean }) => [e.texte, e.inconnu])).toEqual([['sorties : inconnu', true]]);
  });
});

describe('BV-4b-1, T3 : un lien mort dont l\'adresse que le clic refuse perd son bouton, sans refuser le résumé', () => {
  // Mutation V04 : le témoin du site (resume-exemple.json) porte un lien mort retirable ; on lui met une adresse en `ftp:`.
  const EXEMPLE = new URL('../fixtures/bord/resume-exemple.json', import.meta.url);

  it('retirable passe à false pour une adresse refusée, reste true pour une adresse acceptée', () => {
    const r = JSON.parse(readFileSync(EXEMPLE, 'utf8')) as Record<string, any>;
    expect(r.liensMorts.liste[0].retirable).toBe(true);
    const bon = validerResume(r);
    expect(bon.ok && bon.resume.liensMorts.liste[0].retirable).toBe(true);
    r.liensMorts.liste[0].url = 'ftp://exemple.invalid/film/mort';
    const refuse = validerResume(r);
    expect(refuse.ok && refuse.resume.liensMorts.liste[0].retirable).toBe(false);
  });
});
