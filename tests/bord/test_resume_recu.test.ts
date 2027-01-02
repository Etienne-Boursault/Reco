/**
 * Tests de `src/lib/bord/resume-recu.mjs` : la validation du résumé que la
 * chaîne envoie au site (décision du 2026-12-01, tableau de bord sur le site).
 *
 * Le fichier témoin `tests/fixtures/bord/resume-exemple.json` est le contrat :
 * le constructeur du résumé, côté chaîne, doit produire un fichier que ce
 * validateur accepte. Chaque refus ci-dessous a été vu rouge avant le module
 * (import absent), puis vert.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { VERSION, estCheminInterne, validerResume } from '../../src/lib/bord/resume-recu.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { ETAT_APRES_RENDU } from '../../src/lib/bord/actions.mjs';

/** La limite du corps de `POST /api/bord/resume` (64 Kio, `bord-envoi.mjs`), écrite en dur. */
const MAX_CORPS = 65_536;

const TEMOIN = JSON.parse(
  readFileSync(new URL('../fixtures/bord/resume-exemple.json', import.meta.url), 'utf8'),
);

/** Une copie du témoin, modifiée par `f` ; `valider` rend le verdict. */
function avec(f: (r: any) => void): any {
  const copie = structuredClone(TEMOIN);
  f(copie);
  return validerResume(copie);
}

function refuse(f: (r: any) => void, morceau: string) {
  const v = avec(f);
  expect(v.ok).toBe(false);
  expect(v.raison).toContain(morceau);
}

describe('le témoin du contrat', () => {
  it('est accepté, et rendu à l\'identique', () => {
    const v = validerResume(TEMOIN);
    expect(v.ok).toBe(true);
    expect(v.resume).toEqual(TEMOIN);
    expect(VERSION).toBe(1);
  });

  it('est accepté tel qu\'il voyage : en texte JSON', () => {
    expect(validerResume(JSON.parse(JSON.stringify(TEMOIN))).ok).toBe(true);
  });

  it('accepte chaque bloc inconnu (`null`) : « inconnu » n\'est pas « vide »', () => {
    const blocs = ['passages', 'episode', 'reseaux', 'afaire', 'liensMorts', 'sorties', 'systeme',
      'graphies', 'envoi', 'actions'];
    for (const bloc of blocs) {
      const v = avec((r) => { r[bloc] = null; });
      expect(v.ok, bloc).toBe(true);
      expect(v.resume[bloc]).toBeNull();
    }
  });

  it('refuse un bloc absent : un oubli ne passe pas pour « inconnu »', () => {
    refuse((r) => { delete r.sorties; }, 'sorties');
  });
});

describe('la forme', () => {
  it('refuse ce qui n\'est pas un objet', () => {
    for (const x of [null, undefined, 3, 'texte', [TEMOIN], true]) {
      expect(validerResume(x).ok).toBe(false);
    }
  });

  it('refuse une version inconnue, absente ou mal typée', () => {
    refuse((r) => { r.version = 2; }, 'version');
    refuse((r) => { r.version = '1'; }, 'version');
    refuse((r) => { delete r.version; }, 'version');
  });

  it('ignore un champ inconnu : il n\'entre jamais dans le résumé gardé', () => {
    const v = avec((r) => {
      r.extra = 'x';
      r.episode.secret = 'y';
      r.passages.liste[0].chemin = '/qui/sait';
    });
    expect(v.ok).toBe(true);
    expect(v.resume).toEqual(TEMOIN);
    expect(v.resume.extra).toBeUndefined();
    expect(v.resume.episode.secret).toBeUndefined();
  });

  it('ne rend jamais l\'objet reçu : les objets sont reconstruits un à un', () => {
    const recu = structuredClone(TEMOIN);
    const v = validerResume(recu);
    expect(v.resume).not.toBe(recu);
    expect(v.resume.episode).not.toBe(recu.episode);
    expect(v.resume.episode.etapes[0]).not.toBe(recu.episode.etapes[0]);
  });

  it('`__proto__` et `constructor` n\'ont aucun effet', () => {
    const texte = JSON.stringify(TEMOIN).replace(
      '"version":1',
      '"version":1,"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}}',
    );
    expect(texte).toContain('__proto__');
    const v = validerResume(JSON.parse(texte));
    expect(v.ok).toBe(true);
    expect(Object.getPrototypeOf(v.resume)).toBe(Object.prototype);
    expect(({} as any).admin).toBeUndefined();
    expect(v.resume.admin).toBeUndefined();
    expect(Object.hasOwn(v.resume, 'constructor')).toBe(false);
    expect(Object.hasOwn(v.resume, '__proto__')).toBe(false);
  });

  it('ne masque pas une erreur inattendue : seul un refus du schéma devient un verdict', () => {
    const piege = { get version(): number { throw new Error('boum'); } };
    expect(() => validerResume(piege)).toThrow('boum');
  });

  it('ne lit que les champs propres : un champ hérité ne tient pas lieu de champ reçu', () => {
    const recu = structuredClone(TEMOIN);
    delete recu.envoi;
    Object.setPrototypeOf(recu, { envoi: null });
    expect(validerResume(recu).ok).toBe(false);
  });
});

