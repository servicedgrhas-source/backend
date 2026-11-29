import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le lieu de service EST la structure de rattachement (29/11/2026 : « le lieu de service, c'est là où
 * l'agent travaille ; on ne doit pas en faire deux choses différentes »).
 *
 * - Une fiche rattachée a pour lieu de service le nom de sa structure (« DDEPPSA Pool » pour une
 *   direction départementale), quel que soit le chemin qui l'enregistre : saisie, import, contrôle
 *   des modifications, page « Lieu de service », mutation… (déclencheur de la base).
 * - Un texte différent écrit sur une fiche rattachée (ancien lieu, import, état nominatif) n'est pas
 *   perdu : il est gardé dans « lieuEcrit », et la fiche apparaît dans « Lieu de service › À
 *   trancher » jusqu'à ce que le DG choisisse (garder la structure, ou rattacher au lieu écrit).
 * - Une structure renommée : le lieu de service de ses agents suit.
 * - Une fiche sans structure garde son texte : c'est l'indice pour la rattacher.
 *
 * Une fois, pour toutes les fiches rattachées : le texte qui diffère est gardé dans « lieuEcrit », et
 * le lieu de service prend le nom de la structure.
 */
const LIEU = `CASE WHEN s.type = 'DDEPPSA' THEN coalesce(nullif(s.sigle, ''), s.nom) ELSE s.nom END`;
/**
 * Le texte écrit désigne-t-il la structure s, écrit autrement (accents, ponctuation, « de », « la »…) ?
 * Son nom, son sigle ou un ancien nom ; ou son nom propre seul (« GAMPO OLILOU » pour « Préscolaire
 * Gampo Olilou »), quand le texte ne dit aucun cycle (« CEG X » ne vaut pas « EP X »).
 */
const MEME_LIEU = (ecrit: string) =>
  `lieu_cle(${ecrit}) IN (lieu_cle(s.nom), lieu_cle(s.sigle), lieu_cle(${LIEU}))
   OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(s."anciensNoms", '[]'::jsonb)) n WHERE lieu_cle(n) = lieu_cle(${ecrit}))
   OR (lieu_sans_cycle(lieu_cle(${ecrit})) = lieu_cle(${ecrit}) AND lieu_cle(${ecrit}) <> ''
       AND lieu_sans_cycle(lieu_cle(s.nom)) = lieu_cle(${ecrit}))`;

export class LieuSuitLaStructure1793860000000 implements MigrationInterface {
  name = 'LieuSuitLaStructure1793860000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "agent_recense" ADD COLUMN IF NOT EXISTS "lieuEcrit" character varying`,
    );
    // Clé d'un nom : majuscules sans accents, lettres et chiffres, sans « de », « la », « et »…
    await q.query(`
      CREATE OR REPLACE FUNCTION lieu_cle(t text) RETURNS text IMMUTABLE LANGUAGE sql AS $$
        SELECT regexp_replace(
                 regexp_replace(
                   regexp_replace(
                     ' ' || regexp_replace(upper(translate(coalesce(t, ''),
                       'àáâäãåçèéêëìíîïñòóôöõùúûüýÿœÀÁÂÄÃÅÇÈÉÊËÌÍÎÏÑÒÓÔÖÕÙÚÛÜÝŸŒ',
                       'aaaaaaceeeeiiiinooooouuuuyyoAAAAAACEEEEIIIINOOOOOUUUUYYO')), '[^A-Z0-9]+', ' ', 'g') || ' ',
                     ' (DE|DU|DES|D|LA|LE|LES|L|ET|A) ', ' ', 'g'),
                   ' (DE|DU|DES|D|LA|LE|LES|L|ET|A) ', ' ', 'g'),
                 '[^A-Z0-9]', '', 'g')
      $$`);
    // La clé sans le mot du cycle au début (EP, CEG, lycée, préscolaire, centre d'alphabétisation…)
    await q.query(`
      CREATE OR REPLACE FUNCTION lieu_sans_cycle(c text) RETURNS text IMMUTABLE LANGUAGE sql AS $$
        SELECT regexp_replace(c,
          '^(ECOLEPRIMAIRE|ECOLEPREPRIMAIRE|ECOLEMATERNELLE|ECOLE|EP|CEP|CEG|LEG|LYCEEENSEIGNEMENTGENERAL|LYCEE|COLLEGEENSEIGNEMENTGENERAL|COLLEGE|CENTREEDUCATIONPRESCOLAIRE|PRESCOLAIRE|CENTREALPHABETISATION|CENTREALPHA|CA)', '')
      $$`);
    await q.query(`
      CREATE OR REPLACE FUNCTION lieu_suit_structure() RETURNS trigger AS $$
      DECLARE
        v text;
        ecrit text;
        nouveau boolean;
        meme boolean;
      BEGIN
        IF NEW."structureId" IS NULL THEN RETURN NEW; END IF;
        ecrit := nullif(trim(NEW.donnees->>'LIEU_SERVICE'), '');
        SELECT ${LIEU}, coalesce(${MEME_LIEU('ecrit')}, false) INTO v, meme
          FROM structure s WHERE s.id = NEW."structureId";
        IF v IS NULL THEN RETURN NEW; END IF;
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
    await q.query(
      `DROP TRIGGER IF EXISTS lieu_suit_structure ON agent_recense`,
    );
    await q.query(
      `CREATE TRIGGER lieu_suit_structure BEFORE INSERT OR UPDATE ON agent_recense
         FOR EACH ROW EXECUTE FUNCTION lieu_suit_structure()`,
    );
    // Une structure renommée : le lieu de service de ses agents suit
    await q.query(`
      CREATE OR REPLACE FUNCTION lieu_suit_le_nom() RETURNS trigger AS $$
      BEGIN
        UPDATE agent_recense a
           SET donnees = jsonb_set(coalesce(a.donnees, '{}'::jsonb), '{LIEU_SERVICE}',
                 to_jsonb(CASE WHEN NEW.type = 'DDEPPSA' THEN coalesce(nullif(NEW.sigle, ''), NEW.nom) ELSE NEW.nom END))
         WHERE a."structureId" = NEW.id;
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS lieu_suit_le_nom ON structure`);
    await q.query(
      `CREATE TRIGGER lieu_suit_le_nom AFTER UPDATE OF nom, sigle, type ON structure
         FOR EACH ROW WHEN (OLD.nom IS DISTINCT FROM NEW.nom OR OLD.sigle IS DISTINCT FROM NEW.sigle OR OLD.type IS DISTINCT FROM NEW.type)
         EXECUTE FUNCTION lieu_suit_le_nom()`,
    );
    // Une fois : le texte qui diffère est gardé, puis le lieu prend le nom de la structure
    await q.query(`
      UPDATE agent_recense a SET "lieuEcrit" = trim(a.donnees->>'LIEU_SERVICE')
        FROM structure s
       WHERE s.id = a."structureId" AND a."lieuEcrit" IS NULL
         AND nullif(trim(a.donnees->>'LIEU_SERVICE'), '') IS NOT NULL
         AND NOT (${MEME_LIEU(`trim(a.donnees->>'LIEU_SERVICE')`)})`);
    await q.query(`
      UPDATE agent_recense a SET donnees = jsonb_set(coalesce(a.donnees, '{}'::jsonb), '{LIEU_SERVICE}', to_jsonb(${LIEU}))
        FROM structure s
       WHERE s.id = a."structureId" AND a.donnees->>'LIEU_SERVICE' IS DISTINCT FROM ${LIEU}`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS lieu_suit_le_nom ON structure`);
    await q.query(`DROP FUNCTION IF EXISTS lieu_suit_le_nom()`);
    await q.query(
      `DROP TRIGGER IF EXISTS lieu_suit_structure ON agent_recense`,
    );
    await q.query(`DROP FUNCTION IF EXISTS lieu_suit_structure()`);
    await q.query(`DROP FUNCTION IF EXISTS lieu_cle(text)`);
    await q.query(`DROP FUNCTION IF EXISTS lieu_sans_cycle(text)`);
    // (les textes d'origine restent dans « lieuEcrit » : la colonne n'est pas retirée)
  }
}
