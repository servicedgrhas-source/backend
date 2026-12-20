import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { Not, Repository } from 'typeorm';
import { SessionService } from '../auth/session.service';
import { estCompteDeDepart, peutGererDroits } from '../auth/compte-depart';
import { validerDroits } from '../auth/droits';
import { modifierDroitsDesComptes } from '../auth/comptes-essai';
import { SecuriteService } from '../securite/securite.service';
import {
  Public,
  Roles,
  Utilisateur as Moi,
  type UtilisateurConnecte,
  TOUS_LES_ROLES,
  ROLES_INTERNES,
  CLE_DROITS,
} from '../auth/auth';
import {
  NOTES_AFFECTATION,
  MOTIFS,
  TYPES_NOTE_AFFECTATION,
  MOTIFS_MUTATION,
} from '../common/referentiels';
import {
  chiffrerCode,
  codeValide,
  dechiffrerCode,
  nouveauCode,
} from '../common/code-personnel';
import {
  Departement,
  Grade,
  RegleDiplome,
  ROLES,
  type Role,
  Utilisateur,
} from '../entities';
import { excelListe, wordListe } from '../common/export-liste';
import { ecarts, JournalService, ParametresService } from './core.service';

/** Longueurs maximales : un envoi démesuré est refusé avant tout calcul. */
class ConnexionDto {
  @IsString({ message: 'Écrivez votre e-mail ou votre identifiant.' })
  @MaxLength(254, { message: 'E-mail trop long.' })
  email: string;
  @IsString({ message: 'Écrivez votre mot de passe.' })
  @MaxLength(128, {
    message: 'Mot de passe trop long (128 caractères au plus).',
  })
  motDePasse: string;
  /** Code personnel de 12 caractères (avec ou sans tirets). */
  @IsOptional()
  @IsString({ message: 'Code personnel illisible.' })
  @MaxLength(32, { message: 'Code personnel trop long.' })
  code?: string;
}

/** Voir ou régénérer des codes personnels : l'administrateur ou le DG confirme avec son mot de passe et son code. */
class CodesDto {
  @IsIn(['voir', 'regenerer']) action: 'voir' | 'regenerer';
  /** Comptes choisis ; sans liste : tous les comptes sauf celui qui demande. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true, message: 'Liste de comptes invalide.' })
  ids?: string[];
  @IsString() @MaxLength(128) motDePasse: string;
  @IsOptional() @IsString() @MaxLength(32) code?: string;
}

class UtilisateurDto {
  @IsEmail({}, { message: 'Adresse e-mail invalide.' })
  @MaxLength(254, { message: 'E-mail trop long.' })
  email: string;
  @IsString()
  @MinLength(2, { message: 'Nom trop court.' })
  @MaxLength(120, { message: 'Nom trop long (120 caractères au plus).' })
  nom: string;
  @IsOptional()
  @IsString()
  @MaxLength(10, { message: 'Initiales : 10 caractères au plus.' })
  initiales?: string;
  @IsIn(ROLES) role: Role;
  @IsOptional() @IsInt() departementId?: number | null;
  /** Structure de l'organigramme (école, inspection, bureau de la DGRHAS…). */
  @IsOptional() @IsInt() structureId?: number | null;
  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'Mot de passe : 8 caractères au moins.' })
  @MaxLength(128, { message: 'Mot de passe : 128 caractères au plus.' })
  motDePasse?: string;
  @IsOptional() @IsBoolean() actif?: boolean;
  /** Dernier jour d'accès (facultatif, surtout pour les visiteurs) ; vide : sans fin. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date de fin d’accès invalide.' })
  finAcces?: string | null;
  /**
   * Rôle créé dans Administration › Droits (« PERSO_… ») donné au compte (04/12/2026) ; vide : aucun.
   * Le compte prend alors le rôle de départ de ce rôle créé.
   */
  @IsOptional() @IsString() @MaxLength(60) rolePerso?: string | null;
}

@Controller()
export class CoreController {
  constructor(
    @InjectRepository(Utilisateur)
    private readonly users: Repository<Utilisateur>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    @InjectRepository(RegleDiplome)
    private readonly regles: Repository<RegleDiplome>,
    @InjectRepository(Grade) private readonly grades: Repository<Grade>,
    private readonly sessions: SessionService,
    private readonly securite: SecuriteService,
    private readonly journal: JournalService,
    private readonly params: ParametresService,
  ) {}

