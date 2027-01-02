/**
 * Les ports de test du publieur (plan PR-07v § 3, PR07v-D48) : un enregistreur des alertes et des
 * compteurs en mémoire, écrit ici et non tiré des ports réels (le code testé, F6).
 */
import type { Ports } from '../../src/publieur/ports.ts';

export interface PortsDeTest extends Ports {
  /** Les alertes reçues, « cause : texte », dans l'ordre. */
  vues: string[];
  /** 07v-4c (D161) : celles que le port réel enverrait au salon (`auSalon` pas faux). */
  salon: string[];
  comptes: Map<string, number>;
}

export function portsDeTest(): PortsDeTest {
  const vues: string[] = [];
  const salon: string[] = [];
  const comptes = new Map<string, number>();
  return {
    vues,
    salon,
    comptes,
    alertes: { signaler: (cause, texte, auSalon) => (vues.push(`${cause} : ${texte}`), auSalon !== false && salon.push(`${cause} : ${texte}`), true) },
    compteurs: {
      monter(cause) {
        comptes.set(cause, (comptes.get(cause) ?? 0) + 1);
        return comptes.get(cause) as number;
      },
      remettre: (cause) => void comptes.delete(cause),
      causes: () => [...comptes.keys()],
    },
  };
}
