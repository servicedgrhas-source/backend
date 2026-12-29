import type { UtilisateurConnecte } from '../auth/auth';
import type { AgentRecense } from '../entities';
import { configDefaut } from './configuration';
import {
  type FicheDto,
  RecensementService,
  type RubriqueRefusee,
} from './recensement.service';
import { type ModificationTerrain, TerrainService } from './terrain.service';

/**
 * 28/12/2026 : une adresse e-mail mal écrite retenait toute la fiche sur le téléphone (la même ligne
 * refusée pendant cinq heures). La rubrique fausse reste à corriger, tout le reste est enregistré.
 * Aucune personne réelle.
 */
describe('Une case fausse ne retient plus la fiche', () => {
  const u = { id: '1', nom: 'EXEMPLE' } as UtilisateurConnecte;

  /** La fiche d'un agent, sans base : ce qui est enregistré se lit dans « gardee ». */
  const fiche = (
    donnees: Record<string, unknown>,
    autres: { nom?: string; matricule?: string; qui?: string }[] = [],
  ) => {
    const a = {
      id: 5,
      statut: 'FONCTIONNAIRE',
      structureId: 1,
      departementId: 2,
      nomNormalise: 'EXEMPLE ANCIEN',
      dateNaissance: null,
      matricule: 'ANCIEN1A',
      donnees: { NOMS_PRENOMS: 'EXEMPLE Ancien', ...donnees },
    } as unknown as AgentRecense;
    const gardee: { a?: AgentRecense; controle?: unknown } = {};
    const s = Object.assign(
      Object.create(RecensementService.prototype) as object,
      {
        config: { get: () => configDefaut() },
        agents: {
          query: (sql: string) =>
            Promise.resolve(
              /'ECHELLE'/.test(sql)
                ? [
                    {
                      code: '1',
                      libelle: 'Échelle 1',
                      donnees: { nombreEchelons: 16 },
                    },
                    {
                      code: '3',
                      libelle: 'Échelle 3',
                      donnees: { nombreEchelons: 4, echelonsHorsClasse: 0 },
                    },
                  ]
                : [],
            ),
          save: (x: AgentRecense) => {
            gardee.a = structuredClone(x);
            return Promise.resolve(x);
          },
          manager: {
            save: (_e: unknown, m: { champs: unknown }) => {
              gardee.controle = m.champs;
              return Promise.resolve(m);
            },
          },
        },
        journal: { log: () => Promise.resolve() },
        perimetre: () => Promise.resolve({ tous: true }),
        trouver: () => Promise.resolve(a),
        cyclesDesDiplomes: () => Promise.resolve([]),
        rattachement: () =>
          Promise.resolve({ structureId: 1, departementId: 2 }),
        piecesFournies: () => Promise.resolve(new Map()),
        suivreLesPieces: () => Promise.resolve(),
        campagneOuverte: () => Promise.resolve(1),
        semblables: (nom: string, _d: unknown, matricule: string | null) =>
          Promise.resolve(
            autres
              .filter(
                (x) =>
                  (x.nom && x.nom === nom) ||
                  (x.matricule && x.matricule === matricule),
              )
              .map((x) => ({
                id: 8,
                nomComplet: x.qui ?? 'EXEMPLE Autre',
                numeroFiche: 'REC-000008',
              })),
          ),
      },
    ) as unknown as RecensementService;
    const modifier = async (dto: FicheDto) => {
      const refus: RubriqueRefusee[] = [];
      await s.modifier(u, 5, { recensement: true, ...dto }, refus);
      return refus;
    };
    return { s, gardee, modifier };
  };

  it('e-mail et téléphone faux : eux seuls restent, comme avant dans la base ; le reste est enregistré', async () => {
    const { gardee, modifier } = fiche({ MAIL: 'ancien@exemple.com' });
    const refus = await modifier({
      donnees: {
        MAIL: 'exemple@gmail',
        TELEPHONE_1: '06 64',
        ADRESSE: '12 rue Exemple',
        GRADE: 'Instituteur',
      },
    });
    expect(refus.map((x) => x.code).sort()).toEqual(['MAIL', 'TELEPHONE_1']);
    expect(refus.find((x) => x.code === 'MAIL')?.erreur).toBe(
      '« exemple@gmail » n’est pas une adresse e-mail.',
    );
    expect(gardee.a?.donnees).toMatchObject({
      MAIL: 'ancien@exemple.com',
      ADRESSE: '12 rue Exemple',
      GRADE: 'Instituteur',
    });
    expect(gardee.a?.donnees).not.toHaveProperty('TELEPHONE_1');
    // (le contrôle ne voit que ce qui a changé)
    expect(Object.keys(gardee.controle as object).sort()).toEqual([
      'ADRESSE',
      'GRADE',
    ]);
  });

  it('au bureau, la règle ne change pas : la valeur mal écrite est refusée, rien n’est enregistré', async () => {
    const { s, gardee } = fiche({});
    await expect(
      s.modifier(u, 5, {
        donnees: { MAIL: 'exemple@gmail', ADRESSE: '12 rue Exemple' },
      }),
    ).rejects.toThrow(/n’est pas une adresse e-mail/);
    await expect(
      s.modifier(u, 5, { donnees: { PROMOTION_FORMATION: '215' } }),
    ).rejects.toThrow(/^Année d’obtention : « 215 »/);
    await expect(
      s.modifier(u, 5, { donnees: { ECHELLE: '1', ECHELON: '17' } }),
    ).rejects.toThrow(/^Échelon : L’échelon 17 n’existe pas/);
    expect(gardee.a).toBeUndefined();
  });

  it('année impossible, échelon hors de la grille : mis de côté, un par un', async () => {
    const a = fiche({ ECHELLE: '1', ECHELON: '5' });
    const refus = await a.modifier({
      donnees: {
        PROMOTION_FORMATION: '215',
        ECHELON: '17',
        ADRESSE: '12 rue Exemple',
      },
    });
    expect(refus.map((x) => x.code)).toEqual([
      'PROMOTION_FORMATION',
      'ECHELON',
    ]);
    expect(a.gardee.a?.donnees).toMatchObject({
      ECHELLE: '1',
      ECHELON: '5',
      ADRESSE: '12 rue Exemple',
    });
    // L'échelle choisie n'a pas son échelon : c'est elle qui est à revoir
    const b = fiche({ ECHELLE: '1', ECHELON: '9' });
    expect(
      (await b.modifier({ donnees: { ECHELLE: '3' } })).map((x) => x.code),
    ).toEqual(['ECHELLE']);
    expect(b.gardee.a?.donnees).toMatchObject({ ECHELLE: '1', ECHELON: '9' });
  });

  it('nom effacé : le nom de la base reste', async () => {
    const { gardee, modifier } = fiche({});
    const refus = await modifier({
      donnees: { NOMS_PRENOMS: '', ADRESSE: '12 rue Exemple' },
    });
    expect(refus).toEqual([
      {
        code: 'NOMS_PRENOMS',
        erreur: 'Écrivez les noms et prénoms de l’agent.',
      },
    ]);
    expect(gardee.a?.nomComplet).toBe('EXEMPLE Ancien');
    expect(gardee.a?.donnees.ADRESSE).toBe('12 rue Exemple');
  });

  it('identité d’un autre agent : elle attend une réponse, le reste passe ; « autre personne » : tout passe', async () => {
    const autres = [{ nom: 'EXEMPLE AUTRE' }];
    const a = fiche({}, autres);
    const envoi = {
      NOMS_PRENOMS: 'EXEMPLE Autre',
      ADRESSE: '12 rue Exemple',
    };
    expect(await a.modifier({ donnees: envoi })).toEqual([
      {
        code: 'NOMS_PRENOMS',
        erreur: 'Déjà recensé sous ce nom : EXEMPLE Autre (REC-000008).',
        deja: true,
      },
    ]);
    expect(a.gardee.a).toMatchObject({
      nomComplet: 'EXEMPLE Ancien',
      nomNormalise: 'EXEMPLE ANCIEN',
      departementId: 2,
      donnees: { NOMS_PRENOMS: 'EXEMPLE Ancien', ADRESSE: '12 rue Exemple' },
    });
    const b = fiche({}, autres);
    expect(await b.modifier({ donnees: envoi, forcer: true })).toEqual([]);
    expect(b.gardee.a?.nomNormalise).toBe('EXEMPLE AUTRE');
  });

  it('matricule d’un autre : lui seul est mis de côté, le nom corrigé passe', async () => {
    const { gardee, modifier } = fiche({ MATRICULE_SOLDE: 'ANCIEN1A' }, [
      { matricule: 'PRIS1B' },
    ]);
    const refus = await modifier({
      donnees: { MATRICULE_SOLDE: 'PRIS1B', NOMS_PRENOMS: 'EXEMPLE Corrige' },
    });
    expect(refus.map((x) => [x.code, x.erreur])).toEqual([
      [
        'MATRICULE_SOLDE',
        'Ce matricule est déjà celui de EXEMPLE Autre (REC-000008).',
      ],
    ]);
    expect(gardee.a?.donnees).toMatchObject({
      MATRICULE_SOLDE: 'ANCIEN1A',
      NOMS_PRENOMS: 'EXEMPLE Corrige',
    });
  });

  it('matricule de l’un et nom d’un autre : chaque raison cite le bon agent', async () => {
    const { gardee, modifier } = fiche({}, [
      { matricule: 'PRIS1B', qui: 'EXEMPLE Premier' },
      { nom: 'EXEMPLE SECOND', qui: 'EXEMPLE Second' },
    ]);
    const refus = await modifier({
      donnees: { MATRICULE_SOLDE: 'PRIS1B', NOMS_PRENOMS: 'EXEMPLE Second' },
    });
    expect(refus.map((x) => [x.code, x.erreur])).toEqual([
      [
        'MATRICULE_SOLDE',
        'Ce matricule est déjà celui de EXEMPLE Premier (REC-000008).',
      ],
      [
        'NOMS_PRENOMS',
        'Déjà recensé sous ce nom : EXEMPLE Second (REC-000008).',
      ],
    ]);
    expect(gardee.a?.nomComplet).toBe('EXEMPLE Ancien');
    expect(gardee.a?.donnees).not.toHaveProperty('MATRICULE_SOLDE');
  });

  it('un homonyme déjà dans la base ne retient pas le matricule que l’on écrit', async () => {
    const { gardee, modifier } = fiche({}, [{ nom: 'EXEMPLE ANCIEN' }]);
    expect(await modifier({ donnees: { MATRICULE_SOLDE: 'LIBRE1C' } })).toEqual(
      [],
    );
    expect(gardee.a?.matricule).toBe('LIBRE1C');
  });

  describe('Ce que le téléphone reçoit', () => {
    const terrain = () => {
      const envois = new Map<string, unknown>();
      const recu: { dto: FicheDto; partiel: boolean }[] = [];
      const t = Object.assign(
        Object.create(TerrainService.prototype) as object,
        {
          envoisEnCours: new Map(),
          ds: {
            query: (sql: string, p: unknown[] = []) => {
              if (/INSERT INTO envoi_terrain/.test(sql))
                envois.set(String(p[0]), JSON.parse(String(p[1])));
              if (/SELECT resultat FROM envoi_terrain/.test(sql))
                return Promise.resolve(
                  envois.has(String(p[0]))
                    ? [{ resultat: envois.get(String(p[0])) }]
                    : [],
                );
              return Promise.resolve([]);
            },
          },
          rec: {
            config: { get: () => configDefaut() },
            creer: (_u: unknown, dto: FicheDto, refus?: RubriqueRefusee[]) => {
              recu.push({ dto, partiel: !!refus });
              refus?.push({ code: 'MAIL', erreur: 'fausse' });
              return Promise.resolve({ id: 9 });
            },
          },
          constats: { noterAgent: () => Promise.resolve() },
          journal: { log: () => Promise.resolve() },
          colonnes: () => ({ colonnes: [], statuts: [] }),
          semblables: () => Promise.resolve([]),
          ajouterALIndex: () => Promise.resolve(),
        },
      ) as unknown as TerrainService;
      return { t, recu };
    };
    const ligne: ModificationTerrain = {
      cle: 'nouvel-agent-1',
      statut: 'VOLONTAIRE',
      ecoleId: 1,
      structureId: 1,
      donnees: { NOMS_PRENOMS: 'EXEMPLE Nouveau', MAIL: 'exemple@gmail' },
    };

    it('la fiche est enregistrée et dit quelle rubrique reste ; un renvoi redit la même chose', async () => {
      const { t, recu } = terrain();
      const attendu = {
        resultats: [
          {
            cle: 'nouvel-agent-1',
            ok: true,
            id: 9,
            refusees: [{ code: 'MAIL', erreur: 'fausse' }],
          },
        ],
      };
      await expect(t.envoyer(u, [ligne], true)).resolves.toEqual(attendu);
      await expect(t.envoyer(u, [ligne], true)).resolves.toEqual(attendu);
      expect(recu).toHaveLength(1);
    });

    it('une application pas encore mise à jour : la ligne reste refusée en entier, comme avant', async () => {
      const { t, recu } = terrain();
      await expect(t.envoyer(u, [ligne])).resolves.toEqual({
        resultats: [{ cle: 'nouvel-agent-1', ok: true, id: 9 }],
      });
      expect(recu[0].partiel).toBe(false);
    });
  });
});
