/**
 * Tests de la section « En cours » de l'onglet « À faire » (décision du 2026-12-02 : après un clic, « la ligne
 * disparaît tout de suite ») : la ligne quitte la liste et les compteurs, « Annuler » tant que la chaîne n'a pas
 * pris le clic, une action refusée revient avec sa raison. BV-3, T8 : les cas A6 à A9, A13 et A14 de la table
 * d'états du § 3 du plan (Q4 A : « inscrit au registre, en attente de publication »). Le composant se rend seul
 * (`_rendu.ts`) ; la pastille de la barre est jouée par `test_onglets`, le compte de Général ici par `rendre`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminActions } from '../../src/lib/bord/actions.mjs';
import { HOTE, appeler, journalMuet, racineTemporaire } from '../server/_bord_aide';
import { CLE, action, fichierActions, hrefs, rendre, temoin, texte } from './_rendu';

const LIEN = 'https://exemple.invalid/film/mort'; // lien mort retirable du témoin
const ACTIONS = 'tools/output/bord-site/actions.json';
const afaire = (resume: unknown, ...actions: unknown[]) => rendre(resume, 'a-faire', { [ACTIONS]: fichierActions(actions) });
/** Ce que dit Général de « À faire » : la règle du compte est la même que celle de l'onglet (`compteur`). */
const general = async (resume: unknown, ...actions: unknown[]) => texte(await rendre(resume, 'general', { [ACTIONS]: fichierActions(actions) }));
const formulaires = (html: string) => html.split('<form').slice(1).map((f) => f.split('</form>')[0]);
const champs = (formulaire: string) =>
  Object.fromEntries([...formulaire.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
/** La partie de la page avant la section repliée : « la liste ». */
const liste = (html: string) => html.split('<details class="encours"')[0];
const enCours = (html: string) => html.split('<details class="encours"')[1] ?? '';

const YOUTUBE = action({}); // demandée, sans remise
const RETRAIT = action({ type: 'retirer-lien', cible: LIEN, id: 'aaaaaaaa11111111' });
/** Le retrait du lien, fait, dont la chaîne dit l'état (`pr-ouverte` pour l'identifiant du témoin). */
const RETRAIT_FAIT = action({ type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: '0123456789abcdef', remise: '2026-12-02T10:30:00.000Z' });

describe('un clic demandé : la ligne quitte la liste et les compteurs (A6)', () => {
  it('le commentaire YouTube sort de la liste et va dans « En cours » (replié), et Général le retire de son compte', async () => {
    expect(await general(temoin())).toContain('5 choses attendent ton geste');
    const html = await afaire(temoin(), YOUTUBE);
    expect(liste(html)).not.toContain('Commentaire YouTube de S6-E12');
    expect(liste(html)).not.toContain('C’est fait</button>');
    expect(enCours(html)).toContain('Commentaire YouTube de S6-E12');
    expect(enCours(html)).toContain('demandé le 2/12 à 11 h 00');
    expect(html).toMatch(/<details class="encours">\s*<summary>En cours : appliqué au prochain passage \(1\)<\/summary>/);
    expect(html).not.toMatch(/<details class="encours" open/);
    expect(await general(temoin(), YOUTUBE)).toContain('4 choses attendent ton geste');
  });

  it('le lien mort sort de la liste des liens morts, et va dans « En cours »', async () => {
    const html = await afaire(temoin(), RETRAIT);
    expect(liste(html)).not.toContain(LIEN);
    expect(enCours(html)).toContain(LIEN);
    expect(liste(html)).toContain('http://exemple.invalid/ancien-lien'); // l'autre lien reste
    expect(await general(temoin(), RETRAIT)).toContain('5 choses attendent ton geste'); // « 3 liens morts » : il en reste deux à traiter
  });

  it('la ligne « N liens morts » ne compte plus quand chaque lien mort est en cours', async () => {
    const r = temoin();
    Object.assign(r.liensMorts, { liste: [r.liensMorts.liste[0]], morts: 1 });
    r.afaire.liste[3].texte = '1 lien mort';
    expect(await general(r)).toContain('5 choses attendent ton geste');
    expect(await general(r, RETRAIT)).toContain('4 choses attendent ton geste');
  });

  it('une ligne « réseaux » qui dit d’autres réseaux que le commentaire YouTube reste dans la liste', async () => {
    const r = temoin();
    r.afaire.liste[2].texte = 'réseaux de S6·E12 : Instagram, Commentaire YouTube';
    const html = await afaire(r, YOUTUBE);
    expect(liste(html)).toContain('Instagram, Commentaire YouTube');
    expect(await general(r, YOUTUBE)).toContain('5 choses attendent ton geste');
  });

  it('sans clic en cours, pas de section « En cours »', async () => {
    expect(await afaire(temoin())).not.toContain('class="encours"');
  });
});

describe('Annuler : seulement tant que la chaîne n’a pas pris le clic (A6, A7)', () => {
  it('une demande sans `remise` propose Annuler, un formulaire accepté par le vrai gestionnaire : la ligne revient', async () => {
    const html = await afaire(temoin(), YOUTUBE);
    const forms = formulaires(enCours(html));
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatch(/^ method="post" action="\/bord\/action" aria-label="[^"]*annuler[^"]*"/);
    const c = champs(forms[0]);
    expect(c).toMatchObject({ cle: CLE, type: 'annuler', id: YOUTUBE.id, onglet: 'a-faire' });

    const racine = racineTemporaire();
    try {
      mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
      writeFileSync(cheminActions(racine), fichierActions([YOUTUBE]));
      const agir = creerAction({ racine, env: { RECO_AUDIENCE_KEY: CLE }, journal: journalMuet() });
      const r = await appeler(agir, { entetes: HOTE, corps: new URLSearchParams(c).toString() });
      expect(r.statut).toBe(303);
      const apres = await afaire(temoin(), ...JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions);
      expect(liste(apres)).toContain('Commentaire YouTube de S6-E12');
      expect(liste(apres)).toContain('C’est fait</button>');
      expect(apres).not.toContain('class="encours"');
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it('une demande déjà remise à la chaîne n’a plus d’Annuler : la page dit « remis à la chaîne » (A7)', async () => {
    const html = await afaire(temoin(), { ...YOUTUBE, remise: '2026-12-02T10:30:00.000Z' });
    expect(enCours(html)).toContain('Commentaire YouTube de S6-E12');
    expect(html).not.toContain('Annuler</button>');
    expect(texte(enCours(html))).toContain('remis à la chaîne le 2/12 à 11 h 30');
    expect(await general(temoin(), { ...YOUTUBE, remise: '2026-12-02T10:30:00.000Z' })).toContain('4 choses attendent ton geste');
  });

  it('résumé absent : une demande non remise garde son Annuler, les autres cas restent dans « En cours » (A13)', async () => {
    const html = await afaire(null, YOUTUBE);
    expect(enCours(html)).toContain('Commentaire YouTube de yt-exemple12345'); // sans résumé, l'épisode n'a pas de code : le guid
    expect(enCours(html)).toContain('demandé le 2/12 à 11 h 00');
    expect(html).toContain('Annuler</button>');
  });
});

describe('une action faite : où en est la chaîne (A8, A9, A14)', () => {
  it('« PR ouverte » : le lien reste dans « En cours » avec sa PR, sans Annuler ni bouton (A8)', async () => {
    const html = await afaire(temoin(), RETRAIT_FAIT);
    expect(liste(html)).not.toContain(LIEN);
    expect(enCours(html)).toContain(LIEN);
    expect(texte(enCours(html))).toContain('PR ouverte');
    expect(hrefs(enCours(html))).toContain('https://github.com/exemple/depot/pull/124');
    expect(html).not.toContain('Annuler</button>');
    expect(html).not.toContain('Supprimer le lien</button>');
  });

  it('Q4 A : « Supprimer le lien » mène à « inscrit au registre, en attente de publication », sans bouton (A9)', async () => {
    const r = temoin();
    Object.assign(r.actions.liste[1], { etat: 'en-attente-publication', pr: null }); // l'identifiant de RETRAIT_FAIT
    const html = await afaire(r, RETRAIT_FAIT);
    expect(liste(html)).not.toContain(LIEN);
    expect(enCours(html)).toContain(LIEN);
    expect(texte(enCours(html))).toContain('inscrit au registre, en attente de publication');
    expect(texte(html)).not.toContain('PR ouverte');
    expect(html).not.toContain('Annuler</button>');
    expect(html).not.toContain('Supprimer le lien</button>');
    expect(await general(r, RETRAIT_FAIT)).toContain('5 choses attendent ton geste'); // « 3 liens morts » dont un seul listé : la ligne de la chaîne reste
  });

  it('résumé absent : une action faite reste « En cours », « état inconnu », sans bouton ni Annuler (A14)', async () => {
    const html = await afaire(null, action({ etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', remise: '2026-12-02T10:30:00.000Z' }));
    expect(texte(enCours(html))).toContain('état inconnu : on attend un résumé de la chaîne');
    expect(html).not.toContain('Annuler</button>');
    expect(html).not.toContain('C’est fait</button>');
  });
});

describe('une action faite dont le résumé ne dit plus la PR ouverte revient dans la liste, avec son bouton (A10)', () => {
  it('PR refermée sans fusion : le lien mort est encore proposé, la ligne et son bouton reviennent, comptés', async () => {
    const html = await afaire(temoin(), action({
      type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: 'bbbbbbbb22222222', remise: '2026-12-02T10:30:00.000Z',
    })); // son id n'est plus dans `actions.liste` du résumé : la PR n'est plus ouverte
    expect(liste(html)).toContain(LIEN);
    expect(formulaires(liste(html)).map(champs).filter((c) => c.type === 'retirer-lien' && c.cible === LIEN)).toHaveLength(1);
    expect(html).not.toContain('class="encours"');
  });

  it('commentaire YouTube fait mais encore à faire au résumé (case décochée) : la ligne et son bouton reviennent', async () => {
    const html = await afaire(temoin(), action({ etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', remise: '2026-12-02T10:30:00.000Z' }));
    expect(liste(html)).toContain('Commentaire YouTube de S6-E12');
    expect(liste(html)).toContain('C’est fait</button>');
    expect(html).not.toContain('class="encours"');
  });

  it('tous les liens morts listés en cours : la liste le dit au lieu de rester vide', async () => {
    const r = temoin();
    Object.assign(r.liensMorts, { liste: [r.liensMorts.liste[0]], morts: 1 });
    r.afaire.liste[3].texte = '1 lien mort';
    const html = await afaire(r, RETRAIT);
    expect(texte(html)).toContain('Tous les liens morts listés sont en cours : voir « En cours » plus bas');
    expect(texte(await afaire(r))).not.toContain('Tous les liens morts listés sont en cours');
  });
});

describe('une action refusée par la chaîne revient dans la liste, avec sa raison (A12)', () => {
  it('échouée : dans la liste (pas dans « En cours »), avec son bouton, comptée', async () => {
    const refusee = action({ etat: 'echouee', raison: 'introuvable', acquittee: '2026-12-02T12:00:00.000Z', remise: '2026-12-02T10:30:00.000Z' });
    const html = await afaire(temoin(), refusee);
    expect(texte(liste(html))).toContain('refusé : introuvable');
    expect(liste(html)).toContain('C’est fait</button>');
    expect(html).not.toContain('class="encours"');
    expect(await general(temoin(), refusee)).toContain('5 choses attendent ton geste');
  });
});
