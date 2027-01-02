/**
 * `etat` sur la base de test (plan PR-07 § 4.4.1, § 5.4 et § 19.5 : ETAT-1 à
 * ETAT-7 ; PR07-D100 à D105) : la lecture cohérente de la ligne d'état et des
 * colonnes, l'empreinte recalculée, les colonnes en désaccord (la table du
 * § 19.3.3), le témoin et la copie dans leurs trois classes, `aDepasser`
 * égal à celui du 409 d'un lot, l'ordre des lectures (les fichiers avant la
 * transaction) et `paquetMax`. Les cas sans base (base injoignable, ligne
 * d'état illisible, ETAT-8) : `tests/server/publication/lectures.test.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../../src/lib/catalog/plafonds.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { cheminsPublication, ecrireCopie, ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { appliquer } from '../../src/server/publication/appliquer.ts';
import { lireEtat } from '../../src/server/publication/etat.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { Refus } from '../../src/server/publication/refus.ts';
import { citationL, episodeL, lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';
import { contexteEtat, instantaneDe } from '../server/publication/aidesLectures.ts';
import { banc, L, lot, nouvelId, point, recu, remettre } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

const E0 = empreinte(L(0));
/** Une citation à `guestWork: true` : la colonne `leur_oeuvre` se lit 1 (ETAT-3). */
const AVEC_LEUR_OEUVRE = lignes({ citations: [citationL('c1', 'a', 'e1', { guestWork: true }), citationL('c2', 'b', 'e2'), citationL('c3', 'c', 'e3'), citationL('c4', 'd', 'e4')] });

