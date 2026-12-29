import type { UtilisateurConnecte } from '../auth/auth';
import { configDefaut, mettreAJour } from './configuration';
import {
  LUES_SUR_LE_TERRAIN,
  type ModificationTerrain,
  TerrainService,
} from './terrain.service';
import {
  A_LA_DISPOSITION,
  SQL_NOM_DU_RATTACHEMENT,
  typePersonnelDe,
} from './types-personnel';
import { evaluer, lireValeur, valeurLisible } from './valeurs';

/**
 * « À la disposition de la DGRHAS » ou « de la DDEPPSA … » (28/12/2026) : relevé de ses fonctions, il
 * n'est plus dans son école ni dans son bureau et attend qu'on le réutilise. Aucune personne réelle.
 */
describe('À la disposition de la DGRHAS ou d’une DDEPPSA', () => {
  const c = configDefaut();
  const activite = c.champs.find((x) => x.code === 'STATUT_ACTIVITE')!;

  it('la fiche le dit, et Excel le reconnaît comme on l’écrit', () => {
    expect(valeurLisible(activite, A_LA_DISPOSITION)).toBe(
      'À la disposition (attend une affectation)',
    );
    for (const ecrit of [
      'À la disposition de la DGRHAS',
      'a la disposition de la ddeppsa',
      'Relevé de ses fonctions',
      'RELEVEE DE SES FONCTIONS',
      'en attente d’affectation',
    ])
      expect(lireValeur(activite, ecrit).valeur).toBe(A_LA_DISPOSITION);
    // (les autres réponses ne changent pas)
    expect(lireValeur(activite, 'Abandon de poste').valeur).toBe('ABSENT');
    expect(lireValeur(activite, 'à son poste').valeur).toBe('ACTIF');
  });

  it('une configuration enregistrée avant reçoit la réponse, une seule fois', () => {
    const avant = {
      ...c,
      revision: 15,
      champs: c.champs.map((x) =>
        x.code === 'STATUT_ACTIVITE'
          ? {
              ...x,
              options: x.options.filter((o) => o.code !== A_LA_DISPOSITION),
            }
          : x,
      ),
    };
    const codes = (y: typeof c) =>
      y.champs
        .find((x) => x.code === 'STATUT_ACTIVITE')!
        .options.map((o) => o.code);
    const apres = mettreAJour(avant, 15);
    expect(codes(apres)).toEqual([...codes(avant), A_LA_DISPOSITION]);
    expect(codes(mettreAJour(apres, 15))).toEqual(codes(apres));
  });

  it('sans poste : ni fonction, ni affectation, ni prise de service, ni présence, ni inspection réclamées', () => {
    const duPoste = [
      'NOTE_AFFECTATION',
      'DATE_PRISE_SERVICE',
      'PREMIERE_PRISE_SERVICE',
      'PRESENCE_POSTE',
      'INSPECTION',
    ];
    const papiers = ['NOTE_AFFECTATION', 'PRISE_SERVICE'];
    const manque = (donnees: Record<string, unknown>) => {
      const e = evaluer(c, 'FONCTIONNAIRE', donnees, {});
      return [...e.champs, ...e.pieces.map((x) => `piece:${x.code}`)];
    };
    const enPoste = manque({ STATUT_ACTIVITE: 'ACTIF' });
    const attend = manque({ STATUT_ACTIVITE: A_LA_DISPOSITION });
    const attendus = [...duPoste, ...papiers.map((x) => `piece:${x}`)];
    expect(enPoste).toEqual(expect.arrayContaining(attendus));
    // Tout le reste de la fiche est encore réclamé
    expect(attend).toEqual(
      enPoste.filter(
        (x) => !attendus.includes(x) && x !== 'piece:ATTESTATION_PRESENCE',
      ),
    );
    expect(attend).toEqual(
      expect.arrayContaining(['NOMS_PRENOMS', 'DATE_NAISSANCE', 'GRADE']),
    );
  });

  it('un enseignant qui attend à la DDEPPSA reste un enseignant, et la liste dit où il attend', () => {
    expect(
      typePersonnelDe({
        donnees: { FONCTION: 'Enseignant', STATUT_ACTIVITE: A_LA_DISPOSITION },
        lieu: { type: 'DDEPPSA', sigle: 'DDEPPSA Test', inconnu: true },
      }).code,
    ).toBe('ENSEIGNANT');
    expect(SQL_NOM_DU_RATTACHEMENT).toContain(
      `a.donnees->>'STATUT_ACTIVITE' = 'A_LA_DISPOSITION' AND s.type IN ('DDEPPSA', 'DGRHAS')`,
    );
  });

  describe('Dit sur place par une équipe', () => {
    const u = {
      id: '1',
      nom: 'EXEMPLE',
      role: 'RECENSEUR',
    } as UtilisateurConnecte;
    const ECOLE = 5;
    const DDEPPSA = 20;
    /** Un service sans base : ce qu'il demande est noté, l'agent 9 est dans l'école 5. */
    const service = (o: { enBase?: Record<string, unknown> } = {}) => {
      const fait: unknown[] = [];
      const sql: string[] = [];
      const terrain = Object.assign(
        Object.create(TerrainService.prototype) as object,
        {
          envoisEnCours: new Map(),
          log: { warn: () => undefined },
          ds: {
            query: (q: string, p: unknown[] = []) => {
              sql.push(q);
              if (/FROM structure WHERE id = \$1 AND actif AND type/.test(q))
                return Promise.resolve(
                  p[0] === DDEPPSA
                    ? [{ id: DDEPPSA, nom: 'DDEPPSA Test' }]
                    : [],
                );
              if (/SELECT id FROM agent_recense WHERE id = ANY/.test(q))
                return Promise.resolve([{ id: 9 }]);
              if (/AS deja/.test(q))
                return Promise.resolve([{ avant: ECOLE, deja: false }]);
              if (/SELECT 1 FROM agent_recense WHERE id = \$1/.test(q))
                return Promise.resolve(
                  o.enBase?.STATUT_ACTIVITE === A_LA_DISPOSITION ? [{}] : [],
                );
              if (/INSERT INTO placement_fiche/.test(q))
                fait.push(['place', p[1], p[2], p[3]]);
              return Promise.resolve([]);
            },
          },
          ecoles: {
            structure: (_u: unknown, id: number) => {
              fait.push(['visite', id]);
              return Promise.resolve({ id });
            },
          },
          rec: {
            config: { get: () => c },
            perimetre: () =>
              Promise.resolve({ structures: [ECOLE], principale: ECOLE }),
            dansPerimetre: () => true,
            modifier: (
              qui: UtilisateurConnecte,
              id: number,
              d: { donnees?: unknown; structureId?: number },
            ) => {
              fait.push(['fiche', qui.role, id, d.structureId, d.donnees]);
              return Promise.resolve();
            },
            creer: (
              qui: UtilisateurConnecte,
              d: { donnees?: unknown; structureId?: number },
            ) => {
              fait.push(['nouveau', qui.role, d.structureId, d.donnees]);
              return Promise.resolve({ id: 10 });
            },
          },
          constats: {
            noterAgent: (_u: unknown, id: number, ou: number, p: string) => {
              fait.push(['vu', id, ou, p]);
              return Promise.resolve();
            },
          },
          journal: { log: () => Promise.resolve() },
          semblables: () => Promise.resolve([]),
        },
      ) as unknown as TerrainService;
      const envoyer = async (m: Partial<ModificationTerrain>) => {
        const r = await terrain.envoyer(u, [
          { cle: 'ligne-essai-1', ecoleId: ECOLE, ...m },
        ]);
        return r.resultats[0];
      };
      return { envoyer, fait, sql };
    };
    const SANS_POSTE = {
      STATUT_ACTIVITE: A_LA_DISPOSITION,
      FONCTION_STRUCTURE: '',
      PRESENCE_POSTE: '',
      INSPECTION: '',
    };

    it('un agent de la liste : sa saisie d’abord, puis sa mise à la disposition, à part', async () => {
      const { envoyer, fait } = service();
      await expect(
        envoyer({
          agentId: 9,
          presence: 'PRESENT',
          dispositionId: DDEPPSA,
          donnees: {
            TELEPHONE_1: '06 000 00 00',
            FONCTION_STRUCTURE: 'Directeur d’école',
            STATUT_ACTIVITE: A_LA_DISPOSITION,
          },
        }),
      ).resolves.toEqual({ cle: 'ligne-essai-1', ok: true, id: 9 });
      expect(fait.filter((x) => (x as unknown[])[0] !== 'visite')).toEqual([
        ['vu', 9, ECOLE, 'PRESENT'],
        // (pas de « Présence au poste : Oui » : il n'a pas de poste)
        ['fiche', 'RECENSEUR', 9, undefined, { TELEPHONE_1: '06 000 00 00' }],
        ['fiche', 'AGENT', 9, DDEPPSA, SANS_POSTE],
        [
          'place',
          ECOLE,
          DDEPPSA,
          'Recensement · à la disposition, dit sur place',
        ],
      ]);
      expect(fait[0]).toEqual(['visite', ECOLE]);
    });

    it('seulement mis à la disposition : une seule modification au contrôle', async () => {
      const { envoyer, fait } = service();
      await envoyer({ agentId: 9, dispositionId: DDEPPSA, donnees: {} });
      expect(
        fait.filter((x) => ['fiche', 'vu'].includes((x as string[])[0])),
      ).toEqual([['fiche', 'AGENT', 9, DDEPPSA, SANS_POSTE]]);
    });

    it('un nouvel agent : sa fiche naît là où il attend, rien ne vient de l’école visitée', async () => {
      const { envoyer, fait } = service();
      await expect(
        envoyer({
          statut: 'FONCTIONNAIRE',
          structureId: ECOLE,
          uniteId: 7,
          dispositionId: DDEPPSA,
          donnees: { NOMS_PRENOMS: 'EXEMPLE Nouveau' },
        }),
      ).resolves.toEqual({ cle: 'ligne-essai-1', ok: true, id: 10 });
      expect(fait).toEqual([
        ['visite', ECOLE],
        [
          'nouveau',
          'AGENT',
          DDEPPSA,
          {
            NOMS_PRENOMS: 'EXEMPLE Nouveau',
            STATUT_ACTIVITE: A_LA_DISPOSITION,
          },
        ],
        [
          'place',
          ECOLE,
          DDEPPSA,
          'Recensement · à la disposition, dit sur place',
        ],
        ['vu', 10, DDEPPSA, 'PRESENT'],
      ]);
    });

    it('une école n’est pas un lieu d’attente ; un décédé n’est mis nulle part', async () => {
      const a = service();
      const refus = await a.envoyer({ agentId: 9, dispositionId: ECOLE });
      expect(refus.ok).toBe(false);
      expect(refus.erreur).toMatch(/choisissez la DGRHAS ou une DDEPPSA/);
      expect(a.fait).toEqual([]);
      const b = service();
      await b.envoyer({
        agentId: 9,
        dispositionId: DDEPPSA,
        presence: 'AUSSI_ICI',
        donnees: { TELEPHONE_1: '06 000 00 00' },
      });
      expect(b.fait.some((x) => (x as unknown[])[3] === DDEPPSA)).toBe(false);
    });

    it('vu là où il attend : aucune « présence au poste » n’est écrite', async () => {
      const attend = service({
        enBase: { STATUT_ACTIVITE: A_LA_DISPOSITION },
      });
      await attend.envoyer({ agentId: 9, presence: 'PRESENT' });
      expect(attend.fait.some((x) => (x as unknown[])[0] === 'fiche')).toBe(
        false,
      );
      // (un agent en poste, lui, est « présent au poste »)
      const enPoste = service();
      await enPoste.envoyer({ agentId: 9, presence: 'PRESENT' });
      expect(enPoste.fait).toContainEqual([
        'fiche',
        'RECENSEUR',
        9,
        undefined,
        { PRESENCE_POSTE: 'OUI' },
      ]);
    });
  });

  it('le téléphone sait qui attend, même si la rubrique n’y est plus demandée', () => {
    expect(LUES_SUR_LE_TERRAIN).toContain('STATUT_ACTIVITE');
  });
});
