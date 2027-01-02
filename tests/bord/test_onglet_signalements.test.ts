/**
 * Tests des signalements des visiteurs dans l'onglet « À faire » de `/bord` (décision du 2026-12-02 : ils
 * s'affichent là et se traitent par le site) : la liste, son ordre et sa coupe, le titre de l'œuvre et le lien vers
 * sa page, ce que la page ne dit jamais (nom, adresse du visiteur) et le texte du visiteur échappé. Dossier
 * jetable, données inventées.
 *
 * BV-3, T8, BORD B V2, Q8 A (2026-12-07) : la V2 ne lit pas le corpus. Le titre et la page viennent de
 * `titres.recos` du résumé (`lesFiches`) ; une reco signalée depuis le dernier résumé dit « titre pas encore reçu »,
 * jamais un titre inventé. Les formulaires sont rejoués contre le vrai `creerAction`, pour que les champs lus
 * soient ceux que le composant écrit.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
import { SIGNALEMENTS_LISTES } from '../../src/lib/bord/resume';
import { HOTE, appeler, journalMuet, racineTemporaire } from '../server/_bord_aide';
import { CLE, hrefs, rendre, temoin, texte } from './_rendu';

const uuid = (n: number) => `0c1d2e3f-4a5b-4c6d-8e7f-${String(n).padStart(12, '0')}`;
const signalement = (n: number, modif: Record<string, unknown> = {}) => ({
  id: `rep-${uuid(n)}`, sourceId: 'un-bon-moment', recoId: 'ubm-0001', category: 'error', details: `Message ${n}.`,
  submitter: { name: 'Visiteur Exemple', email: 'visiteur@exemple.invalid', wantCredit: true },
  submittedAt: `2026-12-01T${String(n).padStart(2, '0')}:00:00.000Z`, status: 'pending', resolvedAt: null, resolvedBy: null, notes: null,
  ...modif,
});
const dossier = (source: string) => `tools/output/reports/${source}`;
const fichiers = (...signalements: Record<string, unknown>[]) =>
  Object.fromEntries(signalements.map((s) => [`${dossier(String(s.sourceId))}/${s.id}.json`, JSON.stringify(s)]));
/** Un résumé dont `titres.recos` porte la reco signalée (avec ou sans page) : ce que la chaîne a reçu de `/api/bord`. */
const avecTitre = (page: string | null = '/un-bon-moment/oeuvre/karma', titre = 'Le Vrai Titre') => {
  const r = temoin();
  r.titres.recos.push({ source: 'un-bon-moment', id: 'ubm-0001', titre, page });
  return r;
};
const afaire = (extra: Record<string, string>, resume: unknown = temoin()) => rendre(resume, 'a-faire', extra);
const formulaires = (html: string) => html.split('<form').slice(1).map((f) => f.split('</form>')[0]);
const champs = (formulaire: string) =>
  Object.fromEntries([...formulaire.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const pastille = async (extra: Record<string, string>) =>
  /(\d+) choses? attendent? ton geste/.exec(texte(await rendre(temoin(), 'general', extra)))?.[1];

describe('À faire : les signalements des visiteurs', () => {
  it('liste catégorie, titre (reçu dans le résumé), lien vers sa page, date et message', async () => {
    const html = await afaire(fichiers(signalement(5)), avecTitre());
    const t = texte(html);
    expect(t).toContain('Erreur · Le Vrai Titre');
    expect(t).toContain('1/12 à 6 h 00'); // 5 h UTC, heure de Paris
    expect(t).toContain('Message 5.');
    expect(t).not.toContain('titre pas encore reçu');
    expect(hrefs(html)).toContain('/un-bon-moment/oeuvre/karma');
    expect(hrefs(html)).not.toContain('/un-bon-moment/report/ubm-0001'); // jamais le formulaire de signalement
  });

  it('un titre reçu sans page : le titre en texte, sans lien et sans « titre pas encore reçu »', async () => {
    const html = await afaire(fichiers(signalement(5)), avecTitre(null));
    expect(texte(html)).toContain('Erreur · Le Vrai Titre');
    expect(texte(html)).not.toContain('titre pas encore reçu');
    expect(hrefs(html).filter((h) => h.includes('un-bon-moment'))).toEqual([]);
  });

  it('un titre est cherché par source ET par id : la même reco d’une autre source ne donne pas son titre', async () => {
    const r = avecTitre();
    r.titres.recos[r.titres.recos.length - 1].source = 'autre-source';
    const t = texte(await afaire(fichiers(signalement(5)), r));
    expect(t).not.toContain('Le Vrai Titre');
    expect(t).toContain('Erreur · ubm-0001');
  });

  it('une reco absente des titres reçus : l’identifiant et « titre pas encore reçu », sans lien (F22)', async () => {
    const html = await afaire(fichiers(signalement(1, { recoId: 'ubm-9999' })));
    expect(texte(html)).toContain('Erreur · ubm-9999');
    expect(texte(html)).toContain('titre pas encore reçu');
    expect(hrefs(html).filter((h) => h.includes('ubm-9999'))).toEqual([]);
  });

  it('sans résumé du tout : le signalement reste listé, avec ses boutons et son « titre pas encore reçu »', async () => {
    const html = await afaire(fichiers(signalement(1)), null);
    expect(texte(html)).toContain('Message 1.');
    expect(texte(html)).toContain('titre pas encore reçu');
    expect(formulaires(html).filter((f) => /name="type" value="(traite|ecarte)"/.test(f))).toHaveLength(2);
  });

  it('un id hors `rep-<uuid>` : la ligne est listée sans bouton, avec la note « à traiter par manage_reports.py » ; les autres gardent leurs boutons', async () => {
    const html = await afaire(fichiers(signalement(1), signalement(2, { id: 'abc' })));
    const t = texte(html);
    expect(t).toContain('Message 1.');
    expect(t).toContain('Message 2.');
    expect(t.match(/à traiter par manage_reports\.py/g)).toHaveLength(1);
    expect(formulaires(html).filter((f) => /name="type" value="(traite|ecarte)"/.test(f)).map(champs).map((c) => c.id))
      .toEqual([`rep-${uuid(1)}`, `rep-${uuid(1)}`]);
    expect(html).not.toContain('value="abc"');
    expect(t).not.toMatch(/Signalements des visiteurs : inconnu/);
  });

  it('un id hors `rep-<uuid>` déjà traité ou écarté : absent, et le bloc reste lu', async () => {
    const t = texte(await afaire(fichiers(signalement(1, { id: 'abc', status: 'resolved' }), signalement(2, { id: 'def', status: 'dismissed' }))));
    expect(t).not.toContain('Message 1.');
    expect(t).not.toContain('Message 2.');
    expect(t).toContain('Signalements des visiteurs : aucun en attente');
  });

  it('du plus récent au plus ancien, sur toutes les sources', async () => {
    const autre = signalement(9, { sourceId: 'autre-source' });
    const t = texte(await afaire({ ...fichiers(signalement(3), signalement(7)), ...fichiers(autre) }));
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
    const t = texte(await afaire({ ...fichiers(signalement(1)), [`${dossier('un-bon-moment')}/rep-casse.json`]: '{ cassé' }));
    expect(t).toMatch(/Signalements des visiteurs : inconnu/);
    expect(t).not.toContain('Message 1.');
    expect(t).not.toContain('aucun en attente');
  });

  it('une catégorie ou une date illisible est dite, sans faire tomber la page', async () => {
    const t = texte(await afaire(fichiers(signalement(1, { category: '__proto__', submittedAt: 'pas une date' }))));
    expect(t).toContain('type inconnu');
    expect(t).toContain('date inconnue');
    expect(t).toContain('Message 1.');
  });

  it('ni le nom ni l’adresse du visiteur ne sont dans la page', async () => {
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

  it('sans signalement : « aucun en attente » et aucun formulaire de signalement', async () => {
    const html = await afaire({});
    expect(texte(html)).toContain('Signalements des visiteurs : aucun en attente');
    expect(html).not.toMatch(/value="(traite|ecarte)"/);
  });

  it('compte dans la phrase de Général, comme les autres gestes', async () => {
    expect(await pastille({})).toBe('5');
    expect(await pastille(fichiers(signalement(1), signalement(2)))).toBe('7');
  });
});

describe('À faire : « Traité » et « Écarté »', () => {
  const sig = (html: string) => formulaires(html).filter((f) => /name="type" value="(traite|ecarte)"/.test(f));

  it('chaque ligne a deux formulaires, avec la source et l’id, un nom et un bouton lisibles', async () => {
    const html = await afaire(fichiers(signalement(4)), avecTitre());
    expect(sig(html).map(champs)).toEqual([
      { cle: CLE, type: 'traite', source: 'un-bon-moment', id: `rep-${uuid(4)}`, onglet: 'a-faire' },
      { cle: CLE, type: 'ecarte', source: 'un-bon-moment', id: `rep-${uuid(4)}`, onglet: 'a-faire' },
    ]);
    expect(html).toContain('aria-label="Signalement Erreur sur Le Vrai Titre : Traité"');
    expect(html).toContain('aria-label="Signalement Erreur sur Le Vrai Titre : Écarté"');
    expect(html).toContain('>Traité</button>');
    expect(html).toContain('>Écarté</button>');
  });

  it('les formulaires rendus sont acceptés par le vrai gestionnaire : le statut du fichier change', async () => {
    const racine = racineTemporaire();
    try {
      const un = signalement(1);
      const deux = signalement(2);
      const d = path.join(racine, dossier('un-bon-moment'));
      mkdirSync(d, { recursive: true });
      for (const s of [un, deux]) writeFileSync(path.join(d, `${s.id}.json`), JSON.stringify(s), 'utf8');
      const html = await afaire(fichiers(un, deux));
      const agir = creerAction({ racine, env: { RECO_AUDIENCE_KEY: CLE }, journal: journalMuet() });
      const traite = sig(html).map(champs).find((c) => c.type === 'traite' && c.id === un.id)!;
      const ecarte = sig(html).map(champs).find((c) => c.type === 'ecarte' && c.id === deux.id)!;
      for (const c of [traite, ecarte]) {
        const r = await appeler(agir, { entetes: HOTE, corps: new URLSearchParams(c).toString() });
        expect(r.statut).toBe(303);
      }
      const lire = (s: { id: string }) => JSON.parse(readFileSync(path.join(d, `${s.id}.json`), 'utf8'));
      expect([lire(un).status, lire(deux).status]).toEqual(['resolved', 'dismissed']);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it('accessibilité : chaque formulaire de la page a un libellé et chaque bouton un texte', async () => {
    const html = await afaire(fichiers(signalement(1), signalement(2)), avecTitre());
    const nb = html.match(/<form /g)!.length;
    expect(nb).toBeGreaterThanOrEqual(6); // 2 signalements × 2, le commentaire YouTube, un lien mort
    expect(html.match(/<form [^>]*aria-label="[^"]{8,}"/g)).toHaveLength(nb);
    const boutons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
    expect(boutons).toHaveLength(nb);
    expect(boutons.every((b) => b[1].trim().length > 0)).toBe(true);
  });
});
