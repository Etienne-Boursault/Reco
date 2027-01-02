/**
 * Les liens du fichier de correction (plan PR-07c § 3.3, § 4.4, C2, C10 et C11 ; PR07c-D8, D16, D17, 24/11/2026) :
 * leur forme lue en C2, leurs trois états, les règles de liste, puis l'arrivée et ses rangs. Les attendus sont écrits à
 * la main (F6). Le passage par le vrai importeur est pour la tranche 5b.
 */
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import { reglesPublication } from '../../src/lib/catalog/reglesPublication.ts';
import { lireCorrection } from '../../src/poste/correction.ts';
import type { LigneLien } from '../../src/poste/correction.ts';
import { appliquerLiens, jugerLiens } from '../../src/poste/correctionLiens.ts';
import { lignes, SRC } from '../catalog/lignesFixture.ts';

type Lien = Record<string, unknown>;
type Liste = 'lien' | 'perso' | 'diffuseur';

/** Un lien tel que le fichier le décrit : sans rang (D16), sa clé tirée de `cleLien` (D8). */
const lien = (liste: Liste, url: string, plus: Lien = {}, oeuvreId = 'a'): Lien => ({
  id: cleLien({ oeuvreId, liste, url, region: plus.region as string | undefined }),
  oeuvreId, liste, url, ...(liste === 'diffuseur' ? { name: 'D' } : { label: 'L' }), ...plus,
});
/** Les liens en ligne, rangés dans l'ordre donné au sein de chaque liste. */
const site = (...ls: Lien[]) => {
  const vus = new Map<string, number>();
  return lignes({
    liens: ls.map((l) => {
      const g = `${l.oeuvreId}|${l.liste}`;
      const rang = vus.get(g) ?? 0;
      vus.set(g, rang + 1);
      return { ...l, rang };
    }),
  });
};
let n = 0;
const ligne = (avant: Lien | null, apres: Lien | null, id = ((apres ?? avant) as Lien).id as string): LigneLien => ({ n: ++n, table: 'liens', id, avant, apres });
const etats = (ls: LigneLien[], l = site()) => jugerLiens(ls, l).map((j) => j.etat);
/** L'arrivée d'une liste : chaque adresse avec son rang. */
const rangs = (l: ReturnType<typeof site>, liste: Liste, oeuvreId = 'a') =>
  l.liens.filter((x) => x.liste === liste && x.oeuvreId === oeuvreId).sort((x, y) => (x.rang as number) - (y.rang as number)).map((x) => [x.url, x.rang]);

const U1 = 'https://exemple.fr/1';
const U2 = 'https://exemple.fr/2';
const U3 = 'https://exemple.fr/3';
const U4 = 'https://exemple.fr/4';

