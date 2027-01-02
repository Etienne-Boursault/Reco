/**
 * `revenir <numero>`, sans `--export` : de R0 à R19 (plan PR-07c § 4.6 ; § 4.8, colonne `revenir` ; PR07c-D2, D5, D6, D10,
 * D18). Le journal du site est fabriqué par les aides du catalogue (`lot`, `complet`), compressé par `auJournal`, jamais
 * par le code testé ; chaque sortie de la reprise est une entrée (F10) ; les attendus sont écrits en dur (F6). R2, R8c
 * et les vignettes de R14 (D21) sont dans `revenirExport.test.ts`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE, empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { ecrirePoste, fichiersDuPoste, prendreVerrou, VerrouTenu } from '../../src/poste/dossier.ts';
import { QUESTION_SOLDER } from '../../src/poste/reprise.ts';
import { revenir } from '../../src/poste/revenir.ts';
import { SaisieInterrompue } from '../../src/poste/saisie.ts';
import { ErreurVecteurs } from '../../src/publieur/client.ts';
import { lireApprobations, lirePublications } from '../../src/publieur/registres.ts';
import { approuver, complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { citationL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { auJournal, banc, depasse, duJournal, enSuspens, lancerCommande, LIMITES, panne, POSTE, refusDuSite, saisie, servirJournal } from './aidesPoste.ts';
import type { Banc, Mots } from './aidesPoste.ts';

const VIDE = { numero: 0, empreinte: EMPREINTE_VIDE };
/** 41 : un renvoi complet de L(0) ; 42 et 43 : deux lots, vers L(1) puis L(2) ; 44 : un retour à L(0), en ligne. */
const JOURNAL = () => [
  auJournal(complet(L(0), 'migration', VIDE, 41)), auJournal(lot(L(0), L(1), point(41, L(0)))),
  auJournal(lot(L(1), L(2), point(42, L(1)))), auJournal(complet(L(0), 'retour', point(43, L(2)), 44)),
];
const NON = 'abandonné à ta demande : rien n’est envoyé';
const REMEDE = (n: number) => ` : rien n’est envoyé ; pour revenir quand même : reco-poste revenir ${n} --export <fichier>`;
const e8 = (k: number) => point(0, L(k)).empreinte.slice(0, 8);
const RAPPEL = 'Les données de travail de l’atelier ne changent pas : la prochaine publication y remontrera ce que ce retour retire.';

/** Le site au n° 44 (L(0)), et son journal ; `depuis` garde chaque appel du journal. */
function pret(journal = JOURNAL(), taille = 100) {
  const b = banc();
  b.site.s.point = point(44, L(0));
  return { ...b, depuis: servirJournal(b, journal, taille) };
}
const go = (b: Banc, numero = '43', mots: Mots = {}, phrase?: string) => lancerCommande(b, (o, s) => revenir(numero, o, s), mots, phrase);
const auVerrou = (b: Banc) => existsSync(fichiersDuPoste(b.d).verrou);
const occurrences = (texte: string, motif: string) => texte.split(motif).length - 1;

describe('R0 à R4 : avant toute lecture du site', () => {
  it.each(['0', '-1', '4.5', 'x', '', '01', '99999999999999999999', '4\u001b[2J'])('R0 : le numéro %j : 2, ni verrou ni requête', async (n) => {
    const b = pret();
    const r = await go(b, n);
    expect([r.code, r.texte.includes('\u001b'), r.lignes.at(-1)?.endsWith('n’est pas un entier de 1 ou plus : rien n’est envoyé'), auVerrou(b), b.site.s.etats]).toEqual([2, false, true, false, 0]);
  });

  it('R0 : pas de terminal : SaisieInterrompue ; sans poste.json : CleRefusee ; ni verrou ni requête', async () => {
    const b = pret();
    const { poste: _p, ...o } = b.o;
    await expect(revenir('43', o, saisie())).rejects.toBeInstanceOf(CleRefusee);
    ecrirePoste(b.d, POSTE);
    await expect(revenir('43', o, { ...saisie(), entree: new PassThrough() })).rejects.toBeInstanceOf(SaisieInterrompue);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });

  it('R1 : verrou tenu : VerrouTenu, le verrou de l’autre commande laissé en place', async () => {
    const b = pret();
    prendreVerrou(b.d, () => 0, 999_999);
    await expect(go(b)).rejects.toBeInstanceOf(VerrouTenu);
    expect([readFileSync(fichiersDuPoste(b.d).verrou, 'utf8'), b.site.s.etats]).toEqual([expect.stringContaining('999999'), 0]);
  });

  it('R3 : une phrase fausse : CleRefusee, sans requête, le verrou rendu', async () => {
    const b = pret();
    await expect(go(b, '43', {}, 'une phrase fausse du test')).rejects.toBeInstanceOf(CleRefusee);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });

  it('R4 : des vecteurs faux : ErreurVecteurs, sans requête, le verrou rendu', async () => {
    const b = pret();
    const vecteurs = { canonique: join(b.d, 'canonique.json'), lot: join(b.d, 'lot.json') };
    writeFileSync(vecteurs.canonique, '[]');
    writeFileSync(vecteurs.lot, '[]');
    Object.assign(b.o, { vecteurs });
    await expect(go(b)).rejects.toBeInstanceOf(ErreurVecteurs);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });
});

