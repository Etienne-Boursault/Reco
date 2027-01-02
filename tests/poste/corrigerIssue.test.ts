/**
 * `corriger`, l'issue de l'envoi et la boucle du 409 (plan PR-07c § 4.5 ; PR07c-D9 : un 409 ne republie jamais seul).
 * Le faux site de `aidesPoste.ts` : `devance` y fait passer une autre publication avant chaque envoi refusé. La boucle
 * est bornée deux fois dans le banc : `devance` n'arme qu'un nombre fini de 409, et `lancer` lève au-delà de huit
 * questions. Les attendus sont écrits en dur (F6).
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { fichiersDuPoste } from '../../src/poste/dossier.ts';
import { lireApprobations } from '../../src/publieur/registres.ts';
import { point } from '../bdd/aidesAppliquer.ts';
import { lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { banc, devance, lancer, refusDuSite } from './aidesPoste.ts';
import type { Banc, Mots } from './aidesPoste.ts';

const TITRE_A = { table: 'oeuvres', id: 'a', champ: 'title', avant: 'Œuvre a', apres: 'Neuf' };
const RIEN = 'le site a changé pendant ton envoi : rien n’est publié';
/** Les œuvres a à d, les titres de `titres` changés. */
const titres = (t: Record<string, string>): Lignes => lignes({ oeuvres: ['a', 'b', 'c', 'd'].map((id) => oeuvreL(id, t[id] === undefined ? {} : { title: t[id] })) });
const AUTRE_A = titres({ a: 'Autre a' });
const AUTRE_B = titres({ b: 'Autre b' });

/** Un export servi sous un autre numéro que celui de l'état : `lireExportVerifie` rend `autre-numero`. */
const autreNumero = () => new Response(ecrireExport(titres({})).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '99', 'x-reco-empreinte': empreinte(titres({})) } });

const decisions = (b: Banc) => lireApprobations(b.d).map((a) => [a.approbationId, a.decision]);
const auVerrou = (b: Banc) => existsSync(fichiersDuPoste(b.d).verrou);
const occurrences = (texte: string, motif: string) => texte.split(motif).length - 1;

