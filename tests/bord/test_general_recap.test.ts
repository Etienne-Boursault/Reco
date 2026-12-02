/**
 * Le rendu de l'onglet Général sur ses cas de détail : les clics comptés en
 * entier (un clic ne porte pas de visiteur), l'accord du « autre(s) » quand une
 * liste est coupée (F23), et les blocs dont le chiffre manque, dits « inconnu »
 * ou « pas encore mesuré », jamais 0 (F22).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { plusDAutres } from '../../src/lib/bord/lecture';
import { clic, visite } from '../audience/_agregat_aide';
import { poserLaCle, rendre, temoin, texte } from './_rendu';

poserLaCle();
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-02T12:00:00Z') }));
afterEach(() => vi.useRealTimers());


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
    const html = await rendre(temoin(), undefined, fichiers([clic(), clic({ category: 'spotify' }), clic({ category: 'spotify' })]));
    const t = texte(blocs(html)[0]);
    expect(t).toContain('1 visiteurs confirmés');
    expect(t).toContain('Clics vers une plateforme 3');
    expect(t).toContain('Première provenance google.com · 1');
    expect(t).not.toMatch(/100 visiteurs|▲|exemple/i);
  });

  it('une période mesurée sans clic dit 0 clic : la mesure existe, ce n’est pas un trou', async () => {
    const t = texte(blocs(await rendre(temoin(), undefined, fichiers([])))[0]);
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
    const t = texte(await rendre(r));
    expect(t).toContain('+ 1 autre ligne');
    expect(t).not.toContain('+ 1 autres');
    const [, , , sorties, , graphies] = blocs(await rendre(r)).map(texte);
    expect(sorties).toContain('+ 1 autre ');
    expect(graphies).toContain('+ 1 autre ');
  });

  it('plusieurs restent : pluriel', async () => {
    const r = temoin();
    r.afaire.total = 30;
    const t = texte(await rendre(r));
    expect(t).toContain('+ 27 autres lignes');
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