describe('SIG-D7 : revenir montre les ⚠️ entre la publication servie et la visée', () => {
  // Personnes inventées. Le n° 42, en ligne, porte deux ⚠️ ; le n° 41 visé n'en a aucun.
  const F = { situation: 'mis en cause', source: 'https://exemple.fr/s', severity: 'accusation' };
  const S = lignes({ oeuvres: ['a', 'b', 'c', 'd'].map((id) => oeuvreL(id, id < 'c' ? { creator: `Factice ${id}`, creatorFlag: F } : {})) });
  const retire = (id: string) => [
    `signalement retiré : Œuvre ${id} (œuvre ${id})`,
    `  avant : créateur Factice ${id} ; accusation ; mis en cause ; source : https://exemple.fr/s`,
    '  après : créateur sans créateur ; aucun signalement',
  ];

  it('chaque œuvre listée « retiré » avant « publier », le compte dans le texte d’approbation', async () => {
    const b = pret([auJournal(complet(L(0), 'migration', VIDE, 41)), auJournal(lot(L(0), S, point(41, L(0))))]);
    b.site.s.point = point(42, S);
    b.site.s.lignes.push(S);
    const ecrit: string[] = [];
    let avant: string[] = [];
    const r = await lancerCommande(b, (o, s) => revenir('41', o, { ...s, ecrire: (t) => { ecrit.push(t); s.ecrire(t); } }), {
      aPublier: () => { avant = ecrit.join('').trimEnd().split('\n'); },
    });
    const ou = avant.indexOf('signalements : posés 0, changés 0, retirés 2');
    expect(avant.slice(ou, ou + 7)).toEqual(['signalements : posés 0, changés 0, retirés 2', ...retire('a'), ...retire('b')]);
    expect([r.code, lireApprobations(b.d).filter((a) => a.decision === 'approuvee').map((a) => a.resume)]).toEqual([0, ['revenir au n° 41 ; signalements : posés 0, changés 0, retirés 2']]);
  });
});

