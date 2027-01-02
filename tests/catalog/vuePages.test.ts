/**
 * La vue des pages (lot 8, `05` § 3) : le corpus lu depuis les entrées des
 * collections, les décisions du lot 5 lues hors du dépôt (L8-3 A), la vue de
 * chaque citation publique et les refus qui arrêtent la construction.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { formeReco } from '../../src/lib/catalog/modele.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import {
  appliquerVue, arbitragesDe, calculerVuePages, corpusDesEntrees, decisionsDuLot5, ErreurDecisionsLot5, oeuvreDuModele, refusDeLaVue, VARIABLE_ARBITRAGES,
} from '../../src/lib/catalog/vuePages.ts';
import type { EntreeLue } from '../../src/lib/catalog/vuePages.ts';

const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
const dossier = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'vue-pages-'));
  dossiers.push(d);
  return d;
};

const CHAINE = 'https://www.youtube.com/@sylvqin';
const lien = (kind: string): Json => ({ label: 'YouTube — chaîne', url: CHAINE, kind, ethics: 'neutral' });
const reco = (id: string, plus: Json = {}): Json => ({
  id, sourceId: 's', episodeGuid: 'e1', title: 'Sylvqin', types: ['chaine'], status: 'validated', kind: 'reco', ...plus,
});
const mention = (id: string, plus: Json = {}): Json => ({
  id, itemId: 'a', status: 'validated', kind: 'reco', sourceRef: { sourceId: 's', episodeGuid: 'e1' }, ...plus,
});
const en = (id: string, data: Json): EntreeLue => ({ id, data });

/** Deux cartes d'une même chaîne : sans lien qui diverge par défaut, avec deux `kind` sinon. */
function entrees(kinds: [string, string] = ['streaming', 'streaming'], plus: Partial<Record<'recos' | 'mentions', EntreeLue[]>> = {}) {
  return {
    episodes: [en('s/e1', { guid: 'e1' })],
    items: [en('s/a', { id: 'a', title: 'Sylvqin', types: ['chaine'] })],
    recos: [en('s/1', reco('ubm-1', { links: [lien(kinds[0])] })), en('s/2', reco('ubm-2', { links: [lien(kinds[1])] })), ...(plus.recos ?? [])],
    mentions: [en('s/ubm-1', mention('ubm-1')), en('s/ubm-2', mention('ubm-2')), ...(plus.mentions ?? [])],
  };
}
const DECISION = { url: CHAINE, attribut: 'kind' as const, valeur: 'official', vues: ['social', 'streaming'] };

describe('corpusDesEntrees', () => {
  it('lit le fichier d’une entrée qui en a un, et prend ses données sinon', () => {
    const racine = dossier();
    mkdirSync(join(racine, 'src', 'content', 'items'), { recursive: true });
    writeFileSync(join(racine, 'src/content/items/a.json'), JSON.stringify({ id: 'a', title: 'Brut', types: ['film'], schemaVersion: 1 }));
    const c = corpusDesEntrees({
      episodes: [], recos: [], mentions: [en('m', { id: 'm' })],
      items: [{ id: 'a', filePath: 'src/content/items/a.json', data: { id: 'a', title: 'Lu par Zod' } }],
    }, racine);
    expect(c.items).toEqual([{ chemin: 'src/content/items/a.json', donnees: { id: 'a', title: 'Brut', types: ['film'], schemaVersion: 1 } }]);
    expect(c.mentions).toEqual([{ chemin: 'm', donnees: { id: 'm' } }]);
    expect(c.sources).toEqual([]);
    expect(c.redirections).toEqual({});
  });

  it('rapporte un fichier illisible, ou qui ne contient pas un objet, sans l’ignorer', () => {
    const racine = dossier();
    writeFileSync(join(racine, 'liste.json'), '[]');
    const c = corpusDesEntrees({
      episodes: [], recos: [], mentions: [],
      items: [{ id: 'x', filePath: 'absent.json', data: {} }, { id: 'y', filePath: 'liste.json', data: {} }],
    }, racine);
    expect(c.items[0].chemin).toBe('absent.json');
    expect(c.items[0].erreur).toMatch(/ENOENT/);
    expect(c.items[1]).toEqual({ chemin: 'liste.json', erreur: 'le fichier ne contient pas un objet JSON' });
  });
});

