import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Placement général des agents (DG, 30/11/2026) : la trace de l'opération (qui, quand, combien par
 * règle) et, pour chaque fiche placée, sa structure d'avant et d'après, la règle et le lieu écrit.
 * Rien n'est affiché sur les fiches ; la trace sert au compte rendu et, au besoin, à défaire.
 */
export class PlacementGeneral1793870000000 implements MigrationInterface {
  name = 'PlacementGeneral1793870000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "placement_operation" (
        "id" SERIAL PRIMARY KEY,
        "le" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "par" character varying,
        "resume" jsonb NOT NULL DEFAULT '{}'::jsonb
      )`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "placement_fiche" (
        "id" SERIAL PRIMARY KEY,
        "operationId" integer REFERENCES "placement_operation"("id") ON DELETE CASCADE,
        "agentId" integer NOT NULL,
        "avant" integer,
        "apres" integer NOT NULL,
        "regle" character varying NOT NULL,
        "lieu" text,
        "le" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_placement_fiche_agent" ON "placement_fiche" ("agentId")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "placement_fiche"`);
    await q.query(`DROP TABLE IF EXISTS "placement_operation"`);
  }
}
