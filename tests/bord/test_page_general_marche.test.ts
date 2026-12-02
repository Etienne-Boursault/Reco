/**
 * Tests de rendu des onglets Général et Coulisses de `/bord` (conteneur Astro) :
 * sur le résumé témoin, sur un résumé illisible ou périmé, avec un dernier
 * passage en échec, avec un envoi refusé, avec chaque bloc à `null` (« inconnu »,
 * F22), avec des listes coupées (F23), et la garde contre l'injection (texte
 * échappé, aucun texte du résumé dans un `href`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Page from '../../src/routes/bord/[...onglet].astro';

const CLE = 'cle-de-test-de-vingt-huit-signes';
const temoin = () => structuredClone(JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8')));
let cleInitiale: string | undefined;

beforeEach(() => {
  cleInitiale = process.env.RECO_AUDIENCE_KEY;
  process.env.RECO_AUDIENCE_KEY = CLE;
});
afterEach(() => {
  if (cleInitiale === undefined) delete process.env.RECO_AUDIENCE_KEY;
  else process.env.RECO_AUDIENCE_KEY = cleInitiale;
});

/** Rend un onglet avec `process.cwd()` sur un dossier jetable portant ce résumé (texte brut) et ces fichiers. */
async function rendre(resume: unknown, onglet?: string, fichiers: Record<string, string> = {}) {
  const avant = process.cwd();
  const racine = mkdtempSync(path.join(tmpdir(), 'reco-page-onglets-'));
  try {
    const ecrire = (relatif: string, texte: string) => {
      mkdirSync(path.dirname(path.join(racine, relatif)), { recursive: true });
      writeFileSync(path.join(racine, relatif), texte, 'utf8');
    };
    if (resume !== null) ecrire('tools/output/bord-site/resume.json', typeof resume === 'string' ? resume : JSON.stringify(resume));
    for (const [nom, texte] of Object.entries(fichiers)) ecrire(nom, texte);
    process.chdir(racine);
    const container = await AstroContainer.create();
    const chemin = onglet === undefined ? '/bord' : `/bord/${onglet}`;
    const reponse = await container.renderToResponse(Page, {
      request: new Request(`https://exemple.test${chemin}?cle=${CLE}`),
      params: { onglet },
    });
    return await reponse.text();
  } finally {
    process.chdir(avant);
    rmSync(racine, { recursive: true, force: true });
  }
}

/** Le texte visible d'une page : balises ôtées, espaces ramenés à un. */
const texte = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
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
    const rapport = JSON.stringify({ id: 'rep-1', sourceId: 'un-bon-moment', recoId: 'r', category: 'autre', status: 'pending', submittedAt: '2026-12-01T10:00:00.000Z' });
    const t = texte(await rendre(temoin(), undefined, { 'tools/output/reports/un-bon-moment/rep-1.json': rapport }));
    expect(t).toMatch(/6 choses attendent ton geste/);
    expect(t).toContain('1 en attente');
  });

  it('dit « inconnu » et « au moins » quand un signalement est illisible, sans dire « aucun »', async () => {
    const t = texte(await rendre(temoin(), undefined, { 'tools/output/reports/un-bon-moment/rep-1.json': '{ cassé' }));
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
    expect(html).toMatch(/<span class="compte">\?<\/span>/);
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
    // le bloc « À faire » dit « inconnu », pas un grand « 0 » ; la pastille de la barre dit « ? » : même chose partout
    expect(blocs(html)[1]).toContain('class="gros inconnu">inconnu<');
    expect(t).not.toContain('rien de lu, une source est inconnue');
    expect(html).toMatch(/<span class="compte">\?<\/span>/);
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
});

