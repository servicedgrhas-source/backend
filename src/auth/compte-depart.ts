/** Le compte administrateur créé au démarrage du système (ADMIN_EMAIL). */
export function estCompteDeDepart(email?: string | null) {
  const depart = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  return !!depart && !!email && email.trim().toLowerCase() === depart;
}

/**
 * Régler les droits par rubrique (DG, 04/12/2026) : le compte de départ et le DG ; et les
 * administrateurs à qui l'un d'eux l'a confié (`gestionnaires`). Le compte Informatique jamais.
 */
export function peutGererDroits(
  u: {
    id: string;
    role: string;
    email?: string | null;
    informatique?: boolean;
  },
  gestionnaires: string[] = [],
) {
  if (u.informatique) return false;
  return (
    u.role === 'DG' ||
    estCompteDeDepart(u.email) ||
    (u.role === 'ADMIN' && gestionnaires.includes(u.id))
  );
}

/** Confier ou retirer ce droit : le compte de départ et le DG seulement. */
export function peutConfierDroits(u: {
  role: string;
  email?: string | null;
  informatique?: boolean;
}) {
  return !u.informatique && (u.role === 'DG' || estCompteDeDepart(u.email));
}
