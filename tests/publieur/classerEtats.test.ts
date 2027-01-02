/**
 * Le passage de l'état d'un envoi de venus au classement (`chezVenus` de `classer.ts`) et les coupures de `recuperer`
 * (revue 1 de 07v-5a, R-2, R-3, R-11, R-12, R-14 ; plan PR-07v § 4.6.2, CLASSE-T ; journal du plan § 22.3.0 ; PR07v-D183) :
 * un état d'envoi écrit à la main par ligne de la table d'un envoi, et le classement attendu, écrit en dur (F6, F10).
 * Le site est simulé (`siteDuJournal`), les envois sont écrits par `aidesRecuperer.ts`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { recuperer } from '../../src/publieur/classer.ts';
import { ajouterApprobation, ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { complet, iso, L, lot, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { contexteDe, dossierAvecC, enLigne, envoiDeVenus, siteDuJournal } from './aidesRecuperer.ts';
import type { EnvoiDeTest, LigneDuJournal } from './aidesRecuperer.ts';
import { CLE_VENUS } from './siteDeTest.ts';

const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}`);
const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();
const lieu = (d: string, id: string): string => (existsSync(join(d, 'envois', `${id}.json`)) ? 'envois' : existsSync(join(d, 'envois', 'faits', `${id}.json`)) ? 'faits' : 'absent');
const plein = (): Record<string, unknown> => lot(L(0), L(1), point(41, L(0)));

async function lancer(d: string, lignes: LigneDuJournal[]) {
  const ctx = contexteDe(d, siteDuJournal(() => lignes));
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues };
}
/** L'approbation de l'envoi `e`, réécrite avec la décision `decision` (la dernière ligne par envoi fait foi). */
function decider(d: string, e: EnvoiDeTest, decision: string): void {
  const a = e.corps.approbation as Record<string, unknown>;
  ajouterApprobation(d, { ...a, type: 'lot', motif: 'publication', envoiId: e.envoiId, decision, expireLe: iso(T0 + 1) } as unknown as LigneApprobation);
}
/** Remplace des champs de `envois/<id>.json`, à la main. */
function retoucher(d: string, id: string, f: (j: Record<string, unknown>) => void): void {
  const chemin = join(d, 'envois', `${id}.json`);
  const j = JSON.parse(readFileSync(chemin, 'utf8')) as Record<string, unknown>;
  f(j);
  writeFileSync(chemin, `${JSON.stringify(j)}\n`);
}

describe('R-2 : l’état d’un envoi de venus, ligne par ligne de la table d’un envoi, et son classement', () => {
  it('EV-R : une remise en cours dans envois/, sans ligne au registre : J2, confirmée', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, complet(L(0), 'remise', point(41, L(0)), 42), L(0));
    const { r } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId), blocages(d)]).toEqual([true, ['41 applique', '42 applique'], 'faits', []]);
  });

  it('K3 : l’envoi que le registre confirme déjà (sous un autre numéro) : J1, aucune seconde ligne, aucune alerte de confirmation', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    ajouterPublication(d, {
      numero: 40, type: 'lot', motif: 'publication', base: point(39, L(0)), apres: point(40, L(0)), envoiId: e.envoiId,
      approbationId: (e.corps.approbation as { approbationId: string }).approbationId, cleId: CLE_VENUS, resultat: 'applique', dureeMs: 0, le: iso(T0 - 60_000),
    });
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique', '40 applique'], ['BLOQUE-RECUPERATION'], [expect.stringMatching(/^historique : recuperer : historique inexplicable : n° 42 : l’envoi .* de venus est déjà confirmé \(J4\)/)]]);
  });

  it.each(['approuvee', 'expiree'])('EV1, EV1x : un envoi dans envois/ dont l’approbation est %s, sans ligne au registre : jamais envoyé, J1', async (decision) => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    decider(d, e, decision);
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), lieu(d, e.envoiId), blocages(d), vues]).toEqual([['41 applique'], 'envois', ['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : un envoi que venus n’a jamais envoyé/)]]);
  });

  it('faits/ sans ligne au registre : jamais envoyé (les fichiers sont là, le registre n’a rien), J1', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    mkdirSync(join(d, 'envois', 'faits'), { recursive: true });
    for (const s of ['.export.gz', '.corps.gz', '.json']) renameSync(join(d, 'envois', `${e.envoiId}${s}`), join(d, 'envois', 'faits', `${e.envoiId}${s}`));
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : un envoi que venus n’a jamais envoyé/)]]);
  });

  it('R-12 : une approbation utilisée, sans ligne au registre et sans fichiers : J1, dit « parti, fichiers absents », pas « jamais envoyé »', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    for (const s of ['.export.gz', '.corps.gz', '.json']) renameSync(join(d, 'envois', `${e.envoiId}${s}`), join(d, `${e.envoiId}${s}.perdu`));
    const { vues } = await lancer(d, [e.ligne]);
    expect([blocages(d), vues]).toEqual([['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : l’envoi .* est parti \(son approbation est utilisée\), mais ses fichiers manquent/)]]);
    expect(vues[0]).not.toMatch(/jamais envoyé/);
  });
});