describe.runIf(BASE)('etat sur la base de test (PR07-D100 à D105)', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  let paquet: number;
  const sql = (texte: string, valeurs: unknown[] = []): Promise<unknown> => avecConnexion(base, (s) => s.requete(texte, valeurs));
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
    paquet = (await avecConnexion(base, (s) => s.requete('SELECT @@max_allowed_packet AS p')))[0].p as number;
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await remettre(base, L(0), 41);
    b = banc(base);
  });
  afterEach(() => b.fermer());

  it('ETAT-1 : une base saine : chaque champ du § 4.4.1, le modèle du contexte et celui de la base à part', async () => {
    const vu = { courant: instantaneDe(L(0), 41), etat: { etat: 'ok' as const, causes: [] } };
    expect(await lireEtat(contexteEtat(b, { modele: 7 }, vu))).toEqual({
      v: 1, source: 'un', modele: 7, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
      base: { statut: 'lue', numero: 41, empreinteEnregistree: E0, empreinteRecalculee: E0, modele: 1, publieLe: '2026-11-17T11:00:00.000Z', paquetMax: paquet },
      colonnesEnDesaccord: { nombre: 0, exemples: [] },
      instantane: { numero: 41, empreinte: E0, origine: 'base', publieLe: '2026-11-17T11:00:00.000Z' },
      copie: { classe: 'absente' }, temoin: { classe: 'absent' },
      service: { etat: 'ok', causes: [] },
      limites: { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX, mesure: null, mesureMalFormee: false },
      buildId: '0123456789ab', buildIdVide: false, vignettesAbsentes: null, listes: null,
    });
  });

  it('ETAT-2 : une ligne modifiée à la main dans donnees : l’empreinte recalculée diffère ; les lignes reposées : égales de nouveau', async () => {
    const modifiee = L(0);
    modifiee.oeuvres = modifiee.oeuvres.map((o) => (o.id === 'a' ? oeuvreL('a', { title: 'Œuvre a' , year: 1999 }) : o));
    await sql("UPDATE oeuvres SET donnees = ? WHERE source_id = ? AND id = 'a'", [canonique(modifiee.oeuvres[0]), SRC]);
    const e = await lireEtat(contexteEtat(b));
    expect([e.base.statut, e.base.statut === 'lue' && e.base.empreinteEnregistree, e.base.statut === 'lue' && e.base.empreinteRecalculee]).toEqual(['lue', E0, empreinte(modifiee)]);
    // La colonne `annee` (NULL) ne suit plus `donnees` (1999) : un couple.
    expect(e.colonnesEnDesaccord).toEqual({ nombre: 1, exemples: [{ table: 'oeuvres', cle: 'a', colonne: 'annee' }] });
    await remettre(base, L(0), 41);
    const apres = await lireEtat(contexteEtat(b));
    expect([apres.base.statut === 'lue' && apres.base.empreinteRecalculee, apres.colonnesEnDesaccord]).toEqual([E0, { nombre: 0, exemples: [] }]);
  });

  it('ETAT-2 (PR07-D102) : une ligne illisible : empreinteRecalculee null, un seul couple, colonne donnees ; un texte non canonique compte sans changer l’empreinte', async () => {
    await sql("UPDATE oeuvres SET donnees = 'pas du json' WHERE source_id = ? AND id = 'b'", [SRC]);
    const e = await lireEtat(contexteEtat(b));
    expect([e.base.statut === 'lue' && e.base.empreinteRecalculee, e.colonnesEnDesaccord]).toEqual([null, { nombre: 1, exemples: [{ table: 'oeuvres', cle: 'b', colonne: 'donnees' }] }]);
    await remettre(base, L(0), 41);
    await sql("UPDATE oeuvres SET donnees = ? WHERE source_id = ? AND id = 'c'", [JSON.stringify(oeuvreL('c'), null, 1), SRC]);
    const f = await lireEtat(contexteEtat(b));
    expect([f.base.statut === 'lue' && f.base.empreinteRecalculee, f.colonnesEnDesaccord]).toEqual([E0, { nombre: 1, exemples: [{ table: 'oeuvres', cle: 'c', colonne: 'donnees' }] }]);
  });

  it('ETAT-3 : deux colonnes d’une ligne modifiées à la main : deux couples, donnees intacte ; leur_oeuvre lu 1 et publie_le en texte ne comptent pas ; reposées : 0', async () => {
    await remettre(base, AVEC_LEUR_OEUVRE, 41);
    await sql("UPDATE oeuvres SET titre = 'Autre', annee = 1999 WHERE source_id = ? AND id = 'b'", [SRC]);
    const e = await lireEtat(contexteEtat(b));
    expect(e.base.statut === 'lue' && e.base.empreinteRecalculee).toBe(empreinte(AVEC_LEUR_OEUVRE));
    expect(e.colonnesEnDesaccord).toEqual({ nombre: 2, exemples: [{ table: 'oeuvres', cle: 'b', colonne: 'titre' }, { table: 'oeuvres', cle: 'b', colonne: 'annee' }] });
    await remettre(base, AVEC_LEUR_OEUVRE, 41);
    expect((await lireEtat(contexteEtat(b))).colonnesEnDesaccord).toEqual({ nombre: 0, exemples: [] });
  });

  it('ETAT-3 (PR07-D104) : leur_oeuvre posé à 2 à la main ne se ramène à aucun booléen et compte', async () => {
    await sql("UPDATE citations SET leur_oeuvre = 2 WHERE source_id = ? AND id = 'c2'", [SRC]);
    expect((await lireEtat(contexteEtat(b))).colonnesEnDesaccord).toEqual({ nombre: 1, exemples: [{ table: 'citations', cle: 'c2', colonne: 'leur_oeuvre' }] });
  });

  it('ETAT-3 (§ 19.3.3) : une clé hors forme se dit « (hors forme) » ; 21 couples : nombre 21, vingt exemples dans l’ordre de la clé', async () => {
    await sql("UPDATE redirections SET de_id = 'HORS FORME' WHERE source_id = ?", [SRC]);
    expect((await lireEtat(contexteEtat(b))).colonnesEnDesaccord).toEqual({ nombre: 1, exemples: [{ table: 'redirections', cle: '(hors forme)', colonne: 'de_id' }] });
    // L(17) : e1 à e4 et e5 à e21, 21 épisodes ; leur ordre est celui de la clé (`guid`, en texte).
    await remettre(base, L(17), 41);
    await sql("UPDATE episodes SET titre = 'X' WHERE source_id = ?", [SRC]);
    const c = (await lireEtat(contexteEtat(b))).colonnesEnDesaccord;
    expect([c?.nombre, c?.exemples.length, c?.exemples.slice(0, 3)]).toEqual([21, 20, ['e1', 'e10', 'e11'].map((cle) => ({ table: 'episodes', cle, colonne: 'titre' }))]);
  });

  it('ETAT-4 : le témoin et la copie illisibles, sans motif ; lus, avec leur numéro ; une copie en retard sur la base, les causes du service telles quelles', async () => {
    const { temoin, copie } = cheminsPublication(SRC, b.o.env);
    mkdirSync(dirname(temoin), { recursive: true });
    writeFileSync(temoin, 'pas du json\n');
    writeFileSync(copie, 'x');
    const causes = [{ cause: 'copie-illisible' as never, motif: 'la copie ne se décompresse pas' }];
    const e = await lireEtat(contexteEtat(b, {}, { courant: null, etat: { etat: 'degrade', causes } }));
    expect([e.temoin, e.copie, e.service]).toEqual([{ classe: 'illisible' }, { classe: 'illisible' }, { etat: 'degrade', causes }]);
    const envoiId = nouvelId();
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId }, b.o);
    await ecrireCopie(SRC, 40, L(0), '2026-11-17T10:00:00.000Z', b.o);
    const f = await lireEtat(contexteEtat(b));
    expect([f.temoin, f.copie, f.baseEnRetard, f.aDepasser]).toEqual([{ classe: 'lu', numero: 41, empreinte: E0, envoiId }, { classe: 'lue', numero: 40, empreinte: E0 }, false, 41]);
  });

  it('ETAT-4 (S7) : une copie d’en-tête lisible à 43 et d’export abîmé, sur une base à 41 : lue, 43, aDepasser 43', async () => {
    const { copie } = cheminsPublication(SRC, b.o.env);
    mkdirSync(dirname(copie), { recursive: true });
    const entete = canonique({ empreinte: 'c'.repeat(64), numero: 43, publieLe: '2026-11-17T10:00:00.000Z', source: SRC, v: 2 });
    writeFileSync(copie, gzipSync(Buffer.from(`copie\t${entete}\nce n’est pas un export\n`, 'utf8')));
    const e = await lireEtat(contexteEtat(b));
    expect([e.copie, e.aDepasser, e.baseEnRetard]).toEqual([{ classe: 'lue', numero: 43, empreinte: 'c'.repeat(64) }, 43, true]);
  });

  it('ETAT-5 (D43) : un témoin à 42 sur une base à 41 : baseEnRetard, aDepasser 42, la valeur du 409 d’un lot au même moment', async () => {
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: nouvelId() }, b.o);
    const e = await lireEtat(contexteEtat(b));
    const r = await appliquer(await recu(lot(L(0), L(1), point(41, L(0)))), b.ctx);
    expect(r instanceof Refus ? [r.code, r.champs.aDepasser] : r).toEqual(['base-en-retard', 42]);
    expect([e.baseEnRetard, e.aDepasser]).toEqual([true, 42]);
  });

  it('ETAT-6 (PR07-D100) : une publication entre les fichiers et la transaction : la base lue à 42, le témoin d’avant, baseEnRetard faux', async () => {
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    const e = await lireEtat(contexteEtat(b), {
      entreLesLectures: async () => {
        expect((await appliquer(envoi, b.ctx)) instanceof Refus).toBe(false);
      },
    });
    expect([e.base.statut === 'lue' && e.base.numero, e.temoin, e.copie, e.baseEnRetard]).toEqual([42, { classe: 'absent' }, { classe: 'absente' }, false]);
  });

  it('ETAT-6 bis (revue 1 de 07-4, R-2) : etat lu entre le témoin et le COMMIT d’une publication : la base relue après le COMMIT, à 42, baseEnRetard faux', async () => {
    const envoi = await recu(lot(L(0), L(1), point(41, L(0))));
    let lacher!: () => void;
    const tenue = new Promise<void>((r) => { lacher = r; });
    const crochets: number[] = [];
    let etat: Promise<Awaited<ReturnType<typeof lireEtat>>> | undefined;
    // Le crochet 9 d'appliquer (D33) tient la publication entre son témoin et son COMMIT ; etat la lâche entre ses deux lectures.
    b.ctx.crochet = async (n) => {
      if (n !== 9) return;
      etat = lireEtat(contexteEtat(b), {
        entreLesLectures: async (k) => {
          crochets.push(k);
          if (k === 2) {
            lacher();
            await publication;
          }
        },
      });
      // Sans seconde lecture, etat finit seul : la publication est lâchée aussi, et l'attendu échoue sans attendre le délai.
      await Promise.race([tenue, etat]);
    };
    const publication = appliquer(envoi, b.ctx);
    expect((await publication) instanceof Refus).toBe(false);
    const e = await (etat as Promise<Awaited<ReturnType<typeof lireEtat>>>);
    expect([crochets, e.base.statut === 'lue' && e.base.numero, e.temoin.classe === 'lu' && e.temoin.numero, e.baseEnRetard, e.aDepasser]).toEqual([[1, 2], 42, 42, false, 42]);
  });

  it('ETAT-6 bis (R-2) : un témoin à 42 sur une base restée à 41 (une publication annulée après son témoin) : relue, toujours en retard', async () => {
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: nouvelId() }, b.o);
    const crochets: number[] = [];
    const e = await lireEtat(contexteEtat(b), { entreLesLectures: (k) => void crochets.push(k) });
    expect([crochets, e.base.statut === 'lue' && e.base.numero, e.baseEnRetard, e.aDepasser]).toEqual([[1, 2], 41, true, 42]);
    // Le numéro servi à 42 aussi : il ne s'écrit qu'après un COMMIT, la base est en retard pour de bon, sans relecture.
    const servi: number[] = [];
    const ctx = contexteEtat(b);
    const s = await lireEtat({ ...ctx, service: { ...ctx.service, numeroServiMax: () => 42 } }, { entreLesLectures: (k) => void servi.push(k) });
    expect([servi, s.baseEnRetard, s.aDepasser]).toEqual([[1], true, 42]);
    // La copie à 42 de même (elle s'écrit après le COMMIT) ; une copie à 41, au niveau de la base, ne l'empêche pas.
    const copies: unknown[] = [];
    for (const n of [41, 42]) {
      await ecrireCopie(SRC, n, L(1), '2026-11-17T12:00:00.000Z', b.o);
      const vus: number[] = [];
      const c = await lireEtat(contexteEtat(b), { entreLesLectures: (k) => void vus.push(k) });
      copies.push([n, vus, c.baseEnRetard]);
    }
    expect(copies).toEqual([[41, [1, 2], true], [42, [1], true]]);
  });

  it('ETAT-7 (PR07-D105) : paquetMax est le @@max_allowed_packet lu par le test', async () => {
    const e = await lireEtat(contexteEtat(b));
    expect([e.base.statut === 'lue' && e.base.paquetMax, typeof paquet]).toEqual([paquet, 'number']);
  });

  it('ETAT-2 : un épisode posé sans date, une année absente : NULL des deux côtés, aucun couple', async () => {
    const { date: _sansDate, ...e4 } = episodeL('e4');
    const l = lignes({ episodes: [...['e1', 'e2', 'e3'].map((g) => episodeL(g)), e4] });
    await remettre(base, l, 41);
    expect((await lireEtat(contexteEtat(b))).colonnesEnDesaccord).toEqual({ nombre: 0, exemples: [] });
  });
});
