/**
 * `preparer` d'un lot, contre le site de test (plan PR-07v § 4.3.3, § 7.4 et § 18.0, table PR-0 à
 * PR-9 ; `03` § 4.3 et § 5 ; PR07v-D12, D41, D106, D110) : PREP-1 (les octets du constructeur lancé à
 * la main sur les mêmes entrées, `--sortie` vide, `--mesure`), PREP-2 (le site pas à C), PREP-3 (le
 * même dossier deux fois, puis le double clic de bout en bout), PREP-4 (les bloquants rendus par
 * `rapporter`), la `premiere` (PR-4), et les contrôles F17 : un envoi en cours, un blocage, un
 * dossier du même nom d'un autre export. Revue 1 de 07v-3b (plan § 18.8) : le résumé du dossier gardé
 * (R-6), les codes 2 et 3 du constructeur (R-5), `deja-publies.json` intact (R-16), un refus en JSON
 * pour un dossier d'une autre préparation ou sans export (R-4, R-7), la ligne d'une mesure mal formée
 * (R-13). Le corpus est celui du constructeur (`aidesPreparer.ts`), sa première publication en ligne
 * au n° 41. PR10-D17 (24/11/2026) : PREP-MAG, le magasin des vignettes rempli par une préparation. Sauté sans base.
 * P-8 (PR-MENAGE-IMPORT, 25/11/2026) : une lecture du dossier des vignettes en `EIO` (l'espion de `node:fs`) arrête la
 * préparation en nommant ce dossier, avant que `preparation.json` s'écrive.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { empreinte, EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { approuver } from '../../src/publieur/approbations.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { DossierVignettesIllisible } from '../../src/publieur/magasinVignettes.ts';
import { preparer } from '../../src/publieur/preparer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { corpusFixture, dossierTemporaire, E1, E2, episode, mention } from '../catalog/catalogueFixture.ts';
import { E3, lancer } from '../catalog/constructeurOutil.ts';
import { refus } from './aidesEnvoi.ts';
import { avecMesure, bancPreparer } from './aidesPreparer.ts';
import type { BancPreparer } from './aidesPreparer.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

/** L'espion : `panne`, le chemin dont `readFileSync` lève `EIO` (P-8). */
const espion = vi.hoisted(() => ({ panne: '' }));
vi.mock('node:fs', async (importOriginal) => {
  const vrai = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((...a: Parameters<typeof vrai.readFileSync>) => {
    if (espion.panne !== '' && String(a[0]) === espion.panne) throw Object.assign(new Error('EIO: panne simulée, read'), { code: 'EIO' });
    return vrai.readFileSync(...a);
  }) as typeof vrai.readFileSync;
  const fs = { ...vrai, readFileSync };
  return { ...fs, default: fs };
});

type Json = Record<string, unknown>;
const MESURE = { compresse: 335_389, decompresse: 1_680_962 };

