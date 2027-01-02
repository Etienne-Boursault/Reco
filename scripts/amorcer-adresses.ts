/**
 * Les contrôles IMP-C7 à C9 de l'étape 5 de l'amorçage (plan PR-IMPORT, § 4, « Les contrôles de l'étape 5 », et § 4.5 ;
 * tranche A7c, 24/11/2026), joués après IMP-C4 par `controlesEtape5(A7C)`, donc avant `PRET` et avant toute écriture
 * hors de `.amorcage/` (F17). Chacun lève un `RefusAmorcage` qui nomme le contrôle, un compte et un exemple.
 *
 * Choix qui peuvent surprendre :
 * - IMP-C7 (PRIMP-D5) : `tools/reunion_a_blanc.py` en fils, par le lanceur des autres fils (`fils`, F2), sur
 *   `.amorcage/` ; sa sortie passe par `SORTIE_REUNION` (F5) avant usage. Son code 1 n'est admis que si la seule chose
 *   dite est une œuvre différée par D27 (« attribut divergent ») dont **chaque** attribut divergent est tranché par le
 *   lot 5, adresse comparée par `cleAdresse` (F11) : la construction les tranche par ces décisions (IMP-C6 l'a vu vert),
 *   la réunion de Python ne les lit pas. Des libellés divergents, une fiche à écrire ou à corriger, une panne arrêtent :
 *   c'est un écart entre le TS et Python (`tests/fixtures/liens/cas.json`), compté en F12. Le code 2 et tout autre code
 *   refusent par `fils` ; on se fie au code, pas au texte de la sortie d'erreur (A7a bis). A-4 (PR-MENAGE-IMPORT,
 *   25/11/2026) : il rend les œuvres de D27 ainsi admises, que le message final liste ;
 * - IMP-C8 (`05` § 6, ligne 10) : l'issue de chaque adresse d'œuvre de la V1 (fiches du commit, sources des
 *   redirections, identifiants du registre) se lit dans les lignes des deux exports : 200 avec titre et créateur,
 *   301 vers la cible, ou 404. Après IMP-C4 (mêmes empreintes) il ne peut rougir que si les exports diffèrent ;
 * - IMP-C9 (`02` § 7.2) : le registre de `.amorcage/` relu par `lireRegistre` ; mêmes comptes par état que celui que
 *   `deriver` a tiré du commit (`Calcul.registre`) ; vivants égaux aux fiches de `.amorcage/` (`vivantsSansFiches`, F2) ;
 *   chaque redirection de la source a sa source « fusionné », et la chaîne du registre mène à la même fin que sa cible
 *   (les chaînes suivies, comme R-B2 de la réconciliation) ; une source vivante (`sources_vivantes`) y arrête.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { ExportLu } from '../src/lib/catalog/exportComplet.ts';
import { adresseOeuvre } from '../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import { cleAdresse } from '../src/lib/catalog/plateforme.ts';
import { lireRegistre, type EtatRegistre, type Registre } from '../src/lib/catalog/schemaEnvoi.ts';
import { registreDe } from '../src/publieur/ecrivainPython.ts';
import { RIEN, type Controle } from './amorcer-controles.ts';
import { fils, RefusAmorcage, type OptionsFils } from './amorcer-lecture.ts';
import { pluriel, vivantsSansFiches } from './amorcer.ts';

const exemple = (l: readonly string[]): string => `${l.length} (dont ${l[0]})`;
const FICHE = z.string();
/** La sortie de `reunion_a_blanc.py` (journal, A7a) ; la fixture qu'il écrit se lit par ce schéma (F1). */
export const SORTIE_REUNION = z.strictObject({
  aEcrire: z.array(z.strictObject({ fiche: FICHE, champs: z.array(z.string()) })),
  aTrancher: z.array(z.strictObject({ fiche: FICHE, cause: z.string() })),
  aCorriger: z.array(z.strictObject({ fiche: FICHE, cause: z.string() })),
  pannes: z.array(z.strictObject({ fiche: FICHE, erreur: z.string() })),
});

