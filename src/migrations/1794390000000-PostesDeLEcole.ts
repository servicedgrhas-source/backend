import { MigrationInterface, QueryRunner } from 'typeorm';
import { cleCompacte, normaliser } from '../common/texte';

/**
 * Fonctions du personnel d'une école qui manquaient à la liste « Poste » (18/12/2026) : proposées
 * dans le champ « Fonction » du recensement sur le terrain. Un poste déjà là (même code : Censeur,
 * Directeur des études) n'est pas touché.
 */
const POSTES = ['Gardien', 'Surveillant', 'Censeur', 'Directeur des études'];
// (« Directeur des études » existe déjà sous le code DIRECTEURDETUDE)
const code = (l: string) =>
  l === 'Directeur des études' ? 'DIRECTEURDETUDE' : cleCompacte(l);

export class PostesDeLEcole1794390000000 implements MigrationInterface {
  name = 'PostesDeLEcole1794390000000';

  public async up(q: QueryRunner): Promise<void> {
    const [{ max }] = (await q.query(
      `SELECT coalesce(max(ordre), 0) AS max FROM referentiel WHERE type = 'POSTE'`,
    )) as { max: number }[];
    let ajoutes = 0;
    for (const [i, libelle] of POSTES.entries()) {
      const r = (await q.query(
        `INSERT INTO referentiel (type, code, libelle, "libelleNormalise", ordre, source)
         VALUES ('POSTE', $1, $2, $3, $4, 'SAISIE')
         ON CONFLICT (type, code) DO NOTHING RETURNING id`,
        [code(libelle), libelle, normaliser(libelle), Number(max) + i + 1],
      )) as unknown[];
      ajoutes += r.length;
    }
    console.log(`Postes de l'école ajoutés à la liste « Poste » : ${ajoutes}`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DELETE FROM referentiel WHERE type = 'POSTE' AND source = 'SAISIE' AND code = ANY($1)`,
      [['GARDIEN', 'SURVEILLANT']],
    );
  }
}
