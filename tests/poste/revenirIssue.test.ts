/**
 * `revenir` et la boucle du 409 (plan PR-07c § 4.5 et § 4.6, R18 : la boucle repart de R7 ; PR07c-D9). `devance` fait
 * passer une autre publication avant l'envoi ; `lancer` lève au-delà de huit questions. Comme `corriger`
 * (journal du plan, § 8b bis, § 10 ter), le second tour de l'export est rendu après un 409. Attendus écrits en dur (F6).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE, empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { QUESTION_HUIT, revenir } from '../../src/poste/revenir.ts';
import { lireApprobations } from '../../src/publieur/registres.ts';
import { complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { auJournal, banc, devance, lancerCommande, refusDuSite, servirJournal } from './aidesPoste.ts';

const VIDE = { numero: 0, empreinte: EMPREINTE_VIDE };
const RIEN = 'le site a changé pendant ton envoi : rien n’est publié';
/** Un export servi sous un autre numéro que celui d'`etat` : `lireExportVerifie` rend `autre-numero`. */
const autreNumero = () => new Response(ecrireExport(L(0)).compresse, { headers: { 'content-type': 'application/gzip', 'x-reco-numero': '99', 'x-reco-empreinte': empreinte(L(0)) } });

describe('la boucle du 409 de revenir', () => {
  it('un 409 : retour en R7, journal relu, retour renuméroté après l’autre publication, approbation neuve ; le second tour de l’export rendu', async () => {
    const b = banc();
    b.site.s.point = point(44, L(0));
    const depuis = servirJournal(b, [auJournal(complet(L(0), 'migration', VIDE, 41)), auJournal(lot(L(0), L(1), point(41, L(0)))), auJournal(lot(L(1), L(2), point(42, L(1))))]);
    devance(b, [L(1)]);
    let lus = 0;
    b.site.s.export = () => (++lus % 2 === 1 ? autreNumero() : undefined);
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s));
    expect([r.code, r.questions.length, b.site.s.envois, b.site.s.exports, r.texte.split(RIEN).length - 1]).toEqual([0, 2, 2, 4, 1]);
    expect(r.texte).toContain(`${RIEN}\nEn ligne : n° 45 (${empreinte(L(1)).slice(0, 8)}), publiée à une date inconnue. Service : ok.\n`);
    expect([b.site.s.point, depuis.filter((n) => n === 0).length]).toEqual([point(46, L(2)), 4]);
    const approuvees = lireApprobations(b.d).filter((a) => a.decision === 'approuvee').map((a) => a.approbationId);
    expect([approuvees.length, new Set(approuvees).size]).toEqual([2, 2]);
  });

  it('un 409 puis « non » : 2, une seule approbation, rien d’autre d’envoyé', async () => {
    const b = banc();
    b.site.s.point = point(44, L(0));
    servirJournal(b, [auJournal(complet(L(0), 'migration', VIDE, 41)), auJournal(lot(L(0), L(1), point(41, L(0)))), auJournal(lot(L(1), L(2), point(42, L(1))))]);
    devance(b, [L(1)]);
    let tours = 0;
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s), { get publier() { return tours++ === 0 ? 'publier' : 'non'; } });
    expect([r.code, r.questions.length, b.site.s.envois, lireApprobations(b.d).filter((a) => a.decision === 'approuvee').length]).toEqual([2, 2, 1, 1]);
  });

  it('409 vignettes-absentes (PR10-D13) : 1, le remède de revenir, ni boucle ni nouvelle approbation', async () => {
    const b = banc();
    b.site.s.point = point(44, L(0));
    servirJournal(b, [auJournal(complet(L(0), 'migration', VIDE, 41)), auJournal(lot(L(0), L(1), point(41, L(0)))), auJournal(lot(L(1), L(2), point(42, L(1))))]);
    b.site.s.reponse = refusDuSite(409, 'vignettes-absentes', { nombre: 4, absentes: [{ nom: 'yt-ccccccccccc-mq.jpg', sha256: 'c'.repeat(64) }] });
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s));
    const decisions = lireApprobations(b.d).map((a) => a.decision);
    expect([r.code, r.questions.length, b.site.s.envois, r.texte.includes(RIEN), decisions, b.site.s.point]).toEqual([1, 1, 1, false, ['approuvee', 'utilisee'], point(44, L(0))]);
    expect(r.lignes.at(-1)).toBe('le site n’a pas toutes les vignettes de cette publication : fais ce retour depuis venus, qui les déposera ; rien n’est publié');
  });

  it('avec --export, un 409 : les 8 signes ne sont demandés qu’une fois (R8c jugé au premier tour)', async () => {
    const b = banc();
    b.site.s.point = point(44, L(0));
    servirJournal(b, []);
    devance(b, [L(1)]);
    const chemin = join(b.d, 'visee.gz');
    writeFileSync(chemin, ecrireExport(L(2)).compresse);
    const r = await lancerCommande(b, (o, s) => revenir('43', o, s, chemin), { huit: empreinte(L(2)).slice(0, 8) });
    expect([r.code, r.questions.filter((q) => q === QUESTION_HUIT).length, r.questions.length, b.site.s.point]).toEqual([0, 1, 3, point(46, L(2))]);
  });
});