describe('decisionsDuLot5 (L8-3 A)', () => {
  const fichier = (contenu: unknown) => JSON.stringify(contenu);
  const VALIDE = {
    lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09',
    entites: [{ oeuvre: 'a', url: CHAINE, attribut: 'kind', valeurs: [{ source: 'ubm-1', valeur: 'streaming' }, { source: 'ubm-2', valeur: 'social' }], decision: 'official' }],
  };

  it('sans la variable, ne rend aucune décision : la vue dira ce qui lui manque', () => {
    expect(decisionsDuLot5({}).size).toBe(0);
    expect(decisionsDuLot5({ [VARIABLE_ARBITRAGES]: '' }).size).toBe(0);
  });

  it('lit le seul fichier lot5-decisions-*.json du dossier désigné', () => {
    const d = dossier();
    writeFileSync(join(d, 'lot5-decisions-2026-11-09.json'), fichier(VALIDE));
    writeFileSync(join(d, 'lot5-54d7c2aa.rapport.json'), '{}');
    expect(decisionsDuLot5({ [VARIABLE_ARBITRAGES]: d }).get('a')).toEqual([DECISION]);
  });

  it('refuse un dossier absent, sans fichier de décisions, ou qui en a deux', () => {
    const vide = dossier();
    const deux = dossier();
    writeFileSync(join(deux, 'lot5-decisions-1.json'), fichier(VALIDE));
    writeFileSync(join(deux, 'lot5-decisions-2.json'), fichier(VALIDE));
    expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: join(vide, 'absent') })).toThrow(/RECO_ARBITRAGES .* : dossier illisible/);
    expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: vide })).toThrow('un seul fichier lot5-decisions-*.json est attendu, 0 trouvé(s)');
    expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: deux })).toThrow('un seul fichier lot5-decisions-*.json est attendu, 2 trouvé(s)');
  });

  it('refuse un fichier de décisions faux, avec ce qui ne va pas', () => {
    const d = dossier();
    writeFileSync(join(d, 'lot5-decisions-x.json'), '{');
    expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: d })).toThrow('fichier de décisions illisible : JSON invalide');
  });

  it('chaque refus est une ErreurDecisionsLot5, un fichier qui ne se lit pas compris (revue 1 de PR-03c, F6)', () => {
    const vide = dossier();
    const faux = dossier();
    writeFileSync(join(faux, 'lot5-decisions-x.json'), '{');
    const repertoire = dossier();
    mkdirSync(join(repertoire, 'lot5-decisions-x.json'));
    for (const d of [join(vide, 'absent'), vide, faux]) expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: d })).toThrow(ErreurDecisionsLot5);
    expect(() => decisionsDuLot5({ [VARIABLE_ARBITRAGES]: repertoire })).toThrow(new ErreurDecisionsLot5(`${join(repertoire, 'lot5-decisions-x.json')} : illisible, EISDIR: illegal operation on a directory, read`));
  });

  it('N2-4 : un lecteur passé à arbitragesDe fournit les octets jugés (l’amorçage hache ceux-là), le disque n’est pas relu', () => {
    const d = dossier();
    const chemin = join(d, 'lot5-decisions-x.json');
    writeFileSync(chemin, '{');
    const lus: string[] = [];
    const lire = (c: string) => (lus.push(c), Buffer.from(fichier(VALIDE)));
    expect(arbitragesDe(d, {}, lire).decisionsLiens.get('a')).toEqual([DECISION]);
    expect(lus).toEqual([chemin]);
    expect(() => arbitragesDe(d, {})).toThrow(ErreurDecisionsLot5); // sans lecteur : le fichier du disque, comme avant
  });
});

