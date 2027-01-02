/**
 * Le rejeu des vecteurs figés au démarrage (REJEU, `03` § 2.1 ; PR03-D6).
 * Le constructeur l'appelle en premier (un écart : code 3, rien n'est calculé
 * ni écrit) ; le site l'appelle au lancement de ses routes (`lancement.ts`,
 * PR-07-3 : un écart, 503 `vecteurs`) ; le publieur de venus et l'outil du
 * poste l'appelleront de même (PR-07v, PR-07c), pour voir un Node qui
 * écrirait autrement.
 *
 * Les deux fichiers, `vecteurs-canonique.json` (copie octet pour octet de
 * `annexes/mesures-l/vecteurs.json`) et `vecteurs-lot.json` (L01 à L03), se
 * lisent par `readFileSync`, jamais par `import` : le site les lira à
 * l'exécution, et le graphe d'imports du noyau ne charge aucun JSON
 * (PR03-D34).
 *
 * Choix qui peut surprendre (M9) : la liste des identifiants attendus est
 * écrite en dur ici. Sans elle, un fichier vide ou `[]` ne rendrait aucun
 * écart. Est un écart : un fichier absent, illisible, vide, tronqué ou qui
 * n'est pas une liste ; un vecteur mal formé ; un résultat différent ; un
 * identifiant manquant, inconnu ou en double.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { canonique, ErreurCanonique, verifierCorps } from './canonique.ts';
import { cleLien, empreinte, type Catalogue } from './empreinte.ts';
import { octetsCouverts, type CorpsEnvoi } from './evenements.ts';
import { estObjet } from './formes.ts';

/** Les identifiants attendus, fichier par fichier : 29 de l'annexe du 26/10, et L01 à L03 du 15/11. */
export const ATTENDUS = {
  canonique: [
    'V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V08', 'V09', 'V10', 'V11', 'V12', 'V13', 'V14', 'V15', 'V16',
    'C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'E00', 'E01', 'E02', 'E03', 'E04', 'K01', 'K02',
  ],
  lot: ['L01', 'L02', 'L03'],
} as const;
export const NOMBRE_ATTENDU = ATTENDUS.canonique.length + ATTENDUS.lot.length;

export interface FichiersVecteurs {
  canonique: string | URL;
  lot: string | URL;
}

const FICHIERS_DU_DEPOT: FichiersVecteurs = {
  canonique: new URL('./vecteurs-canonique.json', import.meta.url),
  lot: new URL('./vecteurs-lot.json', import.meta.url),
};

const sha256 = (octets: Uint8Array): string => createHash('sha256').update(octets).digest('hex');
const texte = (v: Record<string, unknown>, champ: string): boolean => typeof v[champ] === 'string';

/** Le fichier lu, ou l'écart qui l'en empêche. */
function lire(chemin: string | URL): { vecteurs?: unknown[]; ecart?: string } {
  const nom = chemin instanceof URL ? fileURLToPath(chemin) : chemin;
  let contenu: string;
  try {
    contenu = readFileSync(chemin, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ecart: code === 'ENOENT' ? `fichier absent : ${nom}` : `fichier illisible : ${nom} (${(e as Error).message})` };
  }
  if (contenu.trim() === '') return { ecart: `fichier vide : ${nom}` };
  let lu: unknown;
  try {
    lu = JSON.parse(contenu);
  } catch (e) {
    return { ecart: `fichier illisible : ${nom}, JSON tronqué ou mal formé (${(e as Error).message})` };
  }
  if (!Array.isArray(lu)) return { ecart: `fichier mal formé : ${nom} n’est pas une liste de vecteurs` };
  return { vecteurs: lu };
}

/** Un résultat de canonique ou de corps : les octets et leur SHA-256, ou le code d'erreur. */
function sortieOuErreur(f: () => Uint8Array): string {
  try {
    const octets = f();
    return `octets ${Buffer.from(octets).toString('hex')}, sha256 ${sha256(octets)}`;
  } catch (e) {
    if (e instanceof ErreurCanonique) return `erreur ${e.code}`;
    throw e;
  }
}

