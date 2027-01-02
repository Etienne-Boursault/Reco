/**
 * La table de cas du filtre de texte du site, et la fixture qu'elle produit (BV-4a, T1, F1, F13).
 *
 * `texte(max)` de `src/lib/bord/resume-recu.mjs` décide de ce que le site accepte ; `tools/bord_propre.py` doit
 * laisser passer seulement ce que le site accepte (« propre ⊂ site », plan § 2, R-19). Le verdict de chaque cas
 * est donc rendu par le vrai `validerResume`, sur le champ `reseaux.playlists.saison` (de 1 à 40 unités UTF-16,
 * filtré : même `texte(…)` que les champs que la chaîne remplit par `propre`), jamais écrit à la main. `fixture()` rend le texte exact de `tests/fixtures/bord/cas-infra.json` ;
 * `casInfra.test.ts` l'écrit (`RECO_FIXTURES_ECRIRE=1`) ou le compare, octet pour octet.
 *
 * Ce fichier n'importe pas vitest : un script le lance seul pour obtenir la fixture.
 */
import { readFileSync } from 'node:fs';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { validerResume } from '../../src/lib/bord/resume-recu.mjs';

export const CHAMP = 'reseaux.playlists.saison';
export const MAXI = 40;

const RACINE = new URL('../../', import.meta.url);
export const TEMOIN = JSON.parse(readFileSync(new URL('tests/fixtures/bord/resume-exemple.json', RACINE), 'utf8'));

export type Verdict = 'accepte' | 'infra' | 'longueur';
export interface Cas { nom: string; texte: string; motif?: number; neutre?: true; verdict?: Verdict }
export interface Coupe { nom: string; texte: string; maxi: number; attendu: string | null }

/** Le verdict du site sur `texte` placé dans le champ filtré ; toute autre raison de refus est une erreur du test. */
export function verdictDuSite(texte: string): Verdict {
  const copie = structuredClone(TEMOIN);
  copie.reseaux.playlists.saison = texte;
  const v = validerResume(copie);
  if (v.ok) return 'accepte';
  if (v.raison.includes('infrastructure refusée')) return 'infra';
  if (v.raison.includes(`texte de 1 à ${MAXI} signes`)) return 'longueur';
  throw new Error(`refus inattendu : ${v.raison}`);
}

/** `motif` : le rang dans `INFRA` du site du motif que le cas vise. `neutre` : texte que `propre` doit laisser tel quel. */
export const CAS: Cas[] = [
  { nom: 'chemin Linux', texte: 'voir /home/user/fichier', motif: 0 },
  { nom: 'chemin macOS', texte: 'dans /Users/exemple/dossier', motif: 0 },
  { nom: 'chemin entre guillemets', texte: 'chemin="/var/log/x"', motif: 0 },
  { nom: 'chemin Linux après une espace insécable', texte: 'voir\u00a0/home/user/x', motif: 0 },
  { nom: 'chemin Linux après une espace idéographique', texte: 'voir\u3000/etc/passwd', motif: 0 },
  { nom: 'chemin Git Bash', texte: 'log /c/Users/x/f', motif: 1 },
  { nom: 'chemin Git Bash après un BOM', texte: 'log\ufeff/d/projets/x', motif: 1 },
  { nom: 'dossier personnel', texte: 'dans ~/projets', motif: 2 },
  { nom: 'dossier personnel après une espace cadratin', texte: 'dans\u2003~/projets', motif: 2 },
  { nom: 'chemin Windows, barre inverse', texte: 'C:\\Windows\\x', motif: 3 },
  { nom: 'chemin Windows, barre oblique', texte: 'D:/dossier/x', motif: 3 },
  { nom: 'chemin réseau Windows', texte: '\\\\serveur\\partage\\x', motif: 4 },
  { nom: 'IPv4', texte: 'hôte 192.0.2.10', motif: 5 },
  { nom: 'IPv4 dans une phrase courte', texte: '1.2.3.4', motif: 5 },
  { nom: 'IPv6 complète', texte: '2001:db8:0:0:0:0:0:1', motif: 6 },
  { nom: 'IPv6 abrégée', texte: 'écoute sur 2001:db8::1', motif: 7 },
  { nom: 'IPv6 de boucle', texte: '::1', motif: 8 },
  { nom: 'IPv6 abrégée en tête', texte: 'adresse ::ffff:1', motif: 8 },
  { nom: 'nom de machine .local', texte: 'studio.local', motif: 9 },
  { nom: 'nom de machine en majuscules', texte: 'NAS.LAN', motif: 9 },
  { nom: 'image datée', texte: 'image:2026-12-01', motif: 10 },
  { nom: 'texte simple', texte: 'modele-exemple', neutre: true },
  { nom: 'accents', texte: 'Été à Paris, œuvre', neutre: true },
  { nom: 'heure', texte: 'passage de 12:30:45', neutre: true },
  { nom: 'adresse web', texte: 'http://exemple.org/page', neutre: true },
  { nom: 'version', texte: 'v1.2.3', neutre: true },
  { nom: 'retour à la ligne', texte: 'ligne\nsuivante', neutre: true },
  { nom: 'caractère nul', texte: 'a\u0000b', neutre: true },
  { nom: 'caractère de contrôle DEL', texte: 'a\u007fb', neutre: true },
  { nom: 'emoji, 40 unités exactement', texte: '😀'.repeat(20), neutre: true },
  { nom: 'emoji, 42 unités', texte: '😀'.repeat(21) },
  { nom: 'emoji en bout de coupe', texte: 'a' + '😀'.repeat(20) },
  { nom: 'caractère astral entre la 40e et la 41e unité', texte: 'a'.repeat(39) + '😀' },
  { nom: '40 unités simples', texte: 'a'.repeat(40), neutre: true },
  { nom: '41 unités simples', texte: 'a'.repeat(41) },
  { nom: 'nom d\'image de la chaîne (le site l\'accepte, propre le remplace)', texte: 'reco-atelier:latest' },
];

