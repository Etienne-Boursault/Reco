/**
 * Ce que le catalogue public ne doit jamais faire en silence (PR-03b, revue 1) :
 * - la règle C (F5) : une valeur hostile, sur chaque champ publié et à chaque
 *   niveau, ne lève jamais, et elle est bloquante dès que la normalisation
 *   l'absorberait sur une entité publiée (PR03-D37, `type-champ`) ;
 * - PR03-D38 : ce que la vue des pages de la V1 montre et que le catalogue
 *   omettrait est bloquant (`citation-hors-public`).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { construireCatalogueDepuisCorpus } from '../../src/lib/catalog/catalogue.ts';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { problemesDeLigne } from '../../src/lib/catalog/schemaPublication.ts';
import { cheminsNull, nettoyer, nouveauJournal } from '../../src/lib/catalog/valeurs.ts';
import { corpusFixture, E1, E2, episode, etatDe, item, mention, nettoyerDossiers, optionsFixture, reco, source, SOURCE } from './catalogueFixture.ts';
import { HOSTILES } from './hostiles.ts';

afterAll(nettoyerDossiers);

const construire = (c: Corpus, etat = etatDe()) => construireCatalogueDepuisCorpus(c, etat, optionsFixture());
const regles = (r: ReturnType<typeof construire>) => r.bloquants.map((b) => `${b.regle} ${b.table ?? ''}:${b.cle ?? ''} ${b.champ ?? ''}`.trim());
/** La valeur que `nettoyer` laisse d'un champ (R-V2 à R-V4) : `undefined` pour `null`, `[]`, `{}`. */
const nettoye = (h: unknown): unknown => nettoyer({ x: h }, 'e', nouveauJournal()).x;
const mentions = (champs: Json) => [mention('ubm-1', 'a', E1, champs), mention('ubm-2', 'b', E1), mention('ubm-3', 'a', E2)];

