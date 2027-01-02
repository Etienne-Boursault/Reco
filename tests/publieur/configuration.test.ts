/**
 * CONF-V1 (plan PR-07v § 7.1 ; PR07v-D3, D30, D32, D57 ; `04` § 6) : l'interrupteur
 * `RECO_PUBLICATION`, que seule la valeur exacte `1` active, et les variables du site, lues
 * seulement quand il l'est ; le dossier et le verrou, lus toujours (R-1 de la revue, PR07v-D68) ;
 * une valeur fausse nomme sa variable, jamais sa valeur (`04` § 4).
 */
import { describe, expect, it } from 'vitest';
import { COMMANDES_DU_SITE, lireConfiguration } from '../../src/publieur/configuration.ts';
import HOTES from '../fixtures/boucle-locale.json';

const SECRET = 'zz-valeur-a-ne-jamais-ecrire';
const BONNES = {
  RECO_PUBLICATION: '1',
  RECO_PUBLICATION_URL: 'https://unebonnere.co/',
  RECO_PUBLICATION_CLE_ID: 'venus-2026-11',
  RECO_PUBLICATION_CLE_FICHIER: '/cles/venus.pem',
  RECO_PUBLICATION_PHRASE_FICHIER: '/cles/venus.phrase',
  RECO_PUBLICATION_DOSSIER: '/publication',
  RECO_PUBLICATION_CONTENU: '/editorial',
};

/** La lecture, et les lignes qu'elle a écrites au journal. */
function lire(env: Record<string, string | undefined>): { r: ReturnType<typeof lireConfiguration>; lignes: string[] } {
  const lignes: string[] = [];
  return { r: lireConfiguration(env, (l) => void lignes.push(l)), lignes };
}

describe('CONF-V1 : l’interrupteur RECO_PUBLICATION', () => {
  it('CONF-V1 : absente ou 0, la publication est coupée, sans rien écrire au journal, sans lire les variables du site', () => {
    const sansDossier = { statut: 'erreur', erreurs: [{ variable: 'RECO_PUBLICATION_DOSSIER', motif: 'absente ou vide' }] };
    for (const v of [undefined, '0']) {
      expect(lire({ RECO_PUBLICATION: v })).toEqual({ r: { statut: 'coupee', locale: sansDossier }, lignes: [] });
    }
  });

  it('CONF-V1 (R-1, D68) : coupée, le dossier et le verrou sont lus quand même, pour retirer-episode, retablir-episode et lever (D32)', () => {
    const locale = { RECO_PUBLICATION_DOSSIER: '/publication', RECO_PUBLICATION_VERROU: '1' };
    for (const v of [undefined, '0', 'oui']) {
      expect(lire({ RECO_PUBLICATION: v, ...locale }).r).toEqual({ statut: 'coupee', locale: { statut: 'lue', locale: { dossier: '/publication', verrou: true } } });
    }
    // Un dossier faux, coupée : la lecture locale le dit, la publication reste coupée, sans ligne au journal.
    expect(lire({ RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: SECRET })).toEqual({
      r: { statut: 'coupee', locale: { statut: 'erreur', erreurs: [{ variable: 'RECO_PUBLICATION_DOSSIER', motif: 'attendu un chemin absolu' }] } }, lignes: [],
    });
    // Active, une variable du site fausse : la lecture locale reste bonne.
    expect(lire({ ...BONNES, RECO_PUBLICATION_URL: '' }).r).toMatchObject({ statut: 'erreur', locale: { statut: 'lue', locale: { dossier: '/publication', verrou: false } } });
  });

  it('CONF-V1 : « 1 » avec une espace, « oui », « true », vide, un secret : coupée, et le journal nomme la variable sans sa valeur', () => {
    for (const v of [' 1', '1 ', 'oui', 'true', '', SECRET]) {
      const { r, lignes } = lire({ ...BONNES, RECO_PUBLICATION: v });
      expect(r.statut).toBe('coupee');
      expect(lignes).toEqual(['[publieur] RECO_PUBLICATION ne vaut ni 0 ni 1 : la publication est coupée']);
    }
  });

  it('CONF-V1 : seule la valeur 1 active, et la configuration lue garde l’origine de l’adresse', () => {
    expect(lire(BONNES)).toEqual({
      r: {
        statut: 'active',
        conf: {
          url: 'https://unebonnere.co', cleId: 'venus-2026-11', cleFichier: '/cles/venus.pem', phraseFichier: '/cles/venus.phrase',
          dossier: '/publication', contenu: '/editorial', verrou: false,
        },
        locale: { statut: 'lue', locale: { dossier: '/publication', verrou: false } },
      },
      lignes: [],
    });
    expect(lire({ ...BONNES, RECO_PUBLICATION_URL: 'http://127.0.0.1:4321', RECO_PUBLICATION_VERROU: '1' }).r).toMatchObject({ conf: { url: 'http://127.0.0.1:4321', verrou: true } });
    expect(lire({ ...BONNES, RECO_PUBLICATION_VERROU: 'oui' }).r).toMatchObject({ conf: { verrou: false } });
  });

  it('CONF-V1 : les commandes qui obéissent à l’interrupteur sont celles qui parlent au site (D32)', () => {
    expect([...COMMANDES_DU_SITE]).toEqual(['preparer', 'approuver', 'publier', 'verifier', 'renvoyer', 'recuperer', 'publier-ecran']);
  });
});

