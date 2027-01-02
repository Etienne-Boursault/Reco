/**
 * Le départ et l'approbation d'un envoi, sur la base de test (plan PR-07
 * § 4.2.1, étapes 4 et 4 bis ; § 4.2.3, A1 à A8 ; § 5.2) : DEPART-1 à
 * DEPART-5, ECRIT-4, JRNL-1 (la ligne de `publications`) et DATE-1
 * (`mis_a_jour` à l'heure injectée). Chaque refus laisse la base, les
 * journaux, le témoin et la copie inchangés, relus octet pour octet.
 */
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import { lireTextes } from '../../src/server/bdd/lecture.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { POSTE, VENUS } from '../server/publication/aidesGuichet.ts';
import { approuver, banc, complet, etatDeLaBase, issue, L, lot, nouvelId, photo, point, publier, quarantaines, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

const MIN = 60_000;
const HEURE = 60 * MIN;

describe.runIf(BASE)('Le départ et l’approbation, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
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

  it('DEPART-1 : un lot parti de la n° 40 sur une base à 41 : 409 depart, avec etat ; rien ne change', async () => {
    const avant = await photo(base, b);
    const { r } = await publier(b, lot(L(0), L(1), { numero: 40, empreinte: empreinte(L(0)) }));
    expect(issue(r)).toBe('409 depart');
    expect((r as { champs: unknown }).champs).toEqual({ etat: point(41, L(0)) });
    expect(await photo(base, b)).toBe(avant);
  });

  it('DEPART-1 (R5) : même numéro, autre empreinte : 409 depart, aucune quarantaine, rien ne change', async () => {
    const avant = await photo(base, b);
    const { r } = await publier(b, lot(L(2), L(3), point(41, L(2))));
    expect(issue(r)).toBe('409 depart');
    expect(await photo(base, b)).toBe(avant);
  });

  it('DEPART-2 : une empreinte d’arrivée fausse : 409 ecart, une quarantaine qui se décompresse en le corps, la base inchangée', async () => {
    const corps = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
    const faux = approuver({ ...corps, apres: { numero: 42, empreinte: 'f'.repeat(64) } });
    const lignesAvant = await avecConnexion(base, (s) => lireTextes(s, SRC));
    const { envoi, r } = await publier(b, faux);
    expect(issue(r)).toBe('409 ecart');
    const q = await quarantaines(base);
    expect(q).toEqual([{ motif: 'ecart', envoi_id: envoi.enveloppe.envoiId, contenu: envoi.octets.toString('utf8') }]);
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(41, L(0)));
    expect((await etatDeLaBase(base)).publications).toBe(0);
    expect(await avecConnexion(base, (s) => lireTextes(s, SRC))).toEqual(lignesAvant);
  });

  it('DEPART-3 : A2 à A5, chacun 409 approbation-perimee, rien d’écrit ; un événement ajouté après l’approbation : A4', async () => {
    const depart = point(41, L(0));
    const sans = lot(L(0), L(1), depart, [], { approbation: false });
    const cas = [
      sans,
      approuver(sans, { approbation: { base: { numero: 40, empreinte: depart.empreinte } } }),
      approuver(sans, { approbation: { apres: { numero: 42, empreinte: 'f'.repeat(64) } } }),
      approuver(sans, { approbation: { lotSha256: 'c'.repeat(64) } }),
      { ...approuver(sans), evenements: [{ rang: 0, type: 'emettre', id: 'neuve', cles: [['titre', 'neuve']] }] },
    ];
    const avant = await photo(base, b);
    for (const c of cas) expect(issue((await publier(b, c)).r)).toBe('409 approbation-perimee');
    expect(await photo(base, b)).toBe(avant);
    // A5 : une approbation déjà au journal, jointe au lot suivant.
    const premier = approuver(sans);
    expect(issue((await publier(b, premier)).r)).toBe('applique 42 ecrite refuse');
    const id = (premier.approbation as { approbationId: string }).approbationId;
    const suivant = approuver(lot(L(1), L(2), point(42, L(1)), [], { approbation: false }), { approbation: { approbationId: id } });
    expect(issue((await publier(b, suivant)).r)).toBe('409 approbation-perimee');
    expect((await etatDeLaBase(base)).etat.numero).toBe(42);
  });

  it('DEPART-4 : l’approbation d’un lot A jointe à un lot B de même départ : A4 ; son lotSha256 réécrit pour B : 409 ecart, rien de publié', async () => {
    const depart = point(41, L(0));
    const a = lot(L(0), L(1), depart);
    const bSans = lot(L(0), L(2), depart, [], { approbation: false });
    const garde = { ...bSans, apres: a.apres, approbation: a.approbation };
    expect(issue((await publier(b, garde)).r)).toBe('409 approbation-perimee');
    const reecrite = { ...bSans, apres: a.apres, approbation: { ...(a.approbation as object), lotSha256: lotSha256(bSans as never) } };
    expect(issue((await publier(b, reecrite)).r)).toBe('409 ecart');
    expect((await etatDeLaBase(base)).etat).toMatchObject(depart);
  });

  it('DEPART-5 : A6 et A7 sur l’horloge injectée : +6 min périmée, +4 min appliquée ; 24 h + 1 ms expirée, 24 h exactement appliquée', async () => {
    const depart = point(41, L(0));
    const essai = async (le: number): Promise<string> => {
      await remettre(base, L(0), 41);
      b.fermer();
      b = banc(base);
      return issue((await publier(b, lot(L(0), L(1), depart, [], { le }), { emisLe: T0 })).r);
    };
    expect(await essai(T0 + 6 * MIN)).toBe('409 approbation-perimee');
    expect(await essai(T0 + 4 * MIN)).toBe('applique 42 ecrite refuse');
    expect(await essai(T0 - 24 * HEURE - 1)).toBe('409 approbation-expiree');
    expect(await essai(T0 - 24 * HEURE)).toBe('applique 42 ecrite refuse');
  });

  it('ECRIT-4 : un renvoi complet retour sans approbation : 409 ; une remise sans approbation sous la clé de remise : appliquée', async () => {
    expect(issue((await publier(b, complet(L(2), 'retour', point(41, L(0)), 42, { approbation: false }))).r)).toBe('409 approbation-perimee');
    expect(issue((await publier(b, complet(L(2), 'remise', point(41, L(0)), 42), { cle: VENUS })).r)).toBe('applique 42 ecrite refuse');
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(42, L(2)));
  });

  it('JRNL-1 : la ligne de publications, exactement les colonnes de 02 § 9 ; ses comptes ; un resume faux : 400 resume', async () => {
    const corps = lot(L(0), L(1), point(41, L(0)));
    b.horloge.t = T0 + 1_234;
    const { envoi, r } = await publier(b, corps, { cle: POSTE, emisLe: T0 });
    expect(issue(r)).toBe('applique 42 ecrite refuse');
    const [ligne] = await avecConnexion(base, (s) => s.requete('SELECT * FROM publications'));
    const { contenu, ...reste } = ligne;
    expect(reste).toEqual({
      source_id: SRC, numero: 42, type: 'lot', motif: 'publication', base_numero: 41, base_empreinte: empreinte(L(0)), empreinte: empreinte(L(1)),
      cle_id: POSTE, envoi_id: envoi.enveloppe.envoiId, approbation_id: (corps.approbation as { approbationId: string }).approbationId,
      emis_le: '2026-11-17 12:00:00.000', recu_le: '2026-11-17 12:00:01.234', ajouts: 2, modifications: 0, retraits: 0, octets: (contenu as Buffer).length,
    });
    expect(gunzipSync(contenu as Buffer).toString('utf8')).toBe(envoi.octets.toString('utf8'));
    // Une remise : approbation_id nul ; ses comptes : les lignes posées, et les lignes retirées par le vidage.
    const { envoi: e2 } = await publier(b, complet(L(0), 'remise', point(42, L(1)), 43));
    const [remise] = await avecConnexion(base, (s) => s.requete('SELECT approbation_id, ajouts, modifications, retraits, cle_id FROM publications WHERE envoi_id = ?', [e2.enveloppe.envoiId]));
    expect(remise).toEqual({ approbation_id: null, ajouts: 16, modifications: 0, retraits: 18, cle_id: VENUS });
    // Un resume qui ne compte pas les changements (le lotSha256 ne le couvre pas) : 400 resume, avant toute écriture.
    const faux = lot(L(0), L(1), point(43, L(0)));
    const avant = await photo(base, b);
    expect(issue((await publier(b, { ...faux, resume: { ajouts: 1, modifications: 0, retraits: 0 } })).r)).toBe('400 resume');
    expect(issue((await publier(b, { ...faux, resume: { ajouts: 2, modifications: 0, retraits: 1 } })).r)).toBe('400 resume');
    expect(await photo(base, b)).toBe(avant);
  });

  it('DATE-1 : mis_a_jour égale l’heure injectée après un lot, un complet premiere, migration, retour et une remise ; un deja-applique ne le change pas', async () => {
    const heure = (t: number): string => new Date(t).toISOString().slice(0, 23).replace('T', ' ');
    const envois = [
      lot(L(0), L(1), point(41, L(0))),
      complet(L(2), 'premiere', point(42, L(1)), 43),
      complet(L(1), 'migration', point(43, L(2)), 44),
      complet(L(0), 'retour', point(44, L(1)), 45),
      complet(L(2), 'remise', point(45, L(0)), 46),
    ];
    let t = T0;
    for (const corps of envois) {
      t += 7 * MIN + 3;
      b.horloge.t = t;
      const r = (await publier(b, corps, { emisLe: t })).r;
      expect(issue(r)).toMatch(/^applique /);
      expect((await etatDeLaBase(base)).etat.mis_a_jour).toBe(heure(t));
    }
    const id = nouvelId();
    b.horloge.t = t + MIN;
    const dernier = lot(L(2), L(3), point(46, L(2)), [], { le: t + MIN });
    await publier(b, dernier, { envoiId: id, emisLe: t + MIN });
    b.horloge.t = t + 2 * MIN;
    expect(issue((await publier(b, dernier, { envoiId: id, emisLe: t + 2 * MIN })).r)).toBe('deja-applique 47 inchangee');
    expect((await etatDeLaBase(base)).etat.mis_a_jour).toBe(heure(t + MIN));
  });
});
