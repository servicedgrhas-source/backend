import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Élèves par classe (26/12/2026) : les plafonds indicatifs remis par la DGRHAS (30 au préscolaire,
 * 50 au primaire, 45 au collège, 35 au lycée). « Peu d'élèves » n'est donné nulle part : la moitié de
 * la limite, proposée au départ. Les deux se changent dans Référentiels › Cycles. Alphabétisation,
 * rescolarisation, post-alpha : aucun plafond connu, laissés vides.
 */
const PLAFONDS: [cycle: string, max: number, peu: number][] = [
  ['PRESCOLAIRE', 30, 15],
  ['PRIMAIRE', 50, 25],
  ['COLLEGE', 45, 23],
  ['LYCEE', 35, 18],
];

export class ElevesParClasse1794440000000 implements MigrationInterface {
  name = 'ElevesParClasse1794440000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [cycle, max, peu] of PLAFONDS)
      await q.query(
        `UPDATE referentiel SET donnees = coalesce(donnees, '{}'::jsonb) || jsonb_build_object('elevesMax', $2::int, 'elevesPeu', $3::int)
          WHERE type = 'CYCLE' AND code = $1
            AND NOT coalesce(donnees, '{}'::jsonb) ? 'elevesMax'`,
        [cycle, max, peu],
      );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE referentiel SET donnees = donnees - 'elevesMax' - 'elevesPeu' WHERE type = 'CYCLE'`,
    );
  }
}
