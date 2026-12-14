import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vérifications « Qui peut être recruté ? » gardées (14/12/2026) : on retrouve le résultat en
 * revenant sur la page, sans réimporter le fichier. Le fichier reçu est gardé pour refaire l'Excel
 * et pour revérifier quand les bases ont changé.
 */
export class VerificationsFichiers1794300000000 implements MigrationInterface {
  name = 'VerificationsFichiers1794300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS verification_fichier (
      id serial PRIMARY KEY,
      "nomFichier" varchar NOT NULL,
      masquees boolean NOT NULL DEFAULT false,
      contenu bytea NOT NULL,
      resultat jsonb NOT NULL,
      personnes int NOT NULL DEFAULT 0,
      non int NOT NULL DEFAULT 0,
      oui int NOT NULL DEFAULT 0,
      "aVerifier" int NOT NULL DEFAULT 0,
      "creeParId" uuid,
      "creePar" varchar,
      "creeLe" timestamptz NOT NULL DEFAULT now(),
      "verifieLe" timestamptz NOT NULL DEFAULT now()
    )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS verification_fichier`);
  }
}
