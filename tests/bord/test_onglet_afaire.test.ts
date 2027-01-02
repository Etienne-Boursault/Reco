/**
 * Tests de l'onglet « À faire » de `/bord` (conteneur Astro, composant rendu seul) : le commentaire
 * YouTube et « C'est fait », les liens morts et « Supprimer le lien » (ou la raison quand il n'y en a pas),
 * les clics déjà reçus, les cas A3 à A5, A10 et A12 de la table d'états du § 3 du plan de BV-3, les
 * gardes de lien (décision du 2026-12-01 ; ADR 0056). BV-3, T8 : le bouton vient de `etatDuClic` et
 * `empechementDuClic` (`lecture-clics.ts`), jamais d'un calcul de la page ; la pastille de la barre et la
 * page entière sont jouées par `test_onglets` et `test_page_bord`.
 */
import { readFileSync, rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminActions } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { ecrireResume } from '../../src/lib/bord/resume-garde.mjs';
import { HOTE, appeler, journalMuet, racineTemporaire } from '../server/_bord_aide';
import { CLE, action, fichierActions, hrefs, rendre, temoin, texte } from './_rendu';

const LIEN = 'https://exemple.invalid/film/mort'; // lien mort retirable du témoin
const ACTIONS = 'tools/output/bord-site/actions.json';
const afaire = (resume: unknown, fichiers: Record<string, string> = {}, retoucher?: (props: any) => void) => rendre(resume, 'a-faire', fichiers, retoucher);
const formulaires = (html: string) => html.split('<form').slice(1).map((f) => f.split('</form>')[0]);
const champs = (formulaire: string) =>
  Object.fromEntries([...formulaire.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));

