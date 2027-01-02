/**
 * L'actualisation de l'écran (plan PR-07b § 1.5, § 3.5 T-ROUTES, § 3.11 T-OUVERTURE, § 5.5 ; PR07b-D18, D24, D33, D35, D38) :
 * - OUV-T : la totalité de T-OUVERTURE ; le produit étape × réponse de l'écoute × issue du schéma × `apres` (et, pour
 *   `preparee`, arrivée égale ou non au départ) trouve une ligne et une seule de la table écrite ici à la main, et
 *   `actualiser` rend son cas ; `recuperer` ne peut rendre ni `fait` ni `attend-recuperer` (`SCHEMA_SORTIE`) ;
 * - OUV-TEXTE : le compte rendu entier, en dur, des cas dont l'écran montre le texte ;
 * - `/actualiser` et `/ecran` par l'écoute : la ligne de chaque fils (la source et la sortie de la chaîne sont celles de
 *   l'écoute, D33), la borne de 15 min pour les trois étapes et de 2 min pour `ecran` puis `vue`, sur une horloge
 *   injectée (F15), O1 sous publication coupée, le compte rendu gardé et rendu par `/ecran`, NOM-T pour `/ecran { vue }`.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { actualiser } from '../../src/publieur/actualiser.ts';
import type { Sortie } from '../../src/publieur/actualiser.ts';
import type { ConfigurationEcoute } from '../../src/publieur/configurationEcoute.ts';
import { ecouter } from '../../src/publieur/ecoute.ts';
import type { DependancesEcoute } from '../../src/publieur/ecoute.ts';
import type { Fils, ResultatFils } from '../../src/publieur/lanceur.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import type { Apres } from '../../src/publieur/sortie.ts';
import { iso, L, point, T0 } from '../bdd/aidesAppliquer.ts';
import NOMS from '../fixtures/noms-preparation.json';

type Etape = 'verifier' | 'recuperer' | 'preparer';
const ETAPES: Etape[] = ['verifier', 'recuperer', 'preparer'];
/** Toutes les issues de `SCHEMA_SORTIE`, écrites en dur ; le schéma dit lesquelles vont à chaque commande. */
const ISSUES = ['preparee', 'publiee', 'deja-publiee', 'en-cours', 'lu', 'rien', 'conclu', 'attend-tour', 'attend-envoi', 'sous-blocage', 'bloque', 'sans-reponse', 'fait', 'refus', 'usage', 'configuration', 'vecteurs', 'coupee'];
const REFUS = ['verrou', 'borne', 'fils', 'lancement'];
const APRES: Record<string, Apres | undefined> = {
  propre: { c: 41, blocages: [], envoiEnCours: false },
  attente: { c: 41, blocages: ['RECUPERATION-EN-ATTENTE'], envoiEnCours: false },
  blocage: { c: 41, blocages: ['BLOQUE-RECUPERATION'], envoiEnCours: false },
  envoi: { c: 41, blocages: [], envoiEnCours: true },
  illisible: { illisible: 'registre/publications.jsonl illisible' },
  absent: undefined,
};
const NOM = '41-abababababab';
const DONNEES: Record<string, unknown> = {
  change: { preparation: NOM, type: 'lot', depart: point(41, L(0)), arrivee: point(42, L(1)) },
  pareil: { preparation: NOM, type: 'lot', depart: point(41, L(0)), arrivee: point(42, L(0)) },
};

/** La ligne de sortie de `commande`, au code que le schéma lui accorde ; `undefined` si le schéma la refuse. */
function ligne(commande: string, issue: string, apres: Apres | undefined, donnees?: unknown, texte = `texte de ${commande}`): string | undefined {
  for (const code of [0, 1, 2, 3]) {
    const l = { v: 1, commande, code, issue, texte, apres, donnees };
    if (SCHEMA_SORTIE.safeParse(l).success) return JSON.stringify(l);
  }
  return undefined;
}

/** Un élément du produit : l'étape, la réponse (un refus de l'écoute ou une issue), l'`apres`, les données de `preparee`. */
interface Element { etape: Etape; rep: string; apres: string; donnees?: string }
function produit(): Element[] {
  const tous: Element[] = [];
  for (const etape of ETAPES) {
    for (const rep of REFUS) tous.push({ etape, rep, apres: 'absent' });
    for (const rep of ISSUES) {
      for (const apres of Object.keys(APRES)) {
        for (const donnees of rep === 'preparee' ? ['change', 'pareil'] : [undefined]) {
          if (ligne(etape, rep, APRES[apres], donnees === undefined ? undefined : DONNEES[donnees]) !== undefined) tous.push({ etape, rep, apres, donnees });
        }
      }
    }
  }
  return tous;
}

