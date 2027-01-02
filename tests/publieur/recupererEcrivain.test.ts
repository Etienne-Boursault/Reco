/**
 * RECUP-E (PR-07v-6b, 22/11 ; le journal du plan, § 26.1.3) : les cas de la récupération rejoués avec le vrai écrivain
 * des données de travail (`ecrivainPython`, sur `tools/importer_publication.py`, lancé par un vrai Python), sur un vrai
 * corpus écrit sur le disque (`surDisque`), lu par la vraie vue (`vueDuCorpus`) ; C est au n° 41, son export la
 * projection de ce corpus. E1 (RECUP-1, IMP-P1, le lien de RECUP-8), E2 (RECUP-2, V2-02), E7 (RECUP-7), E15 (RECUP-15),
 * EV (les vignettes, D231), EK (K8 avec l'étape 5 réelle), et l'attente sur le verrou de la chaîne (D226, RE2).
 *
 * Choix qui peuvent surprendre :
 * - PR07v-D230 (à accepter par le coordinateur) : l'écrivain est lancé par `ecrivainIsole.py`, qui pose le verrou de la
 *   chaîne dans un dossier temporaire, par l'option `lancer` d'`ecrivainPython` (les vrais arguments, le vrai `cwd`) :
 *   aucun test ne touche au verrou ni aux données réelles du poste ;
 * - les attendus sont écrits à la main (F6) : l'arrivée `A` est C modifiée ici, et la projection après l'import se
 *   compare à `A` et à son empreinte (IMP-P1) ;
 * - chaque cas lance un ou deux vrais Python : la borne de vitest est large (une durée de garde, pas un délai, F15).
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commandePython } from '../../src/publieur/ecrivainPython.ts';
import { signalementsQuiChangent } from '../../src/publieur/vueSignalements.ts';
import { complet, lot, lotBrut, point } from '../bdd/aidesAppliquer.ts';
import { corpusFixture, E1, E2, idYoutube, item, mention, nettoyerDossiers, PNG, reco, SHA_PNG, SOURCE } from '../catalog/catalogueFixture.ts';
import { arbre } from '../catalog/constructeurOutil.ts';
import { citationL, oeuvreL } from '../catalog/lignesFixture.ts';
import { enLigne } from './aidesRecuperer.ts';
import { banc, blocages, depuis, ENV, LIEN, lancer, POSTE, resultats } from './aidesEcrivainReel.ts';
import type { Banc } from './aidesEcrivainReel.ts';
import { CLE_VENUS } from './siteDeTest.ts';

afterAll(nettoyerDossiers);
const VENUS = { approbation: { methode: 'ui' } };

describe('RECUP-E : la récupération avec le vrai écrivain (D230)', { timeout: 60_000 }, () => {
  it('E1 (RECUP-1, IMP-P1, RECUP-8) : un lot du poste qui change le titre d’une œuvre et d’un épisode et retire un lien : importée, contrôle passé ; la projection redonne l’arrivée et son empreinte', async () => {
    const b = banc();
    const A = depuis(b.C, (x) => {
      x.oeuvres[0].title = 'Œuvre a, du poste';
      x.episodes[0].title = 'Épisode 1, du poste';
      x.liens = [];
    });
    const { r, vues } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
    expect([r.fait, resultats(b.d), blocages(b.d), vues]).toEqual([true, ['41 applique', '42 applique importee'], [], ['import : recuperer : contrôle final passé : 1 publication importée (n° 42)']]);
    expect(b.textes).toEqual(['publication n° 42 : 2 champs écrits, 0 entité créée, 1 lien retiré, 0 épisode marqué']);
    expect(b.W()).toEqual(A);
    expect(point(42, b.W()).empreinte).toBe(point(42, A).empreinte);
  });

  it('E2 (RECUP-2, V2-02) : venus a changé un autre champ de la même œuvre : importée, les deux changements dans les données', async () => {
    const b = banc();
    const fiche = join(b.c.contenu, 'items', SOURCE, 'a.json');
    writeFileSync(fiche, JSON.stringify({ ...JSON.parse(readFileSync(fiche, 'utf8')), types: ['livre'] }));
    const venus = b.W();
    expect(venus.oeuvres[0]).not.toEqual(b.C.oeuvres[0]); // le changement de venus se voit dans la projection
    const A = depuis(b.C, (x) => {
      x.oeuvres[0].title = 'Œuvre a, du poste';
    });
    const { r } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
    expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique', '42 applique importee'], []]);
    expect(b.W()).toEqual(depuis(venus, (x) => {
      x.oeuvres[0].title = 'Œuvre a, du poste';
    }));
    expect(JSON.parse(readFileSync(fiche, 'utf8'))).toMatchObject({ title: 'Œuvre a, du poste', types: ['livre'] });
  });

  it('E7 (RECUP-7) : un arrêt après l’étape 3, puis la reprise : l’écrivain rejoué n’écrit rien, les données restent identiques à l’octet, importée', async () => {
    const b = banc();
    const A = depuis(b.C, (x) => {
      x.oeuvres[0].title = 'Œuvre a, du poste';
      x.liens = [];
    });
    const ligne = enLigne(lot(b.C, A, point(41, b.C), [], POSTE));
    await expect(lancer(b, [ligne], (etape) => {
      if (etape === 'champs') throw new Error('coupé après champs');
    })).rejects.toThrow('coupé après champs');
    const ecrites = arbre(b.c.contenu);
    expect(resultats(b.d)).toEqual(['41 applique']);
    const { r } = await lancer(b, [ligne]);
    expect(b.textes).toEqual(['publication n° 42 : 1 champ écrit, 0 entité créée, 1 lien retiré, 0 épisode marqué', 'publication n° 42 : rien à écrire, 2 déjà faits']);
    expect([r.fait, arbre(b.c.contenu), resultats(b.d), blocages(b.d)]).toEqual([true, ecrites, ['41 applique', '42 applique importee'], []]);
    expect(b.W()).toEqual(A);
  });

  it('E15 (RECUP-15, DV-07v-3 A) : une citation absente des données est créée depuis sa ligne publique, nommée « à compléter » ; la projection redonne l’arrivée', async () => {
    const b = banc();
    const A = depuis(b.C, (x) => {
      x.citations.unshift(citationL('ubm-0009', 'b', E2));
    });
    const { r, vues } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
    expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique', '42 applique importee'], []]);
    expect(vues).toEqual(['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; créées depuis leur ligne publique, à compléter dans l’atelier (DV-07v-3 A) : citations ubm-0009']);
    expect(b.W()).toEqual(A);
    expect(point(42, b.W()).empreinte).toBe(point(42, A).empreinte);
  });

  it('EV (D231) : une publication qui ajoute une vignette à un épisode : l’écrivain ne copie pas le fichier, le contrôle final le voit : BLOQUE-RECUPERATION, le fichier nommé ; le remède fait, le contrôle suivant passe', async () => {
    const b = banc();
    const A = depuis(b.C, (x) => {
      x.episodes[0].vignettes = { ...(x.episodes[0].vignettes as object), hq: { nom: `yt-${idYoutube(E1)}-hq.jpg`, sha256: SHA_PNG } };
    });
    const ligne = enLigne(lot(b.C, A, point(41, b.C), [], POSTE));
    const { r, vues } = await lancer(b, [ligne]);
    expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique', '42 applique importee'], ['BLOQUE-RECUPERATION', 'RECUPERATION-EN-ATTENTE']]);
    expect(b.textes).toEqual(['publication n° 42 : rien à écrire, 0 déjà fait']);
    expect(vues[0]).toContain(`en défaut : episodes ${E1} : vignettes (l’écrivain ne copie pas les fichiers des vignettes, D231 : copier depuis le poste, dans le dossier des vignettes de venus, yt-${idYoutube(E1)}-hq.jpg) : BLOQUE-RECUPERATION posé`);
    expect(b.W()).toEqual(b.C);
    // Le remède : le fichier copié, BLOQUE-RECUPERATION levé, recuperer relancé.
    writeFileSync(join(b.c.communes[5], `yt-${idYoutube(E1)}-hq.jpg`), PNG);
    rmSync(join(b.d, 'BLOQUE-RECUPERATION'));
    const suite = await lancer(b, [ligne]);
    expect([suite.r.fait, blocages(b.d), suite.vues]).toEqual([true, [], ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé']]);
    expect(b.W()).toEqual(A);
  });

  describe('EK : K8 avec l’étape 5 réelle, une publication de venus qui émet un identifiant', () => {
    const lotZ = (b: Banc) => {
      const A = depuis(b.C, (x) => {
        x.oeuvres.push(oeuvreL('z'));
        x.citations.unshift(citationL('ubm-0009', 'z', E2));
      });
      return { A, ligne: enLigne(lotBrut(b.C, A, point(41, b.C), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS)) };
    };

    it('le registre de départ (source « un », la forme `en_json`) : l’étape 5 le réécrit, K8 passe (état et clés), importée', async () => {
      const b = banc();
      writeFileSync(b.travail.registre, '{"schemaVersion":1,"source":"un","ids":{"a":{"etat":"vivant","cles":[["wikidata","Q1"]]}},"jusqua":0}\n');
      const { A, ligne } = lotZ(b);
      const { r } = await lancer(b, [ligne]);
      expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique', '42 applique importee'], ['BLOQUE-APRES-RESTAURATION']]);
      expect(b.textes).toEqual(['publication n° 42 : 0 champ écrit, 2 entités créées, 0 lien retiré, 0 épisode marqué', 'publication n° 42 : 1 événement d’identifiant rejoué, 0 déjà fait']);
      expect(JSON.parse(readFileSync(b.travail.registre, 'utf8')).ids).toEqual({ a: { etat: 'vivant', cles: [['wikidata', 'Q1']] }, z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } });
      expect(b.W()).toEqual(A);
    });

    it('T1-1 : une clé de l’identifiant émis est déjà celle d’un autre identifiant vivant : l’écrivain refuse avant d’écrire (le registre inchangé), BLOQUE-RECUPERATION, pas « importée »', async () => {
      const b = banc();
      const depart = '{"schemaVersion":1,"source":"un","ids":{"y":{"etat":"vivant","cles":[["wikidata","Q5"]]}},"jusqua":0}\n';
      writeFileSync(b.travail.registre, depart);
      const { r, vues } = await lancer(b, [lotZ(b).ligne]);
      expect([r.fait, resultats(b.d), blocages(b.d), readFileSync(b.travail.registre, 'utf8')]).toEqual([true, ['41 applique'], ['BLOQUE-RECUPERATION'], depart]);
      expect(vues[0]).toContain('emettre z : la clé « wikidata » est déjà celle de y (P-03)');
    });

    it('sans registre : l’écrivain refuse (« registre absent ») : BLOQUE-RECUPERATION (RE6), pas « importée »', async () => {
      const b = banc();
      const { r, vues } = await lancer(b, [lotZ(b).ligne]);
      expect([r.fait, resultats(b.d), blocages(b.d)]).toEqual([true, ['41 applique'], ['BLOQUE-RECUPERATION']]);
      expect(vues[0]).toMatch(/la publication n° 42 \(J4 bis, .*\) : .*registre.*absent.* : BLOQUE-RECUPERATION posé/);
    });
  });

  // SIG-D8 (PR-SIGNALEMENTS § 4.4) : une publication signalée, venus revenu à une sauvegarde plus ancienne (données et
  // liste). Personnes inventées. Une autre entrée reste toujours dans la liste : vide, elle serait refusée.
  describe('les ⚠️ à la récupération', () => {
    const F = (situation: string) => ({ situation, source: 'https://exemple.fr/s', severity: 'accusation' });
    const liste = (situation?: string): string => JSON.stringify({
      flags: [{ names: ['Autre Inventée'], ...F('x') }, ...(situation === undefined ? [] : [{ names: ['Camille Factice'], ...F(situation) }])],
    });
    const fichierListe = (b: Banc): string => b.c.communes[b.c.communes.length - 1];
    const SIGNALEE = item('a', { creator: 'Camille Factice', links: [LIEN] });
    const signaler = (o: Record<string, unknown>, situation?: string): void => {
      if (situation === undefined) delete o.creatorFlag;
      else o.creatorFlag = F(situation);
    };
    const lotSuivant = (publiee: Banc['C'], b: Banc): string[] => signalementsQuiChangent(publiee, b.W()).map((s) => `${s.id} ${s.etat}`);

    it.each<[string, string, string | undefined, string | undefined, string | undefined, string[]]>([
      ['posé', 'identique', undefined, 'v1', 'v1', []],
      ['posé', 'plus ancienne', undefined, 'v1', undefined, ['a retire']],
      ['posé', 'plus récente', undefined, 'v1', 'v2', ['a change']],
      ['changé', 'identique', 'v0', 'v1', 'v1', []],
      ['changé', 'plus ancienne', 'v0', 'v1', 'v0', ['a change']],
      ['changé', 'plus récente', 'v0', 'v1', 'v2', ['a change']],
      ['changé', 'sans l’entrée', 'v0', 'v1', undefined, ['a retire']],
      ['retiré', 'identique', 'v1', undefined, undefined, []],
      ['retiré', 'plus ancienne', 'v1', undefined, 'v1', ['a pose']],
      ['retiré', 'plus récente, l’entrée revenue', 'v1', undefined, 'v2', ['a pose']],
    ])('⚠️ %s seul, liste de venus %s : rien à importer, importée ; le lot suivant montre ce que dit la liste', async (_publie, _venus, avant, apres, locale, attendu) => {
      const b = banc({ items: [SIGNALEE, item('b')] }, liste(avant));
      expect(b.C.oeuvres[0].creatorFlag).toEqual(avant === undefined ? undefined : F(avant));
      const A = depuis(b.C, (x) => signaler(x.oeuvres[0], apres));
      writeFileSync(fichierListe(b), liste(locale));
      const donnees = arbre(b.c.contenu);
      const { r, vues } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
      expect([r.fait, resultats(b.d), blocages(b.d), b.textes, arbre(b.c.contenu)]).toEqual([true, ['41 applique', '42 applique importee'], [], [], donnees]);
      expect(vues).toEqual(['import : recuperer : contrôle final passé : 1 publication importée (n° 42)']);
      expect(lotSuivant(A, b)).toEqual(attendu);
    });

    it('une œuvre signalée que la sauvegarde n’a plus : pas recréée pour un ⚠️ ; le lot suivant la retire, ⚠️ compris', async () => {
      const c = corpusFixture();
      const b = banc({
        items: [item('a'), item('b'), item('z', { creator: 'Camille Factice' })],
        recos: [...c.recos.map((e) => e.donnees as Record<string, unknown>), reco('ubm-9', 'Œuvre z', E2)],
        mentions: [...c.mentions.map((e) => e.donnees as Record<string, unknown>), mention('ubm-9', 'z', E2)],
      }, liste());
      const A = depuis(b.C, (x) => signaler(x.oeuvres[2], 'v1'));
      for (const f of [['items', 'z'], ['recos', 'ubm-9'], ['mentions', 'ubm-9']]) rmSync(join(b.c.contenu, f[0], SOURCE, `${f[1]}.json`));
      writeFileSync(fichierListe(b), liste('v1'));
      const donnees = arbre(b.c.contenu);
      const { r } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
      expect([r.fait, resultats(b.d), blocages(b.d), b.textes, arbre(b.c.contenu)]).toEqual([true, ['41 applique', '42 applique importee'], [], [], donnees]);
      expect(lotSuivant(A, b)).toEqual(['z retire']);
    });

    it('avec un autre champ et une œuvre neuve signalée : écrits sans le ⚠️ ; coupée puis reprise, elle ne s’arrête pas', async () => {
      const b = banc({ items: [SIGNALEE, item('b')] }, liste());
      const A = depuis(b.C, (x) => {
        x.oeuvres[0].title = 'Œuvre a, du poste';
        signaler(x.oeuvres[0], 'v1');
        x.oeuvres.push(oeuvreL('z', { creator: 'Camille Factice', creatorFlag: F('v1') }));
        x.citations.unshift(citationL('ubm-0009', 'z', E2));
      });
      writeFileSync(fichierListe(b), liste('v1'));
      const ligne = enLigne(lot(b.C, A, point(41, b.C), [], POSTE));
      await expect(lancer(b, [ligne], (etape) => {
        if (etape === 'champs') throw new Error('coupé après champs');
      })).rejects.toThrow('coupé après champs');
      const ecrites = arbre(b.c.contenu);
      const { r } = await lancer(b, [ligne]);
      expect(b.textes).toEqual(['publication n° 42 : 1 champ écrit, 2 entités créées, 0 lien retiré, 0 épisode marqué', 'publication n° 42 : rien à écrire, 3 déjà faits']);
      expect([r.fait, resultats(b.d), blocages(b.d), arbre(b.c.contenu)]).toEqual([true, ['41 applique', '42 applique importee'], [], ecrites]);
      for (const id of ['a', 'z']) expect(readFileSync(join(b.c.contenu, 'items', SOURCE, `${id}.json`), 'utf8')).not.toContain('creatorFlag');
      expect(b.W()).toEqual(A);
      writeFileSync(fichierListe(b), liste());
      expect(lotSuivant(A, b)).toEqual(['a retire', 'z retire']);
    });

    it.each(['un lot', 'un retour'])('F17 : la liste de venus fausse devant %s : arrêt qui nomme le fichier, ni plan ni écriture', async (quoi) => {
      const b = banc({ items: [SIGNALEE, item('b')] }, liste());
      const A = depuis(b.C, (x) => {
        x.oeuvres[0].title = 'Œuvre a, du poste';
      });
      writeFileSync(fichierListe(b), '{ abîmé');
      const donnees = arbre(b.c.contenu);
      const corps = quoi === 'un lot' ? lot(b.C, A, point(41, b.C), [], POSTE) : complet(A, 'retour', point(41, b.C), 42, POSTE);
      await expect(lancer(b, [enLigne(corps)])).rejects.toThrow(/creator-flags\.json fichier absent ou illisible/);
      expect([arbre(b.c.contenu), resultats(b.d), blocages(b.d), existsSync(join(b.d, 'imports', '42.json'))]).toEqual([donnees, ['41 applique'], [], false]);
    });
  });

  it('D230, RE2 : la page de validation tient le verrou de la chaîne (celui du banc) : l’écrivain rend 4, la récupération attend, rien n’est posé', async () => {
    const b = banc();
    const tient = spawn(commandePython(ENV), ['-c', 'import sys, filelock; l = filelock.FileLock(sys.argv[1]); l.acquire(); print("pris", flush=True); sys.stdin.read()', join(b.verrou, '.review_server.lock')], { env: ENV });
    try {
      await new Promise((ok, ko) => (tient.stdout.once('data', ok), tient.once('error', ko), tient.once('exit', ko)));
      const A = depuis(b.C, (x) => {
        x.oeuvres[0].title = 'Œuvre a, du poste';
      });
      const avant = arbre(b.c.contenu);
      const { r } = await lancer(b, [enLigne(lot(b.C, A, point(41, b.C), [], POSTE))]);
      expect([r.fait, resultats(b.d), blocages(b.d), arbre(b.c.contenu)]).toEqual([true, ['41 applique'], [], avant]);
      expect(r.texte).toMatch(/la publication n° 42 \(J3, du poste ; un lot\) attend : Le review_server tourne actuellement.* ; rien n’est posé/);
    } finally {
      tient.stdin.end();
      await new Promise((ok) => (tient.exitCode === null ? tient.once('exit', ok) : ok(undefined)));
    }
  });
});
