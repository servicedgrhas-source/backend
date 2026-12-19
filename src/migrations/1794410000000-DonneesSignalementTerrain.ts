import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ce que l'équipe précise avec un signalement (19/12/2026) : la date du décès, ou la fiche à garder
 * quand deux lignes sont la même personne. La DGRHAS confirme ensuite d'un clic.
 */
export class DonneesSignalementTerrain1794410000000 implements MigrationInterface {
  name = 'DonneesSignalementTerrain1794410000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE signalement_terrain ADD COLUMN IF NOT EXISTS donnees jsonb`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE signalement_terrain DROP COLUMN IF EXISTS donnees`,
    );
  }
}
