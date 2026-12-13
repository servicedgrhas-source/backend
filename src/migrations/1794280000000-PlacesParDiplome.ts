import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Places d'un bénéficiaire par diplôme (13/12/2026) : au lieu de « 10 places au primaire »,
 * « 6 places CFEEN et 4 places BAC ». Le cycle reste écrit (celui du diplôme) : les totaux
 * par cycle suivent. Vide : places données par cycle, comme avant.
 */
export class PlacesParDiplome1794280000000 implements MigrationInterface {
  name = 'PlacesParDiplome1794280000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE place_beneficiaire ADD COLUMN IF NOT EXISTS "diplomeCode" varchar`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE place_beneficiaire DROP COLUMN IF EXISTS "diplomeCode"`,
    );
  }
}
