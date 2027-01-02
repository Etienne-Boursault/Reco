/**
 * Le service du catalogue, au démarrage et à ses nouveaux essais (plan PR-04
 * § 5.5, § 5.6 et § 7.3 : SVC-1, SVC-3, SVC-5, SVC-7 côté service, LEC-11 ;
 * annexe `instantane-base.md` § 4 et § 6), sur une base simulée et une
 * horloge simulée (PR04-D25, F15). Le rechargement en marche est dans
 * `rechargement.test.ts` ; les mêmes cas sur la vraie base de test, dans
 * `serviceBase.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import { ServiceCatalogue } from '../../../src/server/catalogue/service.ts';
import { episodeL, lignes, SRC } from '../../catalog/lignesFixture.ts';
import { catalogue, causes, copie, fausseBase, horlogeDeTest, monter, publication, servi, temoin } from './serviceAides.ts';

describe('Le démarrage, source base', () => {
  it('SVC-7 (côté service) : avant la décision, l’état est « démarrage » ; après, la base saine est servie, état ok', async () => {
    const { s } = monter();
    expect([s.enDemarrage(), s.courant(), s.etat()]).toEqual([true, null, { etat: 'degrade', causes: [{ cause: 'demarrage', motif: 'le service démarre' }] }]);
    await s.demarrer();
    expect([s.enDemarrage(), servi(s), s.etat()]).toEqual([false, ['base', 1], { etat: 'ok', causes: [] }]);
    expect([s.numeroServiMax(), s.publicationsPermises(), s.temoin()]).toEqual([1, true, { classe: 'absent' }]);
    // PR06-D2 : l'instantané de la base porte la date de la ligne d'état, en dur ici.
    expect(s.courant()?.publieLe).toBe('2026-11-17T02:10:00.123Z');
  });

  it('la décision est journalisée avec sa ligne et son motif', async () => {
    const { s, journal } = monter({ temoin: temoin(2) });
    await s.demarrer();
    expect(journal).toContain('[catalogue] décision, ligne 6 : rien à servir (503), état degrade (base en retard sur le témoin)');
  });

  it('PR10-D7 : une publication servie dont un nom de vignette a deux SHA-256 : servie quand même, le journal nomme le nom sorti de l’index', async () => {
    const v = (c: string) => ({ mq: { nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: c.repeat(64) } });
    const l = lignes({ episodes: [episodeL('e1', { vignettes: v('1') }), episodeL('e2', { vignettes: v('2') }), episodeL('e3'), episodeL('e4')] });
    const { s, journal } = monter({ base: fausseBase(publication(1, l)) });
    await s.demarrer();
    expect([servi(s), s.etat().etat]).toEqual([['base', 1], 'ok']);
    expect(journal).toContain('[catalogue] n° 1 : vignettes sous plusieurs SHA-256, hors de l’index (PR10-D7) : yt-aaaaaaaaaaa-mq.jpg');
  });

  it('ligne 23 : base au numéro 0, ni copie ni témoin : rien à servir, état « vide »', async () => {
    const { s } = monter({ base: fausseBase(publication(0, lignes({ sources: [], episodes: [], oeuvres: [], liens: [], citations: [], redirections: [] }))) });
    await s.demarrer();
    expect([s.courant(), s.etat()]).toEqual([null, { etat: 'vide', causes: [] }]);
  });

  it('ligne 21 : la copie plus récente que la base, à jour du témoin, est servie ; origine-copie', async () => {
    const { s } = monter({ copie: copie(3), temoin: temoin(3) });
    await s.demarrer();
    expect([servi(s), causes(s), s.numeroServiMax()]).toEqual([['copie', 3], ['base-en-retard', 'origine-copie'], 3]);
    // Une copie v: 1 n'a pas de date (PR06-D3) : l'instant sera son heure de chargement.
    expect(s.courant()?.publieLe).toBeNull();
  });

  it('COPIE-1 (PR07-D16, PR-07-3b) : la copie v: 2 servie porte la date de son en-tête', async () => {
    const { s } = monter({ copie: { ...copie(3), publieLe: '2026-11-17T09:08:07.654Z' }, temoin: temoin(3) });
    await s.demarrer();
    expect([servi(s), s.courant()?.publieLe]).toEqual([['copie', 3], '2026-11-17T09:08:07.654Z']);
  });

  it('PR04-D57 : une copie lue que l’instantané refuse est illisible (ligne 7)', async () => {
    const mauvaise = lignes({ citations: [{ id: 'c1', itemId: 'zz', sourceId: SRC, episodeGuid: 'e1', kind: 'reco', status: 'validated' }] });
    const { s } = monter({ copie: { classe: 'lue', numero: 1, empreinte: empreinte(mauvaise), lignes: mauvaise } });
    await s.demarrer();
    expect([servi(s), s.etat().causes]).toEqual([['base', 1], [{ cause: 'copie-illisible', motif: 'copie refusée, regles : CLE-ETRANGERE citations c1 itemId' }]]);
  });

  it('une lecture invalide, ou un instantané refusé, rangent la base dans « invalide » (lignes 26 et 28)', async () => {
    const base = fausseBase({ statut: 'invalide', motif: 'donnees-non-texte', table: 'oeuvres' });
    const { s } = monter({ base });
    await s.demarrer();
    expect([s.courant(), s.etat().causes]).toEqual([null, [{ cause: 'lecture-refusee', motif: 'lecture invalide : donnees-non-texte (oeuvres)' }]]);
    const sansTable = monter({ base: fausseBase({ statut: 'invalide', motif: 'numero-illisible' }) });
    await sansTable.s.demarrer();
    expect(sansTable.s.etat().causes).toEqual([{ cause: 'lecture-refusee', motif: 'lecture invalide : numero-illisible' }]);
    const fausse = monter({ base: fausseBase(publication(2, catalogue(2), '0'.repeat(64))), copie: copie(1), temoin: temoin(1) });
    await fausse.s.demarrer();
    expect([servi(fausse.s), causes(fausse.s)]).toEqual([['copie', 1], ['lecture-refusee', 'origine-copie']]);
  });

  it('LEC-11 (ligne 6) : base restaurée ancienne, copie perdue, témoin présent : 503 ; une n+2 posée est servie au nouvel essai de 30 s', async () => {
    const { s, h, base } = monter({ base: fausseBase(publication(1)), temoin: temoin(2) });
    await s.demarrer();
    expect([s.courant(), causes(s), h.enAttente()]).toEqual([null, ['base-en-retard'], [30_000]]);
    base.publication = publication(4);
    await h.avancer(29_999);
    expect(s.courant()).toBeNull();
    await h.avancer(1);
    expect([servi(s), causes(s), h.enAttente()]).toEqual([['base', 4], [], [1_000]]);
  });

  it('PR04-D8 : une base en avance sur le code est lue et servie, les publications refusées', async () => {
    const base = fausseBase();
    base.migration = { statut: 'base-en-avance' };
    const { s, journal } = monter({ base });
    await s.demarrer();
    expect([servi(s), s.publicationsPermises()]).toEqual([['base', 1], false]);
    expect(journal).toContain('[catalogue] la base est en avance sur le code : lue, publications refusées (PR04-D8)');
  });
});

describe('SVC-1, SVC-3 : sans migration réussie', () => {
  it('SVC-1 : migration en échec : la base n’est jamais lue, la copie servie si elle le peut, publications refusées', async () => {
    const base = fausseBase();
    base.migration = { statut: 'echec', motif: 'migrations, schéma : table oeuvres absente' };
    const { s, h } = monter({ base, copie: copie(1), temoin: temoin(1) });
    await s.demarrer();
    expect([servi(s), causes(s), s.publicationsPermises(), base.lectures]).toEqual([['copie', 1], ['migration-echec', 'origine-copie'], false, 0]);
    await h.avancer(29_000);
    expect([base.migrations, base.lectures, base.lecturesEtat]).toEqual([1, 0, 0]);
    base.migration = { statut: 'ok' };
    await h.avancer(1_000);
    expect([base.migrations, causes(s), s.publicationsPermises()]).toEqual([2, ['origine-copie'], true]);
    // La lecture commence après la réussite : la seconde suivante relit la base (R6).
    await h.avancer(1_000);
    expect([base.lectures, servi(s), causes(s)]).toEqual([1, ['base', 1], []]);
  });

  it('SVC-1 : sans copie servable, 503 ; la cause dit l’étape de la migration', async () => {
    const base = fausseBase();
    base.migration = { statut: 'echec', motif: 'migrations, schéma : table oeuvres absente' };
    const { s } = monter({ base });
    await s.demarrer();
    expect([s.courant(), s.etat().causes]).toEqual([null, [{ cause: 'migration-echec', motif: 'migrations, schéma : table oeuvres absente' }]]);
  });

  it('revue 1 (F-2) : sans rien à servir, migration-echec reste tant que les migrations n’ont pas réussi, même si l’essai suivant trouve la base injoignable', async () => {
    const base = fausseBase();
    base.migration = { statut: 'echec', motif: 'schéma' };
    const { s, h } = monter({ base });
    await s.demarrer();
    base.migration = { statut: 'injoignable', motif: 'i' };
    await h.avancer(30_000);
    expect([s.courant(), causes(s)]).toEqual([null, ['base-perdue', 'migration-echec']]);
    base.migration = { statut: 'ok' };
    await h.avancer(30_000);
    expect(causes(s)).toEqual([]);
  });

  it('PR04-D72 : une migration qui échoue à la connexion range la base dans « injoignable » (base-perdue)', async () => {
    const base = fausseBase();
    base.migration = { statut: 'injoignable', motif: 'migrations, connexion : base : injoignable (ECONNREFUSED)' };
    const { s } = monter({ base, copie: copie(1), temoin: temoin(1) });
    await s.demarrer();
    expect([servi(s), causes(s)]).toEqual([['copie', 1], ['base-perdue', 'origine-copie']]);
  });

  it('SVC-3 : sans migration réussie, aucune requête d’une seconde, seulement l’essai de 30 s, qui recommence par migrer', async () => {
    const base = fausseBase();
    base.migration = { statut: 'injoignable', motif: 'base injoignable' };
    const { s, h } = monter({ base, copie: copie(1), temoin: temoin(1) });
    await s.demarrer();
    expect(h.enAttente()).toEqual([30_000]);
    await h.avancer(95_000);
    expect([base.lecturesEtat, base.lectures, base.migrations, h.enAttente()]).toEqual([0, 0, 4, [25_000]]);
  });

  it('l’échec persistant, servi depuis la copie, garde ses causes à chaque essai ; une connexion perdue devient base-perdue', async () => {
    const base = fausseBase();
    base.migration = { statut: 'echec', motif: 'm' };
    const { s, h } = monter({ base, copie: copie(1), temoin: temoin(1) });
    await s.demarrer();
    base.migration = { statut: 'injoignable', motif: 'i' };
    await h.avancer(30_000);
    expect(causes(s)).toEqual(['base-perdue', 'migration-echec', 'origine-copie']);
    base.migration = { statut: 'echec', motif: 'autre étape' };
    await h.avancer(30_000);
    expect(s.etat().causes.find((c) => c.cause === 'migration-echec')?.motif).toBe('autre étape');
  });
});

describe('SVC-5 (PR04-D33) : chaque minuterie attrape à sa frontière', () => {
  it('SVC-5 : une exception au démarrage : journal avec la pile, cause erreur-interne, l’essai de 30 s replanifié et qui l’efface', async () => {
    const base = fausseBase();
    let lever = true;
    base.migration = async () => { if (lever) throw new Error('défaut injecté'); return { statut: 'ok' }; };
    const { s, h, erreurs, journal } = monter({ base });
    await s.demarrer();
    expect([s.enDemarrage(), causes(s), h.enAttente()]).toEqual([false, ['erreur-interne'], [30_000]]);
    expect((erreurs[0] as Error).stack).toContain('défaut injecté');
    expect(journal).toContain('[catalogue] démarrage : erreur interne, l’instantané est gardé');
    lever = false;
    await h.avancer(30_000);
    expect([servi(s), causes(s)]).toEqual([['base', 1], []]);
  });

  it('SVC-5 : une exception dans la seconde garde l’instantané, pose erreur-interne, et la seconde suivante repart', async () => {
    const { s, h, base, erreurs } = monter();
    await s.demarrer();
    base.etat = async () => { throw new TypeError('défaut de la seconde'); };
    await h.avancer(1_000);
    expect([servi(s), causes(s), h.enAttente(), (erreurs[0] as Error).message]).toEqual([['base', 1], ['erreur-interne'], [1_000], 'défaut de la seconde']);
    base.etat = undefined;
    await h.avancer(1_000);
    expect(causes(s)).toEqual([]);
  });

  it('SVC-5 : une exception de la lecture complète remonte à la frontière : erreur-interne, l’instantané gardé', async () => {
    const { s, h, base, erreurs } = monter();
    await s.demarrer();
    base.etat = { statut: 'lue', numero: 2, empreinte: empreinte(catalogue(2)) };
    base.publication = async () => { throw new RangeError('défaut de la lecture'); };
    await h.avancer(1_000);
    expect([servi(s), causes(s), (erreurs[0] as Error).message, h.enAttente()]).toEqual([['base', 1], ['erreur-interne'], 'défaut de la lecture', [1_000]]);
  });

  it('SVC-5 : un chargement complet qui dépasse 30 s est abandonné : base-perdue, l’instantané gardé, la seconde repart', async () => {
    const { s, h, base } = monter();
    await s.demarrer();
    base.etat = { statut: 'lue', numero: 2, empreinte: empreinte(catalogue(2)) };
    base.publication = () => new Promise(() => undefined);
    const seconde = h.avancer(1_000);
    await new Promise((r) => setImmediate(r));
    expect(h.enAttente()).toEqual([30_000]);
    await h.avancer(30_000);
    await seconde;
    expect([servi(s), s.etat().causes]).toEqual([['base', 1], [{ cause: 'base-perdue', motif: 'chargement abandonné au bout de 30 s' }]]);
    expect(h.enAttente()).toEqual([1_000]);
  });
});

describe('Le service, sa construction et son arrêt', () => {
  it('un service sans ses lecteurs est un défaut du code : TypeError', () => {
    expect(() => new ServiceCatalogue({ source: SRC })).toThrow(TypeError);
    expect(() => new ServiceCatalogue({ source: SRC, acces: fausseBase() })).toThrow(TypeError);
  });

  it('avant la première publication, /.well-known reçoit le numéro 0, l’empreinte vide et la source « base »', () => {
    const { s } = monter();
    expect(s.publicationVide()).toEqual({ numero: 0, empreinte: empreinte({}), source: 'base' });
  });

  it('un service arrêté ne planifie plus rien', async () => {
    const h = horlogeDeTest();
    const s = new ServiceCatalogue({ source: SRC, acces: fausseBase(),lireTemoin: async () => ({ classe: 'absent' }), lireCopie: async () => ({ classe: 'absente' }), minuteries: h.minuteries, journal: { info: () => undefined, erreur: () => undefined } });
    s.arreter();
    await s.demarrer();
    expect([servi(s), causes(s), h.enAttente()]).toEqual([['base', 1], [], []]);
  });

  it('par défaut : setTimeout (sans retenir le processus), la console pour le journal ; arreter annule la minuterie en attente', async () => {
    vi.useFakeTimers();
    // Revue 1 (F-9) : chaque minuterie est relâchée (`unref`), vu par un espion sur l'objet que rend setTimeout.
    const vrai = globalThis.setTimeout;
    const unrefs: ReturnType<typeof vi.fn>[] = [];
    const planif = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void, ms: number) => {
      const minuterie = vrai(f, ms);
      unrefs.push(vi.spyOn(minuterie, 'unref'));
      return minuterie;
    }) as typeof setTimeout);
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const base = fausseBase();
      const s = new ServiceCatalogue({ source: SRC, acces: base, lireTemoin: async () => ({ classe: 'absent' }), lireCopie: async () => ({ classe: 'absente' }) });
      await s.demarrer();
      base.etat = async () => { throw new Error('défaut injecté'); };
      await vi.advanceTimersByTimeAsync(1_000);
      expect([base.lecturesEtat, vi.getTimerCount(), causes(s)]).toEqual([1, 1, ['erreur-interne']]);
      expect([unrefs.length >= 2, unrefs.every((u) => u.mock.calls.length === 1)]).toEqual([true, true]);
      expect(info).toHaveBeenCalledWith(expect.stringContaining('[catalogue] décision, ligne 1 : sert base 1'));
      expect(erreur).toHaveBeenCalledWith('[catalogue] rechargement : erreur interne, l’instantané est gardé', expect.any(Error));
      s.arreter();
      expect(vi.getTimerCount()).toBe(0);
      await s.inactif();
    } finally {
      info.mockRestore();
      erreur.mockRestore();
      planif.mockRestore();
      vi.useRealTimers();
    }
  });
});