describe('C2, D8 : la forme d’un lien', () => {
  const fichier = (...l: unknown[]): Buffer => Buffer.from(`${l.map((x) => JSON.stringify(x)).join('\n')}\n`);
  const refus = (...l: unknown[]): string => {
    const r = lireCorrection(fichier(...l));
    if (r.ok) throw new Error('le fichier devait être refusé');
    return r.texte;
  };

  it('lit un ajout, une modification et un retrait bien formés', () => {
    const a = lien('diffuseur', U1);
    const b = lien('diffuseur', U2, { region: 'FR' });
    const c = lien('diffuseur', U3);
    const r = lireCorrection(fichier(
      { table: 'liens', id: a.id, avant: null, apres: a },
      { table: 'liens', id: b.id, avant: b, apres: { ...b, name: 'Autre' } },
      { table: 'liens', id: c.id, avant: c, apres: null },
    ));
    expect(r.ok).toBe(true);
  });

  it('refuse un côté hors du schéma publié, chaque champ nommé', () => {
    const { label: _l, ...sansLibelle } = lien('perso', U1);
    expect(refus({ table: 'liens', id: sansLibelle.id, avant: null, apres: { ...sansLibelle, kind: 'inconnu' } }))
      .toMatch(/^ligne 1 : le lien apres ne suit pas le schéma : label : .+ ; kind : .+$/);
    const d = lien('diffuseur', U1);
    expect(refus({ table: 'liens', id: d.id, avant: { ...d, url: 'pas une url' }, apres: null }))
      .toBe('ligne 1 : le lien avant ne suit pas le schéma : url : pas une adresse lisible par new URL');
  });

  it('un champ inconnu est nommé sans ses caractères de contrôle', () => {
    const a = lien('lien', U1);
    expect(refus({ table: 'liens', id: a.id, avant: null, apres: { ...a, 'x\u001b[2J': 1 } }))
      .toBe('ligne 1 : le lien apres ne suit pas le schéma : x\\u{1b}[2J : champ hors de la liste fermée');
  });

  it('D8 : l’id d’un côté est celui de la ligne', () => {
    const a = lien('lien', U1);
    const b = lien('lien', U2);
    expect(refus({ table: 'liens', id: b.id, avant: null, apres: a })).toBe('ligne 1 : le lien apres porte un autre id que sa ligne');
  });

  it('D8 : la clé est `cleLien` du côté donné, région comprise', () => {
    const a = lien('lien', U1);
    const cle = cleLien({ oeuvreId: 'a', liste: 'lien', url: U1, region: 'FR' });
    expect(refus({ table: 'liens', id: a.id, avant: null, apres: { ...a, region: 'FR' } }))
      .toBe(`ligne 1 : le lien apres a pour clé ${cle}, pas ${a.id}`);
  });

  it('D8 : un id venu du fichier est montré sans ses caractères de contrôle', () => {
    const a = { ...lien('lien', U1), id: 'k\u001b[2J' };
    expect(refus({ table: 'liens', id: a.id, avant: null, apres: a })).toBe(`ligne 1 : le lien apres a pour clé ${cleLien({ oeuvreId: 'a', liste: 'lien', url: U1 })}, pas k\\u{1b}[2J`);
  });

  it('D8 : une modification ne change pas la clé (adresse, liste ou région)', () => {
    const a = lien('diffuseur', U1);
    expect(refus({ table: 'liens', id: a.id, avant: a, apres: { ...a, url: U2 } }))
      .toBe(`ligne 1 : le lien apres a pour clé ${cleLien({ oeuvreId: 'a', liste: 'diffuseur', url: U2 })}, pas ${a.id}`);
  });
});

describe('§ 4.4 : les trois états d’un lien, son rang ignoré (D16)', () => {
  const a = lien('lien', U1);
  const b = lien('lien', U2);
  const enLigne = () => site(lien('lien', U3), a, b);

  it('ajout : clé absente, adresse libre : s’applique ; le même lien déjà là : « déjà » ; un autre sous la clé : bloque', () => {
    const neuf = lien('lien', U4);
    expect(jugerLiens([ligne(null, neuf, neuf.id as string)], enLigne())).toEqual([{ n, etat: 'applique' }]);
    expect(jugerLiens([ligne(null, a)], enLigne())).toEqual([{ n, etat: 'deja', texte: `ligne ${n} : déjà à la valeur voulue : retire cette ligne du fichier` }]);
    expect(jugerLiens([ligne(null, { ...a, label: 'Autre' })], enLigne())).toEqual([{
      n, etat: 'bloque',
      texte: `ligne ${n} : lien ${a.id} : en ligne « ${JSON.stringify({ id: a.id, label: 'L', liste: 'lien', oeuvreId: 'a', url: U1 })} », ton fichier attendait absent pour écrire « ${JSON.stringify({ id: a.id, label: 'Autre', liste: 'lien', oeuvreId: 'a', url: U1 })} » : rien n’est envoyé`,
    }]);
  });

  it('ajout sur une œuvre absente : bloque, créer est refusé', () => {
    const z = lien('lien', U1, {}, 'zz');
    expect(jugerLiens([ligne(null, z)], enLigne())).toEqual([{ n, etat: 'bloque', texte: `ligne ${n} : lien ${z.id} : œuvre zz introuvable : créer est refusé` }]);
  });

  it('retrait : le lien attendu s’applique ; déjà absent : « déjà » ; un autre : bloque', () => {
    expect(etats([ligne(a, null)], enLigne())).toEqual(['applique']);
    expect(etats([ligne(lien('lien', U4), null)], enLigne())).toEqual(['deja']);
    expect(etats([ligne({ ...a, label: 'Autre' }, null)], enLigne())).toEqual(['bloque']);
  });

  it('modification : avant en ligne s’applique ; apres en ligne : « déjà » ; autre ou absent : bloque', () => {
    expect(etats([ligne(a, { ...a, label: 'Neuf' })], enLigne())).toEqual(['applique']);
    expect(etats([ligne({ ...a, label: 'Vieux' }, a)], enLigne())).toEqual(['deja']);
    expect(etats([ligne({ ...a, label: 'X' }, { ...a, label: 'Y' })], enLigne())).toEqual(['bloque']);
    const absent = lien('lien', U4);
    expect(etats([ligne(absent, { ...absent, label: 'Y' })], enLigne())).toEqual(['bloque']);
  });

  it('un retrait sur une œuvre absente, lien déjà parti : « déjà », pas « introuvable »', () => {
    expect(etats([ligne(lien('lien', U1, {}, 'zz'), null)], enLigne())).toEqual(['deja']);
  });

  it('un id venu du fichier est montré sans ses caractères de contrôle', () => {
    const texte = (jugerLiens([ligne({ ...a, label: 'X' }, { ...a, label: 'Y' }, 'k\u001b[2J')], enLigne())[0] as { texte: string }).texte;
    expect(texte.startsWith(`ligne ${n} : lien k\\u{1b}[2J : en ligne absent`)).toBe(true);
  });
});

