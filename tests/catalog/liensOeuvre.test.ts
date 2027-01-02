/**
 * Les liens de l'œuvre (`02` § 4) : R-L1 à R-L4, R-L7, F10, l'ordre de la
 * carte et celui de la fiche (§ 4.4), dont la fiche qui dédoublonne par adresse,
 * la page TMDB « où regarder » d'abord (L5-TMDB A) et les attributs tranchés (lot 5).
 */
import { describe, expect, it } from 'vitest';
import {
  diffuseursVerifies, fusionnerLiens, LIENS_PAR_CARTE, liensDeCarte, liensDeCarteActuelle, lireLien, ouRegarderDabord, SOURCE_OEUVRE,
} from '../../src/lib/catalog/liensOeuvre.ts';
import { liensDeFiche } from '../../src/lib/catalog/ficheOeuvre.ts';
import type { VerdictDiffuseur } from '../../src/lib/catalog/liensOeuvre.ts';
import { workExternalLinks } from '../../src/lib/work/aggregator';

const deezer = (n: number, label = 'Deezer') => ({ label, url: `https://www.deezer.com/album/${n}`, kind: 'streaming', ethics: 'neutral' });
const recherche = (label = 'Deezer') => ({ label, url: 'https://www.deezer.com/fr/search/titre', kind: 'streaming', ethics: 'neutral' });

