import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Profil « Pointage du bottin » (02/12/2026) : la personne qui rapproche chaque mois le bottin de la
 * Solde des volontaires et des communautaires encore payés par la bourse. Compte vide : elle ne voit
 * que la page « Pointage du bottin ». Rôle de départ chef de service, pour pouvoir sortir du
 * registre et passer en fonctionnaire ceux qui ont reçu leur matricule.
 * Le rôle est ajouté une fois ; le DG le règle ensuite dans Administration › Droits par rubrique.
 */
const CLE = 'DROITS_RUBRIQUES';
const CODE = 'PERSO_POINTAGE_DU_BOTTIN';
const LIBELLE = 'Pointage du bottin';

export class ProfilPointageBottin1793910000000 implements MigrationInterface {
  name = 'ProfilPointageBottin1793910000000';

  public async up(q: QueryRunner): Promise<void> {
    const lignes = (await q.query(
      `SELECT valeur FROM parametre WHERE cle = $1`,
      [CLE],
    )) as { valeur: string }[];
    let c: {
      roles?: Record<string, Record<string, string>>;
      utilisateurs?: Record<string, unknown>;
      rolesPerso?: Record<string, { libelle: string }>;
      attributions?: Record<string, string>;
    } = {};
    try {
      c = JSON.parse(lignes[0]?.valeur || '{}') as typeof c;
    } catch {
      return; // réglage illisible : on n'y touche pas
    }
    c.roles ??= {};
    c.utilisateurs ??= {};
    c.rolesPerso ??= {};
    const existe =
      !!c.rolesPerso[CODE] ||
      Object.values(c.rolesPerso).some(
        (r) => r?.libelle?.trim().toLowerCase() === LIBELLE.toLowerCase(),
      );
    if (existe) return;
    c.rolesPerso[CODE] = {
      libelle: LIBELLE,
      base: 'CHEF_SERVICE',
      vide: true,
    } as never;
    c.roles[CODE] = { '/enrolement/bottin': 'MODIFICATION' };
    await q.query(
      `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
       ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
      [CLE, JSON.stringify(c), 'Droits par rubrique (Administration › Droits)'],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    const lignes = (await q.query(
      `SELECT valeur FROM parametre WHERE cle = $1`,
      [CLE],
    )) as { valeur: string }[];
    if (!lignes[0]) return;
    const c = JSON.parse(lignes[0].valeur) as {
      roles?: Record<string, unknown>;
      rolesPerso?: Record<string, unknown>;
      attributions?: Record<string, string>;
    };
    delete c.rolesPerso?.[CODE];
    delete c.roles?.[CODE];
    for (const [id, code] of Object.entries(c.attributions ?? {}))
      if (code === CODE) delete c.attributions![id];
    await q.query(`UPDATE parametre SET valeur = $2 WHERE cle = $1`, [
      CLE,
      JSON.stringify(c),
    ]);
  }
}
