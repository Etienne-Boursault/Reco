/**
 * La clé du poste (plan PR-07c § 4.1, § 5 ; PR07c-D20, D22). Chaque test génère sa clé jetable dans un dossier temporaire,
 * tape au travers d'un faux terminal, et joue l'arrêt à chaque étape : aucune clé ni phrase réelle.
 */
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CleRefusee, creerCle, OPERATIONS } from '../../src/poste/cles.ts';
import type { OperationsCle } from '../../src/poste/cles.ts';
import { ecrirePoste, lirePoste, prendreVerrou, VerrouTenu } from '../../src/poste/dossier.ts';
import { SaisieInterrompue } from '../../src/poste/saisie.ts';
import { dechiffrerCle } from '../../src/publieur/cle.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { lireCles } from '../../src/server/publication/configuration.ts';

const PHRASE = 'phrase-jetable-de-test-0123';
const POSTE = { url: 'https://site.example', cleId: 'poste-2026-11', source: 'poste' };
const AUTRE_POSTE = { url: 'https://autre.example', cleId: 'poste-2026-10', source: 'ancienne' };
const SID = 'S-1-5-21-1-2-3-1001';
const QUESTION = 'Phrase secrète (20 signes au moins, générée par ton gestionnaire ; rien ne s’affiche) : ';

type Faux = PassThrough & { isTTY?: boolean; isRaw: boolean; setRawMode: (m: boolean) => unknown };

let d: string;
beforeEach(() => { d = join(mkdtempSync(join(tmpdir(), 'poste-cles-')), 'poste'); });
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(join(d, '..'), { recursive: true, force: true });
});

const clePem = (): string => join(d, 'cle.pem');
const posteJson = (): string => join(d, 'poste.json');
const fichiers = (): string[] => (existsSync(d) ? readdirSync(d).sort() : []);

/** Un faux terminal : chaque question reçoit la saisie suivante. */
function terminal(saisies: string[] = [PHRASE, PHRASE]) {
  const entree = new PassThrough() as Faux;
  entree.isTTY = true;
  entree.isRaw = false;
  entree.setRawMode = (m) => { entree.isRaw = m; return entree; };
  const sortie: string[] = [];
  const ecrire = (t: string): void => {
    sortie.push(t);
    if (/^(Phrase|Encore)/.test(t)) entree.write(`${saisies.shift() ?? ''}\n`);
  };
  return { entree, ecrire, sortie };
}

/** POSIX simulé : `0600` partout, sur toutes les plateformes de test (F13). */
const posix = (o: Partial<OperationsCle> = {}): Partial<OperationsCle> => ({ plateforme: 'linux', modeDe: () => 0o600, ...o });

function lancer(t: ReturnType<typeof terminal>, o: Partial<OperationsCle> = posix(), poste = POSTE): Promise<void> {
  return creerCle({ dossier: d, poste, entree: t.entree, ecrire: t.ecrire, horloge: () => 0 }, o);
}

async function echec(saisies: string[] | undefined, o: Partial<OperationsCle> = posix(), poste = POSTE) {
  const t = terminal(saisies);
  const e = await lancer(t, o, poste).then(() => undefined, (x: unknown) => x) as Error & { sortie?: number };
  expect(e).toBeInstanceOf(Error);
  expect(e.message).not.toContain(PHRASE);
  expect(t.sortie.join('')).not.toContain(PHRASE);
  return { e, t };
}

const publiqueDe = (ligne: string): string => ligne.slice(ligne.indexOf('=') + 1);
const ligneCle = (t: ReturnType<typeof terminal>): string => {
  const l = t.sortie.join('').split('\n');
  return l[l.indexOf('À ajouter dans RECO_PUBLICATION_CLES, dans le Manager :') + 1];
};

