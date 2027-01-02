/**
 * Le service du catalogue (`03` § 8.1 et § 8.2 ; plan PR-04 § 5.5, § 5.6 et
 * § 16 ; `annexes/instantane-base.md` § 4 et § 6) : il décide au démarrage ce
 * que le site sert, le recharge en marche sans jamais reculer, garde le
 * précédent 15 minutes, et tient l'état public comme une union de causes.
 *
 * - **Au démarrage et à chaque nouvel essai de 30 s** : les migrations, tant
 *   qu'elles n'ont pas réussi dans ce processus, puis, s'il n'y a rien à
 *   servir, la décision (`choisirSource`) sur la base, la copie et le témoin.
 * - **En marche** (un instantané de la base ou de la copie, les migrations
 *   faites) : chaque seconde, la ligne d'état seule, puis la table R1 à R9.
 *
 * Choix qui peuvent surprendre :
 * - PR04-D25 : l'horloge et les minuteries sont injectées ; les tests les
 *   avancent à la main, base comprise (F15) ;
 * - PR04-D33 : chaque minuterie attrape toute exception à sa frontière : le
 *   journal avec la pile, l'instantané gardé, la cause `erreur-interne`, que
 *   la minuterie suivante efface si elle passe ; un chargement complet est
 *   abandonné au bout de 30 s ;
 * - PR04-D13 : une requête à la fois ; le rechargement après une publication
 *   (`recharger`, appelé par `appliquer`, PR-07-2) attend celle qui tourne ;
 * - la table de la seconde (R1 à R9, R8, PR04-D70, PR04-D77, PR04-D83) est dans
 *   `rechargement.ts` ; PR04-D71 : `lecture-refusee` s'efface à R5 et à
 *   chaque échange, `deux-contenus` à chaque échange sans conflit de la copie ;
 * - revue 1 de PR-04b-2 : `recharger` du couple servi rend servi sans lire
 *   (M1), dit l'issue de sa propre lecture (F-1), et, de rien à un
 *   instantané, remplace l'essai de 30 s par la seconde (F-3) ;
 *   `migration-echec` reste tant que les migrations n'ont pas réussi (F-2) ;
 * - PR04-D72 (16/11) : une migration qui échoue avant toute requête (la
 *   connexion, la session) range la base dans *injoignable* (`base-perdue`),
 *   une autre dans *migration-échec* ;
 * - PR04-D8 et PR04-D76 : une base en avance sur le code se lit ; seules les
 *   publications sont refusées (`publicationsPermises`), sans cause ;
 * - PR04-D75 : `demarrage` est une cause tant que la première décision n'est
 *   pas prise ; `erreur-interne` s'efface à la minuterie suivante qui passe ;
 * - le précédent est gardé 15 min après l'échange, puis relâché ; un
 *   troisième le remplace, et la minuterie du remplacé est annulée (revue 1,
 *   M2 : au plus deux en mémoire, plus celui qui se charge, `03` § 8.1).
 */
import { EMPREINTE_VIDE } from '../../lib/catalog/empreinte.ts';
import { CAUSES, choisirSource } from './demarrage.ts';
import type { Decision, EntreeBase, EntreeCopie } from './demarrage.ts';
import type { CopieLue, TemoinLu } from './donneesSite.ts';
import type { Instantane } from './instantane.ts';
import { actionDeLaSeconde, CAUSES_R5, DELAI_CHARGEMENT, estAttendu, lireBase, lireCopieVerifiee, meme } from './rechargement.ts';
import type { AccesBase, Couple, Lue } from './rechargement.ts';

export { DELAI_CHARGEMENT } from './rechargement.ts';
export type { AccesBase, Couple, LecturePublication, LigneEtat, ResultatMigrer } from './rechargement.ts';

export const RECHARGEMENT = 1_000;
export const NOUVEL_ESSAI = 30_000;
export const PRECEDENT_GARDE = 15 * 60_000;

/** Les causes du service : celles de la décision au démarrage, puis celles de la marche. */
export const CAUSES_SERVICE = [...CAUSES, 'sans-ligne-d-etat', 'erreur-interne', 'demarrage'] as const;
export type CauseService = (typeof CAUSES_SERVICE)[number];

