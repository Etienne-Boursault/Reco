/**
 * EMP (`03` § 2.2) et CLE-LIEN (`02` § 9) : l'empreinte, l'export et la clé
 * d'un lien, joués sur les vecteurs figés (E00 à E04, K01, K02) et sur les cas
 * que les vecteurs ne portent pas (M7). Attendus lus dans le fichier des
 * vecteurs ou écrits en dur (F6).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleLien, empreinte, empreinteDeTextes, ErreurCatalogue, octetsExport, type Catalogue,
} from '../../src/lib/catalog/empreinte.ts';

interface Vecteur {
  id: string;
  genre: string;
  sujet: string;
  entree: string;
  empreinte?: string;
  cle?: string;
}

const VECTEURS: Vecteur[] = JSON.parse(
  readFileSync(new URL('../../src/lib/catalog/vecteurs-canonique.json', import.meta.url), 'utf8'),
);
const parId = (id: string): Vecteur => VECTEURS.find((v) => v.id === id) as Vecteur;
const E01 = 'bd68383a4ff4503262262337582bd199e6dcf3b267c83871a8a490e3dcaf156c';
const VIDE = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const CATALOGUE_E01 = (): Catalogue => JSON.parse(parId('E01').entree) as Catalogue;

/** Le message de l'`ErreurCatalogue` levée par `f`. */
function messageDe(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof ErreurCatalogue) return e.message;
    throw e;
  }
  throw new Error('aucune ErreurCatalogue');
}

describe('EMP : les vecteurs E00 à E04', () => {
  const empreintes = VECTEURS.filter((v) => v.genre === 'empreinte');
  it('EMP : le fichier porte E00 à E04', () => {
    expect(empreintes.map((v) => v.id)).toEqual(['E00', 'E01', 'E02', 'E03', 'E04']);
  });
  for (const v of empreintes) {
    it(`EMP : ${v.id}, ${v.sujet}`, () => expect(empreinte(JSON.parse(v.entree) as Catalogue)).toBe(v.empreinte));
  }

  it('EMP : E02, E03 et E04 ont trois empreintes différentes (ordre et rattachement des liens)', () => {
    expect(new Set(['E02', 'E03', 'E04'].map((id) => parId(id).empreinte)).size).toBe(3);
  });
});

describe('EMP : l’export et ses tables', () => {
  it('EMP : les octets de l’export, table par table, lignes triées par clé, TAB et LF', () => {
    const attendu = 'sources\t{"id":"essai","title":"Essai"}\n'
      + 'episodes\t{"guid":"e-1","sourceId":"essai","title":"Épisode 1"}\n'
      + 'oeuvres\t{"id":"00000001","title":"A"}\n'
      + 'oeuvres\t{"id":"00000002","title":"B"}\n';
    const octets = octetsExport(CATALOGUE_E01());
    expect(Buffer.from(octets).toString('utf8')).toBe(attendu);
    expect(createHash('sha256').update(octets).digest('hex')).toBe(E01);
  });

  it('EMP (M7) : une table absente vaut une table vide', () => {
    expect(empreinte({ sources: [], liens: [] })).toBe(VIDE);
    expect(empreinte({ ...CATALOGUE_E01(), liens: [], citations: [], redirections: [] })).toBe(E01);
    expect(empreinte({ liens: undefined })).toBe(VIDE);
  });

  it('EMP (M7) : une table inconnue lève une ErreurCatalogue qui la nomme, dans les deux fonctions', () => {
    const inconnue = { inconnue: [] } as unknown as Catalogue;
    expect(messageDe(() => octetsExport(inconnue))).toContain('« inconnue »');
    expect(messageDe(() => empreinteDeTextes({ inconnue: [] }))).toContain('« inconnue »');
  });

  it('EMP : une table qui n’est pas une liste lève une ErreurCatalogue', () => {
    expect(messageDe(() => octetsExport({ oeuvres: {} } as unknown as Catalogue))).toContain('oeuvres');
  });

  it('EMP : le même catalogue dans deux ordres donne la même empreinte', () => {
    const c = CATALOGUE_E01();
    expect(empreinte({ oeuvres: [...(c.oeuvres ?? [])].reverse(), episodes: c.episodes, sources: c.sources })).toBe(E01);
  });

  it('EMP : deux lignes de même clé lèvent une ErreurCatalogue qui nomme la table et la clé', () => {
    const m = messageDe(() => octetsExport({ oeuvres: [{ id: '00000001', title: 'A' }, { id: '00000001', title: 'B' }] }));
    expect(m).toContain('oeuvres');
    expect(m).toContain('« 00000001 »');
  });

  it('EMP : une ligne sans clé, ou de clé non textuelle, ou qui n’est pas un objet, lève une ErreurCatalogue', () => {
    expect(messageDe(() => octetsExport({ redirections: [{ vers: 'a' }] }))).toContain('redirections');
    expect(messageDe(() => octetsExport({ redirections: [{ vers: 'a' }] }))).toContain('« de »');
    expect(messageDe(() => octetsExport({ episodes: [{ guid: 1 }] }))).toContain('« guid »');
    expect(messageDe(() => octetsExport({ sources: ['essai'] }))).toContain('sources');
  });
});

