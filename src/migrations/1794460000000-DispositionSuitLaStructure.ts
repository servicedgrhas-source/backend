import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * « À la disposition » (28/12/2026) : celui qui n'a plus de poste et attend une affectation est
 * rattaché à la DGRHAS ou à une DDEPPSA, et sa fiche le dit (« Statut d'activité »). Placé dans une
 * école, un bureau ou toute autre structure, il ne l'est plus : la mention tombe, quel que soit le
 * chemin qui l'enregistre (fiche, terrain, nomination, placement, écoles réunies…).
 */
export class DispositionSuitLaStructure1794460000000 implements MigrationInterface {
  name = 'DispositionSuitLaStructure1794460000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION disposition_suit_structure() RETURNS trigger AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM structure s WHERE s.id = NEW."structureId" AND s.type IN ('DDEPPSA', 'DGRHAS')) THEN
          NEW.donnees := NEW.donnees - 'STATUT_ACTIVITE';
        END IF;
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql`);
    await q.query(
      `DROP TRIGGER IF EXISTS disposition_suit_structure ON agent_recense`,
    );
    await q.query(
      `CREATE TRIGGER disposition_suit_structure BEFORE UPDATE OF "structureId" ON agent_recense
         FOR EACH ROW WHEN (NEW."structureId" IS NOT NULL AND NEW."structureId" IS DISTINCT FROM OLD."structureId"
                            AND NEW.donnees->>'STATUT_ACTIVITE' = 'A_LA_DISPOSITION')
         EXECUTE FUNCTION disposition_suit_structure()`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP TRIGGER IF EXISTS disposition_suit_structure ON agent_recense`,
    );
    await q.query(`DROP FUNCTION IF EXISTS disposition_suit_structure()`);
  }
}
