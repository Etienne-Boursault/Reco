/**
 * Le lot 6 (`src/lib/catalog/lotSurcharges.ts`) et son outil
 * (`scripts/lot-valeurs.ts --lot 6`) sur un petit corpus : l'union par
 * libellé écrite sur la fiche puis sur ses cartes publiques, une ligne
 * d'arbitrage par libellé, le classement de chaque surcharge d'après ce que
 * la carte affiche, les décisions (retirer, garder une adresse vue), les refus
 * (surcharge contredite, deux formes, décision sans surcharge ou périmée,
 * carte qui change sans décision), la lecture comme le modèle (R-V8), la
 * reco écartée laissée telle quelle et le rejeu. Le lot est passé : plus de cas
 * sur le vrai corpus (PR-SANS-DONNEES, 31/12/2026).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { serialiser } from '../../src/lib/catalog/lotControles.ts';
import { calculerLot6, lireDecisionsLot6, REGLES_LOT6 } from '../../src/lib/catalog/lotSurcharges.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import { enMemoire, nettoyer } from './lotFixture.ts';

const mention = (id: string, itemId: string, plus: Json = {}): Json => ({ id, status: 'validated', itemId, kind: 'reco', sourceRef: { episodeGuid: 'e1', sourceId: 's' }, ...plus });
const reco = (id: string, plus: Json): Json => ({ id, status: 'validated', sourceId: 's', episodeGuid: 'e1', kind: 'reco', title: 'Titre', types: ['artiste'], ...plus });
const lien = (label: string, url: string): Json => ({ label, url, kind: 'official', ethics: 'neutral' });
const ligne = (fichier: string, libelle: string, avant: string, apres: string, regle: string) => ({ fichier, champ: `linkOverrides[${JSON.stringify(libelle)}]`, avant, apres, regle });

const CHAINE = 'https://www.youtube.com/@chaine';
const VIDEO = 'https://www.youtube.com/watch?v=abc';

const FICHIERS: Record<string, Json> = {
  'episodes/s/e1.json': { guid: 'e1' },
  // Une surcharge qui remplace l'adresse de son lien, sur une carte sur deux : l'autre la reçoit et change à l'écran.
  'items/s/a.json': { id: 'a', title: 'Titre', types: ['artiste'] },
  'recos/s/1.json': reco('ubm-1', { links: [lien('YouTube', VIDEO)], linkOverrides: { YouTube: CHAINE } }),
  'recos/s/2.json': reco('ubm-2', { links: [lien('YouTube', VIDEO)] }),
  'mentions/s/ubm-1.json': mention('ubm-1', 'a'),
  'mentions/s/ubm-2.json': mention('ubm-2', 'a'),
  // Déjà sur la fiche, sans effet : aucun lien ne porte son libellé ; la carte qui ne l'a pas la reçoit, sans rien changer à l'écran.
  'items/s/b.json': { id: 'b', title: 'Titre', types: ['artiste'], linkOverrides: { YouTube: CHAINE } },
  'recos/s/3.json': reco('ubm-3', { links: [lien('YouTube — chaîne', CHAINE)], linkOverrides: { YouTube: CHAINE } }),
  'recos/s/4.json': reco('ubm-4', { links: [lien('YouTube — chaîne', CHAINE)] }),
  'mentions/s/ubm-3.json': mention('ubm-3', 'b'),
  'mentions/s/ubm-4.json': mention('ubm-4', 'b'),
  // Une reco écartée de la même œuvre, qui porte aussi « YouTube » : le lot ne la touche ni ne la classe, mais la liste si le libellé est retiré.
  'recos/s/5.json': reco('ubm-5', { status: 'discarded', links: [lien('YouTube — chaîne', CHAINE)], linkOverrides: { YouTube: CHAINE } }),
  'mentions/s/ubm-5.json': mention('ubm-5', 'b', { status: 'discarded' }),
};

const avec = (plus: Record<string, Json>) => ({ ...FICHIERS, ...plus });
/** Deux adresses de deux albums pour un même libellé : une surcharge contredite (C3). */
const CONTREDITE = avec({
  'items/s/c.json': { id: 'c', title: 'Titre', types: ['album'] },
  'recos/s/6.json': reco('ubm-6', { links: [lien('Deezer', 'https://www.deezer.com/album/1')], linkOverrides: { Deezer: 'https://www.deezer.com/album/1' } }),
  'recos/s/7.json': reco('ubm-7', { links: [lien('Deezer', 'https://www.deezer.com/album/2')], linkOverrides: { Deezer: 'https://www.deezer.com/album/2' } }),
  'mentions/s/ubm-6.json': mention('ubm-6', 'c'),
  'mentions/s/ubm-7.json': mention('ubm-7', 'c'),
});
/** Les adresses vues, par défaut celles du libellé dans `FICHIERS` et `CONTREDITE`. */
const VUES: Record<string, string[]> = { 'a YouTube': [CHAINE], 'b YouTube': [CHAINE], 'c Deezer': ['https://www.deezer.com/album/1', 'https://www.deezer.com/album/2'] };
const fichierDecisions = (entites: Json[]) => ({ lot: 6, decidePar: 'editeur', le: '2026-11-09', entites: entites.map((e) => ('adresses' in e ? e : { ...e, adresses: VUES[`${e.oeuvre} ${e.libelle}`] ?? ['https://x.fr/'] })) });
const decisions = (entites: Json[]) => lireDecisionsLot6(JSON.stringify(fichierDecisions(entites)));

