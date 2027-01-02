/**
 * `revenir <numero> --export <fichier>` (plan PR-07c § 4.6, R2, R8a, R8c ; PR07c-D11, D21, D26) : le fichier jugé avant
 * la phrase, la visée contrôlée au registre du poste ou par ses 8 signes, la règle de R8a commune aux deux sources, et
 * l'annonce des vignettes demandées et absentes du départ. Les attendus sont écrits en dur (F6) ; aucun cas ne lit le
 * journal du site pour la visée.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { fichiersDuPoste } from '../../src/poste/dossier.ts';
import { QUESTION_HUIT, revenir } from '../../src/poste/revenir.ts';
import { ajouterPublication, lireApprobations } from '../../src/publieur/registres.ts';
import type { Point } from '../../src/publieur/registres.ts';
import { L, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { vignette } from '../catalog/lignesFixture.ts';
import { banc, lancerCommande, POSTE, servirJournal } from './aidesPoste.ts';
import type { Banc, Mots } from './aidesPoste.ts';

const NON = 'abandonné à ta demande : rien n’est envoyé';
const e8 = (l: Lignes) => empreinte(l).slice(0, 8);

/** Le site au n° 44 (`depart`), un journal vide ; `depuis` garde chaque appel du journal. */
function pret(depart: Lignes = L(0)) {
  const b = banc();
  b.site.s.point = point(44, depart);
  b.site.s.lignes.push(depart);
  return { ...b, depuis: servirJournal(b, []) };
}
/** `contenu` : des lignes, écrites en export compressé, ou des octets tels quels. */
function fichier(b: Banc, contenu: Lignes | string): string {
  const chemin = join(b.d, 'visee.gz');
  writeFileSync(chemin, typeof contenu === 'string' ? contenu : ecrireExport(contenu).compresse);
  return chemin;
}
/** Une publication du poste au registre, confirmée par défaut. */
const auRegistre = (b: Banc, p: Point, resultat = 'applique') => ajouterPublication(b.d, {
  numero: p.numero, type: 'complet', motif: 'retour', base: point(p.numero - 1, L(1)), apres: p, envoiId: nouvelId('E'), approbationId: nouvelId('A'),
  cleId: POSTE.cleId, resultat, dureeMs: 1, le: new Date(T0).toISOString(),
});
const go = (b: Banc, chemin: string, numero = '43', mots: Mots = {}, phrase?: string) => lancerCommande(b, (o, s) => revenir(numero, o, s, chemin), mots, phrase);
const auVerrou = (b: Banc) => existsSync(fichiersDuPoste(b.d).verrou);

describe('R2 : le fichier, lu avant la phrase', () => {
  it.each([
    ['absent', (b: Banc) => join(b.d, 'absent.gz'), 'le fichier --export ne se lit pas (ENOENT) : rien n’est envoyé'],
    ['qui n’est pas un export', (b: Banc) => fichier(b, 'pas un export\u001b[2J'), 'le fichier --export n’est pas un export lisible : rien n’est envoyé'],
  ])('%s : 2 avec une phrase fausse (jugé avant elle, F17), ni requête ni verrou laissé', async (_q, chemin, texte) => {
    const b = pret();
    const r = await go(b, chemin(b), '43', {}, 'une phrase fausse du test');
    expect([r.code, r.lignes, r.texte.includes('\u001b'), b.site.s.etats, auVerrou(b)]).toEqual([2, [texte], false, 0, false]);
  });
});

describe('R8a avec --export (D26) : la même règle que sans', () => {
  it('sans retard, au-delà du numéro en ligne : 2, sans question ni journal', async () => {
    const b = pret();
    const r = await go(b, fichier(b, L(2)), '45');
    expect([r.code, r.lignes.at(-1), r.questions, b.depuis]).toEqual([2, 'le n° 45 n’existe pas encore : le site est au n° 44 ; rien n’est envoyé', [], []]);
  });

  it('en retard, au-delà de aDepasser : 2 ; à aDepasser, le fichier est jugé (R8c)', async () => {
    const b = pret();
    b.site.s.plus = { baseEnRetard: true, aDepasser: 46 };
    const r = await go(b, fichier(b, L(2)), '47');
    expect([r.code, r.lignes.at(-1), r.questions]).toEqual([2, 'le n° 47 n’existe pas encore : le site est au n° 46 ; rien n’est envoyé', []]);
    const r2 = await go(b, fichier(b, L(2)), '46', { huit: '00000000' });
    expect([r2.code, r2.questions, b.depuis]).toEqual([2, [QUESTION_HUIT], []]);
  });
});

