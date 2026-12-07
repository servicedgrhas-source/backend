import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Répartition de l'enrôlement (07/12/2026) : les places tapées avec l'ancien critère « Spécialité »
 * (« SPECIALITE|dép|PHILO ») étaient celles du lycée (DG : « on a donné les départements en fonction
 * de la spécialité, notamment au lycée » ; en ligne, 170 places, les nombres du lycée de la fiche du
 * chef). Elles passent dans les lignes « Lycée · matière » de la fiche, sans écraser une place déjà
 * tapée. Une spécialité inconnue reste telle quelle (invisible, rien n'est perdu).
 */

/** Spécialité de l'ancien critère (lettres seules, sans accents) → matière de la fiche du chef. */
const MATIERES_LYCEE: Record<string, string> = {
  FRANCAIS: 'Français',
  ANGLAIS: 'Anglais',
  HISTOIREGEO: 'Histoire-Géo',
  HISTOIREGEOGRAPHIE: 'Histoire-Géo',
  MATHS: 'Maths',
  MATHEMATIQUES: 'Maths',
  PHYSCHIMIE: 'Phys-Chimie',
  PHYSIQUECHIMIE: 'Phys-Chimie',
  SVT: 'SVT',
  PHILO: 'Philo',
  PHILOSOPHIE: 'Philo',
  ESPAGNOL: 'Espagnol',
  RUSSE: 'Russe',
  CHINOIS: 'Chinois',
  ALLEMAND: 'Allemand',
  ARABE: 'Arabe',
};

const lettres = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');

export class RepartitionPlacesSpecialiteLycee1794030000000 implements MigrationInterface {
  name = 'RepartitionPlacesSpecialiteLycee1794030000000';

  public async up(q: QueryRunner): Promise<void> {
    const lignes = (await q.query(
      `SELECT id, quotas FROM "repartition_enrolement"`,
    )) as { id: number; quotas: Record<string, number> | null }[];
    for (const r of lignes) {
      const avant = r.quotas ?? {};
      const apres: Record<string, number> = {};
      let change = false;
      // Les places déjà tapées dans la fiche d'abord : elles l'emportent
      for (const [k, n] of Object.entries(avant))
        if (!k.startsWith('SPECIALITE|')) apres[k] = n;
      for (const [k, n] of Object.entries(avant)) {
        if (!k.startsWith('SPECIALITE|')) continue;
        const [, dep, ...reste] = k.split('|');
        const matiere = MATIERES_LYCEE[lettres(reste.join('|'))];
        const cible = `CYCLE|${dep}|Lycée · ${matiere}`;
        if (!matiere || cible in apres) {
          apres[k] = n;
          continue;
        }
        apres[cible] = n;
        change = true;
      }
      if (change)
        await q.query(
          `UPDATE "repartition_enrolement" SET quotas = $1::jsonb WHERE id = $2`,
          [JSON.stringify(apres), r.id],
        );
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire : les places restent dans la fiche.
  }
}
