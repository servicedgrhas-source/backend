import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (09/12/2026) : chaque évaluation garde la fonction de l'évaluateur et le lieu où l'agent a été
 * évalué, écrits en clair au moment de l'évaluation (l'agent peut changer d'école ensuite). Les
 * évaluations déjà faites reçoivent le nom de la structure enregistrée avec elles.
 */
export class EvaluationEvaluateurLieu1794120000000 implements MigrationInterface {
  name = 'EvaluationEvaluateurLieu1794120000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "fonctionEvaluateur" varchar`);
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "lieu" varchar`);
    await q.query(
      `UPDATE "evaluation_agent" e SET "lieu" = s.nom FROM "structure" s WHERE s.id = e."structureId" AND e."lieu" IS NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "lieu"`);
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "fonctionEvaluateur"`);
  }
}