describe('D8, F11 : un ajout dans la liste `lien`', () => {
  const a = lien('lien', U1, { region: 'FR' });

  it('refuse la même adresse (`cleAdresse`, texte différent) avec la même région', () => {
    const copie = lien('lien', `${U1}?utm_source=x`, { region: 'FR' });
    expect(jugerLiens([ligne(null, copie)], site(a))).toEqual([{
      n, etat: 'bloque', texte: `ligne ${n} : lien ${copie.id} : la liste lien a déjà cette adresse pour la même région, au lien ${a.id}`,
    }]);
  });

  it('admet la même adresse sous une autre région, ou sans région', () => {
    expect(etats([ligne(null, lien('lien', U1, { region: 'BE' }))], site(a))).toEqual(['applique']);
    expect(etats([ligne(null, lien('lien', U1))], site(a))).toEqual(['applique']);
  });

  it('admet l’adresse d’un lien d’une autre œuvre ou d’une autre liste', () => {
    expect(etats([ligne(null, lien('lien', U1, { region: 'FR' }, 'b'))], site(a))).toEqual(['applique']);
    expect(etats([ligne(null, lien('perso', U1, { region: 'FR' }))], site(a))).toEqual(['applique']);
  });

  it('admet l’ajout d’une adresse retirée dans le même fichier, même région', () => {
    const copie = lien('lien', `${U1}?utm_source=x`, { region: 'FR' });
    expect(etats([ligne(a, null), ligne(null, copie)], site(a))).toEqual(['applique', 'applique']);
  });

  it('retirer ou modifier un lien dont l’adresse est partagée reste permis dans `lien`', () => {
    const be = lien('lien', U1, { region: 'BE' });
    expect(etats([ligne(a, null)], site(a, be))).toEqual(['applique']);
    expect(etats([ligne(a, { ...a, label: 'Neuf' })], site(a, be))).toEqual(['applique']);
    const copie = lien('lien', `${U1}?utm_source=x`, { region: 'FR' });
    expect(etats([ligne(a, null), ligne(copie, { ...copie, label: 'Neuf' })], site(a, copie))).toEqual(['applique', 'applique']);
  });

  it('deux ajouts de la même adresse et région dans le même fichier : les deux bloquent', () => {
    const x = lien('lien', U2, { region: 'FR' });
    const y = lien('lien', `${U2}?utm_source=x`, { region: 'FR' });
    expect(etats([ligne(null, x), ligne(null, y)], site(a))).toEqual(['bloque', 'bloque']);
  });
});

