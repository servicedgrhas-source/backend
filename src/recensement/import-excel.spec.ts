import ExcelJS from 'exceljs';
import type { UtilisateurConnecte } from '../auth/auth';
import type { JournalService } from '../core/core.service';
import type { AgentRecense } from '../entities';
import { ConfigRecensementService } from './configuration';
import { ExcelRecensementService } from './excel-recensement.service';
import { RecensementService } from './recensement.service';

/**
 * Import d'un fichier Excel du recensement (essai complet du 27/12/2026 : depuis le 17/12, les
 * nouveaux agents n'étaient plus créés, et l'écran disait « 0 »). Aucune personne réelle.
 */
describe('Import Excel du recensement', () => {
  const u = { id: '1', nom: 'EXEMPLE', role: 'DG' } as UtilisateurConnecte;
  const connu = {
    id: 1,
    numeroFiche: 'REC-000001',
    nomNormalise: 'EXEMPLE CONNU',
    nomComplet: 'EXEMPLE Connu',
    statut: 'COMMUNAUTAIRE',
    matricule: null,
    dateNaissance: null,
    departementId: null,
    structureId: null,
    donnees: { NOMS_PRENOMS: 'EXEMPLE Connu' },
  };
  const LIGNES = [
    ['', 'Communautaire', 'EXEMPLE Nouvelle', '14/03/1992', '06 611 22 33', ''],
    [
      'REC-000001',
      'Communautaire',
      'EXEMPLE Connu',
      '',
      '05 599 88 77',
      'CAPES',
    ],
    ['', '', 'EXEMPLE Sans type', '', '', ''],
  ];

  const importer = async (
    essai: boolean,
    recensement: boolean,
    /** Colonne « Statut d'activité » de l'agent connu. */
    activite?: string,
  ) => {
    const vacants: unknown[] = [];
    const journal = {
      log: (_u: unknown, action: string, _e: string, id: unknown) => {
        if (action === 'STRUCTURE_POSTE_VACANT') vacants.push(id);
        return Promise.resolve();
      },
    };
    const classeur = new ExcelJS.Workbook();
    const f = classeur.addWorksheet('Fiches');
    f.addRow([
      'N° de la fiche',
      'Type d’agent',
      'Noms et prénoms',
      'Date de naissance',
      'Téléphone 1',
      'Diplôme professionnel actuel',
      ...(activite ? ['Statut d’activité'] : []),
    ]);
    for (const l of LIGNES)
      f.addRow(activite ? [...l, l[0] ? activite : ''] : l);
    const gardes: AgentRecense[] = [];
    const rien = { find: () => Promise.resolve([]) };
    const rec = Object.assign(
      Object.create(RecensementService.prototype) as object,
      {
        agents: {
          manager: { getRepository: () => rien },
          // (un chef : la base a rendu son poste vacant, l'application signe au journal)
          query: (sql: string) => {
            if (sql.includes(`- 'aSigner')`))
              return Promise.resolve([
                activite
                  ? [
                      {
                        id: 5,
                        type: 'ETABLISSEMENT',
                        sigle: 'EP-EXEMPLE',
                        nom: 'EP Exemple',
                        cycle: 'PRIMAIRE',
                        titulaire: connu.nomComplet,
                        motif: 'DISPOSITION',
                      },
                    ]
                  : [],
                1,
              ]);
            return Promise.resolve(
              sql.startsWith('SELECT') && !/FROM structure\b/.test(sql)
                ? [connu]
                : [],
            );
          },
          create: (x: unknown) => x,
          find: () =>
            Promise.resolve([{ ...connu, donnees: { ...connu.donnees } }]),
          save: (l: AgentRecense[]) => {
            gardes.push(...l);
            return Promise.resolve(l);
          },
        },
        config: new ConfigRecensementService(
          {} as never,
          { get: () => null } as never,
        ),
        deps: rien,
        depsCache: null,
        campagnes: { ouverte: () => Promise.resolve({ id: 5 }) },
        // « Règles des diplômes et grades »
        affectation: {
          reglesParCode: () =>
            Promise.resolve(
              new Map([['CAPES', { cycle: 'LYCEE', ecritures: ['CAPES'] }]]),
            ),
        },
        pieces: { query: () => Promise.resolve([]) },
        rattacherAutomatiquement: () => Promise.resolve(),
        journal,
      },
    ) as unknown as RecensementService;
    const excel = new ExcelRecensementService(
      rec,
      journal as unknown as JournalService,
    );
    const rapport = await excel.importer(
      u,
      Buffer.from(await classeur.xlsx.writeBuffer()),
      { feuille: 'Fiches', essai, recensement },
    );
    return { rapport, gardes, vacants };
  };

  it('essai : dit ce qui sera créé et mis à jour, sans rien enregistrer', async () => {
    const { rapport, gardes } = await importer(true, false);
    expect(rapport).toMatchObject({
      lues: 3,
      crees: 1,
      misAJour: 1,
      ignorees: 1,
    });
    expect(gardes).toHaveLength(0);
  });

  it('import : le nouvel agent est créé, la fiche connue complétée', async () => {
    const { rapport, gardes } = await importer(false, false);
    expect([rapport.crees, rapport.misAJour]).toEqual([1, 1]);
    expect(gardes.map((a) => a.donnees.NOMS_PRENOMS)).toEqual([
      'EXEMPLE Nouvelle',
      'EXEMPLE Connu',
    ]);
    expect(gardes[1].donnees.TELEPHONE_1).toBe('05 599 88 77');
  });

  it('import : le cycle du diplôme est mis d’après la table des diplômes', async () => {
    const { gardes } = await importer(false, false);
    expect(gardes[1].donnees.CYCLE_DIPLOME).toBe('LYCEE');
    // Pas de diplôme dans le fichier : pas de cycle inventé
    expect(gardes[0].donnees.CYCLE_DIPLOME ?? null).toBeNull();
  });

  it('fichier du recensement : le nouvel agent va au contrôle du recensement ouvert', async () => {
    const { rapport, gardes } = await importer(false, true);
    expect([rapport.crees, rapport.contentieux]).toEqual([1, 1]);
    expect(gardes[0]).toMatchObject({
      campagneRecensementId: 5,
      contentieux: { etat: 'EN_COURS' },
    });
  });

  // 29/12/2026 : « Oui, vacant »
  it('le fichier dit « à la disposition » : si c’était un chef, le compte rendu et le journal disent le poste devenu vacant', async () => {
    const chef = await importer(false, false, 'À la disposition');
    expect(chef.rapport.postesVacants).toEqual([
      'Directeur d’école, EP Exemple : EXEMPLE Connu',
    ]);
    expect(chef.vacants).toEqual(['5']);
    const autre = await importer(false, false);
    expect(autre.rapport.postesVacants).toEqual([]);
    expect(autre.vacants).toEqual([]);
    // (un essai n'enregistre rien : il n'annonce aucun poste)
    expect(
      (await importer(true, false, 'À la disposition')).rapport.postesVacants,
    ).toBeUndefined();
  });
});