describe('l’état du résumé, en tête de chaque page', () => {
  it('dit l’heure du résumé reçu, et le dit périmé au-delà de 2 h 30', async () => {
    const r = { ...temoin(), genere: new Date(Date.now() - 60_000).toISOString() };
    const frais = texte(await rendre(r, 'coulisses'));
    expect(frais).toContain('Résumé de la chaîne reçu le');
    expect(frais).not.toContain('Périmé');
    const vieux = await rendre({ ...r, genere: new Date(Date.now() - 3 * 3_600_000).toISOString() }, 'coulisses');
    expect(texte(vieux)).toContain('Périmé : la chaîne n’a rien envoyé depuis plus de 2 h 30');
    expect(vieux).toMatch(/class="avis ko"/);
  });

  it('dit « inconnu » (et pourquoi) pour un résumé absent ou illisible', async () => {
    expect(texte(await rendre(null))).toContain('la chaîne n’a encore rien envoyé');
    expect(texte(await rendre('{ cassé'))).toContain('le résumé gardé est illisible');
  });

  it('montre la chaîne et le site : dernier passage, déploiement', async () => {
    const t = texte(await rendre(temoin()));
    expect(t).toContain('Chaîne · ✓ passage du 4/12 à 11 h 04');
    expect(t).toContain('Site · ✓ déployé le 4/12 à 10 h 10');
    expect(texte(await rendre(null))).toContain('Chaîne · inconnu');
  });
});

describe('Coulisses sur le témoin', () => {
  it('dit les passages, l’envoi, le système et les graphies', async () => {
    const t = texte(await rendre(temoin(), 'coulisses'));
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
    const t = texte(await rendre(r, 'coulisses'));
    expect(t).toContain('✓ réussi · 4/12 à 11 h 04 · rien à traiter');
    expect(t).toContain('En cours depuis 4/12 à 11 h 20');
  });

  it('dit un dernier passage en échec avec ses étapes, et depuis quand tout allait bien', async () => {
    const r = temoin();
    r.passages.liste[0] = { ...r.passages.liste[0], echecs: ['liens', 'rapprocher'] };
    r.passages.dernierSansErreur = { debut: '2026-12-04T08:00:03+00:00', fin: '2026-12-04T08:02:00+00:00' };
    const html = await rendre(r, 'coulisses');
    const t = texte(html);
    expect(t).toContain('✕ échec · 4/12 à 11 h 04');
    expect(t).toContain('Étapes en échec : liens, rapprocher. Tout allait bien jusqu’au 4/12 à 9 h 02.');
    expect(t).toContain('Dernier passage sans erreur ✓ 4/12 à 9 h 02');
    expect(html).toMatch(/class="ko"[^>]*>\s*✕ échec/);
    // Et le bloc Général le reprend
    expect(texte(await rendre(r))).toContain('À regarder');
  });

  it('coupe la liste des étapes en échec et dit ce qui reste (F23)', async () => {
    const r = temoin();
    r.passages.liste[0].echecs = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
    expect(texte(await rendre(r, 'coulisses'))).toContain('a5 + 2 autres.');
  });

  it.each([
    ['refusé', { etat: 'refuse', quand: '2026-12-04T10:30:00+00:00', raison: 'format refusé' }, '✕ refusé par le site · 4/12 à 11 h 30', 'Raison format refusé'],
    ['en panne', { etat: 'panne', quand: '2026-12-04T10:30:00+00:00', raison: null }, '✕ le site n’a pas répondu', ''],
    ['d’issue inconnue', { etat: 'inconnu', quand: null, raison: null }, 'issue inconnue', ''],
  ])('dit un envoi %s', async (_nom, envoi, attendu, raison) => {
    const r = temoin();
    r.envoi = envoi;
    const t = texte(await rendre(r, 'coulisses'));
    expect(t).toContain(attendu);
    if (raison) expect(t).toContain(raison);
    if (envoi.etat !== 'inconnu') expect(texte(await rendre(r))).toContain('À regarder');
  });

  it('dit des contrôles et un déploiement en échec, et GitHub non lu avec sa dernière lecture', async () => {
    const r = temoin();
    r.systeme.github.ci.conclusion = 'failure';
    r.systeme.github.deploiement.conclusion = 'cancelled';
    r.systeme.github.etat = 'panne';
    const t = texte(await rendre(r, 'coulisses'));
    expect(t).toContain('Contrôles du code ✕ échec · 4/12 à 10 h 00');
    expect(t).toContain('Dernier déploiement – annulé');
    expect(t).toContain('GitHub n’a pas répondu : les contrôles et déploiements datent de la lecture du 4/12 à 11 h 20.');
  });

  it('un déploiement annulé, sauté ou neutre n’est pas un échec : dit pour ce qu’il est, sans « à regarder »', async () => {
    for (const [conclusion, dit] of [['cancelled', 'annulé'], ['skipped', 'sauté'], ['neutral', 'neutre']]) {
      const r = temoin();
      r.systeme.github.deploiement.conclusion = conclusion;
      const marche = texte(await rendre(r, 'coulisses'));
      expect(marche).toContain(`Dernier déploiement – ${dit}`);
      expect(marche).toContain(`– déploiement ${dit}`); // l'en-tête
      expect(marche).not.toContain('en échec');
      expect(marche).not.toContain('✕');
      const general = texte(await rendre(r));
      expect(general).toContain(`– déploiement : ${dit}`);
      expect(general).not.toContain('À regarder');
      expect(general).not.toContain('Tout va bien');
      expect(general).not.toContain('✕ échec');
    }
  });

  it('dit inconnu pour chaque bloc à null, et jamais « aucun passage » ni « tout va bien »', async () => {
    const r = temoin();
    Object.assign(r, { passages: null, systeme: null, graphies: null, envoi: null });
    const t = texte(await rendre(r, 'coulisses'));
    expect(t).toContain('la chaîne n’a pas pu lire son journal de passages');
    expect(t).toContain('la chaîne ne sait pas ce que le site a répondu');
    expect(t).toContain('la chaîne n’a pas pu lire l’état du code');
    expect(t).toContain('la chaîne n’a pas pu lire les graphies');
    expect(t).not.toMatch(/aucun passage|Tout va bien|Aucune graphie/);
  });

  it('dit un contrôle absent « inconnu » et un journal vide sans en faire un passage réussi', async () => {
    const r = temoin();
    r.systeme.github.ci = null;
    r.passages.liste = [];
    r.passages.dernierSansErreur = null;
    const t = texte(await rendre(r, 'coulisses'));
    expect(t).toMatch(/Contrôles du code inconnu/);
    expect(t).toContain('Dernier passage aucun passage dans le journal');
    expect(t).toContain('Dernier passage sans erreur aucun dans les derniers passages lus');
  });

  it('dit « Aucune graphie apprise » seulement quand le total lu est zéro', async () => {
    const r = temoin();
    Object.assign(r.graphies, { total: 0, ecartees: 0, plusVues: [] });
    expect(texte(await rendre(r, 'coulisses'))).toContain('Aucune graphie apprise');
  });
});

