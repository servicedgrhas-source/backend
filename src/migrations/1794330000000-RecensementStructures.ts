import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recensement de toutes les structures (DG, 14/12/2026) : le quartier et l'adresse d'une structure
 * (notés sur place ou dans l'organigramme), et le temps passé sur chaque agent par l'équipe.
 */
export class RecensementStructures1794330000000 implements MigrationInterface {
  name = 'RecensementStructures1794330000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "structure" ADD COLUMN IF NOT EXISTS "quartier" character varying`,
    );
    await q.query(
      `ALTER TABLE "structure" ADD COLUMN IF NOT EXISTS "adresse" character varying`,
    );
    await q.query(
      `ALTER TABLE "constat_agent" ADD COLUMN IF NOT EXISTS "dureeSecondes" integer`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "constat_agent" DROP COLUMN IF EXISTS "dureeSecondes"`,
    );
    await q.query(`ALTER TABLE "structure" DROP COLUMN IF EXISTS "adresse"`);
    await q.query(`ALTER TABLE "structure" DROP COLUMN IF EXISTS "quartier"`);
  }
}
