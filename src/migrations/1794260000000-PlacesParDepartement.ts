import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Places des bénéficiaires par département (12/12/2026) : « un bénéficiaire aura combien de
 * places pour Brazzaville au préscolaire, au primaire… ». Les places déjà saisies sans
 * département restent comptées (« Département non précisé »).
 */
export class PlacesParDepartement1794260000000 implements MigrationInterface {
  name = 'PlacesParDepartement1794260000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE place_beneficiaire ADD COLUMN IF NOT EXISTS "departementId" integer`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE place_beneficiaire DROP COLUMN IF EXISTS "departementId"`,
    );
  }
}
