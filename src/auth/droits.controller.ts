import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomBytes, randomInt } from 'node:crypto';
import { chiffrerCode, nouveauCode } from '../common/code-personnel';
import { DataSource } from 'typeorm';
import { ForbiddenException } from '@nestjs/common';
import { peutConfierDroits, peutGererDroits } from './compte-depart';
import { JournalService, ParametresService } from '../core/core.service';
import {
  CLE_DROITS,
  Roles,
  TOUS_LES_ROLES,
  Utilisateur,
  type UtilisateurConnecte,
} from './auth';
import {
  BASES_INTERDITES,
  RUBRIQUES_API,
  RUBRIQUES_NON_OUVRABLES,
  ROLES_LIBRES,
  validerDroits,
  type ConfigDroits,
} from './droits';
import { estBureauDuSecretariat } from '../circuit/catalogue';
import { ATTRIBUTIONS_DGES_DGAENF } from './attributions-dges-dgaenf';
import {
  ATTRIBUTIONS_DDEPPSA,
  ATTRIBUTIONS_DGRHAS,
  attributionDuSecretariat,
  ATTRIBUTIONS_INSPECTION,
  codeDuPoste,
  rubriquesDuPoste,
  type Attribution,
} from './postes';

interface NoeudDgrhas {
  id: number;
  sigle: string | null;
  nom: string;
  type: string;
  parentId: number | null;
  niveau: number;
}

