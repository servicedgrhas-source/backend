/**
 * Un long calcul rend la main de temps en temps : pendant ce temps, le serveur répond aux autres
 * demandes (23/12/2026 : un enregistrement attendait 8 secondes la fin du contrôle de toute la base).
 * À appeler dans la boucle : `const souffler = souffle(); for (…) { await souffler(); … }`.
 */
export function souffle(trancheMs = 10) {
  let debut = Date.now();
  return async () => {
    if (Date.now() - debut < trancheMs) return;
    await new Promise<void>((r) => setImmediate(r));
    debut = Date.now();
  };
}
