import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * « Qui peut être recruté ? » (15/12/2026) : pour une personne « à vérifier » (nom écrit autrement),
 * la DGRHAS dit si c'est la même personne que celle trouvée dans la base. Les réponses sont gardées
 * par ligne du fichier et restent après « Revérifier ».
 */
export class VerificationTranches1794350000000 implements MigrationInterface {
  name = 'VerificationTranches1794350000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "verification_fichier" ADD COLUMN IF NOT EXISTS "tranches" jsonb NOT NULL DEFAULT '{}'`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "verification_fichier" DROP COLUMN IF EXISTS "tranches"`,
    );
  }
}