const LISIBLES = ['propre', 'attente', 'blocage', 'envoi'];
const TOUTES = Object.keys(APRES);
const DE_CONFIGURATION = ['usage', 'configuration', 'vecteurs'];
/** T-OUVERTURE (plan § 3.11), une ligne par ligne du plan ; « → x » : l'étape x est lancée ensuite. */
const TABLE: { o: string; etapes: Etape[]; reps: string[]; apres: string[]; donnees?: string }[] = [
  { o: 'O2', etapes: ETAPES, reps: ['verrou', 'borne', 'fils'], apres: ['absent'] },
  { o: 'O3', etapes: ETAPES, reps: ['lancement'], apres: ['absent'] },
  { o: 'O4', etapes: ETAPES, reps: DE_CONFIGURATION, apres: TOUTES },
  { o: 'O5', etapes: ETAPES, reps: ['coupee'], apres: TOUTES },
  { o: 'O6', etapes: ETAPES, reps: ISSUES.filter((i) => ![...DE_CONFIGURATION, 'coupee'].includes(i)), apres: ['illisible', 'absent'] },
  { o: 'O7', etapes: ['verifier'], reps: ['refus'], apres: LISIBLES },
  { o: 'O8 → preparer', etapes: ['verifier'], reps: ['fait'], apres: ['propre'] },
  { o: 'O8 puis O15', etapes: ['verifier'], reps: ['fait'], apres: ['blocage', 'envoi'] },
  { o: 'O9 → recuperer', etapes: ['verifier'], reps: ['fait'], apres: ['attente'] },
  { o: 'O10 → preparer', etapes: ['recuperer'], reps: ['rien', 'conclu'], apres: ['propre'] },
  { o: 'O10 puis O15', etapes: ['recuperer'], reps: ['rien', 'conclu'], apres: ['attente', 'blocage', 'envoi'] },
  { o: 'O11', etapes: ['recuperer'], reps: ['attend-tour'], apres: LISIBLES },
  { o: 'O12', etapes: ['recuperer'], reps: ['attend-envoi'], apres: LISIBLES },
  { o: 'O13', etapes: ['recuperer'], reps: ['bloque', 'sous-blocage'], apres: LISIBLES },
  { o: 'O14', etapes: ['recuperer'], reps: ['sans-reponse', 'refus'], apres: LISIBLES },
  { o: 'O16', etapes: ['preparer'], reps: ['refus'], apres: LISIBLES },
  { o: 'O17', etapes: ['preparer'], reps: ['preparee'], apres: LISIBLES, donnees: 'pareil' },
  { o: 'O18', etapes: ['preparer'], reps: ['preparee'], apres: LISIBLES, donnees: 'change' },
];
const lignesDe = (e: Element) => TABLE.filter((t) => t.etapes.includes(e.etape) && t.reps.includes(e.rep) && t.apres.includes(e.apres) && (t.donnees === undefined || t.donnees === e.donnees));

/** Un lanceur double : il note chaque étape et ses arguments, et rend la sortie choisie ; une étape non prévue : `lancement`. */
function double(sorties: Partial<Record<string, Sortie>>) {
  const appels: string[][] = [];
  const lancer = async (commande: string, args: string[]): Promise<Sortie> => {
    appels.push([commande, ...args]);
    return sorties[commande] ?? { refus: 'lancement' };
  };
  return { appels, lancer };
}
/** Ce qui mène à l'étape : `verifier` qui rend `fait` avec la récupération en attente, ou sans blocage. */
const AVANT: Record<Etape, Partial<Record<string, Sortie>>> = {
  verifier: {},
  recuperer: { verifier: { ligne: ligne('verifier', 'fait', APRES.attente) as string } },
  preparer: { verifier: { ligne: ligne('verifier', 'fait', APRES.propre) as string } },
};
const sortieDe = (e: Element): Sortie =>
  (REFUS.includes(e.rep) ? { refus: e.rep } : { ligne: ligne(e.etape, e.rep, APRES[e.apres], e.donnees === undefined ? (e.rep === 'attend-tour' ? { numero: 42 } : undefined) : DONNEES[e.donnees]) }) as Sortie;

