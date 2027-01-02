/**
 * La configuration des routes de publication (`03` § 7.1 ; plan PR-07
 * § 4.3.1, PR07-D23 ; § 5.3, CONF-1 à CONF-3) : `RECO_PUBLICATION_CLES`,
 * `RECO_PUBLICATION_REMISE` et `RECO_PUBLICATION_MESURE`, lues par
 * `lirePublication`. Une erreur nomme la variable et le rang de l'entrée,
 * jamais la valeur (`04` § 4).
 */
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { lirePublication } from '../../../src/server/publication/configuration.ts';
import { controlerRequete } from '../../../src/server/publication/guichet.ts';
import { contexte, enveloppe, issue, POSTE, scellee, VENUS } from './aidesGuichet.ts';

/** Le `x` JWK (43 caractères base64url) d'une clé publique Ed25519. */
const xDe = (cle: unknown): string => (cle as { export(o: object): { x: string } }).export({ format: 'jwk' }).x;
const X_VENUS = xDe(contexte().cles.get(VENUS));
const X_POSTE = xDe(contexte().cles.get(POSTE));
const X_AUTRE = xDe(generateKeyPairSync('ed25519').publicKey);
/** Le même texte, son dernier caractère aux deux bits de fin non nuls : `Buffer.from` le lirait pareil. */
const nonStrict = (x: string): string => x.slice(0, 42) + ({ A: 'B', E: 'F', I: 'J', M: 'N', Q: 'R', U: 'V', Y: 'Z', c: 'd', g: 'h', k: 'l', o: 'p', s: 't', w: 'x', '0': '1', '4': '5', '8': '9' } as Record<string, string>)[x[42]];

const juste = `${VENUS}=${X_VENUS};${POSTE}=${X_POSTE}`;

describe('CONF-1 : RECO_PUBLICATION_CLES', () => {
  it('CONF-1 : absente, aucune route ; juste, deux clés, chacune lue à l’identique', () => {
    expect(lirePublication({})).toEqual({ statut: 'absente' });
    const r = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: VENUS, RECO_PUBLICATION_MESURE: '335389,1680962' });
    if (r.statut !== 'ok') throw new Error(`attendu ok : ${JSON.stringify(r)}`);
    expect([...r.cles.keys()]).toEqual([VENUS, POSTE]);
    expect([xDe(r.cles.get(VENUS)), xDe(r.cles.get(POSTE))]).toEqual([X_VENUS, X_POSTE]);
    expect([...r.remise]).toEqual([VENUS]);
    expect(r.limites).toEqual({ compresse: 1_341_556, decompresse: 6_723_848 });
    expect(r.avertissements).toEqual([]);
  });

  const fausses: [string, string, number | undefined][] = [
    ['vide', '', undefined],
    ['une espace', `${VENUS} =${X_VENUS}`, 1],
    ['une entrée vide après un « ; »', `${VENUS}=${X_VENUS};`, 2],
    ['un nom en double', `${VENUS}=${X_VENUS};${VENUS}=${X_POSTE}`, 2],
    ['une clé en double', `${VENUS}=${X_VENUS};${POSTE}=${X_VENUS}`, 2],
    ['une clé de 31 octets', `${VENUS}=${X_VENUS.slice(0, 42)}`, 1],
    ['une clé de 33 octets', `${VENUS}=${X_VENUS}AA`, 1],
    ['un base64url non strict (bits de fin non nuls)', `${POSTE}=${X_POSTE};${VENUS}=${nonStrict(X_AUTRE)}`, 2],
    ['un nom hors format', `Venus=${X_VENUS}`, 1],
  ];
  for (const [quoi, texte, rang] of fausses) {
    it(`CONF-1 : ${quoi} : l’erreur nomme la variable et le rang, jamais la valeur`, () => {
      const r = lirePublication({ RECO_PUBLICATION_CLES: texte, RECO_PUBLICATION_REMISE: VENUS });
      expect(r.statut).toBe('erreur');
      expect(r).toMatchObject({ variable: 'RECO_PUBLICATION_CLES', ...(rang === undefined ? {} : { rang }) });
      expect((r as { rang?: number }).rang).toBe(rang);
      const dit = JSON.stringify(r);
      for (const x of [X_VENUS, X_POSTE, X_AUTRE, X_VENUS.slice(0, 42), nonStrict(X_AUTRE)]) expect(dit).not.toContain(x);
    });
  }
});

