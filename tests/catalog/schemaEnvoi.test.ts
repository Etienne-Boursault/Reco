/**
 * Le schéma des envois du constructeur et de ses fichiers d'entrée (PR-03c) :
 * le corps d'un lot et d'un renvoi complet (`03` § 2.3, PR03-D5), le fichier
 * `--etat` (PR03-D9) et le registre des identifiants (`02` § 7.2, PR03-D36).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lireEtat, lireRegistre, MODELE, problemesDuCorps } from '../../src/lib/catalog/schemaEnvoi.ts';
import { citationL, episodeL, lignes, oeuvreL, SRC } from './lignesFixture.ts';

const E = 'a'.repeat(64);
const F = 'b'.repeat(64);
const lot = (plus: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1, type: 'lot', modele: MODELE, source: SRC, base: { numero: 4, empreinte: E }, apres: { numero: 5, empreinte: F },
  changements: [
    { table: 'episodes', op: 'poser', donnees: episodeL('e5') },
    { table: 'oeuvres', op: 'poser', donnees: oeuvreL('e') },
    { table: 'oeuvres', op: 'retirer', cle: 'f' },
    { table: 'citations', op: 'poser', donnees: citationL('c5', 'e', 'e5') },
  ],
  evenements: [{ rang: 0, type: 'retirerEpisode', guid: 'e9' }],
  resume: { ajouts: 3, modifications: 0, retraits: 1 },
  ...plus,
});
const complet = (plus: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1, type: 'complet', modele: MODELE, source: SRC, motif: 'premiere', base: { numero: 0, empreinte: E }, apres: { numero: 1, empreinte: F },
  lignes: lignes(), ...plus,
});

describe('le corps d’un lot (PR03-D5)', () => {
  it('un lot bien formé n’a aucun problème', () => {
    expect(problemesDuCorps(lot())).toEqual([]);
  });

  it('une clé inconnue, à la racine ou dans « base », est refusée (schéma strict)', () => {
    expect(problemesDuCorps(lot({ approbation: {} }))).toEqual(['(racine) : champ inconnu « approbation »']);
    expect(problemesDuCorps(lot({ base: { numero: 4, empreinte: E, le: 'x' } }))).toEqual(['base : champ inconnu « le »']);
  });

  it('« apres » vaut « base » plus un', () => {
    expect(problemesDuCorps(lot({ apres: { numero: 6, empreinte: F } }))).toEqual(['apres.numero vaut 6 au lieu de 5']);
  });

  it('les changements sont triés par table (ordre de l’empreinte) puis par clé, et une ligne n’y figure qu’une fois', () => {
    const c = lot().changements as unknown[];
    expect(problemesDuCorps(lot({ changements: [c[1], c[0], c[2], c[3]] }))).toEqual(['changement 1 (episodes e5) : hors d’ordre ou en double']);
    expect(problemesDuCorps(lot({ changements: [c[0], c[1], { table: 'oeuvres', op: 'retirer', cle: 'e' }, c[3]] }))).toEqual([
      'changement 2 (oeuvres e) : hors d’ordre ou en double',
    ]);
  });

  it('une ligne posée passe le schéma de sa table, et porte sa clé', () => {
    const c = lot().changements as unknown[];
    const hors = { table: 'episodes', op: 'poser', donnees: episodeL('e5', { transcriptStatus: 'auto' }) };
    expect(problemesDuCorps(lot({ changements: [hors, ...c.slice(1)] }))).toEqual(['changement 0 (episodes e5) : transcriptStatus : champ hors de la liste fermée']);
    const sansCle = { table: 'oeuvres', op: 'poser', donnees: { title: 'x' } };
    expect(problemesDuCorps(lot({ changements: [sansCle] }))).toEqual(['changement 0 (oeuvres) : sans clé « id » textuelle']);
  });

  it('les événements passent EVT-1 et EVT-2', () => {
    expect(problemesDuCorps(lot({ evenements: [{ rang: 1, type: 'retirerEpisode', guid: 'e9' }] }))).toEqual([
      'événements : rang hors de 0 … n − 1 : 1', 'événements : rang manquant : 0',
    ]);
  });

  it('un type d’envoi inconnu, ou un corps qui n’est pas un objet', () => {
    expect(problemesDuCorps({ type: 'autre' })).toEqual(['type d’envoi inconnu « autre »']);
    expect(problemesDuCorps([])).toEqual(['type d’envoi inconnu « undefined »']);
  });
});

describe('le corps d’un renvoi complet', () => {
  it('un renvoi complet bien formé n’a aucun problème', () => {
    expect(problemesDuCorps(complet())).toEqual([]);
  });

  it('les six tables sont toujours présentes, et triées par clé', () => {
    const l = lignes();
    const { redirections: _r, ...cinq } = l;
    expect(problemesDuCorps(complet({ lignes: cinq }))).toEqual(['lignes.redirections : Invalid input: expected array, received undefined']);
    expect(problemesDuCorps(complet({ lignes: { ...l, episodes: [...l.episodes].reverse() } }))).toEqual([
      'lignes.episodes[1] (e3) : hors d’ordre ou en double', 'lignes.episodes[2] (e2) : hors d’ordre ou en double', 'lignes.episodes[3] (e1) : hors d’ordre ou en double',
    ]);
  });

  it('une ligne sans sa clé textuelle est nommée', () => {
    const l = lignes();
    expect(problemesDuCorps(complet({ lignes: { ...l, redirections: [{ vers: 'a' }] } }))).toEqual([
      'lignes.redirections[0] (?) : sans clé « de » textuelle',
    ]);
  });

  it('« apres » dépasse « base », et le motif est l’un des quatre', () => {
    expect(problemesDuCorps(complet({ apres: { numero: 0, empreinte: F } }))).toEqual(['apres.numero vaut 0, pas plus que base.numero 0']);
    expect(problemesDuCorps(complet({ motif: 'autre' }))[0]).toMatch(/^motif : /);
  });

  it('une ligne hors schéma est nommée', () => {
    const l = lignes();
    expect(problemesDuCorps(complet({ lignes: { ...l, oeuvres: [oeuvreL('a', { aliases: ['x'] }), ...l.oeuvres.slice(1)] } }))).toEqual([
      'lignes.oeuvres[0] (a) : aliases : champ hors de la liste fermée',
    ]);
  });
});

describe('le fichier --etat (PR03-D9)', () => {
  it('un état bien formé rend les trois ensembles', () => {
    const r = lireEtat('{"retires":["e1"],"dejaPublies":["e2","e3"],"finalises":[]}');
    expect(r.problemes).toEqual([]);
    expect(r.etat).toEqual({ retires: new Set(['e1']), dejaPublies: new Set(['e2', 'e3']), finalises: new Set() });
  });

  it('un JSON illisible, une liste manquante, une clé de trop, un GUID hors format : refusés, jamais un état vide', () => {
    expect(lireEtat('{').problemes[0]).toMatch(/^JSON illisible : /);
    expect(lireEtat('{"retires":[],"dejaPublies":[]}')).toEqual({ problemes: ['finalises : Invalid input: expected array, received undefined'] });
    expect(lireEtat('{"retires":[],"dejaPublies":[],"finalises":[],"autre":1}').problemes).toEqual(['(racine) : champ inconnu « autre »']);
    expect(lireEtat('{"retires":["a b"],"dejaPublies":[],"finalises":[]}').problemes).toEqual(['retires.0 : GUID hors du format de l’épisode']);
  });
});

describe('le registre des identifiants (02 § 7.2, PR03-D36)', () => {
  const registre = { schemaVersion: 1, source: SRC, ids: { a: { etat: 'vivant', cles: [['a', '']] }, b: { etat: 'fusionne', vers: 'a', le: '2026-10-23', cles: [] } } };

  it('la forme de `en_json` du registre Python se lit', () => {
    const r = lireRegistre(JSON.stringify(registre), SRC);
    expect(r.problemes).toEqual([]);
    expect([r.registre?.ids.get('a'), r.registre?.ids.get('b')]).toEqual([{ etat: 'vivant', cles: [['a', '']] }, { etat: 'fusionne', vers: 'a', cles: [] }]);
  });

  it('une autre source, un état inconnu, une cible hors format : refusés', () => {
    expect(lireRegistre(JSON.stringify(registre), 'autre').problemes).toEqual(['le registre est celui de la source « un », pas de « autre »']);
    const faux = { ...registre, ids: { a: { etat: 'nouvelle', cles: [] }, b: { etat: 'fusionne', vers: 'B!', cles: [] } } };
    expect(lireRegistre(JSON.stringify(faux), SRC).problemes).toEqual([
      'ids.a.etat : Invalid option: expected one of "vivant"|"fusionne"|"supprime"', 'ids.b.vers : identifiant hors du format de l’œuvre',
    ]);
    expect(lireRegistre('nul', SRC).problemes[0]).toMatch(/^JSON illisible : /);
  });

  // PRIMP-D10 (PR-IMPORT, 24/11/2026) : la fixture est écrite par `registre_fichier --ecrire` (tests/test_registre_fichier.py, F1).
  it('le registre écrit par l’amorçage (Python), jusqua compris, se lit', () => {
    const texte = readFileSync(new URL('../fixtures/amorcage/registre-oeuvres.json', import.meta.url), 'utf8');
    const r = lireRegistre(texte, 's');
    expect(r.problemes).toEqual([]);
    expect(r.registre?.ids.get('aaaa0002')).toEqual({ etat: 'fusionne', vers: 'aaaa0001', cles: [['la fusionnee', 'autre']] });
  });

  it('un jusqua qui n’est pas un entier positif ou nul : refusé', () => {
    for (const jusqua of [-1, 1.5, '0']) expect(lireRegistre(JSON.stringify({ ...registre, jusqua }), SRC).problemes).toHaveLength(1);
    expect(lireRegistre(JSON.stringify({ ...registre, jusqua: 3 }), SRC).problemes).toEqual([]);
  });

  it('une fiche fusionnée sans cible, ou une fiche vivante qui en porte une : refusées', () => {
    const faux = { ...registre, ids: { a: { etat: 'vivant', vers: 'b', cles: [] }, b: { etat: 'fusionne', cles: [] } } };
    expect(lireRegistre(JSON.stringify(faux), SRC).problemes).toEqual([
      'ids.a : une fiche fusionnée, et elle seule, porte sa cible « vers »', 'ids.b : une fiche fusionnée, et elle seule, porte sa cible « vers »',
    ]);
  });
});