describe('OUV-T : T-OUVERTURE entière (O2 à O18 ; O1 se joue par l’écoute, plus bas)', () => {
  const tous = produit();

  it('recuperer ne rend ni fait ni attend-recuperer ; verifier et preparer ne rendent pas les issues de recuperer', () => {
    expect(ligne('recuperer', 'fait', APRES.propre)).toBeUndefined();
    expect(ligne('recuperer', 'attend-recuperer', APRES.propre)).toBeUndefined();
    expect(tous.filter((e) => e.etape !== 'recuperer' && ['rien', 'conclu', 'attend-tour'].includes(e.rep))).toEqual([]);
  });

  it('chaque élément du produit trouve une ligne de la table, et une seule ; chaque ligne sert', () => {
    expect(tous.length).toBe(132); // verifier 30, recuperer 66, preparer 36 (4 refus de l’écoute, puis chaque issue × chaque apres que le schéma admet)
    expect(tous.filter((e) => lignesDe(e).length !== 1)).toEqual([]);
    expect(TABLE.filter((t) => !tous.some((e) => lignesDe(e)[0] === t)).map((t) => t.o)).toEqual([]);
  });

  it.each(produit().map((e) => [`${e.etape} ${e.rep} ${e.apres}${e.donnees === undefined ? '' : ` ${e.donnees}`}`, e] as const))('%s', async (_n, e) => {
    const [t] = lignesDe(e);
    const d = double({ ...AVANT[e.etape], [e.etape]: sortieDe(e) });
    const cr = await actualiser(d.lancer, '/chaine/output', iso(T0));
    const suite = /→ (\w+)$/.exec(t.o)?.[1];
    // Une étape lancée ensuite rend `lancement` (le double) : O3 sur elle, qui prouve qu'elle a été lancée.
    const jusqua = [...Object.keys(AVANT[e.etape]), e.etape];
    expect([cr.cas, d.appels.map((a) => a[0])]).toEqual(suite === undefined ? [/O\d+$/.exec(t.o)?.[0], jusqua] : ['O3', [...jusqua, suite]]);
    expect(cr.vue).toBe(['O17', 'O18'].includes(t.o) ? NOM : null);
  });
});

