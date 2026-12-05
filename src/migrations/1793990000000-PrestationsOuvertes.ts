import { MigrationInterface, QueryRunner } from 'typeorm';
import { PRESTATIONS } from '../prestations/definitions';

/**
 * « Ouverte » (DGRHAS › Circuits des prestations) est désormais respectée par le module des
 * demandes de prestations : une prestation fermée n'est plus proposée au dépôt ni sur le portail.
 * Jusqu'ici la case n'avait aucun effet et toutes les prestations du module se déposaient,
 * alors qu'elles étaient marquées « plus tard » : on les ouvre toutes, pour que rien ne se ferme
 * par surprise (05/12/2026). Les mutations (ancien circuit) ne sont pas touchées.
 */
export class PrestationsOuvertes1793990000000 implements MigrationInterface {
  name = 'PrestationsOuvertes1793990000000';

  public async up(q: QueryRunner): Promise<void> {
    const r = (await q.query(
      `UPDATE type_prestation SET actif = true WHERE code = ANY($1) AND NOT actif RETURNING code`,
      [PRESTATIONS.map((p) => p.code)],
    )) as [unknown[], number];
    console.log(
      `Prestations du module ouvertes : ${r[1] ?? r[0]?.length ?? 0}`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE type_prestation SET actif = false WHERE code = ANY($1)`,
      [PRESTATIONS.map((p) => p.code)],
    );
  }
}