describe('Règle C (F5) : HOSTILES sur les épisodes et les sources, à chaque niveau', () => {
  const champsEpisode = ['title', 'number', 'season', 'youtubeTitle', 'date', 'youtubeDuration', 'description', 'guests', 'sourceId'];
  const champsSource = ['title', 'tagline', 'hosts', 'description', 'rssUrl', 'youtubeChannel', 'website', 'theme', 'support', 'enabled'];
  const imbriques: [string, (h: unknown) => Json][] = [
    ['theme.colors', (h) => ({ theme: { colors: h } })],
    ['theme.colors.bg', (h) => ({ theme: { colors: { bg: h, surface: 's', text: 't', muted: 'm', accent: 'a' } } })],
    ['support[0]', (h) => ({ support: [h] })],
    ['support[0].url', (h) => ({ support: [{ platform: 'kofi', url: h }] })],
  ];
  const verifier = (c: Corpus, table: 'episodes' | 'sources', racine: string, quoi: string): void => {
    const r = construire(c);
    const ligne = r.lignes[table][0];
    const nomme = r.bloquants.some((b) => (b.champ ?? '').split(/[.[]/)[0] === racine.split(/[.[]/)[0]);
    expect(nomme || ligne === undefined || problemesDeLigne(table, ligne).length === 0, quoi).toBe(true);
  };

  it('jamais d’exception, un bloquant qui nomme le champ ou une valeur bien formée', () => {
    for (const h of HOSTILES) {
      for (const champ of champsEpisode) verifier(corpusFixture({ episodes: [episode(E1, { [champ]: h })] }), 'episodes', champ, `épisode ${champ} = ${JSON.stringify(h)}`);
      for (const champ of champsSource) verifier(corpusFixture({ sources: [source({ [champ]: h })] }), 'sources', champ, `source ${champ} = ${JSON.stringify(h)}`);
      for (const [champ, f] of imbriques) verifier(corpusFixture({ sources: [source(f(h))] }), 'sources', champ, `source ${champ} = ${JSON.stringify(h)}`);
    }
  });

  it('revue 1, point 7 : une chaîne mal formée (substitution isolée) est un bloquant, jamais une exception de l’export', () => {
    const r = construire(corpusFixture({ episodes: [episode(E1, { title: '\ud800' }), episode(E2)] }));
    expect(regles(r)).toEqual([`LISTE-FERMEE episodes:${E1} title`]);
  });
});

describe('PR03-D37 : une valeur mal formée d’une entité publiée est bloquante, jamais absorbée', () => {
  it('guestWork « true » sur une mention publique : bloquant (l’étoile serait perdue) ; sur une citation d’un épisode retiré : signalé', () => {
    const c = corpusFixture({ mentions: mentions({ guestWork: 'true' }) });
    expect(regles(construire(c))).toEqual(['type-champ citations:ubm-1 guestWork']);
    const r = construire(c, etatDe({ retires: [E1] }));
    expect(regles(r)).toEqual([]);
    expect(r.signalements.map((s) => `${s.regle} ${s.entite}`)).toContain('type-champ mentions:ubm-1.guestWork');
  });

  it('une année mal formée sur une œuvre publique : bloquant ; sur une œuvre que rien ne publie : signalée', () => {
    const r = construire(corpusFixture({ items: [item('a', { year: 'deux mille' }), item('b')] }));
    expect(regles(r).filter((x) => x.startsWith('type-champ'))).toEqual(['type-champ oeuvres:a year']);
    const autre = construire(corpusFixture({ items: [item('a'), item('b'), item('c', { year: 'deux mille' })] }));
    expect(regles(autre)).toEqual([]);
    expect(autre.signalements.map((s) => `${s.regle} ${s.entite}`)).toContain('type-champ items:c.year');
  });

  it('un même défaut vu par analyser et par la normalisation ne fait qu’un bloquant (F8)', () => {
    const seuls = (c: Corpus) => regles(construire(c)).filter((x) => x.startsWith('type-champ'));
    expect(seuls(corpusFixture({ mentions: mentions({ quote: 3 }) }))).toEqual(['type-champ citations:ubm-1 quote']);
    expect(seuls(corpusFixture({ mentions: mentions({ extractors: 'x' }) }))).toEqual(['type-champ citations:ubm-1 extractors']);
    expect(seuls(corpusFixture({ items: [item('a', { links: [1, { label: 'L', url: 'https://l.example' }] }), item('b')] })), 'un élément de lien illisible sur la fiche').toEqual(['type-champ oeuvres:a links']);
    const lien = { label: 'L', url: 'https://l.example', kind: 3 };
    expect(seuls(corpusFixture({ items: [item('a', { links: [1, lien] }), item('b')] })), 'un élément et un attribut d’une même liste').toEqual(['type-champ oeuvres:a links']);
  });

  it('tour 2, point 2 : un lien illisible d’une reco ne bloque que sa citation, pas aussi son œuvre (F8)', () => {
    const recos = [reco('ubm-1', 'Œuvre a', E1, { links: [3, { label: 'L', url: 'https://l.example' }] }), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2)];
    const r = construire(corpusFixture({ recos }));
    expect(regles(r).filter((x) => x.startsWith('type-champ'))).toEqual(['type-champ citations:ubm-1 links']);
    expect(r.signalements.map((s) => `${s.regle} ${s.entite} ${s.detail.split(' ')[0]}`)).toContain('type-champ a links');
  });

  it('tour 2, point 1 : un attribut illisible d’un lien de la fiche est bloquant (ethics « Avoid », region 3, logoUrl 3)', () => {
    const seuls = (plus: Json) => regles(construire(corpusFixture({ items: [item('a', plus), item('b')] }))).filter((x) => x.startsWith('type-champ'));
    expect(seuls({ customLinks: [{ label: 'P', url: 'https://p.example', ethics: 'Avoid' }] })).toEqual(['type-champ oeuvres:a customLinks']);
    expect(seuls({ watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/x', region: 3 }] })).toEqual(['type-champ oeuvres:a watchProviders']);
    expect(seuls({ watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/x', ethics: 'zzz' }] })).toEqual(['type-champ oeuvres:a watchProviders']);
    expect(seuls({ watchProviders: [3, { name: 'Arte', url: 'https://www.arte.tv/x' }] }), 'un élément illisible').toEqual(['type-champ oeuvres:a watchProviders']);
    expect(seuls({ links: [{ label: 'L', url: 'https://l.example', logoUrl: 3 }] })).toEqual(['type-champ oeuvres:a links']);
    expect(seuls({ watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/x', ethics: 'avoid', region: 'FR' }] }), 'des attributs bien formés').toEqual([]);
  });

  it('HOSTILES sur chaque attribut d’un lien de la fiche : publié tel quel, ou un bloquant type-champ sur l’œuvre', () => {
    const cas: [string, string, Json][] = [
      ...['kind', 'ethics', 'logoUrl', 'region'].flatMap((a) => [['links', a, { label: 'L', url: 'https://l.example' }], ['customLinks', a, { label: 'P', url: 'https://p.example' }]] as [string, string, Json][]),
      ['watchProviders', 'ethics', { name: 'Arte', url: 'https://www.arte.tv/x' }], ['watchProviders', 'region', { name: 'Arte', url: 'https://www.arte.tv/x' }],
    ];
    const listes: Record<string, string> = { links: 'lien', customLinks: 'perso', watchProviders: 'diffuseur' };
    for (const h of HOSTILES) {
      for (const [champ, attribut, base] of cas) {
        const v = nettoye(h);
        if (v === undefined) continue;
        const r = construire(corpusFixture({ items: [item('a', { [champ]: [{ ...base, [attribut]: h }] }), item('b')] }));
        const ligne = r.lignes.liens.find((l) => l.oeuvreId === 'a' && l.liste === listes[champ]);
        const quoi = `${champ}[0].${attribut} = ${JSON.stringify(h)}`;
        if (JSON.stringify(ligne?.[attribut]) === JSON.stringify(v)) continue;
        expect(r.bloquants.some((b) => b.regle === 'type-champ' && b.cle === 'a' && b.champ === champ), quoi).toBe(true);
      }
    }
  });

  /**
   * F5, contrôle C-1 de la famille « une valeur mal formée lue comme absente »
   * (vue trois fois dans PR-03b) : chaque liste de liens, sur les deux chemins,
   * la fiche de l'œuvre et la carte d'une reco, chaque attribut et un élément
   * illisible. La lisibilité attendue est écrite ici, d'après le schéma de la V1.
   */
  const KINDS = ['buy', 'borrow', 'streaming', 'info', 'official', 'social'];
  const ETHIQUES = ['indie', 'neutral', 'avoid'];
  const lisible: Record<string, (v: unknown, diffuseur: boolean) => boolean> = {
    kind: (v) => KINDS.includes(v as string), ethics: (v) => ETHIQUES.includes(v as string),
    logoUrl: (v) => typeof v === 'string' && v !== '', region: (v, diffuseur) => typeof v === 'string' && (diffuseur || v !== ''),
  };
  const LISTES: [string, string[], (chemin: 'fiche' | 'carte') => Json][] = [
    ['links', ['kind', 'ethics', 'logoUrl', 'region'], () => ({ label: 'L', url: 'https://l.example' })],
    ['customLinks', ['kind', 'ethics', 'logoUrl', 'region'], () => ({ label: 'P', url: 'https://p.example' })],
    ['watchProviders', ['ethics', 'region'], (chemin) => ({ [chemin === 'fiche' ? 'name' : 'label']: 'Arte', url: 'https://www.arte.tv/x' })],
  ];
  const avec = (chemin: 'fiche' | 'carte', champ: string, liste: unknown[]): Corpus => (chemin === 'fiche'
    ? corpusFixture({ items: [item('a', { [champ]: liste }), item('b')] })
    : corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1, { [champ]: liste }), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2)] }));
  const typeChamp = (c: Corpus, champ: string) => construire(c).bloquants.filter((b) => b.regle === 'type-champ' && b.champ === champ && (b.cle === 'a' || b.cle === 'ubm-1'));

  it('F5 (C-1) : un élément illisible de chaque liste, sur la fiche et sur la carte, donne un seul bloquant', () => {
    for (const chemin of ['fiche', 'carte'] as const) {
      for (const [champ, , base] of LISTES) expect(typeChamp(avec(chemin, champ, [3, base(chemin)]), champ).length, `${chemin} ${champ}`).toBe(1);
    }
  });

  it('F5 (C-1) : HOSTILES sur chaque attribut de chaque liste, sur la fiche et sur la carte : illisible, un bloquant ; lisible, aucun', () => {
    for (const h of HOSTILES) {
      const v = nettoye(h);
      if (v === undefined) continue;
      for (const chemin of ['fiche', 'carte'] as const) {
        for (const [champ, attributs, base] of LISTES) {
          for (const attribut of attributs) {
            const quoi = `${chemin} ${champ}[0].${attribut} = ${JSON.stringify(h)}`;
            const attendu = lisible[attribut](v, champ === 'watchProviders') ? 0 : 1;
            expect(typeChamp(avec(chemin, champ, [{ ...base(chemin), [attribut]: h }]), champ).length, quoi).toBe(attendu);
          }
        }
      }
    }
  });

  it('tour 3, M1 : les trois scénarios du relecteur, sur une carte', () => {
    const P = { label: 'P', url: 'https://p.example' };
    expect(typeChamp(avec('carte', 'customLinks', [{ ...P, ethics: 'Avoid' }]), 'customLinks').map((b) => `${b.table}:${b.cle}`)).toEqual(['citations:ubm-1']);
    expect(typeChamp(avec('carte', 'customLinks', [3, P]), 'customLinks').map((b) => `${b.table}:${b.cle}`)).toEqual(['citations:ubm-1']);
    expect(typeChamp(avec('carte', 'watchProviders', [{ label: 'Arte', url: 'https://www.arte.tv/x', region: 3 }]), 'watchProviders').map((b) => `${b.table}:${b.cle}`)).toEqual(['citations:ubm-1']);
  });

  it('HOSTILES sur chaque champ d’une citation : une valeur publiée telle quelle est bien formée ; sinon, un bloquant sur la citation', () => {
    for (const h of HOSTILES) {
      for (const champ of ['quote', 'recommendedBy', 'note', 'extractors', 'guestWork', 'kind']) {
        const r = construire(corpusFixture({ mentions: mentions({ [champ]: h }) }));
        const ligne = r.lignes.citations.find((l) => l.id === 'ubm-1') as Json;
        const quoi = `citation ${champ} = ${JSON.stringify(h)}`;
        if (nettoye(h) === undefined || JSON.stringify(ligne[champ]) === JSON.stringify(nettoye(h))) {
          expect(problemesDeLigne('citations', ligne), quoi).toEqual([]);
        } else {
          expect(r.bloquants.some((b) => b.cle === 'ubm-1'), quoi).toBe(true);
        }
      }
    }
  });

  it('HOSTILES sur sourceRef et chacune de ses valeurs : un bloquant sur la citation, jamais une exception', () => {
    const ref = (plus: Json) => ({ sourceRef: { sourceId: SOURCE, episodeGuid: E1, ...plus } });
    for (const h of HOSTILES) {
      const cas: [string, Json][] = [
        ['sourceRef', { sourceRef: h }], ['episodeGuid', ref({ episodeGuid: h })], ['sourceId', ref({ sourceId: h })],
        ['timestamp', ref({ timestamp: h })], ['transcriptSource', ref({ transcriptSource: h })],
      ];
      for (const [champ, champs] of cas) {
        const r = construire(corpusFixture({ mentions: mentions(champs) }));
        const absorbe = nettoye(h) === undefined && (champ === 'timestamp' || champ === 'transcriptSource');
        // Une autre source, bien écrite : la V1 ne la montre pas sur cette source non plus.
        const autreSource = champ === 'sourceId' && typeof h === 'string';
        expect(absorbe || autreSource || r.bloquants.some((b) => b.cle === 'ubm-1'), `sourceRef ${champ} = ${JSON.stringify(h)}`).toBe(true);
      }
    }
  });

  it('HOSTILES sur chaque champ d’une œuvre publiée : un type faux est bloquant', () => {
    const typeFaux: Record<string, (v: unknown) => boolean> = {
      title: (v) => typeof v !== 'string', creator: (v) => typeof v !== 'string', year: (v) => typeof v !== 'number',
      types: (v) => !Array.isArray(v) || v.some((t) => typeof t !== 'string'),
      externalIds: (v) => v === null || typeof v !== 'object' || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'string' && typeof x !== 'number'),
      links: (v) => !Array.isArray(v) || v.some((l) => l === null || typeof l !== 'object' || Array.isArray(l)),
    };
    for (const h of HOSTILES) {
      for (const [champ, faux] of Object.entries(typeFaux)) {
        const r = construire(corpusFixture({ items: [item('a', { [champ]: h }), item('b')] }));
        const v = nettoye(h);
        const quoi = `œuvre ${champ} = ${JSON.stringify(h)}`;
        expect(cheminsNull(r.lignes.oeuvres), quoi).toEqual([]);
        if (v !== undefined && faux(v)) expect(r.bloquants.some((b) => b.cle === 'a' && b.regle === 'type-champ'), quoi).toBe(true);
      }
    }
  });
});

describe('PR03-D38 : ce que la vue des pages de la V1 montre et que le catalogue omettrait est bloquant', () => {
  it('(a) une reco validée sans mention', () => {
    const c = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2), reco('ubm-4', 'Œuvre b', E2)] });
    expect(regles(construire(c))).toEqual(['citation-hors-public citations:ubm-4']);
  });

  it('(b) une mention sans sourceRef.episodeGuid, ou d’épisode vide, alors que sa reco est validée', () => {
    expect(regles(construire(corpusFixture({ mentions: mentions({ sourceRef: { sourceId: SOURCE } }) })))).toEqual(['citation-hors-public citations:ubm-1']);
    expect(regles(construire(corpusFixture({ mentions: mentions({ sourceRef: { sourceId: SOURCE, episodeGuid: '' } }) })))).toEqual(['citation-hors-public citations:ubm-1']);
  });

  it('(b) une citation dont l’épisode manque au corpus, que la vue montre ; un épisode retiré, lui, ne bloque pas', () => {
    const c = corpusFixture({ episodes: [episode(E1)] });
    expect(regles(construire(c, etatDe({ dejaPublies: [E1] })))).toEqual(['citation-hors-public citations:ubm-3']);
    expect(regles(construire(c, etatDe({ dejaPublies: [E1, E2] }))), 'publiée par l’état : la clé étrangère le dit, une fois').toEqual(['CLE-ETRANGERE citations:ubm-3 episodeGuid']);
    expect(regles(construire(corpusFixture(), etatDe({ retires: [E2] })))).toEqual([]);
  });

  it('(c) une mention validée dont la reco est écartée ou absente, que la fiche de la V1 montre', () => {
    const ecartee = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1, { status: 'discarded' }), reco('ubm-3', 'Œuvre a', E2)] });
    expect(regles(construire(ecartee))).toEqual(['citation-hors-public citations:ubm-2']);
    const absente = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-3', 'Œuvre a', E2)] });
    expect(regles(construire(absente))).toEqual(['citation-hors-public citations:ubm-2']);
    const ecarteeDesDeux = corpusFixture({
      recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1, { status: 'discarded' }), reco('ubm-3', 'Œuvre a', E2)],
      mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1, { status: 'discarded' }), mention('ubm-3', 'a', E2)],
    });
    expect(regles(construire(ecarteeDesDeux)), 'écartée des deux côtés : la V1 ne la montre pas').toEqual([]);
  });

  it('tour 2, point 4 (amendement de PR03-D38) : (a) et (c) ne bloquent pas pour un épisode retiré ou pas encore publié', () => {
    const sansMention = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2), reco('ubm-4', 'Œuvre b', E2)] });
    expect(regles(construire(sansMention, etatDe({ retires: [E2] }))), '(a), épisode retiré').toEqual([]);
    expect(regles(construire(sansMention, etatDe({ dejaPublies: [E1] }))), '(a), épisode pas encore publié').toEqual([]);
    const ecartee = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E2, { status: 'discarded' }), reco('ubm-3', 'Œuvre a', E2)] });
    ecartee.mentions[1] = { chemin: 'mentions/ubm-2.json', donnees: mention('ubm-2', 'b', E2) };
    expect(regles(construire(ecartee, etatDe({ retires: [E2] }))), '(c), épisode retiré').toEqual([]);
    expect(regles(construire(ecartee, etatDe({ dejaPublies: [E1] }))), '(c), épisode pas encore publié').toEqual([]);
    expect(regles(construire(ecartee)), '(c), épisode public : bloquant').toEqual(['citation-hors-public citations:ubm-2']);
    const sansEpisode = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2), reco('ubm-4', 'Œuvre b', E2, { episodeGuid: undefined })] });
    expect(regles(construire(sansEpisode, etatDe({ retires: [E2] }))), '(a), épisode inconnu : bloquant').toEqual(['citation-hors-public citations:ubm-4']);
  });

  it('tour 3, F1 : un épisode absent du corpus (ghost) bloque (a) et (c)', () => {
    const a = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2), reco('ubm-4', 'Œuvre b', 'ghost')] });
    expect(regles(construire(a)), '(a)').toEqual(['citation-hors-public citations:ubm-4']);
    const c = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', 'ghost', { status: 'discarded' }), reco('ubm-3', 'Œuvre a', E2)] });
    c.mentions[1] = { chemin: 'mentions/ubm-2.json', donnees: mention('ubm-2', 'b', 'ghost') };
    expect(regles(construire(c)), '(c)').toEqual(['citation-hors-public citations:ubm-2']);
  });

  it('une omission d’une autre source ne bloque pas ce catalogue', () => {
    const c = corpusFixture({ recos: [reco('ubm-1', 'Œuvre a', E1), reco('ubm-2', 'Œuvre b', E1), reco('ubm-3', 'Œuvre a', E2), reco('ubm-9', 'Œuvre b', E2, { sourceId: 'deux' })] });
    expect(regles(construire(c))).toEqual([]);
  });
});