describe('R5 et R6 : chaque sortie de la reprise (§ 4.8)', () => {
  const AU_DELA = (site: number) => `le n° 99 n’existe pas encore : le site est au n° ${site} ; rien n’est envoyé`;
  it('confirme : le dit, continue ; la publication confirmée, absente du journal, alerte en R6 et se redit avant « publier » (D10)', async () => {
    const b = await enSuspens('marque');
    servirJournal(b, [auJournal(complet(L(2), 'migration', VIDE, 41)), auJournal(complet(L(0), 'migration', VIDE, 42))]);
    const r = await lancerCommande(b, (o, s) => revenir('42', o, s), { publier: 'non' });
    const alerte = 'Ta dernière publication (n° 44) : ABSENTE de l’historique du site : pour la republier : reco-poste revenir 44 --export <chemin>';
    expect([r.code, r.lignes[1], r.lignes[2], r.lignes.at(-2), r.lignes.at(-1), occurrences(r.texte, alerte)]).toEqual([
      2, 'la publication n° 44, restée en suspens, est confirmée', alerte, alerte, NON, 2,
    ]);
  });

  it('abandonne : le dit, continue jusqu’à R8a', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = refusDuSite(409, 'depart');
    const r = await lancerCommande(b, (o, s) => revenir('99', o, s));
    expect([r.code, r.lignes.slice(1)]).toEqual([2, ['l’envoi n° 44 n’est pas en ligne (depart)', AU_DELA(43)]]);
  });

  it('S2 : l’envoi au journal avec une autre arrivée : l’alerte dite, puis redite avant « publier »', async () => {
    const j = { suite: false, publications: JOURNAL() };
    const b = await depasse(point(45, lignes()), { 43: ({ id }) => ({ suite: false, publications: [duJournal(44, id, point(44, lignes()))] }), 0: j, 40: j });
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s), { publier: 'non' });
    const s2 = 'l’envoi n° 44 est au journal du site, mais avec une autre arrivée : il est classé non confirmé, et l’alerte est au journal d’erreurs';
    expect([r.code, r.lignes[1], r.lignes.at(-2), occurrences(r.texte, s2), b.depuis]).toEqual([2, s2, s2, 2, [43, 0, 40]]);
  });

  it('attendre : 1, rien de plus : ni journal, ni question', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = panne;
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s));
    expect([r.code, r.lignes.slice(1), b.site.s.exports, r.questions]).toEqual([1, ['l’envoi n° 44 n’est pas encore confirmé : relance la même commande'], 0, []]);
  });

  it('casse : 1, son texte, rien de plus', async () => {
    const b = await enSuspens('marque');
    writeFileSync(b.envoi('.json'), 'abîmé');
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s));
    expect([r.code, r.lignes.length, r.lignes[1].startsWith('fichier abîmé : '), b.site.s.exports]).toEqual([1, 2, true, 0]);
  });

  it('soldable, sans « solder » : la question, puis 1, rien d’écrit au registre', async () => {
    const b = await depasse(point(45, lignes()), {});
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s), { solder: 'non' });
    expect([r.code, r.questions, r.lignes.slice(1), lirePublications(b.d)]).toEqual([
      1, [QUESTION_SOLDER], ['le site a publié après l’envoi n° 44, et son journal ne dit pas s’il est arrivé'], [],
    ]);
  });

  it('soldable, « solder » : classé non confirmé, puis la commande continue jusqu’à R8a', async () => {
    const b = await depasse(point(45, lignes()), {});
    const r = await lancerCommande(b, (o, s) => revenir('99', o, s), { solder: 'solder' });
    expect([r.code, r.lignes.slice(2), lirePublications(b.d).map((l) => l.resultat)]).toEqual([
      2, ['l’envoi n° 44 est classé non confirmé (solde-sans-preuve)', AU_DELA(45)], ['solde-sans-preuve'],
    ]);
  });
});

describe('R7 et R8a : l’état du site, puis le numéro visé', () => {
  it('R7 : etat sans réponse : 1, sa cause, sans journal', async () => {
    const b = pret();
    b.site.s.etat = panne;
    const r = await go(b);
    expect([r.code, r.lignes[1].startsWith('Le site n’a pas donné son état : '), b.depuis]).toEqual([1, true, []]);
  });

  it.each([
    [{ source: 'deux' }, 'le site sert une autre source que ton poste'],
    [{ publicationsPermises: false }, 'le site refuse les publications'],
    [{ baseEnRetard: null }, 'le site ne dit pas si sa base est en retard'],
  ])('R7 : %j : 2, sans journal', async (plus, raison) => {
    const b = pret();
    b.site.s.plus = plus as never;
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), b.depuis]).toEqual([2, `${raison} : rien n’est envoyé`, []]);
  });

  it('R8a : sans retard, au-delà du numéro en ligne : 2, sans journal, quel que soit aDepasser', async () => {
    const b = pret();
    b.site.s.plus = { aDepasser: 46 };
    const r = await go(b, '45');
    expect([r.code, r.lignes.at(-1), b.depuis]).toEqual([2, 'le n° 45 n’existe pas encore : le site est au n° 44 ; rien n’est envoyé', []]);
  });

  it('R8a : en retard, au-delà de aDepasser : 2 ; à aDepasser, le journal est lu (D5)', async () => {
    const b = pret();
    b.site.s.plus = { baseEnRetard: true, aDepasser: 46 };
    const r = await go(b, '47');
    expect([r.code, r.lignes.at(-1), b.depuis]).toEqual([2, 'le n° 47 n’existe pas encore : le site est au n° 46 ; rien n’est envoyé', []]);
    const r2 = await go(b, '46');
    expect([r2.code, r2.lignes.at(-1), b.depuis]).toEqual([2, `le n° 46 n’est pas dans le journal du site${REMEDE(46)}`, [0]]);
  });
});

