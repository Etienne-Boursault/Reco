/**
 * La reprise d'un envoi sur le poste (table P, plan PR-07c § 4.8 ; PR07c-D15) et la commande `etat` (§ 4.2, E0 à E9 ;
 * D13 pour le verrou). Aucun vrai site, aucune vraie clé : le banc de `aidesPoste.ts`. Chaque envoi en suspens naît d'une
 * coupure de `envoyerSurLePoste` à une étape (`apres`), comme une commande tuée. Les attendus sont écrits en dur (F6).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { CleRefusee } from '../../src/poste/cles.ts';
import { ecrirePoste, fichiersDuPoste, prendreVerrou } from '../../src/poste/dossier.ts';
import { commandeEtat, reprendreSurLePoste, solder } from '../../src/poste/reprise.ts';
import type { Reprise } from '../../src/poste/reprise.ts';
import { SaisieInterrompue } from '../../src/poste/saisie.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { enCours, EnvoiImpossible, SCHEMA_ENVOI } from '../../src/publieur/envoi.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { ajouterPublication, lireApprobations, lirePublications } from '../../src/publieur/registres.ts';
import type { Point } from '../../src/publieur/registres.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';
import { enLigne } from '../publieur/aidesRecuperer.ts';
import { banc, depasse, duJournal, enSuspens, JOUR, panne, POSTE, refusDuSite, saisie } from './aidesPoste.ts';
import type { Banc, Page } from './aidesPoste.ts';

/** `avantReprendre` : un crochet que le test arme pour agir entre les deux lectures de `enCours` ; le reste passe tel quel. */
const hook = vi.hoisted(() => ({ avantReprendre: undefined as undefined | (() => void) }));
vi.mock('../../src/publieur/envoi.ts', async (original) => {
  const m = await original<typeof import('../../src/publieur/envoi.ts')>();
  return { ...m, reprendre: (ctx: Parameters<typeof m.reprendre>[0]) => { hook.avantReprendre?.(); return m.reprendre(ctx); } };
});

const ARRIVEE = point(44, L(1));
const registre = (d: string) => lirePublications(d).map((l) => `${l.numero} ${l.resultat}`);
const decision = (d: string) => lireApprobations(d).at(-1)?.decision;

const AU_DELA = point(45, L(0));
const AILLEURS = point(44, L(0));
/** Le faux terminal de la question « solder » : il garde chaque question, et répond `mot`. */
const clavier = (mot: string | undefined, estTerminal = true) => {
  const questions: string[] = [];
  return { questions, estTerminal, demander: async (q: string) => (questions.push(q), mot) };
};