describe('OUV-TEXTE : le compte rendu que l’écran montre, en dur', () => {
  const v = (apres: Apres | undefined = APRES.propre) => ({ ligne: ligne('verifier', 'fait', apres) as string });
  const r = (issue: string, donnees?: unknown, apres = APRES.propre, texte?: string) => ({ verifier: v(APRES.attente), recuperer: { ligne: ligne('recuperer', issue, apres, donnees, texte) as string } });
  const p = (issue: string, donnees?: unknown, texte?: string) => ({ verifier: v(), preparer: { ligne: ligne('preparer', issue, APRES.propre, donnees, texte) as string } });
  const etapeV = { commande: 'verifier', issue: 'fait', texte: 'texte de verifier' };
  it.each([
    ['O2 verrou', { verifier: { refus: 'verrou' } }, 'O2', 'attendre : la vérification ou la copie de nuit tient le verrou ; réessaie dans une minute', [{ commande: 'verifier', issue: 'verrou', texte: '' }]],
    ['O2 borne', { verifier: { refus: 'borne' } }, 'O2', 'attendre : l’état se relit à l’actualisation', [{ commande: 'verifier', issue: 'borne', texte: '' }]],
    ['O3', { verifier: v(APRES.attente) }, 'O3', 'l’écoute n’a pas pu lancer recuperer ; rien n’est parti', [{ ...etapeV }, { commande: 'recuperer', issue: 'lancement', texte: '' }]],
    ['O4', { verifier: { ligne: ligne('verifier', 'configuration', undefined, undefined, 'RECO_X fausse') } }, 'O4', 'erreur de configuration : RECO_X fausse', [{ commande: 'verifier', issue: 'configuration', texte: 'RECO_X fausse' }]],
    ['O5', { verifier: { ligne: ligne('verifier', 'coupee', undefined) } }, 'O5', 'publication coupée', [{ commande: 'verifier', issue: 'coupee', texte: 'texte de verifier' }]],
    ['O6 illisible', { verifier: v(APRES.illisible) }, 'O6', 'état de publication illisible : registre/publications.jsonl illisible', [etapeV]],
    ['O6 absent', { verifier: { ligne: ligne('verifier', 'fait', undefined) } }, 'O6', 'état de publication illisible : absent de la ligne', [etapeV]],
    ['O11 avec son numéro', r('attend-tour', { numero: 42 }), 'O11', 'attendre : la publication n° 42 attend le prochain tour de la chaîne ; aucune publication de venus n’est possible avant', undefined],
    ['O11 sans numéro', r('attend-tour'), 'O11', 'attendre : une publication, dont la ligne ne donne pas le numéro, attend le prochain tour de la chaîne ; aucune publication de venus n’est possible avant', undefined],
    ['O12', r('attend-envoi', { numero: 43 }), 'O12', 'attendre : un envoi est en cours, la récupération attend sa fin ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs', undefined],
    ['O13', r('bloque', { numero: 43 }), 'O13', 'texte de recuperer', undefined],
    ['O14 sans réponse', r('sans-reponse'), 'O14', 'attendre : texte de recuperer', undefined],
    ['O14 refus', r('refus'), 'O14', 'texte de recuperer', undefined],
    // T1-2 : la vraie cause, celle de recuperer (réparer alertes.jsonl), et pas seulement le blocage qui reste.
    ['O15 conclu, l’alerte non écrite', r('conclu', undefined, APRES.attente, 'recuperer : contrôle final passé : 1 publication importée (n° 42) ; l’alerte « import » ne s’écrit pas (voir le journal d’erreurs) : jusqua n’avance pas et RECUPERATION-EN-ATTENTE reste posé ; réparer alertes.jsonl, puis relancer recuperer, qui refera le contrôle'), 'O15',
      'preparer lot non lancé : sous RECUPERATION-EN-ATTENTE ; recuperer : contrôle final passé : 1 publication importée (n° 42) ; l’alerte « import » ne s’écrit pas (voir le journal d’erreurs) : jusqua n’avance pas et RECUPERATION-EN-ATTENTE reste posé ; réparer alertes.jsonl, puis relancer recuperer, qui refera le contrôle', undefined],
    ['O15 rien sous un envoi : le texte de recuperer ne s’ajoute pas', r('rien', undefined, APRES.envoi), 'O15', 'preparer lot non lancé : un envoi est en cours ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs', undefined],
    ['O15 envoi et blocage ensemble : l’envoi d’abord, comme preparer (T1-4)', { verifier: v({ c: 41, blocages: ['BLOQUE-RECUPERATION'], envoiEnCours: true }) }, 'O15', 'preparer lot non lancé : un envoi est en cours ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs', [etapeV]],
    // T1-2 : sous BLOQUE-RECUPERATION, la récupération ne reprend pas seule.
    ['O12 sous BLOQUE-RECUPERATION', r('attend-envoi', { numero: 43 }, APRES.blocage), 'O12', 'attendre : un envoi est en cours, avec BLOQUE-RECUPERATION posé ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs ; la récupération ne reprendra pas seule : ton action est nécessaire', undefined],
    ['O12 sous RECUPERATION-EN-ATTENTE seul : elle reprend', r('attend-envoi', { numero: 43 }, APRES.attente), 'O12', 'attendre : un envoi est en cours, la récupération attend sa fin ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs', undefined],
    // T1-5, PR07bR-D5 : un refus du constructeur (code 2) : le texte de la ligne, sa phrase (`principalPreparer.test.ts`).
    ['O4 un refus du constructeur de preparer', p('configuration', { refus: 'le constructeur refuse (code 2), sans rapport : x : rien n’est préparé' }, 'le constructeur refuse (code 2), sans rapport : x : rien n’est préparé'), 'O4', 'erreur de configuration : le constructeur refuse (code 2), sans rapport : x : rien n’est préparé', undefined],
    ['O15 envoi en cours', { verifier: v(APRES.envoi) }, 'O15', 'preparer lot non lancé : un envoi est en cours ; la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs', [etapeV]],
    ['O16 ses bloquants', p('refus', { refus: 'le constructeur refuse (code 3) : 2 bloquant(s) : rien n’est préparé', bloquants: ['a', 'b'] }, 'le constructeur refuse (code 3) : 2 bloquant(s) : rien n’est préparé'), 'O16', 'le constructeur refuse (code 3) : 2 bloquant(s) : rien n’est préparé', undefined],
    ['O16 un arrêt sans données', p('refus', undefined, '[publieur] dossier illisible'), 'O16', '[publieur] dossier illisible', undefined],
    ['O17', p('preparee', DONNEES.pareil), 'O17', 'rien ne change', undefined],
    ['O18', p('preparee', DONNEES.change), 'O18', `la préparation ${NOM} est prête : à voir avant de l’approuver`, undefined],
    ['O6 le résumé de preparer illisible', p('preparee', { preparation: '../x', depart: 1 }), 'O6', 'état de publication illisible : le résumé de preparer ne se lit pas', undefined],
  ])('%s', async (_n, sorties, cas, texte, etapes) => {
    const cr = await actualiser(double(sorties as Partial<Record<string, Sortie>>).lancer, '/chaine/output', iso(T0));
    expect({ le: cr.le, cas: cr.cas, texte: cr.texte }).toEqual({ le: '2026-11-17T12:00:00.000Z', cas, texte });
    if (etapes !== undefined) expect(cr.etapes).toEqual(etapes);
  });

  it('chaque étape reçoit la sortie de la chaîne donnée ; preparer reçoit le mode lot, après --', async () => {
    const d = double({ verifier: v(APRES.attente), recuperer: { ligne: ligne('recuperer', 'rien', APRES.propre) as string }, preparer: { ligne: ligne('preparer', 'preparee', APRES.propre, DONNEES.change) as string } });
    const cr = await actualiser(d.lancer, '/chaine/output', iso(T0));
    expect(d.appels).toEqual([['verifier'], ['recuperer', '--sortie-chaine', '/chaine/output'], ['preparer', '--sortie-chaine', '/chaine/output', '--', 'lot']]);
    expect(cr.etapes.map((e) => `${e.commande} ${e.issue}`)).toEqual(['verifier fait', 'recuperer rien', 'preparer preparee']);
  });
});

