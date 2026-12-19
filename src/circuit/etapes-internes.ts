/** Les types de l'organigramme de la DGRHAS, où passent les étapes internes d'une demande. */
export const TYPES_INTERNES = [
  'BUREAU_DGRHAS',
  'SERVICE_DGRHAS',
  'DIRECTION_DGRHAS',
  'DGRHAS',
];

interface UniteInterne {
  id: number;
  type: string;
  sigle: string;
  parentId: number | null;
  actif: boolean;
}

/**
 * Les unités d'un circuit écrit en sigles (« BS → DRSC → DGRHAS »). Chaque direction centrale a son
 * Bureau du Secrétariat, tous au sigle BS (19/12/2026) : quand un sigle sert plusieurs fois, l'étape
 * est l'unité placée sous la suivante (le BS de la DRSC, pas celui de la DFC). Un sigle absent de
 * l'organigramme est passé.
 */
export function unitesDesEtapes<T extends UniteInterne>(
  sigles: string[],
  structures: T[],
): T[] {
  const internes = structures.filter(
    (s) => s.actif && TYPES_INTERNES.includes(s.type),
  );
  const parId = new Map(internes.map((s) => [s.id, s]));
  const sous = (s: T, haut: T) => {
    for (
      let x = s.parentId ? parId.get(s.parentId) : undefined, k = 0;
      x && k < 10;
      x = x.parentId ? parId.get(x.parentId) : undefined, k++
    )
      if (x.id === haut.id) return true;
    return false;
  };
  // De la fin (la DGRHAS) vers l'entrée : l'étape d'après est connue quand on choisit
  const trouvees: T[] = [];
  for (const sigle of [...sigles].reverse()) {
    const choix = internes.filter((s) => s.sigle === sigle);
    const suivante = trouvees[0];
    const s =
      (suivante && choix.find((x) => sous(x, suivante))) ?? choix[0] ?? null;
    if (s) trouvees.unshift(s);
  }
  return trouvees;
}
