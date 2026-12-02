/**
 * Tests des signalements des visiteurs dans l'onglet À faire de `/bord`
 * (décision du 2026-12-02 : ils s'affichent là et se traitent par le site) :
 * la liste, son ordre et sa coupe, le titre de l'œuvre retrouvé par l'id de la
 * fiche (collection `recos`, simulée) et le lien vers sa fiche d'œuvre ou son
 * épisode, ce que la page ne dit jamais (nom, adresse du visiteur) et le texte
 * du visiteur échappé. Dossier jetable, données inventées.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const collections = vi.hoisted(() => ({ lues: [] as string[], recos: [] as unknown[], mentions: [] as unknown[], illisible: false }));
vi.mock('astro:content', () => ({
  getCollection: async (nom: string) => {
    collections.lues.push(nom);
    if (collections.illisible) throw new Error('illisible');
    return ({ recos: collections.recos, mentions: collections.mentions } as Record<string, unknown[]>)[nom] ?? [];
  },
}));

import { SIGNALEMENTS_LISTES, lireSignalementsEnAttente } from '../../src/lib/bord/lecture';
import { CLE, hrefs, poserLaCle, rendre, temoin, texte } from './_rendu';

poserLaCle();
beforeEach(() => Object.assign(collections, { lues: [], recos: [], mentions: [], illisible: false }));

const uuid = (n: number) => `0c1d2e3f-4a5b-4c6d-8e7f-${String(n).padStart(12, '0')}`;
const signalement = (n: number, modif: Record<string, unknown> = {}) => ({
  id: `rep-${uuid(n)}`, sourceId: 'un-bon-moment', recoId: 'ubm-0001', category: 'error', details: `Message ${n}.`,
  submitter: { name: 'Visiteur Exemple', email: 'visiteur@exemple.invalid', wantCredit: true },
  submittedAt: `2026-12-01T${String(n).padStart(2, '0')}:00:00.000Z`, status: 'pending', resolvedAt: null, resolvedBy: null, notes: null,
  ...modif,
});
const fichiers = (...signalements: Record<string, unknown>[]) =>
  Object.fromEntries(signalements.map((s) => [`tools/output/reports/un-bon-moment/${s.id}.json`, JSON.stringify(s)]));
/** La reco `ubm-0001` dans une entrée qui porte un AUTRE nom, et un piège : une entrée nommée comme l'id, d'un autre id (F30). */
const fiche = (entree: string, id: string, title: string, over: Record<string, unknown> = {}) =>
  ({ id: entree, data: { id, title, sourceId: { id: 'un-bon-moment' }, episodeGuid: 'g-ep-12', ...over } });
const poserLesFiches = (...mentions: unknown[]) => {
  collections.recos = [fiche('3401', 'ubm-0001', 'Le Vrai Titre'), fiche('ubm-0001', 'ubm-0002', 'Le Titre Piège')];
  collections.mentions = mentions;
};
const mention = (id: string, itemId: string, over: Record<string, unknown> = {}) =>
  ({ data: { id, itemId, status: 'validated', sourceRef: { sourceId: 'un-bon-moment' }, ...over } });
const afaire = (extra: Record<string, string>) => rendre(temoin(), 'a-faire', extra);
const formulaires = (html: string) => html.split('<form').slice(1).map((f) => f.split('</form>')[0]);
const champs = (formulaire: string) =>
  Object.fromEntries([...formulaire.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));

