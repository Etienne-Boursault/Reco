/**
 * Les commandes de lecture `ecran` et `vue` (plan PR-07b § 1.5 et § 5.5 : ECRAN-1, VUE-ABA, NOM-T ; PR07b-D29, D35, D38 ;
 * décision PR07b-5.1-a c). Le dossier est déposé à la main, jamais par le code testé (F6) ; chaque attendu est écrit en dur.
 * Un espion sur `node:fs` compte les lectures, pour « rien n'est lu avant la forme du nom » (D38).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { formeDuNom } from '../../src/publieur/approbations.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { ecran, vue } from '../../src/publieur/ecran.ts';
import { ajouterPublication, ecrirePreparation, lirePreparation } from '../../src/publieur/registres.ts';
import { iso, L, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { completLibre, lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { deposerPreparation } from './aidesEnvoi.ts';
import NOMS from '../fixtures/noms-preparation.json';

/** L'espion : les chemins lus pendant qu'il écoute ; `panne`, un chemin dont la lecture lève une erreur imprévue. */
const espion = vi.hoisted(() => ({ ecoute: false, lus: [] as string[], panne: '' }));
vi.mock('node:fs', async (importOriginal) => {
  const vrai = await importOriginal<typeof import('node:fs')>();
  const lecture = <F extends (...a: never[]) => unknown>(f: F): F => ((...a: Parameters<F>) => {
    const chemin = String(a[0]);
    if (espion.ecoute) espion.lus.push(chemin);
    if (espion.panne !== '' && chemin.endsWith(espion.panne)) throw new Error('panne du disque simulée');
    return f(...a);
  }) as F;
  const fs = { ...vrai, readFileSync: lecture(vrai.readFileSync), existsSync: lecture(vrai.existsSync), readdirSync: lecture(vrai.readdirSync), statSync: lecture(vrai.statSync), lstatSync: lecture(vrai.lstatSync), openSync: lecture(vrai.openSync) };
  return { ...fs, default: fs };
});

/** L'heure du banc : la commande l'injecte, la vue ne lit pas l'horloge (PAGE-9). */
const HORLOGE = (): number => Date.parse('2026-11-17T12:00:00.000Z');
const ID = (c: string): string => `${c.repeat(21)}A`;
let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'ecran-'));
  Object.assign(espion, { ecoute: false, lus: [], panne: '' });
  writeFileSync(chemins(d).retraits, '{"episodes":{},"jusqua":0,"source":"un","v":1}\n');
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Un lot de l'export n° 41 à `arrivee`, déposé. */
function deposerLot(depart: Lignes, arrivee: Lignes): string {
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(41), ecrireExport(depart).compresse);
  return deposerPreparation(d, lotBrut(depart, arrivee, point(41, depart), [], { approbation: false }), arrivee);
}
/** Le dossier d'une journée : n° 41 puis 42 confirmés, un refus au n° 43, un envoi en cours, deux blocages. */
function deposerJournee(): void {
  const pub = (numero: number, envoi: string, resultat: string): void => ajouterPublication(d, {
    numero, type: 'lot', motif: 'publication', base: point(numero - 1, L(0)), apres: point(numero, L(numero - 40)), envoiId: ID(envoi), approbationId: ID('Q'), cleId: `poste-${numero}`, resultat, dureeMs: 1, le: iso(T0 + numero),
  });
  pub(41, 'E', 'applique');
  pub(42, 'F', 'deja-applique');
  pub(43, 'G', 'refuse');
  mkdirSync(chemins(d).envois, { recursive: true });
  writeFileSync(join(chemins(d).envois, `${ID('H')}.json`), JSON.stringify({
    v: 1, action: 'lot', motif: 'publication', base: point(42, L(2)), apres: point(43, L(3)), envoiId: ID('H'), approbationId: ID('R'), preparation: '42-0123456789ab', corps: { octets: 10, sha256: 'a'.repeat(64) }, rangs: { episodes: 0, identifiants: 0 },
  }));
  writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), JSON.stringify({ v: 1, le: iso(T0), motif: 'la base du site est à remettre' }));
  writeFileSync(join(d, 'BLOQUE-A-LA-MAIN'), 'posé à la main');
}
/** L'empreinte de l'arbre : chaque chemin, et pour un fichier son contenu et son heure de modification. */
function empreinteArbre(): string {
  const h = createHash('sha256');
  for (const e of readdirSync(d, { recursive: true, withFileTypes: true }).map((x) => join(x.parentPath, x.name)).sort()) {
    const s = statSync(e);
    h.update(`${e}\0${s.isFile() ? `${s.mtimeMs}\0${createHash('sha256').update(readFileSync(e)).digest('hex')}` : 'dossier'}\n`);
  }
  return h.digest('hex');
}

