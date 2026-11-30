import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le département de la fiche suit sa structure (30/11/2026), comme le lieu de service : une fiche
 * rattachée à une structure d'un département prend ce département (colonne et rubrique DEPARTEMENT),
 * quel que soit le chemin qui l'enregistre ; une école qui change de département emmène ses agents.
 * Une fois : les fiches dont le département diffère de celui de leur structure (494 en ligne) sont
 * alignées. Une structure sans département (administration centrale) ne change rien.
 *
 * (Le déclencheur lieu_suit_structure de la migration LieuSuitLaStructure est réécrit avec le
 * département en plus ; ses morceaux sont recopiés ici : une migration n'exporte pas de fonction.)
 */
const LIEU = `CASE WHEN s.type = 'DDEPPSA' THEN coalesce(nullif(s.sigle, ''), s.nom) ELSE s.nom END`;
const MEME_LIEU = (ecrit: string) =>
  `lieu_cle(${ecrit}) IN (lieu_cle(s.nom), lieu_cle(s.sigle), lieu_cle(${LIEU}))
   OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(s."anciensNoms", '[]'::jsonb)) n WHERE lieu_cle(n) = lieu_cle(${ecrit}))
   OR (lieu_sans_cycle(lieu_cle(${ecrit})) = lieu_cle(${ecrit}) AND lieu_cle(${ecrit}) <> ''
       AND lieu_sans_cycle(lieu_cle(s.nom)) = lieu_cle(${ecrit}))`;

export class DepartementSuitLaStructure1793890000000 implements MigrationInterface {
  name = 'DepartementSuitLaStructure1793890000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION lieu_suit_structure() RETURNS trigger AS $$
      DECLARE
        v text;
        ecrit text;
        nouveau boolean;
        meme boolean;
        dep integer;
        code text;
      BEGIN
        IF NEW."structureId" IS NULL THEN RETURN NEW; END IF;
        ecrit := nullif(trim(NEW.donnees->>'LIEU_SERVICE'), '');
        SELECT ${LIEU}, coalesce(${MEME_LIEU('ecrit')}, false), s."departementId", d.code
          INTO v, meme, dep, code
          FROM structure s LEFT JOIN departement d ON d.id = s."departementId"
         WHERE s.id = NEW."structureId";
        IF v IS NULL THEN RETURN NEW; END IF;
        -- Le département de la structure (30/11/2026)
        IF dep IS NOT NULL THEN
          NEW."departementId" := dep;
          IF code IS NOT NULL AND NEW.donnees->>'DEPARTEMENT' IS DISTINCT FROM code THEN
            NEW.donnees := jsonb_set(coalesce(NEW.donnees, '{}'::jsonb), '{DEPARTEMENT}', to_jsonb(code));
          END IF;
        END IF;
        -- Un texte que l'enregistrement apporte (pas celui que la fiche avait déjà)
        nouveau := TG_OP = 'INSERT' OR ecrit IS DISTINCT FROM nullif(trim(OLD.donnees->>'LIEU_SERVICE'), '');
        -- Rattachée ailleurs : l'ancien désaccord ne vaut plus (un texte nouveau qui contredit la
        -- nouvelle structure est gardé juste après)
        IF TG_OP = 'UPDATE' AND NEW."structureId" IS DISTINCT FROM OLD."structureId"
           AND NEW."lieuEcrit" IS NOT DISTINCT FROM OLD."lieuEcrit" THEN
          NEW."lieuEcrit" := NULL;
        END IF;
        IF ecrit IS NOT DISTINCT FROM v THEN RETURN NEW; END IF;
        -- Un texte qui dit autre chose que la structure : gardé, à trancher
        IF nouveau AND ecrit IS NOT NULL AND NOT meme THEN
          NEW."lieuEcrit" := ecrit;
        END IF;
        NEW.donnees := jsonb_set(coalesce(NEW.donnees, '{}'::jsonb), '{LIEU_SERVICE}', to_jsonb(v));
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql`);
    // Une structure qui change de département emmène ses agents (le déclencheur ci-dessus le fait)
    await q.query(`DROP TRIGGER IF EXISTS lieu_suit_le_nom ON structure`);
    await q.query(
      `CREATE TRIGGER lieu_suit_le_nom AFTER UPDATE OF nom, sigle, type, "departementId" ON structure
         FOR EACH ROW WHEN (OLD.nom IS DISTINCT FROM NEW.nom OR OLD.sigle IS DISTINCT FROM NEW.sigle
                            OR OLD.type IS DISTINCT FROM NEW.type OR OLD."departementId" IS DISTINCT FROM NEW."departementId")
         EXECUTE FUNCTION lieu_suit_le_nom()`,
    );
    // Une fois : les fiches dont le département diffère de celui de leur structure
    await q.query(`
      UPDATE agent_recense a SET "departementId" = s."departementId"
        FROM structure s JOIN departement d ON d.id = s."departementId"
       WHERE s.id = a."structureId"
         AND (a."departementId" IS DISTINCT FROM s."departementId" OR a.donnees->>'DEPARTEMENT' IS DISTINCT FROM d.code)`);
  }

  public async down(): Promise<void> {
    // (le département aligné reste ; le déclencheur précédent se remet par la migration LieuSuitLaStructure)
  }
}
