import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recensement sur le terrain (17/12/2026) : « J'ai fini » se confirme par la signature du chef de la
 * structure, tracée au doigt sur le téléphone (image PNG), avec son nom et l'heure.
 */
export class SignatureFinStructure1794377000000 implements MigrationInterface {
  name = 'SignatureFinStructure1794377000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE constat_ecole ADD COLUMN IF NOT EXISTS signature text`,
    );
    await q.query(
      `ALTER TABLE constat_ecole ADD COLUMN IF NOT EXISTS signataire varchar`,
    );
    await q.query(
      `ALTER TABLE constat_ecole ADD COLUMN IF NOT EXISTS "signeeLe" timestamptz`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE constat_ecole DROP COLUMN IF EXISTS "signeeLe", DROP COLUMN IF EXISTS signataire, DROP COLUMN IF EXISTS signature`,
    );
  }
}
