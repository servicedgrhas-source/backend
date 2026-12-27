import { Injectable, PipeTransform } from '@nestjs/common';
import { DataSource } from 'typeorm';

/*
 * Une école enregistrée deux fois, réunie avec l'autre au bureau pendant qu'une équipe la recense
 * (27/12/2026) : le téléphone, parti sans réseau, envoie encore pour la fiche en double. Ce travail va
 * à l'école gardée, comme tout ce que la fusion a déplacé (fonte-ecoles.ts) ; il restait sinon sur la
 * fiche fermée, hors de toutes les listes (une inspection réunie est supprimée : l'envoi était refusé).
 */

/** Au journal : les paires réunies d'un coup (« Écoles en double »), ou deux écoles (« Noms des écoles »). */
export const ECOLES_REUNIES = 'ECOLES_EN_DOUBLE_FONDUES';
export const ECOLES_FUSIONNEES = 'ECOLES_FUSION';

/** Pour chaque structure réunie avec une autre, celle qui est gardée aujourd'hui. Les autres n'y sont pas. */
export async function ecolesGardees(
  ds: Pick<DataSource, 'query'>,
  ids: unknown[],
): Promise<Map<number, number>> {
  const gardees = new Map<number, number>();
  const demandees = [...new Set(ids.map(Number))].filter(
    (x) => Number.isInteger(x) && x > 0 && x <= 2147483647,
  );
  if (!demandees.length) return gardees;
  const ouvertes = new Set(
    (
      await ds.query<{ id: number }[]>(
        `SELECT id FROM structure WHERE id = ANY($1::int[]) AND actif`,
        [demandees],
      )
    ).map((s) => s.id),
  );
  const autres = demandees.filter((x) => !ouvertes.has(x));
  // (presque toujours : le journal n'est lu que pour une structure fermée ou supprimée)
  if (!autres.length) return gardees;
  const paires = await ds.query<{ de: number; vers: number }[]>(
    `SELECT f.de, f.vers
       FROM (SELECT j.id, (p->'fermee'->>'id')::int AS de, (p->'gardee'->>'id')::int AS vers
               FROM journal j, jsonb_array_elements(j.details->'paires') p WHERE j.action = $1
              UNION ALL
             SELECT j.id, (j.details->'fermee'->>'id')::int, (j.details->'gardee'->>'id')::int
               FROM journal j WHERE j.action = $2
              UNION ALL
             SELECT j.id, (j.details->'fondue'->>'id')::int, j."entiteId"::int
               FROM journal j WHERE j.action = 'STRUCTURE_FONDUE') f
       LEFT JOIN structure s ON s.id = f.de
      WHERE s.actif IS NOT TRUE
      ORDER BY f.id`,
    [ECOLES_REUNIES, ECOLES_FUSIONNEES],
  );
  const vers = new Map(paires.map((p) => [p.de, p.vers]));
  for (const id of autres) {
    let x = id;
    // (réunie avec une école, réunie à son tour avec une autre)
    for (let n = 0; n < 10 && vers.has(x); n++) x = vers.get(x)!;
    if (x !== id) gardees.set(id, x);
  }
  return gardees;
}

/** Le numéro d'école d'une adresse de l'API, après ParseIntPipe : l'école gardée si elle a été réunie. */
@Injectable()
export class EcoleGardee implements PipeTransform<number, Promise<number>> {
  constructor(private readonly ds: DataSource) {}

  async transform(id: number) {
    return (await ecolesGardees(this.ds, [id])).get(id) ?? id;
  }
}
