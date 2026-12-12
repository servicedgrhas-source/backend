import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 12/12/2026 : des recrutés (BAC, lot VIII) ont reçu sur leur fiche le cycle « Administration »
 * et un grade administratif (SPA, ASP), mais leur affectation était restée dans la note de leur
 * diplôme (Primaire) : ils n'entraient pas dans la note du personnel administratif. Les
 * affectations hors note de ces fiches passent au personnel administratif, à la DDEPPSA de
 * leur département (15 en ligne).
 */
export class AdministrationVersNoteAdm1794180000000 implements MigrationInterface {
  name = 'AdministrationVersNoteAdm1794180000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "affectation" af
         SET "typeNote" = 'PERS_ADM',
             "structure" = COALESCE(
               af."structure",
               (SELECT 'DDEPPSA ' || d."nom" FROM "departement" d WHERE d."id" = af."departementId")
             )
        FROM "agent" ag
       WHERE ag."id" = af."agentId"
         AND af."statut" = 'A_TRAITER'
         AND af."typeNote" <> 'PERS_ADM'
         AND upper(ag."cycleBrut") LIKE 'ADMIN%'`);
  }

  public async down(): Promise<void> {
    // Rien à défaire : la fiche porte le cycle « Administration »
  }
}
