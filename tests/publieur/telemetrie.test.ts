/**
 * La télémétrie du publieur (plan PR-07v § 7.6, TELEM-1 ; PR07v-D25, D165) : `noterTelemetrie` écrit les octets de la
 * fixture écrite à la main que lit Python (F1, F13 : `tests/test_telemetrie_publication.py`) ; `principal` écrit une
 * ligne par commande des trois étapes (`preparer`, `publier` et `renvoyer`, `verifier`), aucune pour les autres, ni
 * coupée, ni sans le verrou ; une ligne qui ne s'écrit pas va au journal d'erreurs, sans changer le code (F4).
 * Horloge injectée (F15) ; attendus écrits à la main (F6).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { principal } from '../../src/publieur/principal.ts';
import { noterTelemetrie, SCHEMA_TELEMETRIE } from '../../src/publieur/telemetrie.ts';
import { ajouterApprobation } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe } from './aidesEnvoi.ts';
import { ecrireCle } from './siteDeTest.ts';

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'telemetrie.jsonl');
const CAS = join(import.meta.dirname, '..', 'fixtures', 'publieur', 'telemetrie-cas.json');
const T = Date.parse('2026-11-19T12:00:00.000Z');
const MIN = 60_000;
const E = 'a'.repeat(64);
const PUBLIEE_41 = `{"apres":{"empreinte":"${E}","numero":41},"approbationId":"Axxxxxxxxxxxxxxxxxxx1A","base":{"empreinte":"${E}","numero":0},"cleId":"venus-2026-11","dureeMs":0,"envoiId":"Exxxxxxxxxxxxxxxxxxx1A","le":"2026-11-19T06:00:00.000Z","motif":"premiere","numero":41,"resultat":"applique","type":"complet"}\n`;

let racine: string;
let d: string;
let erreurs: string[];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'telemetrie-'));
  d = join(racine, 'publication');
  erreurs = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));
const ecrire = (l: string): void => void erreurs.push(l);
const telemetrie = (): string => readFileSync(join(d, 'telemetrie.jsonl'), 'utf8');
const publiee41 = (): void => {
  mkdirSync(join(d, 'registre'), { recursive: true });
  writeFileSync(join(d, 'registre', 'publications.jsonl'), PUBLIEE_41);
};

describe('TELEM-1 : telemetrie.jsonl, que Python verse dans la base (F1)', () => {
  it('TELEM-1 (F1, F13) : les octets de la fixture, LF : chaque étape, chaque issue (0 fait, 1 refus, une exception erreur), le numéro de la dernière publication confirmée, null sans elle', () => {
    noterTelemetrie(d, { etape: 'build_publication', source: 'un', debut: T, fin: T + 1500, code: 0 }, ecrire);
    publiee41();
    noterTelemetrie(d, { etape: 'envoi_publication', source: 'un', debut: T + 10 * MIN, fin: T + 10 * MIN + 2000, code: 1 }, ecrire);
    noterTelemetrie(d, { etape: 'verification_publication', source: 'un', debut: T + 20 * MIN, fin: T + 20 * MIN + 250 }, ecrire);
    expect(readFileSync(join(d, 'telemetrie.jsonl'))).toEqual(readFileSync(FIXTURE));
    expect(erreurs).toEqual([]);
  });

  it('TELEM-1 : les codes 2 et 3 sont des erreurs ; une horloge revenue en arrière donne une durée nulle, pas une ligne refusée', () => {
    noterTelemetrie(d, { etape: 'envoi_publication', source: 'un', debut: T, fin: T, code: 2 }, ecrire);
    noterTelemetrie(d, { etape: 'envoi_publication', source: 'un', debut: T, fin: T - 5000, code: 3 }, ecrire);
    expect(telemetrie().trim().split('\n').map((l) => [JSON.parse(l).issue, JSON.parse(l).dureeMs])).toEqual([['erreur', 0], ['erreur', 0]]);
  });

  it('TELEM-1 (F4) : une ligne qui ne s’écrit pas (une dernière ligne coupée) va au journal d’erreurs, avec son étape et la raison, et ne lève pas', () => {
    publiee41();
    writeFileSync(join(d, 'telemetrie.jsonl'), '{"debut":');
    noterTelemetrie(d, { etape: 'verification_publication', source: 'un', debut: T, fin: T, code: 0 }, ecrire);
    expect(erreurs).toEqual([
      '[publieur] télémétrie non écrite dans telemetrie.jsonl (telemetrie.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : retirer cette ligne pas finie, elle seule) : verification_publication',
    ]);
    expect(telemetrie()).toBe('{"debut":');
  });

  it('R-9 (F4) : le registre des publications illisible ne fait perdre que le numéro : la ligne s’écrit, numero null, et le journal d’erreurs dit pourquoi', () => {
    mkdirSync(join(d, 'registre'), { recursive: true });
    writeFileSync(join(d, 'registre', 'publications.jsonl'), '{pas du json\n');
    noterTelemetrie(d, { etape: 'verification_publication', source: 'un', debut: T, fin: T + 250, code: 1 }, ecrire);
    expect(telemetrie()).toBe('{"debut":"2026-11-19T12:00:00.000Z","dureeMs":250,"etape":"verification_publication","fin":"2026-11-19T12:00:00.250Z","issue":"refus","numero":null,"source":"un","v":1}\n');
    expect(erreurs).toEqual(['[publieur] télémétrie : numéro de la publication non lu (publications.jsonl, ligne 1 : illisible ou hors de son schéma), laissé vide : verification_publication']);
  });
});

describe('TELEM-1 : une table de cas commune au schéma TypeScript et à la copie Python (F1, F2 ; R-3)', () => {
  it('R-3 : chaque ligne de telemetrie-cas.json est jugée comme dit la table, la même que lit tests/test_telemetrie_publication.py', () => {
    const cas = JSON.parse(readFileSync(CAS, 'utf8')) as { cas: string; acceptee: boolean; ligne: unknown }[];
    expect(cas.length).toBeGreaterThan(25);
    for (const c of cas) expect([c.cas, SCHEMA_TELEMETRIE.safeParse(c.ligne).success]).toEqual([c.cas, c.acceptee]);
  });
});

describe('TELEM-1 : principal écrit une ligne par commande des trois étapes (D165)', () => {
  function active(plus: Record<string, string | undefined> = {}): Record<string, string | undefined> {
    const cle = ecrireCle(racine, 'venus');
    return {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
      RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', ...plus,
    };
  }
  /** `principal` sur une horloge qui lit T la première fois, T + 700 ms ensuite : `debut` est la première lecture, `fin` une suivante. */
  async function lancer(args: string[], env: Record<string, string | undefined>): Promise<number> {
    let n = 0;
    return principal(args, {
      env, sortie: () => undefined, erreur: ecrire, horloge: () => (n++ === 0 ? T : T + 700),
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
  }

  it('TELEM-1 : renvoyer, une empreinte fausse (code 2) : une ligne envoi_publication, erreur, du début à la fin de la commande, avec le numéro de C', async () => {
    publiee41();
    expect(await lancer(['renvoyer', '--remise', '--empreinte', 'abcd1234', '--source', 'un'], active())).toBe(2);
    expect(telemetrie()).toBe('{"debut":"2026-11-19T12:00:00.000Z","dureeMs":700,"etape":"envoi_publication","fin":"2026-11-19T12:00:00.700Z","issue":"erreur","numero":41,"source":"un","v":1}\n');
  });

  it('TELEM-1 : verifier, le site injoignable : une ligne verification_publication, fait ; preparer, sans l’état des retraits : build_publication, refus', async () => {
    expect(await lancer(['verifier', '--source', 'un'], active())).toBe(0);
    expect(await lancer(['preparer', 'lot', '--source', 'un', '--sortie-chaine', racine], active())).toBe(1);
    expect(telemetrie().trim().split('\n').map((l) => [JSON.parse(l).etape, JSON.parse(l).issue, JSON.parse(l).numero])).toEqual([['verification_publication', 'fait', null], ['build_publication', 'refus', null]]);
  });

  it('TELEM-1 : un arrêt nommé garde son vrai code dans la ligne : une approbation sans préparation (code 1, ErreurDossier) dit refus, publier aux vecteurs en écart (code 3) dit erreur', async () => {
    const env = active();
    const issues = (): string[] => telemetrie().trim().split('\n').map((l) => JSON.parse(l).issue);
    const a = approbationDe(lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), T0) as LigneApprobation;
    ajouterApprobation(d, a);
    const publier = (plus: object = {}): Promise<number> => principal(['publier', a.approbationId, '--source', 'un'], { env, sortie: () => undefined, erreur: ecrire, horloge: () => T0, ...plus });
    expect(await publier()).toBe(1);
    expect(erreurs).toEqual([expect.stringMatching(/^\[publieur\] préparation 41-[0-9a-f]{12}, preparation\.json : absent$/)]);
    expect(issues()).toEqual(['refus']);
    mkdirSync(join(racine, 'v'));
    writeFileSync(join(racine, 'v', 'c.json'), '[]');
    const vecteurs = { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
    expect(await publier({ vecteurs })).toBe(3);
    expect(issues()).toEqual(['refus', 'erreur']);
  });

  it('R-10 : dureeMs ne compte pas l’attente du salon : la fin est lue avant que la commande attende ses envois', async () => {
    let recu = false;
    let lectures = 0;
    mkdirSync(join(racine, 'v'));
    writeFileSync(join(racine, 'v', 'c.json'), '[]');
    const vecteurs = { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
    const code = await principal(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], {
      env: active({ RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.invalid', RECO_MATRIX_TOKEN: 'jeton-de-test', RECO_MATRIX_ROOM: '!salon:exemple.invalid' }),
      sortie: () => undefined, erreur: ecrire, vecteurs,
      // Chaque lecture avance de 100 ms ; une fois la réponse du salon reçue, de 10 s de plus.
      horloge: () => T + 100 * (lectures++) + (recu ? 10_000 : 0),
      fetch: (async (u: string) => {
        if (!u.startsWith('https://matrix.exemple.invalid/')) throw new TypeError('fetch failed');
        await new Promise((r) => setImmediate(r));
        recu = true;
        return new Response('{}');
      }) as typeof fetch,
    });
    expect([code, recu]).toEqual([3, true]);
    const ligne = JSON.parse(telemetrie());
    expect([ligne.dureeMs > 0, ligne.dureeMs < 5000]).toEqual([true, true]);
  });

  it('TELEM-1 : aucune ligne pour lever, retirer-episode, une commande coupée, une faute d’usage ou sans le verrou', async () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), '');
    expect(await lancer(['lever', 'BLOQUE-REMISE-INCERTAINE', '--source', 'un'], active())).toBe(0);
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', 'un'], active())).toBe(1);
    expect(await lancer(['verifier', '--source', 'un'], active({ RECO_PUBLICATION: '0' }))).toBe(0);
    expect(await lancer(['verifier', 'x', '--source', 'un'], active())).toBe(2);
    expect(await lancer(['verifier', '--source', 'un'], active({ RECO_PUBLICATION_VERROU: undefined }))).toBe(2);
    expect(readdirSync(d)).toEqual(['alertes.jsonl']);
  });
});