/** Les attributs divergents d'une cause de D27, ou `null` si elle n'en est pas une (libellés divergents). */
function attributsDivergents(cause: string): [string, string][] | null {
  if (!cause.startsWith('attribut divergent : ')) return null;
  return [...cause.matchAll(/`([^`]+)` (\w+)/g)].map((m) => [m[1], m[2]]); // tous les attributs : logoUrl et region ne se tranchent pas (T1-3)
}

/** IMP-C7 : la réunion à blanc sur `.amorcage/` n'écrirait rien, et ne différerait que des œuvres tranchées par le lot 5. */
export const controleC7 = (fo: OptionsFils = {}): Controle => (o, c, l) => {
  const nom = 'IMP-C7 : la réunion à blanc';
  let sortie: string;
  try {
    sortie = fils(nom, ['reunion_a_blanc.py', '--contenu', l.provisoire, '--source', o.source], fo, [0, 1]);
  } catch (e) {
    if (!(e instanceof RefusAmorcage)) throw e;
    throw new RefusAmorcage(`${e.message}${RIEN}`, e.code);
  }
  let valeur: unknown;
  try {
    valeur = JSON.parse(sortie);
  } catch {
    valeur = undefined; // refusé par le schéma ci-dessous, sans citer la sortie
  }
  const r = SORTIE_REUNION.safeParse(valeur);
  if (!r.success) throw new RefusAmorcage(`${nom} : sortie hors du schéma attendu${RIEN}`, 1);
  const decisions = c.decisionsLiens; // T1-13 : celles dont `Cle.decisions` est l'empreinte, pas un fichier relu
  const tranche = (fiche: string, cause: string): boolean => {
    const divergents = attributsDivergents(cause);
    return divergents !== null && divergents.length > 0 && divergents.every(([url, attribut]) =>
      (attribut === 'kind' || attribut === 'ethics') && (decisions.get(fiche) ?? []).some((d) => d.attribut === attribut && cleAdresse(d.url) === cleAdresse(url)));
  };
  const differees = r.data.aTrancher.filter((x) => !tranche(x.fiche, x.cause)).map((x) => x.fiche);
  const dits = [
    ...(r.data.aEcrire.length > 0 ? [`écrirait ${pluriel(r.data.aEcrire.length, 'fiche')} (dont ${r.data.aEcrire[0].fiche})`] : []),
    ...(differees.length > 0 ? [`différerait hors des décisions du lot 5 : ${exemple(differees)}`] : []),
    ...(r.data.aCorriger.length > 0 ? [`ferait corriger : ${exemple(r.data.aCorriger.map((x) => `${x.fiche}, ${x.cause}`))}`] : []),
    ...(r.data.pannes.length > 0 ? [`est en panne : ${exemple(r.data.pannes.map((x) => `${x.fiche}, ${x.erreur}`))}`] : []),
  ];
  if (dits.length > 0) throw new RefusAmorcage(`${nom} sur .amorcage/ ${dits.join(' ; ')}${RIEN}`, 1);
  return r.data.aTrancher.map((x) => x.fiche); // A-4 : toutes tranchées ici ; une ligne par fiche, la réunion juge chaque fiche une fois
};

/** L'issue d'une adresse d'œuvre dans les lignes d'un export : 200 (titre, créateur), 301 (cible) ou 404. */
function issues(e: ExportLu): (id: string) => string {
  const ligne = (t: 'oeuvres' | 'redirections', cle: string) => new Map((e.lignes?.[t] ?? []).map((x) => [(x as Record<string, unknown>)[cle] as string, x as Record<string, unknown>]));
  const [oeuvres, redirections] = [ligne('oeuvres', 'id'), ligne('redirections', 'de')];
  return (id) => {
    const o = oeuvres.get(id);
    if (o !== undefined) return `200 « ${o.title as string} » de ${(o.creator as string | undefined) ?? '(sans créateur)'}`;
    const r = redirections.get(id);
    return r === undefined ? '404' : `301 vers ${r.vers as string}`;
  };
}

/** IMP-C8 : chaque adresse d'œuvre de la V1 a la même issue dans l'export du commit et dans celui de `.amorcage/`. */
export const controlerC8: Controle = (o, c, _l, e) => {
  const ids = [...c.lu.corpus.items.map((f) => f.donnees?.id), ...Object.keys(c.lu.corpus.redirections).map((de) => adresseOeuvre(de)?.oeuvre), ...c.registre.registre.ids.keys()];
  const adresses = [...new Set(ids.filter((x): x is string => typeof x === 'string'))].sort();
  const [avant, apres] = [issues(e.commit), issues(e.amorcage)];
  const ecarts = adresses.filter((id) => avant(id) !== apres(id));
  if (ecarts.length === 0) return;
  const id = ecarts[0];
  const n = `${ecarts.length} ${ecarts.length > 1 ? 'adresses d’œuvre de la V1' : 'adresse d’œuvre de la V1'} sur ${adresses.length}`;
  throw new RefusAmorcage(`IMP-C8 : ${n} ${ecarts.length > 1 ? 'n’ont' : 'n’a'} pas la même issue dans les deux exports (dont /${o.source}/oeuvre/${id} : ${avant(id)} contre ${apres(id)})${RIEN}`, 1);
};

const ETATS: readonly [EtatRegistre, string][] = [['vivant', 'vivant'], ['fusionne', 'fusionné'], ['supprime', 'supprimé']];
const comptesDe = (r: Registre): string => ETATS.map(([etat, mot]) => pluriel([...r.ids.values()].filter((x) => x.etat === etat).length, mot)).join(', ');

/** IMP-C9 : le registre de `.amorcage/`, relu par le TS, d'accord avec `deriver`, avec les fiches et avec les redirections. */
export const controlerC9: Controle = (o, c, l) => {
  const { registre, problemes } = lireRegistre(readFileSync(registreDe(l.provisoire), 'utf8'), o.source);
  if (registre === undefined) throw new RefusAmorcage(`IMP-C9 : le registre de .amorcage/ ne se relit pas : ${problemes.slice(0, 5).join(' ; ')}${RIEN}`, 1);
  const [ici, la] = [comptesDe(registre), comptesDe(c.registre.registre)];
  if (ici !== la) throw new RefusAmorcage(`IMP-C9 : le registre de .amorcage/ compte ${ici} ; celui tiré du commit ${la}${RIEN}`, 1);
  // T1-6 : les comptes que le fils Python a imprimés sont ceux de la lecture TS de ses octets
  const lu = [...c.registre.registre.ids.values()].map((x) => x.etat);
  const tires = { vivants: lu.filter((x) => x === 'vivant').length, fusionnes: lu.filter((x) => x === 'fusionne').length, supprimes: lu.filter((x) => x === 'supprime').length };
  const attendus = { ...tires, retires: tires.fusionnes + tires.supprimes };
  if (JSON.stringify(c.registre.comptes) !== JSON.stringify(attendus)) {
    throw new RefusAmorcage(`IMP-C9 : les comptes du fils Python (${JSON.stringify(c.registre.comptes)}) diffèrent de la lecture TS de son registre (${JSON.stringify(attendus)})${RIEN}`, 1);
  }
  const corpus = lireCorpus(l.provisoire);
  const ecarts = vivantsSansFiches(registre, corpus);
  if (ecarts !== '') throw new RefusAmorcage(`IMP-C9 : le registre ne compte pas les fiches de .amorcage/ : ${ecarts}${RIEN}`, 1);
  const fin = (id: string): string => { // la cible finale ; borné par la taille du registre contre une boucle
    let x = id;
    for (let i = 0; i < registre.ids.size && registre.ids.get(x)?.etat === 'fusionne'; i++) x = registre.ids.get(x)!.vers!;
    return x;
  };
  const fausses = Object.entries(corpus.redirections).flatMap(([de, vers]) => {
    const [a, b] = [adresseOeuvre(de), adresseOeuvre(vers)];
    if (a === null || b === null || a.source !== o.source) return []; // hors format ou d'une autre source : IMP-C6 les a jugées (REDIR)
    const etat = registre.ids.get(a.oeuvre)?.etat;
    return etat === 'fusionne' && fin(a.oeuvre) === fin(b.oeuvre) ? [] : [`${de} → ${vers} : ${etat ?? 'absente du registre'}`];
  }).sort();
  if (fausses.length > 0) {
    throw new RefusAmorcage(`IMP-C9 : ${pluriel(fausses.length, 'redirection')} sans sa source « fusionné » vers sa cible au registre (dont ${fausses[0]})${RIEN}`, 1);
  }
};

/** IMP-C7 à C9, dans l'ordre, pour `controlesEtape5`. */
export const A7C: readonly Controle[] = [controleC7(), controlerC8, controlerC9];
