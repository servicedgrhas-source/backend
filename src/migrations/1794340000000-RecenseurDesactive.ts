import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Désactiver un recenseur (15/12/2026) : retiré du recensement, sa tablette envoie ce qui attend
 * puis s'efface, et son compte se ferme. « Réactiver » le remet en mission.
 */
export class RecenseurDesactive1794340000000 implements MigrationInterface {
  name = 'RecenseurDesactive1794340000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "recenseur" ADD COLUMN IF NOT EXISTS "desactiveLe" TIMESTAMP WITH TIME ZONE`,
    );
    await q.query(
      `ALTER TABLE "recenseur" ADD COLUMN IF NOT EXISTS "desactivePar" character varying`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "recenseur" DROP COLUMN IF EXISTS "desactivePar"`,
    );
    await q.query(
      `ALTER TABLE "recenseur" DROP COLUMN IF EXISTS "desactiveLe"`,
    );
  }
}
