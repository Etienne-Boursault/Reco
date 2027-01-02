/**
 * EVT-3 et EVT-4 (`03` § 2.3, PR03-D26, arbitré le 15/11) : les événements se
 * lisent en séquence, chacun contre l'état laissé par ceux qui le précèdent, et
 * l'état final se compare à l'arrivée. La table d'états est écrite ici en dur,
 * recopiée du plan (§ 6.3) et de `annexes/constructeur.md` § 4, et chaque case
 * est un `it` (F10).
 */
import { describe, expect, it } from 'vitest';
import type { Catalogue } from '../../src/lib/catalog/empreinte.ts';
import { lireEnSequence, type Evenement } from '../../src/lib/catalog/evenements.ts';

const G = 'e-1';
const O = '00000005';

/** Comment amener l'identifiant à chaque état : le départ, et les événements qui précèdent. */
const EPISODE: Record<string, { depart: Catalogue; avant: Evenement[] }> = {
  public: { depart: { episodes: [{ guid: G }] }, avant: [] },
  hors: { depart: {}, avant: [] },
  retire: { depart: { episodes: [{ guid: G }] }, avant: [{ rang: 0, type: 'retirerEpisode', guid: G }] },
  retabli: { depart: {}, avant: [{ rang: 0, type: 'retablirEpisode', guid: G }] },
};
const OEUVRE: Record<string, { depart: Catalogue; avant: Evenement[] }> = {
  vivante: { depart: { oeuvres: [{ id: O }] }, avant: [] },
  cible: { depart: { redirections: [{ de: '00000009', vers: O }] }, avant: [] },
  absente: { depart: {}, avant: [] },
  emise: { depart: {}, avant: [{ rang: 0, type: 'emettre', id: O, cles: [['t', 'c']] }] },
  fusionnee: { depart: { oeuvres: [{ id: '00000001' }], redirections: [{ de: O, vers: '00000001' }] }, avant: [] },
  supprimee: { depart: { oeuvres: [{ id: O }] }, avant: [{ rang: 0, type: 'supprimer', id: O }] },
};

/**
 * La table du § 6.3, avec PR03-D36 (16/11) : `absente` (absente du départ : jamais émise, ou
 * vivante sans page) accepte `supprimer`, `fusionner` et `scinder`. États acceptés, état ensuite ;
 * tous les autres états sont refusés.
 */
const TABLE: { type: Evenement['type']; famille: 'episode' | 'oeuvre'; acceptes: string[]; ensuite: string }[] = [
  { type: 'retirerEpisode', famille: 'episode', acceptes: ['public', 'hors', 'retabli'], ensuite: 'retire' },
  { type: 'retablirEpisode', famille: 'episode', acceptes: ['hors', 'retire'], ensuite: 'retabli' },
  { type: 'emettre', famille: 'oeuvre', acceptes: ['absente'], ensuite: 'emise' },
  { type: 'supprimer', famille: 'oeuvre', acceptes: ['vivante', 'emise', 'cible', 'absente'], ensuite: 'supprimee' },
  { type: 'fusionner', famille: 'oeuvre', acceptes: ['vivante', 'emise', 'cible', 'absente'], ensuite: 'fusionnee' },
  { type: 'scinder', famille: 'oeuvre', acceptes: ['fusionnee', 'emise', 'absente'], ensuite: 'vivante' },
];

function evenement(type: Evenement['type'], rang: number): Evenement {
  switch (type) {
    case 'retirerEpisode':
    case 'retablirEpisode':
      return { rang, type, guid: G };
    case 'emettre':
      return { rang, type, id: O, cles: [['t', 'c']] };
    case 'fusionner':
      return { rang, type, id: O, vers: '00000002' };
    case 'scinder':
      return { rang, type, id: O, depuis: '00000002' };
    case 'supprimer':
      return { rang, type, id: O };
  }
}

describe('EVT-3 : la table d’états, case par case', () => {
  for (const ligne of TABLE) {
    const etats = ligne.famille === 'episode' ? EPISODE : OEUVRE;
    for (const [etat, { depart, avant }] of Object.entries(etats)) {
      const accepte = ligne.acceptes.includes(etat);
      it(`EVT-3 : ${ligne.type} sur un état « ${etat} » : ${accepte ? `accepté, puis « ${ligne.ensuite} »` : 'contradiction'}`, () => {
        const r = lireEnSequence([...avant, evenement(ligne.type, avant.length)], depart, {});
        const evt3 = r.problemes.filter((p) => p.regle === 'EVT-3');
        const final = ligne.famille === 'episode' ? r.episodes.get(G) : r.oeuvres.get(O)?.etat;
        if (accepte) {
          expect(evt3).toEqual([]);
          expect(final).toBe(ligne.ensuite);
        } else {
          expect(evt3).toHaveLength(1);
          expect(evt3[0]).toMatchObject({ rang: avant.length, identifiant: ligne.famille === 'episode' ? G : O, etat });
          expect(evt3[0].message).toContain(`« ${etat} »`);
          expect(final).toBe(etat); // un événement refusé ne change pas l'état
        }
      });
    }
  }
});

