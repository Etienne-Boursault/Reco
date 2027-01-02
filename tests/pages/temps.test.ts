/**
 * PAGE-9 (plan PR-05 § 9.1, § 20 points 1 et 2) : rien dans `src/` ne lit
 * l'horloge hors des exceptions écrites ci-dessous. L'instant des pages passe
 * par `instantDuLecteur` (`src/lib/temps.ts`), jugé par
 * `tests/catalog/instantPublication.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// --- La lecture de l'horloge dans les sources --------------------------------

const RACINE = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Les lectures de l'horloge permises dans `src/`, fichier par fichier, avec
 * leur nombre et leur raison : aucune ne touche le contenu d'une page du
 * catalogue. Une exception qui ne sert plus fait échouer la garde.
 */
export const EXCEPTIONS_HORLOGE: Readonly<Record<string, { nombre: number; raison: string }>> = {
  'src/layouts/Layout.astro': { nombre: 3, raison: 'l’horloge du navigateur passée aux modules de la mesure (deux `new Date()` pour la mesure, un `Date.now()` pour la fin de visite), jamais celle d’une page rendue' },
  'src/lib/temps.ts': { nombre: 1, raison: 'l’horloge par défaut de instantDuLecteur : la seule lecture pour les pages (D31)' },
  'src/lib/audience/agregat.ts': { nombre: 1, raison: 'le tableau de l’audience compte les jours jusqu’à aujourd’hui ; hors du catalogue' },
  'src/lib/audience/agregat-visite.ts': { nombre: 1, raison: 'le jour par défaut de agregerVisite (aujourdhui), que les tests remplacent par un jour injecté ; hors du catalogue' },
  'src/lib/audience/derive.mjs': { nombre: 3, raison: 'l’heure par défaut de evenement, evenementDeSignal et evenementDeFin, que les tests remplacent par une heure injectée ; hors du catalogue' },
  'src/lib/audience/mesure.mjs': { nombre: 1, raison: 'l’heure d’une mesure de visite, hors du catalogue' },
  'src/lib/audience/storage.mjs': { nombre: 1, raison: 'le fichier du jour des mesures, hors du catalogue' },
  'src/lib/bord/actions.mjs': { nombre: 4, raison: 'l’heure par défaut de ajouter, remettre, acquitter et purger, que les tests remplacent par une heure injectée ; hors du catalogue' },
  'src/lib/bord/lecture.ts': { nombre: 2, raison: 'l’instant par défaut de lireTableau (la fraîcheur du résumé) et de lireAudienceCourte (les 7 jours), que les tests remplacent par un instant injecté ; hors du catalogue' },
  'src/lib/bord/signalements.mjs': { nombre: 1, raison: 'l’heure par défaut de resoudre (resolvedAt), que les tests remplacent par une heure injectée ; hors du catalogue' },
  'src/lib/catalog/lotLiensOeuvre.ts': { nombre: 1, raison: 'l’heure du rapport d’un outil du lot 5, jamais servie' },
  'src/lib/reports/captcha.ts': { nombre: 2, raison: 'l’âge d’un jeton de captcha, à la requête' },
  'src/lib/reports/handler.ts': { nombre: 1, raison: 'l’heure d’un signalement reçu' },
  'src/lib/reports/notify.ts': { nombre: 1, raison: 'un identifiant de transaction Matrix de repli' },
  'src/lib/reports/rateLimit.ts': { nombre: 1, raison: 'la limite de débit des signalements' },
  'src/lib/tracking/handler.ts': { nombre: 1, raison: 'l’heure d’un clic mesuré' },
  'src/lib/tracking/rateLimit.ts': { nombre: 1, raison: 'la limite de débit des clics' },
  'src/routes/bord/[...onglet].astro': { nombre: 1, raison: 'l’instant de la page /bord, donné à lireOnglet (fraîcheur du résumé, 7 jours d’audience), lu une fois par requête ; hors du catalogue' },
  'src/routes/api-bord.ts': { nombre: 1, raison: 'l’heure du résumé que GET /api/bord rend à la chaîne, lue à la requête ; hors du catalogue' },
  'src/server/bdd/connexion.ts': { nombre: 3, raison: 'les délais de la base' },
  'src/server/bdd/lignes.ts': { nombre: 1, raison: 'l’heure écrite dans l’état d’une publication' },
  'src/server/publication/migrations/index.ts': { nombre: 1, raison: 'l’heure d’une migration appliquée' },
  'src/server/retention-matrix.mjs': { nombre: 1, raison: 'la purge des coordonnées, sur le serveur' },
  'src/server/retention.mjs': { nombre: 3, raison: 'la purge des mesures, des signalements et des actions du bord, sur le serveur' },
};

/** Le code sans ses commentaires : un `new Date()` cité dans un commentaire ne lit rien. */
export function sansCommentaires(texte: string): string {
  return texte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Le nombre de lectures de l'horloge d'un texte de code : `new Date()` sans argument, `Date.now()`. */
export function lecturesDeLHorloge(texte: string): number {
  return (sansCommentaires(texte).match(/new Date\(\s*\)|Date\.now\(\s*\)/g) ?? []).length;
}

function fichiersDe(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiersDe(chemin);
    return /\.(ts|mjs|astro)$/.test(nom) ? [chemin] : [];
  });
}

describe('PAGE-9 : aucune lecture de l’horloge dans src/ hors des exceptions écrites', () => {
  it('le compteur voit les deux formes, et pas un commentaire', () => {
    expect(lecturesDeLHorloge('const a = new Date();\nconst b = Date.now();')).toBe(2);
    expect(lecturesDeLHorloge('// new Date()\n/* Date.now() */\nconst u = "https://x"; new Date(0);')).toBe(0);
  });

  it('chaque fichier de src/ tient dans ses exceptions, et chaque exception sert', () => {
    const vues: Record<string, number> = {};
    for (const chemin of fichiersDe(join(RACINE, 'src'))) {
      const n = lecturesDeLHorloge(readFileSync(chemin, 'utf-8'));
      if (n > 0) vues[relative(RACINE, chemin).replaceAll('\\', '/')] = n;
    }
    const attendues = Object.fromEntries(Object.entries(EXCEPTIONS_HORLOGE).map(([f, e]) => [f, e.nombre]));
    expect(vues).toEqual(attendues);
  });
});
