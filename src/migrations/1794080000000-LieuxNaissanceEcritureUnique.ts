import { MigrationInterface, QueryRunner } from 'typeorm';
import { lieuNaissanceEnrolement } from '../enrolement/lieux-naissance';

/**
 * Une seule écriture par lieu de naissance dans la base des enrôlés (08/12/2026). En ligne,
 * 686 écritures : « BRAZZAVILLE », « brazzaville », « Brazaville » ; « Pointe noire », « POINTE-NOIRE » ;
 * « Loutete », « Loutété »… Elles passent à l'écriture unique (lieuNaissanceEnrolement : noms des
 * départements, districts et communes du Congo). L'écriture d'origine est gardée dans
 * « lieuNaissanceSaisie ». Tous les dossiers, même ceux d'une note validée ou signée : le DG veut la
 * bonne nomenclature partout (le texte figé des notes est corrigé par 1794100000000).
 */
export class LieuxNaissanceEcritureUnique1794080000000 implements MigrationInterface {
  name = 'LieuxNaissanceEcritureUnique1794080000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "enrole" ADD COLUMN IF NOT EXISTS "lieuNaissanceSaisie" character varying`,
    );
    const ecritures: { lieu: string }[] = await q.query(
      `SELECT DISTINCT "lieuNaissance" AS lieu FROM "enrole" WHERE "lieuNaissance" IS NOT NULL`,
    );
    for (const { lieu } of ecritures) {
      const une = lieuNaissanceEnrolement(lieu);
      if (une === lieu) continue;
      await q.query(
        `UPDATE "enrole" e
            SET "lieuNaissanceSaisie" = coalesce(e."lieuNaissanceSaisie", e."lieuNaissance"),
                "lieuNaissance" = $2
          WHERE e."lieuNaissance" = $1`,
        [lieu, une],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "enrole" SET "lieuNaissance" = "lieuNaissanceSaisie" WHERE "lieuNaissanceSaisie" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "enrole" DROP COLUMN IF EXISTS "lieuNaissanceSaisie"`);
  }
}
