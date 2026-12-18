import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Profil « Contrôleur du recensement » (18/12/2026) : il part de la page Recensement et voit ce qui
 * la suit (les recensements, le contrôle des données, le terrain, les recenseurs et leur suivi, les
 * rubriques recensées), rien d'autre. Compte vide, rôle de départ chef de service : il contrôle les
 * agents ajoutés et les fiches modifiées ; il ne décide pas (le DG décide). Le reste est en lecture :
 * il n'ouvre ni ne clôture un recensement, ne crée, ne bloque ni n'efface un recenseur.
 * Le rôle est ajouté une fois ; le DG le règle ensuite dans Administration › Droits par rubrique.
 */
const CLE = 'DROITS_RUBRIQUES';
const CODE = 'PERSO_CONTROLEUR_DU_RECENSEMENT';
const LIBELLE = 'Contrôleur du recensement';

export class ProfilControleurRecensement1794400000000 implements MigrationInterface {
  name = 'ProfilControleurRecensement1794400000000';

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
    c.roles[CODE] = {
      '/recensement': 'MODIFICATION',
      '/recensement/controle': 'MODIFICATION',
      '/recensement/campagnes': 'LECTURE',
      '/recensement/terrain': 'LECTURE',
      '/recensement/recenseurs': 'LECTURE',
      '/recensement/recenseurs/suivi': 'LECTURE',
      '/recensement/rubriques': 'LECTURE',
    };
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