describe('la boucle du 409 (§ 4.5)', () => {
  it('un champ que l’autre publication a changé aussi : 2, les deux valeurs, rien d’autre d’envoyé ni d’approuvé', async () => {
    const b = banc();
    devance(b, [AUTRE_A]);
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.questions.length, b.site.s.envois, occurrences(r.texte, RIEN)]).toEqual([2, 1, 1, 1]);
    expect(r.lignes.slice(-2)).toEqual([RIEN, 'ligne 1 : oeuvres a, title : en ligne « Autre a », ton fichier attendait « Œuvre a » pour écrire « Neuf » : rien n’est envoyé']);
    expect([b.site.s.point, decisions(b).map((x) => x[1]), auVerrou(b)]).toEqual([point(44, AUTRE_A), ['approuvee', 'utilisee'], false]);
  });

  it('un autre champ : le lot recalculé sur le n° 44, remontré, redemandé, approuvé à neuf ; les deux changements gardés', async () => {
    const b = banc();
    devance(b, [AUTRE_B]);
    const r = await lancer(b, [TITRE_A]);
    const fin = titres({ a: 'Neuf', b: 'Autre b' });
    expect([r.code, r.questions.length, b.site.s.envois, occurrences(r.texte, RIEN), occurrences(r.texte, '1 modification :')]).toEqual([0, 2, 2, 1, 2]);
    expect(r.texte).toContain(`${RIEN}\nEn ligne : n° 44 (${empreinte(AUTRE_B).slice(0, 8)}), publiée à une date inconnue. Service : ok.\n`);
    expect(r.lignes.slice(-2)).toEqual([`Publication n° 45 (${empreinte(fin).slice(0, 8)}) en ligne, scellée par poste-2026-11.`, 'L’atelier la récupérera à sa prochaine vérification.']);
    const [premiere, seconde] = lireApprobations(b.d).filter((a) => a.decision === 'approuvee').map((a) => a.approbationId);
    expect(decisions(b)).toEqual([[premiere, 'approuvee'], [premiere, 'utilisee'], [seconde, 'approuvee'], [seconde, 'utilisee']]);
    expect([premiere === seconde, b.site.s.point, auVerrou(b)]).toEqual([false, point(45, fin), false]);
  });

  it('deux 409 de suite : trois « publier », trois approbations distinctes, trois envois, puis publié au n° 46', async () => {
    const b = banc();
    devance(b, [AUTRE_B, titres({ b: 'Autre b', c: 'Autre c' })]);
    const r = await lancer(b, [TITRE_A]);
    const ids = new Set(lireApprobations(b.d).map((a) => a.approbationId));
    expect([r.code, r.questions.length, b.site.s.envois, occurrences(r.texte, RIEN), ids.size]).toEqual([0, 3, 3, 2, 3]);
    expect(b.site.s.point).toEqual(point(46, titres({ a: 'Neuf', b: 'Autre b', c: 'Autre c' })));
  });

  it.each(['approbation-perimee', 'base-en-retard', 'approbation-expiree'])('409 %s : la même boucle, publié au second « publier »', async (code) => {
    const b = banc();
    devance(b, [AUTRE_B], code);
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.questions.length, b.site.s.envois, occurrences(r.texte, RIEN)]).toEqual([0, 2, 2, 1]);
  });

  it('« non » au tour d’après le 409 : 2, rien de plus d’approuvé ni d’envoyé, le verrou rendu', async () => {
    const b = banc();
    devance(b, [AUTRE_B]);
    const mots: Mots = {};
    mots.aPublier = () => { if (b.site.s.envois === 1) mots.publier = 'non'; };
    const r = await lancer(b, [TITRE_A], mots);
    expect([r.code, r.lignes.at(-1), r.questions.length, b.site.s.envois]).toEqual([2, 'abandonné à ta demande : rien n’est envoyé', 2, 1]);
    expect([decisions(b).map((x) => x[1]), auVerrou(b)]).toEqual([['approuvee', 'utilisee'], false]);
  });

  it('un 409 rend son second tour à l’export : un autre numéro au tour d’après est relu, et l’envoi passe (0)', async () => {
    const b = banc();
    devance(b, [AUTRE_B]);
    let lus = 0;
    b.site.s.export = () => (++lus % 2 === 1 ? autreNumero() : undefined);
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.questions.length, b.site.s.envois, b.site.s.exports]).toEqual([0, 2, 2, 4]);
  });

  it('une seconde phrase fausse au tour d’après le 409 : CleRefusee, rien de plus d’envoyé, le verrou rendu', async () => {
    const b = banc();
    devance(b, [AUTRE_B]);
    const mots: Mots = {};
    mots.aPublier = () => { if (b.site.s.envois === 1) mots.phrase2 = 'une phrase fausse du test'; };
    await expect(lancer(b, [TITRE_A], mots)).rejects.toBeInstanceOf(CleRefusee);
    expect([b.site.s.envois, decisions(b).length, auVerrou(b)]).toEqual([1, 2, false]);
  });
});

describe('les autres issues de l’envoi ne bouclent pas', () => {
  it('un autre défaut (cle-inconnue) : 1, son code et son remède, sans le message du site, une seule question', async () => {
    const b = banc();
    b.site.s.reponse = refusDuSite(401, 'cle-inconnue', { detail: ['détail du site \u001b[2J'] });
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.questions.length, b.site.s.envois, r.texte.includes('\u001b')]).toEqual([1, 1, 1, false]);
    expect(r.lignes.at(-1)).toBe('le site refuse l’envoi n° 44 (cle-inconnue) : défaut, la clé de cet appareil n’est plus dans RECO_PUBLICATION_CLES du site : retirée du Manager ? ; rien n’est publié');
  });

  it('409 vignettes-absentes (PR10-D13) : 1, le remède de corriger, ni boucle ni nouvelle approbation', async () => {
    const b = banc();
    b.site.s.reponse = refusDuSite(409, 'vignettes-absentes', { nombre: 2, absentes: [{ nom: 'yt-bbbbbbbbbbb-hq.jpg', sha256: 'b'.repeat(64) }] });
    const r = await lancer(b, [TITRE_A]);
    expect([r.code, r.questions.length, b.site.s.envois, occurrences(r.texte, RIEN), decisions(b).map((x) => x[1]), auVerrou(b)]).toEqual([1, 1, 1, 0, ['approuvee', 'utilisee'], false]);
    expect(r.lignes.at(-1)).toBe('le site n’a pas toutes les vignettes de cette publication : attends la vérification de venus (10 minutes), qui les dépose, puis relance ; rien n’est publié');
  });
});
