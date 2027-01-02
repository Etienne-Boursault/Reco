/**
 * La configuration de l'écoute du publieur (plan PR-07b § 1.3 et § 5.3 ; PR07b-D3, D4, D25, D26, D33) :
 * - VECT-UI-TS : `RECO_PUBLICATION_UI` jouée par la table commune `tests/fixtures/interrupteur-ui.json` (F2, Python la
 *   joue dans `tests/test_review_publier_garde.py`) ;
 * - JETON-T : le fichier du jeton jugé par la table commune `tests/fixtures/jeton-ecoute.json` (Python : JETON-PY, 07b-6) ;
 * - CONF-E1 : une variable fausse nomme la variable, jamais sa valeur ;
 * - FIXT-OCTETS : les fixtures croisées sont `-text` pour Git, et `jeton-ecoute.json` n'a aucun CR (F13).
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lireConfigurationEcoute } from '../../src/publieur/configurationEcoute.ts';
import type { DependancesDroits } from '../../src/publieur/configurationEcoute.ts';
import { demarrer } from '../../src/publieur/ecoute.ts';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURES = join(RACINE, 'tests', 'fixtures');
const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const DOSSIER = mkdtempSync(join(tmpdir(), 'conf-ecoute-'));

/** Un fichier de jeton jetable, au contenu donné, écrit en octets UTF-8. */
function fichierJeton(contenu: string): string {
  const f = join(mkdtempSync(join(DOSSIER, 'j-')), 'jeton');
  writeFileSync(f, contenu, { encoding: 'utf8', mode: 0o600 }); // S-6 : 0600, sinon l'écoute refuse hors Windows
  return f;
}

const bonnes = (): Record<string, string | undefined> => ({
  RECO_PUBLICATION_UI: '1',
  RECO_PUBLICATION_ECOUTE_PORT: '8765',
  RECO_PUBLICATION_JETON_FICHIER: fichierJeton(`${JETON}\n`),
  RECO_PUBLICATION_ECOUTE_SOURCE: 'venus',
  RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE: '/chaine/output',
  RECO_PUBLICATION_DOSSIER: '/publication',
});

/** D16 : les tests du port jouent la plateforme `win32`, la seule qui l'admette ; sous Linux, l'écoute n'ouvre que la socket (SOC-1). */
const WIN: DependancesDroits = { plateforme: 'win32', stat: () => ({ mode: 0o100666 }) };

/** La lecture, et les lignes qu'elle a écrites au journal. */
function lire(env: Record<string, string | undefined>): { r: ReturnType<typeof lireConfigurationEcoute>; lignes: string[] } {
  const lignes: string[] = [];
  return { r: lireConfigurationEcoute(env, (l) => void lignes.push(l), WIN), lignes };
}

const SOCKET = '/ecoute/ecoute.sock';
/** L'environnement d'une écoute Linux : la socket, et aucun port. */
const bonnesSocket = (): Record<string, string | undefined> => ({ ...bonnes(), RECO_PUBLICATION_ECOUTE_PORT: undefined, RECO_PUBLICATION_ECOUTE_SOCKET: SOCKET });

describe('la configuration de l’écoute', () => {
  it('lit les variables une fois : port en nombre, jeton sans sa fin de ligne, source, sortie de la chaîne, dossier, publication active', () => {
    const { r, lignes } = lire({ ...bonnes(), RECO_PUBLICATION: '1' });
    expect(r).toEqual({ statut: 'lue', conf: { port: 8765, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false } });
    expect(lignes).toEqual([]);
  });

  it('D29 : sous RECO_PUBLICATION coupée (absente, 0 ou autre), l’écoute se lance et sait la publication coupée ; une valeur inconnue est dite sans sa valeur', () => {
    for (const v of [undefined, '0']) {
      const r = lire({ ...bonnes(), RECO_PUBLICATION: v }).r;
      expect(r.statut === 'lue' && r.conf.publicationCoupee).toBe(true);
    }
    const { r, lignes } = lire({ ...bonnes(), RECO_PUBLICATION: 'zz-faux' });
    expect(r.statut === 'lue' && r.conf.publicationCoupee).toBe(true);
    expect(lignes).toEqual(['[publieur] RECO_PUBLICATION ne vaut ni 0 ni 1 : la publication est coupée']);
  });
});

