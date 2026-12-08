import { SciencesPhysiquesSansTrait1794070000000 } from './1794070000000-SciencesPhysiquesSansTrait';

describe('Migration Sciences physiques sans trait d’union (08/12/2026)', () => {
  const lancer = async (quotas: Record<string, number>, sens: 'up' | 'down' = 'up') => {
    const requetes: { sql: string; params?: unknown[] }[] = [];
    let ecrit: Record<string, number> | null = null;
    const q = {
      query: (sql: string, params?: unknown[]) => {
        requetes.push({ sql, params });
        if (sql.startsWith('SELECT id, quotas')) return Promise.resolve([{ id: 1, quotas }]);
        if (sql.includes('SET quotas')) ecrit = JSON.parse(String(params?.[0])) as Record<string, number>;
        return Promise.resolve([]);
      },
    };
    await new SciencesPhysiquesSansTrait1794070000000()[sens](q as never);
    return { requetes, ecrit };
  };

  it('renomme les cases collège et lycée avec leurs places, sans toucher aux autres', async () => {
    const { requetes, ecrit } = await lancer({
      'CYCLE|1|Collège · Sciences-Physiques': 2,
      'CYCLE|1|Lycée · Sciences-Physiques': 1,
      'CYCLE|1|Collège · Maths': 3,
    });
    expect(ecrit).toEqual({
      'CYCLE|1|Collège · Sciences physiques': 2,
      'CYCLE|1|Lycée · Sciences physiques': 1,
      'CYCLE|1|Collège · Maths': 3,
    });
    expect(requetes[0].params).toEqual(['Sciences-Physiques', 'Sciences physiques']);
    expect(requetes[0].sql).toContain("statut = 'BROUILLON'");
  });

  it('n’écrase pas une case déjà tapée sous le nouveau nom', async () => {
    const { ecrit } = await lancer({
      'CYCLE|2|Collège · Sciences-Physiques': 4,
      'CYCLE|2|Collège · Sciences physiques': 1,
    });
    expect(ecrit).toBeNull();
  });

  it('se défait', async () => {
    const { ecrit } = await lancer({ 'CYCLE|3|Lycée · Sciences physiques': 5 }, 'down');
    expect(ecrit).toEqual({ 'CYCLE|3|Lycée · Sciences-Physiques': 5 });
  });
});
