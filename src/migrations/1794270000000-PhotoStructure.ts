import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Photo des écoles et des structures (12/12/2026) : affichée en bandeau en haut de leur page.
 * Le fichier est gardé dans le stockage (dossier « structures ») ; ici, son nom et sa date.
 */
export class PhotoStructure1794270000000 implements MigrationInterface {
  name = 'PhotoStructure1794270000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE structure ADD COLUMN IF NOT EXISTS photo varchar, ADD COLUMN IF NOT EXISTS "photoMime" varchar, ADD COLUMN IF NOT EXISTS "photoLe" timestamptz, ADD COLUMN IF NOT EXISTS "photoPar" varchar`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE structure DROP COLUMN IF EXISTS photo, DROP COLUMN IF EXISTS "photoMime", DROP COLUMN IF EXISTS "photoLe", DROP COLUMN IF EXISTS "photoPar"`,
    );
  }
}
