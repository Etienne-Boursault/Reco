/**
 * PR07c-D19 (2026-11-24 ; `03` § 7.3) : `recuperer --admettre-retour <numéro>:<8 signes>`, la sortie de l'atelier quand un
 * retour du poste, parti d'une base qu'il ne connaît pas, rompt sa chaîne. Le retour se juge dans la lecture même qui
 * importe (`juger` de `journal.ts`) ; `BLOQUE-RECUPERATION` n'est levé qu'une fois cette lecture acceptée, juste avant
 * l'import (F17). Table F10 : une ligne par cas, chacune son test ; chaque refus laisse le dossier tel quel (blocage
 * compris). Les corps et le journal du site sont écrits par les aides de test (F6), jamais par le code testé.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireRetourAdmis } from '../../src/publieur/admettreRetour.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import type { RetourAdmis } from '../../src/publieur/admettreRetour.ts';
import { principal } from '../../src/publieur/principal.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { complet, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { contexteDe, dossierAvecC, envoiDeVenus, enLigne, siteDuJournal, travailDe } from './aidesRecuperer.ts';
import type { LigneDuJournal } from './aidesRecuperer.ts';
import { ecrireCle } from './siteDeTest.ts';

const POSTE = { approbation: { methode: 'poste' } };
const VENUS = { approbation: { methode: 'ui' } };
/** La base du site qu'a prise le poste (au-delà de `aDepasser`) : inconnue de l'atelier, dont C est au n° 41. */
const AILLEURS = point(30, L(9));
const HUIT = point(42, L(1)).empreinte.slice(0, 8);
const ADMIS: RetourAdmis = { numero: 42, empreinte8: HUIT };
/** Le retour du poste au n° 42, parti d'AILLEURS, qui ramène L(1). */
const retour42 = (): LigneDuJournal => enLigne(complet(L(1), 'retour', AILLEURS, 42, POSTE));
const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}${l.importee === true ? ' importee' : ''}`);
const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();
const arbre = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((n) => n.replaceAll('\\', '/')).sort();

async function lancer(d: string, publications: () => LigneDuJournal[], retourAdmis?: RetourAdmis) {
  const site = siteDuJournal(publications);
  const ctx = { ...contexteDe(d, site, travailDe(d)), ...(retourAdmis === undefined ? {} : { retourAdmis }) };
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues, appels: site.appels };
}
/** Le dossier après le `recuperer` sans l'option, qui a rompu sur ces publications et posé `BLOQUE-RECUPERATION`. */
async function rompu(publications: LigneDuJournal[]): Promise<string> {
  const d = dossierAvecC();
  await lancer(d, () => publications);
  expect(blocages(d)).toEqual(['BLOQUE-RECUPERATION']);
  return d;
}

describe('PR07c-D19 : sans l’option, la chaîne reste rompue', () => {
  it('le retour de base inconnue rompt : BLOQUE-RECUPERATION posé ; relancé sans l’option, rien de plus n’est importé', async () => {
    const d = dossierAvecC();
    const { r } = await lancer(d, () => [retour42()]);
    expect([r.fait, r.issue, r.donnees, blocages(d), resultats(d)]).toEqual([true, 'bloque', { numero: 42 }, ['BLOQUE-RECUPERATION'], ['41 applique']]);
    expect(r.texte).toContain(`n° 42 : la base n° 30 (${AILLEURS.empreinte.slice(0, 8)}) n’est pas L, n° 41 (${point(41, L(0)).empreinte.slice(0, 8)})`);
    const avant = arbre(d);
    const encore = await lancer(d, () => [retour42()]);
    expect([encore.r.issue, arbre(d)]).toEqual(['sous-blocage', avant]);
  });
});

describe('PR07c-D19 : le retour désigné exactement est admis', () => {
  it('numéro et 8 signes justes : BLOQUE-RECUPERATION levé (l’alerte « levé par toi »), puis le retour importé et contrôlé', async () => {
    const d = await rompu([retour42()]);
    const { r, vues } = await lancer(d, () => [retour42()], ADMIS);
    expect([r.fait, r.issue, blocages(d), resultats(d)]).toEqual([true, 'conclu', [], ['41 applique', '42 applique importee']]);
    expect(lirePublications(d).at(-1)?.apres).toEqual(point(42, L(1)));
    expect(vues[0]).toBe('leve : BLOQUE-RECUPERATION levé par toi');
    expect(r.texte).toMatch(new RegExp(`^recuperer : BLOQUE-RECUPERATION levé par --admettre-retour 42:${HUIT} ; publication n° 42 importée \\(J3, un renvoi complet retour\\) ; contrôle final passé`));
  });

  it('le site répond autrement à la lecture suivante : c’est le retour jugé qui est importé, jamais celui d’une seconde lecture', async () => {
    const d = await rompu([retour42()]);
    let n = 0;
    const autre = enLigne(complet(L(2), 'retour', AILLEURS, 42, POSTE));
    const { r, appels } = await lancer(d, () => (n++ === 0 ? [retour42()] : [autre]), ADMIS);
    expect([r.issue, resultats(d), lirePublications(d).at(-1)?.apres, appels]).toEqual(['conclu', ['41 applique', '42 applique importee'], point(42, L(1)), [41, 42]]);
  });
});

describe('PR07c-D19 : refus, blocage intact, rien d’écrit', () => {
  const CAS: { nom: string; journal: () => LigneDuJournal[]; admis?: RetourAdmis; raison: string }[] = [
    { nom: 'un autre numéro, absent de la lecture', journal: () => [retour42()], admis: { numero: 43, empreinte8: HUIT }, raison: `n° 42 : la base n° 30 (${AILLEURS.empreinte.slice(0, 8)}) n’est pas L` },
    { nom: 'le bon numéro, 8 signes faux', journal: () => [retour42()], admis: { numero: 42, empreinte8: '00000000' }, raison: `n° 42 : ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée 00000000) : complet retour, du poste, d’arrivée ${HUIT}` },
    {
      nom: 'un lot du poste à ce numéro', journal: () => [enLigne(lot(L(0), L(1), point(41, L(9)), [], POSTE))],
      raison: `n° 42 : ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée ${HUIT}) : lot publication, du poste, d’arrivée ${HUIT}`,
    },
    { nom: 'un retour d’origine ui', journal: () => [enLigne(complet(L(1), 'retour', AILLEURS, 42, VENUS))], raison: `n° 42 : ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée ${HUIT}) : complet retour, de venus, d’arrivée ${HUIT}` },
    { nom: 'un retour sans approbation, donc sans origine', journal: () => [enLigne(complet(L(1), 'retour', AILLEURS, 42, { approbation: false }))], raison: `n° 42 : ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée ${HUIT}) : complet retour, sans origine, d’arrivée ${HUIT}` },
    { nom: 'un renvoi complet d’un autre motif', journal: () => [enLigne(complet(L(1), 'migration', AILLEURS, 42, POSTE))], raison: `n° 42 : ce n’est pas le retour à admettre (un renvoi complet retour du poste d’arrivée ${HUIT}) : complet migration, du poste, d’arrivée ${HUIT}` },
  ];

  it.each(CAS)('$nom', async (c) => {
    const d = await rompu(c.journal());
    const avant = arbre(d);
    const { r } = await lancer(d, c.journal, c.admis ?? ADMIS);
    expect([r.fait, r.issue, arbre(d), blocages(d)]).toEqual([false, undefined, avant, ['BLOQUE-RECUPERATION']]);
    expect(r.texte).toContain(`recuperer : --admettre-retour ${(c.admis ?? ADMIS).numero}:${(c.admis ?? ADMIS).empreinte8} refusé : la première publication après le n° 41 n’est pas ce retour (${c.raison}`);
    expect(r.texte).toMatch(/BLOQUE-RECUPERATION reste posé, rien n’est écrit$/);
  });

  it('sans BLOQUE-RECUPERATION posé : refus avant toute lecture du journal', async () => {
    const d = dossierAvecC();
    const avant = arbre(d);
    const { r, appels } = await lancer(d, () => [retour42()], ADMIS);
    expect([r.fait, r.texte, appels, arbre(d)]).toEqual([false, `recuperer : --admettre-retour 42:${HUIT} refusé : BLOQUE-RECUPERATION n’est pas posé : rien n’est lu ni écrit`, [], avant]);
  });

  it('lancé deux fois : le second refuse (plus de blocage) et laisse l’état du premier', async () => {
    const d = await rompu([retour42()]);
    await lancer(d, () => [retour42()], ADMIS);
    const avant = arbre(d);
    const { r } = await lancer(d, () => [retour42()], ADMIS);
    expect([r.fait, arbre(d), resultats(d)]).toEqual([false, avant, ['41 applique', '42 applique importee']]);
  });

  it('un numéro déjà importé (C elle-même), sous un blocage posé : refus, rien à récupérer', async () => {
    const d = dossierAvecC();
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '{"le":"2026-11-19T06:00:00.000Z","motif":"test","v":1}\n');
    const avant = arbre(d);
    const { r } = await lancer(d, () => [], { numero: 41, empreinte8: point(41, L(0)).empreinte.slice(0, 8) });
    expect([r.fait, arbre(d)]).toEqual([false, avant]);
    expect(r.texte).toContain('n’est pas ce retour (rien n’est à récupérer)');
  });

  it('la lecture acceptée, mais l’alerte « levé par toi » ne s’écrit pas : rien n’est levé ni importé (F4, F8)', async () => {
    const d = await rompu([retour42()]);
    const avant = arbre(d);
    const ctx = { ...contexteDe(d, siteDuJournal(() => [retour42()]), travailDe(d)), retourAdmis: ADMIS };
    ctx.ports.alertes = { signaler: () => false };
    const r = await recuperer(ctx);
    expect([r.fait, arbre(d), resultats(d)]).toEqual([false, avant, ['41 applique']]);
    expect(r.texte).toBe(`recuperer : --admettre-retour 42:${HUIT} refusé : BLOQUE-RECUPERATION reste posé : l’alerte « levé par toi » ne s’écrit pas (voir le journal d’erreurs) ; réparer alertes.jsonl, puis relancer lever`);
  });

  it('un lot du poste avant le retour, non importé : refus, ni le lot ni le retour importés', async () => {
    const d = await rompu([enLigne(lot(L(0), L(2), point(41, L(0)), [], POSTE)), enLigne(complet(L(1), 'retour', AILLEURS, 43, POSTE))]);
    const avant = arbre(d);
    const huit = point(43, L(1)).empreinte.slice(0, 8);
    const { r } = await lancer(d, () => [enLigne(lot(L(0), L(2), point(41, L(0)), [], POSTE)), enLigne(complet(L(1), 'retour', AILLEURS, 43, POSTE))], { numero: 43, empreinte8: huit });
    expect([r.fait, arbre(d), resultats(d)]).toEqual([false, avant, ['41 applique']]);
    expect(r.texte).toContain('n’est pas ce retour (le n° 42 est à importer avant lui)');
  });

  it('une publication de venus à confirmer avant le retour : refus, elle n’est pas même confirmée', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '{"le":"2026-11-19T06:00:00.000Z","motif":"test","v":1}\n');
    const avant = arbre(d);
    const suite = enLigne(complet(L(1), 'retour', AILLEURS, 43, POSTE));
    const { r } = await lancer(d, () => [e.ligne, suite], { numero: 43, empreinte8: point(43, L(1)).empreinte.slice(0, 8) });
    expect([r.fait, arbre(d), resultats(d)]).toEqual([false, avant, ['41 applique']]);
    expect(r.texte).toContain('n’est pas ce retour (le n° 42 est une publication de venus à confirmer d’abord : lancer recuperer sans l’option)');
  });
});

describe('PR07c-D19 : l’argument <numéro>:<8 signes>', () => {
  it('la forme : un numéro sans zéro de tête, deux-points, 8 hexadécimaux minuscules ; rien d’autre', () => {
    expect(lireRetourAdmis('42:0123abcd')).toEqual({ numero: 42, empreinte8: '0123abcd' });
    for (const v of ['0:0123abcd', '042:0123abcd', '42:0123ABCD', '42:0123abc', '42:0123abcde', '42-0123abcd', ' 42:0123abcd', '42:', '9007199254740993:0123abcd']) expect([v, lireRetourAdmis(v)]).toEqual([v, undefined]);
  });

  it('par principal : mal formé, refus d’usage (code 2) ; bien formé, l’option arrive à recuperer (sans blocage : refus, code 1)', async () => {
    const d = dossierAvecC();
    const racine = join(d, '..');
    const cle = ecrireCle(racine, 'venus');
    const env = {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier, RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase,
      RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', RECO_PUBLICATION_SORTIE: 'json',
    };
    const lancerP = async (v: string) => {
      const sortie: string[] = [];
      const code = await principal(['recuperer', '--source', 'un', '--sortie-chaine', join(racine, 'output'), '--admettre-retour', v], { env, sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: () => T0, fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof globalThis.fetch });
      return [code, SCHEMA_SORTIE.parse(JSON.parse(sortie[0]))];
    };
    expect(await lancerP('42:0123ABCD')).toMatchObject([2, { issue: 'usage', texte: expect.stringMatching(/^\[publieur\] recuperer : --admettre-retour hors de sa forme ;/) }]);
    expect(await lancerP('42:0123abcd')).toMatchObject([1, { issue: 'refus', texte: 'recuperer : --admettre-retour 42:0123abcd refusé : BLOQUE-RECUPERATION n’est pas posé : rien n’est lu ni écrit' }]);
  });
});