describe('fusionnerLiens', () => {
  it('R-L1 : deux liens directs vers la même plateforme restent tous les deux', () => {
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [deezer(1), deezer(2, 'Deezer — édition deluxe')] }]);
    expect(f.liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/1', 'https://www.deezer.com/album/2']);
    expect(f.retraits).toEqual([]);
  });

  it('R-L2 et F10 : devant un lien direct de la même plateforme, le lien de recherche est retiré et journalisé', () => {
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [recherche()] }, { source: 'r2', liens: [deezer(1)] }]);
    expect(f.liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/1']);
    expect(f.retraits).toEqual([{
      regle: 'R-L2', oeuvre: 'o', plateforme: 'deezer.com', url: 'https://www.deezer.com/fr/search/titre', label: 'Deezer',
      direct: 'https://www.deezer.com/album/1',
    }]);
  });

  it('R-L2 : seul sur sa plateforme, le lien de recherche reste, il est la seule piste', () => {
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [recherche(), deezer(1, 'Spotify') && { label: 'Spotify', url: 'https://open.spotify.com/album/x' }] }]);
    expect(f.liens).toHaveLength(2);
    expect(f.retraits).toEqual([]);
  });

  it('R-L4 : deux adresses d’une plateforme sous un même libellé, venues de recos distinctes, restent et sont signalées', () => {
    const f = fusionnerLiens('o4', [{ source: 'm4a', liens: [deezer(111)] }, { source: 'm4b', liens: [deezer(222)] }]);
    expect(f.liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/111', 'https://www.deezer.com/album/222']);
    expect(f.contradictions).toEqual([{ regle: 'R-L4', oeuvre: 'o4', plateforme: 'deezer.com', label: 'Deezer', urls: f.liens.map((l) => l.url) }]);
  });

  it('R-L4 : une même reco qui porte les deux adresses atteste deux objets, sans contradiction', () => {
    expect(fusionnerLiens('o', [{ source: 'r1', liens: [deezer(1), deezer(2)] }]).contradictions).toEqual([]);
  });

  it('§ 4.5 : deux formes d’une même adresse donnent un lien, sous la première forme, ou sous la forme fixe (R-L5)', () => {
    const listes = [{ source: 'r1', liens: [{ label: 'Deezer', url: 'https://www.deezer.com/fr/album/1' }] }, { source: 'r2', liens: [deezer(1)] }];
    const sans = fusionnerLiens('o', listes);
    expect(sans.liens.map((l) => l.url)).toEqual(['https://www.deezer.com/fr/album/1']);
    expect(sans.formesEquivalentes).toBe(1);
    const avec = fusionnerLiens('o', listes, { formeFixe: true });
    expect(avec.liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/1']);
    expect(avec.formesReecrites).toEqual([{ avant: 'https://www.deezer.com/fr/album/1', apres: 'https://www.deezer.com/album/1' }]);
  });

  it('ne perd aucun attribut, et signale deux valeurs d’un même attribut', () => {
    const f = fusionnerLiens('o', [
      { source: 'r1', liens: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'indie' }] },
      { source: 'r2', liens: [{ label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'buy', ethics: 'indie', logoUrl: 'https://x.fr/l.png' }] },
    ]);
    expect(f.liens).toEqual([{ label: 'Deezer', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'indie', logoUrl: 'https://x.fr/l.png' }]);
    expect(f.attributsDivergents).toEqual([{ url: 'https://www.deezer.com/album/1', attribut: 'kind', valeurs: ['streaming', 'buy'] }]);
  });

  it('un kind ou un ethics absent vaut sa valeur par défaut : contre une autre valeur, c’est une divergence, pas un manque', () => {
    const url = 'https://www.deezer.com/album/1';
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [{ label: 'Deezer', url }] }, { source: 'r2', liens: [{ label: 'Deezer', url, kind: 'buy', ethics: 'indie' }] }]);
    expect(f.liens).toEqual([{ label: 'Deezer', url }]);
    expect(f.attributsDivergents).toEqual([
      { url, attribut: 'kind', valeurs: [undefined, 'buy'] }, { url, attribut: 'ethics', valeurs: [undefined, 'indie'] },
    ]);
    const g = fusionnerLiens('o', [{ source: 'r1', liens: [{ label: 'Deezer', url }] }, { source: 'r2', liens: [{ label: 'Deezer', url, kind: 'info', ethics: 'neutral' }] }]);
    expect(g.liens).toEqual([{ label: 'Deezer', url, kind: 'info', ethics: 'neutral' }]);
    expect(g.attributsDivergents).toEqual([]);
    const h = fusionnerLiens('o', [{ source: 'r1', liens: [{ label: 'Deezer', url, kind: 'buy' }] }, { source: 'r2', liens: [{ label: 'Deezer', url }] }]);
    expect(h.attributsDivergents).toEqual([{ url, attribut: 'kind', valeurs: ['buy', undefined] }]);
  });

  it('C3, lot 5 : un attribut divergent tranché par l’éditeur prend la décision, même si aucune copie ne la porte', () => {
    const url = 'https://www.youtube.com/@Sylvqin';
    const listes = [
      { source: 'r1', liens: [{ label: 'YouTube — chaîne', url, kind: 'streaming', ethics: 'neutral' }] },
      { source: 'r2', liens: [{ label: 'YouTube — chaîne', url, kind: 'social', ethics: 'neutral' }] },
      { source: 'r3', liens: [{ label: 'YouTube — chaîne', url, kind: 'streaming', ethics: 'neutral' }] },
    ];
    // L'adresse de la décision se compare par sa clé (§ 4.5) : `hl` ne compte pas ; le compte rendu garde l'adresse de la décision.
    const decision = { url: `${url}?hl=fr`, attribut: 'kind' as const, valeur: 'official', vues: ['streaming', 'social'] };
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [decision] });
    expect(f.liens).toEqual([{ label: 'YouTube — chaîne', url, kind: 'official', ethics: 'neutral' }]);
    expect(f.attributsDivergents).toEqual([]);
    expect(f.attributsPerimes).toEqual([]);
    expect(f.attributsDecides).toEqual([{
      url: `${url}?hl=fr`, attribut: 'kind', valeurs: ['streaming', 'social'], copies: { r1: ['streaming'], r2: ['social'], r3: ['streaming'] }, decision: 'official',
    }]);
  });

  it('C3, lot 5 : une valeur que l’éditeur n’avait pas vue suspend la décision, et l’attribut redevient à trancher', () => {
    const url = 'https://www.instagram.com/x/';
    const listes = [
      { source: 'r1', liens: [{ label: 'Instagram', url, kind: 'social', ethics: 'indie' }] },
      { source: 'r2', liens: [{ label: 'Instagram', url, kind: 'social', ethics: 'neutral' }] },
      { source: 'r3', liens: [{ label: 'Instagram', url, kind: 'social', ethics: 'avoid' }] },
    ];
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [{ url, attribut: 'ethics', valeur: 'neutral', vues: ['indie', 'neutral'] }] });
    expect(f.liens[0].ethics).toBe('indie');
    expect(f.attributsDecides).toEqual([]);
    expect(f.attributsPerimes).toEqual([{ url, attribut: 'ethics', vues: ['indie', 'neutral'], valeurs: ['indie', 'neutral', 'avoid'] }]);
    expect(f.attributsDivergents).toEqual([{ url, attribut: 'ethics', valeurs: ['indie', 'neutral', 'avoid'] }]);
  });

  it('PRIMP-D24 : une fiche amorcée qui porte déjà la valeur décidée ne suspend pas la décision ; une autre valeur, si', () => {
    const url = 'https://www.youtube.com/@Sylvqin';
    const l = (kind: string) => [{ label: 'YouTube — chaîne', url, kind }];
    const cartes = [{ source: 'r1', liens: l('streaming') }, { source: 'r2', liens: l('social') }];
    const decision = { url, attribut: 'kind' as const, valeur: 'official', vues: ['streaming', 'social'] };
    const f = fusionnerLiens('o', [{ source: SOURCE_OEUVRE, liens: l('official') }, ...cartes], { decisionsAttributs: [decision] });
    expect(f.liens).toEqual([{ label: 'YouTube — chaîne', url, kind: 'official' }]);
    expect(f.attributsPerimes).toEqual([]);
    expect(f.attributsDivergents).toEqual([]);
    expect(f.attributsDecides.map((x) => x.valeurs)).toEqual([['official', 'streaming', 'social']]);
    const g = fusionnerLiens('o', [{ source: SOURCE_OEUVRE, liens: l('official') }, ...cartes, { source: 'r3', liens: l('buy') }], { decisionsAttributs: [decision] });
    expect(g.attributsDecides).toEqual([]);
    expect(g.attributsPerimes).toEqual([{ url, attribut: 'kind', vues: ['streaming', 'social'], valeurs: ['official', 'streaming', 'social', 'buy'] }]);
  });

  it('C3, lot 5 : une valeur jamais vue portée par une seconde forme de l’adresse, dans la même carte, suspend aussi la décision', () => {
    const url = 'https://www.youtube.com/@x';
    const listes = [
      { source: 'r1', liens: [{ label: 'YouTube — chaîne', url, kind: 'streaming' }, { label: 'YouTube — chaîne', url: `${url}?si=a`, kind: 'buy' }] },
      { source: 'r2', liens: [{ label: 'YouTube — chaîne', url, kind: 'social' }] },
    ];
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [{ url, attribut: 'kind', valeur: 'official', vues: ['streaming', 'social'] }] });
    expect(f.attributsDecides).toEqual([]);
    expect(f.attributsPerimes).toEqual([{ url, attribut: 'kind', vues: ['streaming', 'social'], valeurs: ['streaming', 'buy', 'social'] }]);
  });

  it('C3, lot 5 : la décision vaut pour l’adresse dans toutes ses régions ; une valeur jamais vue dans l’une la suspend partout', () => {
    const url = 'https://www.canalplus.com/x';
    const l = (region: string, ethics: string) => ({ label: 'Canal+', url, region, ethics });
    const listes = [{ source: 'r1', liens: [l('FR', 'indie'), l('BE', 'indie')] }, { source: 'r2', liens: [l('FR', 'neutral'), l('BE', 'avoid')] }];
    const vues = ['indie', 'neutral'];
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [{ url, attribut: 'ethics', valeur: 'neutral', vues }] });
    expect(f.liens.map((x) => `${x.region} ${x.ethics}`)).toEqual(['FR indie', 'BE indie']);
    expect(f.attributsDecides).toEqual([]);
    expect(f.attributsPerimes).toEqual([{ url, attribut: 'ethics', vues, valeurs: ['indie', 'neutral', 'avoid'] }]);
  });

  it('C3, lot 5 : une décision appliquée couvre aussi la région où l’attribut ne diverge pas, et une source y garde ses deux valeurs', () => {
    const url = 'https://www.canalplus.com/x';
    const l = (region: string, kind: string) => ({ label: 'Canal+', url, region, kind });
    const listes = [{ source: 'r1', liens: [l('FR', 'streaming'), l('BE', 'social')] }, { source: 'r2', liens: [l('FR', 'social')] }];
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [{ url, attribut: 'kind', valeur: 'official', vues: ['social', 'streaming'] }] });
    expect(f.liens.map((x) => `${x.region} ${x.kind}`)).toEqual(['FR official', 'BE official']);
    expect(f.attributsDecides.map((x) => x.copies)).toEqual([{ r1: ['social', 'streaming'], r2: ['social'] }]);
  });

  it('C3, lot 5 : une décision ne joue que sur un attribut divergent, et laisse les autres à trancher', () => {
    const url = 'https://shows.acast.com/x';
    const listes = [
      { source: 'r1', liens: [{ label: 'Acast', url, kind: 'official', ethics: 'indie' }] },
      { source: 'r2', liens: [{ label: 'Acast', url, kind: 'buy', ethics: 'indie' }] },
    ];
    const f = fusionnerLiens('o', listes, { decisionsAttributs: [{ url, attribut: 'ethics', valeur: 'neutral', vues: ['indie'] }] });
    expect(f.liens).toEqual([{ label: 'Acast', url, kind: 'official', ethics: 'indie' }]);
    expect(f.attributsDecides).toEqual([]);
    expect(f.attributsDivergents).toEqual([{ url, attribut: 'kind', valeurs: ['official', 'buy'] }]);
  });

  it('L5-TMDB A : la page TMDB « où regarder » passe devant la fiche TMDB, les autres liens gardent leur place', () => {
    const l = (label: string, url: string) => ({ label, url, kind: 'info', ethics: 'neutral' });
    const fiche = l('TMDB', 'https://www.themoviedb.org/movie/1');
    const ou = l('TMDB — où regarder', 'https://www.themoviedb.org/movie/1/watch?locale=FR');
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [l('Netflix', 'https://www.netflix.com/title/1'), fiche, l('IMDb', 'https://www.imdb.com/title/tt1/'), ou] }]);
    expect(f.liens.map((x) => x.label)).toEqual(['Netflix', 'TMDB — où regarder', 'TMDB', 'IMDb']);
    expect(f.ouRegarderAvances).toBe(1);
    expect(liensDeCarte({ title: 'x', types: [], links: f.liens as never }).map((x) => x.label)).toEqual(['Netflix', 'TMDB — où regarder', 'IMDb']);
    // Déjà devant, ou sans fiche TMDB : rien ne bouge.
    expect(fusionnerLiens('o', [{ source: 'r1', liens: [ou, fiche] }]).ouRegarderAvances).toBe(0);
    expect(ouRegarderDabord([ou, l('IMDb', 'https://www.imdb.com/title/tt1/')]).avances).toBe(0);
    expect(ouRegarderDabord([l('IMDb', 'https://www.imdb.com/title/tt1/')]).liens.map((x) => x.label)).toEqual(['IMDb']);
  });

  it('L5-TMDB A : la page « où regarder » d’un autre objet TMDB, le film tiré d’une série, ne passe pas devant la fiche de la série', () => {
    const l = (label: string, url: string) => ({ label, url });
    const liens = [l('TMDB', 'https://www.themoviedb.org/tv/2'), l('Film — où regarder', 'https://www.themoviedb.org/movie/9/watch'), l('Mal formée', 'https://www.themoviedb.org/tv/x/watch')];
    expect(ouRegarderDabord(liens)).toEqual({ liens, avances: 0 });
    // Une saison n'est pas la fiche : la page « où regarder » ne passe que devant la fiche elle-même.
    const saison = [l('Saison 2', 'https://www.themoviedb.org/tv/2/season/2'), l('Où regarder', 'https://www.themoviedb.org/tv/2-x/watch?locale=FR')];
    expect(ouRegarderDabord(saison)).toEqual({ liens: saison, avances: 0 });
  });

  it('L5-TMDB A : plusieurs pages « où regarder » d’un même objet gardent leur ordre et passent devant sa fiche', () => {
    const l = (label: string, url: string) => ({ label, url });
    const r = ouRegarderDabord([
      l('Site', 'https://x.fr/'), l('TMDB', 'https://www.themoviedb.org/tv/2'), l('TMDB — filmographie', 'https://www.themoviedb.org/person/3'),
      l('Où regarder S1', 'https://www.themoviedb.org/tv/2/watch'), l('AlloCiné', 'https://www.allocine.fr/series/ficheserie_gen_cserie=1.html'), l('Où regarder S2', 'https://www.themoviedb.org/tv/2-b/watch/'),
    ]);
    expect(r.liens.map((x) => x.label)).toEqual(['Site', 'Où regarder S1', 'Où regarder S2', 'TMDB', 'TMDB — filmographie', 'AlloCiné']);
    expect(r.avances).toBe(2);
  });

  it('R-L6 : un libellé de la table validée prend sa forme validée ; deux libellés non réunis sont signalés', () => {
    const table = { 'allocine.fr': { 'AlloCine (fiche serie)': 'AlloCiné — fiche série', 'Fiche série AlloCiné': 'AlloCiné — fiche série' } };
    const url = 'https://www.allocine.fr/series/ficheserie_gen_cserie=1.html';
    const listes = [{ source: 'r1', liens: [{ label: 'AlloCine (fiche serie)', url }] }, { source: 'r2', liens: [{ label: 'Fiche série AlloCiné', url }] }];
    const f = fusionnerLiens('o', listes, { libelles: table });
    expect(f.liens).toEqual([{ label: 'AlloCiné — fiche série', url }]);
    expect(f.libellesReecrits).toBe(2);
    expect(f.libellesDivergents).toEqual([]);
    expect(fusionnerLiens('o', listes, { libelles: {} }).libellesDivergents).toEqual([{ url, valeurs: ['AlloCine (fiche serie)', 'Fiche série AlloCiné'] }]);
    // F11 avec la liste validée au lot 1 (L-04 A) : les deux donnent « AlloCiné ».
    expect(fusionnerLiens('o', listes).liens).toEqual([{ label: 'AlloCiné', url }]);
  });

  it('garde le premier de deux liens d’une même liste à la même adresse et de même région (`02` § 9)', () => {
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [deezer(1), deezer(1, 'autre'), { ...deezer(1), region: 'BE' }] }]);
    expect(f.doublons).toBe(1);
    expect(f.liens.map((l) => l.region)).toEqual([undefined, 'BE']);
  });

  it('§ 4.7 : deux liens qui ne diffèrent que par la région restent deux entrées, sans contradiction', () => {
    const f = fusionnerLiens('o', [{ source: 'r1', liens: [{ ...deezer(1), region: 'FR' }] }, { source: 'r2', liens: [{ ...deezer(1), region: 'BE' }] }]);
    expect(f.liens.map((l) => l.region)).toEqual(['FR', 'BE']);
    expect(f.contradictions).toEqual([]);
  });

  it('règle C : des listes et des liens mal formés sont comptés, jamais une raison de s’arrêter', () => {
    const f = fusionnerLiens('o', [
      { source: 'r1', liens: 'texte' }, { source: 'r2', liens: null },
      { source: 'r3', liens: [3, null, { url: 'https://a.fr' }, { label: 'A', url: '' }, { label: 'A', url: 'https://a.fr', kind: 'billet', ethics: 4, logoUrl: '' }] },
    ]);
    expect(f.illisibles).toBe(5);
    expect(f.attributsIllisibles).toBe(3);
    expect(f.liens).toEqual([{ label: 'A', url: 'https://a.fr' }]);
    expect(lireLien({ label: 'A', url: 'https://a.fr', region: null }).lien).toEqual({ label: 'A', url: 'https://a.fr' });
  });
});