describe('R8b : le dernier renvoi complet à la visée ou avant, puis le journal relu depuis lui (D6)', () => {
  it('le départ est le dernier complet : une ligne d’avant, illisible, n’est jamais décodée ; le complet d’après est ignoré', async () => {
    const b = pret([duJournal(40, 'x'), ...JOURNAL()]);
    const r = await go(b, '43', { publier: 'non' });
    expect([r.code, r.lignes[2], b.depuis]).toEqual([2, `Visée : n° 43 (${e8(2)}), lue dans le journal du site, empreintes vérifiées.`, [0, 40]]);
  });

  it('deux complets avant la visée : le dernier est le départ, la ligne illisible entre eux n’est jamais décodée', async () => {
    const j = JOURNAL();
    const b = pret([j[0], duJournal(42, 'x'), auJournal(complet(L(2), 'migration', VIDE, 43))]);
    const r = await go(b, '43', { publier: 'non' });
    expect([r.code, r.lignes[2], b.depuis]).toEqual([2, `Visée : n° 43 (${e8(2)}), lue dans le journal du site, empreintes vérifiées.`, [0, 42]]);
  });

  it('par pages : la recherche, puis la relecture, chacune page après page', async () => {
    const b = pret([duJournal(40, 'x'), ...JOURNAL()], 2);
    const r = await go(b, '43', { publier: 'non' });
    expect([r.code, b.depuis]).toEqual([2, [0, 41, 40, 42]]);
  });

  it.each([
    ['une panne', panne, /^le journal du site ne répond pas \([a-z0-9-]+\) : rien n’est envoyé, relance$/],
    ['une page vide qui annonce une suite', () => Response.json({ v: 1, suite: true, publications: [] }), /^le journal du site ne répond pas \(page-vide\) : rien n’est envoyé, relance$/],
  ])('sans réponse (%s) : 1', async (_q, journal, texte) => {
    const b = pret();
    b.site.s.journal = journal;
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), b.site.s.exports]).toEqual([1, expect.stringMatching(texte), 0]);
  });

  it('aucun complet à la visée ou avant : 2, avec le remède --export', async () => {
    const b = pret([auJournal(lot(L(0), L(1), point(40, L(0)))), auJournal(lot(L(1), L(2), point(41, L(1))))]);
    const r = await go(b, '42');
    expect([r.code, r.lignes.at(-1)]).toEqual([2, `le journal du site n’a aucun renvoi complet au n° 42 ou avant${REMEDE(42)}`]);
  });

  it('le numéro absent du journal : 2, avec le remède --export', async () => {
    const j = JOURNAL();
    const b = pret([j[0], j[1], j[3]]);
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)]).toEqual([2, `le n° 43 n’est pas dans le journal du site${REMEDE(43)}`]);
  });

  it('la relecture sans réponse, après une recherche lue : 1', async () => {
    const b = pret();
    const servir = b.site.s.journal as NonNullable<typeof b.site.s.journal>;
    let appels = 0;
    b.site.s.journal = (init) => (appels++ === 1 ? panne() : servir(init));
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), b.site.s.exports]).toEqual([1, expect.stringMatching(/^le journal du site ne répond pas \([a-z0-9-]+\) : rien n’est envoyé, relance$/), 0]);
  });

  it('le numéro lu à la recherche, puis disparu à la relecture : 2, absent', async () => {
    const j = JOURNAL();
    const b = pret(j);
    const servir = b.site.s.journal as NonNullable<typeof b.site.s.journal>;
    let appels = 0;
    b.site.s.journal = (init) => ((appels++ === 1 && j.splice(2)), servir(init));
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)]).toEqual([2, `le n° 43 n’est pas dans le journal du site${REMEDE(43)}`]);
  });

  it.each([
    ['une empreinte fausse dans le complet', [auJournal(approuver({ ...complet(L(0), 'migration', VIDE, 41, { approbation: false }), apres: point(41, L(1)) })), ...JOURNAL().slice(1)], /^n° 41 : l’arrivée a l’empreinte /],
    ['un corps au-delà du modèle du code', [JOURNAL()[0], auJournal({ ...lot(L(0), L(1), point(41, L(0))), modele: 3 }), JOURNAL()[2]], /^n° 42 : le corps est du modèle 3, au-delà de celui du code \(2\)$/],
    ['des numéros qui ne suivent pas', [JOURNAL()[1], JOURNAL()[0]], /^n° 41 : la réponse du site se contredit$/],
  ])('rompue (%s) : 2, avec le remède --export, rien de préparé', async (_q, journal, raison) => {
    const b = pret(journal);
    const r = await go(b);
    const debut = 'le journal du site ne se relit pas jusqu’au n° 43 (';
    const fin = r.lignes.at(-1) as string;
    expect([r.code, fin.startsWith(debut), fin.endsWith(`)${REMEDE(43)}`), existsSync(join(b.d, 'preparations'))]).toEqual([2, true, true, false]);
    expect(fin.slice(debut.length, -`)${REMEDE(43)}`.length)).toMatch(raison);
  });

  it('un texte du site dans la raison de la rupture n’est pas recopié tel quel', async () => {
    const b = pret([auJournal(complet(L(0), 'migration', VIDE, 43, { source: 'deux\u001b[2J' }))]);
    const r = await go(b);
    expect([r.code, r.texte.includes('\u001b'), r.lignes.at(-1)?.startsWith('le journal du site ne se relit pas')]).toEqual([2, false, true]);
  });

  it('un texte du corps dans la raison (« hors schéma : … ») sort échappé par visible (mutation V24 de 9b1)', async () => {
    const b = pret([auJournal({ ...complet(L(0), 'migration', VIDE, 43), 'cle\u001b[2J': 1 })]);
    const r = await go(b);
    expect([r.code, r.texte.includes('\u001b'), r.lignes.at(-1)?.includes('cle\\u{1b}[2J')]).toEqual([2, false, true]);
  });
});

