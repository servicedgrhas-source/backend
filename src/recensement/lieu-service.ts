/**
 * Le lieu de service d'une fiche rattachée : le nom de sa structure (« DDEPPSA Pool » pour une
 * direction départementale, DG, 24/10/2026). La même règle que le déclencheur lieu_suit_structure de
 * la base (migration LieuSuitLaStructure, 29/11/2026).
 */
export function lieuDeLaStructure(s: {
  type: string;
  nom: string;
  sigle?: string | null;
}) {
  return s.type === 'DDEPPSA' ? s.sigle?.trim() || s.nom : s.nom;
}
