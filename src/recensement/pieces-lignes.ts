/**
 * Les pièces d'une ligne de tableau (19/12/2026) : l'acte de naissance du 2e enfant, la note de la 3e
 * affectation. Elles portent le numéro de leur ligne ; quand une ligne est retirée, ajoutée au milieu
 * ou déplacée, la pièce doit rester devant la même ligne, pas devant celle qui a pris sa place.
 */
type LigneTableau = Record<string, unknown>;

const cases = (l: LigneTableau) =>
  Object.entries(l ?? {})
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`);

/**
 * Cases que des frères et sœurs ont en commun : elles ne disent pas que c'est le même enfant. Un
 * enfant retiré puis un autre ajouté : l'acte du premier ne passe pas au second (23/12/2026). De même
 * « nationale », « occupe encore ce poste », « pas de rectificatif » : deux lignes peuvent le dire (29/12/2026).
 */
const PARTAGEES =
  /^((PERE|MERE|A_CHARGE|SEXE|LIEU_NAISSANCE|NIVEAU|EN_COURS)=|RECTIFICATIF="(Oui|Non)")/i;

/**
 * Ce que le téléphone a vu faire : combien de lignes il avait reçues, et lesquelles restent, dans
 * l'ordre (les lignes ajoutées sont toujours après). Une promotion retirée puis une autre ajoutée
 * ressemble à une correction : lui seul sait que l'ancien arrêté n'est pas celui de la nouvelle.
 */
export interface SuiteLignes {
  sur: number;
  restent: number[];
}
const croyable = (d: SuiteLignes | undefined, avant: number, apres: number) =>
  !!d &&
  d.sur === avant &&
  Array.isArray(d.restent) &&
  d.restent.length <= apres &&
  d.restent.every(
    (n, i) =>
      Number.isInteger(n) &&
      n >= 1 &&
      n <= avant &&
      n > (d.restent[i - 1] ?? 0),
  );

const jourDe = (v: unknown): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  const fr = /(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : '';
};

/**
 * Les lignes (à partir de 1) de la promotion la plus récente : leur arrêté scanné vaut « l'arrêté de
 * la dernière promotion », sans le scanner deux fois (20/12/2026). La date est celle de la ligne,
 * sinon celle de son acte. Rien si la fiche connaît une promotion plus récente que la liste. La même
 * règle est sur le téléphone : frontend/lib/dernier-arrete.ts.
 */
export function dernieresPromotions(donnees: LigneTableau): number[] {
  const lignes = Array.isArray(donnees.PROMOTIONS)
    ? (donnees.PROMOTIONS as LigneTableau[])
    : [];
  const dates = lignes.map((l) => jourDe(l?.DATE) || jourDe(l?.TEXTE));
  const derniere = [...dates].sort().at(-1) ?? '';
  if (!derniere) return lignes.length === 1 ? [1] : [];
  if (jourDe(donnees.DATE_GRADE) > derniere) return [];
  return dates.flatMap((d, i) => (d === derniere ? [i + 1] : []));
}

/** Où est passée chaque ligne (numéros à partir de 1) ; null : elle n'est plus dans le tableau. */
export function lignesSuivies(
  avant: LigneTableau[],
  apres: LigneTableau[],
  dit?: SuiteLignes,
): Map<number, number | null> {
  if (dit && croyable(dit, avant.length, apres.length))
    return new Map(
      avant.map((_, i) => [i + 1, dit.restent.indexOf(i + 1) + 1 || null]),
    );
  const a = avant.map(cases);
  const b = apres.map(cases);
  const suite = new Map<number, number | null>();
  const pris = new Set<number>();
  const poser = (i: number, j: number) => {
    suite.set(i + 1, j + 1);
    pris.add(j);
  };
  // 1. La ligne restée la même, à sa place d'abord
  const pareilles = (i: number, j: number) => a[i].join('|') === b[j].join('|');
  a.forEach((_, i) => {
    if (i < b.length && pareilles(i, i)) poser(i, i);
  });
  a.forEach((_, i) => {
    if (suite.has(i + 1)) return;
    const j = b.findIndex((_x, k) => !pris.has(k) && pareilles(i, k));
    if (j >= 0) poser(i, j);
  });
  // 2. La ligne corrigée : celle qui garde le plus de cases
  const proches = a
    .flatMap((x, i) =>
      b.map((y, j) => {
        const communes = y.filter((v) => x.includes(v));
        return {
          i,
          j,
          n: communes.length,
          sienne: communes.some((v) => !PARTAGEES.test(v)),
        };
      }),
    )
    .filter((p) => p.sienne)
    .sort((x, y) => y.n - x.n || Math.abs(x.i - x.j) - Math.abs(y.i - y.j));
  for (const p of proches)
    if (!suite.has(p.i + 1) && !pris.has(p.j)) poser(p.i, p.j);
  // 3. Aucune ligne de moins : la même place (tout a été réécrit) ; sinon elle a été retirée
  a.forEach((_, i) => {
    if (suite.has(i + 1)) return;
    if (b.length >= a.length && i < b.length && !pris.has(i)) poser(i, i);
    else suite.set(i + 1, null);
  });
  return suite;
}