describe('les types', () => {
  it('refuse un type faux', () => {
    refuse((r) => { r.genere = 12; }, 'genere');
    refuse((r) => { r.episode.guid = 7; }, 'episode.guid');
    refuse((r) => { r.episode.etatLu = 'oui'; }, 'etatLu');
    refuse((r) => { r.afaire.liste[0].inconnu = 0; }, 'afaire.liste[0].inconnu');
    refuse((r) => { r.passages.liste = {}; }, 'passages.liste');
    refuse((r) => { r.episode.etapes[0] = 'detecte'; }, 'etapes[0]');
  });

  it('refuse un nombre qui n\'en est pas un (décimal, négatif là où c\'est un compte, énorme)', () => {
    refuse((r) => { r.liensMorts.morts = 1.5; }, 'liensMorts.morts');
    refuse((r) => { r.liensMorts.morts = -1; }, 'liensMorts.morts');
    refuse((r) => { r.liensMorts.morts = 1e15; }, 'liensMorts.morts');
    refuse((r) => { r.sorties.liste[0].jours = 4000; }, 'jours');
    refuse((r) => { r.graphies.total = '42'; }, 'graphies.total');
  });

  it('refuse une valeur hors de sa liste fermée', () => {
    refuse((r) => { r.episode.etapes[0].etat = 'peut-etre'; }, 'etat');
    refuse((r) => { r.afaire.liste[0].bloc = 'signalements'; }, 'bloc');
    refuse((r) => { r.systeme.github.etat = 'ok '; }, 'github.etat');
    refuse((r) => { r.reseaux.episodes[0].instagram.etat = 'fait!'; }, 'instagram.etat');
    refuse((r) => { r.actions.liste[0].etat = 'faite'; }, 'actions.liste[0].etat');
  });

  it('refuse une date qui n\'en est pas une', () => {
    refuse((r) => { r.genere = 'hier'; }, 'genere');
    refuse((r) => { r.genere = '2026-12-04T10:30:00'; }, 'genere'); // sans fuseau
    refuse((r) => { r.genere = '2026-13-45T10:30:00+00:00'; }, 'genere');
    refuse((r) => { r.liensMorts.date = '2026-11-30T00:00:00+00:00'; }, 'liensMorts.date');
    refuse((r) => { r.sorties.liste[0].date = '2026-02-31'; }, 'sorties.liste[0].date');
  });

  it('refuse un nom d\'étape, un identifiant d\'action ou un montant mal formés', () => {
    refuse((r) => { r.passages.liste[0].lancees = ['Rapprocher !']; }, 'lancees');
    refuse((r) => { r.actions.liste[0].id = 'ZZ'; }, 'actions.liste[0].id');
    refuse((r) => { r.systeme.couts.semaine.connu[0].montant = '3,14'; }, 'montant');
    refuse((r) => { r.systeme.couts.semaine.connu[0].devise = 'dollar'; }, 'devise');
  });
});