describe('ecran : C, l’envoi en cours, les blocages et leur motif (D35)', () => {
  it('rend la publication confirmée au plus grand numéro, l’envoi en cours et son arrivée, chaque blocage et son motif', () => {
    deposerJournee();
    const r = ecran(d, 'un');
    expect(r.fait).toBe(true);
    expect(r.donnees).toEqual({
      source: 'un',
      c: { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(2)), envoiId: ID('F'), approbationId: ID('Q'), cleId: 'poste-42', resultat: 'deja-applique', dureeMs: 1, le: iso(T0 + 42) },
      envois: [{ envoiId: ID('H'), arrivee: point(43, L(3)) }],
      blocages: [
        { nom: 'BLOQUE-A-LA-MAIN', le: null, motif: 'BLOQUE-A-LA-MAIN : illisible ou hors de son schéma' },
        { nom: 'BLOQUE-REMISE-INCERTAINE', le: iso(T0), motif: 'la base du site est à remettre' },
      ],
      retraits: { ok: true },
      recuperation: null,
    });
    expect(r.texte).toBe(`C : n° 42 du ${iso(T0 + 42)} (poste-42) ; envoi en cours : ${ID('H')} vers le n° 43 ; blocages : BLOQUE-A-LA-MAIN (BLOQUE-A-LA-MAIN : illisible ou hors de son schéma), BLOQUE-REMISE-INCERTAINE (la base du site est à remettre)`);
  });

  it('un dossier neuf : aucune publication, aucun envoi, aucun blocage ; un envoi illisible est dit sans arrivée', () => {
    expect(ecran(d, 'un')).toEqual({ fait: true, texte: 'C : aucune publication confirmée ; envoi en cours : aucun ; blocages : aucun', donnees: { source: 'un', c: null, envois: [], blocages: [], retraits: { ok: true }, recuperation: null } });
    mkdirSync(chemins(d).envois, { recursive: true });
    writeFileSync(join(chemins(d).envois, `${ID('H')}.json`), '{');
    const r = ecran(d, 'un');
    expect([r.texte, r.donnees?.envois]).toEqual([`C : aucune publication confirmée ; envoi en cours : ${ID('H')} (illisible) ; blocages : aucun`, [{ envoiId: ID('H'), arrivee: null }]]);
  });

  it('K1 (T-CONFLIT, PR-07b-8, tranche 8.3) : sans BLOQUE-RECUPERATION, recuperation est nul et aucun des deux fichiers n’est lu, même présents', () => {
    deposerJournee();
    mkdirSync(join(d, 'imports'));
    writeFileSync(join(d, 'imports', '7.conflit.json'), '{');
    writeFileSync(join(d, 'imports', 'defauts.json'), '{');
    espion.ecoute = true;
    const r = ecran(d, 'un');
    espion.ecoute = false;
    expect([r.donnees?.recuperation, espion.lus.filter((l) => l.includes('imports'))]).toEqual([null, []]);
  });

  it('un registre illisible : une erreur dite, jamais une pile ni un état vide (F4)', () => {
    mkdirSync(join(d, 'registre'));
    writeFileSync(chemins(d).publications, 'pas du json\n');
    expect(ecran(d, 'un')).toEqual({ fait: false, texte: 'publications.jsonl, ligne 1 : illisible ou hors de son schéma' });
  });

  it('VUE-ABA : préparer A, puis B, puis A de nouveau : vue A rend A ; ecran ne nomme aucune préparation', () => {
    const depart = lignes();
    const deA = lignes({ oeuvres: [...depart.oeuvres, oeuvreL('e')] });
    const a = deposerLot(depart, deA);
    const b = deposerLot(depart, lignes({ oeuvres: [...depart.oeuvres, oeuvreL('f')] }));
    expect(deposerLot(depart, deA)).toBe(a);
    const r = vue(d, a, 'un', HORLOGE);
    expect([r.fait, r.donnees?.preparation, r.donnees?.entites]).toEqual([true, a, [{ table: 'oeuvres', cle: 'e', op: 'ajout', champs: [{ champ: 'id', apres: 'e' }, { champ: 'title', apres: 'Œuvre e' }, { champ: 'types', apres: ['film'] }] }]]);
    expect(r.texte).toBe(`préparation ${a} : lot publication, du n° 41 au n° 42`);
    const e = JSON.stringify(ecran(d, 'un'));
    expect([e.includes(a), e.includes(b), e.includes('preparation')]).toEqual([false, false, false]);
  });
});