describe.each(['perso', 'diffuseur'] as const)('D17 : la liste %s s’écrit par adresse, sans la région', (liste) => {
  const fr = lien(liste, U1, { region: 'FR' });
  const be = lien(liste, U1, { region: 'BE' });
  const raison = `l’atelier écrit la liste ${liste} par adresse, sans la région`;

  it('refuse un ajout dont l’adresse est celle d’un lien gardé, quelle que soit sa région', () => {
    expect(jugerLiens([ligne(null, be)], site(fr))).toEqual([{ n, etat: 'bloque', texte: `ligne ${n} : lien ${be.id} : la liste ${liste} a déjà cette adresse, au lien ${fr.id} : ${raison}` }]);
    expect(etats([ligne(null, lien(liste, `${U1}?utm_source=x`))], site(fr))).toEqual(['bloque']);
  });

  it('un id venu du site est montré sans ses caractères de contrôle', () => {
    const texte = (jugerLiens([ligne(null, be)], site({ ...fr, id: 'k\u001b[2J' }))[0] as { texte: string }).texte;
    expect(texte).toContain('au lien k\\u{1b}[2J :');
  });

  it('refuse le retrait ou la modification d’un lien dont l’adresse est portée par un autre lien gardé', () => {
    expect(jugerLiens([ligne(fr, null)], site(fr, be))).toEqual([{ n, etat: 'bloque', texte: `ligne ${n} : lien ${fr.id} : son adresse est aussi celle du lien ${be.id}, gardé : ${raison}` }]);
    expect(etats([ligne(fr, { ...fr, ethics: 'indie' })], site(fr, be))).toEqual(['bloque']);
  });

  it('admet le retrait d’une adresse et son ajout sous une autre région, dans le même fichier', () => {
    expect(etats([ligne(fr, null), ligne(null, be)], site(fr))).toEqual(['applique', 'applique']);
  });

  it('admet le retrait des deux liens qui partagent une adresse', () => {
    expect(etats([ligne(fr, null), ligne(be, null)], site(fr, be))).toEqual(['applique', 'applique']);
  });

  it('admet retrait et modification d’un lien dont l’adresse n’est qu’à lui', () => {
    const autre = lien(liste, U2);
    expect(etats([ligne(fr, null), ligne(autre, { ...autre, ethics: 'indie' })], site(fr, autre))).toEqual(['applique', 'applique']);
  });

  it('une ligne « déjà » ou bloquée n’entre pas dans l’arrivée jugée', () => {
    // L'ajout de fr est déjà en ligne : l'appliquer encore lèverait (F4).
    expect(etats([ligne(null, fr), ligne(null, lien(liste, U2))], site(fr))).toEqual(['deja', 'applique']);
    expect(etats([ligne({ ...fr, name: 'X', label: 'X' }, null), ligne(null, lien(liste, U2))], site(fr))).toEqual(['bloque', 'applique']);
  });
});

describe('C11, D8, D16 : l’arrivée et ses rangs', () => {
  const trois = (liste: Liste) => [lien(liste, U1), lien(liste, U2), lien(liste, U3)];

  it.each(['lien', 'perso', 'diffuseur'] as const)('un retrait au milieu de %s recalcule les rangs suivants, sans RANGS', (liste) => {
    const depart = site(...trois('lien'), ...trois('perso'), ...trois('diffuseur'));
    const arrivee = appliquerLiens(depart, [ligne(trois(liste)[1], null)]);
    expect(rangs(arrivee, liste)).toEqual([[U1, 0], [U3, 1]]);
    for (const autre of (['lien', 'perso', 'diffuseur'] as const).filter((x) => x !== liste)) expect(rangs(arrivee, autre)).toEqual([[U1, 0], [U2, 1], [U3, 2]]);
    expect(reglesPublication(arrivee, SRC).bloquants).toEqual([]);
  });

  it('un ajout va en fin de liste, après les retraits, dans l’ordre du fichier', () => {
    const [x, y, z] = trois('perso');
    const depart = site(x, y, z);
    const arrivee = appliquerLiens(depart, [ligne(null, lien('perso', U4)), ligne(y, null), ligne(null, lien('perso', 'https://exemple.fr/5'))]);
    expect(rangs(arrivee, 'perso')).toEqual([[U1, 0], [U3, 1], [U4, 2], ['https://exemple.fr/5', 3]]);
    expect(reglesPublication(arrivee, SRC).bloquants).toEqual([]);
  });

  it('une modification garde son rang et ne touche que ses champs', () => {
    const [x, y, z] = trois('lien');
    const arrivee = appliquerLiens(site(x, y, z), [ligne(y, { ...y, label: 'Neuf' })]);
    expect(arrivee.liens.find((l) => l.id === y.id)).toEqual({ ...y, label: 'Neuf', rang: 1 });
    expect(rangs(arrivee, 'lien')).toEqual([[U1, 0], [U2, 1], [U3, 2]]);
  });

  it('les rangs suivent l’ordre en ligne, pas l’ordre des lignes de l’export', () => {
    const [x, y, z] = trois('lien');
    const depart = site(x, y, z);
    depart.liens.reverse();
    expect(rangs(appliquerLiens(depart, [ligne(x, null)]), 'lien')).toEqual([[U2, 0], [U3, 1]]);
    expect(rangs(appliquerLiens(depart, [ligne(x, { ...x, label: 'Neuf' })]), 'lien')).toEqual([[U1, 0], [U2, 1], [U3, 2]]);
  });

  it('les autres œuvres et les autres tables restent intactes, et le départ n’est pas modifié', () => {
    const autre = { ...lien('lien', U1, {}, 'b'), rang: 0 };
    const depart = site(...trois('lien'));
    depart.liens.push(autre);
    const avant = JSON.stringify(depart);
    const arrivee = appliquerLiens(depart, [ligne(trois('lien')[0], null)]);
    expect(JSON.stringify(depart)).toBe(avant);
    expect(arrivee.liens.find((l) => l.oeuvreId === 'b')).toEqual(autre);
    expect(arrivee.oeuvres).toEqual(depart.oeuvres);
  });

  it('F4 : une ligne qui ne s’applique pas au départ lève au lieu d’être sautée', () => {
    const [x] = trois('lien');
    expect(() => appliquerLiens(site(), [ligne(x, null)])).toThrow(`appliquerLiens : lien ${x.id} introuvable`);
    expect(() => appliquerLiens(site(x), [ligne(null, x)])).toThrow(`appliquerLiens : lien ${x.id} déjà là`);
  });
});

