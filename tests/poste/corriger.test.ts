/**
 * `corriger`, de C1 à l'envoi (plan PR-07c § 4.3, § 4.7, § 4.8 colonne `corriger` ; PR07c-D10, D13, D15, D16, D18).
 * Aucun vrai site, aucune vraie clé : le banc de `aidesPoste.ts`, dont le faux site sert aussi l'export. Chaque sortie
 * de la reprise est une entrée (F10). Les attendus sont écrits en dur (F6) ; le 409 et sa boucle sont dans `corrigerIssue.test.ts`.
 */
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { cleLien, empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { corriger } from '../../src/poste/corriger.ts';
import { ecrirePoste, fichiersDuPoste, prendreVerrou, VerrouTenu } from '../../src/poste/dossier.ts';
import { QUESTION_SOLDER } from '../../src/poste/reprise.ts';
import { SaisieInterrompue } from '../../src/poste/saisie.ts';
import { ErreurVecteurs } from '../../src/publieur/client.ts';
import { enCours } from '../../src/publieur/envoi.ts';
import { lireApprobations, lirePublications } from '../../src/publieur/registres.ts';
import { signalementsQuiChangent } from '../../src/publieur/vueSignalements.ts';
import { point } from '../bdd/aidesAppliquer.ts';
import { citationL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { banc, depasse, duJournal, enSuspens, lancer, lancerCommande, LIMITES, panne, POSTE, refusDuSite, saisie } from './aidesPoste.ts';
import type { Banc } from './aidesPoste.ts';

// Le vrai module, espionné : un seul cas lui impose une liste (SIG-D7).
vi.mock('../../src/publieur/vueSignalements.ts', { spy: true });

const TITRE_A = { table: 'oeuvres', id: 'a', champ: 'title', avant: 'Œuvre a', apres: 'Neuf' };
const AUTEUR_A = { table: 'oeuvres', id: 'a', champ: 'creator', avant: null, apres: 'Quelqu’un' };
const NEUF = lignes({ oeuvres: [oeuvreL('a', { title: 'Neuf' }), ...['b', 'c', 'd'].map((id) => oeuvreL(id))] });
const P43 = point(43, lignes());

const auVerrou = (b: Banc) => existsSync(fichiersDuPoste(b.d).verrou);
const preparations = (b: Banc) => existsSync(join(b.d, 'preparations'));
const occurrences = (texte: string, motif: string) => texte.split(motif).length - 1;
/** Un lien de la liste `diffuseur` de l'œuvre `a`, tel que le fichier le décrit (sans rang, D16). */
const d = (n: number) => ({ id: cleLien({ oeuvreId: 'a', liste: 'diffuseur', url: `https://exemple.fr/d${n}` }), oeuvreId: 'a', liste: 'diffuseur', url: `https://exemple.fr/d${n}`, name: 'D' });
/** L'œuvre `a` avec, en ligne, les liens diffuseur `ns` dans cet ordre. */
const avecDiffuseurs = (...ns: number[]): Lignes => ({ ...lignes(), liens: [...lignes().liens, ...ns.map((n, rang) => ({ ...d(n), rang }))] });
const sert = (b: Banc, l: Lignes, numero = 43) => { b.site.s.point = point(numero, l); b.site.s.lignes.push(l); };

/** Un export servi sous un autre numéro que celui de l'état (C8). */
const autreNumero = (b: Banc) => new Response(ecrireExport(lignes()).compresse, {
  headers: { 'content-type': 'application/gzip', 'x-reco-numero': '44', 'x-reco-empreinte': b.site.s.point.empreinte },
});

describe('C0 à C4 : avant toute lecture du site', () => {
  it('C0 : pas de terminal : SaisieInterrompue, ni verrou ni requête', async () => {
    const b = banc();
    ecrirePoste(b.d, POSTE);
    const { poste: _p, ...o } = b.o;
    await expect(corriger(join(b.d, 'x.jsonl'), o, { ...saisie(), entree: new PassThrough() })).rejects.toBeInstanceOf(SaisieInterrompue);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });

  it('C1 : verrou tenu : VerrouTenu, jugé avant le fichier, le verrou de l’autre commande laissé en place', async () => {
    const b = banc();
    prendreVerrou(b.d, () => 0, 999_999);
    await expect(lancer(b, join(b.d, 'absent.jsonl'))).rejects.toBeInstanceOf(VerrouTenu);
    expect([readFileSync(fichiersDuPoste(b.d).verrou, 'utf8'), b.site.s.etats]).toEqual([expect.stringContaining('999999'), 0]);
  });

  it('C2 : une ligne refusée : 2, la ligne nommée, avant la phrase ; le verrou rendu', async () => {
    const b = banc();
    const r = await lancer(b, [TITRE_A, { table: 'citations', id: 'c1', champ: 'itemId', avant: 'a', apres: 'b' }]);
    expect([r.code, r.texte]).toEqual([2, 'ligne 2 : le champ itemId d’une citation ne se corrige pas depuis le poste\n']);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });

  it('C2 : un fichier qui ne se lit pas : 2, sa cause par son code, sans le message de l’exception', async () => {
    const r = await lancer(banc(), join('chemin', 'absent \u001b[2J.jsonl'));
    expect([r.code, r.texte]).toEqual([2, 'fichier : ne se lit pas (ENOENT)\n']);
  });

  it('C1 : sans horloge fournie, le verrou se pose à l’heure de la machine, puis se rend', async () => {
    const b = banc();
    ecrirePoste(b.d, POSTE);
    const { poste: _p, horloge: _h, ...o } = b.o;
    expect(await corriger(join(b.d, 'absent.jsonl'), o, saisie())).toBe(2);
    expect(auVerrou(b)).toBe(false);
  });

  it('C3 : une phrase fausse : CleRefusee, sans requête, le verrou rendu', async () => {
    const b = banc();
    await expect(lancer(b, [TITRE_A], {}, 'une phrase fausse du test')).rejects.toBeInstanceOf(CleRefusee);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });

  it('C4 : des vecteurs faux : ErreurVecteurs, sans requête', async () => {
    const b = banc();
    const vecteurs = { canonique: join(b.d, 'canonique.json'), lot: join(b.d, 'lot.json') };
    writeFileSync(vecteurs.canonique, '[]');
    writeFileSync(vecteurs.lot, '[]');
    Object.assign(b.o, { vecteurs });
    await expect(lancer(b, [TITRE_A])).rejects.toBeInstanceOf(ErreurVecteurs);
    expect([auVerrou(b), b.site.s.etats]).toEqual([false, 0]);
  });
});

describe('C5 : chaque sortie de la reprise (§ 4.8)', () => {
  const NON = 'abandonné à ta demande : rien n’est envoyé';
  it('confirme : le dit, continue ; la publication confirmée, absente du journal, alerte en C6 et se redit avant « publier » (D10)', async () => {
    const b = await enSuspens('marque');
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    const alerte = 'Ta dernière publication (n° 44) : ABSENTE de l’historique du site : pour la republier : reco-poste revenir 44 --export <chemin>';
    expect([r.code, r.lignes.at(-1), occurrences(r.texte, alerte)]).toEqual([2, NON, 2]);
    expect(r.lignes.slice(0, 2)).toEqual(['Phrase secrète : ', 'la publication n° 44, restée en suspens, est confirmée']);
    expect(r.lignes.at(-2)).toBe(alerte);
    expect(r.lignes.indexOf(alerte)).toBeLessThan(r.lignes.findIndex((l) => l.startsWith('En ligne')));
  });

  it('abandonne : le dit une fois, sans la redire avant « publier » (seule S2 se redit), et continue', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = refusDuSite(409, 'depart');
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    expect([r.code, r.lignes[1], r.lignes.at(-1), r.questions.length]).toEqual([2, 'l’envoi n° 44 n’est pas en ligne (depart)', NON, 1]);
    expect(occurrences(r.texte, 'l’envoi n° 44 n’est pas en ligne')).toBe(1);
  });

  it('C6 : le journal sans réponse : « non vérifiée », alerte sans bloquer, redite avant « publier » (D10)', async () => {
    const b = await enSuspens('marque');
    b.site.s.journal = panne;
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    const alerte = expect.stringMatching(/^Ta dernière publication \(n° 44\) : non vérifiée : le journal du site ne répond pas \(.+\)$/);
    expect([r.code, r.lignes[2], r.lignes.at(-2), r.lignes.at(-1)]).toEqual([2, alerte, alerte, NON]);
  });

  it('S2 : l’envoi au journal avec une autre arrivée : l’alerte dite, puis redite avant « publier »', async () => {
    const b = await depasse(point(45, lignes()), { 43: ({ id }) => ({ suite: false, publications: [duJournal(44, id, point(44, lignes()))] }) });
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    const s2 = 'l’envoi n° 44 est au journal du site, mais avec une autre arrivée : il est classé non confirmé, et l’alerte est au journal d’erreurs';
    expect([r.code, r.lignes[1], r.lignes.at(-2), occurrences(r.texte, s2)]).toEqual([2, s2, s2, 2]);
  });

  it('attendre : 1, rien de plus : ni export, ni question', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = panne;
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.slice(1), b.site.s.exports, r.questions]).toEqual([1, ['l’envoi n° 44 n’est pas encore confirmé : relance la même commande'], 0, []]);
  });

  it('casse : 1, son texte, rien de plus', async () => {
    const b = await enSuspens('marque');
    writeFileSync(b.envoi('.json'), 'abîmé');
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.length, r.lignes[1].startsWith('fichier abîmé : '), b.site.s.exports]).toEqual([1, 2, true, 0]);
  });

  it('soldable, sans « solder » : la question, puis 1, rien d’écrit au registre', async () => {
    const b = await depasse(point(45, lignes()), {});
    const r = await lancer(b, [TITRE_A], { solder: 'non' });
    expect([r.code, r.questions, r.lignes.slice(1), lirePublications(b.d), b.site.s.exports]).toEqual([
      1, [QUESTION_SOLDER], ['le site a publié après l’envoi n° 44, et son journal ne dit pas s’il est arrivé'], [], 0,
    ]);
  });

  it('soldable, « solder » : classé non confirmé, puis la commande continue', async () => {
    const b = await depasse(point(45, lignes()), {});
    const r = await lancer(b, [TITRE_A], { solder: 'solder', publier: 'non' });
    expect([r.code, r.lignes[2], r.lignes.at(-1), lirePublications(b.d).map((l) => l.resultat)]).toEqual([
      2, 'l’envoi n° 44 est classé non confirmé (solde-sans-preuve)', NON, ['solde-sans-preuve'],
    ]);
  });

  it('soldable, « solder », registre relu illisible : casse, 1', async () => {
    const b = await depasse(point(45, lignes()), {});
    b.site.s.journal = () => {
      writeFileSync(join(b.d, 'registre', 'publications.jsonl'), 'abîmé\n');
      return panne();
    };
    const r = await lancer(b, [TITRE_A], { solder: 'solder' });
    expect([r.code, r.lignes.at(-1), b.site.s.exports]).toEqual([1, 'publications.jsonl, ligne 1 : illisible ou hors de son schéma', 0]);
  });
});

