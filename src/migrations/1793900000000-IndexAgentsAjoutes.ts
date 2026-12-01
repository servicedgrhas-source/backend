import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Les agents ajoutés au recensement (01/12/2026) : 74 fiches sur 39 000 portent « contentieux », mais
 * chaque lecture (compteur du menu, onglets de la page Contrôle des données) parcourait toute la
 * table, 116 Mo. Mesuré en ligne : 41,6 % du travail de la base. L'index ne contient que ces fiches.
 */
export class IndexAgentsAjoutes1793900000000 implements MigrationInterface {
  name = 'IndexAgentsAjoutes1793900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_agent_recense_contentieux_etat" ON "agent_recense" ((contentieux->>'etat')) WHERE contentieux IS NOT NULL`,
    );
    // Sans cela, la base ne sait pas que ces fiches sont rares et pourrait ignorer l'index
    await q.query(`ANALYZE "agent_recense"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_agent_recense_contentieux_etat"`);
  }
}
