/**
 * Le lot 5 (`src/lib/catalog/lotLiensOeuvre.ts`) et son outil
 * (`scripts/lot-valeurs.ts --lot 5`) sur un petit corpus : la lecture du
 * fichier de décisions, les attributs tranchés, la page TMDB « où regarder »
 * d'abord (L5-TMDB A), les cartes et les fiches qui changeront, les refus
 * (écart sans décision, décision sans écart ou périmée, `--apply`). Le lot
 * est passé : plus de cas sur le vrai corpus (PR-SANS-DONNEES, 31/12/2026).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';
import { calculerLot5, lireDecisionsLot5 } from '../../src/lib/catalog/lotLiensOeuvre.ts';
import { enMemoire, nettoyer } from './lotFixture.ts';

const mention = (id: string, itemId: string, plus: Json = {}): Json => ({ id, status: 'validated', itemId, kind: 'reco', sourceRef: { episodeGuid: 'e1', sourceId: 's' }, ...plus });
const reco = (id: string, plus: Json): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', kind: 'reco', ...plus });
const lien = (label: string, url: string, plus: Json = {}): Json => ({ label, url, kind: 'info', ethics: 'neutral', ...plus });

const CHAINE = 'https://www.youtube.com/@sylvqin';
const FICHE_TMDB = 'https://www.themoviedb.org/movie/1';
const OU_REGARDER = 'https://www.themoviedb.org/movie/1/watch?locale=FR';

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  // Une même chaîne notée de deux façons par deux cartes : un C3, à trancher.
  'items/s/a.json': { id: 'a', title: 'Sylvqin', types: ['chaine'] },
  'recos/s/1.json': reco('ubm-1', { title: 'Sylvqin', types: ['chaine'], links: [lien('YouTube — chaîne', CHAINE, { kind: 'streaming' })] }),
  'recos/s/2.json': reco('ubm-2', { title: 'Sylvqin', types: ['chaine'], links: [lien('YouTube — chaîne', CHAINE, { kind: 'social' })] }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'a'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'a'),
  // La fiche TMDB devant la page « où regarder » : la carte garde « où regarder ».
  'items/s/b.json': { id: 'b', title: 'Mortel', types: ['film'] },
  'recos/s/3.json': reco('ubm-3', { title: 'Mortel', types: ['film'], links: [lien('IMDb', 'https://www.imdb.com/title/tt1/'), lien('TMDB', FICHE_TMDB), lien('TMDB — où regarder', OU_REGARDER, { kind: 'streaming' })] }),
  'mentions/s/ubm-3.json': mention('ubm-3', 'b'),
  // Deux diffuseurs de même nom sur la fiche : par libellé, la fiche d'aujourd'hui n'en montre qu'un.
  'items/s/c.json': { id: 'c', title: 'Dune', types: ['film'], watchProviders: [{ name: 'Canal+', url: 'https://www.canalplus.com/cinema/dune/h/1' }, { name: 'Canal+', url: 'https://www.canalplus.com/cinema/dune-2/h/2' }] },
  'recos/s/4.json': reco('ubm-4', { title: 'Dune', types: ['film'] }),
  'mentions/s/ubm-4.json': mention('ubm-4', 'c'),
  // Un même lien personnalisé, avec son logo sur une carte seulement : l'union (C2) le donne à l'autre.
  'items/s/d.json': { id: 'd', title: 'Gaspard', types: ['artiste'] },
  'recos/s/5.json': reco('ubm-5', { title: 'Gaspard', types: ['artiste'], customLinks: [{ label: 'Site', url: 'https://gaspard.fr/', logoUrl: 'https://gaspard.fr/l.png' }] }),
  'recos/s/6.json': reco('ubm-6', { title: 'Gaspard', types: ['artiste'], customLinks: [{ label: 'Site', url: 'https://gaspard.fr/' }] }),
  'mentions/s/ubm-5.json': mention('ubm-5', 'd'),
  'mentions/s/ubm-6.json': mention('ubm-6', 'd'),
};

const DECISIONS = {
  lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09',
  entites: [{ oeuvre: 'a', url: CHAINE, attribut: 'kind', valeurs: [{ source: 'ubm-1', valeur: 'streaming' }, { source: 'ubm-2', valeur: 'social' }], decision: 'official' }],
};
const lues = (d: unknown = DECISIONS) => lireDecisionsLot5(JSON.stringify(d));

describe('lireDecisionsLot5', () => {
  it('lit un attribut tranché par entrée, par œuvre, avec les valeurs que l’éditeur a vues', () => {
    const l = lues();
    expect(l.problemes).toEqual([]);
    expect(l.le).toBe('2026-11-09');
    expect([...l.decisions]).toEqual([['a', [{ url: CHAINE, attribut: 'kind', valeur: 'official', vues: ['social', 'streaming'] }]]]);
    expect([...l.vues.values()].map((v) => Object.fromEntries(v))).toEqual([{ 'ubm-1': ['streaming'], 'ubm-2': ['social'] }]);
  });

  it('lit une source qui regroupe plusieurs cartes, et une valeur absente comme la valeur par défaut', () => {
    const l = lues({ ...DECISIONS, entites: [{ ...DECISIONS.entites[0], valeurs: [{ source: 'ubm-1, ubm-3', valeur: 'streaming' }, { source: 'ubm-2', valeur: null }] }] });
    expect([...l.vues.values()].map((v) => Object.fromEntries(v))).toEqual([{ 'ubm-1': ['streaming'], 'ubm-3': ['streaming'], 'ubm-2': ['info'] }]);
  });

  it('rend les problèmes de forme : JSON, lot, règle, rôle, date, œuvre, champ, adresse, attribut, décision, valeurs, doublon', () => {
    expect(lireDecisionsLot5('{').problemes).toEqual(['fichier de décisions illisible : JSON invalide']);
    expect(lireDecisionsLot5('[]').problemes).toEqual(['fichier de décisions : un objet est attendu']);
    expect(lues({ lot: 4, regle: 'C2', le: '2026-02-30' }).problemes).toEqual([
      'fichier de décisions du lot 4 : le lot 5 est attendu', 'regle "C2" : le lot 5 tranche des écarts C3',
      'decidePar manque : le rôle qui décide (02 § 3.3)', 'le manque ou n’est pas une date : la date de la décision, AAAA-MM-JJ',
      'entites manque : une liste est attendue',
    ]);
    const e = DECISIONS.entites[0];
    const p = lues({ ...DECISIONS, champ: undefined, entites: [
      1, { ...e, oeuvre: '' }, { ...e, champ: 'title' }, { ...e, champ: 'links', url: 'ftp://x' }, { ...e, champ: 'links', attribut: 'label' },
      { ...e, champ: 'links', decision: 'officiel' }, { ...e, champ: 'links', attribut: 'ethics', decision: 'official' }, { ...e, champ: 'links', valeurs: [{ valeur: 'x' }] },
      { ...e, champ: 'links' }, { ...e, champ: 'links', url: `${CHAINE}?hl=fr` },
      { ...e, champ: 'links', url: 'https://x.fr/1', valeurs: undefined }, { ...e, champ: 'links', url: 'https://x.fr/2', valeurs: [{ source: 'ubm-1,', valeur: 'info' }] },
      { ...e, champ: 'links', url: 'https://x.fr/3', valeurs: [{ source: 'ubm-1', valeur: 'info' }, { source: 'ubm-1', valeur: 'buy' }] },
      { ...e, champ: 'links', url: 'https://x.fr/4', valeurs: [{ source: 'ubm-1', value: 'info' }] },
    ] }).problemes;
    expect(p).toEqual([
      'entrée 0 : un objet est attendu', 'entrée 1 : oeuvre manque', 'entrée 2 (a) : le champ "title" n’est pas celui du lot 5 (links)',
      'entrée 3 (a) : url manque ou n’est pas une adresse http(s)', 'entrée 4 (a) : attribut "label", kind ou ethics est attendu',
      'entrée 5 (a) : decision "officiel" n’est pas une valeur de kind (buy, borrow, streaming, info, official, social)',
      'entrée 6 (a) : decision "official" n’est pas une valeur de ethics (indie, neutral, avoid)',
      'entrée 7 (a) : valeurs illisibles (une liste de { source, valeur }, valeur null si absente, ou une liste de valeurs)',
      `en double : a ${CHAINE}?hl=fr kind`,
      'entrée 10 (a) : valeurs manque : la valeur de chaque copie, telle que l’éditeur l’a vue',
      'entrée 11 (a) : source vide dans « ubm-1, »', 'entrée 12 (a) : source ubm-1 citée deux fois',
      'entrée 13 (a) : valeurs illisibles (une liste de { source, valeur }, valeur null si absente, ou une liste de valeurs)',
    ]);
  });

  it('refuse une valeur vue hors de la liste de l’attribut, et ne rend aucune décision quand l’en-tête est faux', () => {
    const e = DECISIONS.entites[0];
    expect(lues({ ...DECISIONS, entites: [{ ...e, valeurs: [{ source: 'ubm-1', valeur: 'streeming' }] }] }).problemes).toEqual([
      'entrée 0 (a) : valeur "streeming" n’est pas une valeur de kind (buy, borrow, streaming, info, official, social)',
    ]);
    const faux = lues({ ...DECISIONS, lot: 4 });
    expect(faux.problemes).toEqual(['fichier de décisions du lot 4 : le lot 5 est attendu']);
    expect(faux.decisions.size).toBe(0);
    expect(faux.vues.size).toBe(0);
    expect(faux.le).toBeUndefined();
  });
});

describe('calculerLot5', () => {
  it('sans décision, laisse le C3 en attente ; avec, le tranche, et la carte qui en diffère change', () => {
    const sans = calculerLot5(enMemoire(FICHIERS));
    expect(sans.enAttente.map((x) => `${x.entite}|${x.champ}`)).toEqual(['a|links']);
    expect(sans.cartes.map((c) => c.id)).not.toContain('ubm-1');
    const avec = calculerLot5(enMemoire(FICHIERS), lues());
    expect(avec.enAttente).toEqual([]);
    expect(avec.decisionsSansEcart).toEqual([]);
    expect(avec.perimees).toEqual([]);
    expect(avec.attributsDecides).toEqual([{ oeuvre: 'a', url: CHAINE, attribut: 'kind', valeurs: ['streaming', 'social'], decision: 'official' }]);
    expect(avec.parClasse).toMatchObject({ 'links C3 appliqué': 1 });
    const c1 = avec.cartes.find((c) => c.id === 'ubm-1');
    expect(c1).toMatchObject({ oeuvre: 'a', perdus: [], gagnes: [], memesAdresses: true });
    expect(c1?.apres[0].kind).toBe('official');
    expect(avec.fiches.find((f) => f.id === 'a')?.apres.map((l) => l.kind)).toEqual(['official']);
  });

  it('L5-TMDB A : la carte garde « où regarder » et perd la fiche TMDB, qui reste sur la fiche de l’œuvre', () => {
    const r = calculerLot5(enMemoire(FICHIERS), lues());
    expect(r.ouRegarderAvances).toBe(1);
    const c = r.cartes.find((x) => x.id === 'ubm-3');
    expect(c?.avant.map((l) => l.url)).toEqual(['https://www.imdb.com/title/tt1/', FICHE_TMDB, OU_REGARDER]);
    expect(c?.apres.map((l) => l.url)).toEqual(['https://www.imdb.com/title/tt1/', OU_REGARDER]);
    expect(c?.perdus.map((l) => l.url)).toEqual([FICHE_TMDB]);
    expect(r.fiches.find((f) => f.id === 'b')?.apres.map((l) => l.url)).toEqual(['https://www.imdb.com/title/tt1/', OU_REGARDER, FICHE_TMDB]);
  });

  it('`02` § 4.4 : la fiche dédoublonne par adresse, et montre les deux diffuseurs de même nom', () => {
    const f = calculerLot5(enMemoire(FICHIERS), lues()).fiches.find((x) => x.id === 'c');
    expect(f?.avant.map((l) => l.url)).toEqual(['https://www.canalplus.com/cinema/dune/h/1']);
    expect(f?.gagnes.map((l) => l.url)).toEqual(['https://www.canalplus.com/cinema/dune-2/h/2']);
  });

  it('liste la carte dont seul le logo d’un lien change', () => {
    const c = calculerLot5(enMemoire(FICHIERS), lues()).cartes.find((x) => x.id === 'ubm-6');
    expect(c).toMatchObject({ oeuvre: 'd', memesAdresses: true });
    expect(c?.apres[0].logoUrl).toBe('https://gaspard.fr/l.png');
  });

  it('liste une décision qui ne tranche rien, et suspend celle qu’une valeur jamais vue contredit', () => {
    const r = calculerLot5(enMemoire(FICHIERS), lues({ ...DECISIONS, entites: [
      { ...DECISIONS.entites[0], valeurs: [{ source: 'ubm-1', valeur: 'streaming' }, { source: 'ubm-2', valeur: 'buy' }] },
      { oeuvre: 'b', url: FICHE_TMDB, attribut: 'ethics', valeurs: [{ source: 'ubm-3', valeur: 'neutral' }], decision: 'indie' },
    ] }));
    expect(r.decisionsSansEcart).toEqual([`b ${FICHE_TMDB} ethics`]);
    expect(r.perimees).toEqual([{ cle: `a ${CHAINE} kind`, motif: 'vu ["buy","streaming"], corpus ["streaming","social"]' }]);
    // Suspendue dans `normaliser()` même : l'écart reste en attente, la carte garde sa valeur.
    expect(r.enAttente.map((x) => `${x.entite}|${x.champ}`)).toEqual(['a|links']);
    expect(r.attributsDecides).toEqual([]);
  });

  it('refuse deux décisions sur un même lien écrit sous deux formes : aucune ne joue', () => {
    // `/channel/UC…` vaut `/@poignée` seulement avec le `youtubeChannelId` de l'œuvre (§ 4.5) : la lecture du fichier ne peut pas le voir, la fusion si.
    const e = DECISIONS.entites[0];
    const UC = 'https://www.youtube.com/channel/UCabc';
    const fichiers = { ...FICHIERS, 'items/s/a.json': { id: 'a', title: 'Sylvqin', types: ['chaine'], externalIds: { youtubeChannelId: 'UCabc' } } };
    const deux = lues({ ...DECISIONS, entites: [e, { ...e, url: UC, decision: 'social' }] });
    expect(deux.problemes).toEqual([]);
    const r = calculerLot5(enMemoire(fichiers), deux);
    expect(r.decisionsEnDouble.sort()).toEqual([`a ${CHAINE} kind`, `a ${UC} kind`]);
    expect(r.enAttente.map((x) => `${x.entite}|${x.champ}`)).toEqual(['a|links']);
  });

  it('une source qui porte deux valeurs (deux formes d’une adresse) doit être décrite par une liste, sinon la décision est prise sur un autre état', () => {
    const fichiers = { ...FICHIERS, 'recos/s/1.json': reco('ubm-1', { title: 'Sylvqin', types: ['chaine'], links: [lien('YouTube — chaîne', CHAINE, { kind: 'streaming' }), lien('YouTube — chaîne', `${CHAINE}?si=x`, { kind: 'social' })] }) };
    const e = DECISIONS.entites[0];
    const vue = (v1: unknown) => lues({ ...DECISIONS, entites: [{ ...e, valeurs: [{ source: 'ubm-1', valeur: v1 }, { source: 'ubm-2', valeur: 'social' }] }] });
    expect(vue(['streaming', 'social']).decisions.get('a')?.[0].vues).toEqual(['social', 'streaming']);
    // Le motif s'écrit comme le fichier : une valeur seule, ou la liste.
    expect(calculerLot5(enMemoire(fichiers), vue('streaming')).perimees[0].motif).toBe('vu {"ubm-1":"streaming","ubm-2":"social"}, corpus {"ubm-1":["social","streaming"],"ubm-2":"social"}');
    const juste = calculerLot5(enMemoire(fichiers), vue(['streaming', 'social']));
    expect(juste.perimees).toEqual([]);
    expect(juste.attributsDecides).toHaveLength(1);
    expect(calculerLot5(enMemoire(fichiers), vue('streaming')).perimees.map((p) => p.cle)).toEqual([`a ${CHAINE} kind`]);
  });

  it('compte à part les écarts où seul l’ordre change (L5-TMDB A), et seulement ceux-là', () => {
    expect(calculerLot5(enMemoire(FICHIERS), lues()).parClasse).toMatchObject({ 'links C1 (ordre TMDB) appliqué': 1 });
    // Deux cartes qui diffèrent aussi par l'ordre de la fusion : ce n'est pas l'ordre TMDB seul.
    const x = lien('Site', 'https://mortel.fr/');
    const fusion = { ...FICHIERS,
      'recos/s/3.json': reco('ubm-3', { title: 'Mortel', types: ['film'], links: [lien('TMDB', FICHE_TMDB), lien('TMDB — où regarder', OU_REGARDER), x] }),
      'recos/s/7.json': reco('ubm-7', { title: 'Mortel', types: ['film'], links: [x, lien('TMDB', FICHE_TMDB), lien('TMDB — où regarder', OU_REGARDER)] }),
      'mentions/s/ubm-7.json': mention('ubm-7', 'b') };
    expect(Object.keys(calculerLot5(enMemoire(fusion), lues()).parClasse).filter((k) => k.includes('ordre TMDB'))).toEqual([]);
  });

  it('ne compte pas dans « où regarder passés devant » une œuvre dont l’écart reste en attente', () => {
    // La chaîne de `a` a un attribut divergent sans décision ; on lui donne aussi une fiche TMDB avant « où regarder ».
    const fichiers = { ...FICHIERS,
      'recos/s/1.json': reco('ubm-1', { title: 'Sylvqin', types: ['chaine'], links: [lien('YouTube — chaîne', CHAINE, { kind: 'streaming' }), lien('TMDB', 'https://www.themoviedb.org/tv/7'), lien('Où', 'https://www.themoviedb.org/tv/7/watch')] }) };
    const r = calculerLot5(enMemoire(fichiers));
    expect(r.enAttente.map((x) => x.entite)).toContain('a');
    expect(r.ouRegarderAvances).toBe(1);
  });

  it('liste une décision prise sur les mêmes valeurs, mais pas aux mêmes cartes', () => {
    const r = calculerLot5(enMemoire(FICHIERS), lues({ ...DECISIONS, entites: [
      { ...DECISIONS.entites[0], valeurs: [{ source: 'ubm-1', valeur: 'social' }, { source: 'ubm-2', valeur: 'streaming' }] },
    ] }));
    expect(r.enAttente).toEqual([]);
    expect(r.perimees).toEqual([{ cle: `a ${CHAINE} kind`, motif: 'vu {"ubm-1":"social","ubm-2":"streaming"}, corpus {"ubm-1":"streaming","ubm-2":"social"}' }]);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

function surDisque(): { contenu: string; sortie: string; decisions: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot5-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(FICHIERS)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(d, { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  }
  const decisions = join(racine, 'decisions.json');
  writeFileSync(decisions, JSON.stringify(DECISIONS));
  return { contenu: join(racine, 'content'), sortie: join(racine, 'sortie'), decisions };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '5', '--sortie', sortie, ...args], { encoding: 'utf8' });

describe('scripts/lot-valeurs.ts --lot 5', () => {
  it('contrôle et liste sans rien écrire dans le corpus, et recopie le fichier de décisions', () => {
    const { contenu, sortie, decisions } = surDisque();
    const avant = readFileSync(join(contenu, 'recos/s/1.json'), 'utf8');
    const r = lancer(contenu, sortie, '--decisions', decisions);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Lot 5 (contrôle, V2 seule)');
    expect(r.stdout).toContain('En attente d’une décision : 0 · décisions sans écart : 0 · en double : 0 · prises sur un autre état du corpus : 0');
    expect(r.stdout).toContain('« où regarder » passés devant la fiche TMDB : 1');
    expect(readFileSync(join(contenu, 'recos/s/1.json'), 'utf8')).toBe(avant);
    const rapport = JSON.parse(readFileSync(join(sortie, 'lot5-rapport.json'), 'utf8'));
    expect(rapport.pages).toEqual({ cartes: rapport.cartes.length, fiches: rapport.fiches.length });
    expect(rapport.cartes.map((c: Json) => c.id)).toContain('ubm-3');
    expect(existsSync(join(sortie, 'lot5-decisions.json'))).toBe(true);
  });

  it('refuse un écart sans décision, une décision illisible, et --apply', () => {
    const { contenu, sortie, decisions } = surDisque();
    expect(lancer(contenu, sortie, '--decisions', decisions).status).toBe(0);
    expect(existsSync(join(sortie, 'lot5-decisions.json'))).toBe(true);
    // Refusé ensuite dans le même dossier : la copie acceptée plus tôt disparaît.
    const sans = lancer(contenu, sortie);
    expect(sans.status).toBe(1);
    expect(existsSync(join(sortie, 'lot5-decisions.json'))).toBe(false);
    expect(sans.stderr).toContain('sans décision : a|links');
    writeFileSync(decisions, JSON.stringify({ ...DECISIONS, lot: 4 }));
    expect(lancer(contenu, sortie, '--decisions', decisions).stderr).toContain('le lot 5 est attendu');
    // Un fichier refusé n'est pas recopié à côté du rapport : l'amorçage ne doit pas le rejouer.
    expect(existsSync(join(sortie, 'lot5-decisions.json'))).toBe(false);
    expect(lancer(contenu, sortie, '--decisions', join(contenu, '..', 'absent.json')).stderr).toContain('fichier de décisions absent');
    // Un dossier à la place du fichier : un refus rapporté, pas une exception.
    const dossier = lancer(contenu, sortie, '--decisions', contenu);
    expect(dossier.status).toBe(1);
    expect(dossier.stderr).toContain('fichier de décisions illisible');
    const apply = lancer(contenu, sortie, '--apply');
    expect(apply.status).toBe(2);
    expect(apply.stderr).toContain('le lot est en V2 seule');
  });
});