describe('À faire : le commentaire YouTube et les liens morts du témoin', () => {
  it('montre « C’est fait » pour le commentaire à poster et « Supprimer le lien » pour le seul lien retirable (A3)', async () => {
    const html = await afaire(temoin());
    const t = texte(html);
    expect(t).toContain('Commentaire YouTube de S6-E12');
    expect(t).toContain('Les recos de l\'épisode, avec leurs minutages');
    expect(t).toContain('C’est fait');
    expect(t).toContain(LIEN);
    expect(html.match(/Supprimer le lien<\/button>/g)).toHaveLength(1);
    expect(formulaires(html)).toHaveLength(2);
  });

  it('le formulaire est un POST ordinaire vers /bord/action, sans script ; chaque formulaire a son libellé et chaque bouton son nom', async () => {
    const html = await afaire(temoin());
    expect(html.match(/<form method="post" action="\/bord\/action" aria-label="[^"]{10,}">/g)).toHaveLength(2);
    expect(html.match(/<button [^>]*>[^<]+<\/button>/g)).toHaveLength(2);
    expect(html).not.toMatch(/<script/i);
  });

  it('un lien non retirable dit pourquoi, et n’a pas de bouton : à la main, lien de TMDB, sans page (A4a)', async () => {
    for (const [raison, dit] of [['a-la-main', 'à corriger à la main'], ['tmdb', 'lien de TMDB'], ['sans-page', 'sans page']]) {
      const r = temoin();
      r.liensMorts.liste[1].raison = raison;
      const html = await afaire(r);
      expect(texte(html)).toContain(dit);
      expect(texte(html)).toContain('http://exemple.invalid/ancien-lien');
      expect(html.match(/Supprimer le lien<\/button>/g)).toHaveLength(1); // celui du premier lien seulement
    }
  });

  it('un lien non retirable sans raison dit « raison inconnue », jamais « à la main » à tort', async () => {
    const r = temoin();
    r.liensMorts.liste[1].raison = null;
    const t = texte(await afaire(r));
    expect(t).toContain('raison inconnue');
    expect(t).not.toContain('à corriger à la main');
  });

  it('les formulaires rendus sont acceptés par le vrai gestionnaire de POST /bord/action', async () => {
    const html = await afaire(temoin());
    const racine = racineTemporaire();
    try {
      ecrireResume(racine, temoin());
      const agir = creerAction({ racine, env: { RECO_AUDIENCE_KEY: CLE }, journal: journalMuet() });
      const vus: Record<string, string>[] = [];
      for (const f of formulaires(html)) {
        const c = champs(f);
        vus.push(c);
        const r = await appeler(agir, { entetes: HOTE, corps: new URLSearchParams(c).toString() });
        expect(r.statut).toBe(303);
        expect(r.entetes.Location).toBe(`/bord/a-faire?cle=${encodeURIComponent(CLE)}`);
      }
      expect(vus.map((c) => Object.keys(c).sort())).toEqual([['cible', 'cle', 'onglet', 'type'], ['cible', 'cle', 'onglet', 'type']]);
      const ecrites = JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
      expect(ecrites.map((a: any) => [a.type, a.cible, a.etat])).toEqual([
        ['youtube-fait', 'yt-exemple12345', 'demandee'],
        ['retirer-lien', LIEN, 'demandee'],
      ]);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });
});

describe('À faire : un clic déjà reçu', () => {
  const avec = (...actions: unknown[]) => ({ [ACTIONS]: fichierActions(actions) });

  it('« demandé » : plus de bouton pour cette cible, l’autre garde le sien', async () => {
    const html = await afaire(temoin(), avec(action({ type: 'retirer-lien', cible: LIEN, id: 'aaaaaaaa11111111' })));
    expect(texte(html)).toContain('demandé le 2/12 à 11 h 00');
    expect(texte(html)).toContain('la chaîne l’applique à son prochain passage');
    expect(html).not.toContain('Supprimer le lien</button>');
    expect(html).toContain('C’est fait</button>');
  });

  it('« PR ouverte » : dit la PR et la rend en lien quand elle est sur GitHub', async () => {
    const html = await afaire(temoin(), avec(action({ type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: '0123456789abcdef' })));
    expect(texte(html)).toContain('PR ouverte');
    expect(hrefs(html)).toContain('https://github.com/exemple/depot/pull/124');
  });

  it('« fait » avec sa PR ouverte : le lien reste dans « En cours » (sinon il reviendrait), sans bouton ni Annuler ; le commentaire YouTube fait et redit « appliqué » revient avec son bouton (A10)', async () => {
    const html = await afaire(temoin(), avec(
      action({ type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: '0123456789abcdef' }),
      action({ cible: 'yt-exemple12345', etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z' }),
    ));
    expect(texte(html)).toContain('PR ouverte');
    expect(texte(html)).toContain('appliqué le 2/12 à 13 h 00');
    expect(html).not.toContain('Supprimer le lien</button>');
    expect(html).toContain('C’est fait</button>');
    expect(html).not.toContain('Annuler</button>');
  });

  it('une PR hors de https://github.com/ s’affiche en texte, jamais en lien', async () => {
    const r = temoin();
    r.actions.liste[1].pr = 'https://github.com.autre.example/pull/1';
    const html = await afaire(r, avec(action({ type: 'retirer-lien', cible: LIEN, etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z', id: '0123456789abcdef' })));
    expect(hrefs(html).some((h) => h.includes('autre.example'))).toBe(false);
    expect(texte(html)).toContain('https://github.com.autre.example/pull/1');
  });

  it('« refusé » : dit pourquoi, et le bouton reste pour redemander (A12)', async () => {
    const html = await afaire(temoin(), avec(action({ etat: 'echouee', raison: 'introuvable', acquittee: '2026-12-02T12:00:00.000Z' })));
    expect(texte(html)).toContain('refusé : introuvable');
    expect(html).toContain('C’est fait</button>');
  });

  it('un fichier de clics illisible se dit « inconnu » et ne propose aucun bouton (A2)', async () => {
    const html = await afaire(temoin(), { [ACTIONS]: '{ cassé' });
    expect(texte(html)).toContain('inconnu : le fichier des clics est illisible');
    expect(html).not.toContain('<form');
  });
});

describe('À faire : le bouton vient de `etatDuClic`, pas de la page (A4b, A5, A10)', () => {
  const lienMort = (url: string) => {
    const r = temoin();
    Object.assign(r.liensMorts.liste[0], { url });
    return r;
  };
  /** n actions refusées sur d'autres liens : elles ne sont ni « en cours » ni sur les cibles du témoin. */
  const autres = (n: number) => Array.from({ length: n }, (_, i) =>
    action({ type: 'retirer-lien', cible: `https://exemple.invalid/autre-${i}`, id: i.toString(16).padStart(16, '0'), etat: 'echouee', raison: 'x' }));

  it('une adresse que le serveur refuserait (pas en http(s)) : la ligne dit « adresse refusée », sans bouton (A4b)', async () => {
    // `validerResume` ramène déjà un tel lien à non retirable : la page est rendue avec les props retouchées.
    const html = await afaire(temoin(), {}, (props) => { Object.assign(props.resume.resume.liensMorts.liste[0], { url: 'ftp://exemple.invalid/film', retirable: true }); });
    expect(texte(html)).toContain('adresse refusée : elle n’est pas en http(s)');
    expect(texte(html)).toContain('ftp://exemple.invalid/film');
    expect(html).not.toContain('Supprimer le lien</button>');
    expect(html.match(/name="type" value="retirer-lien"/g)).toBeNull();
  });

  it('un corps de formulaire de plus de 2 Kio (adresse très encodée) : la ligne le dit, sans bouton ; une adresse longue qui tient reste cliquable', async () => {
    const longue = `https://exemple.invalid/${'é'.repeat(400)}`; // 424 caractères (permis : 500 au plus), 2 400 signes une fois encodés
    const html = await afaire(lienMort(longue));
    expect(texte(html)).toContain('adresse trop longue pour le formulaire : pas de bouton');
    expect(html).not.toContain('Supprimer le lien</button>');
    expect(await afaire(lienMort(`https://exemple.invalid/${'a'.repeat(300)}`))).toContain('Supprimer le lien</button>');
  });

  it('200 clics déjà gardés : une cible nouvelle n’a pas de bouton et la ligne le dit (A5)', async () => {
    const html = await afaire(temoin(), { [ACTIONS]: fichierActions(autres(200)) });
    expect(texte(html)).toContain('historique des clics plein (200)');
    expect(html).not.toContain('C’est fait</button>');
    expect(html).not.toContain('Supprimer le lien</button>');
  });

  it('199 clics gardés : il reste de la place, les deux boutons s’affichent', async () => {
    const html = await afaire(temoin(), { [ACTIONS]: fichierActions(autres(199)) });
    expect(html).toContain('C’est fait</button>');
    expect(html).toContain('Supprimer le lien</button>');
    expect(texte(html)).not.toContain('historique des clics plein');
  });

  it('200 clics dont un déjà fait sur cette cible : le bouton redit reste, `ajouter` remplace cette action (A10)', async () => {
    const faite = action({ etat: 'faite', acquittee: '2026-12-02T12:00:00.000Z' }); // le commentaire YouTube, rendu « appliquée »
    const html = await afaire(temoin(), { [ACTIONS]: fichierActions([faite, ...autres(199)]) });
    expect(texte(html)).toContain('appliqué le 2/12 à 13 h 00');
    expect(html).toContain('C’est fait</button>');
    // la cible déjà faite garde sa place ; seul le lien mort, cible nouvelle, n'en a plus
    expect(texte(html).match(/historique des clics plein/g)).toHaveLength(1);
    expect(html).not.toContain('Supprimer le lien</button>');
  });
});

describe('À faire : ce que la chaîne ne dit pas se dit « inconnu »', () => {
  it('résumé absent : ni « rien à poster », ni « aucun lien mort », ni bouton', async () => {
    const html = await afaire(null);
    const t = texte(html);
    expect(t).toContain('Commentaire YouTube : inconnu');
    expect(t).toContain('Autres lignes de la chaîne : inconnu');
    expect(t).toContain('inconnu : la chaîne n’a pas pu lire le dernier contrôle des liens');
    expect(t).not.toContain('rien à poster');
    expect(t).not.toContain('Aucun lien mort');
    expect(html).not.toContain('<form');
  });

  it('une liste lue et vide se dit vide', async () => {
    const r = temoin();
    r.reseaux.episodes[0].youtube.etat = 'fait';
    Object.assign(r.liensMorts, { liste: [], morts: 0 });
    const t = texte(await afaire(r));
    expect(t).toContain('Commentaire YouTube : rien à poster');
    expect(t).toContain('Aucun lien mort au dernier contrôle');
  });

  it('un commentaire non envoyé se dit inconnu, un signalement illisible aussi', async () => {
    const r = temoin();
    r.reseaux.episodes[0].commentaire = null;
    const t = texte(await afaire(r, { 'tools/output/reports/un-bon-moment/rep-1.json': '{ cassé' }));
    expect(t).toContain('le texte à poster n’a pas été envoyé');
    expect(t).toMatch(/Signalements des visiteurs : inconnu/);
    expect(t).not.toContain('aucun en attente');
  });

  it('dit les signalements en attente', async () => {
    expect(texte(await afaire(temoin()))).toContain('Signalements des visiteurs : aucun en attente');
  });
});

describe('À faire : les lignes de la chaîne cachées ou montrées', () => {
  it('une ligne « réseaux » est cachée seulement quand la ligne du commentaire YouTube la représente ; sinon elle est montrée', async () => {
    const LIGNE = 'réseaux de S6·E12 : Commentaire YouTube';
    expect(texte(await afaire(temoin()))).not.toContain(LIGNE); // représentée par « Commentaire YouTube de S6-E12 »
    const r = temoin();
    r.reseaux.episodes[0].youtube.etat = 'fait'; // plus de ligne YouTube : la ligne de la chaîne ne se cache plus
    r.afaire.liste[2].texte = 'réseaux de S6·E12 : Instagram';
    expect(texte(await afaire(r))).toContain('réseaux de S6·E12 : Instagram');
    const sans = temoin();
    sans.reseaux.episodes = []; // liste lue et vide : aucune ligne YouTube à poster
    sans.afaire.liste[2].texte = 'réseaux de S6·E12 : Threads';
    expect(texte(await afaire(sans))).toContain('réseaux de S6·E12 : Threads');
  });

  it('avec la carte YouTube de l’épisode, une ligne « Instagram, Commentaire YouTube » reste montrée ; « Commentaire YouTube » seul est caché (BV-3, revue)', async () => {
    const r = temoin(); // la carte YouTube de S6-E12 est à faire
    r.afaire.liste[2].texte = 'réseaux de S6·E12 : Instagram, Commentaire YouTube';
    const t = texte(await afaire(r));
    expect(t).toContain('réseaux de S6·E12 : Instagram, Commentaire YouTube');
    expect(t).toContain('Commentaire YouTube de S6-E12'); // la carte est bien là
    r.afaire.liste[2].texte = 'réseaux de S6·E12 : Commentaire YouTube';
    expect(texte(await afaire(r))).not.toContain('réseaux de S6·E12 : Commentaire YouTube');
  });

  it('la ligne « N liens morts » est cachée seulement quand la liste des liens morts est montrée', async () => {
    expect(texte(await afaire(temoin()))).not.toContain('3 liens morts');
    const r = temoin();
    Object.assign(r.liensMorts, { liste: [], morts: 3 });
    expect(texte(await afaire(r))).toContain('3 liens morts');
  });
});

describe('À faire : les listes coupées disent combien il en reste (F23)', () => {
  it('liens morts non listés, fiches non listées, lignes de la chaîne non envoyées', async () => {
    const r = temoin();
    r.liensMorts.morts = 50;
    r.liensMorts.liste[0].recos.total = 4;
    r.afaire.total = 30;
    const t = texte(await afaire(r));
    expect(t).toContain('+ 48 autres liens morts, non listés ici');
    expect(t).toContain('+ 3 autres fiches');
    expect(t).toContain('+ 25 autres lignes de la chaîne');
  });

  it('un seul lien mort non listé : « autre » et « listé » au singulier', async () => {
    const r = temoin();
    r.liensMorts.morts = r.liensMorts.liste.length + 1;
    const t = texte(await afaire(r));
    expect(t).toContain('+ 1 autre lien mort, non listé ici');
    expect(t).not.toContain('autres liens morts');
  });
});

describe('À faire : les gardes de lien', () => {
  it('le texte d’un lien mort ne va jamais dans un href : javascript:, guillemets, balises', async () => {
    for (const retirable of [false, true]) {
      // en http(s) quand un bouton est proposé (sinon le serveur le refuserait et la page n'en offre pas)
      const hostile = `${retirable ? 'https://exemple.invalid/' : 'javascript:'}alert("x")" onmouseover="alert(1)"><img src=x onerror=alert(2)>`;
      const r = temoin();
      Object.assign(r.liensMorts.liste[1], { url: hostile, retirable, raison: retirable ? null : 'a-la-main' });
      const html = await afaire(r);
      expect(html).not.toMatch(/href="[^"]*javascript/i);
      expect(html).not.toContain('" onmouseover="');
      expect(html).toContain('&lt;img src=x'); // affiché comme texte
      // dans le champ caché du formulaire, les guillemets sont échappés : la valeur ne sort pas de son attribut
      if (retirable) expect(html).toContain('name="cible" value="https://exemple.invalid/alert(&quot;x&quot;)&quot; onmouseover=&quot;alert(1)&quot;>');
      else expect(html).not.toContain('<img src=x');
      expect(texte(html)).toContain('alert("x")');
      // l'adresse vue par le serveur est celle du résumé, rien d'autre
      expect(hrefs(html).every((h) => h.startsWith('/') || h.startsWith('#') || h.startsWith('https://github.com/'))).toBe(true);
    }
  });

  it('le titre d’une reco hostile est échappé', async () => {
    const r = temoin();
    r.liensMorts.liste[0].recos.liste[0].titre = '<script>alert(1)</script>';
    const html = await afaire(r);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('&lt;script&gt;');
  });

  it('une ligne de la chaîne ne devient un lien que sous https://github.com/ ; sinon son adresse est un texte', async () => {
    const r = temoin();
    r.afaire.liste[1].href = 'https://github.com/exemple/depot/pull/123';
    r.afaire.liste[4].href = 'https://autre.example/pull/125';
    const html = await afaire(r);
    expect(hrefs(html)).toContain('https://github.com/exemple/depot/pull/123');
    expect(hrefs(html)).not.toContain('https://autre.example/pull/125');
    expect(texte(html)).toContain('https://autre.example/pull/125');
    expect(html.match(/Ouvrir la PR/g)).toHaveLength(1);
  });

  it('la page d’une reco se fait de son id seulement s’il a la forme d’un id et que la source est connue', async () => {
    const source = { 'tools/output/audience/un-bon-moment/2026-12-01.jsonl': '' };
    const avec = await afaire(temoin(), source);
    expect(hrefs(avec)).toContain('/un-bon-moment/report/reco-exemple-1');
    expect(hrefs(await afaire(temoin()))).not.toContain('/un-bon-moment/report/reco-exemple-1'); // source inconnue : texte
    const r = temoin();
    r.liensMorts.liste[0].recos.liste[0].id = '../x?y=1';
    const etrange = await afaire(r, source);
    expect(hrefs(etrange).some((h) => h.includes('..'))).toBe(false);
    expect(texte(etrange)).toContain('Un film d\'exemple');
  });

  it('le dossier `_site` de l’audience n’est pas une source : avec la vraie source le lien est posé, seul il reste un texte', async () => {
    const dossier = (nom: string) => `tools/output/audience/${nom}/2026-12-01.jsonl`;
    const production = await afaire(temoin(), { [dossier('_site')]: '', [dossier('un-bon-moment')]: '' });
    expect(hrefs(production)).toContain('/un-bon-moment/report/reco-exemple-1');
    const seul = await afaire(temoin(), { [dossier('_site')]: '' });
    expect(hrefs(seul).some((h) => h.includes('_site'))).toBe(false);
    expect(hrefs(seul).some((h) => h.includes('/report/'))).toBe(false);
  });
});

describe('À faire : aucune injection possible', () => {
  it('les composants n’emploient ni set:html ni script', () => {
    for (const f of ['OngletAFaire', 'Onglets']) {
      // le code sans ses commentaires (qui disent justement qu'il n'y en a pas)
      const source = readFileSync(`src/components/bord/${f}.astro`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source).not.toMatch(/set:html|<script|is:inline/);
    }
  });
});