describe('R-11, D184 : l’accord d’une J2 compare l’approbationId et le corps décompressé', () => {
  it('un envoi d’une autre approbation que celle de la publication : K2x, J1', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    retoucher(d, e.envoiId, (j) => { j.approbationId = nouvelId('A'); });
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : l’envoi .* de venus n’a pas le type, le motif, la base, l’arrivée, l’approbation ou le corps de la publication/)]]);
  });

  it('T2-1 (D184) : le contenu du journal recompressé autrement (d’autres octets gzip, le même corps) reste une J2, confirmée', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    const recompresse = gzipSync(Buffer.from(canonique(e.corps), 'utf8'), { level: 0 }).toString('base64');
    expect(recompresse).not.toBe(e.ligne.contenu);
    const { r } = await lancer(d, [{ ...e.ligne, contenu: recompresse }]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId), blocages(d)]).toEqual([true, ['41 applique', '42 applique'], 'faits', []]);
  });

  it('T2-1 (D184) : un corps d’envoi qui, décompressé, n’est pas celui du journal (même approbationId, même ligne) : K2x, J1', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    writeFileSync(join(d, 'envois', `${e.envoiId}.corps.gz`), gzipSync(Buffer.from(canonique({ ...e.corps, source: 'une-autre' }), 'utf8')));
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : l’envoi .* de venus n’a pas le type, le motif, la base, l’arrivée, l’approbation ou le corps de la publication/)]]);
  });

  it('T2-1 (D184) : le corps de l’envoi absent : K2x, J1 (les fichiers manquent)', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    renameSync(join(d, 'envois', `${e.envoiId}.corps.gz`), join(d, `${e.envoiId}.corps.perdu`));
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues.length]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], 1]);
  });

  it('T3-2 (D184) : le corps de l’envoi abîmé, qui ne se décompresse pas : K2x, J1, rien de confirmé', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    writeFileSync(join(d, 'envois', `${e.envoiId}.corps.gz`), 'pas du gzip');
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], [expect.stringMatching(/n° 42 : l’envoi .* de venus n’a pas le type, le motif, la base, l’arrivée, l’approbation ou le corps de la publication/)]]);
  });

  it('CA4 (T3-4 de 07v-5a, D155, PR07v-D196) : une remise de venus au corps abîmé ou absent : jugée sur son envoi seul (son arrivée la porte entière) : J2, confirmée', async () => {
    for (const abimer of [(f: string) => writeFileSync(f, 'pas du gzip'), (f: string) => renameSync(f, `${f}.perdu`)]) {
      const d = dossierAvecC();
      const e = envoiDeVenus(d, complet(L(0), 'remise', point(41, L(0)), 42), L(0));
      abimer(join(d, 'envois', `${e.envoiId}.corps.gz`));
      const { vues } = await lancer(d, [e.ligne]);
      expect([resultats(d), blocages(d), lieu(d, e.envoiId), vues]).toEqual([['41 applique', '42 applique'], [], 'faits', [expect.stringMatching(/^remise : la publication n° 41 .* remise sous le n° 42/)]]);
    }
  });

  it('CA2 (D196) : une remise de venus dont le corps se lit mais n’est pas celui du journal : K2x, J1, comme tout envoi', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, complet(L(0), 'remise', point(41, L(0)), 42), L(0));
    writeFileSync(join(d, 'envois', `${e.envoiId}.corps.gz`), gzipSync(Buffer.from(canonique({ ...e.corps, source: 'une-autre' }), 'utf8')));
    const { vues } = await lancer(d, [e.ligne]);
    expect([resultats(d), blocages(d), vues.length]).toEqual([['41 applique'], ['BLOQUE-RECUPERATION'], 1]);
  });
});

