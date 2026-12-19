import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Post,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import {
  AlignmentType,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { Request, Response } from 'express';
import { randomInt } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { chiffrerCode, nouveauCode } from '../common/code-personnel';
import { JournalService, ParametresService } from '../core/core.service';
import type { Role } from '../entities';
import {
  CLE_DROITS,
  Roles,
  Utilisateur,
  type UtilisateurConnecte,
} from './auth';
import { peutGererDroits } from './compte-depart';
import { validerDroits, type ConfigDroits, type Niveau } from './droits';
import { ATTRIBUTIONS_DGRHAS, codeDuPoste } from './postes';

/**
 * Comptes d'essai (DG, vocal du 05/12/2026 ; construit le 07/12/2026) : un compte par poste de la
 * DGRHAS et un compte de chaque sorte hors DGRHAS, pour que les membres de la DGRHAS essaient le
 * système dans la peau de chacun. Créés d'un coup, remis dans un Word (adresse, mot de passe, code
 * personnel), fermés à une date de fin et supprimés d'un coup après les essais.
 *
 * Un compte d'essai se reconnaît à son adresse : essai-…@dgrhas.test (domaine réservé aux essais,
 * aucun courriel ne part). Il n'y a rien d'autre à nettoyer : aucune table n'est liée au compte par
 * une contrainte ; le journal garde la trace de ce qu'il a fait.
 */

const DOMAINE = 'dgrhas.test';
const MOTIF_EMAIL = `essai-%@${DOMAINE}`;
/**
 * Nom de tout compte d'essai : un testeur fictif (« Testeur ALPHA »), créé automatiquement. C'est ce
 * nom qui apparaît dans les historiques, les visas et « qui peut agir », comme celui d'une personne.
 * (Les premiers comptes s'appelaient « Essai – <poste> » : toujours reconnus pour la suppression.)
 */
const NOM_ESSAI = 'Testeur %';
const NOM_ESSAI_ANCIEN = 'Essai – %';
const TESTEURS = [
  'ALPHA',
  'BRAVO',
  'CHARLIE',
  'DELTA',
  'ECHO',
  'EDMO',
  'FOXTROT',
  'GOLF',
  'HOTEL',
  'INDIA',
  'JULIETT',
  'KILO',
  'LIMA',
  'MIKE',
  'NOVEMBER',
  'OSCAR',
  'PAPA',
  'QUEBEC',
  'ROMEO',
  'SIERRA',
  'TANGO',
  'UNIFORM',
  'VICTOR',
  'WHISKY',
  'XRAY',
  'YANKEE',
  'ZOULOU',
  'BETA',
  'GAMMA',
  'EPSILON',
  'ZETA',
  'THETA',
  'IOTA',
  'KAPPA',
  'LAMBDA',
  'SIGMA',
  'OMEGA',
  'OMICRON',
  'ORION',
  'ATLAS',
  'NOVA',
  'VEGA',
  'LYRA',
  'ZENITH',
  'CASTOR',
  'POLLUX',
  'SIRIUS',
  'ALTAIR',
  'RIGEL',
  'ANTARES',
  'CORVUS',
  'DRACO',
  'PEGASE',
  'PHENIX',
  'HYDRA',
  'CYGNUS',
  'AQUILA',
  'CARINA',
  'LUPUS',
  'TITAN',
];
const ROLE_BOTTIN = 'PERSO_POINTAGE_DU_BOTTIN';
/** Au plus 3 mois : un compte d'essai ne doit pas devenir un compte permanent. */
const DUREE_MAX_JOURS = 92;

/**
 * Droits par rubrique : retire ou change des comptes sans rien toucher d'autre (texte relu en base
 * et verrouillé ; des droits illisibles arrêtent tout). Sert aussi à la suppression d'un compte.
 */
export async function modifierDroitsDesComptes(
  m: EntityManager,
  modifier: (d: {
    attributions: Record<string, string>;
    utilisateurs: Record<string, Record<string, Niveau>>;
    gestionnaires: string[];
  }) => void,
) {
  const [ligne] = await m.query<{ valeur: string }[]>(
    `SELECT valeur FROM parametre WHERE cle = $1 FOR UPDATE`,
    [CLE_DROITS],
  );
  let brut: Record<string, unknown>;
  try {
    brut = JSON.parse(ligne?.valeur || '{}') as Record<string, unknown>;
    validerDroits(brut);
  } catch {
    throw new BadRequestException(
      'Les droits par rubrique enregistrés sont illisibles : rien n’a été fait. Ouvrez Administration › Droits et enregistrez-les une fois.',
    );
  }
  const objet = <T>(v: unknown, vide: T): T =>
    v && typeof v === 'object' ? ({ ...v } as T) : vide;
  const d = {
    attributions: objet<Record<string, string>>(brut.attributions, {}),
    utilisateurs: objet<Record<string, Record<string, Niveau>>>(
      brut.utilisateurs,
      {},
    ),
    gestionnaires: Array.isArray(brut.gestionnaires)
      ? (brut.gestionnaires as string[])
      : [],
  };
  modifier(d);
  const nouveau = { ...brut, ...d };
  validerDroits(nouveau);
  await m.query(
    `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
     ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
    [
      CLE_DROITS,
      JSON.stringify(nouveau),
      'Droits par rubrique, par rôle et par personne (Administration › Droits)',
    ],
  );
}

export interface ProfilEssai {
  cle: string;
  groupe: 'DGRHAS' | 'HORS_DGRHAS' | 'PARTICULIERS';
  /** Niveau lisible : directeur, chef de service, chef de bureau… */
  niveau: string;
  poste: string;
  lieu: string;
  email: string;
  role: Role;
  rolePerso: string | null;
  libelleRole: string;
  structureId: number | null;
  departementId: number | null;
  /** Rubriques ouvertes à la personne (le visiteur ne voit que celles-là). */
  droits?: Record<string, Niveau>;
  note?: string;
}

const LIBELLE_ROLE: Partial<Record<Role, string>> = {
  AGENT: 'Agent (chef de bureau)',
  CHEF_SERVICE: 'Chef de service',
  DIRECTEUR: 'Directeur',
  SECRETARIAT: 'Secrétariat du DG',
  BUREAU_ETUDES: 'Bureau d’études',
  DDEPPSA: 'Direction départementale',
  CABINET: 'Cabinet',
  STRUCTURE: 'Responsable de structure',
  VISITEUR: 'Visiteur',
  INFORMATIQUE: 'Informatique',
};
const NIVEAU_BASE: Partial<Record<Role, string>> = {
  DIRECTEUR: 'Directeur',
  CHEF_SERVICE: 'Chef de service',
  AGENT: 'Chef de bureau',
  SECRETARIAT: 'Secrétariat de direction',
  BUREAU_ETUDES: 'Bureau d’études',
};

const morceau = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
const emailDe = (cle: string) => `essai-${morceau(cle)}@${DOMAINE}`;

/** Mot de passe facile à recopier : pas de lettres ou chiffres qui se confondent (0/O, 1/l/I). */
function motDePasseLisible() {
  const lettres = 'abcdefghjkmnpqrstuvwxyz';
  const capitales = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const tirer = (a: string, n: number) =>
    Array.from({ length: n }, () => a[randomInt(a.length)]).join('');
  return `${tirer(capitales, 1)}${tirer(lettres, 4)}-${tirer(lettres, 4)}-${randomInt(100, 1000)}`;
}

const aujourdhui = () =>
  new Date().toLocaleDateString('fr-CA', { timeZone: 'Africa/Brazzaville' });
const dateLongue = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

@Injectable()
export class ComptesEssaiService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly params: ParametresService,
    private readonly journal: JournalService,
  ) {}

  private droits(): ConfigDroits {
    try {
      return validerDroits(JSON.parse(this.params.get(CLE_DROITS) || '{}'));
    } catch {
      return {
        roles: {},
        utilisateurs: {},
        rolesPerso: {},
        attributions: {},
        gestionnaires: [],
      };
    }
  }

  /** Les comptes à créer, tirés de l'organigramme du moment. */
  async profils(): Promise<ProfilEssai[]> {
    const c = this.droits();
    const profils: ProfilEssai[] = [];

    // 1. Chaque poste de la DGRHAS (arrêté 8271), dans l'ordre de l'organigramme ; pas le DG
    const arbre = await this.db.query<
      {
        id: number;
        sigle: string | null;
        nom: string;
        parentId: number | null;
      }[]
    >(
      `WITH RECURSIVE t AS (
         SELECT id, sigle, nom, type, "parentId", 0 AS niveau, ARRAY[coalesce(ordre, 0), id] AS chemin
           FROM structure WHERE type = 'DGRHAS' AND actif
         UNION ALL
         SELECT s.id, s.sigle, s.nom, s.type, s."parentId", t.niveau + 1, t.chemin || ARRAY[coalesce(s.ordre, 0), s.id]
           FROM structure s JOIN t ON s."parentId" = t.id
          WHERE s.actif AND s.type IN ('DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS') AND t.niveau < 4)
       SELECT id, sigle, nom, "parentId" FROM t ORDER BY chemin`,
    );
    for (const n of arbre) {
      // Un sigle de plusieurs bureaux (BS) : celui de sa direction avec (« DRSC-BS »), 19/12/2026
      const repere =
        arbre.filter((x) => x.sigle === n.sigle).length > 1
          ? `${arbre.find((x) => x.id === n.parentId)?.sigle ?? n.id}-${n.sigle}`
          : n.sigle;
      const a = ATTRIBUTIONS_DGRHAS.find(
        (x) => !!n.sigle && x.sigles.includes(n.sigle),
      );
      if (!a || a.base === 'DG' || !n.sigle) continue;
      const code = codeDuPoste(n.sigle);
      const enregistre = c.rolesPerso?.[code];
      profils.push({
        cle: `poste-${repere}`,
        groupe: 'DGRHAS',
        niveau: NIVEAU_BASE[a.base] ?? (LIBELLE_ROLE[a.base] || a.base),
        poste: a.court,
        lieu: n.sigle === n.nom ? n.sigle : `${n.sigle} · ${n.nom}`,
        email: emailDe(repere ?? n.sigle),
        role: a.base,
        rolePerso: enregistre ? code : null,
        libelleRole: enregistre?.libelle ?? LIBELLE_ROLE[a.base] ?? a.base,
        structureId: n.id,
        departementId: null,
        note: enregistre
          ? undefined
          : `Le rôle du poste n’est pas encore enregistré (Droits par rubrique) : le compte a le rôle « ${LIBELLE_ROLE[a.base] ?? a.base} ».`,
      });
    }

    // 2. Un compte de chaque sorte hors de la DGRHAS
    type S = {
      id: number;
      sigle: string;
      nom: string;
      departementId: number | null;
    };
    const une = async (sql: string, p: unknown[] = []) =>
      (await this.db.query<S[]>(sql, p))[0] as S | undefined;
    const lieu = (s: S) =>
      s.nom === s.sigle ? s.sigle : `${s.sigle} · ${s.nom}`;
    const ajouter = (
      cle: string,
      niveau: string,
      poste: string,
      s: S,
      role: Role,
    ) =>
      profils.push({
        cle,
        groupe: 'HORS_DGRHAS',
        niveau,
        poste,
        lieu: lieu(s),
        email: emailDe(cle),
        role,
        rolePerso: null,
        libelleRole: LIBELLE_ROLE[role] ?? role,
        // Comme « Créer le compte » de l'organigramme : la DDEPPSA par son département
        structureId: role === 'DDEPPSA' ? null : s.id,
        departementId: role === 'CABINET' ? null : s.departementId,
      });
    const colonnes = `s.id, s.sigle, s.nom, s."departementId"`;
    // Brazzaville d'abord : la direction départementale la plus fournie
    const ddeppsa = await une(
      `SELECT ${colonnes} FROM structure s LEFT JOIN departement d ON d.id = s."departementId"
        WHERE s.type = 'DDEPPSA' AND s.actif ORDER BY (d.nom ILIKE 'Brazzaville%') DESC, s.id LIMIT 1`,
    );
    if (ddeppsa) {
      ajouter(
        'ddeppsa',
        'Directeur départemental',
        'Directeur départemental (DDEPPSA)',
        ddeppsa,
        'DDEPPSA',
      );
      const service = await une(
        `SELECT ${colonnes} FROM structure s WHERE s."parentId" = $1 AND s.actif
            AND s.type IN ('SERVICE_DEPARTEMENTAL', 'SERVICE') ORDER BY coalesce(s.ordre, 0), s.id LIMIT 1`,
        [ddeppsa.id],
      );
      if (service)
        ajouter(
          'service-departemental',
          'Chef de service départemental',
          'Chef d’un service de la direction départementale',
          service,
          'STRUCTURE',
        );
      const inspection = await une(
        `SELECT ${colonnes} FROM structure s
          WHERE s.type = 'INSPECTION' AND s.actif AND s."departementId" IS NOT DISTINCT FROM $1
            AND EXISTS (SELECT 1 FROM structure e WHERE e."parentId" = s.id AND e.type = 'ETABLISSEMENT' AND e.actif)
          ORDER BY EXISTS (SELECT 1 FROM structure e WHERE e."parentId" = s.id AND e.type = 'ETABLISSEMENT' AND e.actif AND e.nom ~* '^(EP|CEP) ') DESC,
                   s.sigle, s.id LIMIT 1`,
        [ddeppsa.departementId],
      );
      if (inspection) {
        ajouter(
          'inspection',
          'Inspecteur',
          'Chef d’une inspection',
          inspection,
          'STRUCTURE',
        );
        const ecole = await une(
          `SELECT ${colonnes} FROM structure s WHERE s."parentId" = $1 AND s.type = 'ETABLISSEMENT' AND s.actif
            ORDER BY (s.nom ~* '^(EP|CEP|CEG) ') DESC, s.nom, s.id LIMIT 1`,
          [inspection.id],
        );
        if (ecole)
          ajouter(
            'etablissement',
            'Chef d’établissement',
            'Chef d’un établissement scolaire',
            ecole,
            'STRUCTURE',
          );
      }
    }
    const cabinet = await une(
      `SELECT ${colonnes} FROM structure s WHERE s.type = 'CABINET' AND s.actif ORDER BY s.id LIMIT 1`,
    );
    if (cabinet)
      ajouter('cabinet', 'Cabinet', 'Cabinet du ministre', cabinet, 'CABINET');
    // Une autre direction générale (la DGES d'abord) : un directeur, un chef de service, un chef de bureau
    const dg = await une(
      `SELECT ${colonnes} FROM structure s WHERE s.type = 'DIRECTION_GENERALE' AND s.actif
          AND EXISTS (SELECT 1 FROM structure d WHERE d."parentId" = s.id AND d.actif AND d.type = 'DIRECTION_CENTRALE')
        ORDER BY (s.sigle = 'DGES') DESC, s.id LIMIT 1`,
    );
    if (dg) {
      const enfant = (parent: number, type: string) =>
        une(
          `SELECT ${colonnes} FROM structure s WHERE s."parentId" = $1 AND s.actif AND s.type = $2
              AND ($2 = 'BUREAU' OR EXISTS (SELECT 1 FROM structure x WHERE x."parentId" = s.id AND x.actif))
            ORDER BY coalesce(s.ordre, 0), s.id LIMIT 1`,
          [parent, type],
        );
      const direction = await enfant(dg.id, 'DIRECTION_CENTRALE');
      if (direction) {
        ajouter(
          'autre-dg-directeur',
          'Directeur',
          `Directeur (${dg.sigle})`,
          direction,
          'STRUCTURE',
        );
        const service = await enfant(direction.id, 'SERVICE');
        if (service) {
          ajouter(
            'autre-dg-chef-service',
            'Chef de service',
            `Chef de service (${dg.sigle})`,
            service,
            'STRUCTURE',
          );
          const bureau = await enfant(service.id, 'BUREAU');
          if (bureau)
            ajouter(
              'autre-dg-chef-bureau',
              'Chef de bureau',
              `Chef de bureau (${dg.sigle})`,
              bureau,
              'STRUCTURE',
            );
        }
      }
    }

    // 3. Les comptes particuliers
    profils.push({
      cle: 'visiteur',
      groupe: 'PARTICULIERS',
      niveau: 'Visiteur',
      poste: 'Visiteur (audit, partenaire)',
      lieu: 'Tout le pays, en lecture seule',
      email: emailDe('visiteur'),
      role: 'VISITEUR',
      rolePerso: null,
      libelleRole: LIBELLE_ROLE.VISITEUR!,
      structureId: null,
      departementId: null,
      droits: { '/': 'LECTURE', '/personnel/agents': 'LECTURE' },
      note: 'Il voit seulement le tableau de bord et la base du personnel, sans rien enregistrer, imprimer ni télécharger.',
    });
    profils.push({
      cle: 'informatique',
      groupe: 'PARTICULIERS',
      niveau: 'Informatique',
      poste: 'Informaticien du ministère',
      lieu: 'Tout le système (configuration en lecture seule)',
      email: emailDe('informatique'),
      role: 'INFORMATIQUE',
      rolePerso: null,
      libelleRole: LIBELLE_ROLE.INFORMATIQUE!,
      structureId: null,
      departementId: null,
    });
    const bottin = c.rolesPerso?.[ROLE_BOTTIN];
    if (bottin)
      profils.push({
        cle: 'pointage-bottin',
        groupe: 'PARTICULIERS',
        niveau: 'Pointage du bottin',
        poste: bottin.libelle,
        lieu: 'Enrôlement › Pointage du bottin',
        email: emailDe('pointage-bottin'),
        role: bottin.base,
        rolePerso: ROLE_BOTTIN,
        libelleRole: bottin.libelle,
        structureId: null,
        departementId: null,
      });
    return profils;
  }

  /** Les comptes d'essai qui existent, avec leur dernière connexion. */
  async existants() {
    return this.db.query<
      {
        id: string;
        email: string;
        nom: string;
        role: string;
        finAcces: string | null;
        actif: boolean;
        derniereConnexion: string | null;
      }[]
    >(
      `SELECT u.id, u.email, u.nom, u.role, to_char(u."finAcces", 'YYYY-MM-DD') AS "finAcces", u.actif,
              (SELECT max(j.date) FROM journal j WHERE j."utilisateurId" = u.id AND j.action = 'CONNEXION') AS "derniereConnexion"
         FROM utilisateur u WHERE lower(u.email) LIKE $1 AND (u.nom LIKE $2 OR u.nom LIKE $3) ORDER BY u.email`,
      [MOTIF_EMAIL, NOM_ESSAI, NOM_ESSAI_ANCIEN],
    );
  }

  /**
   * Crée les comptes choisis ; un compte d'essai qui existe déjà reçoit un nouveau mot de passe, un
   * nouveau code et la nouvelle date de fin (le Word est donc toujours complet).
   */
  async creer(u: UtilisateurConnecte, cles: string[], finAcces: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(finAcces))
      throw new BadRequestException('Choisissez la date de fin des essais.');
    const jours = Math.round(
      (Date.parse(`${finAcces}T12:00:00Z`) -
        Date.parse(`${aujourdhui()}T12:00:00Z`)) /
        864e5,
    );
    if (!(jours >= 0 && jours <= DUREE_MAX_JOURS))
      throw new BadRequestException(
        `La date de fin doit être comprise entre aujourd’hui et dans ${DUREE_MAX_JOURS} jours.`,
      );
    const tous = await this.profils();
    const choisis = tous.filter((p) => cles.includes(p.cle));
    if (!choisis.length)
      throw new BadRequestException('Cochez au moins un compte à créer.');

    const remis: (ProfilEssai & {
      motDePasse: string;
      code: string;
      testeur: string;
    })[] = [];
    const ids = new Map<string, string>();
    await this.db.transaction(async (m) => {
      // Un compte renouvelé garde son testeur ; un nouveau prend le premier nom libre
      const actuels = await m.query<{ email: string; nom: string }[]>(
        `SELECT lower(email) AS email, nom FROM utilisateur WHERE lower(email) LIKE $1`,
        [MOTIF_EMAIL],
      );
      const nomDe = new Map(actuels.map((x) => [x.email, x.nom]));
      const pris = new Set(
        actuels.map((x) => x.nom).filter((n) => n.startsWith('Testeur ')),
      );
      let suivant = 0;
      const nouveauTesteur = () => {
        for (;;) {
          const base = TESTEURS[suivant % TESTEURS.length];
          const tour = Math.floor(suivant / TESTEURS.length);
          suivant++;
          const nom = `Testeur ${base}${tour ? ` ${tour + 1}` : ''}`;
          if (!pris.has(nom)) {
            pris.add(nom);
            return nom;
          }
        }
      };
      for (const p of choisis) {
        const motDePasse = motDePasseLisible();
        const code = nouveauCode();
        const hache = await bcrypt.hash(motDePasse, 10);
        const ancien = nomDe.get(p.email);
        const nom = ancien?.startsWith('Testeur ') ? ancien : nouveauTesteur();
        const [existe] = await m.query<{ id: string }[]>(
          `SELECT id FROM utilisateur WHERE lower(email) = $1`,
          [p.email],
        );
        if (existe) {
          await m.query(
            `UPDATE utilisateur SET nom = $2, role = $3, "structureId" = $4, "departementId" = $5, "finAcces" = $6,
                    actif = true, "motDePasseHash" = $7, "codeChiffre" = $8, "codeCreeLe" = now(),
                    "echecsConnexion" = 0, "bloqueJusqua" = NULL, "versionSession" = "versionSession" + 1
              WHERE id = $1`,
            [
              existe.id,
              nom,
              p.role,
              p.structureId,
              p.departementId,
              finAcces,
              hache,
              chiffrerCode(code),
            ],
          );
          ids.set(p.cle, existe.id);
        } else {
          const [cree] = await m.query<{ id: string }[]>(
            `INSERT INTO utilisateur (email, nom, role, "structureId", "departementId", "finAcces", actif, "motDePasseHash", "codeChiffre", "codeCreeLe")
             VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, now()) RETURNING id`,
            [
              p.email,
              nom,
              p.role,
              p.structureId,
              p.departementId,
              finAcces,
              hache,
              chiffrerCode(code),
            ],
          );
          ids.set(p.cle, cree.id);
        }
        remis.push({ ...p, motDePasse, code, testeur: nom });
      }
      // Rôle du poste et rubriques de la personne, dans les droits par rubrique (même transaction :
      // un échec ne laisse ni comptes sans droits, ni droits sans comptes)
      await this.modifierDroits(m, (d) => {
        for (const p of choisis) {
          const id = ids.get(p.cle)!;
          if (p.rolePerso) d.attributions[id] = p.rolePerso;
          else delete d.attributions[id];
          if (p.droits) d.utilisateurs[id] = p.droits;
          else delete d.utilisateurs[id];
        }
      });
    });
    await this.params.charger();

    await this.journal.log(u, 'COMPTES_ESSAI_CREES', 'utilisateur', null, {
      nombre: remis.length,
      finAcces,
      comptes: remis.map((r) => r.email),
    });
    return remis;
  }

  /** Supprime tous les comptes d'essai (jamais le compte de celui qui supprime). */
  async supprimer(u: UtilisateurConnecte) {
    const ids = (
      await this.db.query<{ id: string }[]>(
        // L'adresse d'essai ET le nom « Testeur … » : jamais un compte réel
        `SELECT id FROM utilisateur WHERE lower(email) LIKE $1 AND (nom LIKE $2 OR nom LIKE $3) AND id <> $4`,
        [MOTIF_EMAIL, NOM_ESSAI, NOM_ESSAI_ANCIEN, u.id],
      )
    ).map((x) => x.id);
    if (!ids.length) return { supprimes: 0 };
    await this.db.transaction(async (m) => {
      await m.query(
        `UPDATE utilisateur SET "delegueId" = NULL, "delegationFin" = NULL WHERE "delegueId" = ANY($1::uuid[])`,
        [ids],
      );
      await m.query(`DELETE FROM utilisateur WHERE id = ANY($1::uuid[])`, [
        ids,
      ]);
      // Les marques « alerte lue » de ces comptes ne servent plus (le journal, lui, reste)
      await m.query(
        `DELETE FROM alerte_lue WHERE "utilisateurId" = ANY($1::uuid[])`,
        [ids],
      );
      await this.modifierDroits(m, (d) => {
        for (const id of ids) {
          delete d.attributions[id];
          delete d.utilisateurs[id];
        }
        d.gestionnaires = d.gestionnaires.filter((g) => !ids.includes(g));
      });
    });
    await this.params.charger();
    await this.journal.log(u, 'COMPTES_ESSAI_SUPPRIMES', 'utilisateur', null, {
      nombre: ids.length,
    });
    return { supprimes: ids.length };
  }

  /**
   * Modifie les droits par rubrique pour les comptes d'essai, sans rien toucher d'autre : le texte
   * enregistré est relu en base et verrouillé (pas la copie en mémoire), seules les attributions,
   * les rubriques par personne et les gestionnaires changent, le reste est réécrit tel quel.
   * Des droits illisibles arrêtent tout (jamais réécrits à vide).
   */
  private modifierDroits(
    m: EntityManager,
    modifier: Parameters<typeof modifierDroitsDesComptes>[1],
  ) {
    return modifierDroitsDesComptes(m, modifier);
  }

  /** Le Word remis aux testeurs : consignes, puis un tableau par groupe de comptes. */
  async word(
    remis: (ProfilEssai & {
      motDePasse: string;
      code: string;
      testeur: string;
    })[],
    finAcces: string,
    adresse: string,
  ) {
    const POLICE = 'Calibri';
    const run = (
      text: string,
      o: {
        gras?: boolean;
        taille?: number;
        couleur?: string;
        fixe?: boolean;
      } = {},
    ) =>
      new TextRun({
        text,
        bold: o.gras,
        color: o.couleur,
        size: o.taille ?? 20,
        font: o.fixe ? 'Consolas' : POLICE,
      });
    const para = (
      enfants: TextRun[],
      o: {
        centre?: boolean;
        avant?: number;
        apres?: number;
        puce?: boolean;
      } = {},
    ) =>
      new Paragraph({
        alignment: o.centre ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: o.avant ?? 0, after: o.apres ?? 80 },
        ...(o.puce ? { bullet: { level: 0 } } : {}),
        children: enfants,
      });
    const COLS: [string, number][] = [
      ['N°', 4],
      ['Testeur', 12],
      ['Poste', 21],
      ['Structure', 16],
      ['Adresse de connexion', 17],
      ['Mot de passe', 11],
      ['Code personnel', 9],
      ['Remis à', 10],
    ];
    const cellule = (
      t: string,
      i: number,
      o: { gras?: boolean; fond?: string; fixe?: boolean } = {},
    ) =>
      new TableCell({
        width: { size: COLS[i][1], type: WidthType.PERCENTAGE },
        shading: o.fond ? { fill: o.fond } : undefined,
        children: [
          para([run(t, { gras: o.gras, taille: 17, fixe: o.fixe })], {
            apres: 0,
          }),
        ],
      });
    const tableau = (lignes: typeof remis, depart: number) =>
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            tableHeader: true,
            children: COLS.map(([t], i) =>
              cellule(t, i, { gras: true, fond: 'E9F7EF' }),
            ),
          }),
          ...lignes.map(
            (l, k) =>
              new TableRow({
                cantSplit: true,
                children: [
                  cellule(String(depart + k + 1), 0),
                  cellule(l.testeur, 1, { gras: true }),
                  cellule(l.poste, 2),
                  cellule(l.lieu, 3),
                  cellule(l.email, 4, { fixe: true }),
                  cellule(l.motDePasse, 5, { fixe: true, gras: true }),
                  cellule(l.code, 6, { fixe: true, gras: true }),
                  cellule('', 7),
                ],
              }),
          ),
        ],
      });
    const GROUPES: [ProfilEssai['groupe'], string][] = [
      ['DGRHAS', 'Postes de la DGRHAS (arrêté n° 8271)'],
      ['HORS_DGRHAS', 'Hors de la DGRHAS : un compte de chaque sorte'],
      ['PARTICULIERS', 'Comptes particuliers'],
    ];
    const corps: (Paragraph | Table)[] = [
      para(
        [
          run('COMPTES D’ESSAI DU SYSTÈME (SIGRHAS)', {
            gras: true,
            taille: 32,
          }),
        ],
        {
          centre: true,
          apres: 60,
        },
      ),
      para(
        [
          run(
            `${remis.length} comptes · créés le ${dateLongue(aujourdhui())} · fermés automatiquement le ${dateLongue(finAcces)} au soir`,
            { taille: 20, couleur: '52525B' },
          ),
        ],
        { centre: true, apres: 240 },
      ),
      para([run('Consignes aux testeurs', { gras: true, taille: 24 })], {
        apres: 80,
      }),
      ...[
        `Ouvrez ${adresse} et connectez-vous avec l’adresse, le mot de passe puis le code personnel du compte (recopiez-les tels quels, majuscules comprises).`,
        'Chaque compte est celui d’un vrai poste : il voit et fait exactement ce que ce poste verra et fera.',
        'Chaque compte porte le nom d’un testeur fictif (Testeur ALPHA, Testeur BRAVO…) : c’est ce nom qui apparaît dans les historiques, les visas et « qui peut agir ». Inscrivez dans la colonne « Remis à » le membre de la DGRHAS qui utilise le compte.',
        'Ces comptes travaillent sur les VRAIES données du système. Ne visez, ne validez et ne signez que des demandes d’essai, déposées au nom d’un membre de l’équipe d’essai, avec « ESSAI » au début de l’objet. Ne modifiez ni ne supprimez aucune fiche réelle du personnel.',
        'Pour chaque anomalie, notez le compte utilisé, la page, ce que vous avez fait et le message affiché : c’est ce qui permet de corriger.',
        'Plusieurs erreurs de mot de passe de suite bloquent la connexion un moment, pour tout le bureau s’il passe par la même connexion Internet : recopiez avec soin.',
        'Ce document donne accès au système : ne le transmettez pas et détruisez-le après les essais. Les comptes seront supprimés à la fin des essais.',
      ].map((t) => para([run(t)], { puce: true })),
    ];
    let n = 0;
    for (const [g, titre] of GROUPES) {
      const lignes = remis.filter((r) => r.groupe === g);
      if (!lignes.length) continue;
      corps.push(
        para([run(`${titre} (${lignes.length})`, { gras: true, taille: 24 })], {
          avant: 280,
          apres: 100,
        }),
        tableau(lignes, n),
      );
      n += lignes.length;
    }
    const doc = new Document({
      creator: 'SIGRHAS-MEPPSA',
      sections: [
        {
          properties: {
            page: {
              size: { orientation: PageOrientation.LANDSCAPE },
              margin: { top: 700, bottom: 700, left: 700, right: 700 },
            },
          },
          children: corps,
        },
      ],
    });
    return Packer.toBuffer(doc);
  }
}

/** Administration › Comptes d'essai : réservé à ceux qui règlent les droits (DG, compte de départ). */
@Roles('ADMIN', 'DG')
@Controller('comptes-essai')
export class ComptesEssaiController {
  constructor(
    private readonly service: ComptesEssaiService,
    private readonly params: ParametresService,
  ) {}

  private verifier(u: UtilisateurConnecte) {
    let gestionnaires: string[] = [];
    try {
      gestionnaires =
        validerDroits(JSON.parse(this.params.get(CLE_DROITS) || '{}'))
          .gestionnaires ?? [];
    } catch {
      /* droits illisibles : seuls le DG et le compte de départ */
    }
    if (!peutGererDroits(u, gestionnaires))
      throw new ForbiddenException(
        'Les comptes d’essai se créent par le DG ou le compte administrateur de départ, comme les droits.',
      );
  }

  @Get()
  async lire(@Utilisateur() u: UtilisateurConnecte) {
    this.verifier(u);
    const [profils, existants] = await Promise.all([
      this.service.profils(),
      this.service.existants(),
    ]);
    return { profils, existants, dureeMaxJours: DUREE_MAX_JOURS };
  }

  /** Crée (ou renouvelle) les comptes choisis et renvoie aussitôt le Word. */
  @Post()
  // Envoyé comme un formulaire (champ « donnees » en JSON), comme les autres téléchargements
  @UseInterceptors(NoFilesInterceptor())
  async creer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() brut: { donnees?: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.verifier(u);
    let body: { cles?: unknown; finAcces?: unknown } = {};
    try {
      body = JSON.parse(brut?.donnees ?? '{}') as typeof body;
    } catch {
      throw new BadRequestException('Choix illisible.');
    }
    const cles = Array.isArray(body.cles)
      ? body.cles
          .filter((x): x is string => typeof x === 'string' && x.length <= 80)
          .slice(0, 200)
      : [];
    const finAcces = typeof body.finAcces === 'string' ? body.finAcces : '';
    const remis = await this.service.creer(u, cles, finAcces);
    // L'adresse du site, telle que le navigateur l'a ouverte
    const origine = /^https?:\/\/[^\s/]+$/.test(req.headers.origin ?? '')
      ? req.headers.origin!
      : 'l’adresse habituelle du système';
    const contenu = await this.service.word(remis, finAcces, origine);
    const nom = `Comptes d'essai ${aujourdhui().split('-').reverse().join('-')}.docx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  @Delete()
  async supprimer(@Utilisateur() u: UtilisateurConnecte) {
    this.verifier(u);
    return this.service.supprimer(u);
  }
}