describe('VECT-UI-TS (PR07b-D4) : la table commune de RECO_PUBLICATION_UI', () => {
  const table = JSON.parse(readFileSync(join(FIXTURES, 'interrupteur-ui.json'), 'utf8')) as { variable: string; cas: { valeur: string | null; ouverte: boolean }[] };

  it('chaque cas : seule la valeur exacte 1 ouvre ; fermée, rien d’autre n’est lu', () => {
    expect(table.variable).toBe('RECO_PUBLICATION_UI');
    expect(table.cas.length).toBeGreaterThanOrEqual(11);
    for (const c of table.cas) {
      const r = lire({ ...bonnes(), RECO_PUBLICATION_UI: c.valeur ?? undefined }).r;
      expect({ valeur: c.valeur, ouverte: r.statut !== 'ecran-coupe' }).toEqual({ valeur: c.valeur, ouverte: c.ouverte });
      if (!c.ouverte) expect(r).toEqual({ statut: 'ecran-coupe' });
    }
    // Fermée, aucune autre variable n'est jugée : l'environnement vide ne donne aucune erreur.
    expect(lire({}).r).toEqual({ statut: 'ecran-coupe' });
  });
});

describe('JETON-T (PR07b-D3) : la table commune du fichier du jeton', () => {
  const table = JSON.parse(readFileSync(join(FIXTURES, 'jeton-ecoute.json'), 'utf8')) as { variable: string; cas: { nom: string; contenu: string; jeton: string | null }[] };

  it('chaque cas, écrit en octets dans un fichier : le jeton lu, ou une erreur qui nomme la variable sans le contenu', () => {
    expect(table.variable).toBe('RECO_PUBLICATION_JETON_FICHIER');
    expect(table.cas.length).toBeGreaterThanOrEqual(19);
    for (const c of table.cas) {
      const r = lire({ ...bonnes(), RECO_PUBLICATION_JETON_FICHIER: fichierJeton(c.contenu) }).r;
      const lu = r.statut === 'lue' ? r.conf.jeton : null;
      expect({ nom: c.nom, jeton: lu }).toEqual({ nom: c.nom, jeton: c.jeton });
      if (c.jeton === null) {
        expect(r).toEqual({ statut: 'erreur', erreurs: [{ variable: 'RECO_PUBLICATION_JETON_FICHIER', motif: 'attendu 43 caractères base64url (32 octets), suivis au plus d’une fin de ligne' }] });
      }
    }
  });
});

describe('SOURCE-T (PR07b-6, T1-7, F2) : la forme de la source, par la table commune que le client de l’écran joue aussi', () => {
  const table = JSON.parse(readFileSync(join(FIXTURES, 'source-ecoute.json'), 'utf8')) as { variable: string; cas: { nom: string; source: string; valide: boolean }[] };

  it('chaque cas : la source est gardée, ou la variable est nommée', () => {
    expect(table.variable).toBe('RECO_PUBLICATION_ECOUTE_SOURCE');
    expect(table.cas.length).toBeGreaterThanOrEqual(16);
    for (const c of table.cas) {
      const r = lire({ ...bonnes(), RECO_PUBLICATION_ECOUTE_SOURCE: c.source }).r;
      expect({ nom: c.nom, valide: r.statut === 'lue' }).toEqual({ nom: c.nom, valide: c.valide });
      if (!c.valide) expect(r.statut === 'erreur' && r.erreurs.map((e) => e.variable)).toEqual(['RECO_PUBLICATION_ECOUTE_SOURCE']); // le motif d'une valeur vide est « absente ou vide »
    }
  });
});

