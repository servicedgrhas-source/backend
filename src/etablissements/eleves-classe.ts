/**
 * Élèves par classe (26/12/2026) : une classe a trop d'élèves (pléthore) ou peu d'élèves, d'après
 * les limites de son cycle (Référentiels › Cycles). Rien n'est supposé : sans nombre d'élèves, la
 * classe est « à renseigner » ; sans limite pour le cycle, rien n'est dit.
 */
export interface LimitesEleves {
  /** Au plus tant d'élèves : au-delà, pléthore. */
  max: number | null;
  /** En dessous de ce nombre : peu d'élèves. */
  peu: number | null;
}
export type EtatEleves = 'TROP' | 'PEU' | 'NORMAL' | 'A_RENSEIGNER' | null;

const nombre = (v: unknown) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isInteger(n) && n > 0 ? n : null;
};

/** Les limites écrites dans un cycle ; vides ou illisibles : pas de limite. */
export const limitesDuCycle = (
  donnees: Record<string, unknown> | null | undefined,
): LimitesEleves => ({
  max: nombre(donnees?.elevesMax),
  peu: nombre(donnees?.elevesPeu),
});

export function etatEleves(
  effectif: number | null | undefined,
  l: LimitesEleves,
): EtatEleves {
  if (l.max === null && l.peu === null) return null;
  if (effectif === null || effectif === undefined) return 'A_RENSEIGNER';
  if (l.max !== null && effectif > l.max) return 'TROP';
  if (l.peu !== null && effectif < l.peu) return 'PEU';
  return 'NORMAL';
}

/** Ce que la DGRHAS peut écrire comme limites ; rend la cause d'un refus. */
export function refusLimites(donnees: Record<string, unknown>): string | null {
  const lire = (cle: string) => {
    const v = donnees[cle];
    return v === undefined || v === null || v === '' ? null : Number(v);
  };
  const max = lire('elevesMax');
  const peu = lire('elevesPeu');
  for (const n of [max, peu])
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 300))
      return 'Élèves par classe : écrivez un nombre entier entre 1 et 300, ou laissez vide.';
  if (max !== null && peu !== null && peu >= max)
    return `Peu d’élèves (moins de ${peu}) doit rester plus petit que la limite de la classe (${max} élèves).`;
  return null;
}
