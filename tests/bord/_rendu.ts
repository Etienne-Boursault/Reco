/**
 * Aide des tests de rendu des onglets de `/bord` (BV-3, T7) : un composant rendu par le conteneur Astro avec les
 * props que `lireOnglet` donne à la page (F2 : la même lecture, pas une copie), sur un dossier jetable (résumé,
 * clics et autres fichiers écrits à la demande), jamais dans le vrai `tools/output/`.
 *
 * Différence avec la V1 : elle rendait la page entière (`[...onglet].astro`) ; la page de la V2 n'arrive qu'en T12,
 * le composant se rend donc seul, sans en-tête ni barre d'onglets. `lireOnglet` reçoit l'instant (`MAINTENANT`) :
 * ni horloge simulée, ni `process.chdir` (F15).
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import OngletAFaire from '../../src/components/bord/OngletAFaire.astro';
import OngletAudience from '../../src/components/bord/OngletAudience.astro';
import OngletCoulisses from '../../src/components/bord/OngletCoulisses.astro';
import OngletEpisode from '../../src/components/bord/OngletEpisode.astro';
import Recap from '../../src/components/bord/Recap.astro';
import { lireOnglet } from '../../src/lib/bord/lecture-clics';

export const CLE = 'cle-de-test-de-vingt-huit-signes';
/** L'instant de la page : le jour des fichiers d'audience des tests. */
export const MAINTENANT = new Date('2026-12-02T12:00:00Z');
export const temoin = (): any => structuredClone(JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8')));

/** Une action du fichier des clics (`actions.json`), avec ses valeurs par défaut. */
export const action = (modif: Record<string, unknown>) => ({
  id: 'a1b2c3d4e5f60718', type: 'youtube-fait', cible: 'yt-exemple12345', heure: '2026-12-02T10:00:00.000Z',
  etat: 'demandee', raison: null, remise: null, acquittee: null, ...modif,
});
export const fichierActions = (actions: unknown[]) => JSON.stringify({ version: 1, actions });

/** Les composants rendus par onglet : un par clé de `ONGLETS`. */
const COMPOSANTS: Record<string, any> = { general: Recap, audience: OngletAudience, 'a-faire': OngletAFaire, episode: OngletEpisode, coulisses: OngletCoulisses };

/** Rend un onglet sur un dossier jetable portant ce résumé (texte brut ou objet, `null` = absent) et ces fichiers. */
/** `retoucher` change les props lues avant le rendu : un état que la lecture du disque ne produit pas (adresse que `validerResume` refuse déjà). */
/** `qui` : la valeur brute de `?qui=` (Audience), lue par `lireOnglet` comme le fait la page. */
export async function rendre(resume: unknown, onglet = 'general', fichiers: Record<string, string> = {}, retoucher?: (props: any) => void, qui: string | null = null): Promise<string> {
  const racine = mkdtempSync(path.join(tmpdir(), 'reco-page-onglets-'));
  try {
    const ecrire = (relatif: string, texte: string) => {
      mkdirSync(path.dirname(path.join(racine, relatif)), { recursive: true });
      writeFileSync(path.join(racine, relatif), texte, 'utf8');
    };
    if (resume !== null) ecrire('tools/output/bord-site/resume.json', typeof resume === 'string' ? resume : JSON.stringify(resume));
    for (const [nom, texte] of Object.entries(fichiers)) ecrire(nom, texte);
    const props: any = { ...lireOnglet(racine, onglet, qui, 'exemple.test', MAINTENANT), cle: CLE };
    retoucher?.(props);
    return await (await AstroContainer.create()).renderToString(COMPOSANTS[onglet], { props });
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
}

/** Le texte visible d'un rendu : balises ôtées, entités lues, espaces ramenés à un. */
export const texte = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ');

/** Les `href` d'un rendu, tels qu'écrits. */
export const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
