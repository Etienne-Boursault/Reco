/**
 * Le rendu de l'onglet Général (`Recap.astro`) sur ses cas de détail : les clics comptés en
 * entier (un clic ne porte pas de visiteur), l'accord du « autre(s) » quand une
 * liste est coupée (F23), les blocs dont le chiffre manque, dits « inconnu »
 * ou « pas encore mesuré », jamais 0 (F22), et (BV-3, T7) le compte « À faire » qui
 * retire un clic en cours (table d'états du § 3 du plan, A6, A12).
 * Le composant se rend seul (`_rendu.ts`) : l'instant est `MAINTENANT`, aucune horloge simulée.
 */
import { describe, expect, it } from 'vitest';

import { plusDAutres } from '../../src/lib/bord/lecture';
import { clic, visite } from '../audience/_agregat_aide';
import { action, fichierActions, rendre, temoin, texte } from './_rendu';

const jsonl = (lignes: unknown[]) => lignes.map((l) => JSON.stringify(l)).join('\n') + '\n';
/** Les six blocs de Général, du premier au sixième. */
const blocs = (html: string) => html.split('<a class="recap').slice(1);

describe('plusDAutres : « autre » et le nom s’accordent', () => {
  it('un seul reste : singulier ; plusieurs : pluriel ; sans nom : « autre(s) » seul', () => {
    expect(plusDAutres(1, 'lien mort', 'liens morts')).toBe('+ 1 autre lien mort');
    expect(plusDAutres(2, 'lien mort', 'liens morts')).toBe('+ 2 autres liens morts');
    expect(plusDAutres(1)).toBe('+ 1 autre');
    expect(plusDAutres(5)).toBe('+ 5 autres');
    expect(plusDAutres(1, 'ligne', 'lignes')).toBe('+ 1 autre ligne');
  });
});

describe('Général : l’audience mesurée', () => {
  const A = { visiteur: 'aaaaaaaaaaaa', hebergeur: false, appareil: 'telephone', pays: 'FR', provenance: 'google.com' };
  const fichiers = (clics: unknown[]) => ({
    'tools/output/audience/un-bon-moment/2026-12-02.jsonl': jsonl([
      visite({ ...A, ts: '2026-12-02T10:00:00.000Z' }),
      { ts: '2026-12-02T10:00:00.000Z', nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur: A.visiteur },
    ]),
    'tools/output/clicks/un-bon-moment/2026-12-02.jsonl': jsonl(clics),
  });

  it('compte tous les clics vers une plateforme, sans les rapporter aux visiteurs', async () => {
    const html = await rendre(temoin(), 'general', fichiers([clic(), clic({ category: 'spotify' }), clic({ category: 'spotify' })]));
    const t = texte(blocs(html)[0]);
    expect(t).toContain('1 visiteurs confirmés');
    expect(t).toContain('Clics vers une plateforme 3');
    expect(t).toContain('Première provenance google.com · 1');
    expect(t).not.toMatch(/100 visiteurs|▲|exemple/i);
  });

  it('une période mesurée sans clic dit 0 clic : la mesure existe, ce n’est pas un trou', async () => {
    const t = texte(blocs(await rendre(temoin(), 'general', fichiers([])))[0]);
    expect(t).toContain('Clics vers une plateforme 0');
  });
});

describe('Général : une liste coupée accorde « autre »', () => {
  it('un seul reste dans les lignes de la chaîne, les sorties et les graphies : « autre » au singulier', async () => {
    const r = temoin();
    r.afaire.liste = r.afaire.liste.slice(0, 4); // 3 montrées sur 4
    r.afaire.total = 4;
    r.sorties.total = r.sorties.liste.length + 1;
    r.graphies.total = r.graphies.plusVues.length + 1;
    const html = await rendre(r);
    expect(texte(html)).toContain('+ 1 autre ligne');
    expect(texte(html)).not.toContain('+ 1 autres');
    const [, , , sorties, , graphies] = blocs(html).map(texte);
    expect(sorties).toContain('+ 1 autre ');
    expect(graphies).toContain('+ 1 autre ');
  });

  it('plusieurs restent : pluriel', async () => {
    const r = temoin();
    r.afaire.total = 30;
    expect(texte(await rendre(r))).toContain('+ 27 autres lignes');
  });
});

describe('Général : un chiffre qui manque ne devient jamais 0', () => {
  it('audience illisible ou sans signal : « inconnu » ou « pas encore mesuré », ni 0 visiteur ni 0 clic', async () => {
    const t = texte(blocs(await rendre(temoin()))[0]);
    expect(t).toContain('pas encore mesuré');
    expect(t).not.toMatch(/Clics vers une plateforme 0/);
  });

  it('sorties, graphies et coulisses à null : « inconnu » dans chaque bloc', async () => {
    const r = temoin();
    r.sorties = null;
    r.graphies = null;
    r.systeme = null;
    const [, , , sorties, coulisses, graphies] = blocs(await rendre(r)).map(texte);
    expect(sorties).toContain('inconnu');
    expect(graphies).toContain('inconnu');
    expect(coulisses).toContain('Coût des modèles, 7 jours inconnu');
    expect(sorties + graphies).not.toMatch(/aucune sortie|\b0 au total/i);
  });
});

describe('Général : le compte « À faire » retire un clic en cours (A6, A12)', () => {
  const ACTIONS = 'tools/output/bord-site/actions.json';
  const LIGNE = 'réseaux de S6·E12 : Commentaire YouTube';

  it('un clic demandé sur le commentaire YouTube : la ligne et son compte disparaissent (5 devient 4)', async () => {
    const html = await rendre(temoin(), 'general', { [ACTIONS]: fichierActions([action({ etat: 'demandee' })]) });
    expect(texte(blocs(html)[1])).toMatch(/4 choses attendent ton geste(?! \(au moins\))/);
    expect(texte(blocs(html)[1])).not.toContain(LIGNE);
  });

  it('un clic refusé n’est pas « en cours » : la ligne revient et compte (5)', async () => {
    const html = await rendre(temoin(), 'general', { [ACTIONS]: fichierActions([action({ etat: 'echouee', raison: 'refusée par la chaîne' })]) });
    expect(texte(blocs(html)[1])).toMatch(/5 choses attendent ton geste/);
    expect(texte(blocs(html)[1])).toContain(LIGNE);
  });

  it('aucun bloc de Général n’a de bouton ni de formulaire : les clics se font dans « À faire »', async () => {
    const html = await rendre(temoin(), 'general', { [ACTIONS]: fichierActions([action({ etat: 'demandee' })]) });
    expect(html).not.toMatch(/<form|<button|<input/i);
  });
});
