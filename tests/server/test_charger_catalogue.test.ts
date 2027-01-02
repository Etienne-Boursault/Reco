/**
 * Le chargement du catalogue au lancement (`src/server/chargerCatalogue.mjs` ;
 * revue 1 de PR-04b-2, E1, et tour 2) : ses replis, avec un `importer` qui
 * lève comme un `node_modules` absent (`ERR_MODULE_NOT_FOUND`), une
 * configuration fausse, et un import réussi.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { chargerCatalogue, marqueDe } from '../../src/server/chargerCatalogue.mjs';

/** Un build : il porte la marque (PR05-D6). */
const V2 = () => ({ etat: 'presente' });

const absent = Object.assign(new Error("Cannot find package 'astro' imported from C:\\chemin\\secret"), { code: 'ERR_MODULE_NOT_FOUND' });
function journal() {
  const lignes: string[] = [];
  return { lignes, j: { error: (m: string) => lignes.push(`E ${m}`), warn: (m: string) => lignes.push(`W ${m}`) } };
}

describe('chargerCatalogue (E1)', () => {
  it('variable posée, module absent : le 503 de configuration (service: null), le code au journal, jamais le message', async () => {
    const { lignes, j } = journal();
    const r = await chargerCatalogue(async () => { throw absent; }, { RECO_CATALOGUE_SOURCE: 'base' }, { journal: j, buildId: () => '0123456789ab', marque: V2 });
    expect(r).toEqual({ catalogue: { service: null, ferme: false, buildId: '0123456789ab' }, lancement: null });
    expect(lignes).toEqual(['E [catalogue] le catalogue ne se charge pas (ERR_MODULE_NOT_FOUND) : 503 de configuration']);
    expect(lignes.join()).not.toContain('secret');
  });

  it('une erreur sans code est nommée « erreur » ; l’échec du lancement est rattrapé de même', async () => {
    const { lignes, j } = journal();
    const conf = { serviceDepuisEnv: () => ({ statut: 'service', ferme: false, avertissements: [] }) };
    const r = await chargerCatalogue(async (nom: string) => {
      if (nom === 'configuration') return conf;
      return { creerService: () => { throw new TypeError('défaut'); } };
    }, { RECO_CATALOGUE_SOURCE: 'base' }, { journal: j, marque: V2 });
    expect(r.catalogue).toEqual({ service: null, ferme: false, buildId: '' });
    expect(lignes).toEqual(['E [catalogue] le catalogue ne se charge pas (erreur) : 503 de configuration']);
  });

  it('une configuration fausse : le même 503, la variable au journal', async () => {
    const { lignes, j } = journal();
    const conf = { serviceDepuisEnv: () => ({ statut: 'erreur', variable: 'RECO_SOURCES', motif: 'RECO_SOURCES porte 2 sources' }) };
    const r = await chargerCatalogue(async () => conf, { RECO_CATALOGUE_SOURCE: 'base' }, { journal: j, marque: V2 });
    expect([r.catalogue, lignes]).toEqual([{ service: null, ferme: false, buildId: '' }, ['E [catalogue] configuration fausse, RECO_SOURCES : RECO_SOURCES porte 2 sources']]);
  });

  it('import réussi : le service et les listes, fermé si la configuration le dit, les avertissements au journal', async () => {
    const { lignes, j } = journal();
    const service = { demarrer: () => undefined };
    const listes = { capture: () => null };
    const lancement = { service, listes, fermer: () => undefined };
    const conf = { serviceDepuisEnv: (env: Record<string, string>) => ({ statut: 'service', ferme: true, avertissements: [`ferme ${env.RECO_CATALOGUE_FERME}`] }) };
    const importer = async (nom: string) => (nom === 'configuration' ? conf : { creerService: () => lancement });
    const r = await chargerCatalogue(importer, { RECO_CATALOGUE_SOURCE: 'base', RECO_CATALOGUE_FERME: 'oui' }, { journal: j, buildId: () => 'b', marque: V2 });
    expect(r).toEqual({ catalogue: { service, ferme: true, buildId: 'b', listes }, lancement });
    expect((r.catalogue as { listes?: unknown }).listes).toBe(listes);
    expect(lignes).toEqual(['W [catalogue] ferme oui']);
  });
});

