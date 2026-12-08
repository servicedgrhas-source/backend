import { MigrationInterface, QueryRunner } from 'typeorm';
import { lieuNaissanceEnrolement } from '../enrolement/lieux-naissance';

/**
 * Lieux de naissance (08/12/2026, suite) : la migration 1794080000000, déjà passée en ligne, avait
 * laissé de côté les dossiers d'une note validée, et l'utilisateur a tranché depuis « Kellé » (et non
 * « Kéllé ») et « Okouessé ». En ligne : 22 « Kéllé », « Kigoue » et « Okouesse » dans des notes
 * validées…
 *
 * L'écriture unique (lieuNaissanceEnrolement) est appliquée de nouveau, à TOUS les dossiers : le DG
 * veut la bonne nomenclature partout, que la note soit signée, validée ou non. L'écriture d'origine
 * reste dans « lieuNaissanceSaisie ». Le texte figé des notes validées est corrigé par 1794100000000.
 */
export class LieuxNaissanceTousLesDossiers1794110000000 implements MigrationInterface {
  name = 'LieuxNaissanceTousLesDossiers1794110000000';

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
        `UPDATE "enrole"
            SET "lieuNaissanceSaisie" = coalesce("lieuNaissanceSaisie", "lieuNaissance"),
                "lieuNaissance" = $2
          WHERE "lieuNaissance" = $1`,
        [lieu, une],
      );
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire ici : 1794080000000 garde l'écriture d'origine et sait la remettre.
  }
}
