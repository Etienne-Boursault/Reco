/**
 * `principal` de l'outil du poste (plan PR-07c § 1.1 et § 2.3, tranche 11) : les arguments, les codes de sortie des quatre
 * commandes, `--phrase` refusé, et le lanceur `bin/reco-poste`. Les commandes elles-mêmes ont leurs propres tests.
 */
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { fichiersDuPoste, prendreVerrou } from '../../src/poste/dossier.ts';
import { principal } from '../../src/poste/principal.ts';
import type { DependancesPoste } from '../../src/poste/principal.ts';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { PHRASE } from '../publieur/siteDeTest.ts';
import { auJournal, banc, lancerCommande, panne, POSTE, servirJournal } from './aidesPoste.ts';
import type { Banc } from './aidesPoste.ts';

const USAGE = 'usage : reco-poste cle creer --id <id> --url <origine du site> --source <source> | etat | corriger <fichier> | revenir <numero> [--export <fichier>] ; la phrase secrète se tape à l’invite, jamais en argument';
const EN_ARGUMENT = 'la phrase secrète ne passe jamais par un argument : elle se tape à l’invite, sans écho ; rien n’est lu';
const SANS_TERMINAL = 'pas de vrai terminal : la phrase secrète ne se lit qu’au clavier. Lance la commande depuis PowerShell ou Windows Terminal (pas la fenêtre de Git Bash) ; rien n’est lu';
const BIN = resolve(import.meta.dirname, '../../bin/reco-poste');

const racine = mkdtempSync(join(tmpdir(), 'poste-principal-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
let rang = 0;
const neuf = (): string => join(racine, `n${(rang += 1)}`);

/** `principal(args)` sur le banc `b`, au terminal de `lancerCommande` ; `erreurs` : la sortie d'erreur, ligne par ligne. */
async function lancer(b: Banc, args: string[], plus: Partial<DependancesPoste> = {}, phrase = PHRASE) {
  const erreurs: string[] = [];
  const r = await lancerCommande(b, (o, s) => principal(args, {
    env: { RECO_POSTE_DOSSIER: b.d }, entree: s.entree, ecrire: s.ecrire, erreur: (l) => void erreurs.push(l), terminal: s.terminal,
    horloge: o.horloge, fetch: o.fetch, ports: o.ports, ...plus,
  }), {}, phrase);
  return { ...r, erreurs };
}

/** Deux vecteurs qui ne se rejouent pas (comme `lecture.test.ts`). */
function vecteursFaux(d: string) {
  const v = { canonique: join(d, 'canonique.json'), lot: join(d, 'lot.json') };
  writeFileSync(v.canonique, '[]');
  writeFileSync(v.lot, '[]');
  return v;
}

/** Tout ce que le dossier contient, fichier par fichier. */
const contenus = (d: string): string => readdirSync(d, { recursive: true, encoding: 'utf8' })
  .map((f) => join(d, f)).filter((f) => statSync(f).isFile()).map((f) => readFileSync(f, 'latin1')).join('\n');

describe('les fautes d’usage : 2, la faute et l’usage, rien demandé ni lu', () => {
  it.each([
    [[], 'une commande attendue'],
    [['inconnue\u001b[2J'], 'commande inconnue'],
    [['cle'], 'commande inconnue'],
    [['cle', 'detruire'], 'commande inconnue'],
    [['etat', '--force=valeur\u001b[2J'], 'etat : option inconnue --force'],
    [['etat', '--export', 'a'], 'etat : option inconnue --export'],
    [['etat', 'x'], 'etat : aucun argument attendu'],
    [['cle', 'creer', 'x', '--id', 'a', '--url', 'http://x.test', '--source', 'b'], 'cle creer : aucun argument attendu'],
    [['corriger'], 'corriger : un seul argument <fichier> attendu'],
    [['corriger', 'a', 'b'], 'corriger : un seul argument <fichier> attendu'],
    [['revenir', '--export', 'a'], 'revenir : un seul argument <numero> attendu'],
    [['revenir', '41', '--export'], 'revenir : --export sans valeur'],
    [['revenir', '41', '--export', 'a', '--export', 'b'], 'revenir : --export donnée deux fois'],
    [['cle', 'creer', '--id', 'a', '--url', 'http://x.test'], 'cle creer : --source attendue'],
  ])('%j : « %s »', async (args, faute) => {
    const b = banc();
    const r = await lancer(b, args);
    expect([r.code, r.erreurs, r.texte, r.questions, b.site.s.etats]).toEqual([2, [`${faute} ; ${USAGE}`], '', [], 0]);
  });

  it.each([
    [['etat', '--phrase', 'p-s3cret']],
    [['etat', '--phrase=p-s3cret']],
    [['corriger', 'f', '--phrase', 'p-s3cret']],
    [['revenir', '41', '--phrase=p-s3cret']],
    [['cle', 'creer', '--id', 'a', '--url', 'http://x.test', '--source', 'b', '--phrase', 'p-s3cret']],
    [['--phrase', 'p-s3cret']],
  ])('--phrase, %j : 2, son propre texte, la valeur jamais redite, aucune saisie', async (args) => {
    const b = banc();
    const r = await lancer(b, args);
    expect([r.code, r.erreurs, r.texte, r.questions, b.site.s.etats]).toEqual([2, [`${EN_ARGUMENT} ; ${USAGE}`], '', [], 0]);
    expect(contenus(b.d)).not.toContain('p-s3cret');
  });
});

describe('la phrase ne passe que par la saisie sans écho', () => {
  it('une variable d’environnement qui la porte ne la remplace pas : sans terminal, 2 (E0), aucune requête', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], { env: { RECO_POSTE_DOSSIER: b.d, RECO_POSTE_PHRASE: PHRASE, RECO_PHRASE: PHRASE, PHRASE }, entree: new PassThrough() });
    expect([r.code, r.erreurs, b.site.s.etats]).toEqual([2, [SANS_TERMINAL], 0]);
  });

  it('tapée, elle ne s’écrit ni au terminal, ni au journal d’erreurs, ni dans un fichier du dossier', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], { ports: undefined });
    expect(r.code).toBe(0);
    expect([r.texte, r.erreurs.join('\n'), contenus(b.d)].map((t) => t.includes(PHRASE))).toEqual([false, false, false]);
  });
});

