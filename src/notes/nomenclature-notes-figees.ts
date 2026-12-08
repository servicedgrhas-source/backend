import { lieuNaissanceEnrolement } from '../enrolement/lieux-naissance';
import { specialiteEnrolement } from '../enrolement/specialites';

/**
 * Nomenclature dans le texte figé des notes validées ou signées (08/12/2026). Hors du dossier des
 * migrations : TypeORM prend pour une migration tout ce qu'un fichier de migration exporte.
 */
const DEPS = '(NKÉNI-ALIMA|NKENI-ALIMA|DJOUÉ-LÉFINI|DJOUE-LEFINI|CONGO-OUBANGUI)';
const TITRE = new RegExp(`\\bDEPARTEMENT( SCOLAIRE)? DU ${DEPS}`, 'g');
const LIRE = /\bdépartement du (Nkéni-Alima|Djoué-Léfini|Congo-Oubangui)/g;

const texte = (s: string) =>
  s.replace(TITRE, 'DEPARTEMENT$1 DE $2').replace(LIRE, 'département de $1');

/** Les textes, partout dans la note (titres, « LIRE », en-tête…). */
const marcher = (v: unknown): unknown => {
  if (typeof v === 'string') return texte(v);
  if (Array.isArray(v)) return v.map(marcher);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, marcher(x)]));
};

/** Le contenu figé corrigé (le même objet s'il n'y a rien à changer). */
export function corrigerContenuFige(contenu: unknown, module: string): unknown {
  if (!contenu || typeof contenu !== 'object' || Array.isArray(contenu)) return contenu;
  const apres = marcher(contenu) as Record<string, unknown>;
  // Notes d'enrôlement : chaque personne (sections › lignes ; l'en-tête a aussi un « lieu »)
  if (module === 'ENROLEMENT' && Array.isArray(apres.sections))
    apres.sections = (apres.sections as Record<string, unknown>[]).map((s) =>
      s && Array.isArray(s.lignes)
        ? {
            ...s,
            lignes: (s.lignes as Record<string, unknown>[]).map((l) => ({
              ...l,
              ...(typeof l.lieu === 'string' ? { lieu: lieuNaissanceEnrolement(l.lieu) ?? l.lieu } : {}),
              ...(typeof l.specialite === 'string'
                ? { specialite: specialiteEnrolement(l.specialite) ?? l.specialite }
                : {}),
            })),
          }
        : s,
    );
  return JSON.stringify(apres) === JSON.stringify(contenu) ? contenu : apres;
}

