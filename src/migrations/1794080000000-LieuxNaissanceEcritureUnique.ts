import { MigrationInterface, QueryRunner } from 'typeorm';
import { lieuNaissanceEnrolement } from '../enrolement/lieux-naissance';

/**
 * Une seule écriture par lieu de naissance dans la base des enrôlés (08/12/2026). En ligne,
 * 686 écritures : « BRAZZAVILLE », « brazzaville », « Brazaville » ; « Pointe noire », « POINTE-NOIRE » ;
 * « Loutete », « Loutété »… Elles passent à l'écriture unique (lieuNaissanceEnrolement : noms des
 * départements, districts et communes du Congo). L'écriture d'origine est gardée dans
 * « lieuNaissanceSaisie ». Ne bougent pas les personnes d'une note déjà soumise, validée ou signée
 * (le texte de la note ne change pas après coup).
 */
export class LieuxNaissanceEcritureUnique1794080000000 implements MigrationInterface {
  name = 'LieuxNaissanceEcritureUnique1794080000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "enrole" ADD COLUMN IF NOT EXISTS "lieuNaissanceSaisie" character varying`,
    );
    const ecritures: { lieu: string }[] = await q.query(
      `SELECT DISTINCT "lieuNaissance" AS lieu FROM "enrole" WHERE "lieuNaissance" IS NOT NULL`,
    );
    for (const { lieu } of ecritures) {
      const une = lieuNaissanceEnrolement(lieu);
      if (une === lieu) continue;
      await q.query(
        `UPDATE "enrole" e
            SET "lieuNaissanceSaisie" = coalesce(e."lieuNaissanceSaisie", e."lieuNaissance"),
                "lieuNaissance" = $2
          WHERE e."lieuNaissance" = $1
            AND (e."noteId" IS NULL
                 OR EXISTS (SELECT 1 FROM "note_service" n
                             WHERE n.id = e."noteId" AND n.statut = 'BROUILLON'))`,
        [lieu, une],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "enrole" SET "lieuNaissance" = "lieuNaissanceSaisie" WHERE "lieuNaissanceSaisie" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "enrole" DROP COLUMN IF EXISTS "lieuNaissanceSaisie"`);
  }
}
