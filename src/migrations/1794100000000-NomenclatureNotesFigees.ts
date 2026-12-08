import { MigrationInterface, QueryRunner } from 'typeorm';
import { corrigerContenuFige } from '../notes/nomenclature-notes-figees';

/**
 * Le texte d'une note validée ou signée est figé (« contenu ») : les corrections de nomenclature du
 * 08/12/2026 ne s'y voyaient pas. Le DG les veut partout, que la note soit signée, validée ou non :
 *
 * - « DEPARTEMENT DE NKÉNI-ALIMA », « DE DJOUÉ-LÉFINI », « DE CONGO-OUBANGUI » (et non « DU »), dans
 *   les titres et les « LIRE (département de …) » ;
 * - dans les notes d'enrôlement, chaque ligne prend l'écriture unique du lieu de naissance et de la
 *   spécialité (« Kingoué », « Kellé », « Sciences physiques »…).
 *
 * En ligne (08/12) : 3 notes d'enrôlement validées portent « DU » ; deux d'entre elles ont des lieux à
 * corriger. Rien d'autre ne change (noms, dates, numéros, visas).
 */
export class NomenclatureNotesFigees1794100000000 implements MigrationInterface {
  name = 'NomenclatureNotesFigees1794100000000';

  public async up(q: QueryRunner): Promise<void> {
    const notes = (await q.query(
      `SELECT id, module, contenu FROM "note_service" WHERE contenu IS NOT NULL`,
    )) as { id: string; module: string; contenu: unknown }[];
    for (const n of notes) {
      const apres = corrigerContenuFige(n.contenu, n.module);
      if (apres !== n.contenu)
        await q.query(`UPDATE "note_service" SET contenu = $1::jsonb WHERE id = $2`, [
          JSON.stringify(apres),
          n.id,
        ]);
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire : l'écriture d'avant était fautive.
  }
}
