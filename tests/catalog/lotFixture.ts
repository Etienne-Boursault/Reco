/** Le petit corpus des tests du lot 1, en mémoire et sur le disque. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Corpus, Json } from '../../src/lib/catalog/invariants.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';

export const lien = (label: string, url: string, plus: Json = {}): Json => ({ ethics: 'neutral', kind: 'streaming', label, url, ...plus });

const reco = (id: string, plus: Json, statut = 'validated'): Json => ({ id, status: statut, episodeGuid: 'e1', title: 'Titre', types: ['artiste'], ...plus });
const mention = (id: string, itemId: string, statut = 'validated'): Json => ({ id, status: statut, itemId, sourceRef: { episodeGuid: 'e1' } });

export const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  'items/s/i1.json': { id: 'i1', title: 'Mortel', types: ['serie'], externalIds: { tmdb: 94801, watchPage: 'https://www.themoviedb.org/tv/94801-mortel/watch?locale=FR' }, linkOverrides: { 'Où regarder': 'https://www.justwatch.com/fr/serie/mortel' } },
  'items/s/i2.json': { id: 'i2', title: 'Radiohead', types: ['artiste'] },
  'recos/s/1.json': reco('ubm-1', {
    title: 'Mortel', types: ['serie'],
    externalIds: { tmdb: '94801', watchPage: 'https://www.themoviedb.org/tv/94801-mortel/watch?locale=FR' },
    links: [lien('TMDB', 'https://www.themoviedb.org/tv/94801', { kind: 'info' }), lien('Où regarder', 'https://www.themoviedb.org/tv/94801-mortel/watch?locale=FR', { logoUrl: 'https://x.fr/l.png' })],
    linkOverrides: { 'Où regarder': 'https://www.justwatch.com/fr/serie/mortel', YouTube: 'https://www.youtube.com/@x' },
  }),
  'recos/s/2.json': reco('ubm-2', {
    links: [lien('Deezer', 'https://www.deezer.com/artist/399'), lien('Qobuz', 'https://www.qobuz.com/fr-fr/interpreter/radiohead/43840', { ethics: 'indie', kind: 'buy' }), lien('Spotify', 'https://open.spotify.com/intl-fr/album/3TlV2mJz0LuEwNlEMTx2vb'),
      lien('YT Music', 'https://music.youtube.com/browse/MPREb_x'), lien('YouTube Music', 'https://music.youtube.com/playlist?list=OLAKx')],
  }),
  'recos/s/3.json': reco('ubm-3', { links: [lien('Deezer', 'https://www.deezer.com/fr/artist/399')], linkOverrides: { Deezer: 'https://www.deezer.com/fr/artist/399' } }, 'discarded'),
  'recos/s/4.json': reco('ubm-4', { links: [lien('Steam', 'https://store.steampowered.com/app/2544110/Broken_Sword/?l=french')] }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'i1'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'i2'),
  'mentions/s/ubm-3.json': mention('ubm-3', 'i2', 'discarded'),
  'mentions/s/ubm-4.json': mention('ubm-4', 'i2'),
};

/** Des recos de plus, pour les cas que le petit corpus d'application ne doit pas porter. */
export const CAS: Record<string, Json> = {
  // Surcharge vers une autre page de la même plateforme : la nature se lit sur la surcharge.
  'recos/s/5.json': reco('ubm-5', { links: [lien('Deezer', 'https://www.deezer.com/album/1')], linkOverrides: { Deezer: 'https://www.deezer.com/fr/artist/2' } }),
  // Deux clés qui viseraient le même libellé : un conflit, aucune n'est renommée.
  'recos/s/6.json': reco('ubm-6', {
    links: [lien('Où regarder', 'https://www.themoviedb.org/tv/1-a/watch'), lien('TMDB — où regarder', 'https://www.themoviedb.org/tv/2/watch')],
    linkOverrides: { 'Où regarder': 'https://www.themoviedb.org/tv/1/watch', 'TMDB — où regarder': 'https://www.themoviedb.org/tv/2/watch' },
  }),
  // Deux adresses qui se rejoignent après la forme fixe, et un lien renommé qui heurte un customLink.
  'recos/s/7.json': reco('ubm-7', {
    customLinks: [{ label: 'YouTube Music', url: 'https://music.youtube.com/browse/c' }],
    links: [lien('Spotify', 'https://open.spotify.com/album/A'), lien('Spotify (album)', 'https://open.spotify.com/intl-fr/album/A'), lien('YT Music', 'https://music.youtube.com/browse/d')],
  }),
  'mentions/s/ubm-5.json': mention('ubm-5', 'i2'),
  'mentions/s/ubm-6.json': mention('ubm-6', 'i2'),
  'mentions/s/ubm-7.json': mention('ubm-7', 'i2'),
};

export function enMemoire(fichiers: Record<string, Json> = FICHIERS): Corpus {
  const entrees = (c: string) => Object.entries(fichiers).filter(([k]) => k.startsWith(`${c}/`)).map(([chemin, d]) => ({ chemin, donnees: structuredClone(d) }));
  return { sources: [], episodes: entrees('episodes'), recos: entrees('recos'), items: entrees('items'), mentions: entrees('mentions'), redirections: {} };
}

/** Le corpus sur le disque, en CRLF et indenté de deux espaces comme la V1, plus un fichier en LF et indenté de quatre. */
export function surDisque(racines: string[]): { racine: string; contenu: string; sortie: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot1-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(FICHIERS)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    const lf = chemin === 'recos/s/4.json';
    writeFileSync(p, serialiser(d, { indentation: lf ? '    ' : '  ', finDeLigne: lf ? '\n' : '\r\n', finale: true }));
  }
  return { racine, contenu: join(racine, 'content'), sortie: join(racine, 'sortie') };
}

export const nettoyer = (racines: string[]): void => {
  for (const r of racines) rmSync(r, { recursive: true, force: true });
};
