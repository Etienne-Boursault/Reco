/**
 * La clé privée de venus (`03` § 7.1 ; plan PR-07v § 3) : un fichier PEM PKCS#8 chiffré (AES-256),
 * Ed25519, et sa phrase dans un fichier à part, montés dans le seul conteneur `publication`.
 *
 * Choix qui peuvent surprendre (PR-07v-1, 18/11) :
 * - aucun refus ne cite l'erreur de `crypto`, ni la phrase, ni un octet des fichiers ; un fichier
 *   qui ne se lit pas est dit par sa variable et le code de l'erreur (`ENOENT`) (`04` § 4) ;
 * - PR07v-D59 : une clé en clair est refusée, même avec une phrase : `03` § 7.1 veut le fichier
 *   chiffré, et `createPrivateKey` accepterait sans rien dire une phrase sur une clé en clair ;
 * - PR07v-D60 : un seul saut de ligne final (LF ou CRLF) est retiré du fichier de la phrase, celui
 *   qu'y laisse un éditeur ou `echo` ; une phrase vide est refusée ;
 * - PR07c-D20 (24/11/2026) : `dechiffrerCle` est la seule règle d'ouverture, pour venus comme pour le poste, dont
 *   le nom paramètre le message.
 */
import type { KeyObject } from 'node:crypto';
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';

export class ErreurCle extends Error {}

const refus = (raison: string, nom = 'de venus'): ErreurCle => new ErreurCle(`la clé ${nom} ne se lit pas : ${raison}`);

function lire(chemin: string, quoi: string): string {
  try {
    return readFileSync(chemin, 'utf8');
  } catch (e) {
    throw refus(`le fichier ${quoi} ne se lit pas (${String((e as NodeJS.ErrnoException).code)})`);
  }
}

/** La clé privée Ed25519 de venus, déchiffrée par sa phrase ; une `ErreurCle` qui ne dit rien du contenu. */
export function chargerCle(fichier: string, fichierPhrase: string): KeyObject {
  const pem = lire(fichier, 'de la clé (RECO_PUBLICATION_CLE_FICHIER)');
  const phrase = lire(fichierPhrase, 'de la phrase (RECO_PUBLICATION_PHRASE_FICHIER)').replace(/\r?\n$/, '');
  return dechiffrerCle(pem, phrase, 'de venus');
}

/** Ouvre une clé Ed25519 PKCS#8 chiffrée ; `nom` (« de venus », « du poste ») dit de quel appareil parle le refus. */
export function dechiffrerCle(pem: string, phrase: string, nom: string): KeyObject {
  if (!pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) throw refus('ce n’est pas une clé PKCS#8 chiffrée, en PEM', nom);
  if (phrase === '') throw refus('la phrase est vide', nom);
  let cle: KeyObject;
  try {
    cle = createPrivateKey({ key: pem, format: 'pem', passphrase: phrase });
  } catch {
    // Le message de `crypto` n'est pas repris : il pourrait citer le fichier.
    throw refus('la phrase ne la déchiffre pas, ou le fichier est abîmé', nom);
  }
  if (cle.asymmetricKeyType !== 'ed25519') throw refus('ce n’est pas une clé Ed25519', nom);
  return cle;
}