describe('les longueurs', () => {
  it('refuse une chaîne trop longue', () => {
    refuse((r) => { r.episode.titre = 'x'.repeat(201); }, 'episode.titre');
    refuse((r) => { r.afaire.liste[0].texte = 'x'.repeat(301); }, 'afaire.liste[0].texte');
    refuse((r) => { r.reseaux.episodes[0].commentaire = 'x'.repeat(4001); }, 'commentaire');
  });

  it('refuse une chaîne vide là où une valeur est exigée', () => {
    refuse((r) => { r.episode.guid = ''; }, 'episode.guid');
  });

  it('accepte une chaîne à la borne exacte', () => {
    expect(avec((r) => { r.episode.titre = 'x'.repeat(200); }).ok).toBe(true);
  });

  it('refuse une liste trop longue, sans en garder le début', () => {
    refuse((r) => {
      r.afaire.liste = Array.from({ length: 31 }, () => structuredClone(TEMOIN.afaire.liste[0]));
      r.afaire.total = 31;
    }, 'afaire.liste');
    refuse((r) => {
      r.passages.liste = Array.from({ length: 6 }, () => structuredClone(TEMOIN.passages.liste[0]));
    }, 'passages.liste');
    refuse((r) => {
      r.reseaux.episodes = Array.from({ length: 4 }, () => structuredClone(TEMOIN.reseaux.episodes[0]));
    }, 'reseaux.episodes');
  });

  it('exige le total d\'une liste coupée, et qu\'il ne soit pas inférieur à ce qui est envoyé', () => {
    refuse((r) => { delete r.afaire.total; }, 'afaire.total');
    refuse((r) => { r.afaire.total = 1; }, 'afaire.total');
    refuse((r) => { r.sorties.total = 0; }, 'sorties.total');
    refuse((r) => { r.liensMorts.morts = 1; }, 'liensMorts.morts');
  });

  it('accepte une liste coupée dont le total est plus grand : le site dira « + N autres »', () => {
    const v = avec((r) => { r.afaire.total = 80; });
    expect(v.ok).toBe(true);
    expect(v.resume.afaire.total).toBe(80);
    expect(v.resume.afaire.liste).toHaveLength(5);
  });
});

describe('les playlists : une brique facultative (décision du 2026-12-02)', () => {
  it('le témoin les porte, rendues à l\'identique', () => {
    expect(TEMOIN.reseaux.playlists.saison).toBe('Saison 6');
    expect(validerResume(TEMOIN).resume.reseaux.playlists).toEqual(TEMOIN.reseaux.playlists);
  });

  it('un résumé sans `playlists` reste valide, et le champ reste absent de la sortie', () => {
    const v = avec((r) => { delete r.reseaux.playlists; });
    expect(v.ok).toBe(true);
    expect(Object.hasOwn(v.resume.reseaux, 'playlists')).toBe(false);
  });

  it('`playlists: null` (inconnu) est accepté ; un autre champ manquant reste refusé', () => {
    expect(avec((r) => { r.reseaux.playlists = null; }).resume.reseaux.playlists).toBeNull();
    refuse((r) => { delete r.reseaux.episodes; }, 'reseaux.episodes');
    refuse((r) => { delete r.reseaux.playlists.senscritique; }, 'playlists.senscritique');
    refuse((r) => { delete r.reseaux.playlists.deezerTout; }, 'playlists.deezerTout');
  });

  it('refuse un type faux ou un texte trop long', () => {
    refuse((r) => { r.reseaux.playlists = 'Saison 6'; }, 'reseaux.playlists');
    refuse((r) => { r.reseaux.playlists.saison = 6; }, 'playlists.saison');
    refuse((r) => { r.reseaux.playlists.saison = 'x'.repeat(41); }, 'playlists.saison');
    refuse((r) => { r.reseaux.playlists.spotify = 12; }, 'playlists.spotify');
    refuse((r) => { r.reseaux.playlists.senscritique.bd = ['x']; }, 'senscritique.bd');
    refuse((r) => { r.reseaux.playlists.deezer = `https://www.deezer.com/${'a'.repeat(500)}`; }, 'playlists.deezer');
    refuse((r) => { r.reseaux.playlists.senscritique.film = 'javascript:alert(1)'; }, 'senscritique.film');
  });

  it('une adresse https hors de sa plateforme est acceptée : elle est filtrée à l\'affichage, le tableau ne se fige pas', () => {
    const v = avec((r) => { r.reseaux.playlists.spotify = 'https://autre.example/playlist/1'; });
    expect(v.ok).toBe(true);
    expect(v.resume.reseaux.playlists.spotify).toBe('https://autre.example/playlist/1');
  });
});

