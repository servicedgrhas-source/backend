import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Organigramme (02/12/2026) : sous la DGRHAS, la « DAF – Direction des Affaires Étrangère et
 * Financières » est un doublon mal écrit de la DAAF (Direction des affaires administratives et
 * financières), seule prévue par le décret 2017-517. Elle est désactivée (pas effacée), seulement
 * si elle est vide : aucune structure rattachée dessous.
 */
export class RetirerDafDgrhas1793920000000 implements MigrationInterface {
  name = 'RetirerDafDgrhas1793920000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE structure s SET actif = false
        WHERE s.type = 'DIRECTION_DGRHAS' AND s.sigle = 'DAF' AND s.nom ILIKE '%trang%' AND s.actif
          AND NOT EXISTS (SELECT 1 FROM structure e WHERE e."parentId" = s.id AND e.actif)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE structure SET actif = true
        WHERE type = 'DIRECTION_DGRHAS' AND sigle = 'DAF' AND nom ILIKE '%trang%'`,
    );
  }
}
