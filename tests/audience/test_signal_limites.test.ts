/**
 * Tests de `src/lib/audience/signal.mjs` : `POST /api/vue`, l'origine (R-3), les
 * limites d'abus (R-4), l'écriture et minuit (R-13) et l'adresse exclue (R-14).
 *
 * Coupé de `test_signal.test.ts` (tour 1 de revue, PR #224 : fichiers de 500
 * lignes au plus) ; doublures et montage dans `_signal_aide.ts`.
 */
import { describe, expect, it, vi } from 'vitest';

import { ENTETES_OK, envoyer, fabriquer, monter } from './_signal_aide';

describe('POST /api/vue : origine (R-3)', () => {
  it.each([
    ['sans Origin', { host: 'unebonnere.co' }],
    ['sans Host', { origin: 'https://unebonnere.co' }],
    ['autre site', { host: 'unebonnere.co', origin: 'https://exemple.org' }],
    ['Origin illisible', { host: 'unebonnere.co', origin: 'null' }],
    ['Host illisible', { host: 'a b', origin: 'https://unebonnere.co' }],
    ['même hôte mais Sec-Fetch-Site cross-site', { ...ENTETES_OK, 'sec-fetch-site': 'cross-site' }],
    ['même hôte mais Sec-Fetch-Site same-site', { ...ENTETES_OK, 'sec-fetch-site': 'same-site' }],
  ])('%s : 403', async (_nom, entetes) => {
    const { signaler, ecrit } = monter();
    const f = await envoyer(signaler, { entetes, flux: false });
    expect(f.statut()).toBe(403);
    expect(ecrit).toHaveLength(0);
  });

  it('derrière le mandataire, en http et sans SITE_URL : même nom d’hôte = accepté', async () => {
    const avant = process.env.SITE_URL;
    delete process.env.SITE_URL;
    try {
      const { signaler, ecrit } = monter();
      const f = await envoyer(signaler, {
        entetes: {
          host: 'unebonnere.co',
          origin: 'https://unebonnere.co',
          'x-forwarded-proto': 'http',
          'sec-fetch-site': 'same-origin',
        },
      });
      expect(f.statut()).toBe(204);
      expect(ecrit).toHaveLength(1);
    } finally {
      if (avant !== undefined) process.env.SITE_URL = avant;
    }
  });

  it('le port et la casse ne comptent pas, seul le nom d’hôte', async () => {
    const { signaler } = monter();
    const f = await envoyer(signaler, {
      entetes: { host: '127.0.0.1:4402', origin: 'http://127.0.0.1:4402' },
    });
    expect(f.statut()).toBe(204);
    const g = await envoyer(signaler, {
      entetes: { host: 'UneBonneRe.co', origin: 'https://unebonnere.co' },
    });
    expect(g.statut()).toBe(204);
  });
});

