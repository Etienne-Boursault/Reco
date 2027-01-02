/**
 * `corriger` de bout en bout, contre le vrai site de test et sa base (plan PR-07c § 6.2, tranche 12a, 24/11/2026) : la
 * correction appliquée puis récupérée par l'atelier avec son approbation (`methode: "poste"`), deux appareils sur le même
 * champ (conflit, rien d'envoyé) ou sur deux champs (nouvelle approbation, les deux gardés), une clé hors de la liste
 * (401), le lien retiré par le poste puis par l'atelier (DV-07v-5 B), et le test « Outil du poste » de `05` § 4. Les
 * attendus sont écrits à la main (F6) ; les horloges sont celles du site (F15). Sauté sans base de test.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { lireApprobations } from '../../src/publieur/registres.ts';
import { L } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { lignes } from '../catalog/lignesFixture.ts';
import { ouvrirSite } from '../publieur/siteDeTest.ts';
import type { SiteDeTest } from '../publieur/siteDeTest.ts';
import { appareil, atelier, avantLeLot, CLES, envoisAuSite, oeuvreServie, recupererSur, registre } from './aidesBout.ts';
import { lancer } from './aidesPoste.ts';

const TITRE = { table: 'oeuvres', id: 'a', champ: 'title', avant: 'Œuvre a', apres: 'Titre du poste' };
const FIN = 'L’atelier la récupérera à sa prochaine vérification.';
const decisions = (d: string): string[] => lireApprobations(d).map((a) => a.decision);

describe.runIf(BASE)('corriger contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let debut = 0;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt, CLES);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await site.reinitialiser();
    debut = site.journal.length;
  });

  it('une correction du poste est publiée au n° 42, puis récupérée par l’atelier avec son approbation, de méthode « poste »', async () => {
    const b = atelier(site);
    const r = await lancer(appareil(site), [TITRE]);
    expect([r.code, r.lignes.at(-1), site.servi()?.numero, oeuvreServie(site, 'a')?.title]).toEqual([0, FIN, 42, 'Titre du poste']);
    const W = structuredClone(L(0));
    const fin = await recupererSur(b, W);
    expect([fin.fait, fin.issue, registre(b)], fin.texte).toEqual([true, 'conclu', ['41 applique', '42 applique importee']]);
    expect(lireApprobations(b.dossier).map((a) => [a.decision, a.methode])).toEqual([['importee', 'poste']]);
    expect(W.oeuvres.find((o) => o.id === 'a')?.title).toBe('Titre du poste');
  });

  it('deux appareils, même champ : le second prend un 409, rejuge contre le n° 42 : conflit, rien de plus n’est envoyé', async () => {
    const a = appareil(site);
    const b = appareil(site);
    let ra: Awaited<ReturnType<typeof lancer>> | undefined;
    avantLeLot(b, async () => { ra = await lancer(a, [TITRE]); });
    const r = await lancer(b, [{ ...TITRE, apres: 'Titre de B' }]);
    expect([ra?.code, r.code, r.questions.length]).toEqual([0, 2, 1]);
    expect(r.lignes.at(-1)).toBe('ligne 1 : oeuvres a, title : en ligne « Titre du poste », ton fichier attendait « Œuvre a » pour écrire « Titre de B » : rien n’est envoyé');
    expect([site.servi()?.numero, oeuvreServie(site, 'a')?.title, envoisAuSite(site, debut).length, decisions(b.d)]).toEqual([42, 'Titre du poste', 2, ['approuvee', 'utilisee']]);
  });

  it('deux appareils, même champ, le premier publie avant que le second scelle : rejugé, conflit, rien de scellé ni d’envoyé', async () => {
    const a = appareil(site);
    const b = appareil(site);
    let ra: Awaited<ReturnType<typeof lancer>> | undefined;
    const r = await lancer(b, [{ ...TITRE, apres: 'Titre de B' }], { aPublier: async () => { ra ??= await lancer(a, [TITRE]); } });
    expect([ra?.code, r.code, r.questions.length]).toEqual([0, 2, 1]);
    expect(r.lignes.at(-1)).toBe('ligne 1 : oeuvres a, title : en ligne « Titre du poste », ton fichier attendait « Œuvre a » pour écrire « Titre de B » : rien n’est envoyé');
    expect([site.servi()?.numero, envoisAuSite(site, debut).length, decisions(b.d)]).toEqual([42, 1, []]);
  });

  it('deux appareils, champs différents : le 409, puis le lot recalculé sur le n° 42, approuvé à neuf, publié au n° 43 avec les deux changements', async () => {
    const a = appareil(site);
    const b = appareil(site);
    let ra: Awaited<ReturnType<typeof lancer>> | undefined;
    avantLeLot(b, async () => { ra = await lancer(a, [TITRE]); });
    const r = await lancer(b, [{ table: 'oeuvres', id: 'a', champ: 'year', avant: null, apres: 1999 }]);
    expect([ra?.code, r.code, r.questions.length, r.lignes.at(-1)]).toEqual([0, 0, 2, FIN]);
    const servie = oeuvreServie(site, 'a');
    expect([site.servi()?.numero, servie?.title, servie?.year]).toEqual([43, 'Titre du poste', 1999]);
    const [premiere, seconde] = lireApprobations(b.d).filter((x) => x.decision === 'approuvee').map((x) => x.approbationId);
    expect([premiere === seconde, decisions(b.d)]).toEqual([false, ['approuvee', 'utilisee', 'approuvee', 'utilisee']]);
  });

  it('une clé absente de la liste du site : refusée (401), rien n’est envoyé', async () => {
    const r = await lancer(appareil(site, { horsListe: true }), [TITRE]);
    expect([r.code, envoisAuSite(site, debut), site.servi()?.numero], r.texte).toEqual([1, [], 41]);
    expect(r.lignes.at(-1)).toMatch(/^Le site n’a pas donné son état : cette clé n’est plus dans la liste du site /);
  });

  it('DV-07v-5 B : un diffuseur retiré par le poste disparaît des données de travail à la récupération', async () => {
    const diffuseur = (rang: number) => {
      const url = `https://exemple.fr/d${rang}`;
      return { id: cleLien({ oeuvreId: 'a', liste: 'diffuseur', url }), oeuvreId: 'a', liste: 'diffuseur', rang, url, name: `D${rang}` };
    };
    // Quatre diffuseurs : retirer le dernier ne passe pas 25 % des liens (VAGUE, PR03-D22), ni ne déplace de rang.
    const D = diffuseur(3);
    const AVEC: Lignes = lignes({ liens: [...L(0).liens, diffuseur(0), diffuseur(1), diffuseur(2), D] });
    await site.reinitialiser(AVEC, 41);
    const b = atelier(site, AVEC);
    const { rang: _rang, ...avant } = D;
    const r = await lancer(appareil(site), [{ table: 'liens', id: D.id, avant, apres: null }]);
    expect([r.code, site.servi()?.lignes.liens.some((l) => l.id === D.id)], r.texte).toEqual([0, false]);
    const W = structuredClone(AVEC);
    const fin = await recupererSur(b, W);
    expect([fin.issue, registre(b)], fin.texte).toEqual(['conclu', ['41 applique', '42 applique importee']]);
    expect([W.liens.some((l) => l.id === D.id), W.liens.length]).toEqual([false, 5]);
  });

  describe('le test « Outil du poste » de 05 § 4', () => {
    /** Rien de scellé : aucune approbation au registre du poste, aucun envoi reçu, le site au n° 41. */
    const rienDeScelle = (d: string) => expect([decisions(d), envoisAuSite(site, debut), site.servi()?.numero]).toEqual([[], [], 41]);

    it('une création d’œuvre : refusée (2), rien de scellé', async () => {
      const p = appareil(site);
      const r = await lancer(p, [{ table: 'oeuvres', id: 'zz', champ: 'title', avant: null, apres: 'Une œuvre neuve' }]);
      expect(r.code, r.texte).toBe(2);
      rienDeScelle(p.d);
    });

    it('une redirection demandée : refusée (2), rien de scellé', async () => {
      const p = appareil(site);
      const r = await lancer(p, [{ table: 'redirections', id: 'vieille', champ: 'vers', avant: 'a', apres: 'b' }]);
      expect(r.code, r.texte).toBe(2);
      rienDeScelle(p.d);
    });

    it('une phrase secrète fausse, à la première saisie comme à la seconde : CleRefusee, rien de scellé', async () => {
      const p = appareil(site);
      await expect(lancer(p, [TITRE], {}, 'une phrase fausse du test')).rejects.toThrow(CleRefusee);
      await expect(lancer(p, [TITRE], { phrase2: 'une phrase fausse du test' })).rejects.toThrow(CleRefusee);
      rienDeScelle(p.d);
    });
  });
});