describe('la carte (§ 4.4, R-L3)', () => {
  const reco = { title: 'Album', creator: 'Artiste', types: ['album'] };

  it('R-L3 : montre le premier lien de chaque plateforme, dans l’ordre de l’œuvre', () => {
    const liens = liensDeCarte({ ...reco, links: [deezer(111), deezer(222), { label: 'Spotify', url: 'https://open.spotify.com/album/x', kind: 'streaming', ethics: 'neutral' }] } as never);
    expect(liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/111', 'https://open.spotify.com/album/x']);
  });

  it('applique linkOverrides par libellé, puis met customLinks devant', () => {
    const liens = liensDeCarte({
      ...reco, links: [deezer(1)], linkOverrides: { Deezer: 'https://www.deezer.com/album/9' },
      customLinks: [{ label: 'Bandcamp', url: 'https://a.bandcamp.com/album/x', logoUrl: 'https://a.bandcamp.com/l.png' }],
    } as never);
    expect(liens).toEqual([
      { label: 'Bandcamp', url: 'https://a.bandcamp.com/album/x', ethics: 'neutral', logoUrl: 'https://a.bandcamp.com/l.png' },
      { label: 'Deezer', url: 'https://www.deezer.com/album/9', kind: 'streaming', ethics: 'neutral' },
    ]);
  });

  it('dérive les liens comme aujourd’hui (resolveLinks) quand l’œuvre n’en a pas', () => {
    const liens = liensDeCarte(reco);
    expect(liens.length).toBeGreaterThan(0);
    expect(liens.length).toBeLessThanOrEqual(LIENS_PAR_CARTE);
    expect(new Set(liens.map((l) => new URL(l.url).hostname)).size).toBe(liens.length);
  });

  it('comme aujourd’hui : refuse une adresse non http(s), marque avoid, six liens au plus', () => {
    const plateformes = Array.from({ length: 8 }, (_, i) => ({ label: `S${i}`, url: `https://site${i}.fr/a`, kind: 'info', ethics: 'neutral' }));
    const liens = liensDeCarte({
      ...reco, links: [{ label: 'Piège', url: 'javascript:alert(1)' }, { label: 'Amazon', url: 'https://www.amazon.fr/dp/1' }, ...plateformes],
    } as never);
    expect(liens.map((l) => l.label)).toEqual(['Amazon', 'S0', 'S1', 'S2', 'S3', 'S4']);
    expect(liens[0].ethics).toBe('avoid');
  });

  it('une adresse refusée ne cache pas le lien suivant de sa plateforme', () => {
    const liens = liensDeCarte({ ...reco, customLinks: [{ label: 'Deezer', url: 'ftp://www.deezer.com/x' }], links: [deezer(1)] } as never);
    expect(liens.map((l) => l.url)).toEqual(['https://www.deezer.com/album/1']);
  });
});

describe('la carte d’aujourd’hui (`liensDeCarteActuelle`, celle de RecoCard.astro)', () => {
  const reco = { title: 'Album', creator: 'Artiste', types: ['album'] };
  const deezerAlbum = { label: 'Deezer — album', url: 'https://www.deezer.com/album/1', kind: 'streaming', ethics: 'neutral' };
  const deezerArtiste = { label: 'Deezer — artiste', url: 'https://www.deezer.com/artist/2', kind: 'streaming', ethics: 'neutral' };
  it('dédoublonne par libellé et par adresse, pas par plateforme : deux pastilles Deezer aujourd’hui, une avec R-L3', () => {
    const r = { ...reco, links: [deezerAlbum, deezerArtiste, { ...deezerAlbum, label: 'Autre' }, { ...deezerArtiste, url: 'https://www.deezer.com/artist/3' }] } as never;
    expect(liensDeCarteActuelle(r).map((l) => l.url)).toEqual(['https://www.deezer.com/album/1', 'https://www.deezer.com/artist/2']);
    expect(liensDeCarte(r).map((l) => l.url)).toEqual(['https://www.deezer.com/album/1']);
  });
  it('garde le reste de la règle : surcharges, customLinks devant, isSafeUrl, avoid, six liens', () => {
    const plateformes = Array.from({ length: 8 }, (_, i) => ({ label: `S${i}`, url: `https://site${i}.fr/a`, kind: 'info', ethics: 'neutral' }));
    const r = {
      ...reco, linkOverrides: { S0: 'https://autre.fr/x' }, customLinks: [{ label: 'Amazon', url: 'https://www.amazon.fr/dp/1' }],
      links: [{ label: 'Piège', url: 'javascript:alert(1)' }, ...plateformes],
    } as never;
    const liens = liensDeCarteActuelle(r);
    expect(liens.map((l) => l.url)).toEqual(['https://www.amazon.fr/dp/1', 'https://autre.fr/x', 'https://site1.fr/a', 'https://site2.fr/a', 'https://site3.fr/a', 'https://site4.fr/a']);
    expect(liens[0].ethics).toBe('avoid');
    expect(liensDeCarteActuelle(reco).length).toBeGreaterThan(0);
  });
});

describe('la fiche (§ 4.4)', () => {
  it('dédoublonne par adresse seulement : deux liens directs « Deezer » restent deux (R-L1), contre la fiche d’aujourd’hui', () => {
    const o = { id: 'o', title: 'T', types: ['album'], customLinks: [deezer(1), deezer(2)] };
    expect(liensDeFiche(o as never).map((l) => l.url)).toEqual(['https://www.deezer.com/album/1', 'https://www.deezer.com/album/2']);
    expect(workExternalLinks(o as never)).toHaveLength(1);
  });

  it('range customLinks, watchProviders, les identifiants, puis links, et n’applique pas linkOverrides', () => {
    const o = {
      id: 'o', title: 'T', types: ['film'], customLinks: [{ label: 'Site', url: 'https://site.fr' }],
      watchProviders: [{ name: 'Arte', url: 'https://www.arte.tv/fr/videos/1', ethics: 'indie' }],
      externalIds: { tmdb: 603, tmdbType: 'movie', watchPage: 'https://www.themoviedb.org/movie/603/watch', spotify: 'https://open.spotify.com/album/x', openlibrary: 'OL1W' },
      links: [{ label: 'IMDb', url: 'https://www.imdb.com/title/tt1', kind: 'info' }, { label: 'Site', url: 'https://site.fr' }],
      linkOverrides: { Site: 'https://autre.fr' },
    };
    expect(liensDeFiche(o as never).map((l) => l.label)).toEqual(['Site', 'Arte', 'TMDB', 'Spotify', 'OpenLibrary', 'Où regarder', 'IMDb']);
  });

  it('un lien de recherche s’efface devant un lien direct du même hôte, et reste seul sinon', () => {
    const o = {
      id: 'o', title: 'T', types: ['film'],
      watchProviders: [{ name: 'Disney Plus', url: 'https://www.disneyplus.com/search?q=Bref' }, { name: 'Canal+', url: 'https://www.canalplus.com/cmd/searchOnsite?query=x' }],
      links: [{ label: 'Disney+', url: 'https://www.disneyplus.com/series/bref/1' }],
    };
    const liens = liensDeFiche(o as never);
    expect(liens.map((l) => l.label)).toEqual(['Canal+', 'Disney+']);
    expect(liens[0].recherche).toBe(true);
  });

  it('une recherche s’efface devant une recherche déjà retenue du même site, les liens directs restent tous (L8-1 A)', () => {
    // The White Lotus : deux jeux « où regarder », écrits avec deux graphies du titre.
    const o = {
      id: 'o', title: 'The White Lotus', types: ['serie'],
      watchProviders: [
        { name: 'Canal+', url: 'https://www.canalplus.com/cmd/searchOnsite?query=The%20White%20Lotus' },
        { name: 'Orange VOD', url: 'https://video.orange.fr/search?q=The%20White%20Lotus' },
      ],
      links: [
        { label: 'Canal+', url: 'https://www.canalplus.com/cmd/searchOnsite?query=White%20Lotus' },
        { label: 'Orange VOD', url: 'https://video.orange.fr/search?q=White%20Lotus' },
        { label: 'Deezer', url: 'https://www.deezer.com/album/1' },
        { label: 'Deezer', url: 'https://www.deezer.com/album/2' },
      ],
    };
    expect(liensDeFiche(o as never).map((l) => l.url)).toEqual([
      'https://www.canalplus.com/cmd/searchOnsite?query=The%20White%20Lotus',
      'https://video.orange.fr/search?q=The%20White%20Lotus',
      'https://www.deezer.com/album/1',
      'https://www.deezer.com/album/2',
    ]);
  });

  it('une recherche s’efface aussi devant un lien direct du même site, quel que soit son hôte exact', () => {
    const o = {
      id: 'o', title: 'T', types: ['film'],
      customLinks: [{ label: 'YouTube', url: 'https://youtu.be/abc' }],
      links: [{ label: 'YouTube', url: 'https://www.youtube.com/results?search_query=T' }],
    };
    expect(liensDeFiche(o as never).map((l) => l.url)).toEqual(['https://youtu.be/abc']);
  });

  it('une recherche placée avant un lien direct du même site, sous un autre hôte, s’efface aussi (R-L2)', () => {
    const o = {
      id: 'o', title: 'T', types: ['film'],
      watchProviders: [{ name: 'YouTube', url: 'https://m.youtube.com/results?search_query=T' }],
      links: [{ label: 'YouTube', url: 'https://youtu.be/abc' }],
    };
    expect(liensDeFiche(o as never).map((l) => l.url)).toEqual(['https://youtu.be/abc']);
  });

  it('lit spotify en adresse complète (`02` § 4.6), et en chemin comme avant sinon, sur la fiche d’aujourd’hui aussi', () => {
    const chemin = { id: 'o', title: 'T', types: ['album'], externalIds: { spotify: 'album/x' } };
    const adresse = { id: 'o', title: 'T', types: ['album'], externalIds: { spotify: 'https://open.spotify.com/album/x' } };
    for (const o of [chemin, adresse]) {
      expect(liensDeFiche(o).map((l) => l.url)).toEqual(['https://open.spotify.com/album/x']);
      expect(workExternalLinks(o as never).map((l) => l.url)).toEqual(['https://open.spotify.com/album/x']);
    }
  });

  it('écarte une adresse non http(s) et un lien sans libellé', () => {
    const o = { id: 'o', title: 'T', types: ['film'], customLinks: [{ label: 'X', url: 'javascript:1' }], links: [{ label: ' ', url: 'https://a.fr' }], watchProviders: [{ name: 'Y', url: 'data:x' }] };
    expect(liensDeFiche(o as never)).toEqual([]);
  });
});

describe('R-L7 : les listes « où regarder » des cartes', () => {
  const d = (url: string) => ({ name: 'P', url });
  it('ne publie qu’un lien vérifié ; sans verdict il reste à vérifier, sans compte de côté', () => {
    const verdicts = new Map<string, VerdictDiffuseur>([
      ['https://a.fr/oeuvre', { etat: 'direct' }],
      ['https://b.fr/search?q=x', { etat: 'remplace', url: 'https://b.fr/oeuvre' }],
      ['https://c.fr/search?q=x', { etat: 'absent' }],
      ['https://d.fr/search?q=x', { etat: 'sans-compte' }],
      ['https://e.fr/search?q=x', { etat: 'direct' }],
      ['https://f.fr/search?q=x', { etat: 'remplace', url: 'https://f.fr/search?q=y' }],
    ]);
    const urls = ['https://a.fr/oeuvre', 'https://b.fr/search?q=x', 'https://c.fr/search?q=x', 'https://d.fr/search?q=x', 'https://e.fr/search?q=x', 'https://f.fr/search?q=x', 'https://g.fr/x'];
    const r = diffuseursVerifies(urls.map(d), verdicts);
    expect(r.publies.map((x) => x.url)).toEqual(['https://a.fr/oeuvre', 'https://b.fr/oeuvre']);
    expect(r.supprimes.map((x) => x.url)).toEqual(['https://c.fr/search?q=x']);
    expect(r.deCote.map((x) => x.url)).toEqual(['https://d.fr/search?q=x']);
    expect(r.aVerifier.map((x) => x.url)).toEqual(['https://e.fr/search?q=x', 'https://f.fr/search?q=x', 'https://g.fr/x']);
  });
  it('ne publie rien par défaut', () => {
    expect(diffuseursVerifies([d('https://a.fr/oeuvre')], new Map()).publies).toEqual([]);
  });
});
