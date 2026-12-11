import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (11/12/2026) : le dossier d'une personne (clic sur son nom dans le traitement des
 * affectations) mettait du temps à s'ouvrir. Deux lectures parcouraient des tables entières :
 * sa fiche du personnel par date de naissance (70 000 fiches) et son historique dans le journal.
 */
export class IndexDossierRapide1794170000000 implements MigrationInterface {
  name = 'IndexDossierRapide1794170000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_agent_recense_date_naissance" ON "agent_recense" ("dateNaissance")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_journal_entite_date" ON "journal" ("entiteId", "date")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_journal_entite_date"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_agent_recense_date_naissance"`);
  }
}