describe('R9 : la visée déjà en ligne (D18)', () => {
  it.each(['44', '41'])('sans retard, le n° %s au contenu en ligne : 0, rien à faire, ni export ni question', async (n) => {
    const b = pret();
    const r = await go(b, n);
    expect([r.code, r.lignes.at(-1), b.site.s.exports, r.questions, existsSync(join(b.d, 'preparations'))]).toEqual([0, `le n° ${n} est déjà en ligne : rien à faire`, 0, [], false]);
  });

  it('en retard, même contenu : renvoyé pour effacer le témoin, au-delà de aDepasser, avec la commande de l’atelier (D5, D19)', async () => {
    const b = pret();
    b.site.s.plus = { baseEnRetard: true, aDepasser: 45 };
    const r = await go(b, '41');
    expect(r.lignes.slice(2, 7)).toEqual([
      `Visée : n° 41 (${e8(0)}), lue dans le journal du site, empreintes vérifiées.`,
      'La base du site est en retard : ce retour part du n° 44 et prendra le n° 46, au-delà du n° 45 que le site a déjà vu.',
      'Même contenu, renvoyé pour effacer le témoin d’un envoi abandonné.',
      RAPPEL,
      `Si l’atelier est plus loin que le n° 44, sa récupération s’arrêtera sur ce retour, sans perte : une fois ce retour vérifié, lance sur l’atelier recuperer avec ses options habituelles et --admettre-retour 46:${e8(0)}.`,
    ]);
    expect([r.code, b.site.s.point, r.texte.includes('ATTENTION')]).toEqual([0, point(46, L(0)), false]);
  });

  it('D27 : en retard, le site sert un instantané plus récent que sa base (base perdue) : l’écran compte contre les pages servies, et le retour part', async () => {
    const b = pret();
    const servi = point(45, L(1));
    b.site.s.plus = { baseEnRetard: true, aDepasser: 45, instantane: { ...servi, origine: 'copie', publieLe: null } };
    b.site.s.export = () => new Response(ecrireExport(L(1)).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '45', 'x-reco-empreinte': servi.empreinte } });
    const r = await go(b, '41');
    expect(r.lignes.slice(3, 6)).toEqual([
      'La base du site est en retard : ce retour part du n° 44 et prendra le n° 46, au-delà du n° 45 que le site a déjà vu.',
      `Le site sert le n° 45 (${e8(1)}), que sa base n’a plus : ce qui change se compte contre les pages servies.`,
      'Ce qui change : 1 épisode, 1 citation. Pages touchées : 2.', // l'épisode e5 et l'œuvre b de sa citation
    ]);
    expect([r.code, b.site.s.point, b.site.s.exports]).toEqual([0, point(46, L(0)), 1]);
  });
});

