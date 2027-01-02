/**
 * La ligne de commande du constructeur (PR-03c, plan § 6.7 et § 7.3) : les
 * modes, les sorties, et chaque chemin d'erreur de bout en bout, sur le petit
 * corpus de `catalogueFixture.ts`. Rien ne s'écrit hors de `--sortie`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { verifierCorps } from '../../src/lib/catalog/canonique.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import type { CorpsEnvoi } from '../../src/lib/catalog/evenements.ts';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import { E1, E2, item, nettoyerDossiers, SOURCE } from './catalogueFixture.ts';
import { arbre, avecE3, E3, etatPublie, fichier, lancer, premiere, surDisque } from './constructeurOutil.ts';

afterAll(nettoyerDossiers);
const lireJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

describe('--complet premiere --amorcage (PR03-D27)', () => {
  it('écrit export.gz, complet.json, complet.lotSha256 puis rapport.json ; le corps est canonique', () => {
    const { racine, communes } = surDisque();
    const sortie = join(racine, 'sortie');
    const r = lancer([...communes, '--sortie', sortie, '--complet', 'premiere', '--amorcage']);
    expect(r.code, r.err).toBe(0);
    expect(readdirSync(sortie).sort()).toEqual(['complet.json', 'complet.lotSha256', 'export.gz', 'rapport.json']);
    const corps = verifierCorps(readFileSync(join(sortie, 'complet.json'))) as CorpsEnvoi;
    expect(corps).toMatchObject({ type: 'complet', motif: 'premiere', base: { numero: 0 }, apres: { numero: 1 } });
    expect(readFileSync(join(sortie, 'complet.lotSha256'), 'utf8')).toBe(`${lotSha256(corps)}\n`);
    const lu = lireExport(readFileSync(join(sortie, 'export.gz')));
    expect(lu.empreinte).toBe((corps as { apres: { empreinte: string } }).apres.empreinte);
    expect(lireJson(join(sortie, 'rapport.json'))).toMatchObject({ mode: 'premiere', comptes: { episodes: 2, oeuvres: 2, citations: 3 }, ecrits: ['export.gz', 'complet.json', 'complet.lotSha256', 'rapport.json'] });
  });

  it('premiere avec --depuis, migration sans --depuis, retour, --amorcage pour un lot : erreurs d’usage, rien d’écrit', () => {
    const { racine, communes } = surDisque();
    const sortie = join(racine, 'sortie');
    const cas = [
      ['--complet', 'premiere', '--amorcage', '--depuis', 'x.gz'],
      ['--complet', 'migration', '--numero', '1', '--etat', 'e.json'],
      ['--complet', 'retour'],
      ['--amorcage', '--depuis', 'x.gz', '--numero', '1', '--etat', 'e.json'],
    ];
    const messages = cas.map((c) => lancer([...communes, '--sortie', sortie, ...c])).map((r) => [r.code, r.err.split('\n')[0]]);
    expect(messages).toEqual([
      [2, '--depuis ne s\'emploie pas avec --complet premiere'],
      [2, '--depuis est exigée avec --complet migration'],
      [2, '--complet retour part d\'un export, et non du corpus : il est construit par le publieur, preparer ou renvoyer (PR03-D27, PR07v-D15)'],
      [2, '--amorcage ne s\'emploie pas pour un lot (seulement avec --complet premiere, PR03-D9)'],
    ]);
    expect(existsSync(sortie)).toBe(false);
  });
});

describe('un lot depuis l’export de la publication précédente', () => {
  it('pose l’épisode finalisé, son œuvre et sa citation ; lot.lotSha256 porte le lotSha256 du corps (M11)', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const suite = surDisque(avecE3());
    const sortie = join(racine, 'lot');
    const r = lancer([...suite.communes, '--sortie', sortie, '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine, [E3])]);
    expect(r.code, r.err).toBe(0);
    const corps = verifierCorps(readFileSync(join(sortie, 'lot.json'))) as CorpsEnvoi & { changements: { table: string; op: string }[] };
    expect(corps.changements.map((c) => `${c.table} ${c.op}`)).toEqual(['episodes poser', 'oeuvres poser', 'citations poser']);
    expect(corps).toMatchObject({ base: { numero: 1, empreinte: lireExport(readFileSync(depart)).empreinte }, apres: { numero: 2 }, evenements: [], resume: { ajouts: 3, modifications: 0, retraits: 0 } });
    expect(readFileSync(join(sortie, 'lot.lotSha256'), 'utf8')).toBe(`${lotSha256(corps)}\n`);
  });

  // `reseaux_episode.py --lien-spotify` écrit le lien dans la reco du contenu (docs/reseaux-episode.md).
  it('un lien posé à la main sur une reco part au lot s’il est sur toutes les recos de l’œuvre ; sur une seule, tout est refusé', () => {
    const { racine, contenu, communes } = surDisque();
    const depart = premiere(racine, communes);
    const url = 'https://open.spotify.com/artist/aaaaaaaaaaaaaaaaaaaaaa';
    const poser = (reco: string): void => {
      const chemin = join(contenu, 'recos', SOURCE, `${reco}.json`);
      writeFileSync(chemin, JSON.stringify({ ...lireJson(chemin), links: [{ ethics: 'neutral', kind: 'streaming', label: 'Spotify', url }] }));
    };
    const lot = (n: string) => lancer([...communes, '--sortie', join(racine, n), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine)]);
    // `ubm-1` et `ubm-3` recommandent la même œuvre.
    poser('ubm-1');
    const seule = lot('seule');
    expect([seule.code, seule.err.split('\n')[1]]).toEqual([1, '  ✗ ecart-nouveau a liens — écart C2 absent de la référence datée']);
    poser('ubm-3');
    const toutes = lot('toutes');
    expect(toutes.code, toutes.err).toBe(0);
    const corps = verifierCorps(readFileSync(join(racine, 'toutes', 'lot.json'))) as CorpsEnvoi & { changements: { table: string; op: string }[] };
    expect(corps.changements.map((c) => `${c.table} ${c.op}`)).toEqual(['liens poser']);
    expect(readFileSync(join(racine, 'toutes', 'lot.json'), 'utf8')).toContain(url);
  });

  it('--empreinte-depart égale passe ; différente bloque (M11)', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const vraie = lireExport(readFileSync(depart)).empreinte as string;
    const lot = (empreinte: string, n: string) => lancer([...communes, '--sortie', join(racine, n), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--empreinte-depart', empreinte]);
    expect(lot(vraie, 'a').code).toBe(0);
    const faux = lot('0'.repeat(64), 'b');
    expect([faux.code, faux.err.split('\n')[1]]).toEqual([1, `  ✗ empreinte-depart — l’export de départ a l’empreinte ${vraie}, et non ${'0'.repeat(64)} : ce n’est pas la publication attendue`]);
    expect(existsSync(join(racine, 'b'))).toBe(false);
  });

  it('des événements valides entrent au lot, rangés ; une contradiction bloque', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const etat = fichier(racine, 'etat-r.json', { retires: ['ep-9'], dejaPublies: [E1, E2], finalises: [] });
    const evts = fichier(racine, 'evts.json', [{ rang: 1, type: 'retablirEpisode', guid: 'ep-8' }, { rang: 0, type: 'retirerEpisode', guid: 'ep-9' }]);
    const ok = lancer([...communes, '--sortie', join(racine, 'a'), '--depuis', depart, '--numero', '1', '--etat', etat, '--evenements', evts]);
    expect(ok.code, ok.err).toBe(0);
    expect((lireJson(join(racine, 'a', 'lot.json')).evenements as { rang: number }[]).map((e) => e.rang)).toEqual([0, 1]);
    const contre = fichier(racine, 'contre.json', [{ rang: 0, type: 'retablirEpisode', guid: E1 }]);
    const non = lancer([...communes, '--sortie', join(racine, 'b'), '--depuis', depart, '--numero', '1', '--etat', etat, '--evenements', contre]);
    expect([non.code, non.err.split('\n')[0]]).toEqual([1, '1 bloquant(s) : rien n\'est écrit']);
    expect(existsSync(join(racine, 'b'))).toBe(false);
  });

  it('M17 : --evenements illisible ou hors schéma, --depuis illisible, non canonique, une ligne hors schéma : code 1, rien d’écrit', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const etat = etatPublie(racine);
    const gz = (n: string, texte: string) => fichier(racine, n, gzipSync(Buffer.from(texte)));
    const avec = (...x: string[]) => lancer([...communes, '--sortie', join(racine, 's'), '--numero', '1', '--etat', etat, ...x]);
    const cas = [
      avec('--depuis', depart, '--evenements', join(racine, 'absent.json')),
      avec('--depuis', depart, '--evenements', fichier(racine, 'objet.json', '{}')),
      avec('--depuis', join(racine, 'absent.gz')),
      avec('--depuis', gz('espaces.gz', 'sources\t{"id": "un"}\n')),
      avec('--depuis', gz('hors.gz', 'redirections\t{"de":"a","extra":1,"vers":"b"}\n')),
    ];
    expect(cas.map((r) => r.code)).toEqual([1, 1, 1, 1, 1]);
    expect(cas[0].err).toMatch(/^--evenements .*absent\.json : illisible, /);
    expect(cas[1].err).toContain('EVT-1 — les événements ne sont pas une liste');
    expect(cas[2].err).toMatch(/^--depuis .*absent\.gz : illisible, /);
    expect(cas[3].err).toContain('ligne 1 (sources) : JSON non canonique (CORPS_NON_CANONIQUE, octets) (l’export est faux');
    expect(cas[4].err).toContain('ligne 1 (redirections a) : extra : champ hors de la liste fermée');
    expect(existsSync(join(racine, 's'))).toBe(false);
  });

  it('PR03-D9 : --etat absent, illisible ou hors schéma : code 1, jamais un état vide', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const avec = (etat: string) => lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etat]);
    const cas = [avec(join(racine, 'absent.json')), avec(fichier(racine, 'x.json', '{')), avec(fichier(racine, 'y.json', '{}'))];
    expect(cas.map((r) => r.code)).toEqual([1, 1, 1]);
    expect(cas[2].err).toMatch(/^--etat .*y\.json : hors schéma, retires : .* \(jamais un état vide par défaut, PR03-D9\)$/);
    expect(existsSync(join(racine, 's'))).toBe(false);
  });

  it('un --contenu dont le dossier des mentions est vide : bloqué, rien d’écrit', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const vide = surDisque({ mentions: [] });
    const r = lancer([...vide.communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine)]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('citation-hors-public citations ubm-1');
    expect(existsSync(join(racine, 's'))).toBe(false);
  });
});

describe('les erreurs d’usage (code 2), rien d’écrit', () => {
  it('chaque option manquante, inconnue, répétée ou mal formée', () => {
    const { racine, communes } = surDisque();
    const s = join(racine, 's');
    const premiereArgs = ['--sortie', s, '--complet', 'premiere', '--amorcage'];
    const cas: [string[], string][] = [
      [premiereArgs, '--contenu est exigée'],
      [[...communes, '--sortie', s], '--depuis est exigée pour un lot'],
      [[...communes, ...premiereArgs, '--inconnue'], 'option inconnue : --inconnue'],
      [[...communes, ...premiereArgs, '--source', 'un'], '--source est donnée 2 fois'],
      [[...communes, ...premiereArgs, '--mesure'], '--mesure attend une valeur'],
      [[...communes, ...premiereArgs, '--mesure', '0,5'], '--mesure 0,5 : deux entiers positifs <compressé>,<décompressé> (PR03-D13)'],
      [[...communes, ...premiereArgs, '--numero', '1'], '--numero ne s\'emploie pas avec --complet premiere'],
      [[...communes, '--sortie', s, '--complet', 'autre'], '--complet autre : premiere ou migration'],
      [[...communes, '--verifier-seulement', '--etat', 'e.json', '--sortie', s], '--sortie ne s\'emploie pas avec --verifier-seulement'],
      [[...communes, '--verifier-seulement', '--etat', 'e.json', '--amorcage'], '--amorcage ne s\'emploie pas avec --verifier-seulement (seulement avec --complet premiere, PR03-D9)'],
      [[...communes, '--verifier-seulement', '--etat', 'e.json', '--attendu', 'ABC'], '--attendu ABC : 64 caractères hexadécimaux en minuscules'],
    ];
    expect(cas.map(([a]) => lancer(a)).map((r) => [r.code, r.err.split('\n')[0]])).toEqual(cas.map(([, m]) => [2, m]));
    const source = [...communes.slice(0, 2), '--source', 'Un Deux', ...communes.slice(4), ...premiereArgs];
    expect(lancer(source).err.split('\n')[0]).toBe('--source Un Deux : hors du format d\'une source');
    expect(existsSync(s)).toBe(false);
  });

  it('--numero -1, 1.5, 9007199254740991 ; --retraits-massifs inconnue ou répétée', () => {
    const { racine, communes } = surDisque();
    const lot = ['--sortie', join(racine, 's'), '--depuis', 'x.gz', '--etat', 'e.json'];
    const numeros = ['-1', '1.5', '9007199254740991'].map((n) => lancer([...communes, ...lot, '--numero', n]).err.split('\n')[0]);
    expect(numeros).toEqual(['-1', '1.5', '9007199254740991'].map((n) => `--numero ${n} : un entier ≥ 0 dont le suivant reste sous 2⁵³ − 1`));
    expect(lancer([...communes, ...lot, '--numero', '1', '--retraits-massifs', 'autres']).err).toMatch(/^--retraits-massifs autres : l'une des tables sources, episodes/);
    expect(lancer([...communes, ...lot, '--numero', '1', '--retraits-massifs', 'liens', '--retraits-massifs', 'liens']).err.split('\n')[0]).toBe('--retraits-massifs liens est donnée deux fois');
  });

  it('--sortie dans --contenu, écrit avec une autre casse ou par un lien ; --arbitrages avec la variable', () => {
    const { racine, contenu, communes } = surDisque();
    const args = (sortie: string) => [...communes, '--sortie', sortie, '--complet', 'premiere', '--amorcage'];
    expect(lancer(args(join(contenu, 'publication'))).err).toMatch(/^--sortie .* est dans --contenu /);
    if (process.platform === 'win32') expect(lancer(args(join(contenu.toUpperCase(), 'publication'))).code).toBe(2);
    const lien = join(racine, 'lien');
    symlinkSync(contenu, lien, 'junction');
    expect(lancer(args(join(lien, 'sortie'))).err).toMatch(/^--sortie .* est dans --contenu /);
    expect(lancer([...args(join(racine, 's')), '--arbitrages', racine], { env: { RECO_ARBITRAGES: racine } }).err.split('\n')[0]).toBe('--arbitrages et RECO_ARBITRAGES sont posées ensemble : n\'en garder qu\'une (PR03-D28)');
    expect(readdirSync(contenu).sort()).toEqual(['episodes', 'items', 'mentions', 'recos', 'redirections-oeuvres.json', 'sources']);
  });

  it('un dossier de décisions du lot 5 illisible ou vide : erreur de configuration, code 2 (§ 16, m8)', () => {
    const { racine, communes } = surDisque();
    const vide = join(racine, 'arbitrages');
    mkdirSync(vide);
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage', '--arbitrages', vide]);
    expect([r.code, r.err]).toEqual([2, `RECO_ARBITRAGES (${vide}) : un seul fichier lot5-decisions-*.json est attendu, 0 trouvé(s)`]);
  });
});

describe('PR03-D31 : --sortie absent ou vide', () => {
  it('absent : créé ; vide : rempli ; un fichier présent : code 2, le fichier intact, nommé dans le message', () => {
    const { racine, communes } = surDisque();
    const args = (s: string) => [...communes, '--sortie', s, '--complet', 'premiere', '--amorcage'];
    expect(lancer(args(join(racine, 'a', 'b'))).code).toBe(0);
    mkdirSync(join(racine, 'vide'));
    expect(lancer(args(join(racine, 'vide'))).code).toBe(0);
    const avant = sha(join(racine, 'vide', 'export.gz'));
    const r = lancer(args(join(racine, 'vide')));
    expect([r.code, r.err.split('\n')[0]]).toEqual([2, `--sortie ${join(racine, 'vide')} n’est pas vide (complet.json, complet.lotSha256, export.gz, rapport.json) : le vider, ou en donner un autre ; rien n’a été écrit`]);
    expect(sha(join(racine, 'vide', 'export.gz'))).toBe(avant);
    const fichierSortie = fichier(racine, 'f.txt', 'x');
    expect(lancer(args(fichierSortie)).err.split('\n')[0]).toBe(`--sortie ${fichierSortie} est un fichier, pas un dossier : en donner un autre`);
  });
});

describe('les pannes', () => {
  it('le rejeu des vecteurs en écart : code 3 avant tout, rien d’écrit', () => {
    const { racine, communes } = surDisque();
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage'], { rejouer: () => ['V03 : attendu x, obtenu y'] });
    expect([r.code, r.err]).toEqual([3, `1 écart(s) dans les vecteurs, sous Node ${process.version} : rien n'est calculé ni écrit\n  V03 : attendu x, obtenu y`]);
    expect(existsSync(join(racine, 's'))).toBe(false);
  });

  it('le premier renommage qui échoue : code 1, aucun provisoire, aucun fichier final', () => {
    const { racine, communes } = surDisque();
    const s = join(racine, 's');
    const r = lancer([...communes, '--sortie', s, '--complet', 'premiere', '--amorcage'], { renommer: () => { throw new Error('disque plein'); } });
    expect([r.code, r.err]).toEqual([1, `écriture dans ${s} impossible (disque plein) ; provisoires effacés ; aucun fichier final écrit`]);
    expect(readdirSync(s)).toEqual([]);
  });

  it('M17 : le deuxième renommage qui échoue : export.gz reste et se nomme, ni rapport.json ni provisoire', () => {
    const { racine, communes } = surDisque();
    const s = join(racine, 's');
    let n = 0;
    const renommer = (de: string, vers: string): void => {
      n += 1;
      if (n === 2) throw new Error('droits refusés');
      renameSync(de, vers);
    };
    const r = lancer([...communes, '--sortie', s, '--complet', 'premiere', '--amorcage'], { renommer });
    expect([r.code, r.err]).toEqual([1, `écriture dans ${s} impossible (droits refusés) ; provisoires effacés ; déjà écrits : export.gz`]);
    expect(readdirSync(s)).toEqual(['export.gz']);
  });

  it('une écriture qui échoue au deuxième fichier : aucun fichier final, puisque tout s’écrit avant le premier renommage', () => {
    const { racine, communes } = surDisque();
    const s = join(racine, 's');
    let n = 0;
    const ecrireFichier = (p: string, contenu: Buffer | string): void => {
      n += 1;
      if (n === 2) throw new Error('disque plein');
      writeFileSync(p, contenu);
    };
    const r = lancer([...communes, '--sortie', s, '--complet', 'premiere', '--amorcage'], { ecrireFichier });
    expect([r.code, r.err]).toEqual([1, `écriture dans ${s} impossible (disque plein) ; provisoires effacés ; aucun fichier final écrit`]);
    expect(readdirSync(s)).toEqual([]);
  });

  it('une exception inattendue remonte, jamais un code 0 (F4)', () => {
    const { racine, communes } = surDisque();
    expect(() => lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage'], { rejouer: () => { throw new TypeError('défaut'); } })).toThrow('défaut');
  });

  it('F8 : six bloquants pour un seul fichier d’œuvre se comptent six, et se listent tous', () => {
    const { racine, communes } = surDisque({ items: [item('a', { year: 'deux mille', creator: 5 }), item('b')] });
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage']);
    const lignes = r.err.split('\n');
    expect([lignes[0], lignes.length]).toEqual(['6 bloquant(s) : rien n\'est écrit', 7]);
    expect(lignes.slice(5)).toEqual([expect.stringMatching(/^ {2}✗ type-champ oeuvres a creator — /), expect.stringMatching(/^ {2}✗ type-champ oeuvres a year — /)]);
  });
});

describe('PR03-D13 et M10 : les plafonds portent sur l’envoi, pas sur l’export', () => {
  it('un envoi au-delà de quatre fois --mesure : code 1, rien d’écrit ; un export au-delà de deux fois : code 0 et refaireLaMesure', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const trop = lancer([...communes, '--sortie', join(racine, 'a'), '--complet', 'premiere', '--amorcage', '--mesure', '10,20']);
    expect(trop.code).toBe(1);
    expect(trop.err).toMatch(/✗ PLAF — octets décompressés : \d+, au-delà de la limite 80 \(plafond 33554432, quatre fois --mesure\)/);
    expect(existsSync(join(racine, 'a'))).toBe(false);
    const r = lancer([...communes, '--sortie', join(racine, 'b'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--mesure', '100,500', '--json']);
    expect(r.code, r.err).toBe(0);
    const rapport = lireJson(join(racine, 'b', 'rapport.json'));
    expect(rapport).toMatchObject({ refaireLaMesure: true, limites: { compresse: 400, decompresse: 2000 }, mesure: { compresse: 100, decompresse: 500 } });
    expect(JSON.parse(r.out)).toMatchObject({ mode: 'lot', refaireLaMesure: true });
  });

  it('M10 : un petit lot passe alors que l’export dépasse quatre fois --mesure ; l’export est seulement rapporté', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const t = lireExport(readFileSync(depart)).tailles as { brut: number; compresse: number };
    const mesure = `${Math.floor((t.compresse - 1) / 4)},${Math.floor((t.brut - 1) / 4)}`;
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--mesure', mesure]);
    expect(r.code, r.err).toBe(0);
    const rapport = lireJson(join(racine, 's', 'rapport.json')) as { tailles: { export: { brut: number }; envoi: { brut: number } }; limites: { decompresse: number } };
    expect(rapport.tailles.export.brut).toBeGreaterThan(rapport.limites.decompresse);
    expect(rapport.tailles.envoi.brut).toBeLessThanOrEqual(rapport.limites.decompresse);
  });
});

describe('--verifier-seulement (PR03-D14)', () => {
  it('une copie valide : 0 ; un octet changé, ou une empreinte attendue fausse : 1 ; rien n’est écrit, nulle part', () => {
    const { racine, contenu, communes } = surDisque();
    const exp = premiere(racine, communes);
    const etat = etatPublie(racine);
    const vraie = lireExport(readFileSync(exp)).empreinte as string;
    const avant = [arbre(racine), arbre(contenu)];
    const ok = lancer([...communes, '--verifier-seulement', '--etat', etat, '--export', exp, '--attendu', vraie]);
    expect([ok.code, ok.out]).toEqual([0, `catalogue reconstruit : empreinte ${vraie}\nexport relu : SHA-256 ${vraie}\négale à l’attendue ${vraie}`]);
    expect(lancer([...communes, '--verifier-seulement', '--etat', etat, '--attendu', '1'.repeat(64)]).err).toContain(`✗ attendu — l’empreinte du catalogue est ${vraie}, et non ${'1'.repeat(64)}`);
    const abime = Buffer.from(readFileSync(exp));
    abime[abime.length - 5] ^= 0xff;
    const casse = fichier(racine, 'abime.gz', abime);
    const avantCasse = arbre(racine);
    expect(lancer([...communes, '--verifier-seulement', '--etat', etat, '--export', casse]).code).toBe(1);
    expect([arbre(racine), arbre(contenu)]).toEqual([avantCasse, avant[1]]);
    expect(avantCasse).toEqual({ ...avant[0], 'abime.gz': sha(casse) });
    expect(readdirSync(process.cwd()).filter((n) => /rapport|export\.gz|\.provisoire$/.test(n))).toEqual([]);
  });

  it('sans --attendu, le message le dit ; --json rend le rapport', () => {
    const { racine, communes } = surDisque();
    const r = lancer([...communes, '--verifier-seulement', '--etat', etatPublie(racine), '--json']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ mode: 'verifier', empreinteCatalogue: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(lancer([...communes, '--verifier-seulement', '--etat', etatPublie(racine)]).out.split('\n')[1]).toBe('aucune empreinte attendue donnée');
  });
});

describe('déterminisme de l’outil', () => {
  it('deux lancements : export.gz, lot.json et lot.lotSha256 identiques octet pour octet, rapport.json hors des durées', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const suite = surDisque(avecE3());
    const etat = etatPublie(racine, [E3]);
    for (const n of ['a', 'b']) expect(lancer([...suite.communes, '--sortie', join(racine, n), '--depuis', depart, '--numero', '1', '--etat', etat]).code).toBe(0);
    for (const f of ['export.gz', 'lot.json', 'lot.lotSha256']) expect(sha(join(racine, 'b', f))).toBe(sha(join(racine, 'a', f)));
    const sansDurees = (n: string) => ({ ...lireJson(join(racine, n, 'rapport.json')), durees: undefined });
    expect(sansDurees('b')).toEqual(sansDurees('a'));
    expect(Object.keys(lireJson(join(racine, 'a', 'rapport.json')).durees as object)).toEqual(['rejeu', 'entrees', 'catalogue', 'depart', 'calcul', 'export', 'total']);
  });
});
