/**
 * T-LIENS-NOUVEAUX (plan PR-07b-R § 3.2, LN1 à LN8 ; PR07bR-D14, 23/11, constats S-1, L-3) : toute adresse nouvelle, dans
 * n'importe quelle valeur d'une ligne ajoutée ou modifiée, même au-delà du plafond de 200 entités, est dite avant l'approbation.
 *
 * Une adresse est « connue » si sa `cleAdresse` (sans contexte, F11) existe dans le départ, parcouru en entier une fois, avec
 * les schémas vus pour cette clé. Une chaîne YouTube et sa `@poignée` ont alors deux clés : l'adresse est dite nouvelle à tort,
 * jamais tue. La première règle qui convient juge chaque adresse :
 * - LN1 : déjà `apres` d'une alerte de forme, même clé et même schéma : rien de plus ;
 * - LN2 : clé connue, schéma déjà vu : rien (une requête ajoutée sur une clé connue n'alerte donc pas, § 8 du plan) ;
 * - LN3 : clé connue, schéma jamais vu pour elle : `schemaChange` ;
 * - LN4 : clé inconnue, lisible : `domaineNouveau` dit si le départ connaît ce domaine ;
 * - LN5 : clé inconnue, illisible : `domaine: null` (F4).
 *
 * Le domaine est l'hôte exact où mène l'adresse (R1.3r, 23/11), pas celui de `plateforme` : retirer `m.` ou `www.` ferait lire
 * `m.github.io` comme `github.io`, un autre propriétaire. Un domaine peut donc être dit nouveau à tort, jamais tu.
 *
 * Trop nombreuses (`placerAdresses`) : au-delà de 1 Mio, regroupées par domaine avec leurs premières adresses, tous les
 * domaines restant (LN6) ; si les domaines seuls ne tiennent pas, une phrase pour `incomplet`, qui retire le bouton (LN7, B-V5).
 */
import { CLE, TABLES } from '../lib/catalog/empreinte.ts';
import type { Changement } from '../lib/catalog/lot.ts';
import { adresseLisible } from '../lib/catalog/liens.ts';
import { cleAdresse } from '../lib/catalog/plateforme.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { octets } from './budgetVue.ts';

export interface LigneAdresse {
  adresse: string; domaine: string | null; domaineNouveau?: boolean; schemaChange?: true; occurrences: number; exemple: string;
}
export interface GroupeAdresses { domaine: string | null; domaineNouveau: boolean; schemaChange: boolean; nombre: number; adresses: string[] }
export interface AdressesVue { lignes: LigneAdresse[]; groupes: GroupeAdresses[] }

