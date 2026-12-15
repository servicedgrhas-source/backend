import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Repository } from 'typeorm';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { DemandeMutation } from '../entities';
import { CYCLES_STRUCTURE, TYPES_LOCALITE, TYPES_STRUCTURE } from './catalogue';
import { ImportStructuresService } from './structures-import.service';
import { CircuitService } from './circuit.service';

class StructureDto {
  @IsString() type: string;
  @IsString() @MaxLength(250) nom: string;
  @IsOptional() @IsString() @MaxLength(80) sigle?: string | null;
  @IsOptional() @IsInt() parentId?: number | null;
  @IsOptional() @IsInt() departementId?: number | null;
  @IsOptional() @IsString() cycle?: string | null;
  @IsOptional() @IsString() typeLocalite?: string | null;
  @IsOptional() @IsString() @MaxLength(120) localite?: string | null;
  @IsOptional() @IsString() @MaxLength(120) quartier?: string | null;
  @IsOptional() @IsString() @MaxLength(250) adresse?: string | null;
  @IsOptional() @IsBoolean() actif?: boolean;
}

class TypeDto {
  @IsOptional() @IsString() @MaxLength(250) libelle?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  pieces?: string[];
  @IsOptional() @IsBoolean() circuitExterne?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  etapesInternes?: string[];
  @IsOptional() @IsIn(['LIEU_SERVICE', 'DDEPPSA', 'DGRHAS']) decision?: string;
  @IsOptional() @IsBoolean() actif?: boolean;
}

class AgirDto {
  @IsOptional() @IsIn(['FAVORABLE', 'REJET']) avis?: 'FAVORABLE' | 'REJET';
  @IsOptional() @IsIn(['ACCORDEE', 'REJETEE', 'EN_INSTANCE']) decision?:
    'ACCORDEE' | 'REJETEE' | 'EN_INSTANCE';
  @IsString() @MaxLength(2000) motivation: string;
  @IsOptional() @IsBoolean() surPapier?: boolean;
}

class InstructionDto {
  @IsString() @MaxLength(500) texte: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) echeance?: string | null;
}

/**
 * Tous ceux qui interviennent dans un circuit : DGRHAS, DDEPPSA, écoles, inspections, cabinet,
 * secrétariat (qui imprime les dossiers accordés : il doit les ouvrir, voir leurs alertes).
 * Les actions restent contrôlées une à une (étape en cours, rang dans le circuit, rôle DG).
 */
const ROLES_CIRCUIT = [
  ...ROLES_TRAITEMENT,
  'DDEPPSA',
  'STRUCTURE',
  'CABINET',
  'SECRETARIAT',
] as const;

const entier = (v?: string) => {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : undefined;
};

@Roles(...ROLES_CIRCUIT)
@Controller()
export class CircuitController {
  constructor(
    private readonly service: CircuitService,
    private readonly importStructures: ImportStructuresService,
    @InjectRepository(DemandeMutation)
    private readonly demandes: Repository<DemandeMutation>,
  ) {}

  /* ------------------------------ Organigramme ------------------------------ */

  @Get('structures')
  structures() {
    return this.service.listeStructures();
  }

  @Get('structures/types')
  typesStructure() {
    return TYPES_STRUCTURE;
  }

  @Get('structures/referentiels')
  referentielsStructure() {
    return {
      types: TYPES_STRUCTURE,
      cycles: CYCLES_STRUCTURE,
      localites: TYPES_LOCALITE,
    };
  }