describe('K11 : une clé créée', () => {
  it('se relit avec sa phrase, et `lireCles` du site lit sa ligne, avec la même clé publique', async () => {
    const t = terminal();
    await lancer(t);
    const privee = dechiffrerCle(readFileSync(clePem(), 'utf8'), PHRASE, 'du poste');
    const ligne = ligneCle(t);
    expect(ligne.startsWith('poste-2026-11=')).toBe(true);
    const lues = lireCles(ligne) as Map<string, import('node:crypto').KeyObject>;
    expect(lues).toBeInstanceOf(Map);
    expect(lues.get('poste-2026-11')?.export({ format: 'jwk' }).x).toBe(
      privee.export({ format: 'jwk' }).x,
    );
    expect(lirePoste(d)).toEqual(POSTE);
    expect(fichiers()).toEqual(['cle.pem', 'poste.json']);
  });

  it('dit, dans l’ordre, les deux questions, le fichier, la ligne et la marche à suivre', async () => {
    const t = terminal();
    await lancer(t);
    const ligne = ligneCle(t);
    expect(t.sortie.join('')).toBe([
      QUESTION,
      'Encore une fois : ',
      `Clé créée, chiffrée : ${clePem()}`,
      'À ajouter dans RECO_PUBLICATION_CLES, dans le Manager :',
      ligne,
      'Puis redémarre l’application. D’ici là, le site répondra « clé inconnue ».',
      'Garde ta phrase dans ton gestionnaire de mots de passe.',
      '',
    ].join('\n'));
    expect(publiqueDe(ligne)).toHaveLength(43);
  });

  it('la clé est chiffrée sur le disque, et la phrase n’y est pas', async () => {
    await lancer(terminal());
    const texte = readFileSync(clePem(), 'utf8');
    expect(texte.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')).toBe(true);
    for (const f of fichiers()) expect(readFileSync(join(d, f), 'utf8')).not.toContain(PHRASE);
  });

  it('sur le vrai système (droits POSIX ou icacls), la clé naît avec ses droits restreints', async () => {
    const t = terminal();
    await creerCle({ dossier: d, poste: POSTE, entree: t.entree, ecrire: t.ecrire, horloge: () => 0 });
    expect(dechiffrerCle(readFileSync(clePem(), 'utf8'), PHRASE, 'du poste').asymmetricKeyType).toBe('ed25519');
    expect(fichiers()).toEqual(['cle.pem', 'poste.json']);
  });
});

describe('K0 : les arguments', () => {
  it.each([
    ['id', { ...POSTE, cleId: 'Poste 1' }, '--id : attendu le format des sources (minuscules, chiffres, tirets ; 64 au plus)'],
    ['source', { ...POSTE, source: 'a/b' }, '--source : attendu le format des sources (minuscules, chiffres, tirets ; 64 au plus)'],
    ['url', { ...POSTE, url: 'https://site.example/chemin' }, '--url : attendu l’origine du site, en http ou https, sans chemin'],
  ])('%s hors de sa forme : sortie 2, rien demandé, aucun dossier', async (_n, poste, message) => {
    const { e, t } = await echec(undefined, posix(), poste);
    expect([e.message, e.sortie]).toEqual([message, 2]);
    expect(t.sortie).toEqual([]);
    expect(existsSync(d)).toBe(false);
  });

  it.each([
    'https://site.example', 'http://site.example:8080', 'https://site.example/', 'https://site.example/a', 'ftp://site.example',
    'https://u:p@site.example', 'https://site.example?x=1', 'https://site.example#x', 'HTTPS://site.example', 'site.example', '',
  ])('F2 : %s est jugée comme `ecrirePoste` la juge', async (url) => {
    const accepte = (() => {
      try {
        ecrirePoste(join(d, '..'), { ...POSTE, url });
        return true;
      } catch (x) {
        if (!(x instanceof ErreurDossier)) throw x;
        return false;
      }
    })();
    const t = terminal();
    const e = await lancer(t, posix(), { ...POSTE, url }).then(() => undefined, (x: unknown) => x as Error);
    expect(e === undefined).toBe(accepte);
    // Le refus vient de K0, avant la phrase : `ecrirePoste`, à K8, masquerait une règle plus large.
    if (!accepte) expect([e?.message, t.sortie]).toEqual(['--url : attendu l’origine du site, en http ou https, sans chemin', []]);
  });
});

describe('K1 : le terminal, puis le verrou', () => {
  it('sans vrai terminal : sortie 2, avant de poser le verrou', async () => {
    const t = terminal();
    t.entree.isTTY = false;
    const e = await lancer(t).then(() => undefined, (x: unknown) => x);
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(existsSync(d)).toBe(false);
  });

  it('un verrou tenu : la commande refuse, ne demande rien, et laisse le verrou', async () => {
    const rendre = prendreVerrou(d, () => 0, 4242);
    const { e, t } = await echec(undefined);
    expect(e).toBeInstanceOf(VerrouTenu);
    expect(t.sortie).toEqual([]);
    expect(fichiers()).toEqual(['.verrou']);
    rendre();
  });

  it('Ctrl-C pendant la saisie : sortie 2, verrou rendu, rien d’écrit', async () => {
    const { e } = await echec(['\x03']);
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(fichiers()).toEqual([]);
  });
});

describe('K2 : une clé existante', () => {
  it('n’est jamais écrasée, et rien n’est demandé', async () => {
    mkdirSync(d);
    writeFileSync(clePem(), 'la clé d’avant');
    const { e, t } = await echec(undefined);
    expect(e).toBeInstanceOf(CleRefusee);
    expect([e.message, e.sortie]).toEqual([`une clé existe déjà : pour en changer, déplace ce fichier (${clePem()})`, 2]);
    expect(t.sortie).toEqual([]);
    expect(readFileSync(clePem(), 'utf8')).toBe('la clé d’avant');
    expect(fichiers()).toEqual(['cle.pem']);
  });
});

describe('K3 : la phrase (PR07c-D20)', () => {
  it.each([
    ['différentes', [PHRASE, `${PHRASE}x`], 'les deux saisies diffèrent : aucune clé n’est créée'],
    ['19 signes', ['a'.repeat(19), 'a'.repeat(19)], 'la phrase fait moins de 20 signes : génère-la avec ton gestionnaire ; aucune clé n’est créée'],
    ['19 signes sur 4 octets (38 unités UTF-16)', ['😀'.repeat(19), '😀'.repeat(19)], 'la phrase fait moins de 20 signes : génère-la avec ton gestionnaire ; aucune clé n’est créée'],
    ['1 025 octets en « é » et un « a »', [`${'é'.repeat(512)}a`, `${'é'.repeat(512)}a`], 'la phrase dépasse 1 024 octets : aucune clé n’est créée'],
    ['vide', ['', ''], 'la phrase fait moins de 20 signes : génère-la avec ton gestionnaire ; aucune clé n’est créée'],
  ])('%s : sortie 2, rien d’écrit', async (_n, saisies, message) => {
    const { e } = await echec(saisies);
    expect([e.message, e.sortie]).toEqual([message, 2]);
    expect(fichiers()).toEqual([]);
  });

  it.each([
    ['20 signes', 'a'.repeat(20)],
    ['1 024 octets en « é » (512 signes)', 'é'.repeat(512)],
  ])('%s : admise, et la clé s’ouvre avec elle', async (_n, phrase) => {
    await lancer(terminal([phrase, phrase]));
    expect(dechiffrerCle(readFileSync(clePem(), 'utf8'), phrase, 'du poste').asymmetricKeyType).toBe('ed25519');
  });
});

describe('K4 à K7 : avant toute écriture définitive', () => {
  it('K4 : la génération échoue : sortie 1, le message ne reprend pas celui de crypto', async () => {
    const { e } = await echec(undefined, posix({ generer: () => { throw new Error(`crypto: ${PHRASE}`); } }));
    expect([e.message, e.sortie]).toEqual(['la clé n’est pas créée (erreur)', undefined]);
    expect(fichiers()).toEqual([]);
  });

  it('K6 : des droits faux sur le temporaire, encore vide : ni clé, ni poste.json, ni temporaire', async () => {
    const tailles: number[] = [];
    const { e } = await echec(undefined, posix({ modeDe: (f) => { tailles.push(readFileSync(f).length); return 0o644; } }));
    expect(e.message).toMatch(/^\.cle-[0-9a-f]{12}\.tmp : droits 644 au lieu de 600/);
    expect(tailles).toEqual([0]);
    expect(fichiers()).toEqual([]);
  });

  it('K7 : une clé qui ne s’ouvre pas avec la phrase : ni clé, ni poste.json', async () => {
    const autre = () => generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'une-autre-phrase-de-test' },
    });
    const { e } = await echec(undefined, posix({ generer: autre }));
    expect(e.message).toBe('la clé du poste ne se lit pas : la phrase ne la déchiffre pas, ou le fichier est abîmé');
    expect(fichiers()).toEqual([]);
  });

  it('K7 : une clé relue dont la clé publique diffère : ni clé, ni poste.json', async () => {
    const gen = (passphrase: string) => generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
    });
    const { e } = await echec(undefined, posix({ generer: (p) => ({ privateKey: gen(p).privateKey, publicKey: gen(p).publicKey }) }));
    expect(e.message).toBe('la relecture de la clé ne rend pas la même clé publique : aucune clé n’est créée');
    expect(fichiers()).toEqual([]);
  });
});