  /* ------------------------------ Auth ------------------------------ */

  @Public()
  @Post('auth/connexion')
  @HttpCode(200)
  connexion(@Body() dto: ConnexionDto, @Ip() ip: string) {
    return this.sessions.connexion(dto, ip);
  }

  @Roles(...TOUS_LES_ROLES, 'RECENSEUR')
  @Get('auth/moi')
  async moi(@Moi() u: UtilisateurConnecte) {
    // Profil relu en base à chaque requête (voir AuthGuard). Le type de sa structure dit au menu si
    // c'est une école ou une structure administrative (besoins en personnel, DG 28/10/2026).
    const [s] = u.structureId
      ? await this.users.query<{ type: string }[]>(
          `SELECT type FROM structure WHERE id = $1`,
          [u.structureId],
        )
      : [];
    return {
      ...u,
      // Le vrai rôle (le serveur traite le compte Informatique comme l'administrateur)
      role: u.informatique ? 'INFORMATIQUE' : u.role,
      // La sauvegarde n'apparaît dans le menu que des comptes qui y ont accès
      ...(this.securite.accesSauvegarde(u) ? { sauvegarde: true } : {}),
      informatique: undefined,
      structureType: s?.type ?? null,
    };
  }

  /**
   * Fermer ses autres sessions (poste oublié allumé, téléphone perdu…) : celle-ci reste
   * ouverte grâce au nouveau jeton renvoyé.
   */
  @Roles(...TOUS_LES_ROLES)
  @Post('auth/deconnecter-ailleurs')
  @HttpCode(200)
  async deconnecterAilleurs(
    @Moi() moi: UtilisateurConnecte,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessions.fermerSessions([moi.id]);
    await this.renouvelerJeton(moi, [moi.id], res);
    await this.journal.log(moi, 'SESSIONS_FERMEES', 'utilisateur', moi.id);
    return { ok: true };
  }

  /**
   * Le mot de passe ne se change pas soi-même (demande du DG) : quelqu'un qui entrerait par hasard
   * dans le compte d'un autre pourrait l'en exclure. On le demande à l'administrateur ou au DG.
   */
  @Roles(...TOUS_LES_ROLES, 'RECENSEUR')
  @Post('auth/mot-de-passe')
  changerMotDePasse() {
    throw new ForbiddenException(
      'Le mot de passe est donné par l’administrateur ou le DG : demandez-leur de le changer.',
    );
  }

  /* ---------------- Délégation pendant une absence ---------------- */

  /** Ma délégation (qui agit à ma place) et celles que j'ai reçues. */
  @Roles(...TOUS_LES_ROLES)
  @Get('auth/delegation')
  async delegation(@Moi() moi: UtilisateurConnecte) {
    const u = await this.users.findOne({ where: { id: moi.id } });
    // Choix possibles : les collègues de la même structure (école…), ou les comptes de la DGRHAS
    const candidats = (
      await this.users.find({ where: { actif: true }, order: { nom: 'ASC' } })
    ).filter(
      (x) =>
        x.id !== moi.id &&
        (moi.role === 'STRUCTURE'
          ? !!u?.structureId && x.structureId === u.structureId
          : x.role !== 'STRUCTURE' && x.role !== 'ADMIN'),
    );
    const aujourdhui = new Date().toISOString().slice(0, 10);
    const recues = (
      await this.users.find({ where: { delegueId: moi.id } })
    ).filter((t) => !!t.delegationFin && t.delegationFin >= aujourdhui);
    return {
      delegueId: u?.delegueId ?? null,
      delegationFin: u?.delegationFin ?? null,
      active:
        !!u?.delegueId && !!u.delegationFin && u.delegationFin >= aujourdhui,
      candidats: candidats.map((x) => ({ id: x.id, nom: x.nom })),
      recues: recues.map((t) => ({ nom: t.nom, fin: t.delegationFin })),
    };
  }

