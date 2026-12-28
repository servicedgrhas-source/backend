/**
 * Élèves par classe : une classe face à la norme de son cycle (Référentiels › Cycles). Règle du
 * 27/12/2026 : en dessous de la norme, déficit ; au-dessus, pléthore ; juste la norme (70 élèves
 * sur 70), normal. Rien n'est supposé : sans nombre d'élèves, la classe est « à renseigner » ; sans
 * norme pour le cycle, rien n'est dit.
 */
/** TROP : pléthore ; PEU : déficit ; null : pas de norme pour ce cycle. */
export type EtatEleves = 'TROP' | 'PEU' | 'NORMAL' | 'A_RENSEIGNER' | null;

const nombre = (v: unknown) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isInteger(n) && n > 0 ? n : null;
};

/** La norme d'élèves par classe écrite dans un cycle ; vide ou illisible : pas de norme. */
export const normeDuCycle = (
  donnees: Record<string, unknown> | null | undefined,
): number | null => nombre(donnees?.elevesMax);

export function etatEleves(
  effectif: number | null | undefined,
  norme: number | null,
): EtatEleves {
  if (norme === null) return null;
  if (effectif === null || effectif === undefined) return 'A_RENSEIGNER';
  return effectif > norme ? 'TROP' : effectif < norme ? 'PEU' : 'NORMAL';
}

/** De combien la classe est au-dessus ou en dessous de la norme, en % de la norme (deux décimales). */
export function pourcentEleves(
  effectif: number | null | undefined,
  norme: number | null,
): number | null {
  if (norme === null || effectif === null || effectif === undefined)
    return null;
  return Math.round((Math.abs(effectif - norme) / norme) * 10_000) / 100;
}

/** La norme que la DGRHAS peut écrire ; rend la cause d'un refus. */
export function refusNorme(donnees: Record<string, unknown>): string | null {
  const v = donnees.elevesMax;
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 300
    ? null
    : 'Norme d’élèves par classe : écrivez un nombre entier entre 1 et 300, ou laissez vide.';
}
