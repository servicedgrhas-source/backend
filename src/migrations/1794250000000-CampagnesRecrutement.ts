import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Campagnes de recrutement (vocal du DG, 12/12/2026) : « créer le quota 2026, les compteurs
 * vides ». Les quotas déjà présents dans les dossiers deviennent des campagnes ; seule la plus
 * récente reste ouverte.
 */
export class CampagnesRecrutement1794250000000 implements MigrationInterface {
  name = 'CampagnesRecrutement1794250000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS campagne_recrutement (
      annee integer PRIMARY KEY,
      "anneeScolaire" varchar,
      ouverte boolean NOT NULL DEFAULT true,
      "creePar" varchar,
      "creeLe" timestamptz NOT NULL DEFAULT now(),
      "clotureLe" timestamptz,
      "cloturePar" varchar
    )`);
    await q.query(`INSERT INTO campagne_recrutement (annee, ouverte, "creePar")
      SELECT DISTINCT quota, false, 'Reprise des dossiers' FROM agent
       WHERE feuille = 'MEPPSA' AND quota IS NOT NULL
      ON CONFLICT (annee) DO NOTHING`);
    await q.query(`UPDATE campagne_recrutement SET ouverte = true
      WHERE annee = (SELECT max(annee) FROM campagne_recrutement)
        AND NOT EXISTS (SELECT 1 FROM campagne_recrutement WHERE ouverte)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS campagne_recrutement`);
  }
}
