import { describe, it, expect, vi } from 'vitest';
import { envoyerMatrix, notifyReportMatrix, SalonIncertain, SalonMuet } from '../../src/lib/reports/notify.ts';
import type { Report } from '../../src/lib/reports/types.ts';

function makeReport(over: Partial<Report> = {}): Report {
  return {
    id: 'rep-123',
    sourceId: 'un-bon-moment',
    recoId: 'ubm-0042',
    category: 'broken-link',
    details: 'Le lien Deezer ne marche plus',
    submitter: { name: 'Alice', email: undefined, wantCredit: false },
    submittedAt: '2026-07-28T10:00:00.000Z',
    status: 'pending',
    resolvedAt: null,
    resolvedBy: null,
    notes: null,
    ...over,
  };
}

const ENV = {
  RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.fr/',
  RECO_MATRIX_TOKEN: 's3cr3t',
  RECO_MATRIX_ROOM: '!abc:exemple.fr',
};

describe('notifyReportMatrix', () => {
  it('no-op quand la config Matrix est absente', async () => {
    const fetchImpl = vi.fn();
    await notifyReportMatrix(makeReport(), { env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // PR #276 de la V1, portée en BV-4b-2, T1 (9/12/2026) : un signalement part en message ordinaire, qu'Element notifie.
  it('PUT sur l endpoint room-send avec Bearer + contenu m.text (notifié, contrairement à m.notice)', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await notifyReportMatrix(makeReport(), { env: ENV, fetchImpl, txnId: () => 'TXN1' });

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://matrix.exemple.fr/_matrix/client/v3/rooms/!abc%3Aexemple.fr/send/m.room.message/TXN1',
    );
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe('Bearer s3cr3t');
    const content = JSON.parse(init.body);
    expect(content.msgtype).toBe('m.text');
    expect(content.body).toContain('ubm-0042');
    expect(content.body).toContain('Lien mort');
    expect(content.formatted_body).toContain('<strong>');
  });

  it('ne throw jamais si le fetch échoue', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    });
    await expect(
      notifyReportMatrix(makeReport(), { env: ENV, fetchImpl }),
    ).resolves.toBeUndefined();
  });

  it('échappe le HTML des champs (anti-injection)', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await notifyReportMatrix(
      makeReport({ details: 'casse <script>alert(1)</script>' }),
      { env: ENV, fetchImpl, txnId: () => 'T' },
    );
    const content = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(content.formatted_body).toContain('&lt;script&gt;');
    expect(content.formatted_body).not.toContain('<script>');
  });

  it('ne throw pas non plus sur une réponse HTTP en échec (500)', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
    await expect(notifyReportMatrix(makeReport(), { env: ENV, fetchImpl })).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

// PR-07v-4c (PR07v-D20, F2) : l'envoi au salon, sorti de notifyReportMatrix pour les alertes du publieur.
describe('envoyerMatrix', () => {
  const contenu = { msgtype: 'm.notice', body: 'Publication — remise : un texte' };

  it('envoie le contenu tel quel au salon, par PUT, sous le jeton', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await envoyerMatrix(ENV, contenu, { fetchImpl, txnId: () => 'TXN2' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect([url, init.method, init.headers.Authorization, JSON.parse(init.body)]).toEqual([
      'https://matrix.exemple.fr/_matrix/client/v3/rooms/!abc%3Aexemple.fr/send/m.room.message/TXN2', 'PUT', 'Bearer s3cr3t', contenu,
    ]);
  });

  it('sans les trois variables : aucun appel ; une réponse HTTP en échec ou une panne du réseau lèvent, sans le jeton dans le message', async () => {
    const rien = vi.fn();
    await envoyerMatrix({ ...ENV, RECO_MATRIX_ROOM: '' }, contenu, { fetchImpl: rien });
    expect(rien).not.toHaveBeenCalled();
    await expect(envoyerMatrix(ENV, contenu, { fetchImpl: vi.fn(async () => new Response('{}', { status: 503 })) })).rejects.toThrow(/^Matrix : HTTP 503$/);
    await expect(envoyerMatrix(ENV, contenu, { fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed'); }) })).rejects.toThrow(/^Matrix : le serveur ne répond pas, cause TypeError$/);
  });

  it('R-4 : ni l’adresse du serveur ni le salon dans le message d’une erreur : une adresse sans schéma est jugée avant le fetch ; une panne du réseau dit sa cause, pas le texte de l’erreur de fetch', async () => {
    const jamais = vi.fn();
    await expect(envoyerMatrix({ ...ENV, RECO_MATRIX_HOMESERVER: 'matrix.exemple.fr' }, contenu, { fetchImpl: jamais })).rejects.toThrow(/^Matrix : adresse du serveur invalide$/);
    await expect(envoyerMatrix({ ...ENV, RECO_MATRIX_HOMESERVER: 'ftp://matrix.exemple.fr' }, contenu, { fetchImpl: jamais })).rejects.toThrow(/^Matrix : adresse du serveur invalide$/);
    expect(jamais).not.toHaveBeenCalled();
    // Le texte de l'erreur de `fetch` de Node cite l'adresse entière, salon compris (« Failed to parse URL from … »).
    const panne = vi.fn(async () => { throw Object.assign(new TypeError('Failed to parse URL from https://matrix.exemple.fr/_matrix/client/v3/rooms/%21abc%3Aexemple.fr/send/m.room.message/T'), { cause: { code: 'ECONNREFUSED' } }); });
    const erreur = await envoyerMatrix(ENV, contenu, { fetchImpl: panne }).catch((e: Error) => e);
    expect((erreur as Error).message).toBe('Matrix : le serveur ne répond pas, cause ECONNREFUSED');
  });

  it('R-5 : chaque envoi est borné à 10 s : un fetch qui n’aboutit pas échoue quand le signal de 10 s tombe, et le message dit son nom', async () => {
    const delai = new AbortController();
    const minuteur = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(delai.signal);
    try {
      let signalDuFetch: AbortSignal | undefined;
      const muet = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_ok, rejeter) => {
        signalDuFetch = init.signal as AbortSignal;
        signalDuFetch.addEventListener('abort', () => rejeter(signalDuFetch?.reason));
      }));
      const envoi = envoyerMatrix(ENV, contenu, { fetchImpl: muet as unknown as typeof fetch });
      const attendu = expect(envoi).rejects.toThrow(/^Matrix : le serveur ne répond pas, cause TimeoutError$/);
      expect([minuteur.mock.calls, signalDuFetch === delai.signal]).toEqual([[[10_000]], true]);
      delai.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      await attendu;
    } finally {
      minuteur.mockRestore();
    }
  });

  const panneDe = (code: string): TypeError => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code }) });

  it.each<[string, unknown]>([
    ['S5, la borne de 10 s', new DOMException('délai', 'TimeoutError')],
    ['S6, ECONNRESET', panneDe('ECONNRESET')],
    ['S6, EPIPE', panneDe('EPIPE')],
    ['S6, UND_ERR_SOCKET', panneDe('UND_ERR_SOCKET')],
  ])('R2.3b, %s : la requête a pu être reçue : SalonIncertain, qui coupe aussi les envois suivants (SalonMuet)', async (_nom, panne) => {
    const e = await envoyerMatrix(ENV, contenu, { fetchImpl: vi.fn(async () => { throw panne; }) }).catch((x: unknown) => x);
    expect([e instanceof SalonIncertain, e instanceof SalonMuet]).toEqual([true, true]);
  });

  it.each<[string, unknown]>([
    ['ECONNREFUSED', panneDe('ECONNREFUSED')],
    ['ENOTFOUND', panneDe('ENOTFOUND')],
    ['EAI_AGAIN', panneDe('EAI_AGAIN')],
    ['UND_ERR_CONNECT_TIMEOUT', panneDe('UND_ERR_CONNECT_TIMEOUT')],
    ['sans code', new TypeError('fetch failed')],
  ])('R2.3b, S4, %s : la connexion n’a pas abouti : un échec connu, pas un envoi incertain', async (_nom, panne) => {
    const e = await envoyerMatrix(ENV, contenu, { fetchImpl: vi.fn(async () => { throw panne; }) }).catch((x: unknown) => x);
    expect([e instanceof SalonMuet, e instanceof SalonIncertain]).toEqual([true, false]);
  });

  it('R-6 (D169) : rend vrai si l’envoi est parti, faux sans les trois variables (rien n’est parti)', async () => {
    expect(await envoyerMatrix(ENV, contenu, { fetchImpl: vi.fn(async () => new Response('{}')) })).toBe(true);
    expect(await envoyerMatrix({ ...ENV, RECO_MATRIX_TOKEN: undefined }, contenu, { fetchImpl: vi.fn() })).toBe(false);
  });
});