describe('C7 à C9 : le site, puis son export', () => {
  it('C7 : etat sans réponse : 1, sa cause, sans export', async () => {
    const b = banc();
    b.site.s.etat = panne;
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes[1].startsWith('Le site n’a pas donné son état : '), b.site.s.exports]).toEqual([1, true, 0]);
  });

  const lue = (plus: Record<string, unknown>) => ({ base: { statut: 'lue', numero: 43, empreinteEnregistree: P43.empreinte, empreinteRecalculee: P43.empreinte, modele: MODELE, publieLe: '', paquetMax: null, ...plus } });
  it.each([
    [{ source: 'deux' }, 'le site sert une autre source que ton poste'],
    [{ modele: MODELE + 1 }, `le site est au modèle ${MODELE + 1}, ton clone au modèle ${MODELE} : mets ton clone à jour, puis relance`],
    [{ catalogueFerme: true }, 'le catalogue du site est fermé'],
    [{ publicationsPermises: false }, 'le site refuse les publications'],
    [{ base: { statut: 'erreur', motif: 'x' } }, 'la base du site est illisible'],
    [{ baseEnRetard: true }, 'la base du site est en retard : pour la remettre, reco-poste revenir 43, ou reco-poste revenir 43 --export <fichier>'],
    [{ baseEnRetard: null }, 'le site ne dit pas si sa base est en retard'],
    [lue({ empreinteRecalculee: null }), 'l’empreinte recalculée de la base du site diffère de celle enregistrée'],
    [lue({ empreinteRecalculee: '0'.repeat(64) }), 'l’empreinte recalculée de la base du site diffère de celle enregistrée'],
  ])('C7 : %j : 2, sans export', async (plus, raison) => {
    const b = banc();
    b.site.s.plus = plus as never;
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1), b.site.s.exports]).toEqual([2, `${raison} : rien n’est envoyé`, 0]);
  });

  it('C7 : la base lue est le départ, même si l’instantané en diffère : l’export est jugé contre elle (C9)', async () => {
    const b = banc();
    b.site.s.plus = { instantane: { numero: 43, empreinte: '0'.repeat(64), origine: 'copie', publieLe: null } };
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    expect([r.code, r.questions.length]).toEqual([2, 1]);
  });

  it('C8 : un export d’un autre numéro, une fois : un second tour depuis C7, puis la suite', async () => {
    const b = banc();
    let n = 0;
    b.site.s.export = () => (n++ === 0 ? autreNumero(b) : undefined) as Response;
    const r = await lancer(b, [TITRE_A], { publier: 'non' });
    expect([r.code, b.site.s.etats, b.site.s.exports, r.questions.length]).toEqual([2, 2, 2, 1]);
  });

  it('C8 : un autre numéro deux fois : 1, sans question', async () => {
    const b = banc();
    b.site.s.export = () => autreNumero(b);
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1), b.site.s.exports, r.questions]).toEqual([1, 'le site est passé au n° 44 pendant la lecture (n° 43 attendu)', 2, []]);
  });

  it('C8 : l’export sans réponse : 1', async () => {
    const b = banc();
    b.site.s.export = panne;
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1).startsWith('l’export du site ne répond pas (')]).toEqual([1, true]);
  });

  it('C9 : un export qui ne correspond pas à son empreinte : 2, rien de préparé', async () => {
    const b = banc();
    b.site.s.export = () => new Response(ecrireExport(NEUF).compresse, {
      headers: { 'content-type': 'application/gzip', 'x-reco-numero': '43', 'x-reco-empreinte': P43.empreinte },
    });
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1), preparations(b)]).toEqual([2, 'l’export du site ne correspond pas à son empreinte', false]);
  });
});

