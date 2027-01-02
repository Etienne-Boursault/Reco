/**
 * Tests de `src/server/retention.mjs` — les durées promises par
 * /mentions-legales. Une promesse de suppression qui ne supprime rien est pire
 * que pas de promesse : ces tests vérifient sur de vrais fichiers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  anonymiserSignalements, borne, planifierRetention, purgerActions, purgerMesures,
} from '../../src/server/retention.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { acquitter, ajouter, cheminActions, remettre } from '../../src/lib/bord/actions.mjs';

const MAINTENANT = new Date('2026-10-22T12:00:00Z');
let racine: string;

beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-retention-')); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

function fichier(...morceaux: string[]) {
  const chemin = path.join(racine, 'tools', 'output', ...morceaux);
  mkdirSync(path.dirname(chemin), { recursive: true });
  return chemin;
}

function signalement(id: string, submittedAt: string, submitter: Record<string, unknown>) {
  const chemin = fichier('reports', 'un-bon-moment', `${id}.json`);
  writeFileSync(chemin, JSON.stringify({ id, submittedAt, submitter, details: 'titre faux' }));
  return chemin;
}

describe('borne', () => {
  it('recule du nombre de mois demandé', () => {
    expect(borne(MAINTENANT, 13)).toBe('2025-09-22');
    expect(borne(MAINTENANT, 12)).toBe('2025-10-22');
  });
});

describe('purgerMesures', () => {
  it('supprime visites et clics de plus de 13 mois, garde le reste', () => {
    for (const genre of ['audience', 'clicks']) {
      for (const jour of ['2025-09-21', '2025-09-22', '2026-10-21']) {
        writeFileSync(fichier(genre, 'un-bon-moment', `${jour}.jsonl`), '{}\n');
      }
    }

    expect(purgerMesures(racine, MAINTENANT)).toBe(2);
    for (const genre of ['audience', 'clicks']) {
      expect(readdirSync(path.dirname(fichier(genre, 'un-bon-moment', 'x'))).sort())
        .toEqual(['2025-09-22.jsonl', '2026-10-21.jsonl']);
    }
  });

  it('ne touche pas à un fichier au nom inattendu', () => {
    const autre = fichier('audience', '_site', 'notes.txt');
    writeFileSync(autre, 'x');

    expect(purgerMesures(racine, MAINTENANT)).toBe(0);
    expect(existsSync(autre)).toBe(true);
  });

  it('ne fait rien sans dossier de mesures', () => {
    expect(purgerMesures(racine, MAINTENANT)).toBe(0);
  });
});

describe('anonymiserSignalements', () => {
  it('efface nom et e-mail au-delà de 12 mois, garde le signalement', () => {
    const vieux = signalement('rep-1', '2025-10-01T10:00:00Z', {
      name: 'Camille', email: 'camille@exemple.test', wantCredit: true,
    });
    const recent = signalement('rep-2', '2026-10-01T10:00:00Z', {
      name: 'Dominique', email: 'dominique@exemple.test', wantCredit: false,
    });

    expect(anonymiserSignalements(racine, MAINTENANT)).toBe(1);

    const lu = JSON.parse(readFileSync(vieux, 'utf8'));
    expect(lu.submitter).toEqual({ wantCredit: true });
    expect(lu.details).toBe('titre faux');
    expect(JSON.parse(readFileSync(recent, 'utf8')).submitter.email).toBe('dominique@exemple.test');
  });

  it('ne réécrit pas un signalement déjà anonyme ni un fichier illisible', () => {
    signalement('rep-3', '2024-01-01T10:00:00Z', { wantCredit: false });
    writeFileSync(fichier('reports', 'un-bon-moment', 'rep-4.json'), '{ tronqué');

    expect(anonymiserSignalements(racine, MAINTENANT)).toBe(0);
  });

  it('ignore un signalement sans auteur ou sans date lisible', () => {
    writeFileSync(fichier('reports', 'un-bon-moment', 'rep-5.json'), JSON.stringify({ submittedAt: '2020-01-01' }));
    signalement('rep-6', 20200101 as unknown as string, { email: 'x@exemple.test' });

    expect(anonymiserSignalements(racine, MAINTENANT)).toBe(0);
  });
});

describe('purgerActions', () => {
  const jours = (n: number) => new Date(MAINTENANT.getTime() - n * 86_400_000);

  it('retire les actions acquittées depuis plus de 90 jours, garde les récentes et les non acquittées', () => {
    const vieille = ajouter(racine, { type: 'youtube-fait', cible: 'vieille' }, jours(200)).action;
    const recente = ajouter(racine, { type: 'youtube-fait', cible: 'recente' }, jours(200)).action;
    ajouter(racine, { type: 'youtube-fait', cible: 'attente' }, jours(200));
    remettre(racine, [vieille.id, recente.id], jours(200));
    acquitter(racine, [{ id: vieille.id, etat: 'appliquee', raison: null }], jours(91));
    acquitter(racine, [{ id: recente.id, etat: 'refusee', raison: 'x' }], jours(89));

    expect(purgerActions(racine, MAINTENANT)).toBe(1);

    const gardees = JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
    expect(gardees.map((a: { cible: string }) => a.cible).sort()).toEqual(['attente', 'recente']);
  });

  it('rend 0 sans fichier d’actions, sans en créer un', () => {
    expect(purgerActions(racine, MAINTENANT)).toBe(0);
    expect(existsSync(cheminActions(racine))).toBe(false);
  });

  it('ne réécrit pas un fichier illisible et le dit (null : inconnu, pas zéro)', () => {
    mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
    writeFileSync(cheminActions(racine), '{ tronqué');

    expect(purgerActions(racine, MAINTENANT)).toBeNull();
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
  });
});

describe('planifierRetention', () => {
  it('passe aussi les actions : journalise le nombre purgé, et dit un fichier illisible', () => {
    const vieille = ajouter(racine, { type: 'youtube-fait', cible: 'vieille' }, new Date('2020-01-01T00:00:00Z')).action;
    remettre(racine, [vieille.id], new Date('2020-01-01T00:00:00Z'));
    acquitter(racine, [{ id: vieille.id, etat: 'appliquee', raison: null }], new Date('2020-01-02T00:00:00Z'));
    const journal = { log: vi.fn(), error: vi.fn() };

    clearInterval(planifierRetention(racine, { journal }));
    expect(journal.log).toHaveBeenCalledWith(expect.stringContaining('1 action(s) du tableau de bord purgée(s)'));

    writeFileSync(cheminActions(racine), '{ tronqué');
    clearInterval(planifierRetention(racine, { journal }));
    expect(journal.error).toHaveBeenCalledWith(expect.stringContaining('actions.json illisible'));
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
  });

  it('passe tout de suite, journalise, et ne retient pas le processus', () => {
    writeFileSync(fichier('audience', 'un-bon-moment', '2020-01-01.jsonl'), '{}\n');
    const journal = { log: vi.fn(), error: vi.fn() };

    const minuteur = planifierRetention(racine, { journal });
    clearInterval(minuteur);

    expect(journal.log).toHaveBeenCalledWith(expect.stringContaining('1 fichier(s) de mesure supprimé(s)'));
    expect(minuteur.hasRef()).toBe(false);
  });

  it('se tait quand il n’y a rien à faire, avec les réglages par défaut', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    clearInterval(planifierRetention(racine));

    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('journalise une erreur sans la propager', () => {
    // Un fichier à la place du dossier `audience` : `readdirSync` échoue.
    mkdirSync(path.join(racine, 'tools', 'output', 'audience', 'un-bon-moment'), { recursive: true });
    writeFileSync(fichier('audience', 'un-bon-moment', '2020-01-01.jsonl', 'x'), '');
    const journal = { log: vi.fn(), error: vi.fn() };

    // `rmSync` sur un dossier sans `recursive` lève : le serveur doit survivre.
    const minuteur = planifierRetention(racine, { journal });
    clearInterval(minuteur);

    expect(journal.error).toHaveBeenCalledWith('[retention] échec :', expect.anything());
  });

  it('une erreur de mesure ne saute pas la purge des actions ce jour-là', () => {
    // Même panne que ci-dessus : `rmSync` sur un dossier sans `recursive` lève.
    writeFileSync(fichier('audience', 'un-bon-moment', '2020-01-01.jsonl', 'x'), '');
    const vieille = ajouter(racine, { type: 'youtube-fait', cible: 'vieille' }, new Date('2020-01-01T00:00:00Z')).action;
    remettre(racine, [vieille.id], new Date('2020-01-01T00:00:00Z'));
    acquitter(racine, [{ id: vieille.id, etat: 'appliquee', raison: null }], new Date('2020-01-02T00:00:00Z'));
    const journal = { log: vi.fn(), error: vi.fn() };

    clearInterval(planifierRetention(racine, { journal }));

    expect(journal.error).toHaveBeenCalledWith('[retention] échec :', expect.anything());
    expect(journal.log).toHaveBeenCalledWith(expect.stringContaining('1 action(s) du tableau de bord purgée(s)'));
    expect(JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions).toEqual([]);
  });

  it('une erreur imprévue de la purge des actions est journalisée, sans arrêter les purges asynchrones', async () => {
    const vieille = ajouter(racine, { type: 'youtube-fait', cible: 'vieille' }, new Date('2020-01-01T00:00:00Z')).action;
    remettre(racine, [vieille.id], new Date('2020-01-01T00:00:00Z'));
    acquitter(racine, [{ id: vieille.id, etat: 'appliquee', raison: null }], new Date('2020-01-02T00:00:00Z'));
    // Un dossier à la place du fichier temporaire : l'écriture de la purge lève.
    mkdirSync(`${cheminActions(racine)}.tmp`);
    const journal = { log: vi.fn(), error: vi.fn() };

    clearInterval(planifierRetention(racine, { journal, purges: [async () => 1] }));
    await new Promise((r) => setTimeout(r, 0));

    expect(journal.error).toHaveBeenCalledWith('[retention] échec de la purge des actions :', expect.anything());
    expect(journal.log).toHaveBeenCalledWith('[retention] 1 notification(s) de signalement effacée(s)');
  });

  it('une erreur de lecture d’actions.json (dossier à sa place) est journalisée comme une panne, pas prise pour un fichier abîmé', () => {
    mkdirSync(cheminActions(racine), { recursive: true });
    const journal = { log: vi.fn(), error: vi.fn() };

    clearInterval(planifierRetention(racine, { journal }));

    expect(journal.error).toHaveBeenCalledWith('[retention] échec de la purge des actions :', expect.objectContaining({ code: 'EISDIR' }));
    expect(journal.error).toHaveBeenCalledTimes(1); // et non la ligne « illisible : purge passée »
  });

  it('lance les purges asynchrones et en journalise le résultat ou l’échec', async () => {
    const journal = { log: vi.fn(), error: vi.fn() };
    const purges = [async () => 2, async () => 0, async () => { throw new Error('Matrix muet'); }];

    clearInterval(planifierRetention(racine, { journal, purges }));
    await new Promise((r) => setTimeout(r, 0));

    expect(journal.log).toHaveBeenCalledTimes(1);
    expect(journal.log).toHaveBeenCalledWith('[retention] 2 notification(s) de signalement effacée(s)');
    expect(journal.error).toHaveBeenCalledWith('[retention] échec :', expect.objectContaining({ message: 'Matrix muet' }));
  });
});
