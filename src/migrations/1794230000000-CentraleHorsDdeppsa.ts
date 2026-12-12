import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG, 12/12/2026 : « une DDEPPSA ne gère pas le personnel des structures centrales ; la DDEPPSA,
 * c'est la DDEPPSA, ses inspections et ses écoles ».
 *
 * Une fiche rattachée à une structure de l'administration centrale (structure sans département :
 * cabinet, directions, services, bureaux, organismes sous tutelle) ne relève d'aucune DDEPPSA : son
 * département de gestion (colonne « departementId ») est vide. Elle n'entre donc ni dans les chiffres
 * d'un département ni dans ce que voit le compte d'une DDEPPSA. La rubrique « Département » de la
 * fiche dit seulement où l'agent travaille : Brazzaville quand rien n'est écrit (la centrale y est),
 * une autre valeur gardée si elle est écrite (inspecteurs en poste à l'intérieur du pays…).
 *
 * Le déclencheur lieu_suit_structure (migration DepartementSuitLaStructure) est repris de la base
 * et complété ; s'il ne correspond plus au texte attendu, la migration s'arrête sans rien changer.
 */
export class CentraleHorsDdeppsa1794230000000 implements MigrationInterface {
  name = 'CentraleHorsDdeppsa1794230000000';

  public async up(q: QueryRunner): Promise<void> {
    const [{ d }] = (await q.query(
      `SELECT pg_get_functiondef('lieu_suit_structure'::regproc) AS d`,
    )) as { d: string }[];
    const avant = `            NEW.donnees := jsonb_set(coalesce(NEW.donnees, '{}'::jsonb), '{DEPARTEMENT}', to_jsonb(code));
          END IF;
        END IF;`;
    const apres = `            NEW.donnees := jsonb_set(coalesce(NEW.donnees, '{}'::jsonb), '{DEPARTEMENT}', to_jsonb(code));
          END IF;
        ELSE
          -- Administration centrale (DG, 12/12/2026) : gérée par aucune DDEPPSA ; la rubrique dit où
          -- l'agent travaille, Brazzaville si rien n'est écrit
          NEW."departementId" := NULL;
          -- Vide, ou repris de la structure quittée (une école de l'intérieur…) : Brazzaville
          IF coalesce(trim(NEW.donnees->>'DEPARTEMENT'), '') = ''
             OR (TG_OP = 'UPDATE' AND NEW."structureId" IS DISTINCT FROM OLD."structureId"
                 AND NEW.donnees->>'DEPARTEMENT' = (SELECT dq.code FROM structure sq JOIN departement dq ON dq.id = sq."departementId" WHERE sq.id = OLD."structureId")) THEN
            NEW.donnees := jsonb_set(coalesce(NEW.donnees, '{}'::jsonb), '{DEPARTEMENT}', to_jsonb('BRAZZAVILLE'::text));
          END IF;
        END IF;`;
    if (!d.includes('Administration centrale (DG, 12/12/2026)')) {
      if (d.split(avant).length !== 2)
        throw new Error(
          'lieu_suit_structure ne correspond plus au texte attendu : rien n’est changé.',
        );
      await q.query(d.replace(avant, apres));
    }

    // Une fois : les fiches de la centrale sortent des départements
    await q.query(`
      UPDATE agent_recense a SET "departementId" = NULL
        FROM structure s
       WHERE s.id = a."structureId" AND s."departementId" IS NULL AND a."departementId" IS NOT NULL`);
    await q.query(`
      UPDATE agent_recense a
         SET donnees = jsonb_set(coalesce(a.donnees, '{}'::jsonb), '{DEPARTEMENT}', to_jsonb('BRAZZAVILLE'::text))
        FROM structure s
       WHERE s.id = a."structureId" AND s."departementId" IS NULL
         AND coalesce(trim(a.donnees->>'DEPARTEMENT'), '') = ''
         AND EXISTS (SELECT 1 FROM departement WHERE code = 'BRAZZAVILLE')`);
  }

  public async down(): Promise<void> {
    // Rien à défaire automatiquement
  }
}