describe('POST /api/vue : limites d’abus (R-4)', () => {
  it('un Content-Length annoncé au-delà de 1 Kio : 413 sans rien lire', async () => {
    const { signaler, ecrit } = monter();
    const f = await envoyer(signaler, {
      entetes: { ...ENTETES_OK, 'content-length': '5000' },
      flux: false,
    });
    expect(f.statut()).toBe(413);
    expect(f.res.entetes.Connection).toBe('close');
    expect(ecrit).toHaveLength(0);
  });

  it('un corps qui dépasse 1 Kio en route : 413, coupé sans attendre la fin', async () => {
    const { signaler, ecrit } = monter();
    const f = fabriquer({ flux: false });
    const fin = signaler(f.req, f.res);
    await Promise.resolve();
    f.req.emit('data', Buffer.alloc(600));
    f.req.emit('data', Buffer.alloc(600));
    await fin;
    expect(f.statut()).toBe(413);
    expect(f.req.listenerCount('data')).toBe(0);
    expect(ecrit).toHaveLength(0);
  });

  it('un corps de 1 Kio pile passe la limite (puis échoue sur le JSON, pas sur la taille)', async () => {
    const { signaler } = monter();
    const f = await envoyer(signaler, { corps: 'x'.repeat(1024) });
    expect(f.statut()).toBe(400);
  });

  it('un corps qui n’arrive pas en 5 s : 408', async () => {
    // Horloge simulée (F15, BV-1) : le délai de 5 s est joué tel quel, sans attente réelle.
    vi.useFakeTimers();
    try {
      const { signaler, ecrit } = monter();
      const f = fabriquer({ flux: false });
      const fin = signaler(f.req, f.res);
      await vi.advanceTimersByTimeAsync(4999);
      expect(f.statut()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await fin;
      expect(f.statut()).toBe(408);
      expect(f.req.listenerCount('data')).toBe(0);
      expect(ecrit).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('une erreur de flux ou un client parti : rien écrit, aucune réponse, aucune exception', async () => {
    for (const evenement of ['error', 'aborted']) {
      const { signaler, ecrit } = monter();
      const f = fabriquer({ flux: false });
      const fin = signaler(f.req, f.res);
      await Promise.resolve();
      f.req.emit(evenement, new Error('coupé'));
      await fin;
      expect(f.statut()).toBeUndefined();
      expect(ecrit).toHaveLength(0);
      // Un `error` tardif, après la fin, ne doit pas lever.
      expect(() => f.req.emit('error', new Error('tard'))).not.toThrow();
    }
  });

  it('au 31e signal de la minute pour une même empreinte : 429 ; la minute suivante repart', async () => {
    let t = Date.parse('2026-11-27T10:20:00Z');
    const { signaler, ecrit } = monter({ horloge: () => t });
    for (let i = 0; i < 30; i++) expect((await envoyer(signaler)).statut()).toBe(204);
    expect((await envoyer(signaler)).statut()).toBe(429);
    expect(ecrit).toHaveLength(30);
    t += 60_000;
    expect((await envoyer(signaler)).statut()).toBe(204);
  });

  it('la limite est par empreinte : un autre visiteur n’est pas touché', async () => {
    const { signaler } = monter();
    for (let i = 0; i < 31; i++) await envoyer(signaler);
    const autre = await envoyer(signaler, {
      entetes: { ...ENTETES_OK, 'x-forwarded-for': '198.51.100.7' },
    });
    expect(autre.statut()).toBe(204);
  });

  it('sans sel, la limite se fait sur l’adresse, qui n’est jamais écrite', async () => {
    const { signaler } = monter({ sel: null, parMinute: 1 });
    const avant = process.env.RECO_AUDIENCE_SALT;
    delete process.env.RECO_AUDIENCE_SALT;
    try {
      expect((await envoyer(signaler)).statut()).toBe(204);
      expect((await envoyer(signaler)).statut()).toBe(429);
    } finally {
      if (avant !== undefined) process.env.RECO_AUDIENCE_SALT = avant;
    }
  });

  it('sans sel ni adresse, tous partagent une même clé : la limite tient quand même', async () => {
    const { signaler } = monter({ sel: null, parMinute: 1 });
    const avant = process.env.RECO_AUDIENCE_SALT;
    delete process.env.RECO_AUDIENCE_SALT;
    try {
      const f1 = fabriquer();
      f1.req.socket = {};
      await signaler(f1.req, f1.res);
      const f2 = fabriquer();
      f2.req.socket = {};
      await signaler(f2.req, f2.res);
      expect([f1.statut(), f2.statut()]).toEqual([204, 429]);
    } finally {
      if (avant !== undefined) process.env.RECO_AUDIENCE_SALT = avant;
    }
  });

  it('la table de limitation est bornée : la plus ancienne entrée tombe', async () => {
    const { signaler } = monter({ maxEmpreintes: 2, parMinute: 1 });
    const depuis = (ip: string) => ({ ...ENTETES_OK, 'x-forwarded-for': ip });
    await envoyer(signaler, { entetes: depuis('10.0.0.1') });
    await envoyer(signaler, { entetes: depuis('10.0.0.2') });
    await envoyer(signaler, { entetes: depuis('10.0.0.3') }); // 10.0.0.1 tombe
    // 10.0.0.1 a été oubliée : elle repart de zéro, au lieu d'un 429.
    expect((await envoyer(signaler, { entetes: depuis('10.0.0.1') })).statut()).toBe(204);
    // 10.0.0.3 est encore là, et son quota est épuisé.
    expect((await envoyer(signaler, { entetes: depuis('10.0.0.3') })).statut()).toBe(429);
  });

  it('plafond de lignes du jour : au-delà, 204 sans écrire, journalisé une seule fois', async () => {
    const { signaler, ecrit, journal } = monter({ maxLignesJour: 2, parMinute: 100 });
    for (let i = 0; i < 5; i++) expect((await envoyer(signaler)).statut()).toBe(204);
    expect(ecrit).toHaveLength(2);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    expect(journal.warn.mock.calls[0][0]).toContain('plafond');
  });

  it('plafond de lignes du jour : les fins ont leur compteur, elles ne privent pas les pages vues', async () => {
    const { signaler, ecrit, journal } = monter({ maxLignesJour: 2, parMinute: 100 });
    const fin = JSON.stringify({ nature: 'fin', chemin: '/a-propos', tranche: '1-5min', interagi: false });
    for (let i = 0; i < 4; i++) await envoyer(signaler, { corps: fin });
    expect(ecrit.filter((e) => e.ligne.nature === 'fin')).toHaveLength(2);

    // Le plafond des fins est atteint : la page vue s'écrit quand même, jusqu'à son propre plafond.
    for (let i = 0; i < 3; i++) await envoyer(signaler);
    expect(ecrit.filter((e) => e.ligne.nature === 'signal')).toHaveLength(2);
    expect(journal.warn).toHaveBeenCalledTimes(2); // une fois par compteur
  });

  it('plafond de lignes du jour : sans méthode warn, aucune exception', async () => {
    const { signaler } = monter({ maxLignesJour: 0, journal: {} });
    expect((await envoyer(signaler)).statut()).toBe(204);
  });
});

describe('POST /api/vue : écriture et minuit (R-13)', () => {
  // Écart à la V1 (BV-1, 7/12/2026) : l'écriture impossible répond 503, plus 204.
  it('écriture refusée (false) : 503 à chaque échec, une seule ligne au journal (F4, F8)', async () => {
    const { signaler, journal, ecrit } = monter({ ecrire: () => false, parMinute: 100 });
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    expect(journal.warn.mock.calls[0][0]).toContain('503');
    expect(ecrit).toHaveLength(0);
  });

  it('au plus une ligne par jour UTC pour les échecs, même séparés par une réussite ; le lendemain en dit une autre (BV-1, revue, tour 2)', async () => {
    let marche = false;
    let heure = Date.parse('2026-11-27T10:20:30Z');
    const { signaler, journal } = monter({ ecrire: () => marche, parMinute: 100, horloge: () => heure });
    await envoyer(signaler);
    await envoyer(signaler);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    marche = true;
    expect((await envoyer(signaler)).statut()).toBe(204);
    marche = false;
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    heure = Date.parse('2026-11-28T00:00:05Z');
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn).toHaveBeenCalledTimes(2);
    expect(journal.warn.mock.calls[1][0]).toContain('2026-11-28');
    await envoyer(signaler);
    expect(journal.warn).toHaveBeenCalledTimes(2);
  });

  it('un `ecrire` qui lève ne donne qu’une ligne au journal par échec, cause comprise (BV-1, revue, tour 2)', async () => {
    const { signaler, journal } = monter({
      ecrire: () => {
        throw new Error('disque plein');
      },
      parMinute: 100,
    });
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    expect(journal.warn.mock.calls[0].join(' ')).toContain('disque plein');
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn).toHaveBeenCalledTimes(1);
  });

  it('un échec d’écriture ne compte pas dans le plafond du jour : l’écriture reprise répond 204', async () => {
    let marche = false;
    const ecrire = vi.fn(() => marche);
    const { signaler } = monter({ ecrire, parMinute: 100, maxLignesJour: 1 });
    expect((await envoyer(signaler)).statut()).toBe(503);
    marche = true;
    expect((await envoyer(signaler)).statut()).toBe(204);
    expect(ecrire).toHaveBeenCalledTimes(2);
    // Une ligne écrite : le plafond de 1 est atteint, 204 sans appeler l'écriture.
    expect((await envoyer(signaler)).statut()).toBe(204);
    expect(ecrire).toHaveBeenCalledTimes(2);
  });

  it('écriture qui lève : journalisée, et 503', async () => {
    const { signaler, journal } = monter({
      ecrire: () => {
        throw new Error('disque plein');
      },
    });
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn.mock.calls[0].join(' ')).toContain('disque plein');
  });

  it('écriture qui lève sans message : journalisée avec la valeur brute', async () => {
    const { signaler, journal } = monter({
      ecrire: () => {
        throw 'boum';
      },
    });
    expect((await envoyer(signaler)).statut()).toBe(503);
    expect(journal.warn.mock.calls[0].join(' ')).toContain('boum');
  });

  it('erreur inattendue : journalisée, 500', async () => {
    const { signaler, journal } = monter({
      horloge: () => {
        throw new Error('horloge cassée');
      },
    });
    const f = await envoyer(signaler);
    expect(f.statut()).toBe(500);
    expect(journal.error).toHaveBeenCalledTimes(1);
  });

  it('erreur inattendue après l’envoi de la réponse : journalisée, pas de seconde réponse', async () => {
    const erreur = vi.fn();
    const { signaler } = monter({ journal: { warn: () => {}, error: erreur } });
    const f = fabriquer();
    const codes: number[] = [];
    const ecrireEntete = f.res.writeHead.bind(f.res);
    f.res.writeHead = (c: number, e: any) => {
      codes.push(c);
      ecrireEntete(c, e);
    };
    f.res.end = () => {
      throw new Error('socket fermée');
    };
    await signaler(f.req, f.res);
    expect(codes).toEqual([204]);
    expect(erreur).toHaveBeenCalledTimes(1);
  });

  it('erreur inattendue qui n’est pas une Error : journalisée telle quelle', async () => {
    const { signaler, journal } = monter({
      horloge: () => {
        throw 'texte brut';
      },
    });
    expect((await envoyer(signaler)).statut()).toBe(500);
    expect(journal.error.mock.calls[0].join(' ')).toContain('texte brut');
  });

  it('erreur inattendue sans méthode error sur le journal : aucune exception', async () => {
    const { signaler } = monter({
      journal: {},
      horloge: () => {
        throw new Error('x');
      },
    });
    expect((await envoyer(signaler)).statut()).toBe(500);
  });

  it('une requête sans en-têtes : refusée proprement (403)', async () => {
    const { signaler } = monter();
    const f = fabriquer({ flux: false });
    delete f.req.headers;
    await signaler(f.req, f.res);
    expect(f.statut()).toBe(403);
  });

  it('minuit UTC : le fichier du jour, l’empreinte et le plafond changent ensemble', async () => {
    let t = Date.parse('2026-11-27T23:59:59.900Z');
    const { signaler, ecrit, journal } = monter({ horloge: () => t, maxLignesJour: 1 });
    await envoyer(signaler); // écrit, plafond du 27 atteint
    await envoyer(signaler); // refusé : plafond journalisé
    t = Date.parse('2026-11-28T00:00:00.100Z');
    await envoyer(signaler); // nouveau jour : compteur remis à zéro
    expect(ecrit).toHaveLength(2);
    const [avant, apres] = ecrit.map((e) => e.ligne);
    expect(avant.ts.slice(0, 10)).toBe('2026-11-27');
    expect(apres.ts.slice(0, 10)).toBe('2026-11-28');
    expect(apres.visiteur).not.toBe(avant.visiteur);
    expect(journal.warn).toHaveBeenCalledTimes(1);
  });
});

describe('adresse exclue (R-14, 27/11/2026)', () => {
  it('répond 204 sans rien écrire ni compter', async () => {
    const { signaler, ecrit } = monter({ exclut: (ip: string) => ip === '203.0.113.9' });
    const f = await envoyer(signaler);
    expect(f.statut()).toBe(204);
    expect(ecrit).toHaveLength(0);
  });

  it('une autre adresse est comptée', async () => {
    const { signaler, ecrit } = monter({ exclut: () => false });
    await envoyer(signaler);
    expect(ecrit).toHaveLength(1);
  });

  it('une adresse exclue passe quand même après les contrôles d’origine : sans Origin, 403', async () => {
    const { signaler } = monter({ exclut: () => true });
    const f = await envoyer(signaler, { entetes: {} });
    expect(f.statut()).toBe(403);
  });
});
