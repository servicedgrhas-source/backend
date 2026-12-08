import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Enrôlement (08/12/2026, DG) : « Physique-Chimie » s'écrit désormais « Sciences-Physiques ».
 * En ligne : 83 dossiers « Physique-Chimie » (aucun dans une note) et 30 cases « · Phys-Chimie »
 * de la fiche de répartition (collège et lycée).
 *
 * - Les dossiers changent d'écriture, sauf ceux d'une note déjà soumise, validée ou signée (le texte
 *   d'une note ne change pas après coup). L'écriture d'origine reste dans « specialiteSaisie ».
 * - Les cases de la fiche changent de nom avec leur nombre de places ; une case « Sciences-Physiques »
 *   déjà tapée l'emporte (rien n'est écrasé).
 */
const ANCIENNE = 'Physique-Chimie';
const NOUVELLE = 'Sciences-Physiques';
const CASE_ANCIENNE = ' · Phys-Chimie';
const CASE_NOUVELLE = ' · Sciences-Physiques';

export class SciencesPhysiques1794060000000 implements MigrationInterface {
  name = 'SciencesPhysiques1794060000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "enrole" e
          SET "specialiteSaisie" = coalesce(e."specialiteSaisie", e.specialite),
              specialite = $2
        WHERE e.specialite = $1
          AND (e."noteId" IS NULL
               OR EXISTS (SELECT 1 FROM "note_service" n
                           WHERE n.id = e."noteId" AND n.statut = 'BROUILLON'))`,
      [ANCIENNE, NOUVELLE],
    );
    await this.renommerCases(q, CASE_ANCIENNE, CASE_NOUVELLE);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "enrole" SET specialite = $1 WHERE specialite = $2 AND "noteId" IS NULL`,
      [ANCIENNE, NOUVELLE],
    );
    await this.renommerCases(q, CASE_NOUVELLE, CASE_ANCIENNE);
  }

  private async renommerCases(q: QueryRunner, de: string, vers: string) {
    const lignes = (await q.query(
      `SELECT id, quotas FROM "repartition_enrolement"`,
    )) as { id: number; quotas: Record<string, number> | null }[];
    for (const r of lignes) {
      const avant = r.quotas ?? {};
      const apres: Record<string, number> = {};
      let change = false;
      for (const [k, n] of Object.entries(avant)) if (!k.endsWith(de)) apres[k] = n;
      for (const [k, n] of Object.entries(avant)) {
        if (!k.endsWith(de)) continue;
        const cible = k.slice(0, -de.length) + vers;
        if (cible in apres) {
          apres[k] = n;
          continue;
        }
        apres[cible] = n;
        change = true;
      }
      if (change)
        await q.query(
          `UPDATE "repartition_enrolement" SET quotas = $1::jsonb WHERE id = $2`,
          [JSON.stringify(apres), r.id],
        );
    }
  }
}
