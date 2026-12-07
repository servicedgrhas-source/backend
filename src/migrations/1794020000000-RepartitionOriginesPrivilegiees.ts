import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Répartition de l'enrôlement (07/12/2026) : les origines privilégiées par la commission (leurs
 * candidats passent en tête et sont proposés en premier). Le critère « Spécialité », retiré, devient
 * « Cycle et matière ».
 */
export class RepartitionOriginesPrivilegiees1794020000000 implements MigrationInterface {
  name = 'RepartitionOriginesPrivilegiees1794020000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "repartition_enrolement" ADD "originesPrivilegiees" jsonb NOT NULL DEFAULT '[]'`,
    );
    await q.query(
      `UPDATE "repartition_enrolement" SET critere = 'CYCLE' WHERE critere = 'SPECIALITE'`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "repartition_enrolement" DROP COLUMN "originesPrivilegiees"`,
    );
  }
}