/** Ce que le vecteur attend et ce que le code obtient, ou un motif de vecteur mal formé. */
function rejouer(v: Record<string, unknown>): { attendu: string; obtenu: () => string } | string {
  if (!texte(v, 'entree')) return 'champ « entree » absent ou non textuel';
  const entree = v.entree as string;
  const octetsAttendus = texte(v, 'sortie_hex') && texte(v, 'sha256') ? `octets ${v.sortie_hex as string}, sha256 ${v.sha256 as string}` : undefined;
  switch (v.genre) {
    case 'valeur':
    case 'corps': {
      const attendu = texte(v, 'erreur') ? `erreur ${v.erreur as string}` : octetsAttendus;
      if (attendu === undefined) return 'ni « erreur », ni « sortie_hex » et « sha256 »';
      const f = v.genre === 'valeur'
        ? () => Buffer.from(canonique(JSON.parse(entree)), 'utf8')
        : () => {
          const octets = Buffer.from(entree, 'utf8');
          verifierCorps(octets);
          return octets;
        };
      return { attendu, obtenu: () => sortieOuErreur(f) };
    }
    case 'empreinte':
      if (!texte(v, 'empreinte')) return 'champ « empreinte » absent';
      return { attendu: v.empreinte as string, obtenu: () => empreinte(JSON.parse(entree) as Catalogue) };
    case 'cle':
      if (!texte(v, 'cle')) return 'champ « cle » absent';
      return { attendu: v.cle as string, obtenu: () => cleLien(JSON.parse(entree)) };
    case 'lot':
      if (octetsAttendus === undefined) return 'champs « sortie_hex » et « sha256 » absents';
      return { attendu: octetsAttendus, obtenu: () => sortieOuErreur(() => octetsCouverts(JSON.parse(entree) as CorpsEnvoi)) };
    default:
      return `genre inconnu « ${String(v.genre)} »`;
  }
}

/** Les écarts d'un fichier : ses vecteurs rejoués, puis ses identifiants contre la liste attendue. */
function ecartsDuFichier(chemin: string | URL, attendus: readonly string[]): string[] {
  const { vecteurs, ecart } = lire(chemin);
  if (vecteurs === undefined) return [ecart as string];
  const ecarts: string[] = [];
  const vus = new Map<string, number>();
  vecteurs.forEach((v, i) => {
    if (!estObjet(v) || typeof v.id !== 'string') return void ecarts.push(`vecteur ${i} mal formé : sans identifiant`);
    vus.set(v.id, (vus.get(v.id) ?? 0) + 1);
    const jeu = rejouer(v);
    if (typeof jeu === 'string') return void ecarts.push(`${v.id} mal formé : ${jeu}`);
    let obtenu: string;
    try {
      obtenu = jeu.obtenu();
    } catch (e) {
      return void ecarts.push(`${v.id} : exception ${(e as Error).name}, ${(e as Error).message}`);
    }
    if (obtenu !== jeu.attendu) ecarts.push(`${v.id} : attendu ${jeu.attendu}, obtenu ${obtenu}`);
  });
  for (const id of attendus) if (!vus.has(id)) ecarts.push(`${id} : vecteur manquant`);
  for (const [id, n] of vus) {
    if (!attendus.includes(id)) ecarts.push(`${id} : vecteur inconnu`);
    if (n > 1) ecarts.push(`${id} : vecteur en double (${n} fois)`);
  }
  return ecarts;
}

/** Rejoue les deux fichiers ; rend la liste des écarts, vide si tout va bien. */
export function rejouerVecteurs(fichiers: FichiersVecteurs = FICHIERS_DU_DEPOT): string[] {
  return [...ecartsDuFichier(fichiers.canonique, ATTENDUS.canonique), ...ecartsDuFichier(fichiers.lot, ATTENDUS.lot)];
}
