import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (08/12/2026) : « DEPARTEMENT DE NKÉNI-ALIMA », « DEPARTEMENT DE DJOUÉ-LÉFINI »,
 * « DEPARTEMENT DE CONGO-OUBANGUI » (et non « DU »). L'article sert aux titres des notes
 * (« XI- DEPARTEMENT DE NKÉNI-ALIMA ») et aux « LIRE (département de …) » des rectificatifs.
 */
const CODES = ['NKENI_ALIMA', 'DJOUE_LEFINI', 'CONGO_OUBANGUI'];

export class ArticleNouveauxDepartements1794090000000 implements MigrationInterface {
  name = 'ArticleNouveauxDepartements1794090000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "departement" SET article = 'DE' WHERE code = ANY($1)`, [CODES]);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "departement" SET article = 'DU' WHERE code = ANY($1)`, [CODES]);
  }
}
