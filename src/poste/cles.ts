/**
 * La clé du poste (plan PR-07c § 4.1, § 5) : `cle creer` génère une clé Ed25519, la chiffre, l'écrit et la relit.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D20 (24/11/2026) : la phrase fait 20 signes au moins et 1 024 octets au plus. Node ne la protège que par
 *   2 048 tours de PBKDF2 : elle doit être générée. `scrypt` est écarté, le fichier ne s'ouvrirait plus avec `openssl` ;
 * - PR07c-D22 (24/11/2026) : `poste.json` s'écrit **avant** la clé. Une coupure entre les deux laisse un `poste.json`
 *   seul, que la relance réécrit ; aucune commande de réparation n'est nécessaire ;
 * - la clé naît d'un **lien dur** du temporaire (plan § 4.1, K9) : le lien échoue si la cible existe, et garde les droits,
 *   qu'une copie exclusive reprendrait sous Windows du dossier ;
 * - sous Windows, `icacls` et `whoami` se lancent par leur chemin complet et sans shell : un nom nu chercherait d'abord
 *   dans le dossier courant. Leur sortie, traduite selon la langue du système, n'est lue que pour le compte et ses droits ;
 * - un échec remet `poste.json` à son contenu d'avant : il peut porter l'adresse d'une clé déplacée à la main ;
 * - aucun message ne cite la phrase, un octet de la clé, ni le message de `crypto` ou d'`icacls`.
 */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { existsSync, linkSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { dechiffrerCle, ErreurCle } from '../publieur/cle.ts';
import { formeSource } from '../publieur/configuration.ts';
import { ecrireAtomique, effacerFichier, ErreurDossier, raisonDe } from '../publieur/dossier.ts';
import { visible } from './correction.ts';
import { ecrirePoste, estOrigine, fichiersDuPoste, prendreVerrou } from './dossier.ts';
import type { Poste } from './dossier.ts';
import { exigerTerminal, lirePhrase } from './saisie.ts';
import type { Clavier } from './saisie.ts';

/** Un refus avant toute écriture définitive (argument, phrase, clé déjà là) : la commande sort en 2. */
export class CleRefusee extends ErreurDossier {
  readonly sortie = 2;
}

export type DemandeCle = { dossier: string; poste: Poste; entree: Clavier; ecrire: (texte: string) => void; horloge: () => number };

/** Ce que les tests remplacent : le système, la génération, le lien, les écritures. */
export interface OperationsCle {
  plateforme: string;
  lancer: (programme: string, args: readonly string[], dossier: string) => string;
  modeDe: (fichier: string) => number;
  generer: (phrase: string) => { publicKey: string; privateKey: string };
  lier: (de: string, vers: string) => void;
  effacer: (fichier: string) => void;
  ecrirePoste: (dossier: string, poste: Poste) => void;
}

export const OPERATIONS: OperationsCle = {
  plateforme: process.platform,
  lancer: (programme, args, dossier) => execFileSync(programme, args, { cwd: dossier, encoding: 'latin1', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 30_000 }),
  modeDe: (f) => statSync(f).mode,
  generer: (passphrase) => generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
  }),
  lier: linkSync,
  effacer: effacerFichier,
  ecrirePoste,
};

const PHRASE_MIN_SIGNES = 20;
const PHRASE_MAX_OCTETS = 1024;

function jugerArguments(p: Poste): void {
  for (const [option, valeur] of [['--id', p.cleId], ['--source', p.source]]) {
    const juge = formeSource(valeur);
    if ('motif' in juge) throw new CleRefusee(`${option} : ${juge.motif}`);
  }
  if (!estOrigine(p.url)) throw new CleRefusee('--url : attendu l’origine du site, en http ou https, sans chemin');
}

/** Lance un programme de Windows par son chemin complet ; son message n'est pas repris. */
function appeler(o: OperationsCle, exe: string, args: readonly string[], dossier: string): string {
  const racine = process.env.SystemRoot;
  if (!racine) throw new ErreurDossier('SystemRoot n’est pas défini : les droits de la clé ne se posent pas');
  try {
    return o.lancer(join(racine, 'System32', exe), args, dossier);
  } catch (e) {
    const x = e as { code?: unknown; status?: unknown };
    throw new ErreurDossier(`${exe} a échoué (${String(x.code ?? x.status)})`);
  }
}

function compteCourant(o: OperationsCle, dossier: string): { nom: string; sid: string } {
  const m = /^"(.+)","(S-1-[\d-]+)"$/.exec(appeler(o, 'whoami.exe', ['/user', '/fo', 'csv', '/nh'], dossier).trim());
  if (m === null) throw new ErreurDossier('le compte courant ne se lit pas : les droits de la clé ne se posent pas');
  return { nom: m[1], sid: m[2] };
}

/** POSIX : le `0600` est posé à l'ouverture. Windows : héritage retiré, contrôle total au seul compte courant. */
function restreindre(f: string, o: OperationsCle): void {
  if (o.plateforme !== 'win32') return;
  const { sid } = compteCourant(o, dirname(f));
  appeler(o, 'icacls.exe', [basename(f), '/inheritance:r', '/grant:r', `*${sid}:F`], dirname(f));
}