// L'écoute : `/actualiser` et `/ecran`.
const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const CONF: ConfigurationEcoute = { port: 0, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false };
const MINUTE = 60_000;
const serveurs: Server[] = [];
afterEach(async () => {
  for (const s of serveurs.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});
const fini = (l: string | undefined): ResultatFils => ({ etat: 'fini', code: JSON.parse(l as string).code, signal: null, stdout: `${l}\n` });
const LIGNE_ECRAN = ligne('ecran', 'lu', APRES.propre, { source: 'venus' }) as string;
const LIGNE_VUE = ligne('vue', 'lu', APRES.propre, { preparation: NOM }) as string;
const PARFAITES: Record<string, string> = {
  verifier: ligne('verifier', 'fait', APRES.attente) as string, recuperer: ligne('recuperer', 'rien', APRES.propre) as string,
  preparer: ligne('preparer', 'preparee', APRES.propre, DONNEES.change) as string, ecran: LIGNE_ECRAN, vue: LIGNE_VUE,
};

/** Une écoute sur le port 0, avec un lanceur double qui note la commande, ses arguments, sa borne et son environnement, et avance l'horloge de `duree[commande]`. */
async function ouvrir(o: { rendre?: (commande: string) => ResultatFils; duree?: Record<string, number>; conf?: Partial<ConfigurationEcoute>; surVerifier?: () => Promise<void> } = {}) {
  const journal: string[] = [];
  let maintenant = T0;
  const appels: { argv: string[]; borneMs: number; env: Fils['env'] }[] = [];
  const lancer: DependancesEcoute['lancer'] = async (fils, x) => {
    const commande = fils.argv[11];
    appels.push({ argv: fils.argv.slice(11), borneMs: x.borneMs, env: fils.env });
    maintenant += o.duree?.[commande] ?? 0;
    if (commande === 'verifier') await o.surVerifier?.();
    return (o.rendre ?? ((c) => fini(PARFAITES[c])))(commande);
  };
  const s = await ecouter({ ...CONF, ...o.conf }, { env: { PATH: '/bin' }, journal: (l) => journal.push(l), lancer, horloge: () => maintenant });
  serveurs.push(s);
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const poster = async (chemin: string, corps: string) => {
    const r = await fetch(`${url}${chemin}`, { method: 'POST', body: corps, headers: { authorization: `Bearer ${JETON}` } });
    return { statut: r.status, corps: await r.text() };
  };
  return { poster, appels, journal };
}

describe('/actualiser par l’écoute (T-ROUTES, D33, D24)', () => {
  it('les trois étapes, sous la source et la sortie de la chaîne de l’écoute ; 200, le compte rendu ; /ecran le rend ensuite', async () => {
    const { poster, appels } = await ouvrir();
    const r = await poster('/actualiser', '{}');
    expect(r.statut).toBe(200);
    const cr = JSON.parse(r.corps);
    expect([cr.cas, cr.vue, cr.le]).toEqual(['O18', NOM, '2026-11-17T12:00:00.000Z']);
    expect(appels.map((a) => a.argv)).toEqual([
      ['verifier', '--source', 'venus'], ['recuperer', '--source', 'venus', '--sortie-chaine', '/chaine/output'], ['preparer', '--source', 'venus', '--sortie-chaine', '/chaine/output', '--', 'lot'],
    ]);
    expect(await poster('/ecran', '{}')).toEqual({ statut: 200, corps: `{"ecran":${LIGNE_ECRAN},"vue":null,"actualisation":${r.corps}}` });
  });

  it.each([['{"source":"autre"}'], ['{"sortieChaine":"/ailleurs"}'], ['[]'], ['{"x":1}']])('D33 : un corps %s : 400, rien de lancé', async (corps) => {
    const { poster, appels } = await ouvrir();
    expect(await poster('/actualiser', corps)).toEqual({ statut: 400, corps: '{"erreur":"corps"}' });
    expect(appels).toEqual([]);
  });

  it('15 min en tout : chaque étape a le reste de la borne ; la borne passée, la suivante n’est pas lancée (O2)', async () => {
    const { poster, appels } = await ouvrir({ duree: { verifier: 10 * MINUTE, recuperer: 5 * MINUTE } });
    const cr = JSON.parse((await poster('/actualiser', '{}')).corps);
    expect(appels.map((a) => [a.argv[0], a.borneMs])).toEqual([['verifier', 15 * MINUTE], ['recuperer', 5 * MINUTE]]);
    expect([cr.cas, cr.etapes.at(-1)]).toEqual(['O2', { commande: 'preparer', issue: 'borne', texte: '' }]);
  });

  it('T1-8 : une heure qui recule pendant verifier n’allonge pas la borne de la suivante : 15 min au plus', async () => {
    const { poster, appels } = await ouvrir({ duree: { verifier: -10 * MINUTE } });
    await poster('/actualiser', '{}');
    expect(appels.map((a) => [a.argv[0], a.borneMs])).toEqual([['verifier', 15 * MINUTE], ['recuperer', 15 * MINUTE], ['preparer', 15 * MINUTE]]);
  });

  it('T1-7 : le fils tué avec le reste de la route dit la borne de la route, pas le reste', async () => {
    const { poster, journal } = await ouvrir({ duree: { verifier: 10 * MINUTE, recuperer: 5 * MINUTE - 300 }, rendre: (c) => (c === 'preparer' ? { etat: 'borne' } : fini(PARFAITES[c])) });
    const cr = JSON.parse((await poster('/actualiser', '{}')).corps);
    expect(cr.cas).toBe('O2');
    expect(journal.at(-1)).toBe('[ecoute] /actualiser : le fils a été tué par la borne de la route (900000 ms ; il lui restait 300 ms)');
  });

  it('T1-9 : pendant une actualisation, /ecran et une seconde /actualiser reçoivent 409 occupe, sans fils de plus ; ensuite l’écoute est libre', async () => {
    let debut!: () => void;
    let lacher!: () => void;
    const commence = new Promise<void>((r) => { debut = r; });
    const tenu = new Promise<void>((r) => { lacher = r; });
    const { poster, appels } = await ouvrir({ surVerifier: async () => { debut(); await tenu; } });
    const premiere = poster('/actualiser', '{}');
    await commence;
    const occupe = { statut: 409, corps: '{"erreur":"occupe"}' };
    expect(await poster('/ecran', '{}')).toEqual(occupe);
    expect(await poster('/actualiser', '{}')).toEqual(occupe);
    expect(appels.length).toBe(1);
    lacher();
    expect((await premiere).statut).toBe(200);
    expect(appels.length).toBe(3);
    expect((await poster('/ecran', '{}')).statut).toBe(200);
  });

  it('O1 : publication coupée, 503 sans rien lancer ; /ecran (hors de l’interrupteur) rend le compte rendu « publication coupée »', async () => {
    const { poster, appels } = await ouvrir({ conf: { publicationCoupee: true } });
    expect(await poster('/actualiser', '{}')).toEqual({ statut: 503, corps: '{"erreur":"publication-coupee"}' });
    expect(appels).toEqual([]);
    const ecran = JSON.parse((await poster('/ecran', '{}')).corps);
    expect(ecran.actualisation).toEqual({ le: '2026-11-17T12:00:00.000Z', cas: 'O1', texte: 'publication coupée', vue: null, etapes: [] });
  });

  it('une étape arrêtée par l’écoute (75, verrou) : 200 et le compte rendu O2 ; la suivante n’est pas lancée', async () => {
    const { poster, appels } = await ouvrir({ rendre: (c) => (c === 'recuperer' ? { etat: 'fini', code: 75, signal: null, stdout: '' } : fini(PARFAITES[c])) });
    const r = await poster('/actualiser', '{}');
    expect([r.statut, JSON.parse(r.corps).cas, appels.length]).toEqual([200, 'O2', 2]);
  });
});

describe('/ecran par l’écoute (T-ROUTES, D35, D38)', () => {
  it('sans vue : ecran seul, 2 min ; avant toute actualisation, actualisation vaut null', async () => {
    const { poster, appels } = await ouvrir();
    expect(await poster('/ecran', '{}')).toEqual({ statut: 200, corps: `{"ecran":${LIGNE_ECRAN},"vue":null,"actualisation":null}` });
    expect(appels.map((a) => [a.argv, a.borneMs])).toEqual([[['ecran', '--source', 'venus'], 2 * MINUTE]]);
  });

  it('avec vue : ecran, puis vue <nom> après --, dans les 2 min de la route', async () => {
    const { poster, appels } = await ouvrir({ duree: { ecran: 90_000 } });
    expect(await poster('/ecran', JSON.stringify({ vue: NOM }))).toEqual({ statut: 200, corps: `{"ecran":${LIGNE_ECRAN},"vue":${LIGNE_VUE},"actualisation":null}` });
    expect(appels.map((a) => [a.argv, a.borneMs])).toEqual([[['ecran', '--source', 'venus'], 2 * MINUTE], [['vue', '--source', 'venus', '--', NOM], 30_000]]);
  });

  it('la borne passée après ecran : vue n’est pas lancée, 504 borne', async () => {
    const { poster, appels } = await ouvrir({ duree: { ecran: 2 * MINUTE } });
    expect(await poster('/ecran', JSON.stringify({ vue: NOM }))).toEqual({ statut: 504, corps: '{"erreur":"borne"}' });
    expect(appels.length).toBe(1);
  });

  it('ecran arrêté par le verrou : 503 verrou, vue non lancée ; vue arrêtée : son refus', async () => {
    const verrou = await ouvrir({ rendre: (c) => (c === 'ecran' ? { etat: 'fini', code: 75, signal: null, stdout: '' } : fini(PARFAITES[c])) });
    expect(await verrou.poster('/ecran', JSON.stringify({ vue: NOM }))).toEqual({ statut: 503, corps: '{"erreur":"verrou"}' });
    expect(verrou.appels.length).toBe(1);
    const vue = await ouvrir({ rendre: (c) => (c === 'vue' ? { etat: 'sortie' } : fini(PARFAITES[c])) });
    expect(await vue.poster('/ecran', JSON.stringify({ vue: NOM }))).toEqual({ statut: 500, corps: '{"erreur":"fils"}' });
  });

  it('NOM-T : chaque nom de noms-preparation.json ; hors de sa forme, 400 sans rien lancer ; un corps avec la source : 400', async () => {
    for (const c of NOMS.cas) {
      const { poster, appels } = await ouvrir();
      const r = await poster('/ecran', JSON.stringify({ vue: c.preparation }));
      expect([c.nom, r.statut, appels.length]).toEqual([c.nom, c.valide ? 200 : 400, c.valide ? 2 : 0]);
    }
    const { poster, appels } = await ouvrir();
    expect((await poster('/ecran', '{"source":"autre"}')).statut).toBe(400);
    expect(appels).toEqual([]);
  });
});
