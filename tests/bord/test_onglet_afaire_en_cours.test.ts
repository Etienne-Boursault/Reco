/**
 * Tests de la section « En cours » de l'onglet « À faire » (décision du
 * 2026-12-02 : après un clic, « la ligne disparaît tout de suite ») : la ligne
 * quitte la liste et les compteurs, « Annuler » tant que la chaîne n'a pas pris
 * le clic, une action refusée revient avec sa raison. Chaque cas a été vu rouge
 * avant le code, puis vert.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminActions } from '../../src/lib/bord/actions.mjs';
import { HOTE, appeler, journalMuet, racineTemporaire } from '../server/_bord_aide';
import { CLE, action, fichierActions, hrefs, poserLaCle, rendre, temoin, texte } from './_rendu';

poserLaCle();

const LIEN = 'https://exemple.invalid/film/mort'; // lien mort retirable du témoin
const ACTIONS = 'tools/output/bord-site/actions.json';
const afaire = (resume: unknown, ...actions: unknown[]) => rendre(resume, 'a-faire', { [ACTIONS]: fichierActions(actions) });
const pastille = (html: string) => /<span class="compte">([^<]*)<\/span>/.exec(html)?.[1] ?? null;
const formulaires = (html: string) => html.split('<form').slice(1).map((f) => f.split('</form>')[0]);
const champs = (formulaire: string) =>
  Object.fromEntries([...formulaire.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
/** La partie de la page avant la section repliée : « la liste ». */
const liste = (html: string) => html.split('<details class="encours"')[0];
const enCours = (html: string) => html.split('<details class="encours"')[1] ?? '';

const YOUTUBE = action({}); // ancien format : sans `remise`
const RETRAIT = action({ type: 'retirer-lien', cible: LIEN, id: 'aaaaaaaa11111111' });

describe('un clic demandé : la ligne quitte la liste et les compteurs', () => {
  it('le commentaire YouTube sort de la liste, va dans « En cours » (replié), et la pastille baisse de 5 à 4', async () => {
    expect(pastille(await afaire(temoin()))).toBe('5');
    const html = await afaire(temoin(), YOUTUBE);
    expect(liste(html)).not.toContain('Commentaire YouTube de S6-E12');
    expect(liste(html)).not.toContain('C’est fait</button>');
    expect(enCours(html)).toContain('Commentaire YouTube de S6-E12');
    expect(enCours(html)).toContain('demandé le 2/12 à 11 h 00');
    expect(html).toMatch(/<details class="encours">\s*<summary>En cours : appliqué au prochain passage \(1\)<\/summary>/);
    expect(html).not.toMatch(/<details class="encours" open/);
    expect(pastille(html)).toBe('4');
  });

  it('le compteur de la pastille, celui de Général et la liste comptent la même chose', async () => {
    const fichiers = { [ACTIONS]: fichierActions([YOUTUBE]) };
    const general = texte(await rendre(temoin(), undefined, fichiers));
    expect(general).toContain('4 choses attendent ton geste');
    expect(pastille(await rendre(temoin(), undefined, fichiers))).toBe('4');
    expect(pastille(await rendre(temoin(), 'coulisses', fichiers))).toBe('4');
  });

  it('le lien mort sort de la liste des liens morts, et va dans « En cours »', async () => {
    const html = await afaire(temoin(), RETRAIT);
    expect(liste(html)).not.toContain(LIEN);
    expect(enCours(html)).toContain(LIEN);
    expect(liste(html)).toContain('http://exemple.invalid/ancien-lien'); // l'autre lien reste
    expect(pastille(html)).toBe('5'); // « 3 liens morts » : il en reste deux à traiter
  });

  it('la ligne « N liens morts » ne compte plus quand chaque lien mort est en cours', async () => {
    const r = temoin();
    Object.assign(r.liensMorts, { liste: [r.liensMorts.liste[0]], morts: 1 });
    r.afaire.liste[3].texte = '1 lien mort';
    expect(pastille(await afaire(r))).toBe('5');
    expect(pastille(await afaire(r, RETRAIT))).toBe('4');
  });

  it('une ligne « réseaux » qui dit d’autres réseaux que le commentaire YouTube reste comptée', async () => {
    const r = temoin();
    r.afaire.liste[2].texte = 'réseaux de S6·E12 : Instagram, Commentaire YouTube';
    const html = await afaire(r, YOUTUBE);
    expect(pastille(html)).toBe('5');
    expect(liste(html)).toContain('Instagram, Commentaire YouTube');
  });

  it('sans clic en cours, pas de section « En cours »', async () => {
    expect(await afaire(temoin())).not.toContain('class="encours"');
  });
});

