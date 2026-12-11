import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (11/12/2026) : une personne d'une note d'affectation signée peut changer de département ;
 * elle quitte la note signée (le papier ne change pas) et entre dans une nouvelle note. La note
 * quittée, l'ancien département et le motif sont gardés dans « notesQuittees ».
 */
export class AffectationNotesQuittees1794160000000 implements MigrationInterface {
  name = 'AffectationNotesQuittees1794160000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "affectation" ADD COLUMN IF NOT EXISTS "notesQuittees" jsonb NOT NULL DEFAULT '[]'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "affectation" DROP COLUMN IF EXISTS "notesQuittees"`);
  }
}