describe('l’export du départ, pour l’écran', () => {
  it.each([
    ['sans réponse', () => panne(), 1, /^l’export du site ne répond pas \(.+\)$/],
    ['sous un autre numéro, deux fois : un seul second tour', () => new Response(ecrireExport(L(0)).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '99', 'x-reco-empreinte': empreinte(L(0)) } }), 1, /^le site est passé au n° 99 pendant la lecture \(n° 44 attendu\)$/],
    ['d’une autre empreinte', () => new Response(ecrireExport(L(1)).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '44', 'x-reco-empreinte': empreinte(L(1)) } }), 2, /^l’export du site ne correspond pas à son empreinte$/],
  ])('%s : son code, rien de préparé ni d’approuvé', async (_q, reponse, code, texte) => {
    const b = pret();
    b.site.s.export = reponse;
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), existsSync(join(b.d, 'preparations')), lireApprobations(b.d)]).toEqual([code, expect.stringMatching(texte), false, []]);
  });
});

describe('R10 à R14 : la préparation, puis l’écran', () => {
  it('R10 : une visée qui enfreint une règle du site : 2, rien de préparé', async () => {
    const b = pret([auJournal(complet(lignes({ citations: [citationL('c1', 'zz', 'e1')] }), 'migration', VIDE, 43))]);
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)?.startsWith('l’arrivée enfreint une règle du site : '), existsSync(join(b.d, 'preparations'))]).toEqual([2, true, false]);
  });

  it('R12 : les plafonds du site : 2, rien de préparé', async () => {
    const b = pret();
    b.site.s.plus = { limites: { ...LIMITES, compresse: 10 } };
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)?.startsWith('l’envoi dépasse les plafonds du site : '), existsSync(join(b.d, 'preparations'))]).toEqual([2, true, false]);
  });

  it('R13 : la préparation ne s’écrit pas : 1, sa cause par son code, rien d’approuvé', async () => {
    const b = pret();
    writeFileSync(join(b.d, 'preparations'), 'un fichier à la place du dossier');
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), r.questions, lireApprobations(b.d)]).toEqual([1, expect.stringMatching(/^la préparation ne s’écrit pas \(E[A-Z]+\) : rien n’est envoyé$/), [], []]);
  });

  it('R14 : l’écran compte par table et les pages, qui diffèrent (F8), et annonce les épisodes qui reviennent (D2) ; « non » : 2, rien d’approuvé', async () => {
    const b = pret();
    const r = await go(b, '43', { publier: 'non' });
    expect(r.lignes.slice(1)).toEqual([
      `En ligne : n° 44 (${e8(0)}), publiée à une date inconnue. Service : ok.`,
      `Visée : n° 43 (${e8(2)}), lue dans le journal du site, empreintes vérifiées.`,
      'Ce qui change : 2 épisodes, 2 citations. Pages touchées : 3.',
      'ATTENTION : 2 épisodes reviennent (e5, e6). S’ils avaient été retirés, ils resteront en ligne jusqu’à la prochaine publication que tu approuveras sur l’atelier.',
      RAPPEL,
      NON,
    ]);
    expect([r.code, lireApprobations(b.d), b.site.s.envois, auVerrou(b)]).toEqual([2, [], 0, false]);
  });

  it('R14 : un seul épisode, au singulier ; un retour qui en retire n’annonce rien', async () => {
    const b = pret();
    const r = await go(b, '42', { publier: 'non' });
    expect(r.lignes.slice(3, 5)).toEqual([
      'Ce qui change : 1 épisode, 1 citation. Pages touchées : 2.',
      'ATTENTION : 1 épisode revient (e5). S’il avait été retiré, il restera en ligne jusqu’à la prochaine publication que tu approuveras sur l’atelier.',
    ]);
    b.site.s.point = point(44, L(2));
    b.site.s.lignes.push(L(2));
    const r2 = await go(b, '42', { publier: 'non' });
    expect([r2.lignes[3], r2.texte.includes('ATTENTION')]).toEqual(['Ce qui change : 1 épisode, 1 citation. Pages touchées : 2.', false]);
  });
});