describe('CONF-E1 (PR07b-D26) : une variable fausse est nommée, jamais sa valeur', () => {
  const SECRET = 'zzSecretAneJamaisEcrire';

  it.each([
    ['RECO_PUBLICATION_ECOUTE_PORT', '0', 'attendu un port de 1 à 65535, écrit en chiffres'],
    ['RECO_PUBLICATION_ECOUTE_PORT', '65536', 'attendu un port de 1 à 65535, écrit en chiffres'],
    ['RECO_PUBLICATION_ECOUTE_PORT', '080', 'attendu un port de 1 à 65535, écrit en chiffres'],
    ['RECO_PUBLICATION_ECOUTE_PORT', `8080${SECRET}`, 'attendu un port de 1 à 65535, écrit en chiffres'],
    ['RECO_PUBLICATION_ECOUTE_PORT', undefined, 'absente ou vide'],
    ['RECO_PUBLICATION_JETON_FICHIER', undefined, 'absente ou vide'],
    ['RECO_PUBLICATION_JETON_FICHIER', `jetons/${SECRET}`, 'attendu un chemin absolu'],
    ['RECO_PUBLICATION_JETON_FICHIER', join(DOSSIER, SECRET), 'le fichier ne se lit pas (ENOENT)'],
    ['RECO_PUBLICATION_ECOUTE_SOURCE', `Pas_Bonne${SECRET}`, 'attendu le format des sources (minuscules, chiffres, tirets ; 64 au plus)'],
    ['RECO_PUBLICATION_ECOUTE_SOURCE', '', 'absente ou vide'],
    ['RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE', `output/${SECRET}`, 'attendu un chemin absolu'],
    ['RECO_PUBLICATION_DOSSIER', `publication/${SECRET}`, 'attendu un chemin absolu'],
  ])('%s = %j : l’erreur nomme la variable et la forme attendue', (variable, valeur, motif) => {
    const r = lire({ ...bonnes(), [variable]: valeur }).r;
    expect(r).toEqual({ statut: 'erreur', erreurs: [{ variable, motif }] });
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it('un jeton de 42 caractères est refusé, et le contenu du fichier n’est jamais dans l’erreur', () => {
    const court = `${SECRET}${JETON}`.slice(0, 42);
    const r = lire({ ...bonnes(), RECO_PUBLICATION_JETON_FICHIER: fichierJeton(court) }).r;
    expect(r.statut).toBe('erreur');
    expect(JSON.stringify(r)).not.toContain(court.slice(0, 10));
  });

  it('toutes les fausses sont rendues d’un coup, dans l’ordre des variables', () => {
    const r = lire({ RECO_PUBLICATION_UI: '1' }).r;
    expect(r.statut === 'erreur' && r.erreurs.map((e) => e.variable)).toEqual([
      'RECO_PUBLICATION_ECOUTE_PORT', 'RECO_PUBLICATION_JETON_FICHIER', 'RECO_PUBLICATION_ECOUTE_SOURCE', 'RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE', 'RECO_PUBLICATION_DOSSIER',
    ]);
  });
});

describe('ECR-1 (S-6, 25/11) : hors Windows, un jeton lisible ou écrivable par d’autres est refusé (plateforme et stat injectés)', () => {
  const refus = (mode: string) => ({
    statut: 'erreur',
    erreurs: [{ variable: 'RECO_PUBLICATION_JETON_FICHIER', motif: `le fichier du jeton est lisible ou écrivable par d’autres (mode ${mode}) : chmod 600 sur ce fichier` }],
  });
  const avec = (plateforme: NodeJS.Platform, mode: number) => lireConfigurationEcoute(plateforme === 'win32' ? bonnes() : bonnesSocket(), undefined, { plateforme, stat: () => ({ mode }) });

  it.each([
    ['640', 0o100640], // lisible par le groupe
    ['604', 0o100604], // lisible par les autres
    ['620', 0o100620], // écrivable par le groupe
    ['602', 0o100602], // écrivable par les autres
    ['660', 0o100660],
    ['004', 0o100004], // le zéro de tête du mode affiché
  ])('mode %s : refusé, avec le mode, la variable et le remède, et aucune configuration rendue', (affiche, mode) => {
    expect(avec('linux', mode)).toEqual(refus(affiche));
  });

  it.each([['600', 0o100600], ['400', 0o100400]])('mode %s : l’écoute démarre', (_affiche, mode) => {
    expect(avec('linux', mode).statut).toBe('lue');
  });

  it('sous win32, aucun contrôle : un mode 0666 démarre', () => {
    expect(avec('win32', 0o100666).statut).toBe('lue');
  });

  it('un stat qui échoue refuse, par son code seul', () => {
    const r = lireConfigurationEcoute(bonnesSocket(), undefined, { plateforme: 'linux', stat: () => { throw Object.assign(new Error('chemin secret'), { code: 'EACCES' }); } });
    expect(r).toEqual({ statut: 'erreur', erreurs: [{ variable: 'RECO_PUBLICATION_JETON_FICHIER', motif: 'les droits du fichier ne se lisent pas (EACCES)' }] });
  });
});

describe.skipIf(process.platform === 'win32')('ECR-2 (S-6, Linux) : le même contrôle sur un vrai fichier, avec un vrai chmod', () => {
  const env = (mode: number) => {
    const f = fichierJeton(`${JETON}\n`);
    chmodSync(f, mode);
    return { ...bonnesSocket(), RECO_PUBLICATION_JETON_FICHIER: f, RECO_PUBLICATION: '1' };
  };

  it.each([['640', 0o640], ['604', 0o604]])('mode %s : demarrer rend 2, nomme le remède et n’écoute rien', async (affiche, mode) => {
    const lignes: string[] = [];
    let ecoutes = 0;
    const code = await demarrer(env(mode), { ecrire: (l) => void lignes.push(l), ecouter: () => (ecoutes++, Promise.reject(new Error('ne doit pas être appelé'))) });
    expect(code).toBe(2);
    expect(ecoutes).toBe(0);
    expect(lignes).toEqual([`[ecoute] variables fausses : RECO_PUBLICATION_JETON_FICHIER (le fichier du jeton est lisible ou écrivable par d’autres (mode ${affiche}) : chmod 600 sur ce fichier)`]);
  });

  it('0600 : la configuration est lue', () => {
    expect(lireConfigurationEcoute(env(0o600)).statut).toBe('lue');
  });
});

describe('SOC-1 (S-2, D16) : hors Windows l’écoute n’ouvre que la socket, sous Windows que le port (plateforme injectée)', () => {
  const droits = (plateforme: NodeJS.Platform): DependancesDroits => ({ plateforme, stat: () => ({ mode: 0o100600 }) });
  const sur = (plateforme: NodeJS.Platform, env: Record<string, string | undefined>) => lireConfigurationEcoute(env, undefined, droits(plateforme));
  const MAL = 'écoute mal configurée : ';
  const PORT = 'RECO_PUBLICATION_ECOUTE_PORT';
  const SOCK = 'RECO_PUBLICATION_ECOUTE_SOCKET';

  it('hors Windows, le port seul : refusé, « écoute mal configurée », qui nomme la socket à poser', () => {
    expect(sur('linux', bonnes())).toEqual({ statut: 'erreur', erreurs: [{ variable: PORT, motif: `${MAL}hors Windows, l’écoute n’ouvre plus de port ; poser ${SOCK} à la place` }] });
  });

  it('hors Windows, la socket seule : acceptée, sans port', () => {
    const r = sur('linux', bonnesSocket());
    expect(r).toEqual({ statut: 'lue', conf: { socket: SOCKET, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: true } });
    expect(r.statut === 'lue' && r.conf.port).toBeUndefined();
  });

  it('hors Windows, le port et la socket ensemble : refusés, sans la valeur du port', () => {
    const r = sur('linux', { ...bonnes(), RECO_PUBLICATION_ECOUTE_SOCKET: SOCKET });
    expect(r).toEqual({ statut: 'erreur', erreurs: [{ variable: PORT, motif: `${MAL}le port et la socket sont posés ensemble ; hors Windows, seule ${SOCK} est admise` }] });
    expect(JSON.stringify(r)).not.toContain('8765');
  });

  it('hors Windows, ni port ni socket : la socket est dite absente', () => {
    expect(sur('linux', { ...bonnes(), RECO_PUBLICATION_ECOUTE_PORT: undefined })).toEqual({ statut: 'erreur', erreurs: [{ variable: SOCK, motif: 'absente ou vide' }] });
  });

  it('hors Windows, une socket au chemin relatif : refusée', () => {
    expect(sur('linux', { ...bonnesSocket(), RECO_PUBLICATION_ECOUTE_SOCKET: 'ecoute.sock' })).toEqual({ statut: 'erreur', erreurs: [{ variable: SOCK, motif: 'attendu un chemin absolu' }] });
  });

  it('sous Windows, le port est accepté même si la socket est posée ; la socket seule laisse le port absent', () => {
    const r = sur('win32', { ...bonnes(), RECO_PUBLICATION_ECOUTE_SOCKET: SOCKET });
    expect(r.statut === 'lue' && [r.conf.port, r.conf.socket]).toEqual([8765, undefined]);
    expect(sur('win32', bonnesSocket())).toEqual({ statut: 'erreur', erreurs: [{ variable: PORT, motif: 'absente ou vide' }] });
  });

  it('hors Windows, toutes les fausses sont rendues d’un coup, la socket d’abord', () => {
    const r = sur('linux', { RECO_PUBLICATION_UI: '1' });
    expect(r.statut === 'erreur' && r.erreurs.map((e) => e.variable)).toEqual([SOCK, 'RECO_PUBLICATION_JETON_FICHIER', 'RECO_PUBLICATION_ECOUTE_SOURCE', 'RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE', 'RECO_PUBLICATION_DOSSIER']);
  });
});

describe('FIXT-OCTETS (F13) : les fixtures croisées gardent leurs octets', () => {
  it('Git ne convertit pas leurs fins de ligne : l’attribut text est unset', () => {
    const chemins = ['tests/fixtures/jeton-ecoute.json', 'tests/fixtures/interrupteur-ui.json', 'tests/fixtures/ecoute/ecran-200.json', 'tests/fixtures/tls/autorite-de-test.pem'];
    const sortie = execFileSync('git', ['check-attr', 'text', '--', ...chemins], { cwd: RACINE, encoding: 'utf8' });
    expect(sortie.trim().split('\n')).toEqual(chemins.map((c) => `${c}: text: unset`));
  });

  it('jeton-ecoute.json, lu en octets, n’a aucun CR', () => {
    expect(readFileSync(join(FIXTURES, 'jeton-ecoute.json')).includes(0x0d)).toBe(false);
  });
});
