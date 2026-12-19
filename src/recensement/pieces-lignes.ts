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

/** Où est passée chaque ligne (numéros à partir de 1) ; null : elle n'est plus dans le tableau. */
export function lignesSuivies(
  avant: LigneTableau[],
  apres: LigneTableau[],
): Map<number, number | null> {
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
      b.map((y, j) => ({ i, j, n: y.filter((v) => x.includes(v)).length })),
    )
    .filter((p) => p.n > 0)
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