describe('C10 à C13 : le fichier contre le site, puis la préparation', () => {
  it('C10 : tout déjà en ligne : 0, rien à publier, rien de préparé (D18)', async () => {
    const b = banc();
    const r = await lancer(b, [{ ...TITRE_A, avant: 'Autre', apres: 'Œuvre a' }]);
    expect([r.code, r.lignes.at(-1), preparations(b), r.questions]).toEqual([0, 'rien à publier : ton fichier est déjà en ligne', false, []]);
  });

  it('C10 : un écart, lignes de champs et de liens mêlées : 2, chaque ligne dans l’ordre du fichier', async () => {
    const b = banc();
    const r = await lancer(b, [{ table: 'liens', id: d(9).id, avant: d(9), apres: null }, { ...TITRE_A, avant: 'Autre' }]);
    expect(r.code).toBe(2);
    expect(r.lignes.slice(-2).map((l) => l.slice(0, 9))).toEqual(['ligne 1 :', 'ligne 2 :']);
    expect(r.lignes.at(-1)).toBe('ligne 2 : oeuvres a, title : en ligne « Œuvre a », ton fichier attendait « Autre » pour écrire « Neuf » : rien n’est envoyé');
    expect(preparations(b)).toBe(false);
  });

  it('C11 : une arrivée qui enfreint une règle du site : 2, rien de préparé', async () => {
    const b = banc();
    sert(b, lignes({ citations: [citationL('c1', 'zz', 'e1')] }));
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1).startsWith('l’arrivée enfreint une règle du site : '), preparations(b)]).toEqual([2, true, false]);
  });

  it('C12 : les plafonds du site : 2, rien de préparé', async () => {
    const b = banc();
    b.site.s.plus = { limites: { ...LIMITES, compresse: 10 } };
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1).startsWith('l’envoi dépasse les plafonds du site : '), preparations(b)]).toEqual([2, true, false]);
  });

  it('C13 : la préparation ne s’écrit pas : 1, sa cause par son code, rien d’approuvé', async () => {
    const b = banc();
    writeFileSync(join(b.d, 'preparations'), 'un fichier à la place du dossier');
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1), r.questions, lireApprobations(b.d)]).toEqual([1, expect.stringMatching(/^la préparation ne s’écrit pas \(E[A-Z]+\) : rien n’est envoyé$/), [], []]);
  });
});