describe('K8 à K10 : l’ordre d’écriture (PR07c-D22)', () => {
  it('K8 : poste.json ne s’écrit pas : la clé n’existe pas', async () => {
    const { e } = await echec(undefined, posix({ ecrirePoste: () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); } }));
    expect(e.message).toBe('la clé n’est pas créée (ENOSPC)');
    expect(fichiers()).toEqual([]);
  });

  it('poste.json est écrit avant la clé', async () => {
    const vu: boolean[] = [];
    await lancer(terminal(), posix({ ecrirePoste: (r, p) => { vu.push(existsSync(clePem())); ecrirePoste(r, p); } }));
    expect(vu).toEqual([false]);
  });

  it('une coupure entre poste.json et la clé : la relance aboutit et réécrit poste.json', async () => {
    mkdirSync(d);
    ecrirePoste(d, AUTRE_POSTE);
    await lancer(terminal());
    expect(lirePoste(d)).toEqual(POSTE);
    expect(existsSync(clePem())).toBe(true);
  });

  it('K9 : une clé née entre-temps n’est pas écrasée : sortie 2, poste.json remis, temporaire retiré', async () => {
    mkdirSync(d);
    ecrirePoste(d, AUTRE_POSTE);
    const avant = readFileSync(posteJson());
    const { e } = await echec(undefined, posix({
      ecrirePoste: (r, p) => { ecrirePoste(r, p); writeFileSync(clePem(), 'la clé de l’autre'); },
    }));
    expect([e.message, e.sortie]).toEqual([`une clé existe déjà : pour en changer, déplace ce fichier (${clePem()})`, 2]);
    expect(readFileSync(clePem(), 'utf8')).toBe('la clé de l’autre');
    expect(readFileSync(posteJson()).equals(avant)).toBe(true);
    expect(fichiers()).toEqual(['cle.pem', 'poste.json']);
  });

  it('K9 : un disque sans lien dur : sortie 1, le message le dit, poste.json retiré s’il n’existait pas', async () => {
    const { e } = await echec(undefined, posix({ lier: () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); } }));
    expect([e.message, e.sortie]).toEqual([`${clePem()} : le lien dur ne se crée pas (EPERM) ; mets le dossier sur un disque NTFS`, undefined]);
    expect(fichiers()).toEqual([]);
  });

  it('K10 : des droits faux sur cle.pem après le lien : ni clé, ni poste.json', async () => {
    const modes = [0o600, 0o644];
    const { e } = await echec(undefined, posix({ modeDe: () => modes.shift() as number }));
    expect(e.message).toBe('cle.pem : droits 644 au lieu de 600');
    expect(fichiers()).toEqual([]);
  });

  it('K10 : un poste.json d’avant est remis, et non perdu', async () => {
    mkdirSync(d);
    ecrirePoste(d, AUTRE_POSTE);
    const modes = [0o600, 0o644];
    await echec(undefined, posix({ modeDe: () => modes.shift() as number }));
    expect(lirePoste(d)).toEqual(AUTRE_POSTE);
    expect(fichiers()).toEqual(['poste.json']);
  });

  it('un retrait qui échoue est dit, avec le fichier resté', async () => {
    const modes = [0o600, 0o644];
    const { e } = await echec(undefined, posix({
      modeDe: () => modes.shift() as number,
      effacer: (f) => { if (basename(f) === 'cle.pem') throw new Error('occupé'); rmSync(f, { force: true }); },
    }));
    expect([e.message, e.sortie]).toEqual([`la clé n’est pas créée, et ces fichiers restent à retirer à la main : ${clePem()} (cause première : cle.pem : droits 644 au lieu de 600)`, undefined]);
    expect(existsSync(clePem())).toBe(true);
  });
});