describe('les liens', () => {
  it('accepte un lien `https:`, ou `null`', () => {
    expect(avec((r) => { r.afaire.liste[1].href = null; }).ok).toBe(true);
  });

  it('refuse `javascript:`, `data:`, `http:` et ce qui n\'est pas une adresse', () => {
    for (const mauvais of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>1</script>',
      'http://github.com/exemple/depot/pull/1',
      'ftp://exemple.org/x',
      '//exemple.org/x',
      '/pull/1',
      'pas une adresse',
      'https://',
    ]) {
      refuse((r) => { r.afaire.liste[1].href = mauvais; }, 'afaire.liste[1].href');
      refuse((r) => { r.reseaux.episodes[0].instagram.lien = mauvais; }, 'instagram.lien');
      refuse((r) => { r.systeme.github.ci.adresse = mauvais; }, 'ci.adresse');
      refuse((r) => { r.actions.liste[1].pr = mauvais; }, 'actions.liste[1].pr');
    }
  });

  it('refuse une adresse qui porte un identifiant ou un mot de passe', () => {
    refuse((r) => { r.afaire.liste[1].href = 'https://utilisateur:secret@exemple.org/x'; }, 'href');
  });

  it('garde en texte l\'adresse d\'un lien mort, même en `http:` : elle ne devient jamais un `href`', () => {
    const v = validerResume(TEMOIN);
    expect(v.resume.liensMorts.liste[1].url).toBe('http://exemple.invalid/ancien-lien');
  });

  it.each([
    ['sans schéma', 'exemple.invalid/film/mort'],
    ['en `ftp:`', 'ftp://exemple.invalid/x'],
    ['avec un caractère de contrôle', 'https://exemple.invalid/x\u0007'],
  ])('un lien mort « retirable » %s perd son bouton, sans faire refuser le résumé', (_nom, url) => {
    const v = avec((r) => { r.liensMorts.liste[0].url = url; });
    expect(v.ok).toBe(true);
    expect(v.resume.liensMorts.liste[0].url).toBe(url);
    expect(v.resume.liensMorts.liste[0].retirable).toBe(false);
  });

  it('un lien mort retirable dont l\'adresse est acceptée par le clic garde son bouton', () => {
    expect(validerResume(TEMOIN).resume.liensMorts.liste[0].retirable).toBe(true);
  });

  it('refuse un épisode « à faire » dont le guid serait refusé au clic, mais pas un épisode déjà fait', () => {
    refuse((r) => { r.reseaux.episodes[0].guid = 'yt\u0000exemple'; }, 'reseaux.episodes[0].guid');
    const fait = avec((r) => {
      r.reseaux.episodes[0].guid = 'yt\u0000exemple';
      r.reseaux.episodes[0].youtube.etat = 'fait';
    });
    expect(fait.ok).toBe(true);
  });

  it('refuse l\'adresse d\'un lien mort trop longue', () => {
    refuse((r) => { r.liensMorts.liste[0].url = `https://exemple.invalid/${'a'.repeat(500)}`; }, 'url');
  });
});