describe('C14 à C18 : l’écran, l’approbation, l’envoi', () => {
  it('C14 : l’écran compte les modifications et les pages, qui diffèrent (F8) ; « non » : 2, rien d’approuvé ni d’envoyé', async () => {
    const b = banc();
    const r = await lancer(b, [TITRE_A, AUTEUR_A], { publier: 'non' });
    expect(r.lignes.slice(1)).toEqual([
      `En ligne : n° 43 (${P43.empreinte.slice(0, 8)}), publiée à une date inconnue. Service : ok.`,
      '2 modifications :',
      '  oeuvres a, title : « Œuvre a » → « Neuf »',
      '  oeuvres a, creator : absent → « Quelqu’un »',
      'Pages touchées : 1.',
      'abandonné à ta demande : rien n’est envoyé',
    ]);
    expect([r.code, lireApprobations(b.d), b.site.s.envois, auVerrou(b)]).toEqual([2, [], 0, false]);
  });

  it('SIG-D7 : les ⚠️ entre la publication en ligne et l’arrivée, montrés avant « publier », le compte dans le texte d’approbation', async () => {
    // Le refus de `creator` (plan PR-SIGNALEMENTS § 4.2) ne laisse aujourd'hui aucun ⚠️ changer d'ici : la liste est
    // imposée au calcul, pour que son affichage reste gardé si ce refus bouge. Personne inventée.
    const f = { situation: 'mis en cause', source: 'https://exemple.fr/s', severity: 'accusation' as const };
    vi.mocked(signalementsQuiChangent).mockReturnValue([{
      id: 'a', titre: 'Œuvre a', etat: 'retire', avant: { createur: 'Camille Factice', signalement: f }, apres: { createur: 'Camille Factice', signalement: null }, passage: null,
    }]);
    const b = banc();
    const non = await lancer(b, [TITRE_A], { publier: 'non' });
    expect(vi.mocked(signalementsQuiChangent).mock.lastCall).toEqual([lignes(), NEUF]);
    expect(non.lignes.slice(-6)).toEqual([
      'Pages touchées : 1.',
      'signalements : posés 0, changés 0, retirés 1',
      'signalement retiré : Œuvre a (œuvre a)',
      '  avant : créateur Camille Factice ; accusation ; mis en cause ; source : https://exemple.fr/s',
      '  après : créateur Camille Factice ; aucun signalement',
      'abandonné à ta demande : rien n’est envoyé',
    ]);
    // Ce qui est à l'écran à l'instant de la question, sur le même fichier : après « non », l'ordre ne le dirait pas.
    const ecrit: string[] = [];
    let avant = '';
    const oui = await lancerCommande(b, (o, s) => corriger(join(b.d, 'corrections.jsonl'), o, { ...s, ecrire: (t) => { ecrit.push(t); s.ecrire(t); } }), {
      aPublier: () => { avant = ecrit.join(''); },
    });
    expect(avant).toContain('\nsignalement retiré : Œuvre a (œuvre a)\n');
    expect([oui.code,lireApprobations(b.d).filter((a) => a.decision === 'approuvee').map((a) => a.resume)]).toEqual([0, ['corriger : 1 modification ; signalements : posés 0, changés 0, retirés 1']]);
    vi.mocked(signalementsQuiChangent).mockReset();
  });

  it('C14 : les liens : ajouté, modifié, retiré avec le compte des suivants qui remontent (D16)', async () => {
    const b = banc();
    sert(b, avecDiffuseurs(1, 2, 3));
    const r = await lancer(b, [
      { table: 'liens', id: d(1).id, avant: d(1), apres: null },
      { table: 'liens', id: d(3).id, avant: d(3), apres: { ...d(3), name: 'E' } },
      { table: 'liens', id: d(4).id, avant: null, apres: d(4) },
    ], { publier: 'non' });
    expect(r.lignes.slice(2, 7)).toEqual([
      '3 modifications :',
      `  liens ${d(1).id} : retiré (les 2 liens suivants remontent d’un rang)`,
      `  liens ${d(3).id} : modifié`,
      `  liens ${d(4).id} : ajouté`,
      'Pages touchées : 1.',
    ]);
  });

  it('C14 : un suivant lui-même retiré ne compte pas ; un seul suivant au singulier ; le dernier retiré ne parle pas de rang', async () => {
    const b = banc();
    sert(b, avecDiffuseurs(1, 2, 3, 4, 5, 6));
    const r = await lancer(b, [{ table: 'liens', id: d(4).id, avant: d(4), apres: null }, { table: 'liens', id: d(6).id, avant: d(6), apres: null }], { publier: 'non' });
    expect(r.lignes.slice(2, 5)).toEqual(['2 modifications :', `  liens ${d(4).id} : retiré (le lien suivant remonte d’un rang)`, `  liens ${d(6).id} : retiré`]);
  });

  it('C15 : une seconde phrase fausse : CleRefusee, rien d’approuvé, le verrou rendu', async () => {
    const b = banc();
    await expect(lancer(b, [TITRE_A], { phrase2: 'une phrase fausse du test' })).rejects.toBeInstanceOf(CleRefusee);
    expect([lireApprobations(b.d), b.site.s.envois, auVerrou(b)]).toEqual([[], 0, false]);
  });

  it('C16 : le site bouge avant l’approbation : retour en C7, l’écran redit, puis publié au second « publier »', async () => {
    const b = banc();
    let tours = 0;
    const r = await lancer(b, [TITRE_A], { aPublier: () => { if (tours++ === 0) b.site.s.plus = { aDepasser: 7 }; } });
    expect([r.code, r.questions.length, occurrences(r.texte, '1 modification :'), lireApprobations(b.d).filter((a) => a.decision === 'approuvee').length]).toEqual([0, 2, 2, 1]);
    expect(r.texte).toContain('le site a changé depuis ta lecture : rien n’est approuvé, on relit\n');
  });

  it('C16 puis C8 : après un retour en C7 par « a bougé », un autre numéro rend encore un second tour', async () => {
    const b = banc();
    let n = 0;
    b.site.s.export = () => ([0, 2].includes(n++) ? autreNumero(b) : undefined) as Response;
    let tours = 0;
    const r = await lancer(b, [TITRE_A], { aPublier: () => { if (tours++ === 0) b.site.s.plus = { aDepasser: 7 }; } });
    expect([r.code, b.site.s.exports, r.questions.length]).toEqual([0, 4, 2]);
  });

  it('C18 : publié : 0, le numéro, l’empreinte, la clé, et ce que fera l’atelier ; le verrou rendu', async () => {
    const b = banc();
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.slice(-2)]).toEqual([0, [
      `Publication n° 44 (${empreinte(NEUF).slice(0, 8)}) en ligne, scellée par poste-2026-11.`,
      'L’atelier la récupérera à sa prochaine vérification.',
    ]]);
    expect([b.site.s.point, auVerrou(b), enCours(b.d)]).toEqual([point(44, NEUF), false, []]);
  });

  it('C18 : l’envoi sans réponse : 1, en suspens', async () => {
    const b = banc();
    b.site.s.reponse = panne;
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.lignes.at(-1), auVerrou(b)]).toEqual([1, 'on ne sait pas si l’envoi n° 44 est arrivé : relance la même commande', false]);
  });
});

it('aucun texte du fichier n’est recopié tel quel au terminal', async () => {
  const b = banc();
  const r = await lancer(b, [{ ...TITRE_A, apres: 'Neuf\u001b[2J' }], { publier: 'non' });
  expect([r.texte.includes('\u001b'), Buffer.from(r.texte).length > 0]).toEqual([false, true]);
});
