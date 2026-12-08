import { MigrationInterface, QueryRunner } from 'typeorm';
import { specialiteEnrolement } from '../enrolement/specialites';

/**
 * Une seule écriture par spécialité dans la base des enrôlés (07/12/2026). En ligne, 104 écritures
 * pour 25 spécialités : « H,G », « H.G », « HG », « Histoire-Géo »… pour l'histoire-géographie,
 * « S,V,T », « S.V.T », « SVT » pour les sciences de la vie et de la terre, neuf écritures du
 * préscolaire. « Découper par spécialité » montrait la même matière en plusieurs morceaux.
 *
 * Chaque spécialité passe à l'écriture unique (specialiteEnrolement) ; celle d'origine est gardée
 * dans « specialiteSaisie ». Ne bougent pas les personnes d'une note déjà soumise, validée ou signée
 * (le texte de la note ne change pas après coup). La note, le cycle, la matière et le contrôle du
 * diplôme de chacun restent les mêmes (essai specialites.spec.ts).
 */
export class SpecialitesEcritureUnique1794050000000 implements MigrationInterface {
  name = 'SpecialitesEcritureUnique1794050000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "enrole" ADD COLUMN IF NOT EXISTS "specialiteSaisie" character varying`,
    );
    const ecritures: { specialite: string }[] = await q.query(
      `SELECT DISTINCT specialite FROM "enrole" WHERE specialite IS NOT NULL`,
    );
    for (const { specialite } of ecritures) {
      const une = specialiteEnrolement(specialite);
      if (une === specialite) continue;
      await q.query(
        `UPDATE "enrole" e
            SET "specialiteSaisie" = coalesce(e."specialiteSaisie", e.specialite),
                specialite = $2
          WHERE e.specialite = $1
            AND (e."noteId" IS NULL
                 OR EXISTS (SELECT 1 FROM "note_service" n
                             WHERE n.id = e."noteId" AND n.statut = 'BROUILLON'))`,
        [specialite, une],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "enrole" SET specialite = "specialiteSaisie" WHERE "specialiteSaisie" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "enrole" DROP COLUMN IF EXISTS "specialiteSaisie"`);
  }
}
