import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (11/12/2026) : le chef de la structure valide l'évaluation, puis la DGRHAS donne son avis.
 * La DGRHAS peut aussi annuler une évaluation validée, par un avis motivé (règlement de compte,
 * colère…) : elle redevient un brouillon que l'évaluateur reprend. Chaque annulation est gardée.
 */
export class EvaluationAvisDgrhas1794140000000 implements MigrationInterface {
  name = 'EvaluationAvisDgrhas1794140000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "avisDgrhas" text`);
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "viseeLe" timestamptz`);
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "viseePar" varchar`);
    await q.query(`ALTER TABLE "evaluation_agent" ADD COLUMN IF NOT EXISTS "annulations" jsonb NOT NULL DEFAULT '[]'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "annulations"`);
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "viseePar"`);
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "viseeLe"`);
    await q.query(`ALTER TABLE "evaluation_agent" DROP COLUMN IF EXISTS "avisDgrhas"`);
  }
}