describe('R8c : le numéro au registre, ou les 8 signes (D11)', () => {
  it('au registre, même empreinte : l’écran, sans question des 8 signes ni journal relu pour la visée', async () => {
    const b = pret();
    auRegistre(b, point(43, L(2)));
    const r = await go(b, fichier(b, L(2)), '43', { publier: 'non' });
    expect([r.code, r.questions.includes(QUESTION_HUIT), r.lignes.at(-1), b.depuis]).toEqual([2, false, NON, [42]]);
    expect(r.lignes).toContain(`Visée : n° 43 (${e8(L(2))}), lue dans le fichier --export, empreinte vérifiée.`);
  });

  it('au registre, autre empreinte : 2, sans question, rien de préparé', async () => {
    const b = pret();
    auRegistre(b, point(43, L(1)));
    const r = await go(b, fichier(b, L(2)), '43');
    expect([r.code, r.lignes.at(-1), r.questions, existsSync(join(b.d, 'preparations'))]).toEqual([
      2, `le fichier --export n’a pas l’empreinte de ta publication n° 43 (${e8(L(1))}) : rien n’est envoyé`, [], false,
    ]);
  });

  it.each([
    ['faux', '00000000', 'ce ne sont pas les 8 premiers signes de l’empreinte du fichier : rien n’est envoyé'],
    ['absents (fin de saisie)', undefined, 'fin de saisie ou délai dépassé, sans les 8 signes : rien n’est envoyé'],
  ])('inconnu du registre, 8 signes %s : 2, rien de préparé', async (_q, huit, texte) => {
    const b = pret();
    const r = await go(b, fichier(b, L(2)), '43', { huit });
    expect([r.code, r.lignes.at(-1), r.questions, existsSync(join(b.d, 'preparations'))]).toEqual([2, texte, [QUESTION_HUIT], false]);
  });

  it('une ligne non confirmée au registre ne compte pas : les 8 signes justes, puis la publication, à l’empreinte du fichier (R19)', async () => {
    const b = pret();
    auRegistre(b, point(43, L(1)), 'depart');
    const r = await go(b, fichier(b, L(2)), '43', { huit: ` ${e8(L(2))} ` });
    expect([r.code, r.questions.slice(0, 1), lireApprobations(b.d).length, b.site.s.point]).toEqual([0, [QUESTION_HUIT], 2, point(45, L(2))]); // approuvée, puis marquée
    expect(r.lignes.at(-2)).toBe(`C’est le contenu du n° 43 (${e8(L(2))}) : l’état du site le montre.`);
  });
});

describe('R14 : les vignettes demandées et absentes du départ (D21)', () => {
  /** `l`, son premier épisode désignant les vignettes `noms` (mq, puis hq). */
  const V = (l: Lignes, ...noms: string[]): Lignes => ({
    ...l, episodes: l.episodes.map((e, i) => (i > 0 ? e : { ...e, vignettes: Object.fromEntries(noms.map((n, j) => [['mq', 'hq'][j], vignette(n, String(j + 1))])) })),
  });
  // Des noms au format fermé (PR10-D1) : le schéma des épisodes refuse les autres.
  const A = 'yt-aaaaaaaaaaa-mq.jpg';
  const B = 'yt-aaaaaaaaaaa-hq.jpg';
  it.each([
    ['deux, sur un seul épisode (F8)', L(0), 'ATTENTION : 2 vignettes demandées ne sont pas dans la publication en ligne. Si le site ne les a plus, ces images resteront absentes.'],
    ['une', V(L(0), A), 'ATTENTION : 1 vignette demandée n’est pas dans la publication en ligne. Si le site ne l’a plus, cette image restera absente.'],
  ])('%s : annoncée avant le rappel de l’atelier', async (_q, depart, annonce) => {
    const b = pret(depart);
    const vise = V(L(2), A, B);
    const r = await go(b, fichier(b, vise), '43', { huit: e8(vise), publier: 'non' });
    const i = r.lignes.findIndex((l) => l.startsWith('Les données de travail de l’atelier'));
    expect([r.code, r.lignes[i - 1], r.lignes.filter((l) => l.includes('vignette')).length]).toEqual([2, annonce, 1]);
  });

  it('toutes déjà au départ : aucune annonce', async () => {
    const b = pret(V(L(0), A, B));
    const vise = V(L(2), A, B);
    const r = await go(b, fichier(b, vise), '43', { huit: e8(vise), publier: 'non' });
    expect([r.code, r.lignes.at(-1), r.texte.includes('vignette')]).toEqual([2, NON, false]);
  });
});
