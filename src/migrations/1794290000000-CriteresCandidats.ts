import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Critères de départage des candidats (DG, 14/12/2026) : promotion (volontaires) et date de
 * première prise de service (l'ancienneté en est calculée) ; places du quota par groupe
 * (volontaires, communautaires, administratifs).
 */
export class CriteresCandidats1794290000000 implements MigrationInterface {
  name = 'CriteresCandidats1794290000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE agent ADD COLUMN IF NOT EXISTS promotion int, ADD COLUMN IF NOT EXISTS "datePriseService" date`,
    );
    await q.query(
      `ALTER TABLE enveloppe ADD COLUMN IF NOT EXISTS "placesVolontaires" int,
         ADD COLUMN IF NOT EXISTS "placesCommunautaires" int,
         ADD COLUMN IF NOT EXISTS "placesAdministratifs" int`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE enveloppe DROP COLUMN IF EXISTS "placesVolontaires",
         DROP COLUMN IF EXISTS "placesCommunautaires",
         DROP COLUMN IF EXISTS "placesAdministratifs"`,
    );
    await q.query(
      `ALTER TABLE agent DROP COLUMN IF EXISTS promotion, DROP COLUMN IF EXISTS "datePriseService"`,
    );
  }
}
