/**
 * La ligne de sortie de `preparer` (plan PR-07b-R § 3.4 T-LIGNE-PREPARER, P1 à P4 ; PR07bR-D5, 23/11, constats C-3 et D-2) :
 * sous `RECO_PUBLICATION_SORTIE=json`, `texte` est une phrase, le JSON reste dans `donnees` ; au terminal, rien ne change.
 * `preparer` est remplacée par un double : c'est `principal` qui compose la ligne, sur chaque forme que `preparer` rend.
 *
 * T-VENUS (plan PR-10 § 6.1, tranche 11 ; PR10-D10, D11, D19, 24/11/2026) : le contexte que `principal` donne à `preparer`
 * est celui de tout envoi de venus (`contexte`) : son client passe par `avecVignettes` sur le dossier de la commande, il
 * porte le contrôle du magasin, et le dossier des vignettes est celui du constructeur, `public/vignettes` sous la racine.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { DossierVignettesIllisible } from '../../src/publieur/magasinVignettes.ts';
import { preparer } from '../../src/publieur/preparer.ts';
import { principal } from '../../src/publieur/principal.ts';
import { publierEcran } from '../../src/publieur/publierEcran.ts';
import type { ContextePreparer } from '../../src/publieur/preparer.ts';
import { avecVignettes } from '../../src/publieur/vignettes.ts';
import { T0 } from '../bdd/aidesAppliquer.ts';
import { dossierDeRetour } from './aidesRecuperer.ts';
import { ecrireCle } from './siteDeTest.ts';

vi.mock('../../src/publieur/preparer.ts', async (original) => ({ ...(await original<typeof import('../../src/publieur/preparer.ts')>()), preparer: vi.fn() }));
vi.mock('../../src/publieur/vignettes.ts', async (original) => {
  const m = await original<typeof import('../../src/publieur/vignettes.ts')>();
  return { ...m, avecVignettes: vi.fn(m.avecVignettes) };
});
vi.mock('../../src/publieur/publierEcran.ts', async (original) => ({ ...(await original<typeof import('../../src/publieur/publierEcran.ts')>()), publierEcran: vi.fn() }));

const RESUME = { preparation: '42-abababababab', type: 'lot', depart: { numero: 42 }, arrivee: { numero: 43 } };
const REFUS = { refus: 'le constructeur refuse (code 1) : 1 bloquant(s) : rien n’est préparé', bloquants: [{ message: 'b' }] };
let d: string;
let env: Record<string, string>;
let sortie: string[];
let erreur: string[];

beforeEach(() => {
  d = dossierDeRetour();
  const cle = ecrireCle(join(d, '..'), 'venus');
  env = {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(d, '..', 'editorial'), RECO_PUBLICATION_VERROU: '1',
  };
  sortie = [];
  erreur = [];
});
afterEach(() => rmSync(join(d, '..'), { recursive: true, force: true }));

const lancer = (plus: Record<string, string> = {}): Promise<number> => principal(['preparer', 'lot', '--source', 'un', '--sortie-chaine', join(d, '..', 'output')], {
  env: { ...env, ...plus }, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0,
});
const JSON_ = { RECO_PUBLICATION_SORTIE: 'json' };

describe('T-LIGNE-PREPARER : le texte de la ligne, le JSON dans donnees, le terminal inchangé', () => {
  it.each([
    ['P1 préparation faite', { fait: true, texte: JSON.stringify(RESUME) }, 0, 'preparee', 'préparation 42-abababababab faite', RESUME],
    ['P2 refus', { fait: false, texte: JSON.stringify(REFUS) }, 1, 'refus', REFUS.refus, REFUS],
    ['P3 code 2', { fait: false, code: 2, texte: JSON.stringify(REFUS) }, 2, 'configuration', REFUS.refus, REFUS],
    ['P3 code 3', { fait: false, code: 3, texte: JSON.stringify(REFUS) }, 3, 'vecteurs', REFUS.refus, REFUS],
  ])('%s', async (_nom, rendu, code, issue, texte, donnees) => {
    vi.mocked(preparer).mockResolvedValue(rendu);
    expect(await lancer(JSON_)).toBe(code);
    expect(sortie).toHaveLength(1);
    expect(JSON.parse(sortie[0])).toMatchObject({ commande: 'preparer', code, issue, texte, donnees });
    expect(texte).not.toContain('{');

    sortie = [];
    expect(await lancer()).toBe(code);
    expect([sortie, erreur]).toEqual([[rendu.texte], []]);
  });

  it('P4 une erreur levée : son message, sans donnees ; au terminal, sur la sortie d’erreur', async () => {
    vi.mocked(preparer).mockRejectedValue(new ErreurDossier('dossier illisible'));
    expect(await lancer(JSON_)).toBe(1);
    const l = JSON.parse(sortie[0]) as Record<string, unknown>;
    expect([l.texte, 'donnees' in l]).toEqual(['[publieur] dossier illisible', false]);

    sortie = [];
    expect(await lancer()).toBe(1);
    expect([sortie, erreur]).toEqual([[], ['[publieur] dossier illisible']]);
  });

  it('T1-M2 : un dossier des vignettes illisible finit en refus nommé, code 1, une ligne de sortie, sans exception', async () => {
    vi.mocked(preparer).mockRejectedValue(new DossierVignettesIllisible('le dossier des vignettes ne se lit pas (/v, ep-0.jpg : EIO)'));
    expect(await lancer(JSON_)).toBe(1);
    expect(JSON.parse(sortie[0])).toMatchObject({ commande: 'preparer', code: 1, texte: '[publieur] le dossier des vignettes ne se lit pas (/v, ep-0.jpg : EIO)' });
    expect(sortie).toHaveLength(1);
  });
});

describe('T-SUSPENS, U14c : le journal de publier-ecran', () => {
  it('ce que publierEcran y écrit va sur la sortie d’erreur de la commande (F4)', async () => {
    const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
    writeFileSync(join(d, '..', 'jeton'), `${JETON}\n`);
    vi.mocked(publierEcran).mockImplementation(async (ctx) => {
      ctx.ecrire('approbations illisibles');
      return { fait: false, code: 1, issue: 'en-cours', texte: 'x' };
    });
    await principal(['publier-ecran', '41-abababababab', '--lot', 'ab'.repeat(32), '--arrivee', 'cd'.repeat(32), '--journal', '0', '--resume', 'r', '--source', 'un'], {
      env: { ...env, ...JSON_, RECO_PUBLICATION_JETON_FICHIER: join(d, '..', 'jeton'), RECO_PUBLICATION_ECRAN_JETON: JETON }, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0,
    });
    expect(erreur).toEqual(['approbations illisibles']);
  });
});

describe('T-VENUS : le contexte d’un envoi de venus, et le dossier des vignettes du magasin (D10, D11, D19)', () => {
  it('le client passe par avecVignettes sur le dossier de la commande ; le contrôle du magasin est posé ; vignettes = <racine>/public/vignettes', async () => {
    vi.mocked(preparer).mockResolvedValue({ fait: true, texte: JSON.stringify(RESUME) });
    vi.mocked(avecVignettes).mockClear();
    expect(await lancer()).toBe(0);
    const ctx = vi.mocked(preparer).mock.calls.at(-1)?.[0] as ContextePreparer;
    // La racine du dépôt, écrite ici depuis le dossier du test, jamais lue dans le code testé (F6).
    expect(ctx.vignettes).toBe(join(import.meta.dirname, '..', '..', 'public', 'vignettes'));
    expect(vi.mocked(avecVignettes).mock.calls.map((c) => c[1])).toEqual([d]);
    expect(ctx.client).toBe(vi.mocked(avecVignettes).mock.results[0].value);
    // Le contrôle lit le magasin de la commande : vide, il nomme la vignette demandée ; le fichier rangé sous `d`, plus rien.
    const o = Buffer.from('octets de a');
    const v = [{ nom: 'ep-00000000000a.jpg', sha256: createHash('sha256').update(o).digest('hex') }];
    expect(ctx.controleVignettes?.(v)).toStrictEqual({ texte: `le magasin des vignettes de venus n’a pas 1 vignette(s) intacte(s) : ep-00000000000a.jpg (${v[0].sha256})`, nombre: 1 });
    mkdirSync(join(d, 'vignettes'), { recursive: true });
    writeFileSync(join(d, 'vignettes', v[0].sha256), o);
    expect(ctx.controleVignettes?.(v)).toBeUndefined();
  });

  it('T1-F1 : --vignettes donné deux fois est refusé comme par le constructeur ; un chemin relatif se résout', async () => {
    vi.mocked(preparer).mockClear();
    vi.mocked(preparer).mockResolvedValue({ fait: true, texte: JSON.stringify(RESUME) });
    const lancerAvec = (communes: string[]): Promise<number> => principal(['preparer', 'lot', '--source', 'un', '--sortie-chaine', join(d, '..', 'output')], {
      env, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0, communes,
    });
    expect(await lancerAvec(['--vignettes', 'a', '--vignettes', 'b'])).toBe(1);
    expect([erreur.length, erreur[0]]).toEqual([1, expect.stringContaining('--vignettes est donnée 2 fois')]);
    expect(preparer).not.toHaveBeenCalled();
    expect(await lancerAvec(['--vignettes', 'relatif'])).toBe(0);
    expect((vi.mocked(preparer).mock.calls.at(-1)?.[0] as ContextePreparer).vignettes).toBe(resolve('relatif'));
  });

  it('P-3 : --vignettes <dossier> dans communes est le dossier lu par preparer et par le contrôle ; le magasin se remplit depuis lui', async () => {
    vi.mocked(preparer).mockResolvedValue({ fait: true, texte: JSON.stringify(RESUME) });
    const autre = join(d, '..', 'autres-vignettes');
    const o = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('octets de la vignette de P-3')]);
    const v = [{ nom: 'ep-0000000000f3.jpg', sha256: createHash('sha256').update(o).digest('hex') }];
    mkdirSync(autre, { recursive: true });
    writeFileSync(join(autre, v[0].nom), o);
    expect(await principal(['preparer', 'lot', '--source', 'un', '--sortie-chaine', join(d, '..', 'output')], {
      env, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0, communes: ['--vignettes', autre],
    })).toBe(0);
    const ctx = vi.mocked(preparer).mock.calls.at(-1)?.[0] as ContextePreparer;
    expect(ctx.vignettes).toBe(autre);
    expect(ctx.controleVignettes?.(v)).toBeUndefined();
    expect(readFileSync(join(d, 'vignettes', v[0].sha256))).toEqual(o);
  });
});