describe.runIf(BASE)('preparer un lot, contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let p: BancPreparer;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    p = await bancPreparer(site);
  });

  const preparations = (): string[] => (existsSync(join(p.b.dossier, 'preparations')) ? readdirSync(join(p.b.dossier, 'preparations')).sort() : []);
  const resume = (texte: string): Json => JSON.parse(texte) as Json;
  const ctxA = () => ({ dossier: p.b.dossier, actif: true, source: 'un', horloge: () => site.horloge.maintenant(), nouvelId: () => p.b.ctx().client.nouvelId() });

  it('PREP-1 : le lot a les octets du constructeur lancé à la main sur les mêmes entrées ; --sortie, le sous-dossier vide construit/ ; --mesure <c>,<d> d’etat.limites.mesure', async () => {
    const r = await preparer(p.ctx({ garde: avecMesure(MESURE) }), 'lot');
    expect(r.fait, r.texte).toBe(true);
    const nom = resume(r.texte).preparation as string;
    const dir = dossierTemporaire();
    writeFileSync(join(dir, 'etat.json'), `{"dejaPublies":["${E1}","${E2}"],"finalises":["${E1}","${E2}","${E3}"],"retires":[]}\n`);
    writeFileSync(join(dir, 'evenements.json'), '[]');
    const a = lancer(['--contenu', p.contenu, '--source', 'un', ...p.communes, '--sortie', join(dir, 'sortie'), '--depuis', join(p.b.dossier, 'exports', '41.export.gz'),
      '--numero', '41', '--etat', join(dir, 'etat.json'), '--evenements', join(dir, 'evenements.json'), '--empreinte-depart', empreinte(p.l41), '--mesure', '335389,1680962']);
    expect(a.code, a.err).toBe(0);
    const construit = join(p.b.dossier, 'preparations', nom, 'construit');
    for (const f of ['lot.json', 'lot.lotSha256', 'export.gz']) expect(readFileSync(join(construit, f)), f).toEqual(readFileSync(join(dir, 'sortie', f)));
    expect((JSON.parse(readFileSync(join(construit, 'rapport.json'), 'utf8')) as Json).mesure).toEqual(MESURE);
    // D41 : le rapport rendu par `rapporter`, dans le résumé.
    expect((resume(r.texte).rapport as Json).mesure).toEqual(MESURE);
    expect(readdirSync(join(p.b.dossier, 'preparations', nom)).sort()).toEqual(['construit', 'etat.json', 'evenements.json', 'preparation.json']);
    expect(readFileSync(join(p.b.dossier, 'preparations', nom, 'etat.json'))).toEqual(readFileSync(join(dir, 'etat.json')));
    expect(resume(r.texte)).toMatchObject({ type: 'lot', motif: 'publication', depart: { numero: 41 }, arrivee: { numero: 42 }, evenements: [], caduques: [], reapparitions: [] });
  });

  it('PREP-1 : une mesure nulle ou mal formée : pas de --mesure (le rapport n’en porte pas) ; mal formée, une ligne au journal (R-13)', async () => {
    for (const [g, ligne] of [[avecMesure(null), []], [avecMesure(MESURE, true), ['[publieur] etat.limites.mesure mal formée : préparé sans --mesure, aux plafonds par défaut']]] as const) {
      // Chaque fois un dossier neuf : une préparation de même nom rendrait le rapport du dossier gardé (R-6).
      rmSync(join(p.b.dossier, 'preparations'), { recursive: true, force: true });
      p.journal.length = 0;
      const r = await preparer(p.ctx({ garde: g }), 'lot');
      expect('mesure' in (resume(r.texte).rapport as Json)).toBe(false);
      expect(p.journal.filter((l) => l.includes('mesure'))).toEqual(ligne);
    }
  });

  it('D111 : une ligne caduque et celle qu’elle nomme : le lot ne la porte pas ; preparation.json garde son rang, le résumé la nomme', async () => {
    const le = '2026-11-17T12:00:00.000Z';
    writeFileSync(join(p.b.dossier, 'evenements-episodes.jsonl'), `{"guid":"ep-1","le":"${le}","type":"retablirEpisode"}
`
      + `{"guid":"ep-1","le":"${le}","motif":"rendu sans objet par le retour n° 43","rang":0,"renouvele":43,"type":"caduque"}
`);
    const s = resume((await preparer(p.ctx(), 'lot')).texte);
    expect([s.evenements, s.caduques]).toEqual([[], ['rétablissement de ep-1 sans objet depuis le retour n° 43']]);
    const prep = JSON.parse(readFileSync(join(p.b.dossier, 'preparations', s.preparation as string, 'preparation.json'), 'utf8')) as Json;
    expect([prep.caduques, prep.rangs]).toEqual([[0], { episodes: 2, identifiants: 0 }]);
  });

  it('PREP-2 : le site n’est pas à C (une publication du poste, n° 42) : rien n’est préparé, la commande dit pourquoi', async () => {
    await site.restaurer(p.l41, 42);
    const r = await preparer(p.ctx(), 'lot');
    expect([r.fait, resume(r.texte).refus]).toEqual([false, 'le site est au n° 42, pas à la publication confirmée n° 41 (la vérification décide) : rien n’est préparé']);
    expect(preparations()).toEqual([]);
  });

  it('PREP-2 : etat sans réponse utile, une base en retard ou des publications refusées : rien n’est préparé', async () => {
    const r = await preparer(p.ctx({ garde: (a) => (a === 'etat' ? refus(503, { erreur: 'base' }) : undefined) }), 'lot');
    expect([r.fait, resume(r.texte).refus]).toEqual([false, 'etat sans réponse utile (reessayer base) : rien n’est préparé']);
    for (const [champ, texte] of [['baseEnRetard', 'la base du site est en retard'], ['publicationsPermises', 'le site refuse les publications']] as const) {
      const garde = async (a: string, suivant: () => Promise<Response>) => {
        if (a !== 'etat') return undefined;
        const corps = (await (await suivant()).json()) as Json;
        return new Response(JSON.stringify({ ...corps, [champ]: champ === 'baseEnRetard' }), { status: 200 });
      };
      expect(resume((await preparer(p.ctx({ garde }), 'lot')).texte).refus, champ).toBe(`${texte} (la vérification décide) : rien n’est préparé`);
    }
    await site.vider();
    expect(resume((await preparer(p.ctx(), 'lot')).texte).refus).toBe('la base du site est en erreur (sans-ligne-d-etat) (la vérification décide) : rien n’est préparé');
    expect(preparations()).toEqual([]);
  });

  it('PREP-3 : deux préparations identiques : le même dossier, même si rapport.json diffère ; approuver deux fois : la même approbation (le double clic de bout en bout)', async () => {
    const r1 = resume((await preparer(p.ctx(), 'lot')).texte);
    const rapport = join(p.b.dossier, 'preparations', r1.preparation as string, 'construit', 'rapport.json');
    writeFileSync(rapport, readFileSync(rapport, 'utf8').replace('"durees": {', '"durees": { "autre": 999999,'));
    const r2 = resume((await preparer(p.ctx(), 'lot')).texte);
    expect(r2.preparation).toBe(r1.preparation);
    expect(preparations()).toEqual([r1.preparation]);
    // R-6 (revue 1 de 07v-3b) : le résumé rendu est celui du dossier gardé, son rapport.json compris.
    expect(((r2.rapport as Json).durees as Json).autre).toBe(999999);
    const a1 = approuver(ctxA(), r1.preparation as string, 'ui', 'Le lot de la 42.');
    const a2 = approuver(ctxA(), r2.preparation as string, 'ui', 'Le lot de la 42.');
    expect(a2).toEqual(a1);
    expect((await publier(p.b.ctx(), a1.approbationId)).texte).toBe('publication n° 42 confirmée');
  });

  it('PREP-4 : un bloquant du constructeur (une sortie d’épisode sans retrait) : les bloquants en JSON, par rapporter ; aucune préparation, aucun provisoire', async () => {
    const c = corpusFixture();
    p = await bancPreparer(site, {
      episodes: [episode(E1)], recos: c.recos.map((e) => e.donnees as Json).filter((x) => !String(x.id).endsWith('3')),
      mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1)],
    });
    const r = await preparer(p.ctx(), 'lot');
    const s = resume(r.texte);
    const bloquants = s.bloquants as Json[];
    expect([r.fait, s.refus]).toEqual([false, `le constructeur refuse (code 1) : ${bloquants.length} bloquant(s) : rien n’est préparé`]);
    expect(bloquants.map((b) => [b.regle, b.cle])).toContainEqual(['episode-sorti-sans-retrait', E2]);
    expect(preparations()).toEqual([]);
    // Sans rapport (une faute d'usage, code 2) : le refus le dit ; son message est au journal d'erreurs.
    const sans = await preparer({ ...p.ctx(), communes: ['--inconnue'] }, 'lot');
    expect(resume(sans.texte).refus).toBe('le constructeur refuse (code 2), sans rapport : son message est au journal d’erreurs : rien n’est préparé');
    // R-5 (revue 1 de 07v-3b) : son code est gardé, 2 pour l'usage, 3 pour des vecteurs en écart.
    const ecart = await preparer(p.ctx({ constructeur: { rejouer: () => ['un écart'] } }), 'lot');
    expect([sans.code, ecart.code, resume(ecart.texte).refus]).toEqual([2, 3, 'le constructeur refuse (code 3), sans rapport : son message est au journal d’erreurs : rien n’est préparé']);
    expect(preparations()).toEqual([]);
  });

  it('PR-4 : une premiere avec C, un lot sans C : refus ; une premiere sur un site vide, sans C : préparée, au départ 0', async () => {
    expect(resume((await preparer(p.ctx(), 'premiere')).texte).refus).toBe('une premiere ne se prépare que sans publication confirmée (C : n° 41) : rien n’est préparé');
    writeFileSync(join(p.b.dossier, 'registre', 'publications.jsonl'), '');
    expect(resume((await preparer(p.ctx(), 'lot')).texte).refus).toBe('aucune publication confirmée : seule une premiere se prépare : rien n’est préparé');
    expect(resume((await preparer(p.ctx(), 'premiere')).texte).refus).toBe('le site n’est pas vide (la vérification décide) : rien n’est préparé');
    await site.vider();
    const r = await preparer(p.ctx(), 'premiere');
    expect([r.fait, resume(r.texte).depart, (resume(r.texte).arrivee as Json).numero]).toEqual([true, { numero: 0, empreinte: EMPREINTE_VIDE }, 1]);
  });

  it('PR-4 : un site neuf, dont le démarrage a posé la ligne d’état au n° 0 : la premiere se prépare, s’approuve et se publie au n° 1 (31/12/2026)', async () => {
    writeFileSync(join(p.b.dossier, 'registre', 'publications.jsonl'), '');
    await site.neuf();
    expect((await site.etatParLaRoute()).corps.base).toMatchObject({ statut: 'lue', numero: 0, empreinteEnregistree: EMPREINTE_VIDE, empreinteRecalculee: EMPREINTE_VIDE });
    const r = await preparer(p.ctx(), 'premiere');
    expect(r.fait, r.texte).toBe(true);
    expect([resume(r.texte).depart, (resume(r.texte).arrivee as Json).numero]).toEqual([{ numero: 0, empreinte: EMPREINTE_VIDE }, 1]);
    const a = approuver(ctxA(), resume(r.texte).preparation as string, 'ui', 'La première.');
    expect((await publier(p.b.ctx(), a.approbationId)).texte).toBe('publication n° 1 confirmée');
    expect((await site.etatParLaRoute()).corps.base).toMatchObject({ statut: 'lue', numero: 1 });
  });

  it.each([
    ['un autre numéro', { numero: 3 }],
    ['une empreinte enregistrée qui n’est pas celle du vide', { empreinteEnregistree: 'a'.repeat(64) }],
    ['des lignes dans la base (l’empreinte recalculée)', { empreinteRecalculee: 'a'.repeat(64) }],
  ])('PR-4 : sans C, une ligne d’état au n° 0 mais %s : le site n’est pas vide, rien n’est préparé', async (_nom, change) => {
    writeFileSync(join(p.b.dossier, 'registre', 'publications.jsonl'), '');
    await site.neuf();
    const garde = async (x: string, suivant: () => Promise<Response>) => {
      if (x !== 'etat') return undefined;
      const corps = (await (await suivant()).json()) as Json;
      return new Response(JSON.stringify({ ...corps, base: { ...(corps.base as Json), ...change } }), { status: 200 });
    };
    expect(resume((await preparer(p.ctx({ garde }), 'premiere')).texte).refus).toBe('le site n’est pas vide (la vérification décide) : rien n’est préparé');
    expect(preparations()).toEqual([]);
  });

  it('PR-4 : sans C, une base injoignable n’est pas une base vide : rien n’est préparé', async () => {
    writeFileSync(join(p.b.dossier, 'registre', 'publications.jsonl'), '');
    await site.neuf();
    const garde = async (x: string, suivant: () => Promise<Response>) => {
      if (x !== 'etat') return undefined;
      const corps = (await (await suivant()).json()) as Json;
      return new Response(JSON.stringify({ ...corps, base: { statut: 'erreur', motif: 'injoignable' } }), { status: 200 });
    };
    expect(resume((await preparer(p.ctx({ garde }), 'premiere')).texte).refus).toBe('le site n’est pas vide (la vérification décide) : rien n’est préparé');
    expect(preparations()).toEqual([]);
  });

  it('PR-4 : sans C, une base vidée au n° 0 sous la copie d’une publication passée : rien n’est préparé', async () => {
    writeFileSync(join(p.b.dossier, 'registre', 'publications.jsonl'), '');
    await site.vider();
    await site.redemarrer();
    expect(resume((await preparer(p.ctx(), 'premiere')).texte).refus).toBe('la base du site est en retard (la vérification décide) : rien n’est préparé');
    expect(preparations()).toEqual([]);
  });

  it('F17-P1 : un blocage, ou un envoi encore en cours après la reprise : rien n’est préparé, ni deja-publies.json écrit ; sous un blocage sans envoi en cours, etat n’est pas lu', async () => {
    const dejaPublies = join(p.b.dossier, 'deja-publies.json');
    writeFileSync(join(p.b.dossier, 'BLOQUE-APRES-RESTAURATION'), '');
    const lus: string[] = [];
    const r = await preparer(p.ctx({ garde: (x) => void lus.push(x) }), 'lot');
    expect([resume(r.texte).refus, lus, preparations(), existsSync(dejaPublies)]).toEqual(['sous BLOQUE-APRES-RESTAURATION : rien n’est préparé', [], [], false]);
    rmSync(join(p.b.dossier, 'BLOQUE-APRES-RESTAURATION'));
    const r1 = resume((await preparer(p.ctx(), 'lot')).texte);
    const a = approuver(ctxA(), r1.preparation as string, 'ui', 'r');
    const lent = (x: string) => (x === 'lot' ? refus(429, { erreur: 'rythme' }) : x === 'etat' ? refus(503, { erreur: 'base' }) : undefined);
    await publier(p.b.ctx({ garde: lent }), a.approbationId);
    // R-16 : retiré, il resterait absent si rien ne l'écrit (l'assemblage le reconstruirait).
    rmSync(dejaPublies);
    expect(resume((await preparer(p.ctx({ garde: lent }), 'lot')).texte).refus).toBe(`l’envoi ${a.envoiId} n’est pas terminé (D9) : rien n’est préparé`);
    expect([preparations(), existsSync(dejaPublies)]).toEqual([[r1.preparation], false]);
  });

  it('F17-P4 : un dossier du même nom, d’un autre export : refus en JSON qui le nomme (R-4) ; le dossier inchangé, le provisoire effacé', async () => {
    const r1 = resume((await preparer(p.ctx(), 'lot')).texte);
    const gz = join(p.b.dossier, 'preparations', r1.preparation as string, 'construit', 'export.gz');
    writeFileSync(gz, 'autre');
    const r = await preparer(p.ctx(), 'lot');
    expect([r.fait, resume(r.texte).refus]).toEqual([false, `preparations/${r1.preparation as string} : déjà là, d’une autre préparation (export.gz) : à retirer à la main s’il n’est pas approuvé : rien n’est préparé`]);
    expect([preparations(), readFileSync(gz, 'utf8')]).toEqual([[r1.preparation], 'autre']);
  });

  it('R-7 (revue 1 de 07v-3b) : un dossier du même nom sans construit/export.gz : un refus qui le nomme, pas une erreur brute', async () => {
    const r1 = resume((await preparer(p.ctx(), 'lot')).texte);
    rmSync(join(p.b.dossier, 'preparations', r1.preparation as string, 'construit', 'export.gz'));
    const r = await preparer(p.ctx(), 'lot');
    expect([r.fait, resume(r.texte).refus]).toEqual([false, `preparations/${r1.preparation as string} : déjà là, sans construit/export.gz : à retirer à la main s’il n’est pas approuvé : rien n’est préparé`]);
    expect(preparations()).toEqual([r1.preparation]);
    // T2-4 de la revue 2 (F4) : un arrêt qui demande une main reste aussi au journal d'erreurs, pas seulement sur la sortie.
    expect(p.journal).toContain(`[publieur] preparer : preparations/${r1.preparation as string} : déjà là, sans construit/export.gz : à retirer à la main s’il n’est pas approuvé`);
  });

  it('PREP-MAG (PR10-D17) : un dossier où le nom de la vignette de l’arrivée a d’autres octets : rien n’est copié, le résumé la nomme ; depuis le dossier du constructeur, le magasin la reçoit sous son SHA-256', async () => {
    const [nomV] = readdirSync(p.vignettes);
    const octets = readFileSync(join(p.vignettes, nomV));
    // Le SHA-256 attendu, calculé ici, jamais par le code testé (F6) ; les octets changés gardent la signature de l'image.
    const sha = createHash('sha256').update(octets).digest('hex');
    const autre = dossierTemporaire();
    writeFileSync(join(autre, nomV), Buffer.concat([octets, Buffer.from([0])]));
    const r1 = await preparer(p.ctx({ vignettes: autre }), 'lot');
    expect(r1.fait, r1.texte).toBe(true);
    expect([resume(r1.texte).vignettesManquantes, existsSync(join(p.b.dossier, 'vignettes'))]).toEqual([[{ nom: nomV, sha256: sha }], false]);
    // Le même lot depuis le dossier du constructeur : le dossier gardé est rendu (D120), et le magasin se remplit.
    const r2 = await preparer(p.ctx(), 'lot');
    expect([r2.fait, resume(r2.texte).vignettesManquantes, readdirSync(join(p.b.dossier, 'vignettes'))]).toEqual([true, [], [sha]]);
    expect(readFileSync(join(p.b.dossier, 'vignettes', sha))).toEqual(octets);
  });

  it('P-8 : la vignette de l’arrivée, lue dans le dossier des vignettes, lève EIO : la préparation échoue en nommant ce dossier ; ni préparation, ni provisoire, ni magasin', async () => {
    const [nomV] = readdirSync(p.vignettes);
    // Un autre dossier, que seul `remplir` lit : le constructeur lit toujours le sien (`--vignettes`).
    const autre = dossierTemporaire();
    writeFileSync(join(autre, nomV), readFileSync(join(p.vignettes, nomV)));
    espion.panne = join(autre, nomV);
    try {
      // T1-M2 : une `ErreurDossier`, donc un refus nommé de `preparer` (pas une exception qui sort de la commande).
      const msg = `le dossier des vignettes ne se lit pas (${autre}, ${nomV} : EIO: panne simulée, read)`;
      expect(new DossierVignettesIllisible(msg)).toBeInstanceOf(ErreurDossier);
      const r = await preparer(p.ctx({ vignettes: autre }), 'lot');
      expect([r.fait, JSON.parse(r.texte).refus]).toEqual([false, `${msg} : rien n’est préparé`]);
    } finally {
      espion.panne = '';
    }
    expect([preparations(), existsSync(join(p.b.dossier, 'vignettes'))]).toEqual([[], false]);
  });
});