/** Relit les droits ; sous Windows, une seule entrée, le compte courant en contrôle total, sans héritage. */
function exigerDroits(f: string, o: OperationsCle): void {
  const nom = basename(f);
  if (o.plateforme !== 'win32') {
    const mode = o.modeDe(f) & 0o777;
    if (mode !== 0o600) throw new ErreurDossier(`${nom} : droits ${mode.toString(8)} au lieu de 600`);
    return;
  }
  const compte = compteCourant(o, dirname(f));
  // La dernière ligne est le bilan, traduit : elle ne se lit pas. Le nom du fichier est celui passé à icacls, sans accent.
  const [premiere = '', ...suite] = appeler(o, 'icacls.exe', [nom], dirname(f)).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, -1);
  const entree = premiere.startsWith(`${nom} `) ? premiere.slice(nom.length + 1).trim().toLowerCase() : '';
  if (suite.length > 0 || ![`${compte.nom}:(f)`.toLowerCase(), `${compte.sid}:(f)`.toLowerCase()].includes(entree)) {
    throw new ErreurDossier(`${nom} : droits inattendus (icacls)`);
  }
}

async function phraseConfirmee(q: DemandeCle): Promise<string> {
  const phrase = await lirePhrase(q.entree, q.ecrire, `Phrase secrète (${PHRASE_MIN_SIGNES} signes au moins, générée par ton gestionnaire ; rien ne s’affiche) : `);
  q.ecrire('\n');
  const encore = await lirePhrase(q.entree, q.ecrire, 'Encore une fois : ');
  q.ecrire('\n');
  if (phrase !== encore) throw new CleRefusee('les deux saisies diffèrent : aucune clé n’est créée');
  if ([...phrase].length < PHRASE_MIN_SIGNES) throw new CleRefusee(`la phrase fait moins de ${PHRASE_MIN_SIGNES} signes : génère-la avec ton gestionnaire ; aucune clé n’est créée`);
  if (Buffer.byteLength(phrase, 'utf8') > PHRASE_MAX_OCTETS) throw new CleRefusee('la phrase dépasse 1 024 octets : aucune clé n’est créée');
  return phrase;
}

const dejaLa = (cle: string): CleRefusee => new CleRefusee(`une clé existe déjà : pour en changer, déplace ce fichier (${cle})`);
const publiqueX = (k: KeyObject): string => k.export({ format: 'jwk' }).x as string;

/** K4 à K10 ; rend la clé publique. Chaque écriture ajoute son retrait, joué si une étape suivante échoue. */
function installer(q: DemandeCle, phrase: string, o: OperationsCle): string {
  const { cle, poste } = fichiersDuPoste(q.dossier);
  const provisoire = join(q.dossier, `.cle-${randomBytes(6).toString('hex')}.tmp`);
  const retraits: [string, () => void][] = [];
  try {
    const paire = o.generer(phrase);
    const x = publiqueX(createPublicKey(paire.publicKey));
    writeFileSync(provisoire, '', { flag: 'wx', mode: 0o600 });
    retraits.unshift([provisoire, () => o.effacer(provisoire)]);
    restreindre(provisoire, o);
    exigerDroits(provisoire, o); // K6 : relu sur le fichier encore vide, avant d'y mettre la clé.
    writeFileSync(provisoire, paire.privateKey, { flag: 'r+', flush: true });
    if (publiqueX(createPublicKey(dechiffrerCle(readFileSync(provisoire, 'utf8'), phrase, 'du poste'))) !== x) {
      throw new ErreurDossier('la relecture de la clé ne rend pas la même clé publique : aucune clé n’est créée');
    }
    const avant = existsSync(poste) ? readFileSync(poste) : undefined;
    o.ecrirePoste(q.dossier, q.poste);
    retraits.unshift([poste, () => (avant === undefined ? o.effacer(poste) : ecrireAtomique(poste, avant))]);
    try {
      o.lier(provisoire, cle);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') throw dejaLa(cle);
      throw new ErreurDossier(`${cle} : le lien dur ne se crée pas (${String(code)}) ; mets le dossier sur un disque NTFS`);
    }
    retraits.unshift([cle, () => o.effacer(cle)]);
    o.effacer(provisoire);
    exigerDroits(cle, o);
    return x;
  } catch (e) {
    const restes = retraits.flatMap(([f, retirer]) => {
      try {
        retirer();
        return [];
      } catch {
        return [f]; // Dit à l'utilisateur juste en dessous : ce fichier reste à retirer.
      }
    });
    if (restes.length > 0) throw new ErreurDossier(`la clé n’est pas créée, et ces fichiers restent à retirer à la main : ${restes.join(', ')} (cause première : ${visible(raisonDe(e))})`);
    if (e instanceof ErreurDossier || e instanceof ErreurCle) throw e;
    throw new ErreurDossier(`la clé n’est pas créée (${String((e as NodeJS.ErrnoException).code ?? 'erreur')})`);
  }
}

/** `reco-poste cle creer` : plan § 4.1, K0 à K11. Une clé déjà là n'est jamais écrasée. */
export async function creerCle(q: DemandeCle, operations: Partial<OperationsCle> = {}): Promise<void> {
  const o: OperationsCle = { ...OPERATIONS, ...operations };
  jugerArguments(q.poste);
  exigerTerminal(q.entree);
  const rendre = prendreVerrou(q.dossier, q.horloge);
  try {
    const { cle } = fichiersDuPoste(q.dossier);
    if (existsSync(cle)) throw dejaLa(cle);
    const x = installer(q, await phraseConfirmee(q), o);
    q.ecrire([
      `Clé créée, chiffrée : ${cle}`,
      'À ajouter dans RECO_PUBLICATION_CLES, dans le Manager :',
      `${q.poste.cleId}=${x}`,
      'Puis redémarre l’application. D’ici là, le site répondra « clé inconnue ».',
      'Garde ta phrase dans ton gestionnaire de mots de passe.',
      '',
    ].join('\n'));
  } finally {
    rendre();
  }
}