describe('EMP : empreinteDeTextes, les textes de la base', () => {
  it('EMP : des donnees reformatées (espaces, ordre des clés) donnent l’empreinte des textes canoniques', () => {
    expect(empreinteDeTextes({
      oeuvres: ['{ "title" : "B", "id" : "00000002" }', '{"id":"00000001","title":"A"}'],
      episodes: ['{\n  "title": "\\u00c9pisode 1", "sourceId": "essai", "guid": "e-1"\n}'],
      sources: ['{"title":"Essai","id":"essai"}'],
    })).toBe(E01);
  });

  it('EMP : un texte qui ne se lit pas lève une ErreurCatalogue qui nomme la table', () => {
    expect(messageDe(() => empreinteDeTextes({ liens: ['{"id":'] }))).toContain('liens');
  });

  it('EMP (revue 1, F4) : une table qui n’est pas une liste, ou un élément qui n’est pas une chaîne, lève une ErreurCatalogue nommée', () => {
    expect(messageDe(() => empreinteDeTextes({ liens: '{}' } as unknown as Record<string, string[]>)))
      .toBe('table liens : ses textes ne sont pas une liste');
    expect(messageDe(() => empreinteDeTextes({ oeuvres: ['{"id":"a"}', { id: 'b' }] } as unknown as Record<string, string[]>)))
      .toBe('table oeuvres : le texte 1 n’est pas une chaîne');
  });
});

describe('CLE-LIEN : les vecteurs K01 et K02', () => {
  const cles = VECTEURS.filter((v) => v.genre === 'cle');
  it('CLE-LIEN : le fichier porte K01 et K02', () => expect(cles.map((v) => v.id)).toEqual(['K01', 'K02']));
  for (const v of cles) {
    it(`CLE-LIEN : ${v.id}, ${v.sujet}`, () => expect(cleLien(JSON.parse(v.entree))).toBe(v.cle));
  }

  it('CLE-LIEN : une région absente et une région vide donnent la même clé (celle de K01)', () => {
    const lien = { oeuvreId: '00000001', liste: 'lien', url: 'https://www.deezer.com/album/111' };
    expect([cleLien(lien), cleLien({ ...lien, region: '' })]).toEqual(['a758cc0b1f567903', 'a758cc0b1f567903']);
  });
});

describe('empreinteDeTextes et un texte que la règle canonique refuse (revue 1 de PR-04b-1, F5, D60)', () => {
  it('un décimal, une substitution isolée, un entier hors plage, 33 niveaux : ErreurCatalogue qui nomme la table, l’indice et le code', () => {
    const cas: [string, string][] = [
      ['{"id":"a","year":1.5}', 'NOMBRE_NON_ENTIER'],
      // La substitution isolée, échappée dans le texte JSON (« \ud800 » en six caractères).
      ['{"id":"a","title":"\\ud800"}', 'CHAINE_INVALIDE'],
      ['{"id":"a","year":9007199254740993}', 'NOMBRE_HORS_PLAGE'],
      [`{"id":"a","x":${'['.repeat(33)}${']'.repeat(33)}}`, 'PROFONDEUR'],
    ];
    for (const [texte, code] of cas) {
      expect(() => empreinteDeTextes({ oeuvres: ['{"id":"b"}', texte] })).toThrow(ErreurCatalogue);
      expect(messageDe(() => empreinteDeTextes({ oeuvres: ['{"id":"b"}', texte] }))).toBe(`table oeuvres : le texte 1 hors de la règle canonique (${code})`);
    }
  });

  it('un texte illisible est nommé par sa table et son indice, sans recopier le texte (le message de JSON.parse le cite)', () => {
    const m = messageDe(() => empreinteDeTextes({ oeuvres: ['{"id":"secret-de-la-ligne'] }));
    expect(m).toBe('table oeuvres : le texte 0 n’est pas du JSON');
    expect(m).not.toContain('secret');
  });
});