export interface Minuteries {
  /** Appelle `fn` dans `ms` millisecondes ; rend de quoi l'annuler. */
  planifier(ms: number, fn: () => Promise<void>): () => void;
}
export interface Journal {
  info(message: string): void;
  erreur(message: string, erreur: unknown): void;
}
export interface OptionsService {
  /** L'identifiant de la source servie. */
  source: string;
  acces?: AccesBase;
  lireTemoin?: () => Promise<TemoinLu>;
  lireCopie?: () => Promise<CopieLue>;
  maintenant?: () => number;
  minuteries?: Minuteries;
  journal?: Journal;
}
export interface Etat {
  etat: 'ok' | 'degrade' | 'vide';
  causes: { cause: CauseService; motif: string }[];
}
export type Rechargement = { statut: 'servi'; instantane: Instantane } | { statut: 'refuse'; motif: string };

/** Les minuteries du processus (`setTimeout`, sans retenir sa sortie) ; la publication s'en sert aussi (F2). */
export const MINUTERIES: Minuteries = {
  planifier(ms, fn) {
    const t = setTimeout(() => void fn(), ms);
    t.unref();
    return () => clearTimeout(t);
  },
};
export const JOURNAL: Journal = { info: (m) => console.log(m), erreur: (m, e) => console.error(m, e) };
const court = (c: Couple): string => `${c.numero} (${c.empreinte.slice(0, 8)})`;

type Precedent = { instantane: Instantane; jusqua: number; annuler: (() => void) | null };
type Issue = { statut: 'pris' } | { statut: 'refuse' | 'perdue'; motif: string };


export class ServiceCatalogue {
  readonly id: string;
  readonly #o: OptionsService;
  readonly #maintenant: () => number;
  readonly #minuteries: Minuteries;
  readonly #journal: Journal;
  #courant: Instantane | null = null;
  #precedent: Precedent | null = null;
  /** La minuterie de la seconde ou de l'essai qui vient (revue 1, F-3). */
  #suivante: (() => void) | null = null;
  /** Le couple dont la lecture complète a échoué, et l'heure de la suivante (PR04-D83). */
  #panne: { couple: Couple; jusqua: number } | null = null;
  #causes = new Map<CauseService, string>([['demarrage', 'le service démarre']]);
  #vide = false;
  #migre = false;
  #permises = false;
  #temoin: TemoinLu | null = null;
  #refuse: Couple | null = null;
  #max = 0;
  #file: Promise<unknown> = Promise.resolve();
  #annulations = new Set<() => void>();
  #arrete = false;

  constructor(o: OptionsService) {
    if (!o.acces || !o.lireTemoin || !o.lireCopie) throw new TypeError('ServiceCatalogue : le service demande ses lecteurs');
    this.#o = o;
    this.id = o.source;
    this.#maintenant = o.maintenant ?? Date.now;
    this.#minuteries = o.minuteries ?? MINUTERIES;
    this.#journal = o.journal ?? JOURNAL;
  }

