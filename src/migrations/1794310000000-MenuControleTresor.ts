import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ordre du menu (DG, 14/12/2026) : Contrôle et vérification avant les notes de service (on contrôle
 * d'abord), Programme Trésor (ex-Banque mondiale) en dernier, après Administration ; les mutations
 * ne sont plus un domaine du Personnel (elles sont dans les demandes de prestations).
 *
 * Le programme a déjà ce nouvel ordre ; le menu réglé par le DG (Administration › Menu) garde le sien :
 * on n'y change que ces places, le reste du réglage est gardé tel quel.
 */
export class MenuControleTresor1794310000000 implements MigrationInterface {
  name = 'MenuControleTresor1794310000000';

  public async up(q: QueryRunner): Promise<void> {
    await this.ranger(q, (menu) => {
      const sans = menu.filter(
        (m) => m !== 'espace:controle' && m !== 'espace:banque-mondiale',
      );
      const notes = sans.indexOf('espace:notes');
      if (menu.includes('espace:controle'))
        sans.splice(notes >= 0 ? notes : sans.length, 0, 'espace:controle');
      if (menu.includes('espace:banque-mondiale'))
        sans.push('espace:banque-mondiale');
      return sans;
    });
  }

  public async down(q: QueryRunner): Promise<void> {
    await this.ranger(q, (menu) => {
      const sans = menu.filter(
        (m) => m !== 'espace:controle' && m !== 'espace:banque-mondiale',
      );
      const admin = sans.indexOf('espace:administration');
      const notes = sans.indexOf('espace:notes');
      const ajout = [
        ...(menu.includes('espace:controle') ? ['espace:controle'] : []),
        ...(menu.includes('espace:banque-mondiale')
          ? ['espace:banque-mondiale']
          : []),
      ];
      sans.splice(
        admin >= 0 ? admin : notes >= 0 ? notes + 1 : sans.length,
        0,
        ...ajout,
      );
      return sans;
    });
  }

  private async ranger(q: QueryRunner, f: (menu: string[]) => string[]) {
    const [ligne] = (await q.query(
      `SELECT valeur FROM parametre WHERE cle = 'MENU_CONFIG'`,
    )) as { valeur: string }[];
    if (!ligne) return;
    let c: {
      structure?: { menu?: unknown; poles?: Record<string, unknown> };
    };
    try {
      c = JSON.parse(ligne.valeur) as typeof c;
    } catch {
      return;
    }
    const s = c.structure;
    if (!s || !Array.isArray(s.menu)) return;
    s.menu = f(s.menu.filter((m): m is string => typeof m === 'string'));
    const rh = s.poles?.rh;
    if (Array.isArray(rh)) s.poles!.rh = rh.filter((e) => e !== 'mutations');
    await q.query(
      `UPDATE parametre SET valeur = $1 WHERE cle = 'MENU_CONFIG'`,
      [JSON.stringify(c)],
    );
  }
}