describe('aucune infrastructure', () => {
  const infras: Array<[string, string]> = [
    ['un chemin Linux', 'échec dans /home/utilisateur/depot/tools/x.py'],
    ['un chemin Linux de montage', 'lu dans /mnt/disque/donnees'],
    ['un chemin Windows', 'lu dans C:\\Users\\moi\\depot'],
    ['une adresse IP', 'refusé par 203.0.113.7'],
    ['un nom de machine locale', 'appel de machine.local impossible'],
    ['un nom de machine en .lan', 'appel de serveur.lan impossible'],
    ['un nom de machine en .home', 'appel de passerelle.home impossible'],
    ['un chemin Windows en barres obliques', 'lu dans C:/Users/moi/depot'],
    ['un chemin du dossier personnel', 'lu dans ~/depot/tools/x.py'],
    ['un chemin Git Bash', 'lu dans /c/Users/moi/depot'],
    ['un chemin macOS', 'lu dans /Users/moi/depot'],
    ['une adresse IPv6 abrégée', 'refusé par 2001:db8::1'],
    ['une adresse IPv6 locale', 'refusé par fe80::1ff:fe23:4567:890a'],
    ['la boucle IPv6', 'refusé par ::1'],
    ['une adresse IPv6 complète', 'refusé par 2001:0db8:0000:0000:0000:ff00:0042:8329'],
    ['une image de conteneur', 'image reco-atelier:2026-10-02-av18 absente'],
  ];

  it.each(infras)('refuse %s dans un texte écrit par la chaîne', (_nom, texte) => {
    refuse((r) => { r.afaire.liste[0].texte = texte; }, 'afaire.liste[0].texte');
    refuse((r) => { r.envoi.raison = texte; }, 'envoi.raison');
    refuse((r) => { r.systeme.modeles.extraction.nom = texte; }, 'extraction.nom');
  });

  it('laisse passer un texte ordinaire qui parle d\'un lieu, d\'un nombre ou d\'une heure', () => {
    for (const ordinaire of [
      'Vénus, un film de 1.5 million d\'entrées, vu à 12:30',
      'Vénus et Mac : 12:30:45 sur la chaîne',
      'Le Mac de Rust::Option, a/b et et/ou',
      'Le 1/2 final du 3/4',
    ]) {
      expect(avec((r) => { r.afaire.liste[0].texte = ordinaire; }).ok, ordinaire).toBe(true);
    }
  });

  // Un titre, un commentaire ou une graphie viennent du corpus ou de Whisper : la chaîne ne les écrit pas,
  // et un refus ici ferait répondre 400 à chaque envoi, donc figerait tout le tableau de bord.
  it('accepte dans les textes du corpus ce qui ressemble à de l\'infrastructure', () => {
    const v = avec((r) => {
      r.episode.titre = 'Le 1.2.3.4 de Studio.local';
      r.reseaux.episodes[0].titre = 'Studio.local, 1.2.3.4';
      r.reseaux.episodes[0].commentaire = 'Voir C:\\Users\\x et /home/x/y, 1.2.3.4';
      r.sorties.liste[0].titre = 'Un film à 1.2.3.4';
      r.graphies.plusVues[0].fausse = 'Studio.local';
      r.graphies.plusVues[0].juste = '1.2.3.4';
      r.liensMorts.liste[0].recos.liste[0].titre = 'Film 1.2.3.4';
    });
    expect(v.ok).toBe(true);
    expect(v.resume.episode.titre).toBe('Le 1.2.3.4 de Studio.local');
  });

  it('dit une étape en échec par son nom, jamais par un message', () => {
    refuse((r) => { r.episode.enEchec.liste = ['la finalisation a échoué : /home/x']; }, 'enEchec');
    refuse((r) => { r.passages.liste[1].echecs = ['liens : /home/x']; }, 'echecs');
  });

  it('ne répète pas la valeur refusée dans sa raison', () => {
    const v = avec((r) => { r.afaire.liste[0].texte = 'secret 203.0.113.7'; });
    expect(v.ok).toBe(false);
    expect(v.raison).not.toContain('203.0.113');
    expect(v.raison).not.toContain('secret');
  });
});

