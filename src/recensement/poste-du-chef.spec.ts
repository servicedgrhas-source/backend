import type { UtilisateurConnecte } from '../auth/auth';
import type { AgentRecense, AncienResponsable } from '../entities';
import { fondreEcoles } from '../etablissements/fonte-ecoles';
import { configDefaut } from './configuration';
import { departDuChef, retrouveSonPoste } from './poste-du-chef';
import { RecensementService } from './recensement.service';
import { TerrainService } from './terrain.service';
import { A_LA_DISPOSITION } from './types-personnel';

/**
 * Le poste d'un chef mis à la disposition devient vacant tout seul (utilisateur, 29/12/2026 : « Oui,
 * vacant ») ; il le retrouve si c'était une erreur. Aucune personne réelle.
 */
describe('Le poste du chef qui s’en va', () => {
  const u = {
    id: '1',
    nom: 'EXEMPLE Contrôle',
    role: 'AGENT',
  } as UtilisateurConnecte;
  const ECOLE = 5;
  const DDEPPSA = 20;
  const ecole = {
    id: ECOLE,
    type: 'ETABLISSEMENT',
    sigle: 'EP-EXEMPLE',
    nom: 'EP Exemple',
    cycle: 'PRIMAIRE',
  };

  describe('Est-il revenu à son poste ?', () => {
    const parti = { structureId: ECOLE, fonction: 'Directeur d’école' };
    const revenu = (structureId: number, fonction: string | null) =>
      retrouveSonPoste(ecole, parti, { structureId, fonction });

    it('oui : la même structure et la même fonction qu’en partant, ou celle du chef d’ici', () => {
      expect(revenu(ECOLE, 'Directeur d’école')).toBe(true);
      expect(revenu(ECOLE, 'Directrice')).toBe(true);
      // Un intérim : sa fiche est dans un autre bureau, il y retourne avec sa propre fonction
      expect(
        retrouveSonPoste(
          ecole,
          { structureId: 8, fonction: 'Chef de bureau' },
          { structureId: 8, fonction: 'Chef de bureau' },
        ),
      ).toBe(true);
      // Sa fiche ne disait pas sa fonction : il revient sans fonction, comme avant
      expect(
        retrouveSonPoste(
          ecole,
          { structureId: ECOLE, fonction: '' },
          { structureId: ECOLE, fonction: null },
        ),
      ).toBe(true);
    });

    it('non : remis ici comme enseignant, sans fonction, ou directeur d’une autre école', () => {
      expect(revenu(ECOLE, 'Enseignant')).toBe(false);
      expect(revenu(ECOLE, null)).toBe(false);
      expect(revenu(6, 'Directeur d’école')).toBe(false);
    });
  });

  it('la page dit pourquoi le poste est vacant, seulement s’il l’est encore', () => {
    const ancienResponsable: AncienResponsable = {
      agentId: 9,
      structureId: ECOLE,
      fonction: 'Directeur d’école',
      interim: false,
      motif: 'DISPOSITION',
      le: '2026-12-29T08:00:00+01:00',
    };
    expect(
      departDuChef({ responsableId: null, ancienResponsable }, 'EXEMPLE Chef'),
    ).toEqual({
      id: 9,
      nom: 'EXEMPLE Chef',
      motif: 'DISPOSITION',
      le: ancienResponsable.le,
    });
    expect(
      departDuChef({ responsableId: 12, ancienResponsable }, 'EXEMPLE Chef'),
    ).toBeNull();
    // (sa fiche n'existe plus)
    expect(
      departDuChef({ responsableId: null, ancienResponsable }, undefined),
    ).toBeNull();
  });

  /** La fiche d'un directeur, sans base : ce qui est demandé à la table des structures est noté. */
  const fiche = (
    donnees: Record<string, unknown>,
    o: { structureId?: number; laisse?: AncienResponsable } = {},
  ) => {
    const a = {
      id: 9,
      statut: 'FONCTIONNAIRE',
      structureId: o.structureId ?? ECOLE,
      departementId: 2,
      nomNormalise: 'EXEMPLE CHEF',
      nomComplet: 'EXEMPLE Chef',
      dateNaissance: null,
      matricule: null,
      donnees: { NOMS_PRENOMS: 'EXEMPLE Chef', ...donnees },
    } as unknown as AgentRecense;
    const postes: unknown[] = [];
    const journal: unknown[] = [];
    const s = Object.assign(
      Object.create(RecensementService.prototype) as object,
      {
        config: { get: () => configDefaut() },
        agents: {
          query: (sql: string, p: unknown[] = []) => {
            if (/UPDATE structure\s+SET "responsableId" = NULL/.test(sql)) {
              postes.push(['laisse', ...p]);
              return Promise.resolve([[ecole], 1]);
            }
            if (/s\."ancienResponsable" AS ancien/.test(sql))
              return Promise.resolve(
                o.laisse
                  ? [
                      {
                        ...ecole,
                        ancien: o.laisse,
                        titulaire: a.nomComplet,
                        structureId: a.structureId,
                        fonction: a.donnees.FONCTION_STRUCTURE ?? null,
                      },
                    ]
                  : [],
              );
            if (/UPDATE structure\s+SET "responsableId" = \$1/.test(sql))
              postes.push(['rendu', ...p]);
            return Promise.resolve([]);
          },
          save: (x: AgentRecense) => Promise.resolve(x),
          manager: { save: () => Promise.resolve() },
        },
        journal: {
          log: (_u: unknown, action: string, e: string, id: unknown) => {
            if (e === 'structure') journal.push([action, id]);
            return Promise.resolve();
          },
        },
        perimetre: () => Promise.resolve({ tous: true }),
        trouver: () => Promise.resolve(a),
        cyclesDesDiplomes: () => Promise.resolve([]),
        rattachement: (_u: unknown, _p: unknown, structureId: number) =>
          Promise.resolve({
            structureId,
            departementId: 2,
            structure: {
              id: structureId,
              type: structureId === DDEPPSA ? 'DDEPPSA' : 'ETABLISSEMENT',
            },
          }),
        completerDepuisStructure: () => Promise.resolve(),
        piecesFournies: () => Promise.resolve(new Map()),
        suivreLesPieces: () => Promise.resolve(),
        campagneOuverte: () => Promise.resolve(1),
        semblables: () => Promise.resolve([]),
      },
    ) as unknown as RecensementService;
    return { s, postes, journal };
  };
  const parti: AncienResponsable = {
    agentId: 9,
    structureId: ECOLE,
    fonction: 'Directeur d’école',
    interim: false,
    motif: 'DISPOSITION',
    le: '2026-12-29T08:00:00+01:00',
  };

  it('mis à la disposition : tous ses postes deviennent vacants, avec ce qu’il faut pour les lui rendre', async () => {
    const { s, postes, journal } = fiche({
      FONCTION_STRUCTURE: 'Directeur d’école',
    });
    await s.modifier(u, 9, {
      structureId: DDEPPSA,
      donnees: { STATUT_ACTIVITE: A_LA_DISPOSITION, FONCTION_STRUCTURE: '' },
      recensement: true,
    });
    expect(postes).toEqual([
      ['laisse', 9, ECOLE, 'Directeur d’école', 'DISPOSITION', null],
    ]);
    expect(journal).toEqual([['STRUCTURE_POSTE_VACANT', '5']]);
  });

  it('déjà à la disposition, ou une autre rubrique : rien ne change à la structure', async () => {
    const attend = fiche(
      { STATUT_ACTIVITE: A_LA_DISPOSITION },
      { structureId: DDEPPSA },
    );
    await attend.s.modifier(u, 9, { donnees: { ADRESSE: '12 rue Exemple' } });
    const enPoste = fiche(
      { FONCTION_STRUCTURE: 'Directeur d’école' },
      { laisse: parti },
    );
    await enPoste.s.modifier(u, 9, { donnees: { ADRESSE: '12 rue Exemple' } });
    expect([...attend.postes, ...enPoste.postes]).toEqual([]);
  });

  it('remis à son poste : il le retrouve ; remis comme enseignant : le poste reste vacant', async () => {
    const attend = { STATUT_ACTIVITE: A_LA_DISPOSITION };
    const o = { structureId: DDEPPSA, laisse: parti };
    const chef = fiche(attend, o);
    await chef.s.modifier(u, 9, {
      structureId: ECOLE,
      donnees: { STATUT_ACTIVITE: '', FONCTION_STRUCTURE: 'Directeur d’école' },
      recensement: true,
    });
    expect(chef.postes).toEqual([['rendu', 9, [ECOLE]]]);
    expect(chef.journal).toEqual([['STRUCTURE_POSTE_RENDU', '5']]);
    const enseignant = fiche(attend, o);
    await enseignant.s.modifier(u, 9, {
      structureId: ECOLE,
      donnees: { STATUT_ACTIVITE: '', FONCTION_STRUCTURE: 'Enseignant' },
      recensement: true,
    });
    expect(enseignant.postes).toEqual([]);
  });

  it('deux écoles réunies : on sait toujours qui a laissé le poste, sauf si l’école gardée a un chef', async () => {
    const reunir = async (responsableId: number | null) => {
      let ecrites: { ancienResponsable?: unknown }[] = [];
      const query = (sql: string, p: unknown[] = []) => {
        if (/jsonb_to_recordset/.test(sql))
          ecrites = JSON.parse(p[0] as string) as typeof ecrites;
        return Promise.resolve(
          /SELECT id, nom, "anciensNoms"/.test(sql)
            ? [
                { id: ECOLE, nom: 'EP Exemple', responsableId },
                { id: 6, nom: 'EP Exemple Centre', ancienResponsable: parti },
              ]
            : /::int AS n/.test(sql)
              ? [{ n: 0 }]
              : [],
        );
      };
      await fondreEcoles({ query }, [{ fermer: 6, garder: ECOLE }]);
      return ecrites[0].ancienResponsable;
    };
    expect(await reunir(null)).toEqual(parti);
    expect(await reunir(12)).toBeUndefined();
  });

  describe('« Ne travaille plus ici », dit sur place', () => {
    const terrain = (reponses: [RegExp, unknown[]][]) => {
      const fait: unknown[] = [];
      const t = Object.assign(
        Object.create(TerrainService.prototype) as object,
        {
          ds: {
            query: (sql: string) =>
              Promise.resolve(reponses.find(([r]) => r.test(sql))?.[1] ?? []),
          },
          rec: {
            libererSesPostes: (
              _u: unknown,
              agent: unknown,
              motif: string,
              dans: number[],
            ) => {
              fait.push(['laisse', agent, motif, dans]);
              return Promise.resolve();
            },
            rendreSesPostes: (_u: unknown, id: number) => {
              fait.push(['rendu', id]);
              return Promise.resolve();
            },
            controlerModifications: (
              qui: UtilisateurConnecte,
              ids: number[],
              decision: string,
              note: string,
            ) => {
              fait.push([decision, qui.role, ids, note]);
              return Promise.resolve();
            },
          },
          journal: { log: () => Promise.resolve() },
        },
      );
      return { t: t as unknown as TerrainService, fait };
    };

    it('le poste d’ici devient vacant, avec ceux des bureaux visités : pas un poste tenu ailleurs', async () => {
      const { t, fait } = terrain([
        [
          /AS fonction/,
          [
            {
              structureId: 7,
              departementId: null,
              nom: 'EXEMPLE Chef',
              fonction: 'Chef de bureau',
            },
          ],
        ],
        [/type AS regle/, [{ id: 1, regle: 'DGRHAS', nom: 'DGRHAS' }]],
        [/SELECT DISTINCT id FROM u/, [{ id: 1 }, { id: 7 }, { id: 8 }]],
      ]);
      await (
        t as unknown as {
          retirerDeLaStructure: (...a: unknown[]) => Promise<void>;
        }
      ).retirerDeLaStructure(u, 9, 7, 44, { motif: 'PARTI', visitee: 1 });
      expect(fait).toEqual([
        [
          'laisse',
          {
            id: 9,
            nom: 'EXEMPLE Chef',
            structureId: 7,
            fonction: 'Chef de bureau',
          },
          'PARTI',
          [1, 7, 8],
        ],
      ]);
    });

    const retrait = (d: { disposition: number | null; attendA: number }) => ({
      agentId: 9,
      avant: ECOLE,
      apres: DDEPPSA,
      structureId: d.attendA,
      ...d,
    });
    it('« Annuler le retrait » : il retrouve son poste ; relevé de ses fonctions, sa fonction aussi', async () => {
      const simple = terrain([
        [/AS "attendA"/, [retrait({ disposition: null, attendA: DDEPPSA })]],
      ]);
      await simple.t.annulerRetrait(u, 44);
      expect(simple.fait).toEqual([['rendu', 9]]);
      // (la DDEPPSA le reçoit, l'équipe l'a mis à la disposition de la DGRHAS)
      const releve = terrain([
        [/AS "attendA"/, [retrait({ disposition: 71, attendA: 1 })]],
      ]);
      await releve.t.annulerRetrait(u, 44);
      expect(releve.fait).toEqual([
        ['REJETER', 'AGENT', [71], 'Annulée avec son départ (retrait annulé)'],
        ['rendu', 9],
      ]);
    });

    it('placé ailleurs depuis : rien n’est défait à moitié', async () => {
      const { t, fait } = terrain([
        [
          /AS "attendA"/,
          [{ ...retrait({ disposition: 71, attendA: 1 }), structureId: 33 }],
        ],
      ]);
      await expect(t.annulerRetrait(u, 44)).rejects.toThrow(
        /a déjà changé de structure/,
      );
      expect(fait).toEqual([]);
    });
  });
});
