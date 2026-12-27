import type { UtilisateurConnecte } from '../auth/auth';
import { EtablissementsService } from '../etablissements/etablissements.service';
import { heureDuConstat } from './constats-terrain.service';
import { TerrainService } from './terrain.service';

/** Ce que le téléphone envoie (essai complet du 27/12/2026). Aucune personne réelle. */
describe('Envoi du terrain', () => {
  const u = { id: '1', nom: 'EXEMPLE' } as UtilisateurConnecte;

  describe('Un bâtiment et sa position', () => {
    const service = () => {
      const crees: unknown[] = [];
      const places: unknown[] = [];
      const ecoles = {
        // (la vraie lecture de la position, sans base)
        lirePosition: (d: { latitude?: unknown; longitude?: unknown }) =>
          EtablissementsService.prototype.lirePosition.call(null, d) as unknown,
        enregistrerBatiment: (...x: unknown[]) => {
          crees.push(x);
          return Promise.resolve({ id: 7 });
        },
        localiser: (...x: unknown[]) => {
          places.push(x);
          return Promise.resolve();
        },
      };
      const terrain = Object.assign(
        Object.create(TerrainService.prototype) as object,
        { ecoles, ds: { query: () => Promise.resolve([]) } },
      ) as unknown as TerrainService;
      return { terrain, crees, places };
    };

    it('hors du Congo : refusé avant d’être créé (chaque renvoi en créait un de plus)', async () => {
      const { terrain, crees } = service();
      await expect(
        terrain.ajouterBatiment(u, 1, {
          cle: 'bat-1',
          nom: 'Bâtiment A',
          latitude: 48.85,
          longitude: 2.35,
        }),
      ).rejects.toThrow(/n’est pas au Congo/);
      expect(crees).toHaveLength(0);
    });

    it('au Congo : créé, puis placé ; sans position : créé seulement', async () => {
      const a = service();
      await expect(
        a.terrain.ajouterBatiment(u, 1, {
          nom: 'Bâtiment A',
          latitude: -4.26,
          longitude: 15.28,
        }),
      ).resolves.toEqual({ id: 7, nom: 'Bâtiment A' });
      expect([a.crees.length, a.places.length]).toEqual([1, 1]);
      const b = service();
      await b.terrain.ajouterBatiment(u, 1, { nom: 'B', latitude: null });
      expect([b.crees.length, b.places.length]).toEqual([1, 0]);
    });
  });

  it('école réunie avec une autre au bureau depuis : l’agent ajouté sur place va dans l’école gardée', async () => {
    const appels: unknown[] = [];
    const terrain = Object.assign(
      Object.create(TerrainService.prototype) as object,
      {
        envoisEnCours: new Map(),
        ds: {
          // (1 est fermée, réunie avec 2 ; rien d'autre dans la base)
          query: (sql: string) =>
            Promise.resolve(
              /FROM journal/.test(sql) ? [{ de: 1, vers: 2 }] : [],
            ),
        },
        rec: {
          creer: (_u: unknown, d: { structureId: number }) => {
            appels.push(['creer', d.structureId]);
            return Promise.resolve({ id: 9 });
          },
        },
        constats: {
          noterAgent: (_u: unknown, agentId: number, structureId: number) => {
            appels.push(['vu', agentId, structureId]);
            return Promise.resolve();
          },
        },
        journal: { log: () => Promise.resolve() },
        colonnes: () => ({ colonnes: [], statuts: [] }),
        semblables: () => Promise.resolve([]),
      },
    ) as unknown as TerrainService;
    await expect(
      terrain.envoyer(u, [
        {
          cle: 'nouvel-agent-1',
          statut: 'VOLONTAIRE',
          ecoleId: 1,
          structureId: 1,
          donnees: { NOMS_PRENOMS: 'EXEMPLE Nouveau' },
        },
      ]),
    ).resolves.toEqual({
      resultats: [{ cle: 'nouvel-agent-1', ok: true, id: 9 }],
    });
    expect(appels).toEqual([
      ['creer', 2],
      ['vu', 9, 2],
    ]);
  });

  it('l’heure du constat : celle de l’appareil, sauf impossible', () => {
    const hier = new Date(Date.now() - 86_400_000).toISOString();
    expect(heureDuConstat(hier)).toBe(hier);
    const ecart = (x?: string | null) =>
      Math.abs(new Date(heureDuConstat(x)).getTime() - Date.now());
    const jours = (n: number) =>
      new Date(Date.now() + n * 86_400_000).toISOString();
    for (const faux of [null, 'n’importe quoi', jours(3), jours(-90)])
      expect(ecart(faux)).toBeLessThan(5_000);
  });
});