describe('les titres : une brique facultative (BV-3, Q8 A du 2026-12-07)', () => {
  const maximum = (r: any) => {
    r.titres.pages = Array.from({ length: 50 }, (_, i) => ({ chemin: `/film/${'p'.repeat(280)}${i}`, titre: 't'.repeat(200) }));
    r.titres.recos = Array.from({ length: 20 }, (_, i) => ({
      source: 'film', id: `${'i'.repeat(118)}${i}`.slice(-120), titre: 't'.repeat(200), page: `/film/${'p'.repeat(280)}${i}`,
    }));
  };

  it('le témoin porte des titres, acceptés et gardés tels quels', () => {
    expect(TEMOIN.titres.pages).toHaveLength(2);
    expect(validerResume(TEMOIN).resume.titres).toEqual(TEMOIN.titres);
  });

  it('un résumé sans `titres` reste valide, et le champ reste absent de la sortie', () => {
    const v = avec((r) => { delete r.titres; });
    expect(v.ok).toBe(true);
    expect(Object.hasOwn(v.resume, 'titres')).toBe(false);
  });

  it('refuse une brique ou un sous-champ de la mauvaise forme ou manquant', () => {
    refuse((r) => { r.titres = 'x'; }, 'titres');
    refuse((r) => { delete r.titres.pages; }, 'titres.pages');
    refuse((r) => { delete r.titres.recos; }, 'titres.recos');
    refuse((r) => { delete r.titres.recos[0].page; }, 'titres.recos[0].page');
    refuse((r) => { r.titres.pages[0].titre = 12; }, 'titres.pages[0].titre');
    refuse((r) => { r.titres.recos[0].source = ''; }, 'titres.recos[0].source');
    refuse((r) => { r.titres.recos[0].id = ''; }, 'titres.recos[0].id');
  });

  it('n\'accepte qu\'un chemin interne : jamais une adresse externe, ni un chemin qui en devient une', () => {
    for (const mauvais of [
      'https://exemple.test/film/x',
      '//exemple.test/film/x',
      '/\\exemple.test/film/x',
      'javascript:alert(1)',
      'film/x',
      '',
      '/film/x y',
      '/film/x\u0007',
      `/${'a'.repeat(300)}`,
    ]) {
      refuse((r) => { r.titres.pages[0].chemin = mauvais; }, 'titres.pages[0].chemin');
      refuse((r) => { r.titres.recos[0].page = mauvais; }, 'titres.recos[0].page');
    }
  });

  it('accepte la page `null` d\'une reco, et la racine `/` comme chemin', () => {
    expect(avec((r) => { r.titres.recos[1].page = null; r.titres.pages[0].chemin = '/'; }).ok).toBe(true);
  });

  it('refuse 51 pages ou 21 recos, jamais tronquées en silence', () => {
    refuse((r) => { r.titres.pages = Array.from({ length: 51 }, () => r.titres.pages[0]); }, 'titres.pages');
    refuse((r) => { r.titres.recos = Array.from({ length: 21 }, () => r.titres.recos[0]); }, 'titres.recos');
    expect(avec((r) => { r.titres.pages = Array.from({ length: 50 }, () => r.titres.pages[0]); }).ok).toBe(true);
    expect(avec((r) => { r.titres.recos = Array.from({ length: 20 }, () => r.titres.recos[0]); }).ok).toBe(true);
  });

  it('borne un titre à 200 signes', () => {
    refuse((r) => { r.titres.pages[0].titre = 'x'.repeat(201); }, 'titres.pages[0].titre');
    refuse((r) => { r.titres.recos[0].titre = 'x'.repeat(201); }, 'titres.recos[0].titre');
  });

  // Un titre vient du corpus : un refus ferait répondre 400 à chaque envoi et figerait le tableau de bord.
  it('accepte dans un titre ce qui ressemble à de l\'infrastructure', () => {
    const v = avec((r) => {
      r.titres.pages[0].titre = 'Studio.local, 1.2.3.4';
      r.titres.recos[0].titre = 'Un film à C:\\Users\\x et /home/x/y';
    });
    expect(v.ok).toBe(true);
    expect(v.resume.titres.pages[0].titre).toBe('Studio.local, 1.2.3.4');
  });

  it('reconstruit chaque objet : un champ en trop n\'entre pas dans le résumé gardé', () => {
    const v = avec((r) => {
      r.titres.extra = 1;
      r.titres.pages[0].extra = 1;
      r.titres.recos[0].extra = 1;
    });
    expect(v.resume.titres).toEqual(TEMOIN.titres);
  });

  it('un résumé aux bornes de ses titres tient dans le corps admis', () => {
    const v = avec(maximum);
    expect(v.ok).toBe(true);
    expect(JSON.stringify(v.resume).length).toBeLessThan(MAX_CORPS);
  });
});

describe('`estCheminInterne` : un défaut du code ne passe pas pour un chemin refusé (F4, BV-3)', () => {
  it('dit oui ou non pour un chemin, une adresse externe ou un non-texte', () => {
    expect(estCheminInterne('/film/x')).toBe(true);
    expect(estCheminInterne('//hote.test/x')).toBe(false);
    expect(estCheminInterne(42)).toBe(false);
  });

  it('relance une erreur qui n\'est pas un refus, au lieu de rendre « non »', () => {
    const espion = vi.spyOn(RegExp.prototype, 'test').mockImplementation(() => {
      throw new TypeError('défaut du code');
    });
    try {
      expect(() => estCheminInterne('/film/x')).toThrow(TypeError);
    } finally {
      espion.mockRestore();
    }
  });
});

describe('les actions rendues : l\'état « en-attente-publication » (BV-3, Q4 A du 2026-12-07)', () => {
  it('est accepté', () => {
    const v = avec((r) => { r.actions.liste[0].etat = 'en-attente-publication'; });
    expect(v.ok).toBe(true);
    expect(v.resume.actions.liste[0].etat).toBe('en-attente-publication');
  });

  it('accepte les quatre états de `ETAT_APRES_RENDU`, et lui seul : la liste n\'est écrite qu\'une fois', () => {
    for (const etat of Object.keys(ETAT_APRES_RENDU)) {
      expect(avec((r) => { r.actions.liste[0].etat = etat; }).ok, etat).toBe(true);
    }
    refuse((r) => { r.actions.liste[0].etat = 'demandee'; }, 'actions.liste[0].etat');
  });
});