describe('RECO_POSTE_DOSSIER', () => {
  it('relatif : 2, son motif, rien demandé', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], { env: { RECO_POSTE_DOSSIER: 'relatif' } });
    expect([r.code, r.erreurs.length, r.erreurs[0]?.startsWith('RECO_POSTE_DOSSIER : '), r.texte, b.site.s.etats]).toEqual([2, 1, true, '', 0]);
  });
});

describe('etat : chaque code', () => {
  it('0 : en ligne, rien d’autre', async () => {
    const b = banc();
    const r = await lancer(b, ['etat']);
    expect([r.code, r.lignes.at(-1)?.startsWith(`En ligne : n° 43 (${point(43, L(0)).empreinte.slice(0, 8)})`), r.erreurs]).toEqual([0, true, []]);
  });

  it('1 : le site en panne', async () => {
    const b = banc();
    b.site.s.etat = panne;
    expect((await lancer(b, ['etat'])).code).toBe(1);
  });

  it('2 : pas de terminal (E0), le texte de la saisie', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], { entree: new PassThrough() });
    expect([r.code, r.erreurs, b.site.s.etats]).toEqual([2, [SANS_TERMINAL], 0]);
  });

  it('2 : une phrase fausse (E1), sans la redire, sans requête', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], {}, 'une phrase fausse du test');
    expect([r.code, r.erreurs.length, r.erreurs.join('').includes('une phrase fausse'), b.site.s.etats]).toEqual([2, 1, false, 0]);
  });

  it('3 : des vecteurs faux ; le port réel dit l’alerte au journal d’erreurs, aucune requête', async () => {
    const b = banc();
    const r = await lancer(b, ['etat'], { ports: undefined, vecteurs: vecteursFaux(b.d) });
    expect([r.code, r.erreurs, b.site.s.etats]).toEqual([3, [expect.stringMatching(/^alerte vecteurs : /), expect.any(String)], 0]);
  });

  it('une exception inattendue : 1, son nom et son message neutralisé, « relance »', async () => {
    const b = banc();
    const ports = { ...b.o.ports, alertes: { signaler: () => { throw new TypeError('casse \u001b[2J'); } } };
    const r = await lancer(b, ['etat'], { ports, vecteurs: vecteursFaux(b.d) });
    expect([r.code, r.erreurs]).toEqual([1, ['panne inattendue (TypeError : casse \\u{1b}[2J) : relance la même commande']]);
  });

  it('une valeur levée qui n’est pas une erreur : 1, redite neutralisée', async () => {
    const b = banc();
    const ports = { ...b.o.ports, alertes: { signaler: () => { throw 'texte \u001b[2J' as unknown as Error; } } };
    const r = await lancer(b, ['etat'], { ports, vecteurs: vecteursFaux(b.d) });
    expect([r.code, r.erreurs]).toEqual([1, ['panne inattendue (texte \\u{1b}[2J) : relance la même commande']]);
  });
});

