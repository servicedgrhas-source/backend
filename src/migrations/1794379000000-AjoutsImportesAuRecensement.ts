import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 17/12/2026 : les agents ajoutés par l'import Excel d'un recensement partaient au contrôle sans
 * être rattachés au recensement ouvert ; la page de contrôle du recensement ne les montrait pas
 * (27 fiches de la DGRHAS). Toute fiche au contrôle sans recensement, créée depuis le début du
 * recensement ouvert, lui est rattachée.
 */
export class AjoutsImportesAuRecensement1794379000000 implements MigrationInterface {
  name = 'AjoutsImportesAuRecensement1794379000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE agent_recense a SET "campagneRecensementId" = c.id
         FROM (SELECT id, debut FROM campagne_recensement WHERE "clotureLe" IS NULL
                ORDER BY debut DESC, id DESC LIMIT 1) c
        WHERE a."campagneRecensementId" IS NULL
          AND coalesce(a.contentieux->>'etat', '') IN ('EN_COURS', 'CONTROLE')
          AND a."creeLe" >= c.debut`,
    );
  }

  public async down(): Promise<void> {
    // Rien à défaire : les fiches restent au contrôle de leur recensement
  }
}
