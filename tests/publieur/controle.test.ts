/**
 * Le contrôle final d'une récupération, pur (plan PR-07v § 4.6.5 ; DV-07v-1 A, D50 ; la table K au journal du plan,
 * § 24.0) : RECUP-F, ligne par ligne (K1 à K7 et la ligne « hors du contrôle » ; K8, table 3 de 07v-6b, § 26.1.3,
 * PR07v-D232 ; le remède des vignettes, D231). Les plans, S, W, W°, l'état des retraits et le registre sont écrits ici à la main (F6) ; `controleFinal`
 * rend les défauts, nommés entité par entité et champ par champ.
 */
import { describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { controleFinal } from '../../src/publieur/controle.ts';
import type { EntreeControle } from '../../src/publieur/controle.ts';
import type { PlanImport } from '../../src/publieur/recuperer.ts';
import { L } from '../bdd/aidesAppliquer.ts';
import { citationL, episodeL, lienL, lignes } from '../catalog/lignesFixture.ts';

type Verdict = PlanImport['verdicts'][number];
const plan = (numero: number, verdicts: Verdict[], o: Partial<PlanImport> = {}): PlanImport => ({
  v: 1, numero, envoiId: `E${'x'.repeat(19)}${numero}`.slice(0, 21).padEnd(21, 'x'), lotSha256: '0'.repeat(64), type: 'lot', motif: 'publication', classe: 'J3', genre: 'conflit-retraits',
  verdicts, evenements: [], basculent: [], ...o,
});
const sansWo = (): Lignes => {
  throw new Error('W° calculée sans entité absente de W');
};
/** K8-0 : sans événement d'identifiant, le registre n'est jamais lu. */
const sansRegistre = (): never => {
  throw new Error('registre lu sans événement d’identifiant');
};
const entree = (o: Partial<EntreeControle>): EntreeControle => ({ plans: [], S: L(0), W: L(0), sansRetraits: sansWo, presente: () => true, retraits: {}, attente: [], registre: sansRegistre, ...o });
type Entree = { etat: 'vivant' | 'fusionne' | 'supprime'; vers?: string; cles?: [string, string][] };
/** Un registre lu, écrit à la main ; une entrée sans `cles` n'en a aucune. */
const registre = (ids: Record<string, Entree>): EntreeControle['registre'] => () => ({ registre: { source: 'un', ids: new Map(Object.entries(ids).map(([k, v]) => [k, { cles: [], ...v }])) }, problemes: [] });
/** L(0) dont l'épisode `g` a d'autres champs. */
const avecEpisode = (g: string, plus: Record<string, unknown>, l: Lignes = L(0)): Lignes => ({ ...l, episodes: l.episodes.map((e) => (e.guid === g ? episodeL(g, plus) : e)) });
const importerTitre = (g: string, o: { champs?: string[]; dejaFaits?: string[]; ligne?: 'C1' | 'C3' | 'C8'; marquer?: boolean } = {}): Verdict => ({
  table: 'episodes', cle: g, ligne: o.ligne ?? 'C1', quoi: 'importer', champs: (o.champs ?? ['title']).map((champ) => ({ champ, apres: 'x' })), dejaFaits: o.dejaFaits ?? [], marquer: o.marquer ?? false,
});
const creerE5 = (ligne: 'C4' | 'C9' = 'C9'): Verdict => ({ table: 'episodes', cle: 'e5', ligne, quoi: 'creer', creer: episodeL('e5'), marquer: true });

describe('RECUP-F, K1 : un champ que les plans changent, sur une entité de W', () => {
  it('le champ importé est celui de S : rien ; W° n’est pas calculée', () => {
    const S = avecEpisode('e1', { title: 'Du poste' });
    expect(controleFinal(entree({ plans: [plan(42, [importerTitre('e1')])], S, W: S }))).toEqual([]);
  });

  it('V2-02 : un autre champ de la même entité changé sur venus (date) ne compte pas ; le champ importé faux, si (RECUP-6, RECUP-13)', () => {
    const S = avecEpisode('e1', { title: 'Du poste' });
    const W = avecEpisode('e1', { title: 'Oublié', date: '2022-01-01T00:00:00.000Z' });
    expect(controleFinal(entree({ plans: [plan(42, [importerTitre('e1')])], S, W }))).toEqual(['episodes e1 : title']);
    expect(controleFinal(entree({ plans: [plan(42, [importerTitre('e1')])], S, W: avecEpisode('e1', { title: 'Du poste', date: '2022-01-01T00:00:00.000Z' }) }))).toEqual([]);
  });

  it('un champ trouvé déjà fait (dejaFaits) se contrôle aussi ; deux plans sur la même entité : une ligne, l’union des champs', () => {
    const S = avecEpisode('e1', { title: 'Du poste', date: '2023-01-01T00:00:00.000Z' });
    const plans = [plan(42, [importerTitre('e1', { champs: [], dejaFaits: ['title'] })]), plan(43, [importerTitre('e1', { champs: ['date'] })])];
    expect(controleFinal(entree({ plans, S, W: L(0) }))).toEqual(['episodes e1 : date, title']);
  });

  it('SIG-D8 : le ⚠️ d’une œuvre, calculé depuis la liste, ne se compare pas ; ses autres champs, si (importée ou créée)', () => {
    const F = (situation: string) => ({ situation, source: 'https://exemple.fr/s', severity: 'accusation' });
    const avecA = (plus: Record<string, unknown>): Lignes => ({ ...L(0), oeuvres: L(0).oeuvres.map((o) => (o.id === 'a' ? { ...o, ...plus } : o)) });
    const importee: Verdict = { table: 'oeuvres', cle: 'a', ligne: 'C1', quoi: 'importer', champs: [{ champ: 'creatorFlag', apres: F('un') }, { champ: 'title', avant: 'Œuvre a', apres: 'A' }], dejaFaits: [], marquer: false };
    const creee: Verdict = { table: 'oeuvres', cle: 'a', ligne: 'C4', quoi: 'creer', creer: { id: 'a', title: 'A', creatorFlag: F('un') }, marquer: false };
    const S = avecA({ title: 'A', creatorFlag: F('un') });
    for (const v of [importee, creee]) {
      expect(controleFinal(entree({ plans: [plan(42, [v])], S, W: avecA({ title: 'A' }) }))).toEqual([]);
      expect(controleFinal(entree({ plans: [plan(42, [v])], S, W: avecA({ title: 'A', creatorFlag: F('venus') }) }))).toEqual([]);
      expect(controleFinal(entree({ plans: [plan(42, [v])], S, W: avecA({ title: 'Autre', creatorFlag: F('venus') }) }))).toEqual(['oeuvres a : title']);
    }
  });

  it('une entité créée (C9), présente dans W : ses champs publics se contrôlent', () => {
    const S = L(1);
    expect(controleFinal(entree({ plans: [plan(42, [creerE5()])], S, W: S }))).toEqual([]);
    expect(controleFinal(entree({ plans: [plan(42, [creerE5()])], S, W: avecEpisode('e5', { title: 'Autre' }, L(1)) }))).toEqual(['episodes e5 : title']);
  });

  it('D231 : des vignettes en écart (l’écrivain ne les copie pas) : le défaut nomme chaque fichier à copier depuis le poste ou à retirer', () => {
    const mq = { nom: 'yt-e1-mq.jpg', sha256: 'b'.repeat(64) };
    const hq = { nom: 'yt-e1-hq.jpg', sha256: 'a'.repeat(64) };
    const e = (site: object | undefined, ici: object | undefined): string[] => controleFinal(entree({
      plans: [plan(42, [importerTitre('e1', { champs: ['vignettes'] })])], S: avecEpisode('e1', site === undefined ? {} : { vignettes: site }), W: avecEpisode('e1', ici === undefined ? {} : { vignettes: ici }),
    }));
    const remede = '(l’écrivain ne copie pas les fichiers des vignettes, D231 : ';
    expect(e({ mq, hq }, { mq })).toEqual([`episodes e1 : vignettes ${remede}copier depuis le poste, dans le dossier des vignettes de venus, yt-e1-hq.jpg)`]);
    expect(e(undefined, { mq })).toEqual([`episodes e1 : vignettes ${remede}retirer du dossier des vignettes de venus yt-e1-mq.jpg)`]);
    expect(e({ hq }, { mq, hq: { ...hq, sha256: 'c'.repeat(64) } })).toEqual([`episodes e1 : vignettes ${remede}copier depuis le poste, dans le dossier des vignettes de venus, yt-e1-hq.jpg ; retirer du dossier des vignettes de venus yt-e1-mq.jpg)`]);
    expect(e({ mq }, undefined)).toEqual([`episodes e1 : vignettes ${remede}copier depuis le poste, dans le dossier des vignettes de venus, yt-e1-mq.jpg)`]);
    // T1-5 (D234) : une vignette renommée (la clé reste, le fichier change) : l'ancien fichier est nommé à retirer.
    const hqWebp = { nom: 'yt-e1-hq.webp', sha256: 'd'.repeat(64) };
    expect(e({ hq: hqWebp }, { hq })).toEqual([`episodes e1 : vignettes ${remede}copier depuis le poste, dans le dossier des vignettes de venus, yt-e1-hq.webp ; retirer du dossier des vignettes de venus yt-e1-hq.jpg)`]);
    // T1-5 : un remède n'est jamais vide : un écart que ni le nom ni l'empreinte n'expliquent dit de comparer les entrées.
    expect(e({ hq: { ...hq, taille: 1 } as typeof hq }, { hq })).toEqual([`episodes e1 : vignettes (l’écrivain ne copie pas les fichiers des vignettes, D231 : aucun fichier à copier ni à retirer, comparer les entrées de vignettes de venus et du poste)`]);
  });
});

describe('RECUP-F, K2 et K3 : une entité absente de W', () => {
  it('K2 (V2-01) : absente de W à cause de retires seul, présente dans W° : ses champs se contrôlent sur W°', () => {
    const S = avecEpisode('e5', { title: 'Du poste' }, L(1));
    const plans = [plan(42, [importerTitre('e5', { ligne: 'C3' })])];
    expect(controleFinal(entree({ plans, S, W: L(0), sansRetraits: () => S }))).toEqual([]);
    expect(controleFinal(entree({ plans, S, W: L(0), sansRetraits: () => L(1) }))).toEqual(['episodes e5 (W°) : title']);
  });

  it('K3 : absente de W et de W°, présente dans les données, ni créée ni marquée : rien (ses champs ne se contrôlent pas, limite écrite)', () => {
    const S = avecEpisode('e5', { title: 'Du poste' }, L(1));
    expect(controleFinal(entree({ plans: [plan(42, [importerTitre('e5', { ligne: 'C3' })])], S, W: L(0), sansRetraits: () => L(0) }))).toEqual([]);
  });

  it('K3 : créée (C9), ou marquée finalisée (C8), et absente des deux projections : échec ; absente des données : échec', () => {
    const S = L(1);
    const e = (v: Verdict, presente = true): string[] => controleFinal(entree({ plans: [plan(42, [v])], S, W: L(0), sansRetraits: () => L(0), presente: () => presente }));
    expect(e(creerE5())).toEqual(['episodes e5 : absente de la projection, alors que la récupération l’a créée ou marquée finalisée']);
    expect(e(importerTitre('e5', { ligne: 'C8', marquer: true }))).toEqual(['episodes e5 : absente de la projection, alors que la récupération l’a créée ou marquée finalisée']);
    expect(e(importerTitre('e5', { ligne: 'C3' }), false)).toEqual(['episodes e5 : absente de la projection et des données de travail']);
  });

  it('K4 : une entité des plans absente de S (une publication suivante l’a retirée) : rien, même absente de W', () => {
    expect(controleFinal(entree({ plans: [plan(42, [creerE5()])], S: L(0), W: L(0) }))).toEqual([]);
  });
});

describe('RECUP-F, K5 : un lien que les plans retirent', () => {
  const lien = lienL('a', 1, 'https://exemple.fr/2');
  const sansLien = lignes({ liens: [lignes().liens[0]] });
  const retirer: Verdict = { table: 'liens', cle: lien.id as string, ligne: 'C5c', quoi: 'retirer-lien', avant: lien };

  it('absent de S, de W et des données : rien ; encore dans les données (une œuvre non publique), ou dans W : échec', () => {
    const presente = (dans: boolean) => (t: string, c: string) => !(t === 'liens' && c === lien.id) || dans;
    expect(controleFinal(entree({ plans: [plan(42, [retirer])], S: sansLien, W: sansLien, presente: presente(false) }))).toEqual([]);
    expect(controleFinal(entree({ plans: [plan(42, [retirer])], S: sansLien, W: sansLien, presente: presente(true) }))).toEqual([`liens ${lien.id as string} : retiré par le poste, encore dans les données de travail`]);
    expect(controleFinal(entree({ plans: [plan(42, [retirer])], S: sansLien, W: lignes(), presente: presente(false) }))).toEqual([`liens ${lien.id as string} : retiré par le poste, encore dans les données de travail`]);
  });

  it('K5b : présent dans S (une publication suivante l’a remis) : rien', () => {
    expect(controleFinal(entree({ plans: [plan(42, [retirer])], S: lignes(), W: lignes() }))).toEqual([]);
  });
});

describe('RECUP-F, K6 : l’état d’un épisode, par etatAttendu (D54, V2-11)', () => {
  const retire = (g: string, rang = 0) => ({ rang, type: 'retirerEpisode' as const, guid: g });
  const retablit = (g: string, rang = 0) => ({ rang, type: 'retablirEpisode' as const, guid: g });
  const avec = (evenements: PlanImport['evenements']) => plan(42, [], { evenements });

  it('un GUID nommé par un événement importé : l’état de retraits-episodes.json est le sien ; un autre état, ou aucun : échec', () => {
    expect(controleFinal(entree({ plans: [avec([retire('e1')])], retraits: { e1: { etat: 'retire' } } }))).toEqual([]);
    expect(controleFinal(entree({ plans: [avec([retire('e1')])], retraits: { e1: { etat: 'retabli' } } }))).toEqual(['episodes e1 : retraits-episodes.json dit retabli, attendu retire']);
    expect(controleFinal(entree({ plans: [avec([retire('e1')])] }))).toEqual(['episodes e1 : retraits-episodes.json dit aucun état, attendu retire']);
  });

  it('les événements d’un plan, pris dans l’ordre des rangs ; un événement d’identifiant n’est pas un épisode (K8, 07v-6)', () => {
    const evenements = [retire('e1', 1), { rang: 2, type: 'emettre' as const, id: 'z', cles: [['wikidata', 'Q5']] as [string, string][] }, retablit('e1', 0)];
    const z = registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } });
    expect(controleFinal(entree({ plans: [avec(evenements)], retraits: { e1: { etat: 'retire' } }, registre: z }))).toEqual([]);
    expect(controleFinal(entree({ plans: [avec(evenements)], retraits: { e1: { etat: 'retabli' } }, registre: z }))).toEqual(['episodes e1 : retraits-episodes.json dit retabli, attendu retire']);
  });

  it('V2-11 : une ligne locale en attente l’emporte sur l’événement importé ; deux plans : le dernier, dans l’ordre des publications', () => {
    // e1 retiré par la publication importée, donc hors de S : son rétablissement local passera (K7).
    const S = lignes({ episodes: L(0).episodes.filter((x) => x.guid !== 'e1'), citations: L(0).citations.filter((c) => c.episodeGuid !== 'e1') });
    expect(controleFinal(entree({ plans: [avec([retire('e1')])], S, W: S, retraits: { e1: { etat: 'retabli' } }, attente: [retablit('e1')] }))).toEqual([]);
    const plans = [plan(42, [], { evenements: [retire('e1')] }), plan(43, [], { evenements: [retablit('e1')] })];
    expect(controleFinal(entree({ plans, retraits: { e1: { etat: 'retabli' } } }))).toEqual([]);
  });

  it('un retour importé : les épisodes qui basculent, jugés par leur ligne en attente ; sans ligne, rien', () => {
    const retour = plan(43, [], { type: 'complet', motif: 'retour', genre: 'retour', basculent: ['e5', 'e6'] });
    expect(controleFinal(entree({ plans: [retour], S: L(1), W: L(0), attente: [retire('e5')], retraits: { e5: { etat: 'retabli' } } }))).toEqual(['episodes e5 : retraits-episodes.json dit retabli, attendu retire']);
    expect(controleFinal(entree({ plans: [retour], S: L(1), W: L(0), attente: [retire('e5')], retraits: { e5: { etat: 'retire' } } }))).toEqual([]);
  });
});

