/**
 * Plan PR-07c § 3.3 (PR07c-D16, D17), tranche 5b, 24/11/2026 : les liens que le poste corrige, passés par le vrai
 * importeur et la vraie vue (le banc RECUP-E : un vrai Python, `construireCatalogue`). Le poste peut refuser plus que
 * l'atelier, jamais moins : chaque cas admis est importé, la vue redonne l'arrivée du poste (rangs compris, D16), et un
 * rejeu ne change aucun octet. Chaque refus est montré à côté de ce que l'atelier en aurait fait.
 *
 * Tranche 5c, PR07c-D24 (24/11/2026) : la vue réunit aux listes `lien` et `perso` les liens des cartes, que l'export ne
 * distingue pas et que l'importeur n'écrit pas ; le poste refuse donc toute ligne de ces deux listes. Les cas sur une
 * œuvre sans carte restent joués pour l'atelier, qui les aurait écrits : le poste y refuse plus que lui.
 *
 * Les verdicts sont écrits à la main (F6) : `ecrit` (importé, la vue redonne l'arrivée), `arret` (rien d'écrit, la
 * récupération bloque), `perd` (écrit, mais la vue publie autre chose : une différence à la publication suivante).
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { appliquerChamps, decisionDuFichier, jugerChamps, lireCorrection } from '../../src/poste/correction.ts';
import type { LigneChamp, LigneLien } from '../../src/poste/correction.ts';
import { appliquerLiens, jugerLiens } from '../../src/poste/correctionLiens.ts';
import { lot, point } from '../bdd/aidesAppliquer.ts';
import { E1, item, mention, nettoyerDossiers, reco } from '../catalog/catalogueFixture.ts';
import type { Morceaux } from '../catalog/catalogueFixture.ts';
import { arbre } from '../catalog/constructeurOutil.ts';
import { enLigne } from '../publieur/aidesRecuperer.ts';
import { banc, lancer, POSTE } from '../publieur/aidesEcrivainReel.ts';

afterAll(nettoyerDossiers);
type Cote = Record<string, unknown>;
const u = (s: string) => `https://exemple.fr/${s}`;
const YT = 'https://www.youtube.com/@Chaine';

/** Trois liens dans chaque liste de l'œuvre `a`, dont un diffuseur régional. */
const TROIS: Morceaux = { items: [item('a', {
  links: [{ url: u('1'), label: 'L0' }, { url: u('2'), label: 'L1' }, { url: u('3'), label: 'L2' }],
  customLinks: [{ url: u('p0'), label: 'P0' }, { url: u('p1'), label: 'P1' }, { url: u('p2'), label: 'P2' }],
  watchProviders: [{ name: 'D0', url: u('d0') }, { name: 'D1', url: u('d1'), region: 'FR' }, { name: 'D2', url: u('d2') }],
}), item('b')] };
/** Une adresse partagée par deux diffuseurs de régions différentes (D17). */
const PARTAGEE: Morceaux = { items: [item('a', { watchProviders: [{ name: 'D0', url: u('d0') }, { name: 'D0 BE', url: u('d0'), region: 'BE' }] }), item('b')] };
/** Une œuvre qui a sa chaîne YouTube, et dont une carte porte la poignée de cette chaîne (le contexte de `cleAdresse`). */
const CHAINE: Morceaux = {
  items: [item('a', { externalIds: { youtubeChannelId: 'UCabc' }, links: [{ url: YT, label: 'YouTube' }] }), item('b')],
  recos: [reco('ubm-1', 'Œuvre a', E1, { links: [{ url: YT, label: 'YouTube' }] }), reco('ubm-2', 'Œuvre b', E1)],
  mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1)],
};
/** Une œuvre qui a un lien dans chaque liste, et dont une carte porte `plus` (D24). */
const carte = (plus: object): Morceaux => ({
  items: [item('a', { links: [{ url: u('1'), label: 'L0' }], customLinks: [{ url: u('p0'), label: 'P0' }], watchProviders: [{ name: 'D0', url: u('d0') }] }), item('b')],
  recos: [reco('ubm-1', 'Œuvre a', E1, plus), reco('ubm-2', 'Œuvre b', E1)],
  mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1)],
});
const CARTE = carte({ links: [{ url: u('c'), label: 'C' }] });
const CARTE_PERSO = carte({ customLinks: [{ url: u('pc'), label: 'PC' }] });
/** Les diffuseurs d'une carte ne sont publiés qu'après vérification (R-L7), que la vue ne fait pas : seule la fiche compte. */
const CARTE_DIFFUSEUR = carte({ watchProviders: [{ name: 'DC', url: u('dc') }] });

