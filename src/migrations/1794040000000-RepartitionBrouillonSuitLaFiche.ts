import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Répartition de l'enrôlement (07/12/2026) : un département retenu changé hors de la répartition
 * (Base des enrôlés › « Choisir le département et l'établissement », modification du dossier,
 * recommandation, mise à jour par fichier) l'emporte sur le brouillon : la personne en sort. Sinon
 * le brouillon gardait l'ancien choix et « Valider » le remettait (en ligne le 07/12 : une personne
 * placée à Brazzaville, renvoyée ailleurs par la validation, replacée à Brazzaville à la main).
 *
 * Une fois : le brouillon ne garde que de vrais changements. L'ancienne version ne le vidait pas
 * après « Valider » (146 personnes en ligne déjà à leur département). Sortent du brouillon : ceux qui
 * sont déjà à ce département, ceux qui sont dans une note ou n'existent plus, et ceux placés
 * directement à leur département actuel après la dernière validation de leur campagne.
 */
export class RepartitionBrouillonSuitLaFiche1794040000000 implements MigrationInterface {
  name = 'RepartitionBrouillonSuitLaFiche1794040000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION repartition_brouillon_suit_la_fiche() RETURNS trigger AS $$
      BEGIN
        UPDATE "repartition_enrolement"
           SET placements = placements - NEW.id::text
         WHERE "campagneId" = NEW."campagneId" AND placements ? NEW.id::text;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q.query(
      `DROP TRIGGER IF EXISTS repartition_brouillon_suit_la_fiche ON "enrole"`,
    );
    await q.query(`
      CREATE TRIGGER repartition_brouillon_suit_la_fiche
      AFTER UPDATE OF "departementRetenuId" ON "enrole"
      FOR EACH ROW
      WHEN (OLD."departementRetenuId" IS DISTINCT FROM NEW."departementRetenuId")
      EXECUTE FUNCTION repartition_brouillon_suit_la_fiche()`);
    await q.query(`
      WITH derniere AS MATERIALIZED (
        SELECT "entiteId" AS campagne, max(date) AS date
          FROM "journal" WHERE action = 'REPARTITION_VALIDEE' GROUP BY 1
      ), directs AS MATERIALIZED (
        SELECT "entiteId" AS id, details->>'departementRetenuId' AS dep, date
          FROM "journal" WHERE action = 'ENROLE_PLACE'
      )
      UPDATE "repartition_enrolement" r
         SET placements = coalesce((
           SELECT jsonb_object_agg(p.key, p.value)
             FROM jsonb_each(r.placements) p
             JOIN "enrole" e ON e.id::text = p.key
            WHERE e."noteId" IS NULL
              AND (p.value #>> '{}')::int <> coalesce(e."departementRetenuId", 0)
              AND NOT EXISTS (
                SELECT 1 FROM directs d
                 WHERE d.id = p.key
                   AND d.dep IS NOT DISTINCT FROM e."departementRetenuId"::text
                   AND d.date > coalesce(
                     (SELECT v.date FROM derniere v WHERE v.campagne = r."campagneId"::text),
                     '-infinity'))
         ), '{}'::jsonb)
       WHERE r.placements <> '{}'::jsonb`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP TRIGGER IF EXISTS repartition_brouillon_suit_la_fiche ON "enrole"`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS repartition_brouillon_suit_la_fiche()`,
    );
  }
}