describe('vue : le nom avant toute lecture (D38), les arrêts dits (PR07b-5.1-a c)', () => {
  it('NOM-T : chaque nom de noms-preparation.json ; hors de sa forme, refusé sans aucune lecture', () => {
    expect(NOMS.cas.filter((c) => !c.valide).map((c) => c.preparation)).toEqual(expect.arrayContaining(['', '..', '41-0123456789ab/', '41\\0123456789ab', '41-0123456789abc']));
    for (const c of NOMS.cas) {
      expect([c.nom, formeDuNom(c.preparation)]).toEqual([c.nom, c.valide]);
      Object.assign(espion, { ecoute: true, lus: [] });
      const r = vue(d, c.preparation, 'un', HORLOGE);
      espion.ecoute = false;
      expect(r.fait).toBe(false);
      if (c.valide) expect(espion.lus.length, c.nom).toBeGreaterThan(0); // l'espion voit bien les lectures
      else expect([c.nom, r.texte, espion.lus]).toEqual([c.nom, 'un nom hors de sa forme (<départ>-<12 hex>) : rien n’est lu', []]);
    }
  });

  it('une préparation absente (ErreurDossier) et un export de l’arrivée d’une autre empreinte (EnvoiImpossible) : des erreurs dites', () => {
    expect(vue(d, '41-0123456789ab', 'un', HORLOGE)).toEqual({ fait: false, texte: 'préparation 41-0123456789ab, preparation.json : absent' });
    const nom = deposerLot(lignes(), L(1));
    ecrirePreparation(d, nom, { ...lirePreparation(d, nom), arrivee: point(42, L(2)) });
    expect(vue(d, nom, 'un', HORLOGE)).toEqual({ fait: false, texte: `préparation ${nom} : export d’une autre empreinte que l’arrivée` });
  });

  it('une erreur imprévue n’est pas maquillée en refus : elle remonte', () => {
    const nom = deposerLot(lignes(), L(1));
    espion.panne = '41.export.gz';
    expect(() => vue(d, nom, 'un', HORLOGE)).toThrow('panne du disque simulée');
  });
});

describe('ECRAN-1 : aucune écriture sous publication/', () => {
  it('ecran et vue laissent l’arbre à la même empreinte', () => {
    deposerJournee();
    const nom = deposerLot(lignes(), L(1));
    const avant = empreinteArbre();
    expect([ecran(d, 'un').fait, vue(d, nom, 'un', HORLOGE).fait]).toEqual([true, true]);
    expect(empreinteArbre()).toBe(avant);
  });

  it('T1-1 : vue d’un retour dont le journal a une ligne non rejouée : l’arbre garde la même empreinte, et le renouvellement n’est qu’essayé', () => {
    // e5 est retiré, e7 a une ligne retirerEpisode pas encore rejouée (jusqua 0) : un rejeu réécrirait l'état,
    // et sans `essai` la vue écrirait au journal le retrait renouvelé de e5.
    writeFileSync(chemins(d).retraits, `{"episodes":{"e5":{"etat":"retire","le":"2026-11-17T12:00:00.000Z","motif":"m"}},"jusqua":0,"source":"un","v":1}\n`);
    writeFileSync(chemins(d).episodes, '{"type":"retirerEpisode","guid":"e7","motif":"m","le":"2026-11-17T12:00:00.000Z"}\n');
    mkdirSync(join(d, 'exports'), { recursive: true });
    writeFileSync(chemins(d).exportDe(42), ecrireExport(L(0)).compresse);
    const nom = deposerPreparation(d, completLibre(L(1), 'retour', point(42, L(0)), 43) as unknown as Record<string, unknown>, L(1));
    const avant = empreinteArbre();
    const r = vue(d, nom, 'un', HORLOGE);
    expect([r.fait, r.donnees?.enTete.renouvellement]).toEqual([true, ['épisode e5 retiré que le retour n° 43 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)']]);
    expect(empreinteArbre()).toBe(avant);
  });

  it('T1-2 : vue d’une préparation d’une autre source que la commande : un refus dit, rien n’est lu au-delà', () => {
    const nom = deposerLot(lignes(), L(1));
    expect(vue(d, nom, 'deux', HORLOGE)).toEqual({ fait: false, texte: `préparation ${nom} : de la source un, la commande de deux` });
  });
});