describe('CONF-V1 : les autres variables, quand la publication est active', () => {
  const fausses: [string, string | undefined][] = [
    ['RECO_PUBLICATION_URL', undefined], ['RECO_PUBLICATION_URL', ''], ['RECO_PUBLICATION_URL', `pas une adresse ${SECRET}`],
    ['RECO_PUBLICATION_URL', `ftp://${SECRET}.fr`], ['RECO_PUBLICATION_URL', `https://${SECRET}.fr/chemin`],
    ['RECO_PUBLICATION_URL', `https://u:${SECRET}@site.fr`], ['RECO_PUBLICATION_URL', `https://site.fr/?${SECRET}`], ['RECO_PUBLICATION_URL', `https://site.fr/#${SECRET}`],
    ['RECO_PUBLICATION_CLE_ID', undefined], ['RECO_PUBLICATION_CLE_ID', ''], ['RECO_PUBLICATION_CLE_ID', `Venus_${SECRET}`],
    ['RECO_PUBLICATION_CLE_FICHIER', undefined], ['RECO_PUBLICATION_CLE_FICHIER', ''], ['RECO_PUBLICATION_CLE_FICHIER', `cles/${SECRET}.pem`],
    ['RECO_PUBLICATION_PHRASE_FICHIER', ''], ['RECO_PUBLICATION_PHRASE_FICHIER', SECRET],
    ['RECO_PUBLICATION_DOSSIER', undefined], ['RECO_PUBLICATION_DOSSIER', SECRET],
    ['RECO_PUBLICATION_CONTENU', undefined], ['RECO_PUBLICATION_CONTENU', SECRET],
  ];

  it.each(fausses)('CONF-V1 : %s fausse (%s) : une erreur qui nomme la variable, jamais sa valeur', (variable, valeur) => {
    const { r, lignes } = lire({ ...BONNES, [variable]: valeur });
    expect(r.statut).toBe('erreur');
    expect(r).toMatchObject({ erreurs: [{ variable }] });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(lignes).toEqual([]);
  });

  it('CONF-V1 : deux variables fausses : deux erreurs, dans l’ordre des variables', () => {
    const { r } = lire({ ...BONNES, RECO_PUBLICATION_CLE_ID: '', RECO_PUBLICATION_URL: undefined });
    expect(r).toEqual({
      statut: 'erreur',
      erreurs: [
        { variable: 'RECO_PUBLICATION_URL', motif: 'absente ou vide' },
        { variable: 'RECO_PUBLICATION_CLE_ID', motif: 'absente ou vide' },
      ],
      locale: { statut: 'lue', locale: { dossier: '/publication', verrou: false } },
    });
  });

  it('CONF-V1 : les motifs disent la forme attendue', () => {
    const motif = (variable: string, valeur: string): string => (lire({ ...BONNES, [variable]: valeur }).r as { erreurs: { motif: string }[] }).erreurs[0].motif;
    expect(motif('RECO_PUBLICATION_URL', 'https://site.fr/chemin')).toBe('attendu l’origine du site, en https (http seulement vers la boucle locale), sans chemin, chaîne de requête ni identifiants');
    expect(motif('RECO_PUBLICATION_CLE_ID', 'A')).toBe('attendu le format des sources (minuscules, chiffres, tirets ; 64 au plus)');
    expect(motif('RECO_PUBLICATION_DOSSIER', 'relatif')).toBe('attendu un chemin absolu');
  });
});

// F2 : la même table que le /bord (`tests/test_bord_url.py`), qui a sa propre règle en Python.
describe('CONF-V1 : http seulement vers la boucle locale', () => {
  const url = (hote: string, schema: string) => lire({ ...BONNES, RECO_PUBLICATION_URL: `${schema}://${hote}:8111` }).r;

  it.each(HOTES.locaux)('CONF-V1 : http://%s est gardée', (hote) => {
    expect(url(hote, 'http')).toMatchObject({ statut: 'active', conf: { url: `http://${hote}:8111` } });
  });

  it.each(HOTES.distants)('CONF-V1 : http://%s est refusée, https est gardée', (hote) => {
    expect(url(hote, 'http')).toMatchObject({ statut: 'erreur', erreurs: [{ variable: 'RECO_PUBLICATION_URL' }] });
    expect(url(hote, 'https')).toMatchObject({ statut: 'active', conf: { url: `https://${hote}:8111` } });
  });
});

describe('CONF-V1 : le journal par défaut', () => {
  it('CONF-V1 : sans journal donné, la ligne de l’interrupteur va sur la sortie d’erreur', () => {
    const vues: unknown[] = [];
    const avant = console.error;
    console.error = (...a: unknown[]) => void vues.push(a.join(' '));
    try {
      expect(lireConfiguration({ RECO_PUBLICATION: 'oui' }).statut).toBe('coupee');
    } finally {
      console.error = avant;
    }
    expect(vues).toEqual(['[publieur] RECO_PUBLICATION ne vaut ni 0 ni 1 : la publication est coupée']);
  });
});
