import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Personnes mises à l'écart (DG, 14/12/2026) : une table isolée où l'on range les fiches que le DG ne
 * veut plus voir (volontaires et communautaires non payés), pour que les chiffres soient les mêmes
 * partout ; on peut les faire revenir dans la base du personnel.
 */
export class PersonnesEcartees1794320000000 implements MigrationInterface {
  name = 'PersonnesEcartees1794320000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "personne_ecartee" (
        "id" SERIAL PRIMARY KEY,
        "agentId" integer NOT NULL,
        "numeroFiche" character varying,
        "nomComplet" character varying NOT NULL,
        "nomNormalise" character varying NOT NULL,
        "dateNaissance" date,
        "statut" character varying NOT NULL,
        "departementId" integer,
        "motif" character varying NOT NULL,
        "note" text,
        "ecartePar" character varying,
        "ecarteLe" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "fiche" jsonb NOT NULL,
        "liens" jsonb NOT NULL DEFAULT '{}'
      )`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_personne_ecartee_agent" ON "personne_ecartee" ("agentId")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_personne_ecartee_nom" ON "personne_ecartee" ("nomNormalise")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "personne_ecartee"`);
  }
}