describe('corriger : chaque code', () => {
  const ligne = (avant: string, apres: string) => `${JSON.stringify({ table: 'oeuvres', id: 'a', champ: 'title', avant, apres })}\n`;
  const fichier = (b: Banc, texte: string): string => (writeFileSync(join(b.d, 'c.jsonl'), texte), join(b.d, 'c.jsonl'));

  it('0 : tout déjà en ligne', async () => {
    const b = banc();
    const r = await lancer(b, ['corriger', fichier(b, ligne('Autre', 'Œuvre a'))]);
    expect([r.code, r.lignes.at(-1), r.erreurs]).toEqual([0, 'rien à publier : ton fichier est déjà en ligne', []]);
  });

  it('1 : le site en panne', async () => {
    const b = banc();
    b.site.s.etat = panne;
    expect((await lancer(b, ['corriger', fichier(b, ligne('Œuvre a', 'Neuf'))])).code).toBe(1);
  });

  it('2 rendu : le fichier ne se lit pas', async () => {
    const b = banc();
    const r = await lancer(b, ['corriger', join(b.d, 'absent.jsonl')]);
    expect([r.code, r.erreurs, b.site.s.etats]).toEqual([2, [], 0]);
  });

  it('2 levé : le verrou tenu, son texte', async () => {
    const b = banc();
    prendreVerrou(b.d, () => 0, 999_999);
    const r = await lancer(b, ['corriger', fichier(b, ligne('Œuvre a', 'Neuf'))]);
    expect([r.code, r.erreurs.length, r.erreurs[0]?.startsWith('une commande tient le verrou : '), b.site.s.etats]).toEqual([2, 1, true, 0]);
  });

  it('3 : des vecteurs faux', async () => {
    const b = banc();
    expect((await lancer(b, ['corriger', fichier(b, ligne('Œuvre a', 'Neuf'))], { vecteurs: vecteursFaux(b.d) })).code).toBe(3);
  });

  it('0 : publiée, « publier » demandé au terminal de la commande', async () => {
    const b = banc();
    const r = await lancer(b, ['corriger', fichier(b, ligne('Œuvre a', 'Neuf'))]);
    expect([r.code, r.questions.length, r.texte.includes('Publication n° 44 ('), r.erreurs]).toEqual([0, 1, true, []]);
  });
});

describe('revenir : chaque code', () => {
  it('0 : la visée déjà en ligne (le journal de `revenir.test.ts` : n° 41 et 44 au même contenu)', async () => {
    const b = banc();
    b.site.s.point = point(44, L(0));
    servirJournal(b, [
      auJournal(complet(L(0), 'migration', { numero: 0, empreinte: EMPREINTE_VIDE }, 41)), auJournal(lot(L(0), L(1), point(41, L(0)))),
      auJournal(lot(L(1), L(2), point(42, L(1)))), auJournal(complet(L(0), 'retour', point(43, L(2)), 44)),
    ]);
    const r = await lancer(b, ['revenir', '41']);
    expect([r.code, r.lignes.at(-1), r.erreurs]).toEqual([0, 'le n° 41 est déjà en ligne : rien à faire', []]);
  });

  it('1 : le site en panne', async () => {
    const b = banc();
    b.site.s.etat = panne;
    expect((await lancer(b, ['revenir', '41'])).code).toBe(1);
  });

  it('2 rendu : un numéro hors de sa forme, neutralisé', async () => {
    const b = banc();
    const r = await lancer(b, ['revenir', 'x\u001b']);
    expect([r.code, r.lignes.at(-1), r.erreurs]).toEqual([2, 'le numéro « x\\u{1b} » n’est pas un entier de 1 ou plus : rien n’est envoyé', []]);
  });

  it('2 : --export passe à la commande, un fichier absent refuse avant la phrase', async () => {
    const b = banc();
    const r = await lancer(b, ['revenir', '41', '--export', join(b.d, 'absent.json.gz')]);
    expect([r.code, r.lignes.at(-1), b.site.s.etats]).toEqual([2, 'le fichier --export ne se lit pas (ENOENT) : rien n’est envoyé', 0]);
  });

  it('2 levé : une phrase fausse', async () => {
    const b = banc();
    const r = await lancer(b, ['revenir', '41'], {}, 'une phrase fausse du test');
    expect([r.code, r.erreurs.length, b.site.s.etats]).toEqual([2, 1, 0]);
  });

  it('3 : des vecteurs faux', async () => {
    const b = banc();
    expect((await lancer(b, ['revenir', '41'], { vecteurs: vecteursFaux(b.d) })).code).toBe(3);
  });
});