/** Les coupes attendues, écrites en dur : `attendu` est ce que la coupe en unités UTF-16 laisse, `null` si rien. */
export const COUPES: Coupe[] = [
  { nom: '21 emoji', texte: '😀'.repeat(21), maxi: MAXI, attendu: '😀'.repeat(20) },
  { nom: 'une lettre puis 20 emoji', texte: 'a' + '😀'.repeat(20), maxi: MAXI, attendu: 'a' + '😀'.repeat(19) },
  { nom: 'paire à cheval sur la limite', texte: 'a'.repeat(39) + '😀', maxi: MAXI, attendu: 'a'.repeat(39) },
  { nom: 'texte simple trop long', texte: 'a'.repeat(40) + 'é', maxi: MAXI, attendu: 'a'.repeat(40) },
  { nom: 'rien à couper', texte: 'abc', maxi: 3, attendu: 'abc' },
  { nom: 'paire qui tient juste', texte: 'ab😀', maxi: 4, attendu: 'ab😀' },
  { nom: 'lettres accentuées puis emoji', texte: 'éa😀', maxi: 2, attendu: 'éa' },
  { nom: 'deux emoji, place pour un', texte: '😀😀', maxi: 3, attendu: '😀' },
  { nom: 'rien ne tient', texte: '😀a', maxi: 1, attendu: null },
];

/** Le nombre de motifs d'`INFRA` du site, lu dans sa source (un motif de plus fait rougir `test_bord_propre.py`). */
export function nombreDeMotifsDuSite(): number {
  const source = readFileSync(new URL('src/lib/bord/resume-recu.mjs', RACINE), 'utf8');
  const bloc = /const INFRA = \[\r?\n([\s\S]*?)\r?\n\];/.exec(source);
  if (!bloc) throw new Error('INFRA introuvable dans resume-recu.mjs');
  return (bloc[1].match(/^ {2}\/(?!\/)/gm) ?? []).length;
}

/** Le contenu exact de `tests/fixtures/bord/cas-infra.json` : ASCII seul (les caractères invisibles se lisent), fin de ligne LF. */
export function fixture(): string {
  const cas = CAS.map((c) => ({ ...c, verdict: verdictDuSite(c.texte) }));
  const brut = JSON.stringify({ champ: CHAMP, maxi: MAXI, motifsDuSite: nombreDeMotifsDuSite(), cas, coupes: COUPES }, null, 2);
  return `${brut.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;
}