  /** Modèle Excel des établissements (département, inspection, cycle, école, localisation). */
  @Get('structures/modele')
  async modeleStructures(@Res() res: Response) {
    const contenu = await this.importStructures.modele();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Etablissements et inspections.xlsx"',
    );
    res.send(contenu);
  }

  /** Import des établissements et des inspections (essai d'abord, puis enregistrement). */
  @Roles('DG')
  @Post('structures/import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 20 * 1024 * 1024 } }),
  )
  importerStructures(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('essai') essai: string | undefined,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException('Choisissez un fichier Excel (.xlsx).');
    return this.importStructures.importer(u, fichier.buffer, essai !== '0');
  }

  @Roles('DG')
  @Post('structures')
  ajouter(@Utilisateur() u: UtilisateurConnecte, @Body() dto: StructureDto) {
    return this.service.enregistrerStructure(u, null, dto);
  }

  @Roles('DG')
  @Put('structures/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StructureDto,
  ) {
    return this.service.enregistrerStructure(u, id, dto);
  }

  /** Compte « Responsable de structure » du responsable en poste (mot de passe provisoire montré une fois). */
  @Roles('DG')
  @Post('structures/:id/compte-responsable')
  compteResponsable(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { email?: string | null },
  ) {
    return this.service.compteResponsable(u, id, body?.email);
  }

  /** Responsable en poste : agent de la base du personnel (vide : poste vacant). */
  @Roles('DG')
  @Put('structures/:id/responsable')
  responsable(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { agentId?: number | null; interim?: boolean },
  ) {
    return this.service.nommerResponsable(
      u,
      id,
      Number(body?.agentId) || null,
      body?.interim === true,
    );
  }

  /** Structures auxquelles il manque quelque chose (cycle, inspection, département…). */
  /**
   * Postes vacants dont une fiche de la structure porte déjà la fonction du chef (« Directrice de
   * cabinet » au Cabinet) : la personne est proposée comme responsable (05/12/2026).
   */
  @Roles('DG')
  @Get('structures/responsables-proposes')
  responsablesProposes() {
    return this.service.responsablesProposes();
  }

  /** Nomme, en une fois, les proposés sans hésitation (une seule fiche pour le poste). */
  @Roles('DG')
  @Post('structures/responsables-proposes/nommer')
  nommerProposes(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { structures?: number[] },
  ) {
    return this.service.nommerProposes(
      u,
      Array.isArray(body?.structures)
        ? body.structures.map(Number).filter(Number.isInteger)
        : null,
    );
  }

  @Get('structures/a-completer')
  aCompleter() {
    return this.service.structuresACompleter();
  }

  /** Préfixe du cycle devant le nom des inspections (IEPA, ICEG, ILZ, IP) : essai d'abord. */
  @Roles('DG')
  @Post('structures/inspections/prefixes')
  prefixerInspections(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('essai') essai: string | undefined,
  ) {
    return this.service.prefixerInspections(u, essai !== '0');
  }

  /** Inspections sans cycle ou de l'alphabétisation, avec l'inspection où les fondre (DG, 04/12/2026). */
  @Roles('DG')
  @Get('structures/inspections/a-fondre')
  inspectionsAFondre() {
    return this.service.inspectionsAFondre();
  }

  /** Écoles rattachées à l'inspection d'un autre cycle (un CEG sous une IEPA ; DG, 14/12/2026). Lecture : la DGRHAS ; rattacher : le DG. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('structures/ecoles/autre-inspection')
  ecolesAutreInspection() {
    return this.service.ecolesAutreInspection();
  }

  /** Rattache des écoles à une inspection de leur cycle (les fiches suivent). */
  @Roles('DG')
  @Post('structures/ecoles/rattacher')
  rattacherEcoles(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { ids?: number[]; inspectionId?: number },
  ) {
    if (
      !Array.isArray(body?.ids) ||
      !body.ids.length ||
      !body.ids.every((x) => Number.isInteger(x)) ||
      !Number.isInteger(body.inspectionId)
    )
      throw new BadRequestException('Choisissez les écoles et l’inspection.');
    return this.service.rattacherEcoles(u, body.ids, body.inspectionId!);
  }

  /** Fond une inspection dans une autre du même département : essai d'abord (chiffres seulement). */
  @Roles('DG')
  @Post('structures/:id/fondre')
  fondre(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { dansId?: number; essai?: boolean },
  ) {
    if (!Number.isInteger(body?.dansId))
      throw new BadRequestException('Inspection de destination attendue.');
    return this.service.fondreStructure(
      u,
      id,
      body.dansId!,
      body.essai !== false,
    );
  }

  /** Inspection sans jumelle : elle devient l'IEPA de son nom. */
  @Roles('DG')
  @Post('structures/:id/en-iepa')
  enIepa(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.enIepa(u, id);
  }

  @Roles('DG')
  @Post('structures/:id/deplacer')
  deplacer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { sens?: 'haut' | 'bas'; position?: number },
  ) {
    // Glisser-déposer : position parmi les structures du même niveau (à partir de 0)
    if (Number.isInteger(body?.position) && body.position! >= 0)
      return this.service.deplacerStructure(u, id, null, body.position);
    if (body?.sens !== 'haut' && body?.sens !== 'bas')
      throw new BadRequestException('Sens attendu : haut ou bas');
    return this.service.deplacerStructure(u, id, body.sens);
  }

  @Roles('DG')
  @Delete('structures/:id')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.supprimerStructure(u, id);
  }

  /* --------------------------- Circuits des prestations --------------------------- */

  @Get('prestations')
  prestations(@Query('actifs') actifs?: string) {
    return this.service.typesPourReglage(actifs === '1');
  }

  @Roles('DG')
  @Put('prestations/:code')
  modifierType(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('code') code: string,
    @Body() dto: TypeDto,
  ) {
    return this.service.modifierType(u, code, dto);
  }

  /* ---------------------------- Travail de chacun ---------------------------- */

  @Get('circuit/a-traiter')
  aTraiter(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('onglet') onglet?: string,
    @Query('recherche') recherche?: string,
    @Query('type') type?: string,
    @Query('etape') etape?: string,
    @Query('retard') retard?: string,
    @Query('page') page?: string,
    @Query('taille') taille?: string,
  ) {
    return this.service.aTraiter(u, {
      onglet: onglet === 'aSuivre' ? 'aSuivre' : 'aTraiter',
      recherche: recherche?.slice(0, 100),
      type: type?.slice(0, 80) || undefined,
      etape: etape?.slice(0, 120) || undefined,
      retard: retard === '1',
      page: entier(page),
      taille: entier(taille),
    });
  }

  /** Tableau de bord des comptes du circuit (DDEPPSA, cabinet, secrétariat…). */
  @Get('circuit/tableau')
  tableau(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.tableau(u);
  }

  @Get('circuit/compteur')
  compteur(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.compteur(u);
  }

  @Get('circuit/alertes')
  alertes(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('avant') avant?: string,
    @Query('du') du?: string,
    @Query('au') au?: string,
  ) {
    return this.service.mesAlertes(u, entier(avant), { du, au });
  }

  /** Alertes lues : celles de la liste `ids`, ou toutes (`tout: true`). */
  @Post('circuit/alertes/lues')
  @HttpCode(200)
  lues(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { ids?: unknown; tout?: unknown },
  ) {
    const tout = body?.tout === true;
    if (!tout && !Array.isArray(body?.ids))
      throw new BadRequestException('Liste attendue.');
    const ids = tout
      ? []
      : (body.ids as unknown[])
          .filter((x): x is number => Number.isInteger(x))
          .slice(0, 500);
    return this.service.marquerLues(u, ids, tout);
  }

  /* --------------------------- Circuit d'une demande --------------------------- */

  @Get('mutations/:id/circuit')
  async circuit(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
  ) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d) throw new NotFoundException('Demande introuvable');
    const mes = await this.service.structuresDe(u);
    // Même règle que la fiche de la demande (audit du 03/12/2026) : une école, une inspection ou
    // une DDEPPSA ne lit que le circuit des demandes qui passent par elle (avis, instructions).
    if (
      ['STRUCTURE', 'DDEPPSA'].includes(u.role) &&
      !d.circuit?.some((e) => !!e.structureId && mes.includes(e.structureId))
    )
      throw new ForbiddenException(
        'Cette demande ne passe pas par votre structure.',
      );
    const enCours = d.etapeCourante !== null && !!d.circuit;
    return {
      circuit: d.circuit ?? [],
      etapeCourante: d.etapeCourante,
      decideur: d.decideur,
      decision: d.decision,
      decisionMotivation: d.decisionMotivation,
      decisionPar: d.decisionPar,
      decisionLe: d.decisionLe,
      canal: d.canal,
      peutAgir: await this.service.peutAgir(u, d),
      peutRecopier: await this.service.peutRecopier(u, d),
      peutSauter:
        enCours &&
        ['DG', 'ADMIN'].includes(u.role) &&
        d.etapeCourante! < d.circuit!.length - 1,
      peutInstruire:
        enCours &&
        (['DG', 'ADMIN'].includes(u.role) ||
          d.circuit!.some(
            (e, i) =>
              i > d.etapeCourante! &&
              !!e.structureId &&
              mes.includes(e.structureId),
          )),
      responsables: await this.service.responsables(d),
      instructions: await this.service.instructionsDe(id),
    };
  }

  @Post('mutations/:id/circuit/agir')
  agir(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: AgirDto,
  ) {
    return this.service.agir(u, id, dto);
  }

  /** Compléter le circuit des demandes cochées dans la liste (favorable ou défavorable). */
  @Roles('DG')
  @Post('mutations/circuit/serie')
  completerEnSerie(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    corps: {
      ids: string[];
      sens: 'FAVORABLE' | 'DEFAVORABLE';
      motivation: string;
      jusquaDecision?: boolean;
    },
  ) {
    return this.service.completerEnSerie(u, {
      ids: Array.isArray(corps?.ids) ? corps.ids.map(String) : [],
      sens: corps?.sens,
      motivation: corps?.motivation ?? '',
      jusquaDecision: corps?.jusquaDecision !== false,
    });
  }

  @Roles('DG')
  @Post('mutations/:id/circuit/franchir')
  franchir(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body('motif') motif: string,
  ) {
    return this.service.sauter(u, id, motif);
  }

  @Post('mutations/:id/circuit/instruction')
  instruction(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: InstructionDto,
  ) {
    return this.service.instruire(u, id, dto.texte, dto.echeance ?? null);
  }
}