  /** L'instantané servi, ou rien (503). Une requête le lit une seule fois (I-1). */
  courant(): Instantane | null { return this.#courant; }

  /** L'état public : l'union des causes (PR04-D26). */
  etat(): Etat {
    const causes = CAUSES_SERVICE.filter((c) => this.#causes.has(c)).map((cause) => ({ cause, motif: this.#causes.get(cause) as string }));
    return { etat: causes.length > 0 ? 'degrade' : this.#vide ? 'vide' : 'ok', causes };
  }

  enDemarrage(): boolean { return this.#causes.has('demarrage'); }

  /** Ce que `/.well-known/reco-publication` dit sans instantané (PR04-D16). */
  publicationVide(): { numero: 0; empreinte: string; source: 'base' } {
    return { numero: 0, empreinte: EMPREINTE_VIDE, source: 'base' };
  }

  /** Le plus grand numéro servi par ce processus (`03` § 4.1, étape 2 bis). */
  numeroServiMax(): number { return this.#max; }

  /** Le dernier témoin lu (au démarrage, puis à chaque échange). */
  temoin(): TemoinLu | null { return this.#temoin; }

  /** Faux tant que les migrations n'ont pas réussi, ou si la base est en avance sur le code (PR04-D8). */
  publicationsPermises(): boolean { return this.#permises; }

  /**
   * La capture d'une requête (I-1, PR06-D14) : le courant, et le précédent
   * seulement s'il est encore gardé, jugé par l'horloge du service, d'un seul
   * appel ; la résolution de `?p=` (`publication.mjs`) ne relit rien.
   */
  capture(): { courant: Instantane | null; precedent: Instantane | null } {
    const p = this.#precedent;
    return { courant: this.#courant, precedent: p && this.#maintenant() < p.jusqua ? p.instantane : null };
  }

  /** Le courant, ou le précédent encore gardé, s'il porte ce couple ; sinon rien (un `?p=` reçoit alors le 410, `publication.mjs`). */
  instantanePour(couple: Couple): Instantane | null {
    const { courant, precedent } = this.capture();
    return [courant, precedent].find((i) => i !== null && meme(i, couple)) ?? null;
  }

  /** La première décision, puis les minuteries. */
  async demarrer(): Promise<void> {
    await this.#frontiere('démarrage', () => this.#exclusif(() => this.#essai()));
    this.#effacer('demarrage');
    this.#suite();
  }

  /** Arrête les minuteries (fermeture du serveur, tests). */
  arreter(): void {
    this.#arrete = true;
    for (const annuler of this.#annulations) annuler();
    this.#annulations.clear();
  }

  /** Attend que la requête en cours finisse (tests). */
  async inactif(): Promise<void> { await this.#file; }

  /**
   * Après un COMMIT (PR-07, `03` § 4.1, étape 10) : attend le chargement en
   * cours, puis lit tout de suite, sous les mêmes règles que la marche.
   */
  recharger(couple: Couple): Promise<Rechargement> {
    return this.#exclusif(async () => {
      const refus = (motif: string): Rechargement => ({ statut: 'refuse', motif });
      const servi = (): Rechargement | null => (this.#courant && meme(this.#courant, couple) ? { statut: 'servi', instantane: this.#courant } : null);
      // Revue 1 (M1) : le couple déjà servi, après l'attente, ne se relit pas.
      const deja = servi();
      if (deja) return deja;
      if (!this.#migre) return refus('le service ne lit pas la base : migrations non faites');
      if (this.#refuse && meme(this.#refuse, couple)) return refus(`le couple ${court(couple)} a déjà été refusé (R8)`);
      if (this.#courant === null) {
        const d = await this.#decider();
        // Revue 1 (F-3) : quelque chose à servir, la seconde remplace l'essai de 30 s.
        const c = this.#courant;
        if (c === null) return refus(`rien à servir : ${d.motif as string}`); // une décision sans rien à servir a toujours son motif (DEM-T)
        this.#suite();
        return servi() ?? refus(`la base a rendu ${court(c)}, désormais servi`);
      }
      // Revue 1 (F-1) : l'issue de cette lecture, jamais un ancien motif.
      const issue = await this.#chargerEtEchanger(this.#courant, couple);
      const c = this.#courant;
      return servi() ?? refus(issue.statut === 'pris' ? `la base a rendu ${court(c)}, plus récent, désormais servi` : issue.motif);
    });
  }

  #exclusif<T>(fn: () => Promise<T>): Promise<T> {
    const suite = this.#file.then(fn);
    this.#file = suite.catch(() => undefined);
    return suite;
  }

  async #frontiere(nom: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      this.#effacer('erreur-interne');
    } catch (e) {
      this.#journal.erreur(`[catalogue] ${nom} : erreur interne, l’instantané est gardé`, e);
      this.#poser('erreur-interne', `${nom} : exception, voir le journal`);
    }
  }

  /** Rend l'annulation de la minuterie, ou `null` si le service est arrêté (rien n'est planifié). */
  #planifier(ms: number, nom: string, fn: () => Promise<void>, puis?: () => void): (() => void) | null {
    if (this.#arrete) return null;
    const annuler = this.#minuteries.planifier(ms, async () => {
      this.#annulations.delete(annuler);
      await this.#frontiere(nom, () => this.#exclusif(fn));
      puis?.();
    });
    this.#annulations.add(annuler);
    return () => {
      annuler();
      this.#annulations.delete(annuler);
    };
  }

  /** La minuterie suivante : la seconde en marche, sinon le nouvel essai. */
  #suite(): void {
    this.#suivante?.();
    this.#suivante = this.#courant && this.#migre
      ? this.#planifier(RECHARGEMENT, 'rechargement', () => this.#verifier(), () => this.#suite())
      : this.#planifier(NOUVEL_ESSAI, 'nouvel essai', () => this.#essai(), () => this.#suite());
  }

  #poser(cause: CauseService, motif: string): void {
    if (!this.#causes.has(cause)) this.#journal.info(`[catalogue] + ${cause} : ${motif}`);
    this.#causes.set(cause, motif);
  }

  #effacer(cause: CauseService): void {
    if (this.#causes.delete(cause)) this.#journal.info(`[catalogue] − ${cause}`);
  }

  #servir(i: Instantane): void {
    this.#courant = i;
    this.#max = Math.max(this.#max, i.numero);
    // PR10-D7 (24/11/2026) : servie quand même ; ces images ne s'afficheront pas.
    if (i.vignettesAmbigues.length > 0) this.#journal.info(`[catalogue] n° ${i.numero} : vignettes sous plusieurs SHA-256, hors de l’index (PR10-D7) : ${i.vignettesAmbigues.join(', ')}`);
  }

  #appliquer(d: Decision, servi: Instantane | null): void {
    // Revue 1 (F-2) : `migration-echec` reste tant que les migrations n'ont pas réussi.
    const garder = (c: CauseService): boolean => c === 'demarrage' || c === 'erreur-interne' || (c === 'migration-echec' && !this.#migre);
    for (const c of [...this.#causes.keys()]) if (!d.causes.some((x) => x.cause === c) && !garder(c)) this.#effacer(c);
    for (const { cause, motif } of d.causes) this.#poser(cause, motif);
    this.#vide = d.etat === 'vide';
    if (servi) this.#servir(servi);
    const quoi = servi ? `sert ${servi.origine} ${servi.numero}` : 'rien à servir (503)';
    this.#journal.info(`[catalogue] décision, ligne ${d.ligne} : ${quoi}, état ${d.etat}${d.motif ? ` (${d.motif})` : ''}`);
  }

  /** Les migrations, tant qu'elles n'ont pas réussi ; puis la décision, s'il n'y a rien à servir. */
  async #essai(): Promise<void> {
    let base: EntreeBase | undefined;
    if (!this.#migre) {
      const m = await (this.#o.acces as AccesBase).migrer();
      if (!('motif' in m)) {
        this.#migre = true;
        this.#permises = m.statut === 'ok';
        if (m.statut === 'base-en-avance') this.#journal.info('[catalogue] la base est en avance sur le code : lue, publications refusées (PR04-D8)');
        this.#effacer('migration-echec');
      } else {
        base = { classe: m.statut === 'injoignable' ? 'injoignable' : 'migration-echec', motif: m.motif };
        if (this.#courant) this.#poser(m.statut === 'injoignable' ? 'base-perdue' : 'migration-echec', m.motif);
      }
    }
    if (this.#courant === null) await this.#decider(base);
  }

  /** La table du § 4.2 de l'annexe, sur les trois entrées relues. */
  async #decider(base?: EntreeBase): Promise<Decision> {
    const b: Lue = base ? { entree: base } : await this.#lireBase();
    const temoin = await (this.#o.lireTemoin as () => Promise<TemoinLu>)();
    const copie = await this.#lireCopie();
    this.#temoin = temoin;
    const d = choisirSource({ source: 'base', base: b.entree, copie: copie.entree, temoin });
    this.#appliquer(d, d.servi === 'base' ? (b.instantane as Instantane) : d.servi === 'copie' ? (copie.instantane as Instantane) : null);
    return d;
  }

  #lireBase(): Promise<Lue> {
    return lireBase((this.#o.acces as AccesBase).lirePublication(), this.id, this.#maintenant, (p, enRetard) => this.#borner(p, enRetard));
  }

  #lireCopie(): Promise<{ entree: EntreeCopie; instantane?: Instantane }> {
    return lireCopieVerifiee((this.#o.lireCopie as () => Promise<CopieLue>)(), this.id, this.#maintenant);
  }

  #borner<T>(p: Promise<T>, enRetard: T): Promise<T> {
    return new Promise<T>((resoudre, rejeter) => {
      const annuler = this.#minuteries.planifier(DELAI_CHARGEMENT, async () => resoudre(enRetard));
      p.then((v) => { annuler(); resoudre(v); }, (e: unknown) => { annuler(); rejeter(e); });
    });
  }

  /** La seconde : la ligne d'état seule, puis R1 à R9 (annexe § 6). */
  async #verifier(): Promise<void> {
    const servi = this.#courant as Instantane;
    const l = await (this.#o.acces as AccesBase).lireEtat();
    const { action, oublier } = actionDeLaSeconde(l, servi, this.#refuse, this.#panne, this.#maintenant(), this.id);
    if (oublier) this.#refuse = null;
    if (action.faire === 'poser') this.#poser(action.cause, action.motif);
    else if (action.faire === 'effacer-r5') for (const c of CAUSES_R5) this.#effacer(c);
    else if (action.faire === 'lire') await this.#chargerEtEchanger(servi, action.demande);
  }

  /** La lecture complète, puis l'échange si elle est bonne ; sinon le refus (PR04-D35, PR04-D70, PR04-D83). */
  async #chargerEtEchanger(servi: Instantane, demande: Couple): Promise<Issue> {
    const b = await this.#lireBase();
    if (b.entree.classe === 'injoignable') {
      // PR04-D83 : une panne ne mémorise rien, mais ce couple ne se relit qu'après 30 s.
      this.#panne = { couple: { numero: demande.numero, empreinte: demande.empreinte }, jusqua: this.#maintenant() + NOUVEL_ESSAI };
      this.#poser('base-perdue', b.entree.motif);
      return { statut: 'perdue', motif: b.entree.motif };
    }
    this.#panne = null;
    const i = b.instantane;
    if (i !== undefined && estAttendu(i, servi)) {
      await this.#echanger(i);
      return { statut: 'pris' };
    }
    // Le couple que la lecture a rendu ; une lecture invalide n'en rend pas : celui qui était demandé.
    const couple = b.lu ?? demande;
    const motif = b.entree.classe === 'invalide' ? b.entree.motif
      : `la lecture complète rend ${court(couple)}, ni plus récent que le servi ${court(servi)}, ni la base de la copie servie`;
    // Revue 1 (M1) : un refus ne compte que pour un couple que la seconde relirait.
    if (estAttendu(couple, servi)) {
      this.#refuse = { numero: couple.numero, empreinte: couple.empreinte };
      this.#poser('lecture-refusee', motif);
    }
    return { statut: 'refuse', motif };
  }

  async #echanger(i: Instantane): Promise<void> {
    const ancien = this.#courant as Instantane;
    // Revue 1 (M2) : un précédent remplacé est relâché tout de suite, sa minuterie annulée (`03` § 8.1 : deux au plus).
    this.#precedent?.annuler?.();
    // Tour 2 (F10) : une minuterie déjà tirée, qui attend derrière un échange, n'efface que son précédent.
    const p: Precedent = { instantane: ancien, jusqua: this.#maintenant() + PRECEDENT_GARDE, annuler: null };
    p.annuler = this.#planifier(PRECEDENT_GARDE, 'précédent', async () => { if (this.#precedent === p) this.#precedent = null; });
    this.#precedent = p;
    this.#servir(i);
    this.#refuse = null;
    for (const c of ['origine-copie', ...CAUSES_R5] as const) this.#effacer(c);
    this.#journal.info(`[catalogue] échange : sert ${i.origine} ${court(i)}, après ${ancien.origine} ${court(ancien)}`);
    // En marche, le témoin et la copie ne décident rien : ils mettent à jour leurs seules causes.
    const t = await (this.#o.lireTemoin as () => Promise<TemoinLu>)();
    const c = (await this.#lireCopie()).entree;
    this.#temoin = t;
    if (t.classe === 'illisible') this.#poser('temoin-illisible', t.motif);
    else this.#effacer('temoin-illisible');
    if (c.classe === 'illisible') this.#poser('copie-illisible', c.motif);
    else this.#effacer('copie-illisible');
    if (c.classe === 'integre' && t.classe !== 'lu') this.#poser('temoin-perdu', `copie ${c.numero} sans témoin lisible`);
    else this.#effacer('temoin-perdu');
    if (!(c.classe === 'integre' && c.numero === i.numero && c.empreinte !== i.empreinte)) this.#effacer('deux-contenus');
  }
}
