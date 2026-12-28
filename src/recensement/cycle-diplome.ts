import { cleCompacte, normaliser } from '../common/texte';

/**
 * Le cycle du diplôme professionnel actuel (28/12/2026) : celui que la table des diplômes de la
 * DGRHAS lui donne (CAPES : lycée, licence : collège…). Le système le met d'office, on peut toujours
 * en choisir un autre. Un diplôme qui existe dans deux cycles (« CFEEN » : primaire ou préscolaire)
 * ou que la table ne connaît pas n'en reçoit aucun : il se choisit.
 *
 * Ce n'est pas le cycle où l'agent travaille (rubrique « Cycle »). Le téléphone et la fiche du bureau
 * suivent la même règle (frontend : lib/cycle-diplome.ts).
 */
export interface CycleDUnDiplome {
  /** Le diplôme, en lettres et chiffres seulement : il reconnaît aussi tout ce qui commence par lui. */
  ecrit: string;
  /** Son cycle ; null : à choisir. */
  cycle: string | null;
}

/** Chaque façon d'écrire un diplôme de la table, avec son cycle. */
export function cyclesDesDiplomes(
  regles: { cycle: string; ecritures: string[] }[],
): CycleDUnDiplome[] {
  const ecrits = regles.map((r) => ({
    cycle: r.cycle,
    noms: (r.ecritures ?? []).map(normaliser).filter((x) => cleCompacte(x)),
  }));
  // « CFEEN-Préscolaire » précise « CFEEN » ; « BEPC » n'est pas un « BEP » précisé
  const precise = (long: string, court: string) =>
    long.length > court.length &&
    long.startsWith(court) &&
    !/[A-Z0-9]/.test(long[court.length]);
  return ecrits.flatMap((r) => {
    // Un nom que deux cycles précisent chacun (« CFEEN primaire », « CFEEN préscolaire ») ne dit pas,
    // écrit seul, duquel il s'agit
    const vagues = r.noms.filter(
      (n) =>
        r.noms.some((y) => precise(y, n)) &&
        ecrits.some(
          (x) => x.cycle !== r.cycle && x.noms.some((y) => precise(y, n)),
        ),
    );
    return r.noms.map((n) => ({
      ecrit: cleCompacte(n),
      cycle:
        !vagues.length || vagues.some((v) => precise(n, v)) ? r.cycle : null,
    }));
  });
}

/** Le cycle de ce diplôme (l'écriture la plus longue l'emporte) ; null : à choisir. */
export function cycleDuDiplome(
  cycles: CycleDUnDiplome[],
  diplome: unknown,
): string | null {
  const k = cleCompacte(diplome);
  let trouve: CycleDUnDiplome | null = null;
  if (k)
    for (const x of cycles)
      if (
        k.startsWith(x.ecrit) &&
        (!trouve || x.ecrit.length > trouve.ecrit.length)
      )
        trouve = x;
  return trouve?.cycle ?? null;
}

/** Le même diplôme, plus ou moins détaillé (« Licence », « Licence d'anglais »), ou un des deux n'est pas dit. */
export function memeDiplome(
  cycles: CycleDUnDiplome[],
  a: unknown,
  b: unknown,
): boolean {
  const x = cleCompacte(a);
  const y = cleCompacte(b);
  return (
    !x ||
    !y ||
    ((x.startsWith(y) || y.startsWith(x)) &&
      cycleDuDiplome(cycles, a) === cycleDuDiplome(cycles, b))
  );
}

/** Le diplôme change : son cycle suit ; le même diplôme garde le cycle choisi ; sans diplôme, aucun. */
export function cycleApresDiplome(
  cycles: CycleDUnDiplome[],
  avant: unknown,
  apres: unknown,
  actuel: unknown,
): string {
  if (!cleCompacte(apres)) return '';
  return typeof actuel === 'string' &&
    actuel &&
    memeDiplome(cycles, avant, apres)
    ? actuel
    : (cycleDuDiplome(cycles, apres) ?? '');
}

/**
 * Une fiche change de diplôme sans qu'on dise le cycle du nouveau (import, registre, ancienne version
 * du téléphone) : le cycle de l'ancien diplôme ne reste pas dans la fiche.
 */
export function suivreDiplome(
  cycles: CycleDUnDiplome[],
  avant: Record<string, unknown>,
  apres: Record<string, unknown>,
) {
  if (cleCompacte(avant.DIPLOME_PRO) === cleCompacte(apres.DIPLOME_PRO)) return;
  const cycle = cycleApresDiplome(
    cycles,
    avant.DIPLOME_PRO,
    apres.DIPLOME_PRO,
    avant.CYCLE_DIPLOME,
  );
  if (cycle) apres.CYCLE_DIPLOME = cycle;
  else delete apres.CYCLE_DIPLOME;
}