describe('lireDecisionsLot6', () => {
  it('lit « retirer » ou une adresse vue, par œuvre et par libellé, et les décisions générales de l’en-tête', () => {
    const l = lireDecisionsLot6(JSON.stringify({ ...fichierDecisions([{ oeuvre: 'a', libelle: 'YouTube', decision: 'retirer' }, { oeuvre: 'c', libelle: 'Deezer', decision: 'https://www.deezer.com/album/1' }]), decisions: ['LOT6 A (9/11)'] }));
    expect(l.problemes).toEqual([]);
    expect(l.le).toBe('2026-11-09');
    expect(l.references).toEqual(['LOT6 A (9/11)']);
    expect(Object.fromEntries([...l.decisions].map(([o, m]) => [o, Object.fromEntries(m)]))).toEqual({
      a: { YouTube: { retirer: true, vues: [CHAINE] } }, c: { Deezer: { adresse: 'https://www.deezer.com/album/1', vues: VUES['c Deezer'] } },
    });
  });

  it('accepte une valeur vue qui n’est pas une adresse (le schéma de la fiche le permet), pour la retirer', () => {
    expect(decisions([{ oeuvre: 'a', libelle: 'Site', adresses: ['cur8.fr'], decision: 'retirer' }]).problemes).toEqual([]);
  });

  it('rend les problèmes de forme, et aucune décision quand l’en-tête est faux', () => {
    expect(lireDecisionsLot6('{').problemes).toEqual(['fichier de décisions illisible : JSON invalide']);
    expect(lireDecisionsLot6('[]').problemes).toEqual(['fichier de décisions : un objet est attendu']);
    expect(lireDecisionsLot6(JSON.stringify({ lot: 5 })).problemes).toEqual([
      'fichier de décisions du lot 5 : le lot 6 est attendu', 'decidePar manque : le rôle qui décide (02 § 3.3)',
      'le manque ou n’est pas une date : la date de la décision, AAAA-MM-JJ', 'entites manque : une liste est attendue',
    ]);
    const faux = lireDecisionsLot6(JSON.stringify({ ...fichierDecisions([{ oeuvre: 'a', libelle: 'YouTube', decision: 'retirer' }]), decidePar: '' }));
    expect(faux.decisions.size).toBe(0);
    expect(faux.le).toBeUndefined();
    expect(decisions([
      { oeuvre: 'a' }, { oeuvre: 'a', libelle: 'X', decision: 'garder' }, { oeuvre: 'a', libelle: 'Y', decision: 'retirer' }, { oeuvre: 'a', libelle: 'Y', decision: 'retirer' },
      { oeuvre: 'a', libelle: 'Z', adresses: [], decision: 'retirer' }, { oeuvre: 'c', libelle: 'Deezer', decision: 'https://www.deezer.com/album/3' },
    ]).problemes).toEqual([
      'entrée 0 : oeuvre et libelle sont attendus', 'entrée 1 (a « X ») : decision vaut « retirer » ou une adresse http(s)', 'en double : a « Y »',
      'entrée 4 (a « Z ») : adresses manque, les valeurs que l’éditeur a vues sous ce libellé',
      'entrée 5 (c « Deezer ») : l’adresse décidée n’est pas l’une des adresses vues',
    ]);
  });
});