describe('ecran : l’état des retraits est un champ à part, jamais ce qui cache C, l’envoi et les blocages (T2-1, T2-2, F4)', () => {
  const ERREUR_ABSENT = /^retraits-episodes\.json : absent ; l’amorçage \(node scripts\/amorcer\.ts\) le crée/;
  it('C nul et fichier absent (dossier neuf) : pas une erreur, retraits ok', () => {
    rmSync(chemins(d).retraits);
    expect(ecran(d, 'un')).toEqual({ fait: true, texte: 'C : aucune publication confirmée ; envoi en cours : aucun ; blocages : aucun', donnees: { source: 'un', c: null, envois: [], blocages: [], retraits: { ok: true }, recuperation: null } });
  });

  it('C présent et fichier absent : l’erreur est dite dans retraits, C, l’envoi et les blocages restent rendus', () => {
    deposerJournee();
    rmSync(chemins(d).retraits);
    const r = ecran(d, 'un');
    expect([r.fait, r.donnees?.c?.numero, r.donnees?.envois.length, r.donnees?.blocages.length]).toEqual([true, 42, 1, 2]);
    expect(r.donnees?.retraits).toEqual({ erreur: expect.stringMatching(ERREUR_ABSENT) });
    expect(r.texte).toMatch(/ ; retraits : retraits-episodes\.json : absent/);
  });

  it('retraits-episodes.json d’une autre source : l’erreur est dite dans retraits, le reste est rendu', () => {
    deposerJournee();
    const r = ecran(d, 'deux');
    expect([r.fait, r.donnees?.c?.numero, r.donnees?.retraits]).toEqual([true, 42, { erreur: 'retraits-episodes.json : d’une autre source (un), pas de deux' }]);
  });

  it('journal plus court que l’état (restauration) : l’erreur est dite, un BLOQUE-APRES-RESTAURATION posé reste affiché', () => {
    writeFileSync(chemins(d).retraits, '{"episodes":{},"jusqua":5,"source":"un","v":1}\n');
    writeFileSync(chemins(d).episodes, '{"type":"retirerEpisode","guid":"e7","motif":"m","le":"2026-11-17T12:00:00.000Z"}\n');
    writeFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), JSON.stringify({ v: 1, le: iso(T0), motif: 'restauration à contrôler' }));
    const r = ecran(d, 'un');
    expect(r.fait).toBe(true);
    expect(r.donnees?.blocages).toEqual([{ nom: 'BLOQUE-APRES-RESTAURATION', le: iso(T0), motif: 'restauration à contrôler' }]);
    expect(r.donnees?.retraits).toEqual({ erreur: 'retraits-episodes.json reflète 5 lignes, evenements-episodes.jsonl n’en a que 1 : un journal plus court que l’état (une restauration ?), à réparer' });
  });

  // PR-SAUVEGARDE, S7b (RS-3, F1) : le blocage de `restaurer-v2.sh remettre` est lu par l'écran à son schéma, sans « illisible ».
  it('BLOQUE-APRES-RESTAURATION posé par restaurer-v2.sh remettre : l’écran le lit à son schéma (le, motif)', () => {
    const octets = readFileSync(new URL('../fixtures/sauvegarde/BLOQUE-APRES-RESTAURATION', import.meta.url), 'utf8');
    writeFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), octets);
    const { le, motif } = JSON.parse(octets) as { le: string; motif: string };
    expect(ecran(d, 'un').donnees?.blocages).toEqual([{ nom: 'BLOQUE-APRES-RESTAURATION', le, motif }]);
  });

  it('une panne imprévue de lecture de l’état remonte, jamais maquillée en erreur dite', () => {
    writeFileSync(chemins(d).episodes, '');
    espion.panne = 'evenements-episodes.jsonl';
    expect(() => ecran(d, 'un')).toThrow('panne du disque simulée');
  });

  it('un journal en avance sur l’état : l’écran rejoue en mémoire et n’écrit rien (D29)', () => {
    writeFileSync(chemins(d).episodes, '{"type":"retirerEpisode","guid":"e7","motif":"m","le":"2026-11-17T12:00:00.000Z"}\n');
    const avant = empreinteArbre();
    expect(ecran(d, 'un').donnees?.retraits).toEqual({ ok: true });
    expect(empreinteArbre()).toBe(avant);
  });
});
