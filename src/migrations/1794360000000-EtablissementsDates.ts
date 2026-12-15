import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Des écoles portent une date de l'histoire du Congo (« 31 Juillet 1968 », « 18 Mars 1977 ») :
 * à l'import, Excel en avait fait des dates (« 1968-07-31 ») et, en tirant la cellule vers le bas,
 * une suite (« 1968-08-01 » … « 1968-08-06 », Nkéni-Alima). On remet le nom en lettres dans le
 * registre des volontaires et des communautaires et dans les états de bourse non validés
 * (15/12/2026 : 34 personnes en ligne, états d'août, de septembre et d'octobre en brouillon).
 */
export class EtablissementsDates1794360000000 implements MigrationInterface {
  name = 'EtablissementsDates1794360000000';

  public async up(q: QueryRunner): Promise<void> {
    const remettre = async (table: string, filtre: string) => {
      // La suite tirée par Excel depuis « 31 juillet 1968 »
      await q.query(
        `UPDATE ${table} SET etablissement = '31 JUILLET 1968'
          WHERE etablissement ~ '^\\s*1968-08-0[1-9]\\s*$' ${filtre}`,
      );
      // Toute autre date : écrite en lettres
      await q.query(
        `UPDATE ${table} SET etablissement =
           ltrim(to_char(to_date(left(trim(etablissement), 10), 'YYYY-MM-DD'), 'DD'), '0') || ' ' ||
           (ARRAY['JANVIER','FÉVRIER','MARS','AVRIL','MAI','JUIN','JUILLET','AOÛT','SEPTEMBRE',
                  'OCTOBRE','NOVEMBRE','DÉCEMBRE'])[extract(month FROM to_date(left(trim(etablissement), 10), 'YYYY-MM-DD'))::int]
           || ' ' || left(trim(etablissement), 4)
          WHERE etablissement ~ '^\\s*\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])(T[\\d:.]+Z?)?\\s*$' ${filtre}`,
      );
    };
    await remettre('volontaire', '');
    await remettre(
      'ligne_bourse',
      `AND "etatId" IN (SELECT id FROM etat_bourse WHERE statut <> 'VALIDE')`,
    );
  }

  public async down(): Promise<void> {
    // Rien à défaire : les dates n'étaient pas des données
  }
}
