/**
 * Critères de départage des candidats (DG, 14/12/2026) : à places égales, on prend d'abord
 * la vague la plus ancienne, puis (volontaires) la promotion la plus ancienne, puis la plus
 * grande ancienneté, calculée depuis la première prise de service.
 */

/** Groupes du quota : chaque groupe a ses places (volontaires, communautaires, administratifs). */
export type GroupeQuota = 'VOLONTAIRE' | 'COMMUNAUTAIRE' | 'ADMINISTRATIF';

export const GROUPES_QUOTA: GroupeQuota[] = [
  'VOLONTAIRE',
  'COMMUNAUTAIRE',
  'ADMINISTRATIF',
];

export const LIBELLE_GROUPE: Record<GroupeQuota, string> = {
  VOLONTAIRE: 'Volontaires',
  COMMUNAUTAIRE: 'Communautaires',
  ADMINISTRATIF: 'Administratifs',
};

/**
 * Groupe d'un candidat : « administratif » quand son diplôme le range dans le cycle
 * Administration ; sinon volontaire ou communautaire d'après son statut.
 */
export function groupeQuota(
  cycle: string | null | undefined,
  statut: string | null | undefined,
): GroupeQuota {
  if (/^admin/i.test(cycle ?? '')) return 'ADMINISTRATIF';
  return /^volon/i.test(statut ?? '') ? 'VOLONTAIRE' : 'COMMUNAUTAIRE';
}

/**
 * Année de promotion lue dans un texte libre (« 2019 », « AOUT 1994 », « 1998/2022 »,
 * « 20/09/2013 ») : la dernière année plausible écrite. Rien si aucune année.
 */
export function anneePromotion(v: unknown): number | null {
  if (typeof v === 'number')
    return v >= 1950 && v <= new Date().getUTCFullYear() ? v : null;
  // Une case Excel au format date : son année
  if (v instanceof Date) return anneePromotion(v.getUTCFullYear());
  const annees = [
    ...(typeof v === 'string' ? v : '').matchAll(
      /(?<!\d)(19\d{2}|20\d{2})(?!\d)/g,
    ),
  ]
    .map((m) => Number(m[1]))
    .filter((n) => n >= 1950 && n <= new Date().getUTCFullYear());
  return annees.length ? annees[annees.length - 1] : null;
}

/** Ancienneté entre la prise de service et une date (aujourd'hui par défaut), en mois révolus. */
export function ancienneteEnMois(
  datePriseService: string | null | undefined,
  au?: string,
): number | null {
  if (!datePriseService || !/^\d{4}-\d{2}-\d{2}/.test(datePriseService))
    return null;
  const [a1, m1, j1] = datePriseService.slice(0, 10).split('-').map(Number);
  const fin = au ?? new Date().toISOString().slice(0, 10);
  const [a2, m2, j2] = fin.split('-').map(Number);
  const mois = (a2 - a1) * 12 + (m2 - m1) - (j2 < j1 ? 1 : 0);
  return mois >= 0 ? mois : null;
}

/** « 5 ans et 2 mois », « 8 mois », « moins d’un mois ». */
export function texteAnciennete(mois: number | null): string | null {
  if (mois === null) return null;
  const a = Math.floor(mois / 12);
  const m = mois % 12;
  if (!a && !m) return 'moins d’un mois';
  return [a ? `${a} an${a > 1 ? 's' : ''}` : null, m ? `${m} mois` : null]
    .filter(Boolean)
    .join(' et ');
}

/** Ce qui sert à ranger un candidat dans son groupe. */
export interface CriteresCandidat {
  id: string;
  quota: number | null;
  cycle: string | null;
  statut: string | null;
  vagueNumero: number | null;
  promotion: number | null;
  datePriseService: string | null;
  numeroOrdre: number | null;
}

/** Ordre de priorité : vague, puis promotion (volontaires), puis ancienneté, puis n° d'ordre. */
export function comparerPriorite(a: CriteresCandidat, b: CriteresCandidat) {
  const vide = (x: number | null) => (x === null ? Infinity : x);
  const volontaires =
    groupeQuota(a.cycle, a.statut) === 'VOLONTAIRE' &&
    groupeQuota(b.cycle, b.statut) === 'VOLONTAIRE';
  return (
    vide(a.vagueNumero) - vide(b.vagueNumero) ||
    (volontaires ? vide(a.promotion) - vide(b.promotion) : 0) ||
    (a.datePriseService ?? '9999').localeCompare(
      b.datePriseService ?? '9999',
    ) ||
    vide(a.numeroOrdre) - vide(b.numeroOrdre)
  );
}

/** Rang de chaque candidat dans son quota, son groupe et son cycle. */
export function rangsDePriorite(liste: CriteresCandidat[]) {
  const groupes = new Map<string, CriteresCandidat[]>();
  for (const c of liste) {
    const cle = `${c.quota}|${groupeQuota(c.cycle, c.statut)}|${c.cycle ?? ''}`;
    groupes.set(cle, [...(groupes.get(cle) ?? []), c]);
  }
  const rangs = new Map<string, { rang: number; sur: number }>();
  for (const g of groupes.values())
    [...g]
      .sort(comparerPriorite)
      .forEach((c, i) => rangs.set(c.id, { rang: i + 1, sur: g.length }));
  return rangs;
}