/** Administration › Droits : qui voit quoi, qui fait quoi (réunion DG du 26/10/2026). */
@Controller('droits')
export class DroitsController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly params: ParametresService,
    private readonly journal: JournalService,
  ) {}

  private lire(): ConfigDroits {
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

  /**
   * Ce qui a changé dans les droits : pour chaque rôle ou personne, chaque rubrique dont le niveau
   * a changé (« Chef de service · /mutations : comme d'origine → lecture seule »).
   */
  private async changementsDroits(avant: ConfigDroits, apres: ConfigDroits) {
    const NIVEAU: Record<string, string> = {
      MASQUE: 'masquée',
      LECTURE: 'lecture seule',
      MODIFICATION: 'ouverte',
    };
    const ROLE: Record<string, string> = {
      AGENT: 'Chef de bureau',
      CHEF_SERVICE: 'Chef de service',
      DIRECTEUR: 'Directeur',
      BUREAU_ETUDES: 'Bureau d’études',
      DG: 'DG',
      DDEPPSA: 'DDEPPSA',
      CABINET: 'Cabinet',
      SECRETARIAT: 'Secrétariat',
      STRUCTURE: 'Structure',
      VISITEUR: 'Visiteur',
      INFORMATIQUE: 'Informatique',
    };
    const ids = [
      ...new Set([
        ...Object.keys(avant.utilisateurs ?? {}),
        ...Object.keys(apres.utilisateurs ?? {}),
        ...Object.keys(avant.attributions ?? {}),
        ...Object.keys(apres.attributions ?? {}),
      ]),
    ];
    const noms = new Map(
      ids.length
        ? (
            await this.db.query<{ id: string; nom: string }[]>(
              `SELECT id::text, nom FROM utilisateur WHERE id::text = ANY($1)`,
              [ids],
            )
          ).map((x) => [x.id, x.nom])
        : [],
    );
    const libelleRole = (k: string) =>
      apres.rolesPerso?.[k]?.libelle ??
      avant.rolesPerso?.[k]?.libelle ??
      ROLE[k] ??
      k;
    const res: { champ: string; avant: string; apres: string }[] = [];
    const comparer = (
      qui: string,
      a: Record<string, string> = {},
      b: Record<string, string> = {},
    ) => {
      for (const rub of [...new Set([...Object.keys(a), ...Object.keys(b)])])
        if (a[rub] !== b[rub])
          res.push({
            champ: `${qui} · ${rub}`,
            avant: a[rub] ? (NIVEAU[a[rub]] ?? a[rub]) : 'comme d’origine',
            apres: b[rub] ? (NIVEAU[b[rub]] ?? b[rub]) : 'comme d’origine',
          });
    };
    for (const k of new Set([
      ...Object.keys(avant.roles ?? {}),
      ...Object.keys(apres.roles ?? {}),
    ]))
      comparer(
        `Rôle ${libelleRole(k)}`,
        (avant.roles as Record<string, Record<string, string>>)[k],
        (apres.roles as Record<string, Record<string, string>>)[k],
      );
    for (const k of new Set([
      ...Object.keys(avant.utilisateurs ?? {}),
      ...Object.keys(apres.utilisateurs ?? {}),
    ]))
      comparer(
        noms.get(k) ?? k,
        avant.utilisateurs?.[k],
        apres.utilisateurs?.[k],
      );
    for (const k of new Set([
      ...Object.keys(avant.rolesPerso ?? {}),
      ...Object.keys(apres.rolesPerso ?? {}),
    ]))
      if (!avant.rolesPerso?.[k] || !apres.rolesPerso?.[k])
        res.push({
          champ: 'Rôle personnalisé',
          avant: avant.rolesPerso?.[k]?.libelle ?? '',
          apres: apres.rolesPerso?.[k]?.libelle ?? '',
        });
    for (const k of new Set([
      ...Object.keys(avant.attributions ?? {}),
      ...Object.keys(apres.attributions ?? {}),
    ]))
      if (avant.attributions?.[k] !== apres.attributions?.[k])
        res.push({
          champ: `Rôle personnalisé de ${noms.get(k) ?? k}`,
          avant: avant.attributions?.[k]
            ? libelleRole(avant.attributions[k])
            : '',
          apres: apres.attributions?.[k]
            ? libelleRole(apres.attributions[k])
            : '',
        });
    return res.slice(0, 200);
  }

  @Roles('ADMIN', 'DG')
  @Get()
  configuration(@Utilisateur() u: UtilisateurConnecte) {
    const c = this.lire();
    return {
      ...c,
      rubriques: Object.keys(RUBRIQUES_API),
      nonOuvrables: [...RUBRIQUES_NON_OUVRABLES],
      rolesLibres: ROLES_LIBRES,
      // (04/12/2026) Ce que ce compte peut faire ici : régler les droits, et les confier à d'autres
      peutModifier: peutGererDroits(u, c.gestionnaires),
      peutConfier: peutConfierDroits(u),
    };
  }

  @Roles('ADMIN', 'DG')
  @Put()
  async enregistrer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: unknown,
  ) {
    const c = validerDroits(body);
    // L'état d'avant, pour dire dans le journal ce qui a changé (DG, 09/11/2026)
    const avant = this.lire();
    // Réservé au compte de départ, au DG et à qui ils l'ont confié ; confier : eux deux seulement
    if (!peutGererDroits(u, avant.gestionnaires))
      throw new ForbiddenException(
        'Les droits par rubrique se règlent par le compte administrateur de départ et le DG, ou par un administrateur à qui ils l’ont confié.',
      );
    const memes = (a: string[] = [], b: string[] = []) =>
      a.length === b.length && a.every((x) => b.includes(x));
    if (!memes(avant.gestionnaires, c.gestionnaires) && !peutConfierDroits(u))
      throw new ForbiddenException(
        'Seuls le compte administrateur de départ et le DG confient ou retirent le réglage des droits.',
      );
    if (c.gestionnaires?.length) {
      const admins = await this.db.query<{ id: string }[]>(
        `SELECT id::text FROM utilisateur WHERE id::text = ANY($1) AND role = 'ADMIN'`,
        [c.gestionnaires],
      );
      if (admins.length !== c.gestionnaires.length)
        throw new BadRequestException(
          'Le réglage des droits ne se confie qu’à un compte administrateur.',
        );
    }
    // Rôle personnalisé donné à un compte : le compte prend son rôle de départ (ses actions)
    const attribues = Object.entries(c.attributions ?? {});
    if (attribues.length) {
      const comptes = await this.db.query<
        { id: string; role: string; nom: string }[]
      >(`SELECT id, role, nom FROM utilisateur WHERE id = ANY($1)`, [
        attribues.map(([id]) => id),
      ]);
      for (const k of comptes)
        if (BASES_INTERDITES.includes(k.role as never))
          throw new BadRequestException(
            `${k.nom} : un compte administrateur, DG ou de structure ne reçoit pas de rôle personnalisé.`,
          );
    }
    await this.db.transaction(async (m) => {
      for (const [id, code] of attribues)
        await m.query(
          `UPDATE utilisateur SET role = $2 WHERE id = $1 AND role <> $2`,
          [id, c.rolesPerso![code].base],
        );
    });
    await this.db.query(
      `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
       ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
      [
        CLE_DROITS,
        JSON.stringify(c),
        'Droits par rubrique, par rôle et par personne (Administration › Droits)',
      ],
    );
    await this.params.charger();
    await this.journal.log(u, 'DROITS_RUBRIQUES', 'parametre', CLE_DROITS, {
      roles: Object.keys(c.roles).length,
      personnes: Object.keys(c.utilisateurs).length,
      rolesPerso: Object.keys(c.rolesPerso ?? {}).length,
      attributions: Object.keys(c.attributions ?? {}).length,
      gestionnaires: c.gestionnaires,
      changements: await this.changementsDroits(avant, c),
    });
    return this.configuration(u);
  }
  /** Structures de la DGRHAS, dans l'ordre de l'organigramme (la DG d'abord, puis chaque branche). */
  private async arbreDgrhas(): Promise<NoeudDgrhas[]> {
    return this.db.query<NoeudDgrhas[]>(
      `WITH RECURSIVE t AS (
         SELECT id, sigle, nom, type, "parentId", 0 AS niveau, ARRAY[coalesce(ordre, 0), id] AS chemin
           FROM structure WHERE type = 'DGRHAS' AND actif
         UNION ALL
         SELECT s.id, s.sigle, s.nom, s.type, s."parentId", t.niveau + 1, t.chemin || ARRAY[coalesce(s.ordre, 0), s.id]
           FROM structure s JOIN t ON s."parentId" = t.id
          WHERE s.actif AND s.type IN ('DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS') AND t.niveau < 4)
       SELECT id, sigle, nom, type, "parentId", niveau FROM t ORDER BY chemin`,
    );
  }

  /**
   * Postes de la DGRHAS (DG, 04/12/2026) : pour chaque direction, service et bureau, ses attributions
   * (arrêté 8271), le rôle proposé (rôle de départ, rubriques où il travaille, qu'il consulte) et les
   * comptes déjà rattachés à ce poste. Un service reçoit ce que font ses bureaux, une direction ce que
   * font ses services.
   */
  @Roles('ADMIN', 'DG')
  @Get('postes')
  async postes() {
    const arbre = await this.arbreDgrhas();
    const attribution = (n: NoeudDgrhas) =>
      ATTRIBUTIONS_DGRHAS.find((a) => !!n.sigle && a.sigles.includes(n.sigle));
    const enfants = new Map<number, NoeudDgrhas[]>();
    for (const n of arbre)
      if (n.parentId)
        enfants.set(n.parentId, [...(enfants.get(n.parentId) ?? []), n]);
    const dessous = (n: NoeudDgrhas): Attribution[] =>
      (enfants.get(n.id) ?? []).flatMap((e) => {
        const a = attribution(e);
        return [...(a ? [a] : []), ...dessous(e)];
      });
    const comptes = await this.db.query<
      {
        id: string;
        nom: string;
        email: string;
        role: string;
        actif: boolean;
        structureId: number;
      }[]
    >(
      `SELECT id, nom, email, role, actif, "structureId" FROM utilisateur WHERE "structureId" = ANY($1) ORDER BY actif DESC, nom`,
      [arbre.map((n) => n.id)],
    );
    const connues = new Set(Object.keys(RUBRIQUES_API));
    return arbre.map((n) => {
      const a = attribution(n);
      const r = a
        ? rubriquesDuPoste(a, dessous(n), a.base !== 'DG')
        : { travaille: [], consulte: [] };
      return {
        structureId: n.id,
        parentId: n.parentId,
        sigle: n.sigle,
        nom: n.nom,
        type: n.type,
        niveau: n.niveau,
        comptes: comptes.filter((c) => c.structureId === n.id),
        attribution: a
          ? {
              intitule: a.intitule,
              chef: a.chef,
              texte: a.texte,
              missions: a.missions,
              limite: a.limite ?? null,
              base: a.base,
              code:
                a.base === 'DG' ? null : codeDuPoste(n.sigle ?? String(n.id)),
              libelle: a.court,
              travaille: r.travaille.filter((x) => connues.has(x)),
              consulte: r.consulte.filter((x) => connues.has(x)),
            }
          : null,
      };
    });
  }

  /**
   * Attributions officielles d'une structure (Organigramme, DG 04/12/2026 : « quand on clique sur un
   * bureau, afficher ses attributions ») : bureaux, services et directions de la DGRHAS (arrêté 8271),
   * secrétariat et services des DDEPPSA (arrêté 15351), inspections scolaires. Sinon null.
   */
  @Roles(...TOUS_LES_ROLES)
  @Get('attributions/:id')
  async attributions(@Param('id', ParseIntPipe) id: number) {
    const [s] = await this.db.query<
      {
        sigle: string | null;
        nom: string;
        type: string;
        parentType: string | null;
        parentSigle: string | null;
        dg: string | null;
      }[]
    >(
      `SELECT s.sigle, s.nom, s.type, p.type AS "parentType", p.sigle AS "parentSigle", g.sigle AS dg
         FROM structure s LEFT JOIN structure p ON p.id = s."parentId"
         LEFT JOIN structure g ON g.id = p."parentId" WHERE s.id = $1`,
      [id],
    );
    if (!s) return null;
    const forme = (
      a: Omit<
        Attribution,
        'sigles' | 'court' | 'travaille' | 'consulte' | 'base'
      > & {
        court?: string;
      },
      code: string | null,
    ) => ({
      intitule: a.intitule,
      chef: a.chef,
      texte: a.texte,
      missions: a.missions,
      limite: a.limite ?? null,
      code,
      libelle: a.court ?? null,
    });
    if (
      [
        'DGRHAS',
        'DIRECTION_DGRHAS',
        'SERVICE_DGRHAS',
        'BUREAU_DGRHAS',
      ].includes(s.type)
    ) {
      const a = ATTRIBUTIONS_DGRHAS.find(
        (x) => !!s.sigle && x.sigles.includes(s.sigle),
      );
      return a
        ? forme(a, a.base === 'DG' ? null : codeDuPoste(s.sigle!))
        : null;
    }
    // Le Bureau du Secrétariat des autres directions centrales : le texte de leur direction générale
    if (estBureauDuSecretariat(s)) {
      const a = attributionDuSecretariat(s.dg, s.parentSigle);
      return a ? forme(a, null) : null;
    }
    // DGES et DGAENF (arrêtés 8267 et 8268) : le texte, et sa place dans le circuit des demandes
    const t = s.sigle
      ? ATTRIBUTIONS_DGES_DGAENF.find((x) => x.sigles.includes(s.sigle!))
      : undefined;
    if (t)
      return {
        ...forme(t, null),
        circuit:
          s.type === 'BUREAU'
            ? 'Les demandes de ses agents partent d’abord au chef de service : le bureau ne vise pas (DG, 04/12/2026).'
            : s.type === 'SERVICE' || s.sigle!.startsWith('SD-')
              ? 'Le chef de service vise en premier les demandes de ses agents et de ceux de ses bureaux, puis les transmet au directeur.'
              : 'Le directeur vise les demandes après ses chefs de service, puis les transmet au directeur général, qui seul les fait sortir vers la DGRHAS.',
      };
    // Inspections scolaires (rangées sous leur DDEPPSA)
    if (s.type === 'INSPECTION') return forme(ATTRIBUTIONS_INSPECTION, null);
    // Secrétariat et services d'une DDEPPSA (pas ses inspections, traitées plus haut)
    if (
      s.parentType === 'DDEPPSA' &&
      ['SERVICE_DEPARTEMENTAL', 'SERVICE', 'BUREAU'].includes(s.type)
    ) {
      const a = ATTRIBUTIONS_DDEPPSA.find((x) => x.nom.test(s.nom));
      return a ? forme(a, null) : null;
    }
    return null;
  }
  /**
   * Compte d'un poste de la DGRHAS (DG, 04/12/2026 : « on crée le compte pour un poste, pas pour une
   * personne ») : rattaché au bureau, au service ou à la direction (il reçoit les demandes de son
   * étape du circuit), avec le rôle de départ du poste et, s'il est enregistré, le rôle du poste.
   * Mot de passe provisoire et code personnel montrés une seule fois.
   */
  @Roles('ADMIN', 'DG')
  @Post('postes/:id/compte')
  async compteDuPoste(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { email?: string; nom?: string },
  ) {
    const c = this.lire();
    if (!peutGererDroits(u, c.gestionnaires))
      throw new ForbiddenException(
        'Les comptes des postes se créent par le compte administrateur de départ et le DG, ou par un administrateur à qui ils ont confié les droits.',
      );
    const noeud = (await this.arbreDgrhas()).find((n) => n.id === id);
    const a = noeud
      ? ATTRIBUTIONS_DGRHAS.find(
          (x) => !!noeud.sigle && x.sigles.includes(noeud.sigle),
        )
      : undefined;
    if (!noeud || !a)
      throw new BadRequestException(
        'Ce poste n’est pas dans l’arrêté des services et bureaux de la DGRHAS.',
      );
    if (a.base === 'DG')
      throw new BadRequestException(
        'Le compte du DG se crée dans Administration › Utilisateurs.',
      );
    const email = (body.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      throw new BadRequestException(
        'Indiquez l’adresse e-mail du compte (elle sert d’identifiant).',
      );
    const [existe] = await this.db.query<{ id: string }[]>(
      `SELECT id FROM utilisateur WHERE lower(email) = $1`,
      [email],
    );
    if (existe)
      throw new BadRequestException(
        'Un compte existe déjà avec cette adresse : modifiez-le dans Administration › Utilisateurs.',
      );
    // Nom affiché sous les visas : la personne si on la donne, sinon le responsable en poste, sinon le poste
    const [resp] = await this.db.query<{ nom: string }[]>(
      `SELECT a."nomComplet" AS nom FROM structure s JOIN agent_recense a ON a.id = s."responsableId" WHERE s.id = $1`,
      [id],
    );
    const nom =
      (body.nom ?? '').trim() || resp?.nom || `${a.chef} — ${a.court}`;
    if (nom.length > 120) throw new BadRequestException('Nom trop long.');
    const motDePasse = `${randomBytes(6).toString('base64url')}-${randomInt(100, 1000)}`;
    const code = nouveauCode();
    const [cree] = await this.db.query<{ id: string }[]>(
      `INSERT INTO utilisateur (email, nom, role, "structureId", "departementId", actif, "motDePasseHash", "codeChiffre", "codeCreeLe")
       VALUES ($1, $2, $3, $4, NULL, true, $5, $6, now()) RETURNING id`,
      [
        email,
        nom,
        a.base,
        id,
        await bcrypt.hash(motDePasse, 10),
        chiffrerCode(code),
      ],
    );
    // Le rôle du poste, s'il a été enregistré dans les droits
    const roleDuPoste = codeDuPoste(noeud.sigle!);
    const avecRole = !!c.rolesPerso?.[roleDuPoste];
    if (avecRole) {
      const n = {
        ...c,
        attributions: { ...(c.attributions ?? {}), [cree.id]: roleDuPoste },
      };
      await this.db.query(
        `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
         ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
        [
          CLE_DROITS,
          JSON.stringify(n),
          'Droits par rubrique, par rôle et par personne (Administration › Droits)',
        ],
      );
      await this.params.charger();
    }
    await this.journal.log(u, 'CREATION_UTILISATEUR', 'utilisateur', cree.id, {
      email,
      role: a.base,
      structure: noeud.sigle,
      poste: a.court,
      rolePerso: avecRole ? roleDuPoste : null,
    });
    return { email, nom, motDePasse, code, poste: a.court, avecRole };
  }
}