describe('Annuler : seulement tant que la chaîne n’a pas pris le clic', () => {
  it('une demande sans `remise` (même d’un ancien fichier) propose Annuler, un formulaire accepté par le vrai gestionnaire : la ligne revient', async () => {
    const html = await afaire(temoin(), YOUTUBE);
    const forms = formulaires(enCours(html));
    expect(forms).toHaveLength(1);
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
      expect(pastille(apres)).toBe('5');
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it('une demande déjà remise à la chaîne n’a plus d’Annuler : la page dit qu’elle s’appliquera', async () => {
    const html = await afaire(temoin(), { ...YOUTUBE, remise: '2026-12-02T10:30:00.000Z' });
    expect(enCours(html)).toContain('Commentaire YouTube de S6-E12');
    expect(html).not.toContain('Annuler</button>');
    expect(texte(enCours(html))).toContain('déjà pris par la chaîne : il s’appliquera');
    expect(pastille(html)).toBe('4');
  });

  it('un lien dont la PR est ouverte reste dans « En cours », avec sa PR et sans Annuler', async () => {
    const html = await afaire(temoin(), action({
      type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: '0123456789abcdef', remise: '2026-12-02T10:30:00.000Z',
    }));
    expect(liste(html)).not.toContain(LIEN);
    expect(enCours(html)).toContain(LIEN);
    expect(texte(enCours(html))).toContain('PR ouverte');
    expect(hrefs(enCours(html))).toContain('https://github.com/exemple/depot/pull/124');
    expect(html).not.toContain('Annuler</button>');
    expect(html).not.toContain('Supprimer le lien</button>');
  });
});

describe('une action faite dont le résumé ne dit plus la PR ouverte revient dans la liste, avec son bouton', () => {
  it('PR refermée sans fusion : le lien mort est encore proposé, la ligne et son bouton reviennent, comptés', async () => {
    const html = await afaire(temoin(), action({
      type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: 'bbbbbbbb22222222', remise: '2026-12-02T10:30:00.000Z',
    })); // son id n'est plus dans `actions.liste` du résumé : la PR n'est plus ouverte
    expect(liste(html)).toContain(LIEN);
    expect(formulaires(liste(html)).map(champs).filter((c) => c.type === 'retirer-lien' && c.cible === LIEN)).toHaveLength(1);
    expect(html).not.toContain('class="encours"');
    expect(pastille(html)).toBe('5');
  });

  it('commentaire YouTube fait mais encore à faire au résumé (case décochée) : la ligne et son bouton reviennent', async () => {
    const html = await afaire(temoin(), action({ etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', remise: '2026-12-02T10:30:00.000Z' }));
    expect(liste(html)).toContain('Commentaire YouTube de S6-E12');
    expect(liste(html)).toContain('C’est fait</button>');
    expect(html).not.toContain('class="encours"');
    expect(pastille(html)).toBe('5');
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

describe('une action refusée par la chaîne revient dans la liste, avec sa raison', () => {
  it('échouée : dans la liste (pas dans « En cours »), avec son bouton, comptée', async () => {
    const html = await afaire(temoin(), action({ etat: 'echouee', raison: 'introuvable', acquittee: '2026-12-02T12:00:00.000Z', remise: '2026-12-02T10:30:00.000Z' }));
    expect(texte(liste(html))).toContain('refusé : introuvable');
    expect(liste(html)).toContain('C’est fait</button>');
    expect(html).not.toContain('class="encours"');
    expect(pastille(html)).toBe('5');
  });
});