describe('ce que le texte du résumé ne peut pas faire', () => {
  const piege = '<img src=x onerror=alert(1)>';

  it('est échappé : aucune balise ne sort d’un titre, d’une graphie, d’une raison ou d’un nom d’étape', async () => {
    const r = temoin();
    r.graphies.plusVues[0] = { fausse: piege, juste: '<b>juste</b>', vu: 1 };
    r.afaire.liste[0].texte = piege;
    r.sorties.liste[0].titre = piege;
    r.envoi = { etat: 'refuse', quand: null, raison: piege };
    for (const onglet of [undefined, 'coulisses']) {
      const html = await rendre(r, onglet);
      expect(html).not.toContain('<img src=x');
      expect(html).not.toContain('<b>juste</b>');
      expect(html).toContain('&lt;');
    }
  });

  it('ne met aucun texte du résumé dans un href : seuls les onglets et la clé y sont', async () => {
    const r = temoin();
    r.systeme.github.ci.adresse = 'https://exemple.test/ci';
    r.afaire.liste[1].href = 'https://exemple.test/pr';
    for (const onglet of [undefined, 'coulisses']) {
      const html = await rendre(r, onglet);
      const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
      expect(hrefs.length).toBeGreaterThan(0);
      for (const h of hrefs) expect(h).toMatch(new RegExp(`^(#main|/bord(/[a-z-]+)?\\?cle=${CLE}|/_astro/[^"]*\\.css)$`));
      expect(html).not.toContain('exemple.test');
    }
  });

  it('ne contient ni script ni set:html, et la feuille de style est un lien', async () => {
    for (const onglet of [undefined, 'coulisses']) {
      const html = await rendre(temoin(), onglet);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/onclick|onerror|javascript:/i);
    }
    const source = readFileSync('src/components/bord/Recap.astro', 'utf8') + readFileSync('src/components/bord/OngletCoulisses.astro', 'utf8');
    expect(source).not.toContain('set:html');
  });
});