describe('cle creer : chaque code', () => {
  /** Un terminal qui répond la phrase à chaque question de `cle creer`. */
  function terminal() {
    const entree = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode: () => entree });
    const sortie: string[] = [];
    const ecrire = (t: string): void => {
      sortie.push(t);
      if (/^(Phrase|Encore)/.test(t)) entree.write(`${PHRASE}\n`);
    };
    return { entree, ecrire, sortie };
  }
  const POSIX = { plateforme: 'linux', modeDe: () => 0o600 };
  async function creer(d: string, args: string[], operations: DependancesPoste['operations'] = POSIX) {
    const t = terminal();
    const erreurs: string[] = [];
    const code = await principal(['cle', 'creer', ...args], { env: { RECO_POSTE_DOSSIER: d }, entree: t.entree, ecrire: t.ecrire, erreur: (l) => void erreurs.push(l), operations }); // sans horloge : celle du processus, pour le seul verrou
    return { code, texte: t.sortie.join(''), erreurs };
  }
  const ARGS = ['--id', POSTE.cleId, '--url', POSTE.url, '--source', POSTE.source];

  it('0 : la clé créée, poste.json écrit avec chaque option à sa place', async () => {
    const d = neuf();
    const r = await creer(d, ARGS);
    expect([r.code, r.erreurs, r.texte.includes(`Clé créée, chiffrée : ${fichiersDuPoste(d).cle}`), r.texte.includes(`\n${POSTE.cleId}=`)]).toEqual([0, [], true, true]);
    expect(JSON.parse(readFileSync(fichiersDuPoste(d).poste, 'utf8'))).toEqual({ url: 'http://poste.test', cleId: 'poste-2026-11', source: 'un' });
    expect(contenus(d)).not.toContain(PHRASE);
  });

  it('2 : une clé déjà là', async () => {
    const r = await creer(banc().d, ARGS);
    expect([r.code, r.erreurs.length, r.erreurs[0]?.includes('une clé existe déjà')]).toEqual([2, 1, true]);
  });

  it('2 : une origine fausse', async () => {
    const r = await creer(neuf(), ['--id', 'a', '--url', 'http://x.test/chemin', '--source', 'b']);
    expect([r.code, r.erreurs]).toEqual([2, ['--url : attendu l’origine du site, en http ou https, sans chemin']]);
  });

  it('1 : la génération échoue (une panne, pas un refus) ; le code de l’erreur, redit dans le refus, est neutralisé', async () => {
    const r = await creer(neuf(), ARGS, { ...POSIX, generer: () => { throw Object.assign(new Error('crypto'), { code: 'E\u001b[2J' }); } });
    expect([r.code, r.erreurs]).toEqual([1, ['la clé n’est pas créée (E\\u{1b}[2J)']]);
  });

  it('1 : la clé relue ne se déchiffre pas (ErreurCle de K9) : son texte, pas « panne inattendue »', async () => {
    const r = await creer(neuf(), ARGS, { ...POSIX, generer: () => ({ publicKey: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) as string, privateKey: 'pas une clé' }) });
    expect([r.code, r.erreurs]).toEqual([1, ['la clé du poste ne se lit pas : ce n’est pas une clé PKCS#8 chiffrée, en PEM']]);
  });
});

describe('le lanceur bin/reco-poste', () => {
  // Le lanceur est un fichier Node (`node bin/reco-poste <commande>`, § 1.1) : il reçoit le `node` de ce test.
  const lancerBin = (args: string[]) => spawnSync(process.execPath, [BIN, ...args], {
    env: { ...process.env, RECO_POSTE_DOSSIER: neuf() }, input: '', encoding: 'utf8', timeout: 60_000,
  });

  it('sans commande : 2, la faute et l’usage sur la sortie d’erreur', () => {
    const r = lancerBin([]);
    expect([r.status, r.stdout, r.stderr]).toEqual([2, '', `une commande attendue ; ${USAGE}\n`]);
  });

  it('etat sans terminal : 2 (E0), le texte de la saisie', () => {
    const r = lancerBin(['etat']);
    expect([r.status, r.stdout, r.stderr]).toEqual([2, '', `${SANS_TERMINAL}\n`]);
  });
});
