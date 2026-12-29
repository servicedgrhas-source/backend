import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le poste d'un chef mis à la disposition devient vacant tout seul (29/12/2026) : la structure garde
 * qui le tenait, pour dire pourquoi il est vacant et le lui rendre si c'était une erreur.
 */
export class AncienResponsable1794470000000 implements MigrationInterface {
  name = 'AncienResponsable1794470000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE structure ADD COLUMN IF NOT EXISTS "ancienResponsable" jsonb`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE structure DROP COLUMN IF EXISTS "ancienResponsable"`,
    );
  }
}