describe('les opérations réelles, sur toute plateforme', () => {
  it('`modeDe` rend le mode du fichier, type compris, et le type ne fait pas refuser un 0600', async () => {
    mkdirSync(d);
    const f = join(d, 'essai');
    writeFileSync(f, 'x');
    expect(OPERATIONS.modeDe(f) & 0o100000).toBe(0o100000);
    await lancer(terminal(), posix({ modeDe: () => 0o100600 }));
    expect(existsSync(clePem())).toBe(true);
  });

  it('`lancer` joue le programme sans shell, dans le dossier demandé, et rend sa sortie', () => {
    mkdirSync(d);
    const sortie = OPERATIONS.lancer(process.execPath, ['-e', 'process.stdout.write(process.cwd() + "|" + process.argv[1])', '$HOME;x'], d);
    const [dossier, argument] = sortie.split('|');
    expect(basename(dossier)).toBe('poste');
    expect(argument).toBe('$HOME;x');
  });
});

describe('Windows (icacls simulé)', () => {
  type Appel = { programme: string; args: readonly string[]; dossier: string };
  const SYSTEME = 'C:\\Windows';
  const resume = '1 fichiers correctement traités ; échec du traitement de 0 fichiers\r\n';

  function windows(acl: (nom: string) => string = (n) => `${n} POSTE\\Essai:(F)\n\n${resume}`, whoami = `"poste\\essai","${SID}"\r\n`) {
    const appels: Appel[] = [];
    const ops: Partial<OperationsCle> = {
      plateforme: 'win32',
      modeDe: () => { throw new Error('pas de mode sous Windows'); },
      lancer: (programme, args, dossier) => {
        appels.push({ programme, args, dossier });
        if (programme.endsWith('whoami.exe')) return whoami;
        return args.length > 1 ? `fichier traité : ${args[0]}\r\n${resume}` : acl(args[0]);
      },
    };
    return { appels, ops };
  }

  beforeEach(() => { vi.stubEnv('SystemRoot', SYSTEME); });

  it('retire l’héritage, donne le contrôle total au seul compte, par son SID, avant d’écrire la clé', async () => {
    const { appels, ops } = windows();
    await lancer(terminal(), ops);
    const icacls = appels.filter((a) => a.programme.endsWith('icacls.exe'));
    expect(icacls.map((a) => [a.args.length, ...a.args.slice(1)])).toEqual([
      [4, '/inheritance:r', '/grant:r', `*${SID}:F`],
      [1],
      [1],
    ]);
    expect(icacls[2].args[0]).toBe('cle.pem');
    expect(icacls[0].dossier).toBe(d);
    expect(appels[0].programme).toBe(join(SYSTEME, 'System32', 'whoami.exe'));
    expect(icacls[0].programme).toBe(join(SYSTEME, 'System32', 'icacls.exe'));
    expect(existsSync(clePem())).toBe(true);
  });

  it('SystemRoot absent : refus, sans lancer un programme trouvé dans le dossier courant', async () => {
    vi.stubEnv('SystemRoot', '');
    const { appels, ops } = windows();
    const { e } = await echec(undefined, ops);
    expect(e.message).toBe('SystemRoot n’est pas défini : les droits de la clé ne se posent pas');
    expect(appels).toEqual([]);
    expect(fichiers()).toEqual([]);
  });

  it('une réponse illisible de whoami : refus', async () => {
    const { ops } = windows(undefined, 'rien de lisible\r\n');
    const { e } = await echec(undefined, ops);
    expect(e.message).toBe('le compte courant ne se lit pas : les droits de la clé ne se posent pas');
    expect(fichiers()).toEqual([]);
  });

  it('icacls échoue : ni clé ni poste.json, et le message ne reprend pas sa sortie', async () => {
    const { ops } = windows();
    const vrai = ops.lancer as NonNullable<OperationsCle['lancer']>;
    ops.lancer = (p, a, c) => {
      if (p.endsWith('icacls.exe')) throw Object.assign(new Error('sortie bavarde'), { status: 5 });
      return vrai(p, a, c);
    };
    const { e } = await echec(undefined, ops);
    expect([e.message, e.sortie]).toEqual(['icacls.exe a échoué (5)', undefined]);
    expect(fichiers()).toEqual([]);
  });

  it('whoami échoue sur une erreur à code : le message donne ce code', async () => {
    const { ops } = windows();
    ops.lancer = () => { throw Object.assign(new Error('sortie bavarde'), { code: 'ENOENT' }); };
    const { e } = await echec(undefined, ops);
    expect(e.message).toBe('whoami.exe a échoué (ENOENT)');
  });

  it.each([
    ['un héritage resté', (n: string) => `${n} POSTE\\Essai:(I)(F)\n\n${resume}`],
    ['un second compte', (n: string) => `${n} POSTE\\Essai:(F)\n    BUILTIN\\Utilisateurs:(R)\n\n${resume}`],
    ['un autre compte', (n: string) => `${n} POSTE\\Autre:(F)\n\n${resume}`],
    ['un droit moindre', (n: string) => `${n} POSTE\\Essai:(R)\n\n${resume}`],
    ['une ligne qui ne nomme pas le fichier', () => `autre.pem POSTE\\Essai:(F)\n\n${resume}`],
    ['une sortie sans ligne de bilan', (n: string) => `${n} POSTE\\Essai:(F)\n`],
    ['une sortie vide', () => ''],
  ])('droits relus : %s : refus, ni clé ni poste.json', async (_n, acl) => {
    const { ops } = windows(acl);
    const { e } = await echec(undefined, ops);
    expect(e.message).toMatch(/ : droits inattendus \(icacls\)$/);
    expect(fichiers()).toEqual([]);
  });

  it('un compte affiché par son SID est admis', async () => {
    const { ops } = windows((n) => `${n} ${SID}:(F)\n\n${resume}`);
    await lancer(terminal(), ops);
    expect(existsSync(clePem())).toBe(true);
  });

  it('K10 : des droits faux sur cle.pem seul : ni clé, ni poste.json', async () => {
    const { ops } = windows((n) => (n === 'cle.pem' ? `${n} BUILTIN\\Utilisateurs:(F)\n\n${resume}` : `${n} POSTE\\Essai:(F)\n\n${resume}`));
    const { e } = await echec(undefined, ops);
    expect(e.message).toBe('cle.pem : droits inattendus (icacls)');
    expect(fichiers()).toEqual([]);
  });
});