describe('calculerLot6', () => {
  it('écrit l’union sur la fiche, puis sur chaque carte publique qui en diffère, une ligne par libellé, et pas sur la reco écartée', () => {
    const lot = calculerLot6(enMemoire(FICHIERS));
    expect(lot.changements).toEqual([
      ligne('items/s/a.json', 'YouTube', '(absent)', CHAINE, REGLES_LOT6.union),
      ligne('recos/s/2.json', 'YouTube', '(absent)', CHAINE, REGLES_LOT6.miroir),
      ligne('recos/s/4.json', 'YouTube', '(absent)', CHAINE, REGLES_LOT6.miroir),
    ]);
    expect(lot.ecrits).toEqual({ fiches: ['a'], cartes: ['ubm-2', 'ubm-4'] });
    expect([...lot.apres.keys()]).not.toContain('recos/s/5.json');
    expect(lot.enAttente).toEqual([]);
    expect(lot.formes).toEqual([]);
    expect(lot.copiesRestantes).toEqual([]);
  });

  it('classe les surcharges des seules cartes publiques d’après ce qu’elles affichent, et liste la carte qui change sans décision', () => {
    const lot = calculerLot6(enMemoire(FICHIERS));
    expect(lot.classement.map((c) => `${c.carte} ${c.effet}`)).toEqual(['ubm-1 remplace', 'ubm-2 remplace', 'ubm-3 sans-effet', 'ubm-4 sans-effet']);
    expect(lot.effets).toEqual({ remplace: 2, 'sans-effet': 2 });
    expect(lot.cartesAffichees).toEqual([{ carte: 'ubm-2', avant: [`YouTube ${VIDEO}`], apres: [`YouTube ${CHAINE}`], decidee: false }]);
  });

  it('classe « vise sans changer » une surcharge masquée par le dédoublonnage par libellé de la carte', () => {
    const lot = calculerLot6(enMemoire(avec({
      'items/s/d.json': { id: 'd', title: 'Titre', types: ['artiste'] },
      'recos/s/8.json': reco('ubm-8', { links: [lien('YouTube — chaîne', CHAINE), lien('YouTube — chaîne', 'https://www.youtube.com/@autre')], linkOverrides: { 'YouTube — chaîne': CHAINE } }),
      'mentions/s/ubm-8.json': mention('ubm-8', 'd'),
    })));
    expect(lot.classement.find((c) => c.carte === 'ubm-8')?.effet).toBe('vise-sans-changer');
  });

  it('lit les surcharges comme le modèle : une valeur vide n’en est pas une (R-V8), une valeur non textuelle reste dans le fichier', () => {
    const fichiers = avec({
      'items/s/e.json': { id: 'e', title: 'Titre', types: ['album'], linkOverrides: { Deezer: '', Fnac: null } },
      'recos/s/9.json': reco('ubm-9', { links: [lien('Deezer', 'https://www.deezer.com/album/1')], linkOverrides: { Deezer: 'https://www.deezer.com/album/1' } }),
      'mentions/s/ubm-9.json': mention('ubm-9', 'e'),
    });
    const lot = calculerLot6(enMemoire(fichiers));
    expect(lot.enAttente).toEqual([]);
    // La valeur vide que l'union remplace est montrée telle qu'elle était, `""`.
    expect(lot.changements.filter((c) => c.fichier === 'items/s/e.json')).toEqual([ligne('items/s/e.json', 'Deezer', '""', 'https://www.deezer.com/album/1', REGLES_LOT6.union)]);
    expect(lot.apres.get('items/s/e.json')?.linkOverrides).toEqual({ Fnac: null, Deezer: 'https://www.deezer.com/album/1' });
    expect(normaliser(enMemoire(fichiers)).ecarts.find((e) => e.entite === 'e' && e.champ === 'linkOverrides')?.classe).toBe('C2');
  });

  it('garde « __proto__ » et « constructor » comme des libellés ordinaires, valeur d’avant comprise', () => {
    const proto = JSON.parse('{"__proto__": "https://x.fr/p", "constructor": "https://x.fr/c"}') as Json;
    const lot = calculerLot6(enMemoire(avec({
      'items/s/f.json': { id: 'f', title: 'Titre', types: ['artiste'], linkOverrides: proto },
      'recos/s/10.json': reco('ubm-10', {}),
      'mentions/s/ubm-10.json': mention('ubm-10', 'f'),
    })));
    expect(Object.hasOwn(lot.apres.get('recos/s/10.json')?.linkOverrides as object, '__proto__')).toBe(true);
    expect(lot.changements.filter((c) => c.fichier === 'recos/s/10.json')).toEqual([
      ligne('recos/s/10.json', '__proto__', '(absent)', 'https://x.fr/p', REGLES_LOT6.miroir),
      ligne('recos/s/10.json', 'constructor', '(absent)', 'https://x.fr/c', REGLES_LOT6.miroir),
    ]);
  });

  it('montre la valeur brute d’une entrée non textuelle que l’union remplace sous le même libellé', () => {
    const lot = calculerLot6(enMemoire(avec({
      'items/s/g.json': { id: 'g', title: 'Titre', types: ['artiste'], linkOverrides: { YouTube: 42 } },
      'recos/s/11.json': reco('ubm-11', { linkOverrides: { YouTube: CHAINE } }),
      'mentions/s/ubm-11.json': mention('ubm-11', 'g'),
    })));
    expect(lot.changements.filter((c) => c.fichier === 'items/s/g.json')).toEqual([ligne('items/s/g.json', 'YouTube', '42', CHAINE, REGLES_LOT6.union)]);
    expect(lot.apres.get('items/s/g.json')?.linkOverrides).toEqual({ YouTube: CHAINE });
  });

  it('retire, avec sa ligne, une valeur vide voisine d’une surcharge réécrite (R-V8), et un champ vide sur une œuvre sans autre surcharge (R-V4)', () => {
    const lot = calculerLot6(enMemoire(avec({
      'recos/s/2.json': reco('ubm-2', { links: [lien('YouTube', VIDEO)], linkOverrides: { Site: '' } }),
      'items/s/k.json': { id: 'k', title: 'Titre', types: ['artiste'], linkOverrides: {} },
      'recos/s/15.json': reco('ubm-15', { linkOverrides: { X: '' } }),
      'mentions/s/ubm-15.json': mention('ubm-15', 'k'),
    })));
    expect(lot.changements.filter((c) => c.fichier === 'recos/s/2.json').map((c) => `${c.champ} ${c.avant} → ${c.apres} | ${c.regle}`)).toEqual([
      'linkOverrides["Site"] "" → (absent) | ' + REGLES_LOT6.vide, `linkOverrides["YouTube"] (absent) → ${CHAINE} | ${REGLES_LOT6.miroir}`,
    ]);
    expect(lot.changements.filter((c) => /items\/s\/k|15\.json/.test(c.fichier)).map((c) => `${c.fichier} ${c.champ}`)).toEqual([
      'items/s/k.json linkOverrides', 'recos/s/15.json linkOverrides["X"]',
    ]);
    expect(lot.apres.get('items/s/k.json')).not.toHaveProperty('linkOverrides');
    expect(lot.apres.get('recos/s/15.json')).not.toHaveProperty('linkOverrides');
  });

  it('retire un champ de surcharges resté vide une fois le libellé retiré (R-V4)', () => {
    const lot = calculerLot6(enMemoire(avec({
      'recos/s/12.json': reco('ubm-12', { linkOverrides: {} }),
      'mentions/s/ubm-12.json': mention('ubm-12', 'b'),
    })), decisions([{ oeuvre: 'b', libelle: 'YouTube', decision: 'retirer' }]));
    expect(lot.changements.filter((c) => c.fichier === 'recos/s/12.json')).toEqual([{ fichier: 'recos/s/12.json', champ: 'linkOverrides', avant: '{}', apres: '(absent)', regle: REGLES_LOT6.vide }]);
    expect(lot.apres.get('recos/s/12.json')).not.toHaveProperty('linkOverrides');
  });

  it('classe une surcharge d’après ce qu’elle seule change, une entrée non textuelle voisine gardée', () => {
    const lot = calculerLot6(enMemoire(avec({
      'items/s/h.json': { id: 'h', title: 'Titre', types: ['artiste'] },
      'recos/s/13.json': reco('ubm-13', { links: [lien('Bandcamp', 'https://x.bandcamp.com/')], linkOverrides: { Bandcamp: 42, Deezer: 'https://www.deezer.com/album/1' } }),
      'mentions/s/ubm-13.json': mention('ubm-13', 'h'),
    })));
    expect(lot.classement.find((c) => c.carte === 'ubm-13')?.effet).toBe('sans-effet');
  });

  it('retire un libellé de la fiche et de toutes ses cartes publiques sur décision, et liste la reco écartée qui le garde', () => {
    const lot = calculerLot6(enMemoire(FICHIERS), decisions([{ oeuvre: 'b', libelle: 'YouTube', decision: 'retirer' }]));
    const b = lot.changements.filter((c) => ['items/s/b.json', 'recos/s/3.json', 'recos/s/4.json'].includes(c.fichier));
    expect(b).toEqual([ligne('items/s/b.json', 'YouTube', CHAINE, '(absent)', REGLES_LOT6.retrait), ligne('recos/s/3.json', 'YouTube', CHAINE, '(absent)', REGLES_LOT6.retrait)]);
    expect(lot.apres.get('items/s/b.json')).not.toHaveProperty('linkOverrides');
    expect(lot.copiesRestantes).toEqual([{ carte: 'ubm-5', statut: 'discarded', libelle: 'YouTube', valeur: CHAINE, motif: 'libellé retiré' }]);
    expect(lot.cartesAffichees.map((c) => c.carte)).toEqual(['ubm-2']);
  });

  it('une adresse décidée couvre la carte qui change, et tranche une surcharge contredite ; une œuvre bloquée est classée quand même', () => {
    const a = calculerLot6(enMemoire(FICHIERS), decisions([{ oeuvre: 'a', libelle: 'YouTube', decision: CHAINE }]));
    expect(a.cartesAffichees).toEqual([{ carte: 'ubm-2', avant: [`YouTube ${VIDEO}`], apres: [`YouTube ${CHAINE}`], decidee: true }]);
    expect(a.changements.find((c) => c.fichier === 'recos/s/2.json')?.regle).toBe(REGLES_LOT6.adresse);
    const sans = calculerLot6(enMemoire(CONTREDITE));
    expect(sans.enAttente).toEqual([{ oeuvre: 'c', libelle: 'Deezer', adresses: ['https://www.deezer.com/album/1', 'https://www.deezer.com/album/2'] }]);
    expect(sans.changements.some((x) => /\/[67]\.json$|items\/s\/c\.json/.test(x.fichier))).toBe(false);
    expect(sans.classement.filter((c) => c.oeuvre === 'c').map((c) => c.carte)).toEqual(['ubm-6', 'ubm-7']);
    const tranchee = calculerLot6(enMemoire(CONTREDITE), decisions([{ oeuvre: 'c', libelle: 'Deezer', decision: 'https://www.deezer.com/album/1' }]));
    expect(tranchee.enAttente).toEqual([]);
    expect(tranchee.cartesAffichees.find((x) => x.carte === 'ubm-7')?.decidee).toBe(true);
  });

  it('une décision ne couvre que son libellé : une carte qui change par un autre libellé reste refusée, et chaque ligne garde sa règle', () => {
    const lot = calculerLot6(enMemoire(avec({
      'recos/s/1.json': reco('ubm-1', { links: [lien('YouTube', VIDEO)], linkOverrides: { YouTube: CHAINE, Deezer: 'https://www.deezer.com/album/9' } }),
    })), decisions([{ oeuvre: 'a', libelle: 'Deezer', adresses: ['https://www.deezer.com/album/9'], decision: 'retirer' }]));
    expect(lot.cartesAffichees.find((c) => c.carte === 'ubm-2')?.decidee).toBe(false);
    expect(lot.changements.filter((c) => c.fichier === 'recos/s/1.json')).toEqual([ligne('recos/s/1.json', 'Deezer', 'https://www.deezer.com/album/9', '(absent)', REGLES_LOT6.retrait)]);
    expect(lot.changements.find((c) => c.fichier === 'items/s/a.json')?.regle).toBe(REGLES_LOT6.union);
  });

  it('renvoie au lot 1 deux formes d’une même adresse, et liste une décision sans surcharge ou sur une œuvre inconnue', () => {
    const lot = calculerLot6(enMemoire(avec({
      'items/s/e.json': { id: 'e', title: 'Titre', types: ['artiste'], linkOverrides: { Deezer: 'https://www.deezer.com/fr/artist/1' } },
      'recos/s/9.json': reco('ubm-9', { linkOverrides: { Deezer: 'https://www.deezer.com/artist/1' } }),
      'mentions/s/ubm-9.json': mention('ubm-9', 'e'),
    })), decisions([{ oeuvre: 'a', libelle: 'Spotify', decision: 'https://x.fr/' }, { oeuvre: 'zz', libelle: 'YouTube', decision: 'retirer' }]));
    expect(lot.formes).toEqual([{ oeuvre: 'e', libelle: 'Deezer', adresses: ['https://www.deezer.com/fr/artist/1', 'https://www.deezer.com/artist/1'] }]);
    expect(lot.decisionsSansSurcharge).toEqual(['zz : œuvre inconnue', 'a « Spotify »']);
  });

  it('suspend une décision qui trouve une adresse que l’éditeur n’avait pas vue, et rejoue un retrait déjà appliqué sans refus', () => {
    const perimee = calculerLot6(enMemoire(FICHIERS), decisions([{ oeuvre: 'b', libelle: 'YouTube', adresses: ['https://www.youtube.com/@autre'], decision: 'retirer' }]));
    expect(perimee.perimees).toEqual([{ oeuvre: 'b', libelle: 'YouTube', vues: ['https://www.youtube.com/@autre'], adresses: [CHAINE] }]);
    expect(perimee.changements.some((c) => c.fichier === 'items/s/b.json')).toBe(false);
    const avant = enMemoire(FICHIERS);
    const d = decisions([{ oeuvre: 'b', libelle: 'YouTube', decision: 'retirer' }]);
    const lot = calculerLot6(avant, d);
    const remplacer = (es: typeof avant.recos) => es.map((e) => (lot.apres.has(e.chemin) ? { ...e, donnees: lot.apres.get(e.chemin) } : e));
    const rejeu = calculerLot6({ ...avant, recos: remplacer(avant.recos), items: remplacer(avant.items) }, d);
    expect(rejeu.changements).toEqual([]);
    expect(rejeu.dejaAppliquees).toEqual(['b « YouTube »']);
    expect(rejeu.decisionsSansSurcharge).toEqual([]);
  });

  it('liste les recos non publiques qui gardent un libellé décidé, même une fois les cartes publiques propres, et pour une adresse décidée', () => {
    const propres = avec({
      'items/s/b.json': { id: 'b', title: 'Titre', types: ['artiste'] },
      'recos/s/3.json': reco('ubm-3', { links: [lien('YouTube — chaîne', CHAINE)] }),
    });
    const deja = calculerLot6(enMemoire(propres), decisions([{ oeuvre: 'b', libelle: 'YouTube', decision: 'retirer' }]));
    expect(deja.dejaAppliquees).toEqual(['b « YouTube »']);
    expect(deja.copiesRestantes).toEqual([{ carte: 'ubm-5', statut: 'discarded', libelle: 'YouTube', valeur: CHAINE, motif: 'libellé retiré' }]);
    const brouillon = { ...CONTREDITE, 'recos/s/14.json': reco('ubm-14', { status: 'draft', linkOverrides: { Deezer: 'https://www.deezer.com/album/2' } }), 'mentions/s/ubm-14.json': mention('ubm-14', 'c', { status: 'draft' }) };
    const adresse = calculerLot6(enMemoire(brouillon), decisions([{ oeuvre: 'c', libelle: 'Deezer', decision: 'https://www.deezer.com/album/1' }]));
    expect(adresse.copiesRestantes).toEqual([{ carte: 'ubm-14', statut: 'draft', libelle: 'Deezer', valeur: 'https://www.deezer.com/album/2', motif: 'autre adresse que celle décidée' }]);
    // Une forme équivalente de l'adresse décidée n'est pas une autre adresse ; une œuvre bloquée liste aussi ses copies.
    const equivalente = { ...brouillon, 'recos/s/14.json': reco('ubm-14', { status: 'draft', linkOverrides: { Deezer: 'https://www.deezer.com/fr/album/1' } }) };
    expect(calculerLot6(enMemoire(equivalente), decisions([{ oeuvre: 'c', libelle: 'Deezer', decision: 'https://www.deezer.com/album/1' }])).copiesRestantes).toEqual([]);
    const bloquee = calculerLot6(enMemoire(brouillon), decisions([{ oeuvre: 'c', libelle: 'Deezer', adresses: ['https://www.deezer.com/album/1'], decision: 'retirer' }]));
    expect(bloquee.perimees.map((p) => p.oeuvre)).toEqual(['c']);
    expect(bloquee.copiesRestantes.map((c) => c.carte)).toEqual(['ubm-14']);
  });

  it('ne trouve plus rien à écrire une fois le lot appliqué', () => {
    const avant = enMemoire(FICHIERS);
    const lot = calculerLot6(avant);
    const remplacer = (es: typeof avant.recos) => es.map((e) => (lot.apres.has(e.chemin) ? { ...e, donnees: lot.apres.get(e.chemin) } : e));
    expect(calculerLot6({ ...avant, recos: remplacer(avant.recos), items: remplacer(avant.items) }).changements).toEqual([]);
  });
});

