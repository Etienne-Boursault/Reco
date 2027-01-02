/**
 * CLE-1 (plan PR-07v § 7.1 ; `03` § 7.1, `04` § 4 ; H3) : la clé privée de venus, PKCS#8 chiffrée
 * en AES-256, et sa phrase dans un fichier à part. Les clés sont générées ici, jamais lues ailleurs.
 */
import { Buffer } from 'node:buffer';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chargerCle, dechiffrerCle, ErreurCle } from '../../src/publieur/cle.ts';

const PHRASE = 'phrase-de-test-tres-longue';
const dossier = mkdtempSync(join(tmpdir(), 'publieur-cle-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

const ecrire = (nom: string, texte: string): string => {
  const p = join(dossier, nom);
  writeFileSync(p, texte);
  return p;
};
const chiffree = (type: 'ed25519' | 'rsa', phrase = PHRASE) => generateKeyPairSync(type as 'ed25519', {
  ...(type === 'rsa' ? { modulusLength: 2048 } : {}),
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: phrase },
});
const ED = chiffree('ed25519');
const CLE = ecrire('venus.pem', ED.privateKey);
const PHRASE_LF = ecrire('phrase-lf', `${PHRASE}\n`);

/** Le message du refus, ou « chargée ». */
function refus(cle: string, phrase: string): string {
  try {
    chargerCle(cle, phrase);
    return 'chargée';
  } catch (e) {
    if (!(e instanceof ErreurCle)) throw e;
    return e.message;
  }
}

describe('CLE-1 : la clé de venus', () => {
  it('CLE-1 (H3) : une clé Ed25519 PKCS#8 chiffrée en AES-256 et sa phrase (un saut de ligne final, ou CRLF, ou aucun) scellent', () => {
    for (const phrase of [PHRASE_LF, ecrire('phrase-crlf', `${PHRASE}\r\n`), ecrire('phrase-nue', PHRASE)]) {
      const cle = chargerCle(CLE, phrase);
      expect([cle.type, cle.asymmetricKeyType]).toEqual(['private', 'ed25519']);
      expect(verify(null, Buffer.from('x'), ED.publicKey, sign(null, Buffer.from('x'), cle))).toBe(true);
    }
  });

  it('CLE-1 : une phrase fausse, des fichiers absents, une clé RSA, une clé en clair, une phrase vide : refus, sans la phrase ni un octet du fichier', () => {
    const rsa = ecrire('rsa.pem', chiffree('rsa').privateKey);
    const claire = ecrire('claire.pem', generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    const abimee = ecrire('abimee.pem', ED.privateKey.replace(/\n[A-Za-z0-9+/]{10}/, '\nAAAAAAAAAA'));
    const fausse = ecrire('fausse', 'une-autre-phrase\n');
    const vus = {
      phrase: refus(CLE, fausse),
      cle: refus(join(dossier, 'absente.pem'), PHRASE_LF),
      fichierPhrase: refus(CLE, join(dossier, 'absente')),
      rsa: refus(rsa, PHRASE_LF),
      claire: refus(claire, PHRASE_LF),
      abimee: refus(abimee, PHRASE_LF),
      vide: refus(CLE, ecrire('vide', '\n')),
    };
    expect(vus).toEqual({
      phrase: 'la clé de venus ne se lit pas : la phrase ne la déchiffre pas, ou le fichier est abîmé',
      cle: 'la clé de venus ne se lit pas : le fichier de la clé (RECO_PUBLICATION_CLE_FICHIER) ne se lit pas (ENOENT)',
      fichierPhrase: 'la clé de venus ne se lit pas : le fichier de la phrase (RECO_PUBLICATION_PHRASE_FICHIER) ne se lit pas (ENOENT)',
      rsa: 'la clé de venus ne se lit pas : ce n’est pas une clé Ed25519',
      claire: 'la clé de venus ne se lit pas : ce n’est pas une clé PKCS#8 chiffrée, en PEM',
      abimee: 'la clé de venus ne se lit pas : la phrase ne la déchiffre pas, ou le fichier est abîmé',
      vide: 'la clé de venus ne se lit pas : la phrase est vide',
    });
    const octets = readFileSync(CLE, 'utf8').split('\n').filter((l) => l.length > 8 && !l.startsWith('-----'));
    for (const m of Object.values(vus)) {
      expect(m).not.toContain(PHRASE);
      expect(m).not.toContain('une-autre-phrase');
      for (const l of octets) expect(m).not.toContain(l.slice(0, 8));
    }
  });
});

describe('dechiffrerCle (PR07c-D20) : la règle de la clé, partagée avec le poste', () => {
  const message = (pem: string, phrase: string, nom: string): string => {
    try {
      dechiffrerCle(pem, phrase, nom);
      return 'ouverte';
    } catch (e) {
      if (!(e instanceof ErreurCle)) throw e;
      return e.message;
    }
  };

  it('ouvre la clé avec sa phrase', () => {
    expect(dechiffrerCle(ED.privateKey, PHRASE, 'du poste').asymmetricKeyType).toBe('ed25519');
  });

  it('une phrase fausse n’ouvre pas la clé ; le message nomme l’appareil et ne cite ni la phrase ni le fichier', () => {
    const m = message(ED.privateKey, 'une-phrase-fausse-de-test', 'du poste');
    expect(m).toBe('la clé du poste ne se lit pas : la phrase ne la déchiffre pas, ou le fichier est abîmé');
    expect(m).not.toContain('une-phrase-fausse-de-test');
  });

  it('une clé en clair, une phrase vide, une clé RSA : refus, au nom de l’appareil', () => {
    const claire = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect(message(claire, PHRASE, 'du poste')).toBe('la clé du poste ne se lit pas : ce n’est pas une clé PKCS#8 chiffrée, en PEM');
    expect(message(ED.privateKey, '', 'du poste')).toBe('la clé du poste ne se lit pas : la phrase est vide');
    expect(message(chiffree('rsa').privateKey, PHRASE, 'du poste')).toBe('la clé du poste ne se lit pas : ce n’est pas une clé Ed25519');
  });
});
