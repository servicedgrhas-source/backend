import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * À quoi sert un état nominatif importé (29/11/2026) : BANQUE_MONDIALE (rapprochement des rapports
 * des DDEPPSA, volet Banque mondiale) ou PLACEMENT (Base du personnel › Placer le personnel d'un état
 * nominatif). Chaque page ne montre que les siens ; les rapports déjà importés sont ceux de la Banque
 * mondiale.
 */
export class UsageRapportsPersonnel1793840000000 implements MigrationInterface {
  name = 'UsageRapportsPersonnel1793840000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "rapport_personnel" ADD COLUMN IF NOT EXISTS "usage" character varying NOT NULL DEFAULT 'BANQUE_MONDIALE'`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "rapport_personnel" DROP COLUMN IF EXISTS "usage"`,
    );
  }
}
