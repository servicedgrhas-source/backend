import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Classe multigrade (protocole des structures scolaires, 17/12/2026) : une classe peut réunir
 * plusieurs niveaux (CE1 + CE2). Le niveau principal reste « niveau » ; les autres sont ici.
 */
export class ClassesMultigrades1794376000000 implements MigrationInterface {
  name = 'ClassesMultigrades1794376000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE classe ADD COLUMN IF NOT EXISTS "autresNiveaux" jsonb NOT NULL DEFAULT '[]'`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE classe DROP COLUMN IF EXISTS "autresNiveaux"`);
  }
}
