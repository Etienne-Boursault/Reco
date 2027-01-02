/**
 * Préparer, approuver et envoyer depuis le poste (plan PR-07c § 4.3 C11 à C18, § 4.5 ; PR07c-D1 à D4). Aucun vrai site,
 * aucune vraie clé : une clé jetable, le vrai client scellé, et un faux `fetch` qui répond dans les formes du site
 * (`SCHEMA_ETAT` par `etatA`, les refus par leur code). Les attendus sont écrits en dur ou tirés des lignes du test (F6).
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { controlerTaille } from '../../src/lib/catalog/lot.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { clientDuPoste } from '../../src/poste/lecture.ts';
import { approuverSurLePoste, contexteDuPoste, envoyerSurLePoste, preparer } from '../../src/poste/publication.ts';
import type { Demande } from '../../src/poste/publication.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { enCours, EnvoiImpossible, reprendre } from '../../src/publieur/envoi.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { lireApprobations, lirePreparation, lirePublications } from '../../src/publieur/registres.ts';
import type { EtatLu } from '../../src/publieur/reponses.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';
import { PHRASE } from '../publieur/siteDeTest.ts';
import { approuve, banc, etatDe, JOUR, LIMITES, prepare, refusDuSite, saisie } from './aidesPoste.ts';
import type { Banc } from './aidesPoste.ts';

const approuvees = (d: string) => lireApprobations(d).filter((l) => l.decision === 'approuvee');
const preparations = (d: string): boolean => existsSync(join(d, 'preparations'));

describe('contexteDuPoste (PR07c-D1)', () => {
  it('pose toujours actif et sansRenouvellement, le cleId du poste et la source du client', () => {
    const { ctx, d } = banc();
    expect(ctx).toMatchObject({ dossier: d, cleId: 'poste-2026-11', source: 'un', actif: true, sansRenouvellement: true });
    expect(ctx.nouvelId()).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(contexteDuPoste({ ...banc().o, horloge: undefined }, ctx.client).horloge).toBe(Date.now);
  });
});

describe('preparer : C11 à C13, R10 à R13 (F17 : rien n’est écrit sur un refus)', () => {
  it('un lot : preparation.json, le corps et l’export écrits, du départ du site à l’arrivée', () => {
    const b = banc();
    const p = prepare(b);
    expect(p.arrivee).toEqual(point(44, L(1)));
    expect(lirePreparation(b.d, p.nom)).toMatchObject({ type: 'lot', motif: 'publication', depart: point(43, L(0)), arrivee: point(44, L(1)), rangs: { episodes: 0, identifiants: 0 }, caduques: [] });
    expect(['lot.json', 'export.gz'].map((f) => existsSync(join(chemins(b.d).construit(p.nom), f)))).toEqual([true, true]);
  });

  it('un retour : un complet de motif retour, au numéro demandé', () => {
    const b = banc('complet');
    const p = prepare(b);
    expect(lirePreparation(b.d, p.nom)).toMatchObject({ type: 'complet', motif: 'retour', depart: point(44, L(1)), arrivee: point(45, L(0)) });
  });

  const oeuvreHors = () => { const l = L(1); l.oeuvres = [{ ...l.oeuvres[0], intrus: 1 }, ...l.oeuvres.slice(1)]; return l; };
  const citationOrpheline = () => ({ ...L(0), citations: L(1).citations });
  it.each([
    ['une ligne hors de son schéma', (b: Banc) => ({ ...b.demande, arrivee: oeuvreHors() }), 'schema oeuvres'],
    ['une règle du site (citation sans épisode)', (b: Banc) => ({ ...b.demande, arrivee: citationOrpheline() }), 'citations c5'],
    ['un épisode qui sort sans commande (calculerLot)', (b: Banc) => ({ ...b.demande, depart: point(43, L(1)), lignesDepart: L(1), arrivee: L(0) }), 'episodes e5'],
    ['les plafonds du site, l’approbation jointe', (b: Banc) => ({ ...b.demande, etat: etatDe(point(43, L(0)), { limites: { ...LIMITES, compresse: 50 } }) }), 'au-delà de la limite 50'],
  ])('%s : refus en sortie 2, rien d’écrit', (_n, casser, attendu) => {
    const b = banc();
    const r = preparer(b.ctx, casser(b) as Demande);
    expect(r).toMatchObject({ issue: 'refus', sortie: 2 });
    expect((r as { texte: string }).texte).toContain(attendu);
    expect((r as { texte: string }).texte).toMatch(/rien n’est envoyé$/);
    expect(preparations(b.d)).toBe(false);
  });

  it('les plafonds se jugent l’approbation jointe : un corps nu juste à la limite est refusé', () => {
    const b = banc();
    const corps = JSON.parse(readFileSync(join(chemins(b.d).construit(prepare(b).nom), 'lot.json'), 'utf8')) as Parameters<typeof controlerTaille>[0];
    const nu = controlerTaille(corps, LIMITES, LIMITES).compresse.length;
    const c = banc();
    const r = preparer(c.ctx, { ...c.demande, etat: etatDe(point(43, L(0)), { limites: { ...LIMITES, compresse: nu } }) });
    expect(r).toMatchObject({ issue: 'refus', sortie: 2 });
    expect(preparations(c.d)).toBe(false);
  });

  it('un texte venu du site ne commande pas le terminal', () => {
    const b = banc();
    const l = L(1);
    l.oeuvres = [{ ...l.oeuvres[0], id: 'o\u001b[2J' }, ...l.oeuvres.slice(1)];
    const r = preparer(b.ctx, { ...b.demande, arrivee: l }) as { texte: string };
    expect(r.texte).toContain('o\\u{1b}[2J');
    expect(r.texte).not.toContain('\u001b');
  });
});

describe('approuverSurLePoste : « publier », la seconde phrase, etat relu, approuver (D3, D4, F17)', () => {
  it('approuve en méthode poste, sur le départ du site, après avoir relu etat par le client de la seconde phrase', async () => {
    const b = banc();
    const avant = b.site.s.etats;
    const r = await approuve(b);
    expect(b.site.s.etats).toBe(avant + 1);
    expect(r.approbation).toMatchObject({ methode: 'poste', decision: 'approuvee', base: point(43, L(0)), apres: point(44, L(1)), resume: 'corriger : 1 modification' });
    expect(r.ctx).toMatchObject({ actif: true, sansRenouvellement: true });
    expect(approuvees(b.d)).toHaveLength(1);
  });

  it('un autre mot que « publier » : sortie 2, ni phrase lue, ni etat, ni approbation', async () => {
    const b = banc();
    const s = saisie('non');
    const avant = b.site.s.etats;
    expect(await approuverSurLePoste(b.o, prepare(b), s)).toEqual({ issue: 'refus', sortie: 2, texte: 'abandonné à ta demande : rien n’est envoyé' });
    expect([s.demandes, b.site.s.etats - avant, approuvees(b.d).length]).toEqual([1, 0, 0]);
  });

  it('une seconde phrase fausse : CleRefusee (sortie 2), qui ne la cite pas ; aucune requête, aucune approbation', async () => {
    const b = banc();
    const avant = b.site.s.etats;
    const e = await approuverSurLePoste(b.o, prepare(b), saisie('publier', 'une phrase fausse du test')).catch((x: unknown) => x) as CleRefusee;
    expect(e).toBeInstanceOf(CleRefusee);
    expect(e.message).not.toContain('une phrase fausse');
    expect([b.site.s.etats - avant, approuvees(b.d).length]).toEqual([0, 0]);
  });

  it.each([
    ['le site a publié', { base: etatDe(point(44, L(1))).base, instantane: etatDe(point(44, L(1))).instantane }],
    ['ses plafonds ont changé', { limites: { ...LIMITES, compresse: 1000 } }],
    ['il refuse les publications', { publicationsPermises: false }],
    ['son modèle a changé', { modele: 3 }],
  ])('C16 : %s depuis C7 : on relit, aucune approbation', async (_n, plus) => {
    const b = banc();
    const p = prepare(b);
    b.site.s.plus = plus as Partial<EtatLu>;
    expect(await approuverSurLePoste(b.o, p, saisie())).toEqual({ issue: 'a-bouge', texte: 'le site a changé depuis ta lecture : rien n’est approuvé, on relit' });
    expect(approuvees(b.d)).toHaveLength(0);
  });

  it('C16 : etat sans réponse : sortie 1, aucune approbation', async () => {
    const b = banc();
    const p = prepare(b);
    b.site.s.plus = { v: 2 } as never; // hors de SCHEMA_ETAT : un défaut
    expect(await approuverSurLePoste(b.o, p, saisie())).toMatchObject({ issue: 'refus', sortie: 1 });
    expect(approuvees(b.d)).toHaveLength(0);
  });

  it('un corps abîmé après la préparation : approuver refuse en sortie 2, aucune approbation, rien d’envoyé', async () => {
    const b = banc();
    const p = prepare(b);
    const f = join(chemins(b.d).construit(p.nom), 'lot.json');
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), apres: { numero: 99, empreinte: p.arrivee.empreinte } }));
    const r = await approuverSurLePoste(b.o, p, saisie());
    expect(r).toMatchObject({ issue: 'refus', sortie: 2 });
    expect((r as { texte: string }).texte).toContain('ne porte pas le lot de preparation.json');
    expect([approuvees(b.d).length, b.site.s.envois]).toEqual([0, 0]);
  });

  it('une préparation disparue avant approuver : l’erreur du dossier remonte (F4), aucune approbation', async () => {
    const b = banc();
    const p = prepare(b);
    rmSync(chemins(b.d).preparation(p.nom));
    await expect(approuverSurLePoste(b.o, p, saisie())).rejects.toBeInstanceOf(ErreurDossier);
    expect(approuvees(b.d)).toHaveLength(0);
  });

  it('une approbation périmée n’est jamais réutilisée : rendue dans les 24 h, neuve après', async () => {
    const b = banc();
    const a = (await approuve(b)).approbation;
    b.horloge.t = T0 + 1000;
    expect((await approuve(b)).approbation.approbationId).toBe(a.approbationId);
    b.horloge.t = T0 + JOUR + 1000;
    expect((await approuve(b)).approbation.approbationId).not.toBe(a.approbationId);
  });

  it('une approbation usée par un envoi refusé n’est jamais réutilisée', async () => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = refusDuSite(409, 'depart');
    expect((await envoyerSurLePoste(r.ctx, r.approbation)).issue).toBe('conflit');
    expect((await approuve(b)).approbation.approbationId).not.toBe(r.approbation.approbationId);
  });
});

describe('envoyerSurLePoste : chaque ligne du § 4.5', () => {
  it('appliqué : sortie 0, le numéro, 8 signes, la clé ; le registre confirme, plus rien en cours', async () => {
    const b = banc();
    const r = await approuve(b);
    const e = point(44, L(1)).empreinte.slice(0, 8);
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toEqual({ issue: 'publiee', sortie: 0, numero: 44, texte: `Publication n° 44 (${e}) en ligne, scellée par poste-2026-11.` });
    expect(lirePublications(b.d).map((l) => l.resultat)).toEqual(['applique']);
    expect(enCours(b.d)).toEqual([]);
  });

  it('déjà appliqué : la même issue', async () => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = () => Response.json({ resultat: 'deja-applique', numero: 44, empreinte: point(44, L(1)).empreinte, copie: 'inchangee' });
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toMatchObject({ issue: 'publiee', sortie: 0, numero: 44 });
  });

  it.each([
    ['l’envoi coupé deux fois', () => { throw new TypeError('fetch failed'); }],
    ['le rythme du site', refusDuSite(429, 'rythme')],
    ['commit-incertain deux fois', refusDuSite(500, 'commit-incertain')],
  ])('%s : en suspens, sortie 1, « relance la même commande »', async (_n, reponse) => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = reponse;
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toEqual({ issue: 'en-suspens', sortie: 1, texte: 'on ne sait pas si l’envoi n° 44 est arrivé : relance la même commande' });
    expect(enCours(b.d)).toEqual([r.approbation.envoiId]);
    expect(lirePublications(b.d)).toEqual([]);
  });

  it.each([
    [3, 'le site est au modèle 3, ton clone au modèle 2 : mets ton clone à jour, puis relance'],
    [0, 'le site est au modèle 0, ton clone au modèle 2 : attends sa mise en service, puis relance'],
  ])('reessayer de cause modele, site au modèle %i : le texte de P7, sortie 1', async (modele, texte) => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = refusDuSite(409, 'modele', { modele });
    b.site.s.plus = { modele };
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toEqual({ issue: 'en-suspens', sortie: 1, texte });
  });

  it.each(['depart', 'approbation-perimee', 'base-en-retard', 'approbation-expiree'])('409 %s : la boucle du 409, son code au registre', async (code) => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = refusDuSite(409, code);
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toEqual({ issue: 'conflit', code, texte: 'le site a changé pendant ton envoi : rien n’est publié' });
    expect(lirePublications(b.d).map((l) => l.resultat)).toEqual([code]);
  });

  it('409 modele d’un corps ancien (abandonner) : la boucle du 409, sans parler du clone', async () => {
    const b = banc();
    const r = await approuve(b);
    const ctx = { ...r.ctx, client: { ...r.ctx.client, envoyer: async () => ({ conduite: 'abandonner' as const, code: 'modele' }) } };
    expect(await envoyerSurLePoste(ctx, r.approbation)).toEqual({ issue: 'conflit', code: 'modele', texte: 'le site a changé pendant ton envoi : rien n’est publié' });
  });

  it('autre défaut (cle-inconnue) : son code et son remède, sortie 1, sans le message du site', async () => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = refusDuSite(401, 'cle-inconnue', { detail: ['détail du site \u001b[2J'] });
    expect(await envoyerSurLePoste(r.ctx, r.approbation)).toEqual({
      issue: 'refus', sortie: 1,
      texte: 'le site refuse l’envoi n° 44 (cle-inconnue) : défaut, la clé de cet appareil n’est plus dans RECO_PUBLICATION_CLES du site : retirée du Manager ? ; rien n’est publié',
    });
  });

  it('409 vignettes-absentes (PR10-D13) : un refus en sortie 1 au remède donné par l’appelant, pas un conflit ; le code seul au registre', async () => {
    const b = banc();
    const r = await approuve(b);
    b.site.s.reponse = refusDuSite(409, 'vignettes-absentes', { nombre: 3, absentes: [{ nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: 'a'.repeat(64) }] });
    expect(await envoyerSurLePoste(r.ctx, r.approbation, 'remède donné par le test')).toEqual({ issue: 'refus', sortie: 1, texte: 'remède donné par le test ; rien n’est publié' });
    expect(lirePublications(b.d).map((l) => l.resultat)).toEqual(['vignettes-absentes']);
  });

  it('approbation expirée avant l’envoi : sortie 1, rien n’est publié, aucune requête, etat non relu', async () => {
    const b = banc();
    const r = await approuve(b);
    b.horloge.t = T0 + JOUR + 1000;
    const avant = b.site.s.etats;
    const i = await envoyerSurLePoste(r.ctx, r.approbation);
    expect(i).toMatchObject({ issue: 'refus', sortie: 1 });
    expect((i as { texte: string }).texte).toBe('l’envoi n° 44 n’est pas parti : relance la commande');
    expect([b.site.s.envois, b.site.s.etats - avant]).toEqual([0, 0]);
  });

  it('exception avant le marquage (export abîmé) : sortie 1, « rien n’est parti », aucune requête, approbation intacte', async () => {
    const b = banc();
    const r = await approuve(b);
    writeFileSync(join(chemins(b.d).construit(`43-${r.approbation.lotSha256.slice(0, 12)}`), 'export.gz'), 'abîmé');
    const i = await envoyerSurLePoste(r.ctx, r.approbation);
    expect(i).toMatchObject({ issue: 'refus', sortie: 1 });
    expect((i as { texte: string }).texte).toMatch(/export illisible.* : rien n’est parti$/);
    expect([b.site.s.envois, lireApprobations(b.d).at(-1)?.decision]).toEqual([0, 'approuvee']);
  });

  it('exception après le marquage : sortie 1, « en suspens : relance »', async () => {
    const b = banc();
    const r = await approuve(b);
    const apres = (x: Etape): void => { if (x === 'marque') throw new EnvoiImpossible('panne du test'); };
    expect(await envoyerSurLePoste({ ...r.ctx, apres }, r.approbation)).toEqual({ issue: 'en-suspens', sortie: 1, texte: 'panne du test : l’envoi n° 44 est en suspens : relance la même commande' });
    expect(lireApprobations(b.d).at(-1)?.decision).toBe('utilisee');
  });
});

describe('une coupure après chaque étape, sur un retour du poste, se reprend sans double envoi (D1, D2)', () => {
  it.each(['ecrit', 'marque', 'export', 'ligne', 'evenements', 'renouvellement', 'deplacement'] as Etape[])('coupure après %s', async (etape) => {
    const b = banc('complet');
    const r = await approuve(b);
    const apres = (x: Etape): void => { if (x === etape) throw new Error('coupure du test'); };
    await expect(envoyerSurLePoste({ ...r.ctx, apres }, r.approbation)).rejects.toThrow('coupure du test');
    await reprendre(contexteDuPoste(b.o, clientDuPoste({ ...b.o, phrase: PHRASE })));
    expect(lirePublications(b.d).map((l) => [l.numero, l.resultat])).toEqual([[45, 'applique']]);
    expect([b.site.s.envois, enCours(b.d).length, existsSync(join(b.d, 'evenements-episodes.jsonl'))]).toEqual([1, 0, false]);
  });
});