const enLigneDe = (C: Lignes, liste: string, url: string, region?: string): Cote => {
  const { rang: _rang, ...c } = C.liens.find((x) => x.liste === liste && x.url === url && x.region === region)!;
  return c;
};
const ajout = (liste: string, attrs: Cote) => () => {
  const id = cleLien({ oeuvreId: 'a', liste, url: attrs.url as string, region: attrs.region as string | undefined });
  return { table: 'liens', id, avant: null, apres: { id, oeuvreId: 'a', liste, ...attrs } };
};
const retrait = (liste: string, url: string, region?: string) => (C: Lignes) => ({ table: 'liens', id: enLigneDe(C, liste, url, region).id, avant: enLigneDe(C, liste, url, region), apres: null });
const modif = (liste: string, url: string, plus: Cote, region?: string) => (C: Lignes) => {
  const c = enLigneDe(C, liste, url, region);
  return { table: 'liens', id: c.id, avant: c, apres: { ...c, ...plus } };
};

type Fichier = ((C: Lignes) => object)[];
const CAS: readonly (readonly [string, Morceaux, Fichier, 'oui' | 'non', 'ecrit' | 'arret' | 'perd'])[] = [
  ['lien : ajout', TROIS, [ajout('lien', { url: u('4'), label: 'L3' })], 'non', 'ecrit'],
  ['lien : modification hors clé', TROIS, [modif('lien', u('2'), { label: 'L1 bis', kind: 'buy' })], 'non', 'ecrit'],
  ['lien : retrait au milieu, rangs recalculés', TROIS, [retrait('lien', u('2'))], 'non', 'ecrit'],
  ['lien : la même adresse sous deux régions', TROIS, [ajout('lien', { url: u('1'), label: 'L0 BE', region: 'BE' })], 'non', 'ecrit'],
  ['lien : retrait puis ajout de la même adresse sous une autre région', TROIS, [retrait('lien', u('2')), ajout('lien', { url: u('2'), label: 'L1', region: 'BE' })], 'non', 'ecrit'],
  ['lien : tout retirer', TROIS, [retrait('lien', u('1')), retrait('lien', u('2')), retrait('lien', u('3'))], 'non', 'ecrit'],
  ['perso : ajout', TROIS, [ajout('perso', { url: u('p3'), label: 'P3' })], 'non', 'ecrit'],
  ['perso : modification hors clé', TROIS, [modif('perso', u('p1'), { label: 'P1 bis' })], 'non', 'ecrit'],
  ['perso : retrait au milieu, rangs recalculés', TROIS, [retrait('perso', u('p1'))], 'non', 'ecrit'],
  ['perso : retrait puis ajout de la même adresse sous une autre région', TROIS, [retrait('perso', u('p1')), ajout('perso', { url: u('p1'), label: 'P1', region: 'FR' })], 'non', 'ecrit'],
  ['diffuseur : ajout', TROIS, [ajout('diffuseur', { url: u('d3'), name: 'D3' })], 'oui', 'ecrit'],
  ['diffuseur : modification hors clé', TROIS, [modif('diffuseur', u('d0'), { name: 'D0 bis', ethics: 'avoid' })], 'oui', 'ecrit'],
  ['diffuseur : retrait au milieu, rangs recalculés', TROIS, [retrait('diffuseur', u('d1'), 'FR')], 'oui', 'ecrit'],
  ['diffuseur : retrait puis ajout de la même adresse sous une autre région', TROIS, [retrait('diffuseur', u('d1'), 'FR'), ajout('diffuseur', { url: u('d1'), name: 'D1', region: 'BE' })], 'oui', 'ecrit'],
  ['les trois listes dans un fichier', TROIS, [retrait('lien', u('1')), modif('perso', u('p2'), { label: 'P2 bis' }), retrait('diffuseur', u('d0')), ajout('perso', { url: u('p3'), label: 'P3' })], 'non', 'ecrit'],
  ['refus D17 : perso, l’adresse d’un lien gardé sous une autre région', TROIS, [ajout('perso', { url: u('p0'), label: 'P0 FR', region: 'FR' })], 'non', 'arret'],
  ['refus D17 : diffuseur, l’adresse d’un lien gardé sous une autre région', TROIS, [ajout('diffuseur', { url: u('d0'), name: 'D0 FR', region: 'FR' })], 'non', 'arret'],
  ['refus D17 : diffuseur, retrait d’une adresse partagée', PARTAGEE, [retrait('diffuseur', u('d0'), 'BE')], 'non', 'arret'],
  ['refus D17 : diffuseur, modification d’une adresse partagée (le poste refuse plus)', PARTAGEE, [modif('diffuseur', u('d0'), { name: 'D0 bis' })], 'non', 'ecrit'],
  ['refus F11 : perso, une autre forme de l’adresse d’un lien gardé (le poste refuse plus)', TROIS, [ajout('perso', { url: `${u('p0')}?utm_source=x`, label: 'P0 x' })], 'non', 'ecrit'],
  ['refus F11 : lien, une autre forme de la même adresse et région (le poste refuse plus)', TROIS, [ajout('lien', { url: `${u('1')}?utm_source=x`, label: 'L0 x' })], 'non', 'ecrit'],
  ['refus 5b : lien, une adresse hors de sa forme fixe, que la vue réécrit', TROIS, [retrait('lien', u('2')), ajout('lien', { url: `${u('2')}?utm_source=x`, label: 'L1' })], 'non', 'perd'],
  ['refus 5b : lien, la forme /channel/ de la chaîne de l’œuvre', CHAINE, [ajout('lien', { url: 'https://www.youtube.com/channel/UCabc', label: 'Chaîne' })], 'non', 'perd'],
  ['perso : la forme /channel/ de la chaîne de l’œuvre (le poste refuse plus)', CHAINE, [ajout('perso', { url: 'https://www.youtube.com/channel/UCabc', label: 'Chaîne' })], 'non', 'ecrit'],
  ['D24 : lien, retrait d’un lien qui ne vient que d’une carte', CARTE, [retrait('lien', u('c'))], 'non', 'arret'],
  ['D24 : lien, ajout sur une œuvre dont une carte porte un lien', CARTE, [ajout('lien', { url: u('9'), label: 'L9' })], 'non', 'arret'],
  ['D24 : lien, modification d’un lien qui ne vient que d’une carte', CARTE, [modif('lien', u('c'), { label: 'C bis' })], 'non', 'arret'],
  ['D24 : lien, retrait d’un lien de la fiche quand une carte en porte un autre', CARTE, [retrait('lien', u('1'))], 'non', 'arret'],
  ['D24 : perso, retrait d’un lien qui ne vient que d’une carte', CARTE_PERSO, [retrait('perso', u('pc'))], 'non', 'arret'],
  ['D24 : perso, ajout sur une œuvre dont une carte porte un lien', CARTE_PERSO, [ajout('perso', { url: u('p9'), label: 'P9' })], 'non', 'arret'],
  ['D24 : perso, modification d’un lien qui ne vient que d’une carte', CARTE_PERSO, [modif('perso', u('pc'), { label: 'PC bis' })], 'non', 'arret'],
  ['D24 : diffuseur, ajout sur une œuvre dont une carte porte un diffuseur', CARTE_DIFFUSEUR, [ajout('diffuseur', { url: u('d9'), name: 'D9' })], 'oui', 'ecrit'],
  ['D24 : diffuseur, modification quand une carte porte un diffuseur', CARTE_DIFFUSEUR, [modif('diffuseur', u('d0'), { name: 'D0 bis' })], 'oui', 'ecrit'],
  ['D24 : diffuseur, retrait quand une carte porte un diffuseur', CARTE_DIFFUSEUR, [retrait('diffuseur', u('d0'))], 'oui', 'ecrit'],
];