describe('MARQ-1 (PR05-D6) : la marque du build et la source', () => {
  it('la marque sans RECO_CATALOGUE_SOURCE : le 503 de configuration, jamais un serveur sans catalogue, sans rien importer, et le journal dit la variable qui manque', async () => {
    const appels: string[] = [];
    const { lignes, j } = journal();
    const r = await chargerCatalogue((nom: string) => { appels.push(nom); throw absent; }, {}, { journal: j, marque: V2, buildId: () => 'b' });
    expect([r, appels]).toEqual([{ catalogue: { service: null, ferme: false, buildId: 'b' }, lancement: null }, []]);
    expect(lignes).toEqual(['E [catalogue] RECO_CATALOGUE_SOURCE absente : 503 de configuration']);
  });

  it('sans la marque, avec ou sans la source : le même 503, sans rien importer, et le journal dit que la marque manque ; la marque est absente par défaut', async () => {
    for (const env of [{}, { RECO_CATALOGUE_SOURCE: 'base' }]) {
      const appels: string[] = [];
      const { lignes, j } = journal();
      const r = await chargerCatalogue((nom: string) => { appels.push(nom); throw absent; }, env, { journal: j });
      expect([r, appels]).toEqual([{ catalogue: { service: null, ferme: false, buildId: '' }, lancement: null }, []]);
      expect(lignes).toEqual(['E [catalogue] le build n’a pas sa marque (reco-catalogue-ssr.json) : 503 de configuration']);
    }
  });

  it('marqueDe : présente pour { "catalogueSsr": true } ; absente pour ENOENT seulement ; illisible pour toute autre erreur ou un autre contenu', () => {
    const lus: string[] = [];
    const erreur = (code?: string) => Object.assign(new Error('C:\\chemin\\secret'), code === undefined ? {} : { code });
    const lire = (texte: string | Error) => (chemin: string) => { lus.push(chemin.split('\\').join('/')); if (texte instanceof Error) throw texte; return texte; };
    expect(marqueDe('d', { lire: lire('{"catalogueSsr":true}\n') })).toEqual({ etat: 'presente' });
    expect(lus).toEqual(['d/reco-catalogue-ssr.json']);
    expect(marqueDe('d', { lire: lire(erreur('ENOENT')) })).toEqual({ etat: 'absente' });
    const cas: [string | Error, string][] = [
      [erreur('EACCES'), 'EACCES'], [erreur('EISDIR'), 'EISDIR'], [erreur(), 'erreur'],
      ['{"catalogueSsr":tr', 'JSON illisible'], ['{"catalogueSsr":"true"}', 'contenu inattendu'], ['{}', 'contenu inattendu'], ['null', 'contenu inattendu'],
    ];
    for (const [lu, cause] of cas) expect(marqueDe('d', { lire: lire(lu) }), cause).toEqual({ etat: 'illisible', cause });
  });

  it('une marque illisible : le 503 de configuration, sans rien importer, avec ou sans la source, et le journal en dit la cause sans le chemin', async () => {
    for (const env of [{}, { RECO_CATALOGUE_SOURCE: 'base' }]) {
      const appels: string[] = [];
      const { lignes, j } = journal();
      const r = await chargerCatalogue((nom: string) => { appels.push(nom); throw absent; }, env, { journal: j, marque: () => ({ etat: 'illisible', cause: 'EACCES' }) });
      expect([r.catalogue, appels]).toEqual([{ service: null, ferme: false, buildId: '' }, []]);
      expect(lignes).toEqual(['E [catalogue] la marque du build (reco-catalogue-ssr.json) ne se lit pas (EACCES) : 503 de configuration']);
    }
  });

  it('marqueDe lit le vrai fichier : un dossier à la place du fichier est illisible, pas absent', () => {
    const d = mkdtempSync(join(tmpdir(), 'marque-'));
    try {
      expect(marqueDe(d)).toEqual({ etat: 'absente' });
      mkdirSync(join(d, 'reco-catalogue-ssr.json'));
      expect(marqueDe(d).etat).toBe('illisible');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('PR-07-3 : la publication du catalogue (PR07-D51, D73)', () => {
  /** La réponse qu'écrit une publication, sur une fausse réponse. */
  const reponse = async (publication: { traiter: (req: unknown, res: unknown) => unknown }): Promise<[number, string]> => {
    const vu: [number, string] = [0, ''];
    const res = { socket: null, writeHead: (s: number) => void (vu[0] = s), end: (t: string) => void (vu[1] = t) };
    await publication.traiter({}, res);
    return vu;
  };

  it('ROUTE-4 (D51) : les clés posées, le catalogue en configuration fausse : la publication en panne, 503 configuration, et une ligne de journal', async () => {
    const { lignes, j } = journal();
    const conf = { serviceDepuisEnv: () => ({ statut: 'erreur', variable: 'RECO_SOURCES', motif: 'deux sources' }) };
    const r = await chargerCatalogue(async () => conf, { RECO_CATALOGUE_SOURCE: 'base', RECO_PUBLICATION_CLES: 'x=y' }, { journal: j, marque: V2 });
    expect(await reponse(r.catalogue.publication)).toEqual([503, JSON.stringify({ erreur: 'configuration', message: 'La publication est mal configurée.' })]);
    expect(lignes).toEqual([
      'E [catalogue] configuration fausse, RECO_SOURCES : deux sources',
      'E [publication] RECO_PUBLICATION_CLES posée sur un catalogue mal configuré : 503 configuration sur les routes',
    ]);
    const sansCles = await chargerCatalogue(async () => conf, { RECO_CATALOGUE_SOURCE: 'base' }, { journal: journal().j, marque: V2 });
    expect(sansCles.catalogue.publication).toBeUndefined();
  });

  it('import réussi, BUILD-1 (PR07-D106) : creerService reçoit l’environnement et le buildId, lu une fois, celui du catalogue ; le catalogue porte la publication du lancement', async () => {
    const publication = { traiter: () => undefined, arreter: () => undefined };
    const lancement = { service: {}, publication, vignettes: '/donnees/vignettes', fermer: () => undefined };
    const recus: unknown[] = [];
    const env = { RECO_CATALOGUE_SOURCE: 'base', RECO_PUBLICATION_CLES: 'x=y' };
    const importer = async (nom: string) => (nom === 'configuration'
      ? { serviceDepuisEnv: () => ({ statut: 'service', ferme: false, avertissements: [] }) }
      : { creerService: (_c: unknown, o: unknown) => { recus.push(o); return lancement; } });
    let lus = 0;
    const r = await chargerCatalogue(importer, env, { journal: journal().j, marque: V2, buildId: () => `0123456789a${lus++}` });
    expect([r.catalogue.publication, recus, r.catalogue.buildId, lus]).toEqual([publication, [{ env, buildId: '0123456789a0' }], '0123456789a0', 1]);
    // PR10-D8 : le dossier des vignettes du lancement, pour le rang 3 bis de serveur.mjs.
    expect(r.catalogue.vignettes).toBe('/donnees/vignettes');
  });
});