describe('CONF-2 : RECO_PUBLICATION_REMISE', () => {
  it('CONF-2 : absente, aucune clé ne remet et le journal le dit ; vide, ou un nom absent des clés : erreur ; juste : lue', () => {
    const absente = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_MESURE: '335389,1680962' });
    expect(absente).toMatchObject({ statut: 'ok', avertissements: ['RECO_PUBLICATION_REMISE absente : aucune clé ne peut sceller une remise'] });
    expect([...(absente as { remise: Set<string> }).remise]).toEqual([]);
    expect(lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: '' })).toEqual({ statut: 'erreur', variable: 'RECO_PUBLICATION_REMISE', motif: 'vide' });
    expect(lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: `${VENUS};autre` }))
      .toEqual({ statut: 'erreur', variable: 'RECO_PUBLICATION_REMISE', rang: 2, motif: 'nom absent de RECO_PUBLICATION_CLES' });
    const deux = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: `${VENUS};${POSTE}`, RECO_PUBLICATION_MESURE: '335389,1680962' });
    expect([...(deux as { remise: Set<string> }).remise]).toEqual([VENUS, POSTE]);
  });

  it('CONF-2 : RECO_PUBLICATION_MESURE absente ou mal formée : les plafonds seuls, et un avertissement sans la valeur', () => {
    const absente = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: VENUS });
    expect(absente).toMatchObject({ limites: { compresse: 8_388_608, decompresse: 33_554_432 }, avertissements: ['RECO_PUBLICATION_MESURE absente : les plafonds s’appliquent seuls'] });
    const mal = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: VENUS, RECO_PUBLICATION_MESURE: '335389;x' });
    expect((mal as { avertissements: string[] }).avertissements).toEqual(['RECO_PUBLICATION_MESURE mal formée : attendu deux entiers positifs <compressé>,<décompressé> ; les plafonds s’appliquent seuls']);
  });

  it('CONF-5 (PR07-D106) : la mesure lue est gardée pour etat ; absente, null ; mal formée, null et mesureMalFormee', () => {
    const avec = (mesure?: string) => lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: VENUS, RECO_PUBLICATION_MESURE: mesure });
    expect(avec('335389,1680962')).toMatchObject({ mesure: { compresse: 335_389, decompresse: 1_680_962 }, mesureMalFormee: false });
    expect(avec()).toMatchObject({ mesure: null, mesureMalFormee: false });
    expect(avec('335389;x')).toMatchObject({ mesure: null, mesureMalFormee: true });
  });
});

describe('CONF-3 : la configuration se relit à chaque création', () => {
  it('CONF-3 : une clé retirée, la configuration relue (le redémarrage) : un envoi qu’elle scelle reçoit 401', async () => {
    const avant = lirePublication({ RECO_PUBLICATION_CLES: juste, RECO_PUBLICATION_REMISE: VENUS });
    const apres = lirePublication({ RECO_PUBLICATION_CLES: `${VENUS}=${X_VENUS}`, RECO_PUBLICATION_REMISE: VENUS });
    const sous = (r: unknown): ReturnType<typeof contexte> => contexte({ cles: (r as { cles: ReturnType<typeof contexte>['cles'] }).cles });
    const scelleePoste = (): ReturnType<typeof scellee> => scellee('etat', { env: enveloppe('etat', undefined, { cleId: POSTE }), cle: POSTE });
    expect(issue(await controlerRequete(scelleePoste(), 'etat', sous(avant)))).toBe('ok');
    expect(issue(await controlerRequete(scelleePoste(), 'etat', sous(apres)))).toBe('401 cle-inconnue');
  });
});
