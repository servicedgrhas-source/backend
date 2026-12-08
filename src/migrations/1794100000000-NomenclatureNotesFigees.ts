import { MigrationInterface, QueryRunner } from 'typeorm';
import { lieuNaissanceEnrolement } from '../enrolement/lieux-naissance';
import { specialiteEnrolement } from '../enrolement/specialites';

/**
 * Le texte d'une note validée ou signée est figé (« contenu ») : les corrections de nomenclature du
 * 08/12/2026 ne s'y voyaient pas. Le DG les veut partout, que la note soit signée, validée ou non :
 *
 * - « DEPARTEMENT DE NKÉNI-ALIMA », « DE DJOUÉ-LÉFINI », « DE CONGO-OUBANGUI » (et non « DU »), dans
 *   les titres et les « LIRE (département de …) » ;
 * - dans les notes d'enrôlement, chaque ligne prend l'écriture unique du lieu de naissance et de la
 *   spécialité (« Kingoué », « Kellé », « Sciences physiques »…).
 *
 * En ligne (08/12) : 3 notes d'enrôlement validées portent « DU » ; deux d'entre elles ont des lieux à
 * corriger. Rien d'autre ne change (noms, dates, numéros, visas).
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

export class NomenclatureNotesFigees1794100000000 implements MigrationInterface {
  name = 'NomenclatureNotesFigees1794100000000';

  public async up(q: QueryRunner): Promise<void> {
    const notes = (await q.query(
      `SELECT id, module, contenu FROM "note_service" WHERE contenu IS NOT NULL`,
    )) as { id: string; module: string; contenu: unknown }[];
    for (const n of notes) {
      const apres = corrigerContenuFige(n.contenu, n.module);
      if (apres !== n.contenu)
        await q.query(`UPDATE "note_service" SET contenu = $1::jsonb WHERE id = $2`, [
          JSON.stringify(apres),
          n.id,
        ]);
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire : l'écriture d'avant était fautive.
  }
}