describe('table P : après reprendre (§ 4.8)', () => {
  it('P0 : aucun envoi en cours : libre, aucune requête', async () => {
    const b = banc();
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'libre' });
    expect([b.site.s.etats, b.site.s.envois]).toEqual([0, 0]);
  });

  it('P1 : renvoyé et confirmé : confirme, un seul envoi', async () => {
    const b = await enSuspens('marque');
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'confirme', texte: 'la publication n° 44, restée en suspens, est confirmée' });
    expect([registre(b.d), b.site.s.envois, enCours(b.d)]).toEqual([['44 applique'], 1, []]);
  });

  it('P2 : refusé par le site : abandonne, avec le code du site, dans le texte du poste et non celui de l’atelier (C2-3)', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = refusDuSite(409, 'depart');
    const p = await reprendreSurLePoste(b.ctx);
    expect(p).toEqual({ sortie: 'abandonne', texte: 'l’envoi n° 44 n’est pas en ligne (depart)' });
    // L'alerte de l'atelier part au port (le journal d'erreurs du poste) ; le terminal n'en redit rien.
    expect(b.o.ports.vues.filter((v) => v.startsWith('abandon : '))).toHaveLength(1);
    expect(registre(b.d)).toEqual(['44 depart']);
  });

  it('P2 : l’approbation a expiré avant le marquage : abandonne, sans code du site', async () => {
    const b = await enSuspens('ecrit');
    b.horloge.t = T0 + JOUR + 1000;
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'abandonne', texte: 'l’envoi n° 44 n’est pas en ligne (approbation expirée)' });
    expect([enCours(b.d), b.site.s.envois]).toEqual([[], 0]);
  });

  it('P3 : le corps abîmé après le marquage, l’arrivée non prouvée : soldable, avec le texte de l’exception et l’envoi', async () => {
    const b = await enSuspens('marque');
    rmSync(b.envoi('.corps.gz'));
    const p = await reprendreSurLePoste(b.ctx);
    expect(p).toMatchObject({ sortie: 'soldable', envoi: { envoiId: b.id, apres: ARRIVEE } });
    expect((p as { texte: string }).texte).toBe(`envoi ${b.id} : son corps écrit est abîmé (absent) : à réécrire depuis la préparation 43-${b.r.approbation.lotSha256.slice(0, 12)}, que le SHA-256 écrit dans envois/${b.id}.json vérifie`);
    expect([registre(b.d), b.site.s.envois, enCours(b.d)]).toEqual([[], 0, [b.id]]);
  });

  it('P3b : l’export abîmé, et etat dit arrivée : casse, jamais soldable (l’arrivée est prouvée)', async () => {
    const b = await enSuspens('marque');
    writeFileSync(b.envoi('.export.gz'), 'abîmé');
    b.site.s.point = ARRIVEE;
    expect(await reprendreSurLePoste(b.ctx)).toEqual({
      sortie: 'casse', texte: `l’envoi n° 44 est en ligne, mais sa copie sur ce poste est abîmée. Déplace envois/${b.id}.* hors du dossier, puis relance ; la publication reste en ligne`,
    });
    expect([registre(b.d), enCours(b.d)]).toEqual([[], [b.id]]);
  });

  it.each([
    ['une EnvoiImpossible : P3a', () => new EnvoiImpossible('panne du test'), (id: string) => `l’envoi n° 44 est déjà au registre (confirmé), il reste un fichier à finir. Déplace envois/${id}.* hors du dossier, puis relance`],
    ['une autre erreur : P10', () => new Error('disque plein \u001b[2J'), () => 'disque plein \\u{1b}[2J'],
    ['un texte levé : P10', () => 'disque plein', () => 'disque plein'],
  ])('exception après la ligne de confirmation, %s : casse, registre intact, jamais soldable', async (_n, erreur, texte) => {
    const b = await enSuspens('ligne');
    const apres = (x: Etape): void => { if (x === 'evenements') throw erreur(); };
    expect(await reprendreSurLePoste({ ...b.ctx, apres })).toEqual({ sortie: 'casse', texte: texte(b.id) });
    expect([registre(b.d), enCours(b.d), b.site.s.envois]).toEqual([['44 applique'], [b.id], 1]);
  });

  it('P3a : un registre restauré qui a déjà le refus de l’envoi : casse « abandonné », avant même de regarder le marquage', async () => {
    const b = await enSuspens('ecrit');
    const e = SCHEMA_ENVOI.parse(JSON.parse(readFileSync(b.envoi('.json'), 'utf8')));
    ajouterPublication(b.d, { numero: 44, type: 'lot', motif: 'publication', base: e.base, apres: e.apres, envoiId: e.envoiId, approbationId: e.approbationId, cleId: POSTE.cleId, resultat: 'depart', dureeMs: 1, le: new Date(T0).toISOString() });
    expect(await reprendreSurLePoste(b.ctx)).toEqual({
      sortie: 'casse', texte: `l’envoi n° 44 est déjà au registre (abandonné), il reste un fichier à finir. Déplace envois/${b.id}.* hors du dossier, puis relance`,
    });
    expect([registre(b.d), decision(b.d)]).toEqual([['44 depart'], 'approuvee']);
  });

  it('P4 : le corps abîmé avant le marquage : casse, rien n’est parti, l’approbation reste approuvée', async () => {
    const b = await enSuspens('ecrit');
    rmSync(b.envoi('.corps.gz'));
    expect(await reprendreSurLePoste(b.ctx)).toEqual({
      sortie: 'casse', texte: `fichier d’envoi abîmé : rien n’est parti. Déplace envois/${b.id}.* hors du dossier, puis relance : l’outil refera une approbation`,
    });
    expect([decision(b.d), b.site.s.envois]).toEqual(['approuvee', 0]);
  });

  it('P5 : envois/<id>.json illisible : casse, son chemin, aucune requête', async () => {
    const b = await enSuspens('ecrit');
    writeFileSync(b.envoi('.json'), '{');
    const etats = b.site.s.etats;
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'casse', texte: `fichier abîmé : ${b.envoi('.json')}. Déplace-le hors de envois/, puis relance` });
    expect([b.site.s.etats - etats, b.site.s.envois, decision(b.d)]).toEqual([0, 0, 'approuvee']);
  });

  it('P6 : encore en cours, etat sans réponse : attendre', async () => {
    const b = await enSuspens('marque');
    b.site.s.etat = panne;
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'attendre', texte: 'le site ne répond pas : on ne sait pas si l’envoi n° 44 est arrivé. Relance' });
    expect([enCours(b.d), b.site.s.envois]).toEqual([[b.id], 0]);
  });

  it.each([
    [3, 'le site est au modèle 3, ton clone au modèle 2 : mets ton clone à jour, puis relance'],
    [0, 'le site est au modèle 0, ton clone au modèle 2 : attends sa mise en service, puis relance'],
  ])('P7 : encore en cours, le site au modèle %i : attendre, le texte de texteDuModele', async (modele, texte) => {
    const b = await enSuspens('marque');
    b.site.s.reponse = panne;
    b.site.s.plus = { modele };
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'attendre', texte });
  });

  it('P8 : encore en cours, etat avant l’arrivée : attendre, « relance la même commande »', async () => {
    const b = await enSuspens('marque');
    b.site.s.reponse = panne;
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'attendre', texte: 'l’envoi n° 44 n’est pas encore confirmé : relance la même commande' });
    expect(enCours(b.d)).toEqual([b.id]);
  });

  it('P10 : une panne pendant la table S : casse, son texte, rien d’écrit au registre', async () => {
    // Le registre devient un dossier pendant la lecture du journal : l'écriture de l'abandon (S3) échoue.
    const b = await depasse(AU_DELA, { 43: ({ d }) => (rmSync(chemins(d).publications, { force: true }), mkdirSync(chemins(d).publications), { suite: false, publications: [] }) });
    expect(await reprendreSurLePoste(b.ctx)).toMatchObject({ sortie: 'casse' });
    expect([enCours(b.d), b.site.s.envois]).toEqual([[b.id], 0]);
  });

  it('P10 : deux envois à la fois : casse, son texte, aucun effet', async () => {
    const b = await enSuspens('ecrit');
    copyFileSync(b.envoi('.json'), join(chemins(b.d).envois, 'autre.json'));
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'casse', texte: `deux envois non terminés à la fois (${[b.id, 'autre'].sort().join(', ')}) : impossible (D9)` });
    expect([decision(b.d), b.site.s.envois, enCours(b.d).length]).toEqual(['approuvee', 0, 2]);
  });

  it('P0 : l’envoi a quitté envois/ entre les deux lectures : libre, sans exception', async () => {
    const b = await enSuspens('marque');
    hook.avantReprendre = () => rmSync(join(chemins(b.d).envois, `${b.id}.json`));
    try {
      expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'libre' });
    } finally {
      hook.avantReprendre = undefined;
    }
    expect([enCours(b.d), b.site.s.envois]).toEqual([[], 0]);
  });

  it('P10 : le registre des publications abîmé : casse, aucun effet', async () => {
    const b = await enSuspens('marque');
    writeFileSync(chemins(b.d).publications, 'abîmé\n');
    const p = await reprendreSurLePoste(b.ctx);
    expect(p.sortie).toBe('casse');
    expect([readFileSync(chemins(b.d).publications, 'utf8'), b.site.s.envois, enCours(b.d)]).toEqual(['abîmé\n', 0, [b.id]]);
  });

  it('P10 : le registre illisible pendant la lecture de P3 : casse, jamais soldable', async () => {
    const b = await enSuspens('ecrit');
    const apres = (x: Etape): void => {
      if (x !== 'marque') return;
      writeFileSync(chemins(b.d).publications, 'abîmé\n');
      throw new EnvoiImpossible('panne du test');
    };
    expect(await reprendreSurLePoste({ ...b.ctx, apres })).toEqual({ sortie: 'casse', texte: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' });
    expect([decision(b.d), b.site.s.envois]).toEqual(['utilisee', 0]);
  });
});