describe('calculerVuePages', () => {
  it('donne la vue de chaque citation publique dans la forme des recos, et les œuvres du modèle', () => {
    const v = calculerVuePages(corpusDesEntrees(entrees(), ''), new Map(), false);
    expect([...v.recos.keys()]).toEqual(['ubm-1', 'ubm-2']);
    expect(v.recos.get('ubm-1')).toEqual(formeReco(reco('ubm-1', { links: [lien('streaming')] })));
    expect(v.oeuvres.get('a')?.links?.map((l) => l.url)).toEqual([CHAINE]);
  });

  it('laisse hors de la vue une citation dont la reco n’est pas validée : aucune page ne la montre', () => {
    const plus = { recos: [en('s/3', reco('ubm-3', { status: 'draft' }))], mentions: [en('s/ubm-3', mention('ubm-3'))] };
    expect([...calculerVuePages(corpusDesEntrees(entrees(undefined, plus), ''), new Map(), false).recos.keys()]).toEqual(['ubm-1', 'ubm-2']);
  });

  it('s’arrête sur une reco validée dont la mention ne l’est pas : la page la montrerait avec ses valeurs de la V1', () => {
    const plus = {
      recos: [en('s/4', reco('ubm-4')), en('s/7', { ...reco('ubm-7'), id: 7 })],
      mentions: [en('s/ubm-4', mention('ubm-4', { status: 'draft' }))],
    };
    expect(() => calculerVuePages(corpusDesEntrees(entrees(undefined, plus), ''), new Map(), false)).toThrow(
      'Vue des pages refusée : reco validée hors du public du modèle : ubm-4',
    );
  });

  it('laisse une reco validée sans mention telle quelle : le modèle n’en a rien, l’invariant l’avertit', () => {
    const plus = { recos: [en('s/6', reco('ubm-6'))] };
    expect([...calculerVuePages(corpusDesEntrees(entrees(undefined, plus), ''), new Map(), false).recos.keys()]).toEqual(['ubm-1', 'ubm-2']);
  });

  it('s’arrête sur un fichier du corpus illisible : la vue serait faite sans lui', () => {
    const plus = { recos: [{ id: 's/x', filePath: 'absent.json', data: {} }] };
    expect(() => calculerVuePages(corpusDesEntrees(entrees(undefined, plus), dossier()), new Map(), false)).toThrow(
      /Vue des pages refusée : fichier illisible : absent\.json \(ENOENT/,
    );
  });

  it('applique les décisions du lot 5 : les deux cartes et l’œuvre portent l’attribut tranché', () => {
    const v = calculerVuePages(corpusDesEntrees(entrees(['streaming', 'social']), ''), new Map([['a', [DECISION]]]), true);
    expect((v.recos.get('ubm-2')?.links as Json[])[0].kind).toBe('official');
    expect(v.oeuvres.get('a')?.links?.[0].kind).toBe('official');
  });

  it('s’arrête quand un lien reste à trancher : sans décision, la fiche de l’œuvre perdrait ses liens', () => {
    const corpus = corpusDesEntrees(entrees(['streaming', 'social']), '');
    expect(() => calculerVuePages(corpus, new Map(), false)).toThrow(
      'Vue des pages refusée : liens à trancher (lot 5) sur a : sans décision, leurs fiches perdraient leurs liens ; RECO_ARBITRAGES n’est pas posée',
    );
  });
});

describe('refusDeLaVue', () => {
  const sain = normaliser(corpusDesEntrees(entrees(), ''), { formeFixe: true });

  it('ne refuse rien sur un modèle sain', () => {
    expect(refusDeLaVue(sain, true)).toEqual([]);
  });

  it('dit, quand la variable est posée, que son fichier ne tranche pas ces liens', () => {
    const n = normaliser(corpusDesEntrees(entrees(['streaming', 'social']), ''), { formeFixe: true });
    expect(refusDeLaVue(n, true)).toEqual([
      'liens à trancher (lot 5) sur a : sans décision, leurs fiches perdraient leurs liens ; le fichier de décisions du lot 5 ne les tranche pas',
    ]);
  });

  it('refuse une décision périmée ou en double, un champ de vue sans écart, et une citation qui change de source', () => {
    const n = {
      ...sain,
      ecarts: [{ sorte: 'citation', entite: 'ubm-2', champ: 'sourceId', lot: 4, appliquee: true }],
      attributsLiensPerimes: [{ oeuvre: 'a', url: CHAINE, attribut: 'kind' }],
      decisionsLiensEnDouble: [{ oeuvre: 'b', url: CHAINE, attribut: 'ethics' }],
      inexpliques: [{ id: 'ubm-1', champ: 'title' }],
    } as unknown as ReturnType<typeof normaliser>;
    expect(refusDeLaVue(n, true)).toEqual([
      'source changée par un écart appliqué : ubm-2 (la page la garderait sous l’ancienne)',
      'décision du lot 5 prise sur d’autres valeurs que celles du corpus : a kind',
      'décision du lot 5 en double : b ethics',
      'champ de vue sans écart pour l’expliquer : ubm-1 title',
    ]);
  });
});

describe('appliquerVue', () => {
  it('remplace les champs de la vue, épisode compris, retire ceux qu’elle n’a pas, et garde l’identifiant, la source et le reste', () => {
    const data = {
      id: 'ubm-1', sourceId: { collection: 'sources', id: 's' }, episodeGuid: 'e1', title: 'Ancien', creator: 'Quelqu’un',
      types: ['film'], links: [], watchProviders: [{ label: 'X', url: 'https://x.fr' }],
    };
    const vue = { id: 'autre', sourceId: 's', episodeGuid: 'e9', title: 'Nouveau', types: ['chaine'], links: [lien('official')], kind: 'reco', status: 'validated' };
    expect(appliquerVue(data, vue)).toEqual({
      id: 'ubm-1', sourceId: { collection: 'sources', id: 's' }, episodeGuid: 'e9', title: 'Nouveau', types: ['chaine'],
      links: [lien('official')], kind: 'reco', status: 'validated', watchProviders: [{ label: 'X', url: 'https://x.fr' }],
    });
    expect(data.title).toBe('Ancien');
  });
});

describe('oeuvreDuModele', () => {
  it('rend l’œuvre, ou dit laquelle manque au modèle', () => {
    const v = calculerVuePages(corpusDesEntrees(entrees(), ''), new Map(), false);
    expect(oeuvreDuModele(v.oeuvres, 'a').id).toBe('a');
    expect(() => oeuvreDuModele(v.oeuvres, 'zz')).toThrow('œuvre zz absente du modèle : sa fiche ne peut pas montrer ses liens');
  });
});