describe('D16, D17 : les liens du poste par le vrai importeur et la vraie vue', { timeout: 60_000 }, () => {
  it.each(CAS)('%s', async (_nom, depart, fichier, poste, atelier) => {
    const b = banc(depart);
    const C = b.C;
    const objets = fichier.map((f) => f(C));
    const lu = lireCorrection(Buffer.from(`${objets.map((o) => JSON.stringify(o)).join('\n')}\n`));
    const liens = objets.map((o, n) => ({ n: n + 1, ...o })) as LigneLien[]; // C2 refusé : les mêmes lignes, pour l'atelier
    expect(lu.ok && decisionDuFichier(jugerLiens(liens, C)).issue === 'appliquer' ? 'oui' : 'non').toBe(poste);
    const A = appliquerLiens(C, liens); // ce que l'atelier recevrait si le poste laissait passer
    await lancer(b, [enLigne(lot(C, A, point(41, C), [], POSTE))]);
    const e = (x: Lignes) => point(1, x).empreinte;
    const W = b.W();
    expect(e(W) === e(A) ? 'ecrit' : e(W) === e(C) ? 'arret' : 'perd').toBe(atelier);
    if (poste === 'non' || atelier !== 'ecrit') return;
    const avant = arbre(b.c.contenu);
    const rejeu = b.travail.ecrivain.ecrire(JSON.parse(readFileSync(join(b.d, 'imports', '42.json'), 'utf8')));
    expect([rejeu.texte.includes('rien à écrire'), arbre(b.c.contenu)]).toEqual([true, avant]);
  });
});