describe('R-3 (F17) : un rapatriement coupé entre deux déplacements se reprend', () => {
  it('l’export déjà revenu dans envois/, le corps et le .json encore dans faits/ : recuperer confirme, l’export est jugé là où il est', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    renameSync(join(d, 'envois', 'faits', `${e.envoiId}.export.gz`), join(d, 'envois', `${e.envoiId}.export.gz`)); // l'état coupé, posé à la main
    const { r } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId), blocages(d), existsSync(join(d, 'exports', '42.export.gz'))]).toEqual([true, ['41 applique', '42 base-en-retard', '42 applique'], 'faits', [], true]);
  });

  it('l’export et le corps revenus, le .json seul dans faits/ : recuperer confirme aussi', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1), { lieu: 'faits' });
    for (const s of ['.export.gz', '.corps.gz']) renameSync(join(d, 'envois', 'faits', `${e.envoiId}${s}`), join(d, 'envois', `${e.envoiId}${s}`));
    const { r } = await lancer(d, [e.ligne]);
    expect([r.fait, resultats(d), lieu(d, e.envoiId)]).toEqual([true, ['41 applique', '42 base-en-retard', '42 applique'], 'faits']);
  });
});

describe('R-14 : plusieurs J2 : le pluriel et l’ordre des confirmations', () => {
  it('deux envois de venus, aux n° 42 et 43 : confirmés dans l’ordre, le texte au pluriel', async () => {
    const d = dossierAvecC();
    const a = envoiDeVenus(d, plein(), L(1));
    const b = envoiDeVenus(d, lot(L(1), L(2), point(42, L(1))), L(2));
    const { r, vues } = await lancer(d, [b.ligne, a.ligne].sort((x, y) => x.numero - y.numero));
    expect([resultats(d), r.texte.startsWith('recuperer : 2 publications de venus confirmées (n° 42, 43) ; ')]).toEqual([['41 applique', '42 applique', '43 applique'], true]);
    expect(vues).toEqual([expect.stringMatching(/n° 42 en ligne/), expect.stringMatching(/n° 43 en ligne/)]);
  });
});

describe('R-4 (D176, D183) : recuperer ne lit pas au-delà de la première publication qui n’est pas J2', () => {
  const lotDuPoste = (k: number): Record<string, unknown> => lot(L(k), L(k + 1), point(41 + k, L(k)), [], { approbation: { methode: 'poste' } });

  it('la J2 au n° 42, le poste au n° 43, deux autres du poste ensuite : une page de deux, la seconde page jamais demandée', async () => {
    const d = dossierAvecC();
    const e = envoiDeVenus(d, plein(), L(1));
    const lignes = [e.ligne, enLigne(lotDuPoste(1)), enLigne(lotDuPoste(2)), enLigne(lotDuPoste(3))];
    const site = siteDuJournal(() => lignes, undefined, 2);
    const r = await recuperer(contexteDe(d, site));
    expect([site.appels, r.fait, resultats(d), blocages(d)]).toEqual([[41], true, ['41 applique', '42 applique'], ['BLOQUE-RECUPERATION']]);
  });

  it('sans publication à arrêter (que des J2), toutes les pages se lisent', async () => {
    const d = dossierAvecC();
    const a = envoiDeVenus(d, plein(), L(1));
    const b = envoiDeVenus(d, lot(L(1), L(2), point(42, L(1))), L(2));
    const site = siteDuJournal(() => [a.ligne, b.ligne], undefined, 1);
    const r = await recuperer(contexteDe(d, site));
    expect([site.appels, r.fait, resultats(d)]).toEqual([[41, 42], true, ['41 applique', '42 applique', '43 applique']]);
  });
});