describe('table S : le site a dépassé l’envoi (P9, § 4.8)', () => {
  const trouve = (apres: Point) => ({ id }: { id: string }): Page => ({ suite: false, publications: [duJournal(44, id, apres)] });
  const autres: Record<number, Page> = {
    43: { suite: true, publications: [duJournal(44, 'atelier-44', AILLEURS)] },
    44: { suite: false, publications: [duJournal(45, 'atelier-45', AU_DELA)] },
  };
  const S4 = 'le site a publié après l’envoi n° 44, et son journal ne dit pas s’il est arrivé';

  it('S1 : trouvé, même arrivée : confirme, sans alerte de copie ni d’instantané, rien d’envoyé', async () => {
    const b = await depasse(AU_DELA, { 43: trouve(ARRIVEE) });
    expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'confirme', texte: 'la publication n° 44, restée en suspens, est confirmée' });
    expect([registre(b.d), enCours(b.d), b.site.s.envois, b.depuis]).toEqual([['44 applique'], [], 0, [43]]);
    expect(b.o.ports.vues.filter((v) => /^(copie|instantane) : /.test(v))).toEqual([]);
  });

  it('S1b : trouvé, même arrivée, et confirmer lève : casse avec le texte de P3b, jamais soldable', async () => {
    const b = await depasse(AU_DELA, { 43: trouve(ARRIVEE) });
    const apres = (x: Etape): void => { if (x === 'export') throw new EnvoiImpossible('disque plein'); };
    expect(await reprendreSurLePoste({ ...b.ctx, apres })).toEqual({
      sortie: 'casse', texte: `l’envoi n° 44 est en ligne, mais sa copie sur ce poste est abîmée. Déplace envois/${b.id}.* hors du dossier, puis relance ; la publication reste en ligne`,
    });
    expect([registre(b.d), enCours(b.d)]).toEqual([[], [b.id]]);
  });

  it('S2 : trouvé, autre arrivée : abandonne « arrivee-autre », son propre texte, l’alerte au journal d’erreurs', async () => {
    const b = await depasse(AU_DELA, { 43: trouve(AILLEURS) });
    expect(await reprendreSurLePoste(b.ctx)).toEqual({
      sortie: 'abandonne', texte: 'l’envoi n° 44 est au journal du site, mais avec une autre arrivée : il est classé non confirmé, et l’alerte est au journal d’erreurs',
    });
    expect([registre(b.d), enCours(b.d), b.site.s.envois]).toEqual([['44 arrivee-autre'], [], 0]);
    expect(b.o.ports.vues.filter((v) => v.startsWith('abandon : '))).toHaveLength(1);
  });

  it.each([['au-delà', AU_DELA], ['ailleurs', AILLEURS]])(
    'S3 : le site %s, l’envoi absent d’un journal lu en entier : abandonne « envoi-depasse », puis le poste est libre (revenir et corriger restent possibles)',
    async (_n, ou) => {
      const b = await depasse(ou, autres);
      expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'abandonne', texte: 'l’envoi n° 44 n’est jamais arrivé : le site a publié autre chose' });
      expect([registre(b.d), b.depuis, b.site.s.envois]).toEqual([['44 envoi-depasse'], [43, 44], 0]);
      expect(await reprendreSurLePoste(b.ctx)).toEqual({ sortie: 'libre' });
    },
  );

  it.each([
    ['journal sans réponse, au-delà', AU_DELA, {}, [43]],
    ['journal sans réponse, ailleurs', AILLEURS, {}, [43]],
    ['page vide qui annonce une suite', AU_DELA, { 43: { suite: true, publications: [] } }, [43]],
    ['lecture interrompue à la deuxième page', AU_DELA, { 43: autres[43] }, [43, 44]],
    ['un numéro qui ne suit pas', AU_DELA, { 43: { suite: false, publications: [duJournal(43, 'atelier-43')] } }, [43]],
    ['un numéro qui n’est pas celui de son arrivée', AU_DELA, { 43: { suite: false, publications: [duJournal(44, 'atelier-44', AU_DELA)] } }, [43]],
  ] as const)('S4 : %s : soldable, l’envoi porté, rien d’écrit ni d’envoyé', async (_n, ou, pages, depuis) => {
    const b = await depasse(ou, pages as Record<number, Page>);
    const p = await reprendreSurLePoste(b.ctx);
    expect(p).toMatchObject({ sortie: 'soldable', texte: S4, envoi: { envoiId: b.id, apres: ARRIVEE } });
    expect([registre(b.d), enCours(b.d), b.site.s.envois, b.depuis]).toEqual([[], [b.id], 0, depuis]);
  });
});