// --- L'outil ---------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

function surDisque(fichiers: Record<string, Json>, entites: Json[] = []): { contenu: string; sortie: string; fichier: string } {
  const racine = mkdtempSync(join(tmpdir(), 'reco-lot6-'));
  racines.push(racine);
  for (const [chemin, d] of Object.entries(fichiers)) {
    const p = join(racine, 'content', chemin);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, serialiser(d, { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  }
  const fichier = join(racine, 'decisions.json');
  writeFileSync(fichier, JSON.stringify({ ...fichierDecisions(entites), decidePar: 'relecteur' }));
  return { contenu: join(racine, 'content'), sortie: join(racine, 'sortie'), fichier };
}
const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '6', '--sortie', sortie, ...args], { encoding: 'utf8' });

describe('scripts/lot-valeurs.ts --lot 6', () => {
  it('exige --decisions pour --apply ; refuse une carte qui changerait sans décision ; avec la décision, applique dans le format de chaque fichier, et le rejeu ne trouve plus rien', () => {
    const { contenu, sortie, fichier } = surDisque(FICHIERS, [{ oeuvre: 'a', libelle: 'YouTube', decision: CHAINE }]);
    const avant = readFileSync(join(contenu, 'recos/s/2.json'), 'utf8');
    const sim = lancer(contenu, sortie);
    expect(sim.status, sim.stderr).toBe(0);
    // Sans fichier de décisions accepté, l'en-tête ne prête ni rôle ni date à une simulation.
    const entete = JSON.parse(readFileSync(join(sortie, 'lot6-arbitrage.json'), 'utf8'));
    expect(entete).not.toHaveProperty('le');
    expect(entete).not.toHaveProperty('decidePar');
    expect(entete.simulation).toMatch(/^sans fichier de décisions accepté/);
    expect(sim.stdout).toContain('Lot 6 (simulation) : 3 changement(s) dans 3 fichier(s) (1 fiche(s), 2 carte(s))');
    expect(sim.stdout).toContain('Cartes dont les liens affichés changent : 1');
    expect(lancer(contenu, sortie, '--apply').status).toBe(2);
    const vide = join(sortie, '..', 'vide.json');
    writeFileSync(vide, JSON.stringify(fichierDecisions([])));
    const refuse = lancer(contenu, sortie, '--apply', '--decisions', vide);
    expect(refuse.status).toBe(1);
    expect(refuse.stderr).toContain('carte dont les liens affichés changeraient sans décision : ubm-2');
    expect(readFileSync(join(contenu, 'recos/s/2.json'), 'utf8')).toBe(avant);
    const app = lancer(contenu, sortie, '--apply', '--decisions', fichier);
    expect(app.status, app.stderr).toBe(0);
    expect(app.stdout).toContain('relus différents : 0 ; attributs perdus : 0 ; rejeu : 0 changement(s)');
    expect(app.stdout).toContain('0 perdu(s)');
    const ecrit = readFileSync(join(contenu, 'recos/s/2.json'), 'utf8');
    expect(ecrit).toContain('\r\n');
    expect(JSON.parse(ecrit).linkOverrides).toEqual({ YouTube: CHAINE });
    const arbitrage = JSON.parse(readFileSync(join(sortie, 'lot6-arbitrage.json'), 'utf8'));
    expect(arbitrage.changements).toHaveLength(3);
    expect(arbitrage.decisions).toContain('decisions.json');
    expect(arbitrage.le).toBe('2026-11-09');
    expect(arbitrage.decidePar).toBe('relecteur');
    expect(JSON.parse(readFileSync(join(sortie, 'lot6-rapport.json'), 'utf8')).ecriture.attributsPerdus).toBe(0);
    expect(existsSync(join(sortie, 'lot6-decisions.json'))).toBe(true);
  });

  it('refuse --apply tant qu’une surcharge est contredite, ne recopie pas un fichier refusé, lit un dossier sans s’arrêter, et refuse --decisions au lot 3', () => {
    const { contenu, sortie, fichier } = surDisque(CONTREDITE);
    const r = lancer(contenu, sortie, '--apply', '--decisions', fichier);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('surcharge contredite, sans décision : c « Deezer »');
    writeFileSync(fichier, JSON.stringify({ lot: 5 }));
    // En simulation, les refus vont dans le rapport, comme aux autres lots ; le fichier refusé n'est pas recopié.
    expect(lancer(contenu, sortie, '--decisions', fichier).status).toBe(0);
    expect(JSON.parse(readFileSync(join(sortie, 'lot6-rapport.json'), 'utf8')).refus).toContain('fichier de décisions du lot 5 : le lot 6 est attendu');
    expect(existsSync(join(sortie, 'lot6-decisions.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(sortie, 'lot6-arbitrage.json'), 'utf8')).decisions).not.toContain('decisions.json');
    expect(lancer(contenu, sortie, '--decisions', contenu).status).toBe(0);
    expect(JSON.parse(readFileSync(join(sortie, 'lot6-rapport.json'), 'utf8')).refus[0]).toMatch(/^fichier de décisions illisible : /);
    expect(spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '3', '--sortie', sortie, '--decisions', fichier], { encoding: 'utf8' }).status).toBe(2);
  });
});
