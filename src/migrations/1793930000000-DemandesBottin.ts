import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pointage du bottin sous contrôle (DG, 03/12/2026) :
 * - `demande_bottin` : chaque ajout d'un volontaire et chaque sortie retrouvée au bottin attend la
 *   validation d'un compte du contrôle avant de toucher au registre ;
 * - `ligne_bottin.population` : le volet (volontaires ou communautaires) qui a importé la ligne ;
 *   vide pour les bottins importés avant, gardés pour les deux volets ;
 * - `import_bottin` : chaque fichier importé, gardé pour revenir le voir ;
 * - le profil « Pointage du bottin » reçoit le volet des communautaires en lecture seule.
 */
export class DemandesBottin1793930000000 implements MigrationInterface {
  name = 'DemandesBottin1793930000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "ligne_bottin" ADD COLUMN IF NOT EXISTS "population" character varying`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "demande_bottin" (
        "id" SERIAL PRIMARY KEY,
        "type" character varying NOT NULL,
        "population" character varying NOT NULL,
        "etat" character varying NOT NULL DEFAULT 'A_CONTROLER',
        "nomComplet" character varying NOT NULL,
        "volontaireId" uuid,
        "ligneId" integer,
        "statut" character varying,
        "donnees" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "photoPresence" character varying,
        "photoPriseService" character varying,
        "faiteParId" character varying,
        "faitePar" character varying,
        "faiteLe" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "controlePar" character varying,
        "controleLe" TIMESTAMPTZ,
        "note" text
      )`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "import_bottin" (
        "id" SERIAL PRIMARY KEY,
        "mois" character varying(7) NOT NULL,
        "population" character varying NOT NULL,
        "nomFichier" character varying NOT NULL,
        "fichier" character varying,
        "lignes" integer NOT NULL DEFAULT 0,
        "nouvelles" integer NOT NULL DEFAULT 0,
        "remplacees" integer NOT NULL DEFAULT 0,
        "importePar" character varying,
        "importeLe" TIMESTAMP NOT NULL DEFAULT now()
      )`);
    // Le compte « Pointage du bottin » voit le volet des communautaires sans y rien faire (03/12/2026)
    const lignes = (await q.query(
      `SELECT valeur FROM parametre WHERE cle = 'DROITS_RUBRIQUES'`,
    )) as { valeur: string }[];
    try {
      const c = JSON.parse(lignes[0]?.valeur || '{}') as {
        roles?: Record<string, Record<string, string>>;
      };
      const r = c.roles?.PERSO_POINTAGE_DU_BOTTIN;
      if (r && !r['/enrolement/bottin/communautaires']) {
        r['/enrolement/bottin/communautaires'] = 'LECTURE';
        await q.query(
          `UPDATE parametre SET valeur = $1 WHERE cle = 'DROITS_RUBRIQUES'`,
          [JSON.stringify(c)],
        );
      }
    } catch {
      // réglage illisible : on n'y touche pas
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "import_bottin"`);
    await q.query(`DROP TABLE IF EXISTS "demande_bottin"`);
    await q.query(
      `ALTER TABLE "ligne_bottin" DROP COLUMN IF EXISTS "population"`,
    );
  }
}
