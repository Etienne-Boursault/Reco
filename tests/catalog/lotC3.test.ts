/**
 * Le lot 4 (`src/lib/catalog/lotC3.ts`) et son outil (`scripts/lot-valeurs.ts
 * --lot 4`) sur un petit corpus : la lecture du fichier d'arbitrage, chaque
 * décision écrite chez le propriétaire et sur les miroirs, l'union des types
 * sans décision, les refus (écart sans décision, décision sans écart), et le
 * rejeu. Le lot est passé : plus de cas sur le vrai corpus (PR-SANS-DONNEES, 31/12/2026).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { calculerLot4, lireDecisions, TYPES_CARTE_V1, TYPES_FICHE_V1, typesDuSchema, REGLES_LOT4 } from '../../src/lib/catalog/lotC3.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';
import { enMemoire, nettoyer } from './lotFixture.ts';

const mention = (id: string, itemId: string, plus: Json = {}): Json => ({ id, status: 'validated', itemId, kind: 'reco', sourceRef: { episodeGuid: 'e1', sourceId: 's' }, ...plus });
const reco = (id: string, plus: Json): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', kind: 'reco', ...plus });

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  // Titre et créateur en désaccord entre la fiche et ses deux cartes.
  'items/s/a.json': { id: 'a', title: 'La chèvre', types: ['film'], creator: 'Francis Weber' },
  'recos/s/1.json': reco('ubm-1', { title: 'La Chèvre', types: ['film'], creator: 'Francis Veber' }),
  'recos/s/2.json': reco('ubm-2', { title: 'La chèvre', types: ['film'], creator: 'Francis Veber' }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'a'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'a'),
  // Une reco écartée de la même œuvre : le lot ne la touche pas.
  'recos/s/5.json': reco('ubm-5', { status: 'discarded', title: 'La chèvre', types: ['film'], creator: 'F. Weber' }),
  'mentions/s/ubm-5.json': mention('ubm-5', 'a', { status: 'discarded' }),
  // Des types différents : l'union, décidée (E6 A), sans entrée dans le fichier.
  'items/s/b.json': { id: 'b', title: 'Gaspard', types: ['artiste'] },
  'recos/s/3.json': reco('ubm-3', { title: 'Gaspard', types: ['spectacle'] }),
  'mentions/s/ubm-3.json': mention('ubm-3', 'b'),
  // recommendedBy en désaccord entre la mention et la reco.
  'items/s/c.json': { id: 'c', title: 'Dune', types: ['livre'] },
  'recos/s/4.json': reco('ubm-4', { title: 'Dune', types: ['livre'], recommendedBy: 'Alice Moitié' }),
  'mentions/s/ubm-4.json': mention('ubm-4', 'c', { recommendedBy: 'Alice Moitié & Alice Moitie' }),
};

const DECISIONS = {
  lot: 4, decidePar: 'editeur', le: '2026-11-08',
  entites: [
    { oeuvre: 'a', champ: 'title', proposition: 'La Chèvre', decision: 'La Chèvre' },
    { oeuvre: 'a', champ: 'creator', proposition: 'Francis Veber', decision: 'Francis Veber' },
    { citation: 'ubm-4', champ: 'recommendedBy', proposition: 'Alice Moitié', decision: 'Alice Moitié' },
  ],
};

const appliquer = (corpus: Corpus, apres: ReadonlyMap<string, Json>): Corpus => {
  const remplacer = (es: Corpus['recos']) => es.map((e) => (apres.has(e.chemin) ? { ...e, donnees: apres.get(e.chemin) } : e));
  return { ...corpus, recos: remplacer(corpus.recos), items: remplacer(corpus.items), mentions: remplacer(corpus.mentions) };
};

describe('lireDecisions', () => {
  it('lit une décision par entité et par champ, le champ pouvant venir de l’en-tête', () => {
    const lu = lireDecisions(JSON.stringify({ ...DECISIONS, champ: 'title', entites: [{ oeuvre: 'a', decision: 'La Chèvre' }] }));
    expect(lu.problemes).toEqual([]);
    expect([...lu.decisions]).toEqual([['a|title', 'La Chèvre']]);
    expect(lu.le).toBe('2026-11-08');
  });

  it('accepte la forme de 02 § 3.3 : un lot en texte avec regle C3, et garde la proposition lue', () => {
    const lu = lireDecisions(JSON.stringify({ lot: '2026-11-titres-1', regle: 'C3', champ: 'title', decidePar: 'editeur', le: '2026-11-09', entites: [{ oeuvre: 'a', proposition: 'La Chèvre', decision: 'La Chèvre' }] }));
    expect(lu.problemes).toEqual([]);
    expect([...lu.vues]).toEqual([['a|title', { proposition: 'La Chèvre' }]]);
  });

  it('rend les problèmes de forme : JSON, lot, rôle, date, entrée sans identifiant, champ, décision, doublon', () => {
    expect(lireDecisions('{').problemes).toEqual(['fichier d’arbitrage illisible : JSON invalide']);
    expect(lireDecisions('[]').problemes).toEqual(['fichier d’arbitrage : un objet est attendu']);
    expect(lireDecisions(JSON.stringify({ lot: 3 })).problemes).toEqual([
      'fichier d’arbitrage du lot 3 : le lot 4, ou un lot en texte, est attendu', 'decidePar manque : le rôle qui décide (02 § 3.3)',
      'le manque ou n’est pas une date : la date de la décision, AAAA-MM-JJ', 'entites manque : une liste est attendue',
    ]);
    expect(lireDecisions(JSON.stringify({ ...DECISIONS, le: '2026-13-45' })).problemes).toEqual(['le manque ou n’est pas une date : la date de la décision, AAAA-MM-JJ']);
    expect(lireDecisions(JSON.stringify({ ...DECISIONS, regle: 'C2' })).problemes).toEqual(['regle "C2" : le lot 4 règle des écarts C3']);
    expect(lireDecisions(JSON.stringify({ ...DECISIONS, le: '2026-13-45' })).le).toBeUndefined();
    expect(lireDecisions(JSON.stringify({ ...DECISIONS, entites: [{ ...DECISIONS.entites[0], valeurs: 'x' }] })).problemes)
      .toEqual(['entrée 0 (a|title) : valeurs illisibles (une liste de { source, valeur })']);
    const lu = lireDecisions(JSON.stringify({
      ...DECISIONS,
      entites: ['x', { champ: 'title', decision: 1 }, { oeuvre: 'a', decision: 1 }, { oeuvre: 'a', champ: 'year', decision: 1 },
        { citation: 'ubm-1', champ: 'title', decision: 1 }, { oeuvre: 'a', champ: 'title' }, { oeuvre: 'b', champ: 'types', decision: [] },
        { oeuvre: 'b', champ: 'types', decision: ['spectacle'] }, { oeuvre: 'b', champ: 'types', decision: ['artiste'] }, { oeuvre: 'a', champ: 'creator', decision: 7 },
        { oeuvre: 'a', citation: 'ubm-1', champ: 'title', decision: 'X' }, { oeuvre: 'c', champ: 'title', decision: ' Dune' }, { oeuvre: 'd', champ: 'types', decision: ['flim'] },
        { oeuvre: 'e', champ: 'types', decision: ['article'] }],
    }));
    expect(lu.problemes).toEqual([
      'entrée 0 : un objet est attendu', 'entrée 1 : ni oeuvre ni citation', 'entrée 2 (a) : champ manque',
      'entrée 3 (a) : le champ year n’est pas un champ du lot 4 pour cette sorte', 'entrée 4 (ubm-1) : le champ title n’est pas un champ du lot 4 pour cette sorte',
      'entrée 5 (a|title) : decision manque', 'entrée 6 (b|types) : decision [] n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)', 'en double : b|types',
      'entrée 9 (a|creator) : decision 7 n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)',
      'entrée 10 : oeuvre et citation à la fois',
      'entrée 11 (c|title) : decision " Dune" n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)',
      'entrée 12 (d|types) : decision ["flim"] n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)',
      // « article » est un type de fiche que les cartes refusent : la fiche le recopierait sur ses cartes.
      'entrée 13 (e|types) : decision ["article"] n’a pas la forme du champ (texte sans espace en bord, ou types de la V1)',
    ]);
  });
});

describe('calculerLot4', () => {
  const corpus = enMemoire(FICHIERS);
  const { decisions } = lireDecisions(JSON.stringify(DECISIONS));
  const lot = calculerLot4(corpus, decisions);
  const apres = (chemin: string) => lot.apres.get(chemin)!;

  it('écrit chaque décision chez le propriétaire, puis sur les cartes qui en diffèrent', () => {
    expect(apres('items/s/a.json')).toMatchObject({ title: 'La Chèvre', creator: 'Francis Veber' });
    expect(apres('recos/s/2.json').title).toBe('La Chèvre');
    expect(lot.apres.has('recos/s/1.json')).toBe(false);
    expect(apres('mentions/s/ubm-4.json').recommendedBy).toBe('Alice Moitié');
    expect(lot.changements.filter((c) => c.regle === REGLES_LOT4.decision).map((c) => `${c.fichier} ${c.champ}`))
      .toEqual(['items/s/a.json creator', 'items/s/a.json title', 'mentions/s/ubm-4.json recommendedBy']);
  });

  it('applique l’union des types (E6 A) sans entrée dans le fichier, sur la fiche et sur la carte', () => {
    expect([...(apres('items/s/b.json').types as string[])].sort()).toEqual(['artiste', 'spectacle']);
    expect([...(apres('recos/s/3.json').types as string[])].sort()).toEqual(['artiste', 'spectacle']);
  });

  it('ne touche pas la reco écartée de l’œuvre, comme les lots 2 et 3 et les outils de la V1', () => {
    expect(lot.apres.has('recos/s/5.json')).toBe(false);
  });

  it('liste la carte dont le premier type, son icône, change, et les règles appliquées', () => {
    expect(lot.typePrincipal).toEqual([{ carte: 'ubm-3', avant: 'spectacle', apres: 'artiste' }]);
    expect(lot.regles).toEqual({ champsDecides: ['creator', 'recommendedBy', 'title'], union: true });
  });

  it('signale une décision prise sur une autre proposition, ou sur d’autres valeurs, que celles du corpus', () => {
    const p = calculerLot4(enMemoire(FICHIERS), decisions, new Map([['a|title', { proposition: 'La Chévre' }]]));
    expect(p.perimees).toEqual([{ cle: 'a|title', motif: 'proposition lue "La Chévre", actuelle "La Chèvre"' }]);
    // Une carte ajoutée depuis, qui ne change pas la proposition : seules les valeurs le montrent.
    const vues = lireDecisions(JSON.stringify({ ...DECISIONS, entites: [{ ...DECISIONS.entites[0], valeurs: [{ source: 'oeuvre', valeur: 'La chèvre' }, { source: 'ubm-1', valeur: 'La Chèvre' }, { source: 'ubm-2', valeur: 'La chèvre' }] }] })).vues;
    expect(calculerLot4(enMemoire(FICHIERS), decisions, vues).perimees).toEqual([]);
    const ajout = enMemoire({ ...FICHIERS, 'recos/s/6.json': reco('ubm-6', { title: 'La Chèvre (1981)', types: ['film'], creator: 'Francis Veber' }), 'mentions/s/ubm-6.json': mention('ubm-6', 'a') });
    expect(calculerLot4(ajout, decisions, vues).perimees).toEqual([{ cle: 'a|title', motif: 'les valeurs des copies ont changé depuis la décision' }]);
    expect(lot.perimees).toEqual([]);
  });

  it('ne compte pas comme écrite une carte que le schéma de la V1 refuse', () => {
    const f = { ...FICHIERS, 'items/s/b.json': { id: 'b', title: 'Gaspard', types: ['article', 'spectacle'] } };
    const refuse = calculerLot4(enMemoire(f));
    expect(refuse.horsSchema.map((x) => x.fichier)).toEqual(['recos/s/3.json']);
    expect(refuse.pages.cartes).toEqual([]);
    expect(refuse.typePrincipal).toEqual([]);
  });

  it('ne laisse rien en attente, liste les pages, et rejoué ne trouve plus rien', () => {
    expect(lot.enAttente).toEqual([]);
    expect(lot.decisionsSansEcart).toEqual([]);
    expect(lot.horsSchema).toEqual([]);
    expect(lot.pages).toEqual({ fiches: ['a', 'b'], cartes: ['ubm-2', 'ubm-3'] });
    expect(calculerLot4(appliquer(corpus, lot.apres), decisions).changements).toEqual([]);
  });

  it('sans décision, n’écrit que l’union des types et liste les écarts en attente avec leur proposition', () => {
    const sans = calculerLot4(enMemoire(FICHIERS));
    expect(sans.enAttente).toEqual([
      { entite: 'a', champ: 'creator', proposition: 'Francis Veber' }, { entite: 'a', champ: 'title', proposition: 'La Chèvre' },
      { entite: 'ubm-4', champ: 'recommendedBy', proposition: 'Alice Moitié' },
    ]);
    expect([...sans.apres.keys()].sort()).toEqual(['items/s/b.json', 'recos/s/3.json']);
  });

  it('reprend les listes de types du schéma (l’outil compare aussi celles du corpus cible)', () => {
    const lus = typesDuSchema(readFileSync(new URL('../../src/lib/catalog/schemas.ts', import.meta.url), 'utf8'));
    expect(lus).toEqual({ carte: [...TYPES_CARTE_V1], fiche: [...TYPES_FICHE_V1] });
    expect(typesDuSchema('const x = 1;')).toBeUndefined();
  });

  it('suit une décision autre que la proposition, refuse une valeur hors schéma, et liste une décision sans écart', () => {
    const autre = calculerLot4(enMemoire(FICHIERS), new Map<string, unknown>([['a|title', 'La Chèvre (1981)'], ['a|creator', 7], ['z|title', 'X']]));
    expect(autre.apres.get('items/s/a.json')!.title).toBe('La Chèvre (1981)');
    expect(autre.apres.get('recos/s/1.json')!.title).toBe('La Chèvre (1981)');
    expect(autre.horsSchema).toEqual([{ fichier: 'items/s/a.json', champ: 'creator', valeur: 7 }]);
    expect(autre.decisionsSansEcart).toEqual(['z|title']);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

function surDisque(): { contenu: string; sortie: string; decisions: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot4-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(FICHIERS)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(d, { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  }
  const decisions = join(racine, 'arbitrage.json');
  writeFileSync(decisions, JSON.stringify(DECISIONS));
  return { contenu: join(racine, 'content'), sortie: join(racine, 'sortie'), decisions };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '4', '--sortie', sortie, ...args], { encoding: 'utf8' });

describe('scripts/lot-valeurs.ts --lot 4', () => {
  it('simule par défaut, et refuse --apply sans fichier d’arbitrage ou avec un écart sans décision', () => {
    const { contenu, sortie, decisions } = surDisque();
    const avant = readFileSync(join(contenu, 'items/s/a.json'), 'utf8');
    const r = lancer(contenu, sortie, '--decisions', decisions);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Lot 4 (simulation)');
    expect(r.stdout).toContain('Pages qui changent : 2 fiche(s) d’œuvre, 2 carte(s)');
    expect(r.stdout).toContain('En attente d’une décision : 0 · décisions sans écart : 0');
    expect(readFileSync(join(contenu, 'items/s/a.json'), 'utf8')).toBe(avant);
    const sans = lancer(contenu, sortie, '--apply');
    expect(sans.status).toBe(1);
    expect(sans.stderr).toContain('--decisions <arbitrage.json> est exigé');
    writeFileSync(decisions, JSON.stringify({ ...DECISIONS, entites: DECISIONS.entites.slice(1) }));
    const incomplet = lancer(contenu, sortie, '--apply', '--decisions', decisions);
    expect(incomplet.status).toBe(1);
    expect(incomplet.stderr).toContain('sans décision : a|title');
    expect(readFileSync(join(contenu, 'items/s/a.json'), 'utf8')).toBe(avant);
  });

  it('refuse --decisions aux autres lots, et --diffuseurs ou --verifie au lot 4', () => {
    const { contenu, sortie, decisions } = surDisque();
    expect(spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '3', '--sortie', sortie, '--decisions', decisions], { encoding: 'utf8' }).status).toBe(2);
    expect(lancer(contenu, sortie, '--diffuseurs', 'x.csv').status).toBe(2);
    expect(lancer(contenu, sortie, '--verifie', 'x.csv').status).toBe(2);
  });

  it('rapporte un dossier passé à --decisions au lieu de s’arrêter, et un en-tête faux ne rend aucune décision', () => {
    const { contenu, sortie } = surDisque();
    expect(lancer(contenu, sortie, '--decisions', contenu).status).toBe(0);
    expect(JSON.parse(readFileSync(join(sortie, 'lot4-rapport.json'), 'utf8')).refus[0]).toMatch(/^fichier de décisions illisible : /);
    expect(lireDecisions(JSON.stringify({ ...DECISIONS, decidePar: '' })).decisions.size).toBe(0);
  });

  it('applique dans le format de chaque fichier, relit, et le rejeu ne trouve plus rien', () => {
    const { contenu, sortie, decisions } = surDisque();
    const r = lancer(contenu, sortie, '--apply', '--decisions', decisions);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('relus différents : 0 ; rejeu : 0 changement(s)');
    expect(r.stdout).toContain('Cartes dont le premier type (l’icône) change : 1');
    expect(readdirSync(sortie).sort()).toEqual(['lot4-arbitrage.json', 'lot4-decisions.json', 'lot4-rapport.json']);
    expect(readFileSync(join(contenu, 'items/s/a.json'), 'utf8')).toContain('\r\n  "title": "La Chèvre",\r\n');
    const arbitrage = JSON.parse(readFileSync(join(sortie, 'lot4-arbitrage.json'), 'utf8')) as Json;
    expect(arbitrage).toMatchObject({ lot: 4, decidePar: 'editeur', le: '2026-11-08', decisions: ['E6 A', 'DV-03 B', 'E2 A', 'GRAPHIE A', '02 § 2.2', '3 décision(s) de l’éditeur (lot4-decisions.json)'] });
  });

  const AUTRES = "const recoType = z.enum(['film']);\nconst ITEM_TYPES = ['film'] as const;\n";
  const PLUS_CELLES = 'ses listes de types ne sont plus celles que le lot 4 contrôle';
  it.each([
    ['V1', 'content.config.ts', AUTRES, PLUS_CELLES],
    ['V2', 'lib/catalog/schemas.ts', AUTRES, PLUS_CELLES],
    ['V2 sans les listes', 'lib/catalog/schemas.ts', 'const x = 1;\n', 'listes de types introuvables'],
  ])('refuse d’écrire si le schéma du corpus cible (%s) n’a pas les listes de types que le lot contrôle', (_, fichier, texte, refus) => {
    const { contenu, sortie, decisions } = surDisque();
    mkdirSync(dirname(join(contenu, '..', fichier)), { recursive: true });
    writeFileSync(join(contenu, '..', fichier), texte);
    const r = lancer(contenu, sortie, '--apply', '--decisions', decisions);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(refus);
  });

  it('lit le schéma de la V2 avant `content.config.ts`, qui n’y porte plus que les chargeurs', () => {
    const { contenu, sortie, decisions } = surDisque();
    writeFileSync(join(contenu, '..', 'content.config.ts'), 'const x = 1;\n');
    mkdirSync(join(contenu, '..', 'lib', 'catalog'), { recursive: true });
    writeFileSync(join(contenu, '..', 'lib', 'catalog', 'schemas.ts'), readFileSync(new URL('../../src/lib/catalog/schemas.ts', import.meta.url), 'utf8'));
    const r = lancer(contenu, sortie, '--apply', '--decisions', decisions);
    expect(r.status, r.stderr).toBe(0);
  });
});
