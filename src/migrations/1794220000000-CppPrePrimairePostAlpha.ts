import { MigrationInterface, QueryRunner } from 'typeorm';
import { normaliser } from '../common/texte';

/**
 * Vocaux du DG, 12/12/2026.
 *
 * 1. Le CPP est une classe pré-primaire, à part : elle accueille avant le primaire les enfants qui
 *    n'ont pas fait l'école maternelle. C'est le « niveau 0 ». Le primaire commence au CPU (1re
 *    année), puis CE1 (2e), CE2 (3e), CM1 (4e), CM2 (5e).
 * 2. Post-alpha S1 = collège, post-alpha S2 = lycée : chaque niveau du post-alpha reprend le quota
 *    horaire du niveau correspondant (même année d'études et, au S2, même série). Les matières du
 *    lycée sont créées dans le post-alpha S2, qui n'en avait pas. Un niveau qui a déjà des heures
 *    n'est pas touché.
 */
export class CppPrePrimairePostAlpha1794220000000 implements MigrationInterface {
  name = 'CppPrePrimairePostAlpha1794220000000';

  public async up(q: QueryRunner): Promise<void> {
    // 1. Primaire : CPP au niveau 0, le CPU devient la 1re année
    const annees: [string, number][] = [
      ['CPP', 0],
      ['CPU', 1],
      ['CE1', 2],
      ['CE2', 3],
      ['CM1', 4],
      ['CM2', 5],
    ];
    for (const [code, annee] of annees)
      await q.query(
        `UPDATE "referentiel" SET "donnees" = "donnees" || jsonb_build_object('annee', $1::int), "ordre" = $1, "modifieLe" = now()
          WHERE "type" = 'NIVEAU' AND "parent" = 'PRIMAIRE' AND "code" = $2`,
        [annee, code],
      );
    await q.query(
      `UPDATE "referentiel" SET "libelle" = 'CPP (classe pré-primaire)',
              "libelleNormalise" = $1,
              "donnees" = "donnees" || jsonb_build_object('description', $2::text), "modifieLe" = now()
        WHERE "type" = 'NIVEAU' AND "parent" = 'PRIMAIRE' AND "code" = 'CPP'`,
      [
        normaliser('CPP (classe pré-primaire)'),
        'Classe pré-primaire : avant le primaire, pour les enfants qui n’ont pas fait l’école maternelle',
      ],
    );
    // Les lignes du quota horaire portent le nom du niveau
    const cpp = (await q.query(
      `SELECT "id", "libelle" FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'PRIMAIRE' AND "donnees"->>'niveau' = 'CPP'`,
    )) as { id: number; libelle: string }[];
    for (const l of cpp) {
      const libelle = `CPP (classe pré-primaire) · ${l.libelle.split(' · ')[1] ?? ''}`;
      await q.query(
        `UPDATE "referentiel" SET "libelle" = $1, "libelleNormalise" = $2 WHERE "id" = $3`,
        [libelle, normaliser(libelle), l.id],
      );
    }

    // 2. Post-alpha : S1 ← collège, S2 ← lycée
    await this.reprendre(q, 'COLLEGE', 'POST-ALPHA S1', 'PAI');
    await this.reprendre(q, 'LYCEE', 'POST-ALPHA S2', 'PAII');
  }

  private async reprendre(
    q: QueryRunner,
    source: string,
    cible: string,
    suffixe: string,
  ) {
    type Ref = {
      id: number;
      code: string;
      libelle: string;
      ordre: number;
      donnees: Record<string, unknown>;
    };
    const lire = (type: string, parent: string) =>
      q.query(
        `SELECT "id", "code", "libelle", "ordre", "donnees" FROM "referentiel" WHERE "type" = $1 AND "parent" = $2 AND "actif" = true`,
        [type, parent],
      ) as Promise<Ref[]>;
    const niveauxCible = await lire('NIVEAU', cible);
    if (!niveauxCible.length) return;
    const niveauxSource = await lire('NIVEAU', source);
    const lignesSource = await lire('PROGRAMME', source);
    const lignesCible = await lire('PROGRAMME', cible);
    const matieresSource = await lire('MATIERE', source);
    const matieresCible = await lire('MATIERE', cible);

    // Matière du post-alpha qui correspond à une matière du collège ou du lycée : même nom
    // (« Physique-Chimie » s'appelle « Sciences Physiques » au post-alpha S1), sinon créée
    const memeNom = (a: string) =>
      normaliser(a.replace(/physique-chimie/i, 'Sciences physiques'));
    const correspondance = new Map<string, { code: string; libelle: string }>();
    for (const m of matieresSource) {
      const trouvee = matieresCible.find(
        (x) => memeNom(x.libelle) === memeNom(m.libelle),
      );
      if (trouvee) {
        correspondance.set(m.code, {
          code: trouvee.code,
          libelle: trouvee.libelle,
        });
        continue;
      }
      const code = `${m.code.split(/[_-]/)[0]}_${suffixe}`.toUpperCase();
      const deja = (await q.query(
        `SELECT 1 FROM "referentiel" WHERE "type" = 'MATIERE' AND "code" = $1`,
        [code],
      )) as unknown[];
      if (!deja.length)
        await q.query(
          `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
           VALUES ('MATIERE', $1, $2, $3, $4, $5::jsonb, true, $6, 'PROGRAMME_OFFICIEL')`,
          [
            code,
            m.libelle,
            normaliser(m.libelle),
            cible,
            JSON.stringify({
              ...m.donnees,
              description: `${m.libelle} (${cible.replace('POST-ALPHA', 'Post-Alpha')})`,
            }),
            m.ordre,
          ],
        );
      correspondance.set(m.code, { code, libelle: m.libelle });
    }

    const serieDe = (x: Ref) =>
      typeof x.donnees.serie === 'string' ? x.donnees.serie : '';
    for (const n of niveauxCible) {
      // Un niveau qui a déjà des heures garde les siennes
      if (lignesCible.some((l) => l.donnees.niveau === n.code)) continue;
      const pareil = niveauxSource.find(
        (s) =>
          Number(s.donnees.annee) === Number(n.donnees.annee) &&
          serieDe(s) === serieDe(n),
      );
      if (!pareil) continue;
      for (const l of lignesSource.filter(
        (x) => x.donnees.niveau === pareil.code,
      )) {
        const matiere = correspondance.get(
          typeof l.donnees.matiere === 'string' ? l.donnees.matiere : '',
        );
        if (!matiere) continue;
        const code = `${n.code}|${matiere.code}`.toUpperCase().slice(0, 60);
        const libelle = `${n.libelle} · ${matiere.libelle}`;
        const deja = (await q.query(
          `SELECT 1 FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "code" = $1`,
          [code],
        )) as unknown[];
        if (deja.length) continue;
        await q.query(
          `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
           VALUES ('PROGRAMME', $1, $2, $3, $4, $5::jsonb, true, 0, 'PROGRAMME_OFFICIEL')`,
          [
            code,
            libelle,
            normaliser(libelle),
            cible,
            JSON.stringify({
              ...l.donnees,
              niveau: n.code,
              matiere: matiere.code,
            }),
          ],
        );
      }
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire automatiquement : niveaux et heures se corrigent dans Référentiels
  }
}