describe('R15 à R19 : l’approbation, l’envoi, puis l’état relu', () => {
  it('R15 : une seconde phrase fausse : CleRefusee, rien d’approuvé, le verrou rendu', async () => {
    const b = pret();
    await expect(go(b, '43', { phrase2: 'une phrase fausse du test' })).rejects.toBeInstanceOf(CleRefusee);
    expect([lireApprobations(b.d), b.site.s.envois, auVerrou(b)]).toEqual([[], 0, false]);
  });

  it('R16 : le site bouge avant l’approbation : retour en R7, l’écran redit, puis publié au second « publier »', async () => {
    const b = pret();
    let tours = 0;
    const r = await go(b, '43', { aPublier: () => { if (tours++ === 0) b.site.s.plus = { aDepasser: 7 }; } });
    expect([r.code, r.questions.length, occurrences(r.texte, 'Visée : n° 43'), lireApprobations(b.d).filter((a) => a.decision === 'approuvee').length]).toEqual([0, 2, 2, 1]);
    expect(r.texte).toContain('le site a changé depuis ta lecture : rien n’est approuvé, on relit\n');
  });

  it('R16 puis R8 : après un retour en R7 par « a bougé », un autre numéro rend encore un second tour', async () => {
    const b = pret();
    let n = 0;
    b.site.s.export = () => ([0, 2].includes(n++) ? new Response(ecrireExport(L(0)).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '99', 'x-reco-empreinte': empreinte(L(0)) } }) : undefined) as Response;
    let tours = 0;
    const r = await go(b, '43', { aPublier: () => { if (tours++ === 0) b.site.s.plus = { aDepasser: 7 }; } });
    expect([r.code, b.site.s.exports, r.questions.length]).toEqual([0, 4, 2]);
  });

  it('R18 et R19 : publié au n° 45, à l’empreinte de la visée, et l’état du site le montre : 0 ; le verrou rendu', async () => {
    const b = pret();
    const r = await go(b);
    expect([r.code, r.lignes.slice(-3)]).toEqual([0, [
      `Publication n° 45 (${e8(2)}) en ligne, scellée par poste-2026-11.`,
      `C’est le contenu du n° 43 (${e8(2)}) : l’état du site le montre.`,
      'L’atelier la récupérera à sa prochaine vérification.',
    ]]);
    expect([b.site.s.point, auVerrou(b)]).toEqual([point(45, L(2)), false]);
  });

  it('R18 : l’envoi sans réponse : 1, en suspens', async () => {
    const b = pret();
    b.site.s.reponse = panne;
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)]).toEqual([1, 'on ne sait pas si l’envoi n° 45 est arrivé : relance la même commande']);
  });

  it.each([
    ['resté au départ', point(44, L(0))],
    ['au bon numéro, à un autre contenu', point(45, L(1))],
    ['au contenu visé, sous un autre numéro', point(44, L(2))],
  ])('R19 : confirmée par la réponse, mais l’état du site %s : 1, et son texte', async (_q, ou) => {
    const b = pret();
    b.site.s.lignes.push(L(2));
    b.site.s.reponse = () => {
      b.site.s.point = ou;
      return Response.json({ resultat: 'applique', numero: 45, empreinte: point(45, L(2)).empreinte, copie: 'ecrite', instantane: 'servi' });
    };
    const r = await go(b);
    expect([r.code, r.lignes.at(-1), r.texte.includes('l’état du site le montre')]).toEqual([
      1, 'la publication n° 45 est confirmée par la réponse du site, mais son état ne la montre pas au contenu du n° 43 : vérifie avec reco-poste etat', false,
    ]);
  });

  it('R19 : publiée, puis l’état du site sans réponse : 1, le même texte', async () => {
    const b = pret();
    b.site.s.reponse = () => {
      b.site.s.point = point(45, L(2));
      b.site.s.etat = panne;
      return Response.json({ resultat: 'applique', numero: 45, empreinte: point(45, L(2)).empreinte, copie: 'ecrite', instantane: 'servi' });
    };
    const r = await go(b);
    expect([r.code, r.lignes.at(-1)]).toEqual([1, 'la publication n° 45 est confirmée par la réponse du site, mais son état ne la montre pas au contenu du n° 43 : vérifie avec reco-poste etat']);
  });

  it('R1 : sans horloge fournie, le verrou se pose à l’heure de la machine, puis se rend', async () => {
    const b = pret();
    ecrirePoste(b.d, POSTE);
    const { poste: _p, horloge: _h, ...o } = b.o;
    expect(await revenir('45', o, saisie())).toBe(2);
    expect(auVerrou(b)).toBe(false);
  });
});