describe('EVT-3 : les séquences légitimes et les contradictions du § 6.3', () => {
  const avecEpisode: Catalogue = { episodes: [{ guid: G }] };
  const evt3 = (evenements: Evenement[], depart: Catalogue): string[] =>
    lireEnSequence(evenements, depart, {}).problemes.filter((p) => p.regle === 'EVT-3').map((p) => `${p.rang}`);

  it('EVT-3 : retrait puis rétablissement, état final « retabli »', () => {
    const r = lireEnSequence([evenement('retirerEpisode', 0), evenement('retablirEpisode', 1)], avecEpisode, avecEpisode);
    expect([r.problemes, r.episodes.get(G)]).toEqual([[], 'retabli']);
  });

  it('EVT-3 : retrait, rétablissement, retrait, état final « retire »', () => {
    const r = lireEnSequence([evenement('retirerEpisode', 0), evenement('retablirEpisode', 1), evenement('retirerEpisode', 2)], avecEpisode, {});
    expect([r.problemes, r.episodes.get(G)]).toEqual([[], 'retire']);
  });

  it('EVT-3 : les événements se lisent par rang, quel que soit l’ordre de la liste', () => {
    const r = lireEnSequence([evenement('retablirEpisode', 1), evenement('retirerEpisode', 0)], avecEpisode, avecEpisode);
    expect([r.problemes, r.episodes.get(G)]).toEqual([[], 'retabli']);
  });

  it('EVT-3 : fusion puis scission de la même fiche, vivante ; sa ligne peut rester, sans redirection', () => {
    const depart: Catalogue = { oeuvres: [{ id: O }, { id: '00000002' }] };
    const r = lireEnSequence([evenement('fusionner', 0), evenement('scinder', 1)], depart, { oeuvres: [{ id: O }] });
    expect([r.problemes, r.oeuvres.get(O)?.etat]).toEqual([[], 'vivante']);
  });

  it('EVT-3 : émission puis suppression ; émission puis fusion', () => {
    const emission = evenement('emettre', 0);
    const s = lireEnSequence([emission, evenement('supprimer', 1)], {}, {});
    const f = lireEnSequence([emission, evenement('fusionner', 1)], {}, {});
    expect([s.problemes, s.oeuvres.get(O)?.etat, f.problemes, f.oeuvres.get(O)]).toEqual([[], 'supprimee', [], { etat: 'fusionnee', vers: '00000002' }]);
  });

  it('PR03-D36 : une œuvre sortie du public à un lot précédent (vivante sans page) se supprime au lot suivant', () => {
    const r = lireEnSequence([evenement('supprimer', 0)], { oeuvres: [{ id: '00000001' }] }, {});
    expect([r.problemes, r.oeuvres.get(O)?.etat]).toEqual([[], 'supprimee']);
  });

  it('PR03-D36 : une œuvre émise sans ligne à un lot précédent se supprime, se fusionne ou se scinde ensuite', () => {
    for (const type of ['supprimer', 'fusionner', 'scinder'] as const) {
      expect(lireEnSequence([evenement(type, 0)], {}, {}).problemes).toEqual([]);
    }
  });

  it('EVT-3 (F2) : une fusion ou une scission vers une fiche supprimée plus tôt dans le lot est refusée', () => {
    const depart: Catalogue = { oeuvres: [{ id: O }, { id: '00000002' }] };
    const supprimee: Evenement = { rang: 0, type: 'supprimer', id: '00000002' };
    for (const type of ['fusionner', 'scinder'] as const) {
      const avant = type === 'scinder' ? [supprimee, { ...evenement('fusionner', 1), vers: '00000003' } as Evenement] : [supprimee];
      const r = lireEnSequence([...avant, evenement(type, avant.length)], depart, {});
      const evt3 = r.problemes.filter((p) => p.regle === 'EVT-3');
      expect(evt3).toHaveLength(1);
      expect(evt3[0]).toMatchObject({ rang: avant.length, identifiant: O, cible: '00000002', etatCible: 'supprimee' });
      expect(evt3[0].message).toContain('sa cible « 00000002 » est « supprimee »');
    }
  });

  it('EVT-3 (tour 2) : un refus dû à la cible porte la cible et son état ; un autre refus ne les porte pas', () => {
    const depart: Catalogue = { oeuvres: [{ id: O }, { id: '00000002' }] };
    const [parCible] = lireEnSequence([{ rang: 0, type: 'supprimer', id: '00000002' }, evenement('fusionner', 1)], depart, {}).problemes;
    const [parEtat] = lireEnSequence([evenement('scinder', 0)], depart, {}).problemes;
    expect([parCible.etat, parCible.cible, parCible.etatCible]).toEqual(['vivante', '00000002', 'supprimee']);
    expect(['cible' in parEtat, 'etatCible' in parEtat, parEtat.etat]).toEqual([false, false, 'vivante']);
  });

  it('EVT-3 (tour 2) : une scission depuis une fiche fusionnée plus tôt dans le lot est refusée', () => {
    const depart: Catalogue = { oeuvres: [{ id: '00000001' }, { id: '00000002' }, { id: '00000003' }], redirections: [{ de: O, vers: '00000001' }] };
    const r = lireEnSequence([{ rang: 0, type: 'fusionner', id: '00000002', vers: '00000003' }, evenement('scinder', 1)], depart, {});
    expect(r.problemes.filter((p) => p.regle === 'EVT-3')).toEqual([expect.objectContaining({ rang: 1, identifiant: O, cible: '00000002', etatCible: 'fusionnee' })]);
  });

  it('EVT-3 (F2) : la boucle fusionner(a, b) puis fusionner(b, a) est refusée au second rang', () => {
    const depart: Catalogue = { oeuvres: [{ id: O }, { id: '00000002' }] };
    const r = lireEnSequence([evenement('fusionner', 0), { rang: 1, type: 'fusionner', id: '00000002', vers: O }], depart, {});
    expect(r.problemes.filter((p) => p.regle === 'EVT-3').map((p) => [p.rang, p.message.includes(`sa cible « ${O} » est « fusionnee »`)]))
      .toEqual([[1, true]]);
  });

  it('EVT-3 : deux retraits de suite ; un rétablissement d’un épisode public', () => {
    expect(evt3([evenement('retirerEpisode', 0), evenement('retirerEpisode', 1)], avecEpisode)).toEqual(['1']);
    expect(evt3([evenement('retablirEpisode', 0)], avecEpisode)).toEqual(['0']);
  });

  it('EVT-3 : une émission d’un identifiant du départ, ou supprimé plus tôt dans le lot', () => {
    expect(evt3([evenement('emettre', 0)], { oeuvres: [{ id: O }] })).toEqual(['0']);
    expect(evt3([evenement('supprimer', 0), evenement('emettre', 1)], { oeuvres: [{ id: O }] })).toEqual(['1']);
  });

  it('I8 : une émission d’un identifiant qui n’est que la cible d’une redirection du départ est une contradiction', () => {
    const r = lireEnSequence([evenement('emettre', 0)], { redirections: [{ de: '00000009', vers: O }] }, {});
    expect(r.problemes).toHaveLength(1);
    expect(r.problemes[0].message).toContain('« cible »');
  });

  it('EVT-3 : une fusion d’une fiche déjà fusionnée ; une scission d’une fiche vivante', () => {
    expect(evt3([evenement('fusionner', 0), evenement('fusionner', 1)], { oeuvres: [{ id: O }] })).toEqual(['1']);
    expect(evt3([evenement('scinder', 0)], { oeuvres: [{ id: O }] })).toEqual(['0']);
  });

  it('EVT-3 : un événement refusé après une fusion du lot garde la cible de la fusion', () => {
    const r = lireEnSequence([evenement('fusionner', 0), evenement('supprimer', 1)], { oeuvres: [{ id: O }] }, {});
    expect([r.problemes.map((p) => `${p.regle} ${p.rang}`), r.oeuvres.get(O)])
      .toEqual([['EVT-3 1', 'EVT-4 undefined'], { etat: 'fusionnee', vers: '00000002' }]);
  });

  it('EVT-3 : rien n’est rendu pour un identifiant qu’aucun événement ne nomme', () => {
    const r = lireEnSequence([], { episodes: [{ guid: G }], oeuvres: [{ id: O }] }, {});
    expect([r.problemes, r.episodes.size, r.oeuvres.size]).toEqual([[], 0, 0]);
  });
});