describe('« solder » (§ 4.8, D15) : la question de soldable', () => {
  const soldable = async () => {
    const b = await depasse(AU_DELA, {});
    return { ...b, p: (await reprendreSurLePoste(b.ctx)) as Extract<Reprise, { sortie: 'soldable' }> };
  };

  it('« solder » : la question du plan, une ligne « solde-sans-preuve », rien d’envoyé, le poste libre', async () => {
    const b = await soldable();
    const t = clavier(' solder ');
    expect(await solder(b.ctx, b.p, t)).toEqual({ sortie: 'abandonne', texte: 'l’envoi n° 44 est classé non confirmé (solde-sans-preuve)' });
    expect(t.questions).toEqual(['Cet envoi ne repartira plus, mais on ne sait pas s’il est arrivé. Tape « solder » pour le classer non confirmé et continuer : ']);
    expect([registre(b.d), enCours(b.d), b.site.s.envois]).toEqual([['44 solde-sans-preuve'], [], 0]);
  });

  it.each([['un autre mot', clavier('oui')], ['le délai ou la fin de saisie', clavier(undefined)], ['pas de terminal', clavier('solder', false)]])(
    '%s : toujours soldable, rien d’écrit',
    async (_n, t) => {
      const b = await soldable();
      expect(await solder(b.ctx, b.p, t)).toEqual(b.p);
      expect([registre(b.d), enCours(b.d), t.questions.length]).toEqual([[], [b.id], t.estTerminal ? 1 : 0]);
    },
  );

  it('le registre relu a déjà une ligne pour l’envoi : casse (P3a), rien d’écrit', async () => {
    const b = await soldable();
    const e = b.p.envoi;
    ajouterPublication(b.d, { numero: 44, type: 'lot', motif: 'publication', base: e.base, apres: e.apres, envoiId: e.envoiId, approbationId: e.approbationId, cleId: POSTE.cleId, resultat: 'applique', dureeMs: 1, le: new Date(T0).toISOString() });
    expect(await solder(b.ctx, b.p, clavier('solder'))).toEqual({
      sortie: 'casse', texte: `l’envoi n° 44 est déjà au registre (confirmé), il reste un fichier à finir. Déplace envois/${b.id}.* hors du dossier, puis relance`,
    });
    expect([registre(b.d), enCours(b.d)]).toEqual([['44 applique'], [b.id]]);
  });

  it('le registre relu est illisible : casse, son texte, rien d’écrit', async () => {
    const b = await soldable();
    writeFileSync(chemins(b.d).publications, 'abîmé\n');
    expect(await solder(b.ctx, b.p, clavier('solder'))).toEqual({ sortie: 'casse', texte: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' });
    expect([readFileSync(chemins(b.d).publications, 'utf8'), enCours(b.d)]).toEqual(['abîmé\n', [b.id]]);
  });
});

/** Le poste prêt pour `etat` : son `poste.json`, sa clé, et les options de la commande. */
function pourEtat(b: Banc) {
  ecrirePoste(b.d, POSTE);
  const s = saisie();
  const { poste: _p, ...o } = b.o;
  return { o, s, sortie: () => s.ecrit.at(-1) };
}
const EN_LIGNE_43 = `En ligne : n° 43 (${point(43, L(0)).empreinte.slice(0, 8)}), publiée à une date inconnue. Service : ok.`;
const EN_LIGNE_44 = `En ligne : n° 44 (${ARRIVEE.empreinte.slice(0, 8)}), publiée à une date inconnue. Service : ok.`;
const journalAvec44 = () => Response.json({ v: 1, suite: false, publications: [enLigne({ type: 'lot', base: point(43, L(0)), apres: ARRIVEE })] });

describe('etat : E0 et E1, avant toute requête', () => {
  it('E0 : pas de terminal : SaisieInterrompue (sortie 2), jugé avant poste.json, aucune requête', async () => {
    const b = banc();
    const e = pourEtat(b);
    rmSync(fichiersDuPoste(b.d).poste);
    await expect(commandeEtat(e.o, { ...e.s, entree: new PassThrough() })).rejects.toBeInstanceOf(SaisieInterrompue);
    expect(b.site.s.etats).toBe(0);
  });

  it('E0 : une clé sans poste.json : sortie 2, « déplace cle.pem, puis relance cle creer »', async () => {
    const b = banc();
    const e = pourEtat(b);
    rmSync(fichiersDuPoste(b.d).poste);
    const x = await commandeEtat(e.o, e.s).catch((y: unknown) => y);
    expect(x).toBeInstanceOf(CleRefusee);
    expect((x as Error).message).toBe(`poste.json : absent : une clé sans poste.json : déplace ${fichiersDuPoste(b.d).cle}, puis relance reco-poste cle creer`);
    expect([b.site.s.etats, e.s.ecrit]).toEqual([0, []]);
  });

  it.each([
    ['ni poste.json ni clé', (d: string) => { rmSync(fichiersDuPoste(d).poste); rmSync(fichiersDuPoste(d).cle); }, 'poste.json : absent : lance reco-poste cle creer'],
    ['poste.json sans clé', (d: string) => rmSync(fichiersDuPoste(d).cle), (d: string) => `${fichiersDuPoste(d).cle} : absente : lance reco-poste cle creer`],
  ])('E0 : %s : sortie 2, la phrase n’est pas demandée', async (_n, casser, texte) => {
    const b = banc();
    const e = pourEtat(b);
    casser(b.d);
    const x = await commandeEtat(e.o, e.s).catch((y: unknown) => y);
    expect(x).toBeInstanceOf(CleRefusee);
    expect((x as Error).message).toBe(typeof texte === 'string' ? texte : texte(b.d));
    expect(e.s.ecrit).toEqual([]);
  });

  it('E1 : une phrase fausse : CleRefusee (sortie 2), aucune requête', async () => {
    const b = banc();
    const e = pourEtat(b);
    await expect(commandeEtat(e.o, saisie('publier', 'une phrase fausse du test'))).rejects.toBeInstanceOf(CleRefusee);
    expect(b.site.s.etats).toBe(0);
  });
});

describe('etat : E2, le verrou et la table P', () => {
  it('E2 : un envoi en cours, verrou tenu : le texte de C1, aucune reprise ni renvoi, la suite continue', async () => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    prendreVerrou(b.d, () => T0, 4242);
    expect(await commandeEtat(e.o, e.s)).toBe(0);
    expect(e.sortie()).toBe(`une commande tient le verrou : ${fichiersDuPoste(b.d).verrou} (PID 4242, depuis ${new Date(T0).toISOString()}). Vérifie qu’aucune commande reco-poste ne tourne, efface ce fichier, puis relance\n${EN_LIGNE_43}\n`);
    expect([b.site.s.envois, enCours(b.d), existsSync(fichiersDuPoste(b.d).verrou)]).toEqual([0, [b.id], true]);
  });

  it('E2 : une autre panne du verrou remonte (F4), sans reprise ni renvoi', async () => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    let appels = 0;
    // Seule la pose du verrou voit une heure impossible : avalée, la commande irait au bout.
    const horloge = (): number => (appels++ === 0 ? Number.NaN : T0);
    await expect(commandeEtat({ ...e.o, horloge }, e.s)).rejects.toBeInstanceOf(RangeError);
    expect([b.site.s.envois, enCours(b.d), existsSync(fichiersDuPoste(b.d).verrou)]).toEqual([0, [b.id], false]);
  });

  it('E2 : aucun envoi en cours : le verrou n’est pas pris (un verrou tenu ne se dit pas)', async () => {
    const b = banc();
    const e = pourEtat(b);
    prendreVerrou(b.d, () => T0, 4242);
    expect(await commandeEtat(e.o, e.s)).toBe(0);
    expect(e.sortie()).toBe(`${EN_LIGNE_43}\n`);
  });

  it('E2 : un envoi en cours, verrou libre : la table P sous le verrou, puis rendu ; confirme, puis E5 et E7 : 0', async () => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    b.site.s.journal = journalAvec44;
    expect(await commandeEtat(e.o, e.s)).toBe(0);
    expect(e.sortie()).toBe(`la publication n° 44, restée en suspens, est confirmée\n${EN_LIGNE_44}\nTa dernière publication (n° 44) : présente dans l’historique du site.\n`);
    expect([b.site.s.envois, existsSync(fichiersDuPoste(b.d).verrou)]).toEqual([1, false]);
  });

  it('un retour coupé repris par etat n’échoue pas sur l’export du départ (contexteDuPoste)', async () => {
    const b = await enSuspens('ecrit', 'complet');
    const e = pourEtat(b);
    await commandeEtat(e.o, e.s);
    expect(e.sortie()).toMatch(/^la publication n° 45, restée en suspens, est confirmée\n/);
    expect(registre(b.d)).toEqual(['45 applique']);
  });

  it.each([
    ['attendre', (b: Banc) => { b.site.s.reponse = panne; }, 'l’envoi n° 44 n’est pas encore confirmé : relance la même commande'],
    ['casse', (b: Banc & { envoi: (s: string) => string }) => writeFileSync(b.envoi('.json'), '{'), ''],
    ['soldable', (b: Banc & { envoi: (s: string) => string }) => rmSync(b.envoi('.corps.gz')), ' ; relance reco-poste corriger ou reco-poste revenir pour le solder'],
  ])('table P %s : le dit, puis E3 à E9, et sort en 1', async (_n, casser, texte) => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    casser(b);
    expect(await commandeEtat(e.o, e.s)).toBe(1);
    const lignes = (e.sortie() as string).split('\n');
    expect(lignes.slice(1)).toEqual([EN_LIGNE_43, '']);
    if (_n === 'casse') expect(lignes[0]).toMatch(/^fichier abîmé : /);
    else expect(lignes[0].endsWith(texte)).toBe(true);
  });
});

describe('etat : E3 à E9, et le code le plus grave', () => {
  it('E3 : etat sans réponse : sa cause, sortie 1', async () => {
    const b = banc();
    const e = pourEtat(b);
    b.site.s.etat = panne;
    expect(await commandeEtat(e.o, e.s)).toBe(1);
    expect(e.sortie()).toMatch(/^Le site n’a pas donné son état : /);
  });

  it('E8 : la publication confirmée absente du journal : « ABSENTE », sortie 0', async () => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    expect(await commandeEtat(e.o, e.s)).toBe(0);
    expect(e.sortie()).toMatch(/\nTa dernière publication \(n° 44\) : ABSENTE de l’historique du site : pour la republier : reco-poste revenir 44 --export <chemin>\n$/);
  });

  it('E9 : le journal sans réponse : « non vérifiée », sortie 1', async () => {
    const b = await enSuspens('marque');
    const e = pourEtat(b);
    b.site.s.journal = panne;
    expect(await commandeEtat(e.o, e.s)).toBe(1);
    expect(e.sortie()).toMatch(/\nTa dernière publication \(n° 44\) : non vérifiée : le journal du site ne répond pas \(.+\)\n$/);
  });
});