describe('RECUP-F, K7 et la ligne « hors du contrôle »', () => {
  it('K7 : une ligne en attente que le lot suivant ne passerait pas (rétablir un épisode public de S) : échec, son message', () => {
    expect(controleFinal(entree({ attente: [{ rang: 0, type: 'retablirEpisode', guid: 'e1' }] }))).toEqual(['en attente : rang 0 : retablirEpisode de « e1 » refusé, sans effet ou contraire à son état courant, « public »']);
  });

  it.each([
    ['C5b (sans effet)', { table: 'citations', cle: 'c1', ligne: 'C5b', quoi: 'sans-effet', horsCorriger: true }],
    ['C5a (événement : K6 le juge)', { table: 'episodes', cle: 'e2', ligne: 'C5a', quoi: 'evenement' }],
    ['C6 (déjà telle quelle)', { table: 'episodes', cle: 'e3', ligne: 'C6', quoi: 'rien' }],
  ] as [string, Verdict][])('hors du contrôle (R-11) : %s, dont S a l’entité et que ni W ni les données n’ont : aucun défaut (T2-7 : le nom ne promet que ce que le cas prouve ; pour un épisode, la seconde assertion montre que K3 en dirait un si la ligne se contrôlait)', (_nom, v) => {
    const W = lignes({ citations: L(0).citations.filter((c) => c.id !== 'c1'), episodes: L(0).episodes.filter((e) => e.guid !== v.cle) });
    const S = L(0);
    expect((v.table === 'citations' ? S.citations.map((c) => c.id) : S.episodes.map((e) => e.guid))).toContain(v.cle); // l'entité est bien dans S : K3 la verrait absente
    expect(controleFinal(entree({ plans: [plan(42, [v])], S, W, sansRetraits: () => W, presente: () => false }))).toEqual([]);
    // La même entité, contrôlée comme une ligne importée (champ `title`), est vue absente : la table K3 est bien celle qui la jugerait.
    if (v.table === 'episodes') expect(controleFinal(entree({ plans: [plan(42, [importerTitre(v.cle)])], S, W, sansRetraits: () => W, presente: () => false }))).toEqual([`episodes ${v.cle} : absente de la projection et des données de travail`]);
  });
});