describe('À faire : les signalements des visiteurs', () => {
  it('liste catégorie, titre de l’œuvre (retrouvé par l’id de la fiche), lien vers sa fiche d’œuvre, date et message', async () => {
    poserLesFiches(mention('ubm-0001', 'karma'), mention('ubm-0002', 'autre'));
    const html = await afaire(fichiers(signalement(5)));
    const t = texte(html);
    expect(t).toContain('Erreur · Le Vrai Titre');
    expect(t).not.toContain('Le Titre Piège');
    expect(t).toContain('1/12 à 6 h 00'); // 5 h UTC, heure de Paris
    expect(t).toContain('Message 5.');
    expect(hrefs(html)).toContain('/un-bon-moment/oeuvre/karma');
    expect(hrefs(html)).not.toContain('/un-bon-moment/report/ubm-0001'); // jamais le formulaire de signalement
  });

  it('sans mention visible, le titre mène à la page de l’épisode', async () => {
    poserLesFiches(mention('ubm-0001', 'karma', { status: 'discarded' }));
    const html = await afaire(fichiers(signalement(5)));
    expect(hrefs(html)).toContain('/un-bon-moment/episode/g-ep-12');
    expect(hrefs(html)).not.toContain('/un-bon-moment/oeuvre/karma');
  });

  it('ne lit les fiches que pour l’onglet À faire, et seulement s’il y a un signalement à titrer', async () => {
    poserLesFiches();
    await rendre(temoin(), undefined, fichiers(signalement(5)));
    await rendre(temoin(), 'audience', fichiers(signalement(5)));
    await afaire({});
    expect(collections.lues).not.toContain('recos');
    await afaire(fichiers(signalement(5)));
    expect(collections.lues).toContain('recos');
  });

  it('du plus récent au plus ancien, sur toutes les sources', async () => {
    const autre = { ...signalement(9, { sourceId: 'autre-source' }) };
    const t = texte(await afaire({
      ...fichiers(signalement(3), signalement(7)), [`tools/output/reports/autre-source/${autre.id}.json`]: JSON.stringify(autre),
    }));
    expect(t.indexOf('Message 9.')).toBeGreaterThan(-1);
    expect(t.indexOf('Message 9.')).toBeLessThan(t.indexOf('Message 7.'));
    expect(t.indexOf('Message 7.')).toBeLessThan(t.indexOf('Message 3.'));
  });

  it('ne liste que ceux en attente', async () => {
    const t = texte(await afaire(fichiers(signalement(1), signalement(2, { status: 'resolved' }), signalement(3, { status: 'dismissed' }))));
    expect(t).toContain('Message 1.');
    expect(t).not.toContain('Message 2.');
    expect(t).not.toContain('Message 3.');
  });

  it('coupe la liste et dit combien il en reste, au singulier comme au pluriel (F23)', async () => {
    const douze = Array.from({ length: SIGNALEMENTS_LISTES + 2 }, (_, i) => signalement(i + 1));
    const t = texte(await afaire(fichiers(...douze)));
    expect(t.match(/Message \d+\./g)).toHaveLength(SIGNALEMENTS_LISTES);
    expect(t).toContain('+ 2 autres signalements en attente, non listés ici');
    expect(t).toContain('Message 12.');
    expect(t).not.toContain('Message 1.'); // le plus ancien est le premier coupé

    const onze = Array.from({ length: SIGNALEMENTS_LISTES + 1 }, (_, i) => signalement(i + 1));
    expect(texte(await afaire(fichiers(...onze)))).toContain('+ 1 autre signalement en attente, non listé ici');
  });

  it('un fichier illisible rend tout « inconnu », pas « aucun » ni une liste partielle (F22)', async () => {
    const t = texte(await afaire({ ...fichiers(signalement(1)), 'tools/output/reports/un-bon-moment/rep-casse.json': '{ cassé' }));
    expect(t).toMatch(/Signalements des visiteurs : inconnu/);
    expect(t).not.toContain('Message 1.');
    expect(t).not.toContain('aucun en attente');
  });

  it('une fiche absente de la collection : la page le dit, avec l’identifiant, sans lien ni « introuvable »', async () => {
    poserLesFiches();
    const html = await afaire(fichiers(signalement(1, { recoId: 'ubm-9999' })));
    expect(texte(html)).toContain('Erreur · ubm-9999');
    expect(texte(html)).toContain('titre inconnu : aucune fiche de cet identifiant');
    expect(hrefs(html).filter((h) => h.includes('ubm-9999'))).toEqual([]);
  });

  it('une collection qui ne se lit pas se dit « inconnu », pas « aucune fiche » (F22)', async () => {
    collections.illisible = true;
    const journal = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = texte(await afaire(fichiers(signalement(1))));
    journal.mockRestore();
    expect(t).toContain('inconnu : les fiches n’ont pas pu être lues');
    expect(t).not.toContain('aucune fiche');
    expect(t).toContain('Message 1.'); // le signalement reste listé, avec ses boutons
  });

  it('une catégorie ou une date illisible est dite, sans faire tomber la page', async () => {
    const t = texte(await afaire(fichiers(signalement(1, { category: '__proto__', submittedAt: 'pas une date' }))));
    expect(t).toContain('type inconnu');
    expect(t).toContain('date inconnue');
    expect(t).toContain('Message 1.');
  });

  it('ni le nom ni l’adresse du visiteur ne sont dans la page', async () => {
    poserLesFiches();
    const html = await afaire(fichiers(signalement(1)));
    expect(html).not.toContain('Visiteur Exemple');
    expect(html).not.toContain('visiteur@exemple.invalid');
  });

  it('le message du visiteur est du texte : une balise script est échappée', async () => {
    const html = await afaire(fichiers(signalement(1, { details: '<script>alert(1)</script><img src=x onerror=alert(2)>' })));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('chaque ligne a deux formulaires, « Traité » et « Écarté », avec la source et l’id', async () => {
    const html = await afaire(fichiers(signalement(4)));
    const sig = formulaires(html).filter((f) => /name="type" value="(traite|ecarte)"/.test(f));
    expect(sig).toHaveLength(2);
    expect(sig.map(champs)).toEqual([
      { cle: CLE, type: 'traite', source: 'un-bon-moment', id: `rep-${uuid(4)}`, onglet: 'a-faire' },
      { cle: CLE, type: 'ecarte', source: 'un-bon-moment', id: `rep-${uuid(4)}`, onglet: 'a-faire' },
    ]);
    expect(texte(html)).toContain('Traité');
    expect(texte(html)).toContain('Écarté');
  });

  it('sans signalement : « aucun en attente » et aucun formulaire de signalement', async () => {
    const html = await afaire({});
    expect(texte(html)).toContain('Signalements des visiteurs : aucun en attente');
    expect(html).not.toMatch(/value="(traite|ecarte)"/);
  });

  it('compte dans la pastille de la barre, comme les autres gestes', async () => {
    const pastille = (h: string) => /<span class="compte">([^<]*)<\/span>/.exec(h)?.[1];
    expect(pastille(await afaire({}))).toBe('5');
    expect(pastille(await afaire(fichiers(signalement(1), signalement(2))))).toBe('7');
  });
});

describe('lireSignalementsEnAttente : ce que la lecture rend', () => {
  let racine: string;
  beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-signalements-')); });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  it('ne copie ni le nom ni l’adresse du visiteur dans ce qu’elle rend', () => {
    const d = path.join(racine, 'tools', 'output', 'reports', 'un-bon-moment');
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, 'rep-x.json'), JSON.stringify(signalement(1)), 'utf8');
    const lu = lireSignalementsEnAttente(racine);
    expect(lu).toMatchObject({ etat: 'lu', attente: 1, reste: 0 });
    expect(JSON.stringify(lu)).not.toMatch(/Visiteur Exemple|exemple\.invalid|submitter/);
  });
});