describe('Tranche 5b : ce que l’atelier publierait autrement, et ce que le terminal montre', () => {
  const lu = (avant: Lien | null, apres: Lien) => lireCorrection(Buffer.from(`${JSON.stringify({ table: 'liens', id: apres.id, avant, apres })}\n`));
  const CHAINE = 'https://www.youtube.com/channel/UCabc';

  it.each(['lien', 'perso'] as const)('C2, D24 : toute ligne de la liste %s est refusée, ajout, modification ou retrait : la vue y réunit les liens des cartes', (liste) => {
    const x = lien(liste, U1);
    const texte = `ligne 1 : la liste ${liste} peut porter des liens venus des épisodes de l’œuvre, que le poste ne voit pas : corrige ses liens depuis l’atelier`;
    const retrait = lireCorrection(Buffer.from(`${JSON.stringify({ table: 'liens', id: x.id, avant: x, apres: null })}\n`));
    expect([lu(null, x), lu(x, { ...x, label: 'M' }), retrait])
      .toEqual([{ ok: false, texte }, { ok: false, texte }, { ok: false, texte }]);
  });

  it('C2, D24 : la liste diffuseur reste admise, adresses hors forme fixe et /channel/ comprises', () => {
    for (const url of ['https://exemple.fr/5?utm_source=x', CHAINE]) {
      expect([url, lu(null, lien('diffuseur', url)).ok, lu(lien('diffuseur', url), lien('diffuseur', url, { name: 'M' })).ok]).toEqual([url, true, true]);
    }
  });

  it('une liste en ligne aux rangs déjà faux : toute ligne de cette œuvre bloque, au lieu d’être renumérotée sans le dire ; une autre œuvre passe', () => {
    const en = lignes({ liens: [{ ...lien('lien', U1), rang: 0 }, { ...lien('lien', U2), rang: 2 }, { ...lien('lien', U1, {}, 'b'), rang: 0 }] });
    const a = lien('perso', U3);
    expect(jugerLiens([ligne(null, a), ligne(null, lien('perso', U3, {}, 'b'))], en).map((j) => [j.etat, 'texte' in j ? j.texte.replace(/^ligne \d+/, 'ligne n') : ''])).toEqual([
      ['bloque', `ligne n : lien ${a.id} : en ligne, les rangs des liens de l’œuvre a ne vont pas de 0 à n − 1 : le site est incohérent, rien n’est envoyé`],
      ['applique', ''],
    ]);
  });

  it('les deux autres messages de conflit rendent inoffensif l’id venu du site', () => {
    const hostile = 'k\u001b[2J';
    const enLien = site({ ...lien('lien', U1), id: hostile });
    expect(jugerLiens([ligne(null, lien('lien', U1))], enLien)[0]).toMatchObject({ texte: expect.stringContaining('au lien k\\u{1b}[2J') });
    const garde = { ...lien('perso', U1), id: hostile };
    const fr = lien('perso', U1, { region: 'FR' });
    expect(jugerLiens([ligne(fr, { ...fr, label: 'M' })], site(garde, fr))[0]).toMatchObject({ texte: expect.stringContaining('celle du lien k\\u{1b}[2J, gardé') });
  });
});