describe('RECUP-F, K8 : les identifiants au registre (D199 ; table 3 de 07v-6b, K8-0 à K8-10)', () => {
  const emettre = (id: string, rang = 0, cles: [string, string][] = [['wikidata', 'Q5']]) => ({ rang, type: 'emettre' as const, id, cles });
  const supprimer = (id: string, rang = 0) => ({ rang, type: 'supprimer' as const, id });
  const avec = (evenements: PlanImport['evenements'], numero = 42) => plan(numero, [], { evenements });
  const k8 = (evenements: PlanImport['evenements'], r: EntreeControle['registre'], o: Partial<EntreeControle> = {}) => controleFinal(entree({ plans: [avec(evenements)], registre: r, ...o }));

  it('K8-0 : sans événement d’identifiant (un épisode retiré, ou aucun événement), le registre n’est pas lu', () => {
    expect(controleFinal(entree({ plans: [avec([{ rang: 0, type: 'retirerEpisode', guid: 'e1' }])], retraits: { e1: { etat: 'retire' } } }))).toEqual([]);
    expect(controleFinal(entree({ plans: [avec([])] }))).toEqual([]);
  });

  it('K8-1, K8-2 : le registre absent ou illisible : un défaut qui le dit, jamais un registre vide', () => {
    expect(k8([emettre('z')], () => ({ problemes: ['absent'] }))).toEqual(['identifiants : registre-oeuvres.json absent']);
    expect(k8([emettre('z')], () => ({ problemes: ['illisible : a', 'b'] }))).toEqual(['identifiants : registre-oeuvres.json illisible : a, b']);
  });

  it('K8-3, K8-5 : emettre et scinder laissent l’entrée vivante, supprimer la laisse supprimée', () => {
    expect(k8([emettre('z')], registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } }))).toEqual([]);
    expect(k8([{ rang: 0, type: 'scinder', id: 'z', depuis: 'y' }], registre({ z: { etat: 'vivant' } }))).toEqual([]);
    expect(k8([supprimer('z')], registre({ z: { etat: 'supprime' } }))).toEqual([]);
  });

  it('K8-4 : fusionner laisse l’entrée fusionnée vers sa cible ; une autre cible : défaut qui dit les deux', () => {
    const fusion = [{ rang: 0, type: 'fusionner' as const, id: 'z', vers: 'y' }];
    expect(k8(fusion, registre({ z: { etat: 'fusionne', vers: 'y' } }))).toEqual([]);
    expect(k8(fusion, registre({ z: { etat: 'fusionne', vers: 'x' } }))).toEqual(['identifiants z : le registre dit fusionne vers x, attendu fusionne vers y']);
  });

  it('K8-6 : l’entrée absente, ou d’un autre état : défaut', () => {
    expect(k8([emettre('z')], registre({}))).toEqual(['identifiants z : le registre dit absent, attendu vivant']);
    expect(k8([emettre('z')], registre({ z: { etat: 'supprime', cles: [['wikidata', 'Q5']] } }))).toEqual(['identifiants z : le registre dit supprime, attendu vivant']);
    expect(k8([supprimer('z')], registre({ z: { etat: 'vivant' } }))).toEqual(['identifiants z : le registre dit vivant, attendu supprime']);
  });

  it('K8-7 : le dernier événement décide, dans l’ordre des publications puis des rangs', () => {
    const plans = [avec([supprimer('z')], 43), avec([emettre('z')], 42)];
    expect(controleFinal(entree({ plans, registre: registre({ z: { etat: 'supprime', cles: [['wikidata', 'Q5']] } }) }))).toEqual([]);
    expect(controleFinal(entree({ plans, registre: registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } }) }))).toEqual(['identifiants z : le registre dit vivant, attendu supprime']);
    expect(k8([supprimer('z', 1), emettre('z', 0)], registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } }))).toEqual(['identifiants z : le registre dit vivant, attendu supprime']);
  });

  it('K8-8 : une clé émise que l’entrée n’a pas : défaut ; gardée sur une entrée supprimée depuis : rien', () => {
    const deux = emettre('z', 0, [['wikidata', 'Q5'], ['tmdb', '603']]);
    expect(k8([deux], registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } }))).toEqual(['identifiants z : la clé « tmdb 603 » manque au registre']);
    expect(k8([deux], registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5'], ['tmdb', '604']] } }))).toEqual(['identifiants z : la clé « tmdb 603 » manque au registre']);
    expect(k8([emettre('z'), supprimer('z', 1)], registre({ z: { etat: 'supprime', cles: [['wikidata', 'Q5']] } }))).toEqual([]);
    // La même clé émise deux fois (F8) : un seul défaut.
    expect(k8([deux, emettre('z', 1, [['tmdb', '603']])], registre({ z: { etat: 'vivant', cles: [['wikidata', 'Q5']] } }))).toEqual(['identifiants z : la clé « tmdb 603 » manque au registre']);
  });

  it('K8-9 (D225) : une clé émise qu’un autre identifiant vivant porte aussi : défaut ; portée par une entrée retirée, ou par l’identifiant supprimé depuis : rien', () => {
    const q5: [string, string][] = [['wikidata', 'Q5']];
    expect(k8([emettre('z')], registre({ y: { etat: 'vivant', cles: q5 }, z: { etat: 'vivant', cles: q5 } }))).toEqual(['identifiants z : la clé « wikidata Q5 » est aussi celle de y, vivant (D225)']);
    expect(k8([emettre('z')], registre({ x: { etat: 'supprime', cles: q5 }, y: { etat: 'fusionne', vers: 'z', cles: q5 }, z: { etat: 'vivant', cles: q5 } }))).toEqual([]);
    expect(k8([emettre('z'), supprimer('z', 1)], registre({ y: { etat: 'vivant', cles: q5 }, z: { etat: 'supprime', cles: q5 } }))).toEqual([]);
  });

  it('K8-10 (V2-11) : une ligne locale en attente sur le même identifiant l’emporte (le registre la porte déjà) ; sur un autre, rien ne change', () => {
    expect(k8([emettre('z')], registre({ z: { etat: 'supprime', cles: [['wikidata', 'Q5']] } }), { attente: [supprimer('z')] })).toEqual([]);
    expect(k8([emettre('z')], registre({ z: { etat: 'supprime', cles: [['wikidata', 'Q5']] } }), { attente: [supprimer('y')] })).toEqual(['identifiants z : le registre dit supprime, attendu vivant']);
  });
});
