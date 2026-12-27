import { EcoleGardee, ecolesGardees } from './ecole-gardee';
import type { DataSource } from 'typeorm';

/** Une école réunie avec une autre pendant qu'une équipe la recense (27/12/2026). */
describe('L’école gardée', () => {
  /** 1 ouverte ; 2 réunie avec 3, elle-même réunie avec 4 ; 5 fermée ; 6 inspection réunie avec 7, supprimée. */
  const base = () => {
    const lectures: string[] = [];
    const query = (sql: string, p: unknown[]) => {
      lectures.push(sql);
      return Promise.resolve(
        /FROM journal/.test(sql)
          ? [
              { de: 2, vers: 3 },
              { de: 3, vers: 4 },
              { de: 6, vers: 7 },
            ]
          : [1, 4, 7]
              .filter((id) => (p[0] as number[]).includes(id))
              .map((id) => ({ id })),
      );
    };
    return { ds: { query } as unknown as DataSource, lectures };
  };

  it('suit les réunions jusqu’à l’école ouverte ; une école fermée sans réunion reste elle-même', async () => {
    const { ds } = base();
    const r = await ecolesGardees(ds, [1, 2, '3', 5, 6, null, undefined, 'x']);
    expect([...r]).toEqual([
      [2, 4],
      [3, 4],
      [6, 7],
    ]);
  });

  it('école ouverte, ou rien à chercher : le journal n’est pas lu', async () => {
    const { ds, lectures } = base();
    expect((await ecolesGardees(ds, [1, 4])).size).toBe(0);
    expect((await ecolesGardees(ds, [undefined, 0, -3])).size).toBe(0);
    expect(lectures).toHaveLength(1);
  });

  it('dans une adresse de l’API : le numéro de l’école gardée, ou le même', async () => {
    const tuyau = new EcoleGardee(base().ds);
    await expect(tuyau.transform(2)).resolves.toBe(4);
    await expect(tuyau.transform(1)).resolves.toBe(1);
    await expect(tuyau.transform(5)).resolves.toBe(5);
  });
});