export const ADRESSES_VIDES: AdressesVue = { lignes: [], groupes: [] };
const PLAFOND_LIGNES = 1024 * 1024;
const PREMIERES = 3;
const TROP_DE_DOMAINES = 'trop de domaines nouveaux pour les montrer';
const ADRESSE = /https?:\/\/[^\s"'<>\\]+/gi;
const ADRESSE_ICI = new RegExp(`^${ADRESSE.source}`, 'i');
const DEBUT_ADRESSE = /https?:\/\//gi;
/** Ce que le navigateur lit comme hôte : il saute `/`, `\`, tabulations et sauts de ligne, puis lit jusqu'au premier `/ ? # \`. */
const AUTORITE = /https?:[/\\\t\n\r]*[^/?#\\]*/iy;
// Les blancs et guillemets n'entrent jamais dans une correspondance d'`ADRESSE` : ils ne servent qu'à la fin d'une autorité.
const PONCTUATION_FINALE = '.,;:!?)"\' \t\r\n';
const AUTORITE_MONTREE = 256;

/** Une boucle plutôt qu'une expression ancrée en fin de texte, quadratique sur une longue suite de points. */
function sansPonctuationFinale(s: string): string {
  let fin = s.length;
  while (fin > 0 && PONCTUATION_FINALE.includes(s[fin - 1])) fin -= 1;
  return s.slice(0, fin);
}

/** L'hôte et le port que lit le navigateur (il retire tabulations et sauts de ligne), ou `null`. */
function hoteLu(s: string): string | null {
  try {
    return new URL(s).host;
  } catch {
    return null;
  }
}

/**
 * T1-1, T2-1, T2-2 (revue 07b-R1, 23/11 ; table du journal, § 27) : l'autorité du début `debut`, si le navigateur y lit un hôte
 * que l'expression n'a pas lu (`https://connu.example'@piege.example/`, `https://<tabulation>piege.example/`). Un texte que le
 * navigateur ne peut pas lire, ou dont l'hôte est celui de l'expression, ne dit rien. Sa ponctuation finale et le `http(s):` de
 * l'adresse suivante ne sont pas un hôte, sauf ce `http(s):` collé à un `@`. Trop longue, elle se montre par son début et son
 * hôte, jamais avec le texte qu'elle a traversé (LN7, B-V5). T3-2 (R2.1b, 23/11, journal § 31) : dans un texte qui n'est pas
 * un lien (`lien` faux), une tabulation ou un saut de ligne juste après l'adresse lue la termine, sauf si un `@` la suit.
 */
function autoriteTrompeuse(s: string, debut: number, suivant: number | undefined, lien: boolean): string | null {
  AUTORITE.lastIndex = debut;
  const autorite = sansPonctuationFinale((AUTORITE.exec(s) as RegExpExecArray)[0].replace(/(?<!@)https?:$/i, ''));
  const h = hoteLu(autorite);
  const lue = s.slice(debut, suivant).match(ADRESSE_ICI)?.[0];
  if (h === null || h === (lue === undefined ? null : hoteLu(sansPonctuationFinale(lue)))) return null;
  if (!lien && lue !== undefined && !autorite.includes('@') && /^[\t\n\r]/.test(autorite.slice(lue.length))) return null;
  return autorite.length <= AUTORITE_MONTREE ? autorite : `${autorite.slice(0, 64)}…@${h.slice(0, 253)}`;
}

/**
 * Chaque adresse d'une valeur, à toute profondeur. Une correspondance qui contient d'autres `http(s)://` est jugée entière et
 * partie par partie (T1-2) ; chaque début, même sans correspondance (T2-1), fait juger son autorité si elle trompe : dites
 * nouvelles à tort, jamais tues. Linéaire : une autorité s'arrête au plus tard au `//` du début suivant.
 * F18 (R2.1b, 23/11, journal § 31) : seule une valeur entière devient un `href`. Si aucune adresse dite ne nomme l'hôte qu'y lit
 * le navigateur (`https:/piege.example`, `http://<tabulation>https:`, `https://connu.example,`), une ligne le nomme.
 */
function chaqueAdresse(x: unknown, f: (url: string, montree?: string) => void): void {
  if (typeof x === 'string') {
    const entiere = URL.parse(x);
    const hote = entiere !== null && /^https?:$/.test(entiere.protocol) ? entiere.host : null;
    const dites: string[] = [];
    const dire = (url: string) => {
      dites.push(url);
      f(url);
    };
    for (const m of x.matchAll(ADRESSE)) {
      dire(sansPonctuationFinale(m[0]));
      const departs = [...m[0].matchAll(DEBUT_ADRESSE)].map((d) => d.index);
      if (departs.length > 1) departs.forEach((j, k) => dire(sansPonctuationFinale(m[0].slice(j, departs[k + 1]))));
    }
    const debuts = [...x.matchAll(DEBUT_ADRESSE)].map((d) => d.index);
    debuts.forEach((i, k) => {
      const piege = autoriteTrompeuse(x, i, debuts[k + 1], hote !== null);
      if (piege !== null) dire(piege);
    });
    if (entiere === null || hote === null) return;
    let cleHref: string | undefined; // calculée une fois, au premier besoin (R2T3-2 : pas une fois par adresse dite)
    if (!dites.some((u) => hoteLu(u) === hote)) f(entiere.href, `${x.slice(0, 64)}…@${hote.slice(0, 253)}`);
    // R2T1-1, R2T2-1 (revue 07b-R2, 24/11 ; PR07bR-2.T2-a) : l'hôte nommé, c'est le `href` entier que lit le navigateur qu'on
    // juge, par sa clé (F11), espaces comprises : `URL.parse` retire celles du bord et encode celles du chemin. Prix admis : une
    // phrase qui commence par une adresse peut donner une ligne de trop. Jamais en plus du filet ci-dessus, qui nomme déjà la valeur.
    // Trop long, le `href` se montre par son début et son hôte (LN7), mais se juge entier : deux fins différentes restent deux adresses.
    else if (!dites.some((u) => URL.parse(u)?.href === entiere.href || cleAdresse(u) === (cleHref ??= cleAdresse(entiere.href)))) f(entiere.href, entiere.href.length <= AUTORITE_MONTREE ? undefined : `${entiere.href.slice(0, 64)}…@${hote.slice(0, 253)}`);
  } else if (x !== null && typeof x === 'object') for (const y of Object.values(x)) chaqueAdresse(y, f);
}

/** Les adresses nouvelles des `changements` sur `depart`, triées par domaine ; `alertes` est `alertes.liens` (LN1). */
export function adressesNouvelles(depart: Lignes, changements: readonly Changement[], alertes: readonly { apres: string }[]): LigneAdresse[] {
  const lues = new Map<string, { cle: string; schema: string; repere: string; domaine: string | null }>();
  const lire = (url: string) => {
    let a = lues.get(url);
    if (a === undefined) {
      const cle = cleAdresse(url);
      const schema = url.slice(0, url.indexOf(':')).toLowerCase();
      a = { cle, schema, repere: `${schema}\u0000${cle}`, domaine: adresseLisible(url)?.hostname ?? null };
      lues.set(url, a);
    }
    return a;
  };
  const connues = new Map<string, Set<string>>();
  const domaines = new Set<string | null>();
  for (const t of TABLES) {
    for (const l of depart[t]) {
      chaqueAdresse(l, (url) => {
        const a = lire(url);
        connues.set(a.cle, (connues.get(a.cle) ?? new Set()).add(a.schema));
        domaines.add(a.domaine);
      });
    }
  }
  const dejaDites = new Set(alertes.map((l) => lire(l.apres).repere));
  const lignes = new Map<string, LigneAdresse>();
  for (const c of changements) {
    if (c.op === 'retirer') continue;
    for (const [champ, valeur] of Object.entries(c.donnees)) {
      chaqueAdresse(valeur, (url, montree) => {
        const a = lire(url);
        const schemas = connues.get(a.cle);
        if (dejaDites.has(a.repere) || schemas?.has(a.schema)) return;
        const vue = lignes.get(a.repere);
        if (vue !== undefined) {
          vue.occurrences += 1;
          return;
        }
        const nature = schemas !== undefined ? { schemaChange: true as const } : a.domaine === null ? {} : { domaineNouveau: !domaines.has(a.domaine) };
        lignes.set(a.repere, { adresse: montree ?? url, domaine: a.domaine, ...nature, occurrences: 1, exemple: `${c.table} ${c.donnees[CLE[c.table]] as string} ${champ}` });
      });
    }
  }
  const rang = (l: LigneAdresse): string => `${l.domaine ?? ''}\u0000${l.adresse}`;
  return [...lignes.values()].sort((a, b) => (rang(a) < rang(b) ? -1 : 1));
}

/** Ce que la liste ajoute à sa forme vide, déjà comptée dans le socle de `budgeterVue`. */
const cout = (a: AdressesVue): number => octets(a) - octets(ADRESSES_VIDES);

/** L'étape 2 de `budgeterVue` (B-V5) : la liste, ce qu'elle prend (au plus `reste`) et, si les domaines ne tiennent pas, la phrase de LN7. */
export function placerAdresses(lignes: LigneAdresse[], reste: number): { adresses: AdressesVue; octets: number; phrase?: string } {
  const seuil = Math.min(PLAFOND_LIGNES, reste);
  const entieres = { lignes, groupes: [] };
  if (cout(entieres) <= seuil) return { adresses: entieres, octets: cout(entieres) };

  const parDomaine = new Map<string | null, GroupeAdresses>();
  for (const l of lignes) {
    const g = parDomaine.get(l.domaine) ?? { domaine: l.domaine, domaineNouveau: false, schemaChange: false, nombre: 0, adresses: [] };
    g.nombre += 1;
    g.domaineNouveau ||= l.domaineNouveau === true;
    g.schemaChange ||= l.schemaChange === true;
    parDomaine.set(l.domaine, g);
  }
  const adresses = { lignes: [], groupes: [...parDomaine.values()] };
  let place = seuil - cout(adresses);
  if (place < 0) return { adresses: ADRESSES_VIDES, octets: 0, phrase: TROP_DE_DOMAINES };
  for (const l of lignes) {
    const g = parDomaine.get(l.domaine) as GroupeAdresses;
    const prix = octets(l.adresse) + 1; // sa virgule
    if (g.adresses.length < PREMIERES && prix <= place) {
      g.adresses.push(l.adresse);
      place -= prix;
    }
  }
  return { adresses, octets: cout(adresses) };
}