/**
 * Tranche 5d (24/11/2026) : `linkOverrides` d'une œuvre se réunit lui aussi aux surcharges des cartes (`arbitrerPerso`,
 * par libellé), et l'importeur n'écrit que la fiche. Joués au banc, sur une œuvre sans carte et sur une œuvre dont une
 * carte porte une surcharge : avec une carte, tout bloque ; le poste ne voit pas les cartes, il refuse donc ce champ sans
 * condition (D24). Les autres champs permis d'une œuvre se réunissent aussi aux cartes (`arbitrerOeuvre`) : joués de même.
 * Tout passe quand la fiche porte déjà ce que portent ses cartes (corpus réuni) ; quand une carte apporte ce que la fiche
 * n'a pas, `creator`, `year`, `types` et `externalIds` bloquent comme `linkOverrides` : admis par le poste (PR07c-D25,
 * 24/11 : après les lots, la fiche porte ce que portent ses cartes), gardés ici avec leur verdict observé.
 */
const SANS_CARTE: Morceaux = { items: [item('a', { linkOverrides: { S0: u('s0'), S1: u('s1') } }), item('b')] };
const PORTE = { creator: 'Autrice', year: 1999, externalIds: { imdb: 'tt1' } };
const CARTE_SURCHARGE: Morceaux = {
  items: [item('a', { linkOverrides: { S0: u('s0') }, ...PORTE }), item('b')],
  recos: [reco('ubm-1', 'Œuvre a', E1, { linkOverrides: { SC: u('sc') }, ...PORTE }), reco('ubm-2', 'Œuvre b', E1)],
  mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1)],
};
/** Une carte qui apporte ce que la fiche n'a pas (créatrice, année, identifiant, type) et un autre titre. */
const CARTE_SEULE: Morceaux = {
  items: [item('a'), item('b')],
  recos: [reco('ubm-1', 'Titre de carte', E1, { ...PORTE, types: ['film', 'livre'] }), reco('ubm-2', 'Œuvre b', E1)],
  mentions: [mention('ubm-1', 'a', E1), mention('ubm-2', 'b', E1)],
};
/** La surcharge de la carte déjà réunie à la fiche (le lot 6 appliqué). */
const CARTE_REUNIE: Morceaux = { ...CARTE_SURCHARGE, items: [item('a', { linkOverrides: { S0: u('s0'), SC: u('sc') } }), item('b')] };
type V = unknown;
const champ = (nom: string) => (id: string, f: (avant: V) => V) => (C: Lignes) => {
  const avant = C.oeuvres.find((o) => o.id === id)![nom] ?? null;
  return { table: 'oeuvres', id, champ: nom, avant, apres: f(avant) };
};
const surcharge = champ('linkOverrides');
const sans = (cle: string) => (s: V) => Object.fromEntries(Object.entries(s as object).filter(([k]) => k !== cle));
const REFUS = 'ligne 1 : le champ linkOverrides peut porter des surcharges venues des épisodes de l’œuvre, que le poste ne voit pas : corrige-le depuis l’atelier';
const CAS_OEUVRE: readonly (readonly [string, Morceaux, (C: Lignes) => object, string, 'ecrit' | 'arret' | 'perd'])[] = [
  ['linkOverrides sans carte : pose sur une œuvre qui n’en a pas', SANS_CARTE, surcharge('b', () => ({ N: u('n') })), REFUS, 'ecrit'],
  ['linkOverrides sans carte : modification d’une clé', SANS_CARTE, surcharge('a', (s) => ({ ...(s as object), S0: u('s0bis') })), REFUS, 'ecrit'],
  ['linkOverrides sans carte : retrait d’une clé', SANS_CARTE, surcharge('a', sans('S1')), REFUS, 'ecrit'],
  ['linkOverrides sans carte : tout retirer', SANS_CARTE, surcharge('a', () => null), REFUS, 'ecrit'],
  ['linkOverrides, carte : pose d’une clé', CARTE_SURCHARGE, surcharge('a', (s) => ({ ...(s as object), N: u('n') })), REFUS, 'arret'],
  ['linkOverrides, carte : modification d’une clé de la fiche', CARTE_SURCHARGE, surcharge('a', (s) => ({ ...(s as object), S0: u('s0bis') })), REFUS, 'arret'],
  ['linkOverrides, carte : modification de la clé de la carte', CARTE_SURCHARGE, surcharge('a', (s) => ({ ...(s as object), SC: u('scbis') })), REFUS, 'arret'],
  ['linkOverrides, carte : retrait d’une clé de la fiche', CARTE_SURCHARGE, surcharge('a', sans('S0')), REFUS, 'arret'],
  ['linkOverrides, carte : retrait de la clé de la carte', CARTE_SURCHARGE, surcharge('a', sans('SC')), REFUS, 'arret'],
  ['linkOverrides, carte : tout retirer', CARTE_SURCHARGE, surcharge('a', () => null), REFUS, 'arret'],
  ['linkOverrides, carte réunie : retrait de la clé de la carte', CARTE_REUNIE, surcharge('a', sans('SC')), REFUS, 'ecrit'],
  ['linkOverrides, carte réunie : modification de la clé de la carte', CARTE_REUNIE, surcharge('a', (s) => ({ ...(s as object), SC: u('scbis') })), REFUS, 'ecrit'],
  ['linkOverrides, carte réunie : pose d’une clé', CARTE_REUNIE, surcharge('a', (s) => ({ ...(s as object), N: u('n') })), REFUS, 'ecrit'],
  ['title, carte : modification', CARTE_SURCHARGE, champ('title')('a', () => 'Titre corrigé'), 'admis', 'ecrit'],
  ['creator, carte : modification', CARTE_SURCHARGE, champ('creator')('a', () => 'Une autre'), 'admis', 'ecrit'],
  ['creator, carte : retrait', CARTE_SURCHARGE, champ('creator')('a', () => null), 'admis', 'ecrit'],
  ['year, carte : modification', CARTE_SURCHARGE, champ('year')('a', () => 2001), 'admis', 'ecrit'],
  ['year, carte : retrait', CARTE_SURCHARGE, champ('year')('a', () => null), 'admis', 'ecrit'],
  ['types, carte : remplacement', CARTE_SURCHARGE, champ('types')('a', () => ['livre']), 'admis', 'ecrit'],
  ['types, carte : ajout', CARTE_SURCHARGE, champ('types')('a', () => ['film', 'livre']), 'admis', 'ecrit'],
  ['externalIds, carte : modification', CARTE_SURCHARGE, champ('externalIds')('a', () => ({ imdb: 'tt2' })), 'admis', 'ecrit'],
  ['externalIds, carte : ajout d’une clé', CARTE_SURCHARGE, champ('externalIds')('a', () => ({ imdb: 'tt1', isbn: '9782070000000' })), 'admis', 'ecrit'],
  ['externalIds, carte : retrait', CARTE_SURCHARGE, champ('externalIds')('a', () => null), 'admis', 'ecrit'],
  ['title, carte au titre différent : modification', CARTE_SEULE, champ('title')('a', () => 'Titre corrigé'), 'admis', 'ecrit'],
  ['creator venu de la carte : modification (D25 : bloque ; absent après les lots)', CARTE_SEULE, champ('creator')('a', () => 'Une autre'), 'admis', 'arret'],
  ['year venue de la carte : retrait (D25 : bloque ; absent après les lots)', CARTE_SEULE, champ('year')('a', () => null), 'admis', 'arret'],
  ['types, un type venu de la carte : retrait (D25 : bloque ; absent après les lots)', CARTE_SEULE, champ('types')('a', () => ['film']), 'admis', 'arret'],
  ['externalIds venu de la carte : modification (D25 : bloque ; absent après les lots)', CARTE_SEULE, champ('externalIds')('a', () => ({ imdb: 'tt2' })), 'admis', 'arret'],
];

describe('tranche 5d : les champs d’une œuvre par le vrai importeur et la vraie vue, avec ou sans carte', { timeout: 60_000 }, () => {
  it.each(CAS_OEUVRE)('%s', async (_nom, depart, f, poste, atelier) => {
    const b = banc(depart);
    const C = b.C;
    const objet = f(C);
    const lu = lireCorrection(Buffer.from(`${JSON.stringify(objet)}\n`));
    expect(lu.ok ? 'admis' : lu.texte).toBe(poste);
    const lignes = [{ n: 1, ...objet }] as LigneChamp[]; // refusé ou non : la même ligne, pour l'atelier
    expect(jugerChamps(lignes, C).map((j) => j.etat)).toEqual(['applique']);
    const A = appliquerChamps(C, lignes);
    await lancer(b, [enLigne(lot(C, A, point(41, C), [], POSTE))]);
    const e = (x: Lignes) => point(1, x).empreinte;
    const W = b.W();
    expect(e(W) === e(A) ? 'ecrit' : e(W) === e(C) ? 'arret' : 'perd').toBe(atelier);
  });
});
