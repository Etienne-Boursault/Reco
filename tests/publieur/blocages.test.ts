/**
 * BLOC-1 (plan PR-07v § 4.4.5, § 7.5 et § 19.0 ; PR07v-D17, D35, D48) : les blocages posés par la
 * vérification et lus par `blocagePresent`, la seule règle des portes (F2) ; `lever` (LE-0 à LE-2 :
 * l'alerte « levé par toi », puis l'effacement) ; les ports réels : `compteurs.json` (PORTS-1, d'une
 * commande à l'autre) et `alertes.jsonl` (ALERT-R : une alerte qui ne s'écrit pas part au journal
 * d'erreurs, sans faire tomber la commande). Que chaque blocage arrête `publier` (EV0, EV1, les
 * renvois) sans arrêter ni la lecture ni la confirmation, c'est COUPE-V8 (`envoiCoupe.test.ts`) ;
 * `preparer`, F17-P1 (`preparer.test.ts`). Sans base de test.
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8, D135) : `lever` refuse un `BLOQUE-*` qui n'est pas un fichier
 * (R-14), et n'efface rien sans l'alerte écrite (R-6) ; `signaler` rend vrai ou faux, et une horloge
 * invalide ne le fait pas tomber (R-13) ; le remède d'une ligne coupée d'`alertes.jsonl` (R-7).
 * Revue 2 (plan § 19.9, D138, T2-5) : un lien cassé refusé comme un dossier ; un effacement qui échoue
 * après l'alerte la fait corriger.
 *
 * PR-07v-4b (19/11, plan § 20.0, PR07v-D39) : ECHECS-T, `echecsRemise` et `BLOQUE-ECHECS-REMISE`.
 * Revue 1 de 07v-4b (19/11, plan § 20.8) : le remède donne la commande (D151), un blocage effacé à la main
 * fait repartir le compte (D152), une alerte qui ne s'écrit pas laisse le texte au fichier du blocage (D153).
 *
 * PR-07b-R1, tranche R1.4 (23/11, PR07bR-D4, C-2, D-3) : T-MOTIF, M1 à M4, attendus en dur (F6).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { portAlertes } from '../../src/publieur/alertes.ts';
import { BLOQUE, ECHECS_REMISE, lever, motifAffiche, portCompteurs, poser, remiseEchouee, remiseReussie } from '../../src/publieur/blocages.ts';
import { blocagePresent } from '../../src/publieur/dossier.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { portsDeTest } from './portsDeTest.ts';

const T = Date.parse('2026-11-19T06:00:00.000Z');
const SIX = ['BLOQUE-APRES-RESTAURATION', 'BLOQUE-REMISE-INCERTAINE', 'BLOQUE-PUBLICATION-INCONNUE', 'BLOQUE-ECHECS-REMISE', 'RECUPERATION-EN-ATTENTE', 'BLOQUE-RECUPERATION'];
let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'blocages-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('BLOC-1 : poser et lever un blocage', () => {
  it('BLOC-1 : les trois blocages de la vérification et BLOQUE-RECUPERATION (07v-5a), posés par poser, sont vus par blocagePresent ; posés une fois (le second ne réécrit rien)', () => {
    expect(Object.values(BLOQUE).sort()).toEqual(['BLOQUE-PUBLICATION-INCONNUE', 'BLOQUE-RECUPERATION', 'BLOQUE-REMISE-INCERTAINE', 'RECUPERATION-EN-ATTENTE']);
    for (const nom of Object.values(BLOQUE)) expect(poser(d, nom, T, 'motif de test')).toBe(true);
    expect(blocagePresent(d)).toEqual(['BLOQUE-PUBLICATION-INCONNUE', 'BLOQUE-RECUPERATION', 'BLOQUE-REMISE-INCERTAINE', 'RECUPERATION-EN-ATTENTE']);
    const avant = readFileSync(join(d, BLOQUE.inconnue), 'utf8');
    expect(avant).toBe('{"le":"2026-11-19T06:00:00.000Z","motif":"motif de test","v":1}\n');
    expect(poser(d, BLOQUE.inconnue, T + 1, 'autre')).toBe(false);
    expect(readFileSync(join(d, BLOQUE.inconnue), 'utf8')).toBe(avant);
  });

  // PR-IMPORT, C2b (25/11/2026 ; PRIMP-D13, F1) : la fixture est écrite par la réconciliation (tests/test_reconcilier_commande.py).
  it('BLOQUE-IDENTIFIANTS écrit par la réconciliation (Python) : vu par blocagePresent, à l’octet près celui de poser, levé par lever', () => {
    const octets = readFileSync(new URL('../fixtures/reconciliation/BLOQUE-IDENTIFIANTS', import.meta.url), 'utf8');
    writeFileSync(join(d, 'BLOQUE-IDENTIFIANTS'), octets);
    expect(blocagePresent(d)).toEqual(['BLOQUE-IDENTIFIANTS']);
    const { le, motif } = JSON.parse(octets) as { le: string; motif: string };
    const e = join(d, 'poser');
    mkdirSync(e);
    expect(poser(e, 'BLOQUE-IDENTIFIANTS', Date.parse(le), motif)).toBe(true);
    expect(readFileSync(join(e, 'BLOQUE-IDENTIFIANTS'), 'utf8')).toBe(octets);
    expect(lever(d, 'BLOQUE-IDENTIFIANTS', portsDeTest().alertes)).toEqual({ fait: true, texte: 'BLOQUE-IDENTIFIANTS levé' });
    expect(blocagePresent(d)).toEqual([]);
  });

  // PR-SAUVEGARDE, S7b (26/11/2026 ; RS-3, F1) : la fixture est celle que pose `restaurer-v2.sh remettre` (tests/test_sauvegarde_restaurer_remettre.py).
  it('BLOQUE-APRES-RESTAURATION posé par restaurer-v2.sh remettre : vu par blocagePresent, à l’octet près celui de poser, levé par lever', () => {
    const octets = readFileSync(new URL('../fixtures/sauvegarde/BLOQUE-APRES-RESTAURATION', import.meta.url), 'utf8');
    writeFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), octets);
    expect(blocagePresent(d)).toEqual(['BLOQUE-APRES-RESTAURATION']);
    const { le, motif } = JSON.parse(octets) as { le: string; motif: string };
    const e = join(d, 'poser');
    mkdirSync(e);
    expect(poser(e, 'BLOQUE-APRES-RESTAURATION', Date.parse(le), motif)).toBe(true);
    expect(readFileSync(join(e, 'BLOQUE-APRES-RESTAURATION'), 'utf8')).toBe(octets);
    expect(lever(d, 'BLOQUE-APRES-RESTAURATION', portsDeTest().alertes)).toEqual({ fait: true, texte: 'BLOQUE-APRES-RESTAURATION levé' });
    expect(blocagePresent(d)).toEqual([]);
  });

  it('BLOC-1 (LE-2) : chacun des six blocages du § 4.4.5 se lève : l’alerte « levé par toi », puis le fichier effacé', () => {
    const p = portsDeTest();
    for (const nom of SIX) {
      writeFileSync(join(d, nom), 'posé à la main\n');
      expect(lever(d, nom, p.alertes)).toEqual({ fait: true, texte: `${nom} levé` });
      expect(existsSync(join(d, nom))).toBe(false);
    }
    // D53 : celle de RECUPERATION-EN-ATTENTE dit jusqu'où les imports sont tenus pour contrôlés (sans C : 0, rien n'est écrit).
    expect(p.vues).toEqual(SIX.map((nom) => `leve : ${nom} levé par toi${nom === 'RECUPERATION-EN-ATTENTE' ? ' : imports jusqu’au n° 0 tenus pour contrôlés par toi' : ''}`));
    expect([blocagePresent(d), existsSync(join(d, 'imports'))]).toEqual([[], false]);
  });

  it('BLOC-1 (D53) : lever RECUPERATION-EN-ATTENTE porte imports/controle.json à nC, après l’alerte ; jamais en arrière ; les autres blocages n’y touchent pas', () => {
    const p = portsDeTest();
    // Deux publications confirmées, aux n° 43 et 44, écrites par l'écrivain du registre.
    for (const numero of [43, 44]) {
      ajouterPublication(d, { numero, type: 'lot', motif: 'publication', base: point(numero - 1, L(0)), apres: point(numero, L(0)), envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: '2026-11-19T06:00:00.000Z' });
    }
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '');
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '');
    expect(lever(d, 'BLOQUE-RECUPERATION', p.alertes).fait).toBe(true);
    expect(existsSync(join(d, 'imports'))).toBe(false);
    // L'alerte qui lève : rien n'est écrit, le blocage reste (F17-C8).
    expect(() => lever(d, 'RECUPERATION-EN-ATTENTE', { signaler: () => { throw new Error('arrêt'); } })).toThrow('arrêt');
    expect([existsSync(join(d, 'imports')), blocagePresent(d)]).toEqual([false, ['RECUPERATION-EN-ATTENTE']]);
    expect(lever(d, 'RECUPERATION-EN-ATTENTE', p.alertes)).toEqual({ fait: true, texte: 'RECUPERATION-EN-ATTENTE levé' });
    expect([p.vues.at(-1), readFileSync(join(d, 'imports', 'controle.json'), 'utf8')]).toEqual(['leve : RECUPERATION-EN-ATTENTE levé par toi : imports jusqu’au n° 44 tenus pour contrôlés par toi', '{"jusqua":44,"v":1}\n']);
    writeFileSync(join(d, 'imports', 'controle.json'), '{"jusqua":50,"v":1}\n');
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '');
    lever(d, 'RECUPERATION-EN-ATTENTE', p.alertes);
    expect(readFileSync(join(d, 'imports', 'controle.json'), 'utf8')).toBe('{"jusqua":50,"v":1}\n');
  });

  it('BLOC-1 (R-6, R-13, D205) : lever RECUPERATION-EN-ATTENTE dont imports/controle.json est illisible : refus nommé avant l’alerte, le blocage reste, rien n’est écrit', () => {
    const p = portsDeTest();
    mkdirSync(join(d, 'imports'));
    writeFileSync(join(d, 'imports', 'controle.json'), 'pas du json');
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '');
    const r = lever(d, 'RECUPERATION-EN-ATTENTE', p.alertes);
    expect(r).toEqual({ fait: false, texte: expect.stringContaining('RECUPERATION-EN-ATTENTE reste posé : imports/controle.json : illisible ou hors de son schéma') });
    expect([p.vues, blocagePresent(d), readFileSync(join(d, 'imports', 'controle.json'), 'utf8')]).toEqual([[], ['RECUPERATION-EN-ATTENTE'], 'pas du json']);
  });

  it('BLOC-1 (R-6, F4) : une panne du registre (publications.jsonl est un dossier) ne se prend pas pour un refus : elle remonte, avant toute alerte, le blocage reste', () => {
    const p = portsDeTest();
    mkdirSync(join(d, 'registre', 'publications.jsonl'), { recursive: true });
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '');
    expect(() => lever(d, 'RECUPERATION-EN-ATTENTE', p.alertes)).toThrow(/EISDIR/);
    expect([p.vues, blocagePresent(d)]).toEqual([[], ['RECUPERATION-EN-ATTENTE']]);
  });

  it('BLOC-1 (R-6, R-13, D205) : controle.json qui ne s’écrit pas après l’alerte « tenus pour contrôlés » (imports est un fichier) : le blocage reste, l’alerte est corrigée, lever rend un refus au lieu de lever', () => {
    const p = portsDeTest();
    ajouterPublication(d, { numero: 43, type: 'lot', motif: 'publication', base: point(42, L(0)), apres: point(43, L(0)), envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: '2026-11-19T06:00:00.000Z' });
    writeFileSync(join(d, 'imports'), 'un fichier à la place du dossier');
    writeFileSync(join(d, 'RECUPERATION-EN-ATTENTE'), '');
    const r = lever(d, 'RECUPERATION-EN-ATTENTE', p.alertes);
    expect(r.fait).toBe(false);
    expect(r.texte).toMatch(/^RECUPERATION-EN-ATTENTE reste posé : l’écriture de imports\/controle\.json échoue \(\w+\), après l’alerte « levé par toi », que suit sa correction ; réparer imports, puis relancer lever$/);
    expect([blocagePresent(d), p.vues.length, p.vues[1]]).toEqual([['RECUPERATION-EN-ATTENTE'], 2, expect.stringMatching(/^leve : RECUPERATION-EN-ATTENTE n’est pas levé : l’écriture de imports\/controle\.json échoue/)]);
  });

  it('BLOC-1 (LE-1, F17) : un blocage absent, ou effacé à la main (il vaut levé) : refus, ni alerte ni effacement', () => {
    const p = portsDeTest();
    writeFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), '');
    rmSync(join(d, 'BLOQUE-APRES-RESTAURATION'));
    writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), '');
    expect(lever(d, 'BLOQUE-APRES-RESTAURATION', p.alertes)).toEqual({ fait: false, texte: 'BLOQUE-APRES-RESTAURATION n’est pas posé : rien à lever' });
    expect([p.vues, blocagePresent(d)]).toEqual([[], ['BLOQUE-REMISE-INCERTAINE']]);
    expect(lever(join(d, 'absent'), 'BLOQUE-REMISE-INCERTAINE', p.alertes).fait).toBe(false);
  });

  it('BLOC-1 (LE-2) : l’alerte part avant l’effacement : une alerte qui lève laisse le blocage posé', () => {
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '');
    expect(() => lever(d, 'BLOQUE-RECUPERATION', { signaler: () => { throw new Error('arrêt'); } })).toThrow('arrêt');
    expect(blocagePresent(d)).toEqual(['BLOQUE-RECUPERATION']);
  });

  it('BLOC-1 (R-6, D135) : l’alerte « levé par toi » qui ne s’écrit pas (le port réel, alertes.jsonl coupé) : le blocage reste posé, refus qui le dit', () => {
    const erreurs: string[] = [];
    writeFileSync(join(d, 'BLOQUE-REMISE-INCERTAINE'), '');
    writeFileSync(join(d, 'alertes.jsonl'), '{"cause":"x"');
    expect(lever(d, 'BLOQUE-REMISE-INCERTAINE', portAlertes(d, () => T, (l) => void erreurs.push(l)))).toEqual({
      fait: false, texte: 'BLOQUE-REMISE-INCERTAINE reste posé : l’alerte « levé par toi » ne s’écrit pas (voir le journal d’erreurs) ; réparer alertes.jsonl, puis relancer lever',
    });
    expect([blocagePresent(d), erreurs.length]).toEqual([['BLOQUE-REMISE-INCERTAINE'], 1]);
  });

  it('BLOC-1 (R-14, D135) : un BLOQUE-* qui n’est pas un fichier bloque, mais lever le refuse avant l’alerte, en le nommant', () => {
    const p = portsDeTest();
    mkdirSync(join(d, 'BLOQUE-APRES-RESTAURATION'));
    expect(lever(d, 'BLOQUE-APRES-RESTAURATION', p.alertes)).toEqual({ fait: false, texte: 'BLOQUE-APRES-RESTAURATION n’est pas un fichier : rien n’est levé ; le retirer à la main' });
    expect([p.vues, blocagePresent(d)]).toEqual([[], ['BLOQUE-APRES-RESTAURATION']]);
  });

  it('BLOC-1 (T2-5, PR07v-D138) : un BLOQUE-* lien cassé : le même refus nommé, sans arrêt ni alerte ; un effacement qui échoue après l’alerte : l’alerte corrigée, le blocage reste, refus', () => {
    const p = portsDeTest();
    // Une jonction, sans droit particulier sous Windows ; un lien symbolique ailleurs.
    symlinkSync(join(d, 'cible-absente'), join(d, 'BLOQUE-LIEN'), 'junction');
    expect(lever(d, 'BLOQUE-LIEN', p.alertes)).toEqual({ fait: false, texte: 'BLOQUE-LIEN n’est pas un fichier : rien n’est levé ; le retirer à la main' });
    expect([p.vues, blocagePresent(d)]).toEqual([[], ['BLOQUE-LIEN']]);
    const f = join(d, 'BLOQUE-RECUPERATION');
    writeFileSync(f, '');
    // Le fichier devient un dossier entre l'alerte et l'effacement : celui-ci échoue, et le blocage bloque encore.
    const alertes = { signaler: (cause: string, texte: string) => (texte.endsWith('levé par toi') && (rmSync(f), mkdirSync(f)), p.alertes.signaler(cause, texte)) };
    expect(lever(d, 'BLOQUE-RECUPERATION', alertes)).toEqual({ fait: false, texte: 'BLOQUE-RECUPERATION reste posé : son effacement échoue (ERR_FS_EISDIR), après l’alerte « levé par toi », que suit sa correction ; le retirer à la main' });
    expect([p.vues, blocagePresent(d)]).toEqual([['leve : BLOQUE-RECUPERATION levé par toi', 'leve : BLOQUE-RECUPERATION n’est pas levé : son effacement échoue (ERR_FS_EISDIR) ; il reste posé'], ['BLOQUE-LIEN', 'BLOQUE-RECUPERATION']]);
  });
});

describe('PORTS-1 : le port réel des compteurs, compteurs.json', () => {
  it('PORTS-1 : monter compte d’un port à l’autre (une commande à l’autre), remettre efface la cause, causes() les liste ; écrit d’un coup, en JSON canonique', () => {
    expect([portCompteurs(d).monter('injoignable'), portCompteurs(d).monter('injoignable'), portCompteurs(d).monter('modele')]).toEqual([1, 2, 1]);
    expect(readFileSync(join(d, 'compteurs.json'), 'utf8')).toBe('{"comptes":{"injoignable":2,"modele":1},"v":1}\n');
    expect(portCompteurs(d).causes()).toEqual(['injoignable', 'modele']);
    portCompteurs(d).remettre('injoignable');
    expect([portCompteurs(d).causes(), portCompteurs(d).monter('injoignable')]).toEqual([['modele'], 1]);
  });

  it('PORTS-1 : sans compteurs.json, aucune cause et rien d’écrit par remettre ; illisible ou hors schéma, arrêt qui le nomme (F4)', () => {
    expect(portCompteurs(d).causes()).toEqual([]);
    portCompteurs(d).remettre('injoignable');
    expect(existsSync(join(d, 'compteurs.json'))).toBe(false);
    writeFileSync(join(d, 'compteurs.json'), '{"v":1,"comptes":{"x":-1}}\n');
    expect(() => portCompteurs(d).causes()).toThrow('compteurs.json : illisible ou hors de son schéma');
    expect(() => portCompteurs(d).monter('x')).toThrow('compteurs.json : illisible ou hors de son schéma');
  });
});

describe('ALERT-R : le port réel des alertes, alertes.jsonl', () => {
  it('ALERT-R : une ligne par alerte, { cause, le, texte }, en JSON canonique et LF, à l’heure de l’horloge', () => {
    const erreurs: string[] = [];
    const a = portAlertes(d, () => T, (l) => void erreurs.push(l));
    a.signaler('remise', 'remise non livrée');
    a.signaler('leve', 'BLOQUE-X levé par toi');
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8')).toBe([
      '{"cause":"remise","le":"2026-11-19T06:00:00.000Z","texte":"remise non livrée"}', '{"cause":"leve","le":"2026-11-19T06:00:00.000Z","texte":"BLOQUE-X levé par toi"}', '',
    ].join('\n'));
    expect(erreurs).toEqual([]);
  });

  it('ALERT-R (F4, F17) : une cause hors de sa forme, ou une dernière ligne coupée : rien d’écrit, l’alerte au journal d’erreurs, la commande continue', () => {
    const erreurs: string[] = [];
    const a = portAlertes(d, () => T, (l) => void erreurs.push(l));
    a.signaler('Cause Fausse', 'un texte');
    expect(existsSync(join(d, 'alertes.jsonl'))).toBe(false);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'alertes.jsonl'), '{"cause":"x"');
    a.signaler('remise', 'remise non livrée');
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8')).toBe('{"cause":"x"');
    expect(erreurs).toEqual([
      expect.stringMatching(/^\[publieur\] alerte non écrite dans alertes\.jsonl \(.+\) : Cause Fausse : un texte$/),
      // R-7 : le remède dit au journal d'erreurs, où vont les alertes tant que la ligne reste.
      '[publieur] alerte non écrite dans alertes.jsonl (alertes.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : retirer cette ligne pas finie, elle seule ; d’ici là, chaque alerte va au journal d’erreurs) : remise : remise non livrée',
    ]);
  });

  it('ALERT-R (R-13, R-6) : signaler rend vrai si la ligne est écrite, faux sinon ; une horloge invalide ne fait pas tomber la commande : l’alerte au journal d’erreurs', () => {
    const erreurs: string[] = [];
    expect(portAlertes(d, () => T, (l) => void erreurs.push(l)).signaler('remise', 'écrite')).toBe(true);
    expect(portAlertes(d, () => Number.NaN, (l) => void erreurs.push(l)).signaler('remise', 'à une heure invalide')).toBe(false);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8').split('\n')).toHaveLength(2);
    expect(erreurs).toEqual([expect.stringMatching(/^\[publieur\] alerte non écrite dans alertes\.jsonl \(.+\) : remise : à une heure invalide$/)]);
  });
});

describe('ECHECS-T : echecsRemise (plan § 4.4.5, § 20.0 et § 20.8, D39, D151 à D153)', () => {
  // R-4 (PR07v-D151) : le remède donne la commande que renvoyer --remise accepte, avec les vrais caractères (F17).
  const CMD = 'renvoyer --remise --empreinte abcd1234 --source un';
  const MOTIF = `2 remises de suite ont échoué : BLOQUE-ECHECS-REMISE posé, aucune remise tant qu’il reste ; vérifier le site et sa base, puis lever BLOQUE-ECHECS-REMISE et lancer ${CMD} (passé 30 minutes sans observation conforme, la vérification ne remet plus d’elle-même)`;
  const TEXTE = `echecs-remise : ${MOTIF}`;
  it('ECHECS-T : un échec monte le compte, sans blocage ; une remise confirmée le remet à 0 ; deux de suite : BLOQUE-ECHECS-REMISE et son alerte, une fois', () => {
    const p = portsDeTest();
    remiseEchouee(d, p, T, CMD);
    expect([p.comptes.get('echecs-remise'), blocagePresent(d), p.vues]).toEqual([1, [], []]);
    remiseReussie(p.compteurs);
    expect(p.comptes.has('echecs-remise')).toBe(false);
    remiseEchouee(d, p, T, CMD);
    expect(remiseEchouee(d, p, T, CMD)).toBe(true);
    expect([p.comptes.get('echecs-remise'), blocagePresent(d), p.vues]).toEqual([2, ['BLOQUE-ECHECS-REMISE'], [TEXTE]]);
    remiseEchouee(d, p, T, CMD);
    expect([p.comptes.get('echecs-remise'), p.vues]).toEqual([3, [TEXTE]]);
  });

  it('ECHECS-T (R-8, PR07v-D152) : BLOQUE-ECHECS-REMISE effacé à la main (il vaut levé) : l’échec suivant repart de 1, sans blocage ; le second de suite le repose', () => {
    const p = portsDeTest();
    remiseEchouee(d, p, T, CMD);
    remiseEchouee(d, p, T, CMD);
    rmSync(join(d, ECHECS_REMISE));
    remiseEchouee(d, p, T, CMD);
    expect([p.comptes.get('echecs-remise'), blocagePresent(d)]).toEqual([1, []]);
    remiseEchouee(d, p, T, CMD);
    expect([p.comptes.get('echecs-remise'), blocagePresent(d), p.vues]).toEqual([2, ['BLOQUE-ECHECS-REMISE'], [TEXTE, TEXTE]]);
  });

  it('ECHECS-T (R-9, PR07v-D153) : l’alerte du blocage qui ne s’écrit pas : le blocage reste posé, son fichier garde le texte et le remède, et remiseEchouee rend faux', () => {
    const p = portsDeTest();
    const refuse = { ...p, alertes: { signaler: () => false } };
    remiseEchouee(d, refuse, T, CMD);
    expect(remiseEchouee(d, refuse, T, CMD)).toBe(false);
    expect([blocagePresent(d), JSON.parse(readFileSync(join(d, ECHECS_REMISE), 'utf8')).motif]).toEqual([['BLOQUE-ECHECS-REMISE'], MOTIF]);
  });

  it('ECHECS-T : lever BLOQUE-ECHECS-REMISE remet le compte à 0, une fois le blocage effacé ; un autre blocage levé, ou un lever refusé, n’y touche pas', () => {
    const p = portsDeTest();
    remiseEchouee(d, p, T, CMD);
    remiseEchouee(d, p, T, CMD);
    poser(d, BLOQUE.inconnue, T, 'm');
    expect(lever(d, BLOQUE.inconnue, p.alertes, p.compteurs).fait).toBe(true);
    expect(p.comptes.get('echecs-remise')).toBe(2);
    const refuse = { signaler: () => false };
    expect(lever(d, ECHECS_REMISE, refuse, p.compteurs).fait).toBe(false);
    expect(p.comptes.get('echecs-remise')).toBe(2);
    expect(lever(d, ECHECS_REMISE, p.alertes, p.compteurs)).toEqual({ fait: true, texte: 'BLOQUE-ECHECS-REMISE levé' });
    expect([p.comptes.has('echecs-remise'), blocagePresent(d)]).toEqual([false, []]);
  });
});

describe('T-MOTIF (PR07bR-D4, C-2, D-3) : ce que le motif d’un blocage dit encore de vrai', () => {
  const CORRIGER = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart)';
  const OFFRE = ' ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';
  const RESTE = 'RECUPERATION-EN-ATTENTE n’est plus posé : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications';
  const R6 = `défauts : BLOQUE-RECUPERATION posé ; ${CORRIGER}${OFFRE} ; défauts non écrits (EACCES)`;
  const ETATS = [{ attentePosee: true, acceptable: true }, { attentePosee: true, acceptable: false }, { attentePosee: false, acceptable: true }, { attentePosee: false, acceptable: false }];

  it.each(ETATS)('M1 : un motif sans la conduite de R6 (un conflit d’import) reste intact, même s’il cite l’offre : %o', (etat) => {
    const conflit = `import n° 7 : conflit, BLOQUE-RECUPERATION posé${OFFRE}`;
    expect(motifAffiche(conflit, etat)).toBe(conflit);
  });

  it('M2 : posé et K3 acceptable : la conduite et l’offre restent, toutes deux vraies', () => {
    expect(motifAffiche(R6, { attentePosee: true, acceptable: true })).toBe(R6);
  });

  it('M3 : posé, mais pas K3 acceptable : l’offre est retirée, la conduite et la panne restent (D-3)', () => {
    expect(motifAffiche(R6, { attentePosee: true, acceptable: false })).toBe(`défauts : BLOQUE-RECUPERATION posé ; ${CORRIGER} ; défauts non écrits (EACCES)`);
  });

  it.each([true, false])('M4 : plus posé (acceptable %s) : ni offre ni « le contrôle se refait », ni « accepté » (effacement à la main), et la panne reste (C-2)', (acceptable) => {
    const dit = motifAffiche(R6, { attentePosee: false, acceptable });
    expect(dit).toBe(`défauts : BLOQUE-RECUPERATION posé ; ${RESTE} ; défauts non écrits (EACCES)`);
    expect(dit).not.toMatch(/accept/i);
  });

  it('M4 sans offre dans le motif (RECUPERATION-EN-ATTENTE était un dossier à la pose) : la conduite est quand même remplacée', () => {
    expect(motifAffiche(`d ; ${CORRIGER}`, { attentePosee: false, acceptable: false })).toBe(`d ; ${RESTE}`);
  });
});