  @Roles(...TOUS_LES_ROLES)
  @Put('auth/delegation')
  async deleguer(
    @Moi() moi: UtilisateurConnecte,
    @Body() dto: { delegueId?: string | null; fin?: string | null },
  ) {
    if (!dto.delegueId) {
      await this.users.update(moi.id, { delegueId: null, delegationFin: null });
      await this.journal.log(moi, 'DELEGATION_ARRETEE', 'utilisateur', moi.id);
      return { ok: true };
    }
    if (dto.delegueId === moi.id)
      throw new BadRequestException('Choisissez un collègue.');
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dto.fin ?? '') ||
      dto.fin! < new Date().toISOString().slice(0, 10)
    )
      throw new BadRequestException(
        'Indiquez la date de fin de la délégation (aujourd’hui ou plus tard).',
      );
    const delegue = await this.users.findOne({
      where: { id: dto.delegueId, actif: true },
    });
    if (!delegue) throw new BadRequestException('Collègue introuvable.');
    const u = await this.users.findOne({ where: { id: moi.id } });
    if (moi.role === 'STRUCTURE' && delegue.structureId !== u?.structureId)
      throw new BadRequestException(
        'Choisissez un collègue de votre structure.',
      );
    await this.users.update(moi.id, {
      delegueId: delegue.id,
      delegationFin: dto.fin!,
    });
    await this.journal.log(moi, 'DELEGATION_DONNEE', 'utilisateur', moi.id, {
      delegue: delegue.nom,
      fin: dto.fin,
    });
    return { ok: true };
  }

  /* --------------------------- Utilisateurs -------------------------- */

  @Roles('ADMIN', 'DG')
  @Get('utilisateurs')
  async listeUtilisateurs() {
    return (await this.users.find({ order: { nom: 'ASC' } })).map((u) => ({
      ...u,
      aCode: !!u.codeCreeLe,
    }));
  }

  /**
   * Voir ou régénérer les codes personnels, d'un compte ou de tous (sauf le sien). Celui qui
   * demande confirme avec son mot de passe et son propre code. Les codes ne vont jamais au journal.
   */
  @Roles('ADMIN', 'DG')
  @Post('utilisateurs/codes')
  async codes(
    @Moi() moi: UtilisateurConnecte,
    @Body() dto: CodesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const lui = await this.users
      .createQueryBuilder('u')
      .addSelect('u.motDePasseHash')
      .addSelect('u.codeChiffre')
      .where('u.id = :id', { id: moi.id })
      .getOne();
    if (
      !lui ||
      !(await bcrypt.compare(dto.motDePasse ?? '', lui.motDePasseHash)) ||
      (lui.codeChiffre && !codeValide(dto.code, lui.codeChiffre))
    ) {
      await this.journal.log(
        moi,
        'VERIFICATION_CODES_REFUSEE',
        'utilisateur',
        moi.id,
      );
      throw new ForbiddenException(
        'Mot de passe ou code personnel incorrect : les codes ne sont pas affichés.',
      );
    }
    // Compte Informatique : seulement son propre code (les comptes ne sont pas les siens)
    if (moi.informatique && (dto.ids?.length !== 1 || dto.ids[0] !== moi.id))
      throw new ForbiddenException(
        'Compte Informatique : vous ne gérez que votre propre code personnel.',
      );
    const tous = !dto.ids?.length;
    let cibles = await this.users
      .createQueryBuilder('u')
      .addSelect('u.codeChiffre')
      .where(tous ? 'u.id <> :moi' : 'u.id IN (:...ids)', {
        moi: moi.id,
        ids: dto.ids,
      })
      .orderBy('u.nom', 'ASC')
      .getMany();
    // Le DG ne touche pas aux comptes administrateur
    if (moi.role !== 'ADMIN') {
      if (!tous && cibles.some((c) => c.role === 'ADMIN'))
        throw new ForbiddenException(
          'Seul l’administrateur voit ou change le code d’un administrateur.',
        );
      cibles = cibles.filter((c) => c.role !== 'ADMIN');
    }
    if (!cibles.length) throw new BadRequestException('Aucun compte choisi.');
    const liste: {
      id: string;
      nom: string;
      email: string;
      code: string | null;
    }[] = [];
    for (const c of cibles) {
      if (dto.action === 'regenerer') {
        const code = nouveauCode();
        await this.users.update(c.id, {
          codeChiffre: chiffrerCode(code),
          codeCreeLe: new Date(),
        });
        liste.push({ id: c.id, nom: c.nom, email: c.email, code });
      } else
        liste.push({
          id: c.id,
          nom: c.nom,
          email: c.email,
          code: c.codeChiffre ? dechiffrerCode(c.codeChiffre) : null,
        });
    }
    if (dto.action === 'regenerer') {
      // Code changé : les sessions ouvertes avec l'ancien se ferment (la sienne est renouvelée)
      const ids = cibles.map((c) => c.id);
      await this.sessions.fermerSessions(ids);
      await this.renouvelerJeton(moi, ids, res);
    }
    await this.journal.log(
      moi,
      dto.action === 'regenerer'
        ? 'CODES_PERSONNELS_REGENERES'
        : 'CODES_PERSONNELS_CONSULTES',
      'utilisateur',
      tous ? null : (dto.ids ?? []).join(','),
      { comptes: liste.length, tous },
    );
    return liste;
  }

  @Roles('ADMIN', 'DG')
  @Post('utilisateurs')
  async creerUtilisateur(
    @Moi() moi: UtilisateurConnecte,
    @Body() dto: UtilisateurDto,
  ) {
    if (moi.role !== 'ADMIN' && dto.role === 'ADMIN')
      throw new ForbiddenException(
        'Seul l’administrateur crée un compte administrateur.',
      );
    if (!dto.motDePasse)
      throw new BadRequestException(
        'Mot de passe requis (8 caractères minimum)',
      );
    if (dto.rolePerso) dto.role = this.baseDuRolePerso(moi, dto.rolePerso);
    const email = dto.email.trim().toLowerCase();
    await this.emailLibre(email);
    const code = nouveauCode();
    const u = await this.users.save({
      email,
      nom: dto.nom.trim(),
      initiales: dto.initiales?.trim() || null,
      role: dto.role,
      departementId: dto.departementId ?? null,
      structureId: dto.structureId ?? null,
      finAcces: dto.finAcces || null,
      actif: dto.actif ?? true,
      motDePasseHash: await bcrypt.hash(dto.motDePasse, 10),
      // Chaque nouveau compte reçoit tout de suite son code personnel
      codeChiffre: chiffrerCode(code),
      codeCreeLe: new Date(),
    });
    await this.journal.log(moi, 'CREATION_UTILISATEUR', 'utilisateur', u.id, {
      email: u.email,
      role: u.role,
      ...(u.finAcces ? { finAcces: u.finAcces } : {}),
    });
    if (dto.rolePerso) await this.donnerRolePerso(moi, u.id, dto.rolePerso);
    // Le code n'est montré qu'ici (et ensuite après vérification) : à remettre à la personne
    return { ...u, motDePasseHash: undefined, codeChiffre: undefined, code };
  }

  @Roles('ADMIN', 'DG')
  @Put('utilisateurs/:id')
  async modifierUtilisateur(
    @Moi() moi: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UtilisateurDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.rolePerso) dto.role = this.baseDuRolePerso(moi, dto.rolePerso);
    const u = await this.cible(moi, id, dto.role);
    const email = dto.email.trim().toLowerCase();
    if (email !== u.email.toLowerCase()) await this.emailLibre(email, id);
    const actif = dto.actif ?? u.actif;

    // Personne ne se retire lui-même ses droits (fausse manipulation = plus d'accès)
    if (id === moi.id && (dto.role !== u.role || !actif))
      throw new BadRequestException(
        'Vous ne pouvez pas changer votre propre rôle ni désactiver votre propre compte : demandez-le à un autre administrateur.',
      );
    if (u.actif !== actif) this.verifierBascule(moi, u);
    // Il reste toujours au moins un administrateur actif
    if (u.role === 'ADMIN' && u.actif && (dto.role !== 'ADMIN' || !actif))
      await this.garderUnAdministrateur(id);

    const maj: Partial<Utilisateur> = {
      email,
      nom: dto.nom.trim(),
      initiales: dto.initiales?.trim() || null,
      role: dto.role,
      departementId: dto.departementId ?? null,
      structureId: dto.structureId ?? null,
      finAcces: dto.finAcces || null,
      actif,
    };
    const nouveauMotDePasse = !!dto.motDePasse;
    if (nouveauMotDePasse) {
      maj.motDePasseHash = await bcrypt.hash(dto.motDePasse!, 10);
      // Mot de passe redonné : le blocage pour essais ratés est levé
      maj.echecsConnexion = 0;
      maj.dernierEchec = null;
      maj.bloqueJusqua = null;
    }
    await this.users.update(id, maj);
    // Mot de passe changé ou compte désactivé : ses sessions ouvertes se ferment
    if (nouveauMotDePasse || (u.actif && !actif)) {
      await this.sessions.fermerSessions([id]);
      await this.renouvelerJeton(moi, [id], res);
    }
    if (dto.rolePerso !== undefined)
      await this.donnerRolePerso(moi, id, dto.rolePerso || null);
    await this.journal.log(moi, 'MODIFICATION_UTILISATEUR', 'utilisateur', id, {
      role: dto.role,
      actif,
      finAcces: maj.finAcces,
      ...(nouveauMotDePasse ? { motDePasse: 'changé' } : {}),
      changements: ecarts(u as unknown as Record<string, unknown>, maj, {
        nom: 'nom',
        email: 'adresse e-mail',
        initiales: 'initiales',
        role: 'rôle',
        departementId: 'département',
        structureId: 'structure',
        finAcces: 'fin de l’accès',
        actif: 'compte actif',
      }),
    });
    return this.users.findOne({ where: { id } });
  }

  /**
   * Désactiver ou réactiver un compte (04/12/2026) : le compte administrateur de départ et le DG le
   * font pour tous les comptes, administrateurs compris ; les autres administrateurs, pour les comptes
   * qui ne sont pas administrateurs. Le compte de départ ne se désactive jamais ; personne ne se
   * désactive soi-même ; il reste toujours un administrateur actif. Ses sessions se ferment.
   */
  @Roles('ADMIN', 'DG')
  @Post('utilisateurs/:id/actif')
  @HttpCode(200)
  async basculerActif(
    @Moi() moi: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('actif') actifBrut: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const actif = actifBrut === true;
    const u = await this.users.findOne({ where: { id } });
    if (!u) throw new NotFoundException('Compte introuvable.');
    if (u.actif === actif) return u;
    if (id === moi.id)
      throw new BadRequestException(
        'Vous ne pouvez pas désactiver votre propre compte.',
      );
    this.verifierBascule(moi, u);
    if (u.role === 'ADMIN' && !actif) await this.garderUnAdministrateur(id);
    await this.users.update(id, { actif });
    if (!actif) {
      await this.sessions.fermerSessions([id]);
      await this.renouvelerJeton(moi, [id], res);
    }
    await this.journal.log(
      moi,
      actif ? 'COMPTE_REACTIVE' : 'COMPTE_DESACTIVE',
      'utilisateur',
      id,
      { email: u.email, role: u.role },
    );
    return this.users.findOne({ where: { id } });
  }

  /**
   * Supprimer définitivement un compte (12/12/2026) : seulement un compte déjà désactivé, avec les
   * mêmes règles que la désactivation (jamais le compte de départ ni le sien ; un administrateur,
   * seulement par le compte de départ ou le DG). Le journal garde tout ce qu'il a fait, sous son
   * nom. Refusé si un travail de recensement porte sa signature : il reste alors désactivé.
   */
  @Roles('ADMIN', 'DG')
  @Delete('utilisateurs/:id')
  async supprimerUtilisateur(
    @Moi() moi: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const u = await this.users.findOne({ where: { id } });
    if (!u) throw new NotFoundException('Compte introuvable.');
    if (id === moi.id)
      throw new BadRequestException(
        'Vous ne pouvez pas supprimer votre propre compte.',
      );
    if (u.actif)
      throw new BadRequestException(
        `Désactivez d’abord le compte de ${u.nom} : seul un compte désactivé se supprime.`,
      );
    this.verifierBascule(moi, u);
    const [{ n }] = await this.users.query<{ n: number }[]>(
      `SELECT ((SELECT count(*) FROM constat_agent WHERE "utilisateurId" = $1)
              + (SELECT count(*) FROM constat_ecole WHERE "utilisateurId" = $1)
              + (SELECT count(*) FROM recenseur WHERE "utilisateurId" = $1))::int AS n`,
      [id],
    );
    if (n)
      throw new BadRequestException(
        `${u.nom} est recenseur ou a fait des constats de recensement (${n}) : le compte reste désactivé pour garder leur auteur.`,
      );
    await this.users.manager.transaction(async (m) => {
      await m.query(
        `UPDATE utilisateur SET "delegueId" = NULL, "delegationFin" = NULL WHERE "delegueId" = $1`,
        [id],
      );
      await m.query(`DELETE FROM alerte_lue WHERE "utilisateurId" = $1`, [id]);
      await m.query(`DELETE FROM cle_terrain WHERE "utilisateurId" = $1`, [id]);
      await m.query(
        `DELETE FROM position_recenseur WHERE "utilisateurId" = $1`,
        [id],
      );
      await modifierDroitsDesComptes(m, (d) => {
        delete d.attributions[id];
        delete d.utilisateurs[id];
        d.gestionnaires = d.gestionnaires.filter((g) => g !== id);
      });
      await m.query(`DELETE FROM utilisateur WHERE id = $1`, [id]);
    });
    await this.sessions.fermerSessions([id]);
    await this.params.charger();
    await this.journal.log(moi, 'COMPTE_SUPPRIME', 'utilisateur', id, {
      nom: u.nom,
      email: u.email,
      role: u.role,
      structureId: u.structureId,
    });
    return { supprime: true, nom: u.nom };
  }

  /** Lève le blocage d'un compte après trop d'essais ratés. */
  @Roles('ADMIN', 'DG')
  @Post('utilisateurs/:id/debloquer')
  @HttpCode(200)
  async debloquerUtilisateur(
    @Moi() moi: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.cible(moi, id);
    await this.sessions.debloquer(id);
    await this.journal.log(moi, 'COMPTE_DEBLOQUE', 'utilisateur', id);
    return { ok: true };
  }

  /** Ferme toutes les sessions ouvertes d'un compte (poste volé, départ…). */
  @Roles('ADMIN', 'DG')
  @Post('utilisateurs/:id/deconnecter')
  @HttpCode(200)
  async deconnecterUtilisateur(
    @Moi() moi: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.cible(moi, id);
    await this.sessions.fermerSessions([id]);
    await this.renouvelerJeton(moi, [id], res);
    await this.journal.log(moi, 'SESSIONS_FERMEES', 'utilisateur', id);
    return { ok: true };
  }

  /** Compte visé par une action d'administration ; le DG ne touche pas aux administrateurs. */
  private async cible(
    moi: UtilisateurConnecte,
    id: string,
    nouveauRole?: Role,
  ) {
    const u = await this.users.findOne({ where: { id } });
    if (!u) throw new NotFoundException('Compte introuvable.');
    if (moi.role !== 'ADMIN' && (u.role === 'ADMIN' || nouveauRole === 'ADMIN'))
      throw new ForbiddenException(
        'Seul l’administrateur modifie un compte administrateur.',
      );
    return u;
  }

  private droits() {
    try {
      return validerDroits(JSON.parse(this.params.get(CLE_DROITS) || '{}'));
    } catch {
      return validerDroits({});
    }
  }

  /** Le rôle de départ d'un rôle créé ; refusé à qui ne règle pas les droits. */
  private baseDuRolePerso(moi: UtilisateurConnecte, code: string) {
    const c = this.droits();
    const r = c.rolesPerso?.[code];
    if (!r) throw new BadRequestException('Ce rôle créé n’existe plus.');
    if (!peutGererDroits(moi, c.gestionnaires))
      throw new ForbiddenException(
        'Un rôle créé se donne par le compte administrateur de départ ou le DG (ou qui ils ont chargé des droits).',
      );
    return r.base;
  }

  /** Donne (ou retire) le rôle créé d'un compte, comme Administration › Droits. */
  private async donnerRolePerso(
    moi: UtilisateurConnecte,
    id: string,
    code: string | null,
  ) {
    const c = this.droits();
    const actuel = c.attributions?.[id] ?? null;
    if (actuel === code) return;
    if (!peutGererDroits(moi, c.gestionnaires))
      throw new ForbiddenException(
        'Un rôle créé se donne par le compte administrateur de départ ou le DG (ou qui ils ont chargé des droits).',
      );
    const attributions = { ...(c.attributions ?? {}) };
    if (code) {
      const r = c.rolesPerso?.[code];
      if (!r) throw new BadRequestException('Ce rôle créé n’existe plus.');
      attributions[id] = code;
      await this.users.update(id, { role: r.base });
    } else delete attributions[id];
    // (comme Administration › Droits : la valeur entière, puis relue)
    await this.users.manager.query(
      `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
       ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
      [
        CLE_DROITS,
        JSON.stringify({ ...c, attributions }),
        'Droits par rubrique, par rôle et par personne (Administration › Droits)',
      ],
    );
    await this.params.charger();
    await this.journal.log(moi, 'DROITS_RUBRIQUES', 'utilisateur', id, {
      rolePerso: code ? c.rolesPerso?.[code]?.libelle : null,
      avant: actuel ? c.rolesPerso?.[actuel]?.libelle : null,
    });
  }

  /**
   * Qui peut activer ou désactiver ce compte : un administrateur seulement par le compte de départ
   * (ADMIN_EMAIL) ou le DG ; le compte de départ, par personne.
   */
  private verifierBascule(moi: UtilisateurConnecte, u: Utilisateur) {
    if (estCompteDeDepart(u.email))
      throw new ForbiddenException(
        'Le compte administrateur de départ ne se désactive pas.',
      );
    if (
      u.role === 'ADMIN' &&
      moi.role !== 'DG' &&
      !estCompteDeDepart(moi.email)
    )
      throw new ForbiddenException(
        'Seuls le compte administrateur de départ et le DG désactivent ou réactivent un administrateur.',
      );
  }

  /** E-mail déjà pris par un autre compte (sans tenir compte des majuscules) ? */
  private async emailLibre(email: string, saufId?: string) {
    const pris = await this.users
      .createQueryBuilder('u')
      .where('lower(u.email) = :e', { e: email })
      .andWhere(saufId ? 'u.id <> :id' : 'TRUE', { id: saufId })
      .getExists();
    if (pris) throw new BadRequestException('Cet e-mail est déjà utilisé.');
  }

  /** Refuse de retirer le dernier administrateur actif. */
  private async garderUnAdministrateur(saufId: string) {
    const autres = await this.users.count({
      where: { role: 'ADMIN', actif: true, id: Not(saufId) },
    });
    if (!autres)
      throw new BadRequestException(
        'C’est le dernier administrateur actif : créez ou activez d’abord un autre administrateur.',
      );
  }

  /**
   * Ses propres sessions viennent d'être fermées (son code ou son mot de passe a changé) :
   * un nouveau jeton est renvoyé dans l'en-tête X-Jeton, pour rester connecté sur ce poste.
   */
  private async renouvelerJeton(
    moi: UtilisateurConnecte,
    ids: string[],
    res: Response,
  ) {
    if (ids.includes(moi.id))
      res.setHeader('X-Jeton', await this.sessions.jetonPour(moi.id));
  }

  /* --------------------------- Référentiels -------------------------- */

  @Roles(...TOUS_LES_ROLES, 'RECENSEUR')
  @Get('referentiels')
  async referentiels() {
    return {
      departements: await this.deps.find({ order: { ordre: 'ASC' } }),
      regles: await this.regles.find({ order: { code: 'ASC' } }),
      grades: await this.grades.find({ order: { libelle: 'ASC' } }),
      typesNote: TYPES_NOTE_AFFECTATION.map((code) => ({
        code,
        libelle: NOTES_AFFECTATION[code].libelle,
      })),
      motifs: MOTIFS_MUTATION.map((code) => ({
        code,
        libelle: MOTIFS[code].libelle,
      })),
      roles: ROLES,
    };
  }

  /* ---------------------------- Paramètres --------------------------- */

  @Roles(...ROLES_INTERNES)
  @Get('parametres')
  parametres(@Moi() moi: UtilisateurConnecte) {
    // Les réglages de l'outil de détection ne sont montrés qu'au DG et à l'administrateur
    const voitSecurite =
      (moi.role === 'DG' || moi.role === 'ADMIN') && !moi.informatique;
    return this.params
      .tous()
      .filter((p) => voitSecurite || !p.cle.startsWith('SECURITE_'));
  }

  @Roles('DG')
  @Put('parametres/:cle')
  async definirParametre(
    @Moi() moi: UtilisateurConnecte,
    @Param('cle') cle: string,
    @Body() body: { valeur: string },
  ) {
    if (typeof body?.valeur !== 'string')
      throw new BadRequestException('valeur requise');
    // La valeur d'avant, pour le journal (« avant → après »)
    const ancienneValeur = this.params.get(cle) ?? '';
    await this.params.definir(cle, body.valeur.trim());
    await this.journal.log(moi, 'MODIFICATION_PARAMETRE', 'parametre', cle, {
      avant: ancienneValeur,
      valeur: body.valeur,
    });
    return { ok: true };
  }

  /* ------------------------------ Journal ---------------------------- */

  @Roles('ADMIN', 'DG', 'DIRECTEUR')
  @Get('journal')
  journalListe(
    @Query('entite') entite?: string,
    @Query('entiteId') entiteId?: string,
  ) {
    return this.journal.liste(300, entite, entiteId);
  }

  /** Journal filtré : période, personne, sans les connexions, page après page (DG, 08/11/2026). */
  @Roles('ADMIN', 'DG', 'DIRECTEUR')
  @Get('journal/recherche')
  journalRecherche(@Query() q: Record<string, string | undefined>) {
    return this.journal.recherche({
      du: q.du,
      au: q.au,
      utilisateurId: q.utilisateur || undefined,
      sansConnexions: q.sansConnexions === '1',
      avant: q.avant && /^\d+$/.test(q.avant) ? Number(q.avant) : undefined,
      limite: q.limite && /^\d+$/.test(q.limite) ? Number(q.limite) : undefined,
    });
  }

  @Roles('ADMIN', 'DG', 'DIRECTEUR')
  @Get('journal/personnes')
  journalPersonnes() {
    return this.journal.personnes();
  }

  /**
   * Le journal affiché, en Excel ou en Word (DG, 08/11/2026) : les lignes telles que la page les
   * décrit (date, personne, action, objet, détails), avec les filtres rappelés.
   */
  @Roles('ADMIN', 'DG', 'DIRECTEUR')
  @Post('journal/export/:format')
  // Envoyé comme un formulaire (champ « donnees » en JSON), comme les autres téléchargements
  @UseInterceptors(NoFilesInterceptor())
  async journalExport(
    @Param('format') format: string,
    @Body() brut: { donnees?: string },
    @Res() res: Response,
  ) {
    if (format !== 'excel' && format !== 'word')
      throw new NotFoundException('Format inconnu');
    let body: { sousTitre?: unknown; lignes?: unknown } = {};
    try {
      body = JSON.parse(brut?.donnees ?? '{}') as typeof body;
    } catch {
      throw new BadRequestException('Lignes du journal illisibles.');
    }
    const lignes = body?.lignes;
    if (
      !Array.isArray(lignes) ||
      lignes.length > 20000 ||
      !lignes.every(
        (l) =>
          Array.isArray(l) &&
          l.length === 5 &&
          l.every((x) => typeof x === 'string' && x.length <= 4000),
      )
    )
      throw new BadRequestException('Lignes du journal illisibles.');
    const liste = {
      titre: 'JOURNAL DES ACTIONS',
      sousTitre:
        typeof body.sousTitre === 'string'
          ? body.sousTitre.slice(0, 300)
          : undefined,
      nomFeuille: 'Journal',
      entetes: ['N°', 'Date', 'Par', 'Action', 'Concerne', 'Détails'],
      largeurs: [6, 18, 24, 40, 30, 60],
      nombres: [0],
      lignes: (lignes as string[][]).map((l, i) => [i + 1, ...l]),
    };
    const contenu =
      format === 'excel' ? await excelListe(liste) : await wordListe(liste);
    const nom = `Journal des actions ${new Date().toLocaleDateString('fr-FR').replaceAll('/', '-')}.${format === 'excel' ? 'xlsx' : 'docx'}`;
    res.setHeader(
      'Content-Type',
      format === 'excel'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }
}
