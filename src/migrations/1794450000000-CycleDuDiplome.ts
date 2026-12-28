import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  cycleDuDiplome,
  cyclesDesDiplomes,
} from '../recensement/cycle-diplome';

/**
 * « Cycle du diplôme » (28/12/2026) : les fiches qui ont déjà leur diplôme professionnel reçoivent le
 * cycle que la table des diplômes lui donne. En ligne : 15 615 fiches sur 23 022 ; les 7 407 autres
 * (dont 6 518 CFEEN, primaire ou préscolaire) restent à choisir. Un cycle déjà écrit ne change pas.
 */
export class CycleDuDiplome1794450000000 implements MigrationInterface {
  name = 'CycleDuDiplome1794450000000';

  public async up(q: QueryRunner): Promise<void> {
    const cycles = cyclesDesDiplomes(
      (await q.query(`SELECT cycle, ecritures FROM "regle_diplome"`)) as {
        cycle: string;
        ecritures: string[];
      }[],
    );
    const ecrits = (await q.query(
      `SELECT DISTINCT donnees->>'DIPLOME_PRO' AS diplome FROM "agent_recense"
        WHERE donnees->>'DIPLOME_PRO' <> ''`,
    )) as { diplome: string }[];
    const connus = ecrits
      .map((x) => ({ ...x, cycle: cycleDuDiplome(cycles, x.diplome) }))
      .filter((x) => x.cycle);
    if (!connus.length) return;
    await q.query(
      `UPDATE "agent_recense" a
          SET donnees = jsonb_set(a.donnees, '{CYCLE_DIPLOME}', to_jsonb(x.cycle))
         FROM jsonb_to_recordset($1::jsonb) AS x(diplome text, cycle text)
        WHERE a.donnees->>'DIPLOME_PRO' = x.diplome
          AND coalesce(a.donnees->>'CYCLE_DIPLOME', '') = ''`,
      [JSON.stringify(connus)],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "agent_recense" SET donnees = donnees - 'CYCLE_DIPLOME'
        WHERE donnees->>'CYCLE_DIPLOME' IS NOT NULL`,
    );
  }
}
