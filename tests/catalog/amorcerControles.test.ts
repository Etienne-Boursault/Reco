/**
 * Les contrôles de l'étape 5 de l'amorçage (`scripts/amorcer-controles.ts`, PR-IMPORT A7b, 24/11/2026) : IMP-T5 pour
 * IMP-C4, C5 et C6 (F17 : la donnée cassée juste avant le contrôle, refus, rien d'écrit hors de `.amorcage/`), et
 * IMP-T9 (des liens qui portent `etat` et `verifieLe` : même catalogue, même empreinte). Les deux constructions sont
 * réelles (`construire-publication.ts`), sur le petit corpus d'`aidesAmorcer.ts`. A7c (24/11/2026) : IMP-C7 à C9
 * (`scripts/amorcer-adresses.ts`), branchés dans chaque amorçage vert, et leur IMP-T5. A-4 (PR-MENAGE-IMPORT, 25/11/2026) :
 * les œuvres de D27 qu'IMP-C7 admet, nommées au message final, à l'amorçage comme à la reprise (lues dans `PRET`).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { A7C, controleC7, SORTIE_REUNION } from '../../scripts/amorcer-adresses.ts';
import { controlesEtape5, type Controle, type Exports } from '../../scripts/amorcer-controles.ts';
import type { Etape5, Lieux } from '../../scripts/amorcer-ecriture.ts';
import { RefusAmorcage } from '../../scripts/amorcer-lecture.ts';
import type { Calcul, Options } from '../../scripts/amorcer.ts';
import { arbitragesDe } from '../../src/lib/catalog/vuePages.ts';
import { registreDe } from '../../src/publieur/ecrivainPython.ts';
import { A_BLANC, arretAu, carte, CORPUS, dossierDeVerrou, fiche, json, LIEN, mention, reelle, scene, TMDB, type Scene } from './aidesAmorcer.ts';

// L'amorçage ne prend pas de `--reference` : ses constructions lisent celle de l'emplacement par défaut, ici remplacée par
// la référence d'exemple (la vraie va quitter Git, 31/12/2026).
vi.mock('../../src/lib/catalog/reference.ts', async (original) => ({
  ...(await original<object>()),
  cheminReference: () => 'tests/fixtures/corpus-exemple/divergences-connues.json',
}));
// De même pour les signalements, que Git ne suit plus (PR sans données, tranche 11, 1/1/2027).
vi.mock('../../src/lib/catalog/catalogue.ts', async (original) => {
  const reel = await original<typeof import('../../src/lib/catalog/catalogue.ts')>();
  return {
    ...reel,
    cheminsParDefaut: (racine: string) => ({ ...reel.cheminsParDefaut(racine), creatorFlags: 'tests/fixtures/corpus-exemple/creator-flags.json' }),
  };
});

/** Le corpus des aides, que la construction publie sans bloquant : le fichier des redirections, la source et les épisodes complets. */
const episode = (guid: string, date: string): string => json({ guid, sourceId: 's', title: `Épisode ${guid}`, date, youtubeUrl: `https://www.youtube.com/watch?v=${guid.padEnd(11, '_')}`, transcriptStatus: 'auto', guests: [] });
const CORPUS_C = {
  ...CORPUS,
  'src/content/redirections-oeuvres.json': '{}\n',
  'src/content/sources/s.json': json({ id: 's', title: 'S', theme: { fontBody: 'Reco Body', colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#f00' } }, recoPrefix: 'ubm' }),
  'src/content/episodes/s/e1.json': episode('e1', '2026-01-01'),
  'src/content/episodes/s/e2.json': episode('e2', '2026-01-02'),
};

const FAIT = A_BLANC.replace('amorçage à blanc, rien n’est écrit', 'amorçage fait');
const RIEN = ' ; rien n’est écrit hors de .amorcage/, effacé';
/** L'étape 5 réelle, la donnée cassée juste avant (F17). */
const casseeAvant = (casser: (l: Lieux) => void): Etape5 => (o, c, l) => {
  casser(l);
  return controlesEtape5()(o, c, l);
};
const reecrire = (fichier: string, changer: (v: Record<string, unknown>) => object): void =>
  writeFileSync(fichier, json(changer(JSON.parse(readFileSync(fichier, 'utf8')))));
const i1 = (l: Lieux, ou: 'provisoire' | 'commit'): string => join(ou === 'provisoire' ? l.provisoire : join(l.tmp, 'commit', 'content'), 'items', 's', 'i1.json');

/** Un amorçage vert, ses contrôles réels ; rend sa scène et l'empreinte que dit le message, celle d'`AMORCAGE.json`. */
function amorcageVert(plus: Record<string, string> = {}, journaux = ''): { s: Scene; empreinte: string } {
  const s = scene(CORPUS_C);
  const r = s.lancer(s.args(plus), reelle(dossierDeVerrou(), controlesEtape5(A7C)));
  const empreinte = /\(empreinte ([0-9a-f]{64})\)$/.exec(r.texte)?.[1] ?? '';
  expect(r).toEqual({ code: 0, texte: `${FAIT}${journaux} ; rien de public ne change (empreinte ${empreinte})` });
  expect(JSON.parse(readFileSync(join(s.p.contenu, 'AMORCAGE.json'), 'utf8')).empreinte).toBe(empreinte);
  return { s, empreinte };
}

describe('A7b : IMP-C4, C5 et C6 à l’étape 5', () => {
  it('IMP-T5, vert : les deux constructions ont la même empreinte, qui va dans AMORCAGE.json et dans le message', () => {
    amorcageVert();
  });

  it('IMP-T9 : des liens qui portent etat et verifieLe donnent le même catalogue, la même empreinte', () => {
    const journaux = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    writeFileSync(join(journaux, 'adresses.jsonl'), json({ le: '2026-11-20T10:00:01.000Z', etape: 'reunion', sourceId: 's', etat: 'ok', cle: TMDB, url: TMDB, oeuvre: 'i1' }));
    const avec = amorcageVert({ '--journaux': journaux }, ' ; journaux : 1 ligne, dont 0 sans lien de l’œuvre, 0 ligne coupée');
    expect(JSON.parse(readFileSync(join(avec.s.p.contenu, 'items', 's', 'i1.json'), 'utf8')).links)
      .toEqual([{ url: TMDB, label: LIEN.label, kind: 'streaming', ethics: 'neutral', etat: 'ok', verifieLe: '2026-11-20T10:00:01.000Z' }]);
    expect(avec.empreinte).toBe(amorcageVert().empreinte);
  });

  it('IMP-T5 (F17) : chaque contrôle rouge sur sa donnée cassée juste avant lui ; refus nommé, rien d’écrit hors de .amorcage/', () => {
    const cas: [string, (l: Lieux) => void, RegExp][] = [
      ['C5, comptes', (l) => writeFileSync(join(l.provisoire, 'recos', 's', 'ubm-3.json'), json({ id: 'ubm-3' })),
        /^IMP-C5 : les comptes diffèrent : recos : 2 fichiers, 2 identifiants dans le commit, 3 fichiers, 3 identifiants dans \.amorcage\/$/],
      ['C5, chemins', (l) => {
        writeFileSync(join(l.provisoire, 'sources', 'notes.txt'), 'x');
        rmSync(join(l.provisoire, 'redirections-oeuvres.json')); // les comptes n'y voient rien : zéro redirection des deux côtés
      }, /^IMP-C5 : les chemins diffèrent : absents de \.amorcage\/ : 1 \(dont redirections-oeuvres\.json\) ; en plus dans \.amorcage\/ : 1 \(dont sources\/notes\.txt\)$/],
      ['C5, octets', (l) => { // trois fichiers touchés, deux comptés : la fiche i2 ne change que par ses liens (PRIMP-D2)
        reecrire(join(l.provisoire, 'recos', 's', 'ubm-2.json'), (v) => ({ ...v, quote: 'autre' }));
        reecrire(i1(l, 'provisoire'), (v) => ({ ...v, title: 'Autre' }));
        reecrire(join(l.provisoire, 'items', 's', 'i2.json'), (v) => ({ ...v, links: [LIEN] }));
      }, /^IMP-C5 : fichiers différents du commit hors des liens des fiches : 2 \(dont items\/s\/i1\.json\)$/],
      ['C6', (l) => reecrire(i1(l, 'provisoire'), (v) => ({ ...v, links: [{ ...LIEN, url: 'pas une adresse' }] })), /^IMP-C6 : la construction sur \.amorcage\/ refuse : \d+ bloquants?, dont .+$/],
      ['C4, la construction du commit', (l) => reecrire(i1(l, 'commit'), (v) => ({ ...v, links: [{ ...LIEN, url: 'pas une adresse' }] })),
        /^IMP-C4 : la construction sur le commit refuse, rien à quoi comparer : \d+ bloquants?, dont .+$/],
      ['C4, l’empreinte', (l) => reecrire(i1(l, 'provisoire'), (v) => ({ ...v, links: [...(v.links as object[]), { label: 'Autre', url: 'https://www.example.org/autre' }] })),
        /^IMP-C4 : l’export amorcé a l’empreinte [0-9a-f]{64}, celui du commit [0-9a-f]{64} : liens : 1 lignes contre 2, 1 différentes \(dont .+\)$/],
    ];
    for (const [nom, casser, attendu] of cas) {
      const s = scene(CORPUS_C);
      mkdirSync(s.p.contenu); // --publication et --vignettes absents : l'étape 7 jouée trop tôt les écrirait
      const avant = s.releve();
      const r = s.lancer(s.args(), reelle(dossierDeVerrou(), casseeAvant(casser)));
      expect([nom, r.code, r.texte.endsWith(RIEN) ? r.texte.slice(0, -RIEN.length) : r.texte]).toEqual([nom, 1, expect.stringMatching(attendu)]);
      expect([nom, s.releve()]).toEqual([nom, avant]);
    }
  });
});

/** Le refus d'un contrôle joué seul : son code et son message, ou `null` s'il passe. */
const refusDe = (jouer: () => void): [number, string] | null => {
  try {
    jouer();
    return null;
  } catch (e) {
    if (!(e instanceof RefusAmorcage)) throw e;
    return [e.code, e.message];
  }
};
const SANS = {} as Calcul;
const AUCUN = {} as Exports;

/** La décision du lot 5 sur l'`attribut` de i1, vers `valeur` ; l'adresse écrite autrement, la même par `cleAdresse` (F11). */
const decision = (code: string, attribut: string, valeurs: [string, string], valeur: string) => ({ oeuvre: 'i1', code, url: TMDB.replace('www.themoviedb.org', 'WWW.THEMOVIEDB.ORG'),
  attribut, valeurs: [{ source: 'ubm-1', valeur: valeurs[0] }, { source: 'ubm-2', valeur: valeurs[1] }], proposition: valeur, decision: valeur, option: 'A', raison: 'r' });
const lot5 = (entites: object[]): unknown => ({ lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09', entites });
/** A-4, F8 : deux attributs divergents tranchés sur une même œuvre, `kind` et `ethics`. */
const KIND_ETHICS = [decision('L5-1', 'kind', ['streaming', 'official'], 'streaming'), decision('L5-2', 'ethics', ['neutral', 'avoid'], 'neutral')];

/** Un provisoire où les deux cartes de i1 divergent sur `kind` (D27), et le dossier de décisions du lot 5 qui le tranche ou non. */
function divergence(decide: boolean, logo = false, ethics = false): { o: Options; l: Lieux; c: Calcul } {
  const d = mkdtempSync(join(tmpdir(), 'amorcer-c7-'));
  const poser = (chemin: string, v: unknown): void => {
    mkdirSync(join(d, chemin, '..'), { recursive: true });
    writeFileSync(join(d, chemin), json(v));
  };
  poser('contenu/items/s/i1.json', { ...(fiche('i1') as object), links: [LIEN] });
  poser('contenu/recos/s/ubm-1.json', carte('ubm-1', logo ? { links: [{ ...LIEN, logoUrl: 'https://exemple.test/a.png' }] } : {}));
  poser('contenu/recos/s/ubm-2.json', carte('ubm-2', { links: [{ ...LIEN, kind: 'official', ...(ethics ? { ethics: 'avoid' } : {}), ...(logo ? { logoUrl: 'https://exemple.test/b.png' } : {}) }] }));
  poser('contenu/mentions/s/ubm-1.json', mention('ubm-1'));
  poser('contenu/mentions/s/ubm-2.json', mention('ubm-2'));
  poser('arbitrages/lot5-decisions-2026-11-09.json', lot5(!decide ? [] : ethics ? KIND_ETHICS : KIND_ETHICS.slice(0, 1)));
  const o = { source: 's', arbitrages: join(d, 'arbitrages') } as Options;
  return { o, l: { provisoire: join(d, 'contenu'), tmp: join(d, 'tmp') }, c: { decisionsLiens: arbitragesDe(o.arbitrages, {}).decisionsLiens } as Calcul };
}

/** L'étape 5 réelle avec IMP-C7 à C9, la donnée cassée juste avant le contrôle `n` (0 : C7, 1 : C8, 2 : C9), F17. */
const casseeAvantA7c = (n: number, casser: Controle): Etape5 => controlesEtape5([...A7C.slice(0, n), casser, ...A7C.slice(n)]);

describe('A7c : IMP-C7, C8 et C9 après IMP-C4', () => {
  it('F1 : la sortie de la réunion à blanc, écrite par le vrai code Python, se lit par le schéma d’IMP-C7', () => {
    const brut: unknown = JSON.parse(readFileSync(join('tests', 'fixtures', 'amorcage', 'reunion-a-blanc.json'), 'utf8'));
    expect(SORTIE_REUNION.parse(brut)).toEqual(brut);
  });

  it('IMP-C7, D27 : une œuvre différée passe si le lot 5 tranche chacun de ses attributs divergents, refuse sinon', () => {
    const tranchee = divergence(true);
    expect(refusDe(() => controleC7()(tranchee.o, tranchee.c, tranchee.l, AUCUN))).toBeNull();
    const non = divergence(false);
    expect(refusDe(() => controleC7()(non.o, non.c, non.l, AUCUN)))
      .toEqual([1, `IMP-C7 : la réunion à blanc sur .amorcage/ différerait hors des décisions du lot 5 : 1 (dont i1)${RIEN}`]);
  });

  it('T1-3 : un attribut divergent que le lot 5 ne peut pas trancher (logoUrl) garde la fiche différée, même si kind est tranché', () => {
    const { o, l, c } = divergence(true, true);
    expect(refusDe(() => controleC7()(o, c, l, AUCUN)))
      .toEqual([1, `IMP-C7 : la réunion à blanc sur .amorcage/ différerait hors des décisions du lot 5 : 1 (dont i1)${RIEN}`]);
  });

  it('T1-13 : IMP-C7 juge les décisions lues pour l’empreinte, pas le fichier tel qu’il est devenu', () => {
    const { o, l, c } = divergence(true);
    writeFileSync(join(o.arbitrages, 'lot5-decisions-2026-11-09.json'), json({ lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09', entites: [] }));
    expect(refusDe(() => controleC7()(o, c, l, AUCUN))).toBeNull();
  });

  it('IMP-C7 : une sortie hors du schéma, un code 2 ou un code inconnu refusent, sans jamais passer', () => {
    const { o, l } = divergence(true);
    const fils = (status: number, stdout: string) => ({ lancer: () => ({ status, signal: null, stdout, stderr: 'la panne\n' }) });
    const [vide, horsSchema] = ['{"aEcrire": [], "aTrancher": [], "aCorriger": [], "pannes": []}', '{"aEcrire": []}'];
    expect([[0, vide], [1, horsSchema], [2, vide], [3, vide]].map(([code, sortie]) => refusDe(() => controleC7(fils(code as number, sortie as string))(o, SANS, l, AUCUN)))).toEqual([
      null,
      [1, `IMP-C7 : la réunion à blanc : sortie hors du schéma attendu${RIEN}`],
      [2, `IMP-C7 : la réunion à blanc : la panne${RIEN}`],
      [2, `IMP-C7 : la réunion à blanc : code 3 inconnu${RIEN}`],
    ]);
  });

  it('IMP-T5 (F17), C7 à C9 : chaque contrôle rouge sur sa donnée cassée juste avant lui ; refus nommé, rien d’écrit hors de .amorcage/', () => {
    const cas: [string, number, Controle, RegExp][] = [
      ['C7', 0, (_o, _c, l) => reecrire(i1(l, 'provisoire'), ({ links: _, ...v }) => v),
        /^IMP-C7 : la réunion à blanc sur \.amorcage\/ écrirait 1 fiche \(dont i1\)$/],
      ['C8', 1, (_o, _c, _l, e) => { // l'export lu lui-même : chaque contrôle reçoit son propre objet `Exports`
        const l = e.amorcage.lignes!;
        e.amorcage.lignes = { ...l, oeuvres: l.oeuvres.map((x) => ({ ...x, title: 'Autre' })) };
      },/^IMP-C8 : 1 adresse d’œuvre de la V1 sur 3 n’a pas la même issue dans les deux exports \(dont \/s\/oeuvre\/i1 : 200 « Titre » de Autrice contre 200 « Autre » de Autrice\)$/],
      ['C9, comptes', 2, (_o, _c, l) => reecrire(registreDe(l.provisoire), (v) => {
        const ids = v.ids as Record<string, Record<string, unknown>>;
        return { ...v, ids: { ...ids, i3: { ...ids.i3, etat: 'supprime', le: '2026-11-24' } } };
      }), /^IMP-C9 : le registre de \.amorcage\/ compte 2 vivants, 0 fusionné, 1 supprimé ; celui tiré du commit 3 vivants, 0 fusionné, 0 supprimé$/],
      ['C9, comptes du fils', 2, (_o, c) => { c.registre.comptes = { ...c.registre.comptes, vivants: 99 }; },
        /^IMP-C9 : les comptes du fils Python \(\{"vivants":99,"fusionnes":0,"supprimes":0,"retires":0\}\) diffèrent de la lecture TS de son registre \(\{"vivants":3,"fusionnes":0,"supprimes":0,"retires":0\}\)$/],
      ['C9, fiches', 2, (_o, _c, l) => rmSync(join(l.provisoire, 'items', 's', 'i3.json')),
        /^IMP-C9 : le registre ne compte pas les fiches de \.amorcage\/ : vivants sans fiche : i3$/],
      ['C9, redirections', 2, (_o, _c, l) => writeFileSync(join(l.provisoire, 'redirections-oeuvres.json'), json({ '/s/oeuvre/i3': '/s/oeuvre/i1' })),
        /^IMP-C9 : 1 redirection sans sa source « fusionné » vers sa cible au registre \(dont \/s\/oeuvre\/i3 → \/s\/oeuvre\/i1 : vivant\)$/],
    ];
    for (const [nom, n, casser, attendu] of cas) {
      const s = scene(CORPUS_C);
      mkdirSync(s.p.contenu); // --publication et --vignettes absents : l'étape 7 jouée trop tôt les écrirait
      const avant = s.releve();
      const r = s.lancer(s.args(), reelle(dossierDeVerrou(), casseeAvantA7c(n, casser)));
      expect([nom, r.code, r.texte.endsWith(RIEN) ? r.texte.slice(0, -RIEN.length) : r.texte]).toEqual([nom, 1, expect.stringMatching(attendu)]);
      expect([nom, s.releve()]).toEqual([nom, avant]);
    }
  });
});

describe('A-4 (PR-MENAGE-IMPORT) : les œuvres de D27 admises par IMP-C7 sont nommées au message final', () => {
  it('F8 : une œuvre aux deux attributs divergents tranchés (kind et ethics) est une œuvre ; ethics non tranché la refuse', () => {
    const { o, l, c } = divergence(true, false, true);
    expect(controleC7()(o, c, l, AUCUN)).toEqual(['i1']);
    writeFileSync(join(o.arbitrages, 'lot5-decisions-2026-11-09.json'), json(lot5(KIND_ETHICS.slice(0, 1)))); // la fixture diverge bien sur ethics
    expect(refusDe(() => controleC7()(o, { decisionsLiens: arbitragesDe(o.arbitrages, {}).decisionsLiens } as Calcul, l, AUCUN)))
      .toEqual([1, `IMP-C7 : la réunion à blanc sur .amorcage/ différerait hors des décisions du lot 5 : 1 (dont i1)${RIEN}`]);
  });

  // Un amorçage réel ne peut pas porter de D27 sur le petit corpus : l'écart C3 manque à la référence datée du dépôt (IMP-C6 refuse).
  // Les contrôles réels jouent, suivis d'un contrôle qui rend les œuvres comme IMP-C7 les rend (le rendu d'IMP-C7 : test F8 ci-dessus).
  const avecD27 = (ids: string[], renommer?: (de: string, vers: string) => void) => reelle(dossierDeVerrou(), controlesEtape5([...A7C, () => ids]), renommer);
  const fin = (r: { texte: string }, d27: string): string => `${FAIT} ; ${d27} ; rien de public ne change (empreinte ${/\(empreinte ([0-9a-f]{64})\)$/.exec(r.texte)?.[1] ?? ''})`;

  it('un amorçage avec une œuvre de D27 : le message la nomme', () => {
    const s = scene(CORPUS_C);
    const r = s.lancer(s.args(), avecD27(['i1']));
    expect(r).toEqual({ code: 0, texte: fin(r, '1 œuvre de D27, tranchée par le lot 5 : i1') });
  });

  it('la reprise après un arrêt à l’étape 7 la nomme encore, lue dans PRET (l’étape 5 n’est pas rejouée)', () => {
    const s = scene(CORPUS_C);
    expect(() => s.lancer(s.args(), avecD27(['i1'], arretAu(1)))).toThrow('arrêt simulé au renommage n° 1');
    const r = s.lancer(s.args(), reelle(dossierDeVerrou()));
    expect([r.code, r.texte.replace(/^reprise de l’amorçage arrêté \(AM-6\), déjà écrits avant elle : [^;]* ; /, '')]).toEqual([0, fin(r, '1 œuvre de D27, tranchée par le lot 5 : i1')]);
  });

  it('un PRET écrit avant A-4, sans d27 : la reprise le lit comme une liste vide', () => {
    const s = scene(CORPUS_C);
    expect(() => s.lancer(s.args(), avecD27(['i1'], arretAu(1)))).toThrow('arrêt simulé au renommage n° 1');
    const pret = join(s.p.contenu, '.amorcage', 'PRET');
    const { d27, ...avant } = JSON.parse(readFileSync(pret, 'utf8'));
    expect(d27).toEqual(['i1']);
    writeFileSync(pret, json(avant));
    const r = s.lancer(s.args(), reelle(dossierDeVerrou()));
    expect([r.code, r.texte]).toEqual([0, expect.stringMatching(/ ; non copié : src\/content\/sources\/README\.md ; rien de public ne change \(empreinte [0-9a-f]{64}\)$/)]);
  });

  it('onze œuvres de D27 : le message en nomme dix, dans l’ordre rendu par les contrôles', () => {
    const s = scene(CORPUS_C);
    const r = s.lancer(s.args(), avecD27(Array.from({ length: 11 }, (_, i) => `o${i + 1}`)));
    expect(r).toEqual({ code: 0, texte: fin(r, '11 œuvres de D27, tranchées par le lot 5 : o1, o2, o3, o4, o5, o6, o7, o8, o9, o10') });
  });
});
