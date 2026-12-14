/**
 * Une école dépend de l'inspection de son cycle (DG, 14/12/2026) : un CEG d'une ICEG, un lycée d'une
 * ILZ, une école préscolaire d'une IP, une école primaire d'une IEPA. L'IEPA gère aussi
 * l'alphabétisation (Enseignement Primaire et Alphabétisation).
 */
import { PREFIXES_INSPECTION } from './catalogue';

/** Cycle de l'inspection qui gère une école de ce cycle. */
export function cycleInspectionDe(cycleEcole: string | null | undefined) {
  if (!cycleEcole) return null;
  return cycleEcole === 'ALPHABETISATION' ? 'PRIMAIRE' : cycleEcole;
}

/** Préfixe de l'inspection attendue (« ICEG » pour un CEG). */
export function prefixeAttendu(cycleEcole: string | null | undefined) {
  const c = cycleInspectionDe(cycleEcole);
  return c ? (PREFIXES_INSPECTION[c]?.prefixe ?? null) : null;
}

/** Vrai si l'inspection peut gérer l'école (cycle inconnu d'un côté : on ne juge pas). */
export function inspectionConvient(
  cycleEcole: string | null | undefined,
  cycleInspection: string | null | undefined,
) {
  if (!cycleEcole || !cycleInspection) return true;
  // Une inspection « de l'alphabétisation » est une IEPA à fondre (« Inspections à fondre »)
  if (cycleEcole === 'ALPHABETISATION' && cycleInspection === 'ALPHABETISATION')
    return true;
  return cycleInspectionDe(cycleEcole) === cycleInspection;
}

/** « ICEG » ou « inspection du collège » : pour les messages. */
export function inspectionAttendueLisible(cycleEcole: string | null) {
  const p = prefixeAttendu(cycleEcole);
  return p ?? 'inspection de son cycle';
}

/** « du collège », « du lycée » : pour les messages. */
export function duCycle(cycle: string | null | undefined) {
  return (
    {
      PRESCOLAIRE: 'du préscolaire',
      PRIMAIRE: 'du primaire',
      COLLEGE: 'du collège',
      LYCEE: 'du lycée',
      ALPHABETISATION: 'de l’alphabétisation',
    }[cycle ?? ''] ?? 'de ce cycle'
  );
}
