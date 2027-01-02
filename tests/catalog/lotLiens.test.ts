/**
 * Le calcul du lot 1 (adresses et libellés, `lotLiens.ts`) et ses contrôles
 * (`lotControles.ts`), sur un petit corpus en mémoire. L'outil lui-même est
 * testé dans `lotValeursOutil.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { attributsPerdus, canonique, formatDe, lireCsv, problemesDeVerification, parPointDeCode, reecritureFidele, serialiser } from '../../src/lib/catalog/lotControles.ts';
import { adressesAVerifier, calculerLot1, problemesDeForme, REGLES } from '../../src/lib/catalog/lotLiens.ts';
import { CAS, enMemoire, FICHIERS } from './lotFixture.ts';

describe('calculerLot1', () => {
  const r = calculerLot1(enMemoire());
  const de = (fichier: string, champ: string) => r.changements.find((c) => c.fichier === fichier && c.champ === champ);

  it('réécrit chaque adresse dans sa forme fixe, partout (D-3 A), Steam réduit à son identifiant (D-4 A)', () => {
    expect(de('recos/s/1.json', 'links[1].url')?.apres).toBe('https://www.themoviedb.org/tv/94801/watch?locale=FR');
    expect(de('recos/s/1.json', 'externalIds.watchPage')?.apres).toBe('https://www.themoviedb.org/tv/94801/watch?locale=FR');
    expect(de('items/s/i1.json', 'externalIds.watchPage')?.apres).toBe('https://www.themoviedb.org/tv/94801/watch?locale=FR');
    expect(de('recos/s/2.json', 'links[2].url')?.apres).toBe('https://open.spotify.com/album/3TlV2mJz0LuEwNlEMTx2vb');
    expect(de('recos/s/3.json', 'links[0].url')?.apres).toBe('https://www.deezer.com/artist/399');
    expect(de('recos/s/3.json', 'linkOverrides["Deezer"]')?.apres).toBe('https://www.deezer.com/artist/399');
    expect(de('recos/s/4.json', 'links[0].url')?.apres).toBe('https://store.steampowered.com/app/2544110/');
  });

  it('applique la liste validée, puis la nature d’après l’adresse (L-01 B), sauf sur les recos écartées', () => {
    expect(de('recos/s/1.json', 'links[1].label')).toMatchObject({ apres: 'TMDB — où regarder', regle: REGLES.table });
    expect(de('recos/s/2.json', 'links[0].label')).toMatchObject({ apres: 'Deezer — page artiste', regle: REGLES.nature });
    expect(de('recos/s/2.json', 'links[1].label')?.apres).toBe('Qobuz — page artiste');
    expect(de('recos/s/1.json', 'links[0].label')).toBeUndefined();
    expect(de('recos/s/3.json', 'links[0].label')).toBeUndefined();
  });

  it('renomme la clé de surcharge avec son libellé, à sa place, et laisse une surcharge sans effet telle quelle', () => {
    expect(de('recos/s/1.json', 'linkOverrides : clé "Où regarder"')).toMatchObject({ avant: 'Où regarder', apres: 'TMDB — où regarder', regle: REGLES.cle });
    expect(Object.keys(r.apres.get('recos/s/1.json')!.linkOverrides as Json)).toEqual(['TMDB — où regarder', 'YouTube']);
    expect(Object.keys(r.apres.get('items/s/i1.json')!.linkOverrides as Json)).toEqual(['TMDB — où regarder']);
    expect(r.surchargesInertes).toEqual([{ fichier: 'recos/s/1.json', cle: 'YouTube' }]);
    expect(r.surchargesAutrePlateforme.map((s) => s.fichier)).toEqual(['recos/s/1.json', 'items/s/i1.json']);
  });

  it('garde la clé de surcharge d’une reco écartée, dont le libellé n’est pas réécrit', () => {
    expect(Object.keys(r.apres.get('recos/s/3.json')!.linkOverrides as Json)).toEqual(['Deezer']);
    expect(r.changements.filter((c) => c.fichier === 'recos/s/3.json' && c.regle === REGLES.cle)).toEqual([]);
  });

  describe('les cas difficiles', () => {
    const c = calculerLot1(enMemoire({ ...FICHIERS, ...CAS }));
    const dc = (fichier: string, champ: string) => c.changements.find((x) => x.fichier === fichier && x.champ === champ);

    it('lit la nature sur l’adresse que la surcharge affiche, quand elle reste sur la plateforme', () => {
      expect(dc('recos/s/5.json', 'links[0].label')?.apres).toBe('Deezer — page artiste');
      expect(Object.keys(c.apres.get('recos/s/5.json')!.linkOverrides as Json)).toEqual(['Deezer — page artiste']);
    });

    it('signale, sans renommer, deux clés qui viseraient un même libellé', () => {
      expect(c.surchargesEnConflit).toEqual([{ fichier: 'recos/s/6.json', cles: ['Où regarder', 'TMDB — où regarder'], cible: 'TMDB — où regarder' }]);
      expect(Object.keys(c.apres.get('recos/s/6.json')!.linkOverrides as Json)).toEqual(['Où regarder', 'TMDB — où regarder']);
      expect(c.changements.filter((x) => x.fichier === 'recos/s/6.json' && x.regle === REGLES.cle)).toEqual([]);
    });

    it('liste chaque carte qui perd un lien affiché : même libellé, même adresse, ou un customLink heurté', () => {
      const perdus = Object.fromEntries(c.cartesQuiPerdent.map((x) => [x.fichier, x.perdus.map((l) => l.origine)]));
      expect(perdus).toEqual({
        'recos/s/2.json': ['links[4]'],
        'recos/s/6.json': ['links[1]'],
        'recos/s/7.json': ['links[1]', 'links[2]'],
      });
    });
  });

  it('ne perd aucun attribut de lien, et le contrôle voit une perte', () => {
    const avant = new Map(enMemoire().recos.concat(enMemoire().items).map((e) => [e.chemin, e.donnees!]));
    expect(attributsPerdus(avant, r.apres).perdus).toEqual([]);
    const abime = structuredClone(r.apres.get('recos/s/2.json')!);
    delete ((abime.links as Json[])[1]).ethics;
    expect(attributsPerdus(avant, new Map([['recos/s/2.json', abime]])).perdus).toEqual(['recos/s/2.json links[1] : clés changées', 'recos/s/2.json links[1].ethics : changé']);
  });

  it('ne garde que les fichiers qui changent, et ne trouve plus rien au rejeu', () => {
    expect([...r.apres.keys()].sort()).toEqual(['items/s/i1.json', 'recos/s/1.json', 'recos/s/2.json', 'recos/s/3.json', 'recos/s/4.json']);
    const rejoue = enMemoire();
    for (const e of [...rejoue.recos, ...rejoue.items]) if (r.apres.has(e.chemin)) e.donnees = r.apres.get(e.chemin);
    expect(calculerLot1(rejoue).changements).toEqual([]);
  });

  it('liste les adresses à vérifier, une par couple avant/après', () => {
    const a = adressesAVerifier(r.changements);
    expect(a.find((x) => x.plateforme === 'themoviedb.org')?.occurrences).toBe(3);
    expect(new Set(a.map((x) => `${x.avant} ${x.apres}`)).size).toBe(a.length);
  });

  it('refuse un corpus sans mention, ou dont deux fichiers portent le même identifiant', () => {
    expect(problemesDeForme({ ...enMemoire(), mentions: [] })).toContain('mentions : aucun fichier');
    const c = enMemoire();
    c.recos.push({ chemin: 'recos/s/9.json', donnees: { id: 'ubm-1' } });
    expect(problemesDeForme(c)).toEqual(['recos/s/9.json : identifiant ubm-1 déjà porté par recos/s/1.json']);
  });
});

describe('les contrôles du lot', () => {
  it('écrit un fichier dans son format, et refuse celui qui ne se réécrirait pas à l’identique', () => {
    const t = '{\r\n  "a": [\r\n    1\r\n  ]\r\n}\r\n';
    expect(formatDe(t)).toEqual({ indentation: '  ', finDeLigne: '\r\n', finale: true });
    expect(reecritureFidele(t)).toBe(true);
    expect(reecritureFidele('{"a": 1}')).toBe(false);
    expect(reecritureFidele('{\n  "titre": "\\u00e9"\n}\n')).toBe(false);
    expect(reecritureFidele('{ pas du json')).toBe(false);
  });

  it('range les clés objet par objet, sur le fichier d’avant : trié, l’objet le reste ; sinon il garde son ordre', () => {
    const f = { indentation: '  ', finDeLigne: '\n' as const, finale: true };
    const cles = (t: string, ...chemin: (string | number)[]) =>
      Object.keys(chemin.reduce((x, k) => (x as Record<string | number, unknown>)[k], JSON.parse(t) as unknown) as object);
    // Le haut est trié ; seul le premier lien ne l'est pas (le cas de `recos/…/0660.json`).
    const ancien = { id: 'r', links: [{ kind: 'site', ethics: 'indie', label: 'Site', url: 'https://x' }], title: 'T', watchProviders: [{ ethics: 'indie', name: 'A', url: 'https://a' }] };
    const d = {
      ...ancien,
      links: [...ancien.links, { url: 'https://y', kind: 'video', label: 'Bande-annonce' }],
      watchProviders: [...ancien.watchProviders, { name: 'Netflix', url: 'https://www.netflix.com/title/1', ethics: 'avoid' }],
      externalIds: { tmdb: '1' },
    };
    const t = serialiser(d, f, ancien);
    expect(cles(t)).toEqual(['externalIds', 'id', 'links', 'title', 'watchProviders']);
    expect(cles(t, 'links', 0)).toEqual(['kind', 'ethics', 'label', 'url']);
    expect(cles(t, 'links', 1)).toEqual(['kind', 'label', 'url']);

    // Une liste reconstruite dans l'ordre de l'outil (C2 sur `watchProviders` d'une fiche) : chaque objet suit celui d'avant.
    const fiche = { id: 'f', watchProviders: [{ url: 'https://a', ethics: 'avoid', name: 'A' }] };
    const refaite = { ...fiche, watchProviders: [{ name: 'A', url: 'https://a', ethics: 'avoid' }, { name: 'B', url: 'https://b' }] };
    const tf = serialiser(refaite, f, fiche);
    expect(cles(tf, 'watchProviders', 0)).toEqual(['url', 'ethics', 'name']);
    expect(cles(tf, 'watchProviders', 1)).toEqual(['url', 'name']);
    expect(cles(t, 'watchProviders', 1)).toEqual(['ethics', 'name', 'url']);

    // Un objet d'une clé ne dit rien : il suit l'objet qui le contient.
    const petit = { externalIds: { tmdb: '1' }, id: 'a', title: 'T' };
    expect(cles(serialiser({ ...petit, externalIds: { tmdb: '1', spotify: 's' } }, f, petit), 'externalIds')).toEqual(['spotify', 'tmdb']);
    const libre = { url: 'https://x', label: 'Site' };
    expect(serialiser({ ...libre, ethics: 'indie' }, f, libre)).toBe('{\n  "url": "https://x",\n  "label": "Site",\n  "ethics": "indie"\n}\n');
    expect(serialiser({ b: 1, a: 2 }, f)).toBe('{\n  "b": 1,\n  "a": 2\n}\n');
    expect(reecritureFidele(serialiser(d, f, ancien))).toBe(true);
  });

  it('retrouve un objet inchangé par son contenu, et range un objet neuf sur l’ordre le plus fréquent de sa liste', () => {
    const f = { indentation: '', finDeLigne: '\n' as const, finale: false };
    const ordre = (t: string, k: string, i: number, j?: number) => {
      const x = (JSON.parse(t) as Record<string, unknown[]>)[k]![i];
      return Object.keys((j === undefined ? x : (x as unknown[])[j]) as object);
    };
    // Un retrait décale les suivants : le survivant garde son ordre, pas celui du retiré.
    const decale = { id: 'r', title: 'T', w: [{ url: 'https://a', label: 'A', ethics: 'avoid' }, { ethics: 'indie', label: 'B', url: 'https://b' }] };
    expect(ordre(serialiser({ ...decale, w: [decale.w[1]] }, f, decale), 'w', 0)).toEqual(['ethics', 'label', 'url']);
    // Un objet neuf suit l'ordre majoritaire, pas le premier objet de la liste.
    const liens = { id: 'r', links: [{ url: 'https://a', kind: 'site', label: 'A' }, { kind: 'site', label: 'B', url: 'https://b' }, { kind: 'site', label: 'C', url: 'https://c' }], title: 'T' };
    expect(ordre(serialiser({ ...liens, links: [...liens.links, { url: 'https://d', label: 'D', kind: 'video' }] }, f, liens), 'links', 3)).toEqual(['kind', 'label', 'url']);
    // Deux clés dans l'ordre ne prouvent rien : dans un fichier non trié, les clés neuves vont à la fin.
    const hasard = { title: 'T', id: 'a', w: [{ name: 'A', url: 'https://a' }] };
    expect(ordre(serialiser({ ...hasard, w: [...hasard.w, { name: 'B', url: 'https://b', ethics: 'indie' }] }, f, hasard), 'w', 1)).toEqual(['name', 'url', 'ethics']);
    // Une liste de listes garde son modèle.
    const imbrique = { l: [[{ y: 1, x: 2, z: 3 }]], m: 1, n: 2 };
    expect(ordre(serialiser({ ...imbrique, l: [[{ y: 1, x: 2, z: 3, w: 4 }]] }, f, imbrique), 'l', 0, 0)).toEqual(['y', 'x', 'z', 'w']);
  });

  it('compare deux valeurs sans tenir compte de l’ordre de leurs clés', () => {
    expect(canonique({ b: [{ d: 1, c: 2 }], a: 1 })).toBe(canonique({ a: 1, b: [{ c: 2, d: 1 }] }));
    expect(canonique({ a: [1, 2] })).not.toBe(canonique({ a: [2, 1] }));
  });

  it('trie comme `sort_keys=True` de la V1 : par point de code, hors du plan multilingue de base compris', () => {
    expect(['\u{1F600}', '￿', 'b', 'a'].sort(parPointDeCode)).toEqual(['a', 'b', '￿', '\u{1F600}']);
    expect(parPointDeCode('ab', 'a')).toBeGreaterThan(0);
    expect(parPointDeCode('a', 'a')).toBe(0);
  });

  it('lit un CSV avec guillemets, virgules et retours à la ligne entre guillemets', () => {
    expect(lireCsv('a,b\r\n"x, ""y""","1\n2"\r\n')).toEqual([['a', 'b'], ['x, "y"', '1\n2']]);
  });

  it('n’accepte la vérification que si chaque couple calculé est marqué « bon », sans couple en trop', () => {
    const attendus = [{ avant: 'https://a/1', apres: 'https://a/2' }, { avant: 'https://b/1', apres: 'https://b/2' }];
    const csv = (r1: string, r2: string, plus = '') => `avant,après,résultat\nhttps://a/1,https://a/2,${r1}\nhttps://b/1,https://b/2,${r2}\n${plus}`;
    expect(problemesDeVerification(csv('bon', 'bon'), attendus)).toEqual([]);
    expect(problemesDeVerification(csv('bon', 'mauvais'), attendus)).toEqual(['marquée « mauvais » : https://b/1 → https://b/2']);
    expect(problemesDeVerification(csv('bon', ''), attendus)).toEqual(['marquée « vide » : https://b/1 → https://b/2']);
    expect(problemesDeVerification(csv('bon', 'bon', 'https://c/1,https://c/2,bon\n'), attendus)).toEqual(['absente du lot : https://c/1 → https://c/2']);
    expect(problemesDeVerification('avant,après,résultat\nhttps://a/1,https://a/2,bon\n', attendus)).toEqual(['non vérifiée : https://b/1 → https://b/2']);
    expect(problemesDeVerification('avant,après\n', attendus)).toEqual(['colonnes attendues : avant, après, résultat']);
    expect(problemesDeVerification('', attendus)).toEqual(['fichier de vérification vide']);
  });
});