describe('EVT-4 : l’état final contre l’arrivée', () => {
  const evt4 = (evenements: Evenement[], depart: Catalogue, arrivee: Catalogue): string[] =>
    lireEnSequence(evenements, depart, arrivee).problemes.map((p) => `${p.regle} ${p.identifiant} ${p.message}`);
  const retrait = [evenement('retirerEpisode', 0)];
  const avecEpisode: Catalogue = { episodes: [{ guid: G }] };

  it('EVT-4 : un épisode retiré, sans ligne ni citation à l’arrivée : accepté', () => {
    expect(evt4(retrait, avecEpisode, { citations: [{ id: 'c-1', episodeGuid: 'e-2' }] })).toEqual([]);
  });

  it('EVT-4 : un épisode retiré dont la ligne reste, ou dont une citation reste : contradiction', () => {
    const [ligne] = evt4(retrait, avecEpisode, { episodes: [{ guid: G }] });
    const [citation] = evt4(retrait, avecEpisode, { citations: [{ id: 'c-1', episodeGuid: G }] });
    expect(ligne).toMatch(/^EVT-4 e-1 .*ligne d’épisode/);
    expect(citation).toMatch(/^EVT-4 e-1 .*citation/);
  });

  it('EVT-4 : un épisode rétabli, avec ou sans sa ligne : rien n’est exigé', () => {
    const r = [evenement('retablirEpisode', 0)];
    expect([...evt4(r, {}, {}), ...evt4(r, {}, avecEpisode)]).toEqual([]);
  });

  it('EVT-4 : la comparaison porte sur l’état final, pas après chaque événement', () => {
    expect(evt4([evenement('retirerEpisode', 0), evenement('retablirEpisode', 1)], avecEpisode, avecEpisode)).toEqual([]);
  });

  it('EVT-4 : une œuvre supprimée, sans ligne : acceptée ; avec sa ligne : contradiction', () => {
    const s = [evenement('supprimer', 0)];
    expect(evt4(s, { oeuvres: [{ id: O }] }, {})).toEqual([]);
    expect(evt4(s, { oeuvres: [{ id: O }] }, { oeuvres: [{ id: O }] })).toEqual([expect.stringMatching(/^EVT-4 00000005 .*ligne d’œuvre/)]);
  });

  it('EVT-4 : une œuvre vivante au départ fusionnée : sa redirection exigée, vers la bonne cible', () => {
    const f = [evenement('fusionner', 0)];
    const depart: Catalogue = { oeuvres: [{ id: O }, { id: '00000002' }] };
    expect(evt4(f, depart, { redirections: [{ de: O, vers: '00000002' }] })).toEqual([]);
    expect(evt4(f, depart, {})).toEqual([expect.stringMatching(/^EVT-4 00000005 .*redirection/)]);
    expect(evt4(f, depart, { redirections: [{ de: O, vers: '00000003' }] })).toEqual([expect.stringMatching(/redirection/)]);
    expect(evt4(f, depart, { oeuvres: [{ id: O }], redirections: [{ de: O, vers: '00000002' }] }))
      .toEqual([expect.stringMatching(/ligne d’œuvre/)]);
  });

  it('EVT-4 (Q-02) : la fusion d’une œuvre absente du départ, sans redirection : acceptée', () => {
    expect(evt4([evenement('emettre', 0), evenement('fusionner', 1)], {}, {})).toEqual([]);
    expect(evt4([evenement('fusionner', 0)], { redirections: [{ de: '00000009', vers: O }] }, {})).toEqual([]);
  });

  it('EVT-4 (Q-02) : une émission d’une œuvre qui entre dans l’arrivée ; la dernière citation d’une œuvre écartée sans événement', () => {
    expect(evt4([evenement('emettre', 0)], {}, { oeuvres: [{ id: O }] })).toEqual([]);
    expect(evt4([], { oeuvres: [{ id: O }], citations: [{ id: 'c-1', episodeGuid: G }] }, {})).toEqual([]);
  });

  it('EVT-4 : une ligne d’une autre forme dans le départ ou l’arrivée est ignorée, sans exception', () => {
    const bizarre: Catalogue = { episodes: [null, { guid: 1 }], oeuvres: ['x'], redirections: [{ de: 2 }], citations: [{}] };
    expect(evt4(retrait, bizarre, bizarre)).toEqual([]);
  });
});
