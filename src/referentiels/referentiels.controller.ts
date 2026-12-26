import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  Public,
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { ReferentielsService } from './referentiels.service';

class ValeurDto {
  @IsString() type: string;
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsString() @MaxLength(250) libelle: string;
  @IsOptional() @IsString() @MaxLength(80) parent?: string | null;
  @IsOptional() @IsInt() departementId?: number | null;
  @IsOptional() @IsObject() donnees?: Record<string, unknown>;
  @IsOptional() @IsBoolean() actif?: boolean;
  @IsOptional() @IsInt() ordre?: number;
}

/** Le quota horaire d'un niveau, en un seul envoi (une ligne par matière du cycle). */
class QuotaHoraireDto {
  @IsString() @MaxLength(80) cycle: string;
  @IsString() @MaxLength(60) niveau: string;
  /** Alphabétisation, rescolarisation : le texte donne les heures de tout le niveau (26/12/2026). */
  @IsOptional() @IsNumber() masseHoraire?: number | null;
  @IsOptional() @IsString() @MaxLength(120) horaire?: string | null;
  @IsArray()
  @ArrayMaxSize(200)
  lignes: {
    matiere: string;
    enseignee?: boolean;
    heures?: number | null;
    coefficient?: number | null;
  }[];
}

/** Référentiels : listes de choix (avec recherche) et leur gestion dans l'Administration. */
@Controller('referentiels')
export class ReferentielsController {
  constructor(private readonly service: ReferentielsService) {}

  /** Valeurs proposées dans un champ « à choisir » (aussi pour le portail des agents). */
  @Public()
  @Get('options')
  options(
    @Query('liste') liste: string,
    @Query('q') q?: string,
    @Query('departement') departement?: string,
    @Query('limite') limite?: string,
  ) {
    return this.service.options(
      String(liste ?? '').toUpperCase(),
      q,
      Number(departement) || undefined,
      Number(limite) || 30,
    );
  }

  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('resume')
  resume() {
    return this.service.resume();
  }

  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('valeurs')
  liste(
    @Query('type') type: string,
    @Query('q') q?: string,
    @Query('parent') parent?: string,
  ) {
    return this.service.liste(type, q, parent || undefined);
  }

  @Roles('DG')
  @Post('valeurs')
  ajouter(@Utilisateur() u: UtilisateurConnecte, @Body() dto: ValeurDto) {
    return this.service.enregistrer(u, null, dto);
  }

  @Roles('DG')
  @Put('valeurs/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ValeurDto,
  ) {
    return this.service.enregistrer(u, id, dto);
  }

  @Roles('DG')
  @Delete('valeurs/:id')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Query('remplacerPar') remplacerPar?: string,
  ) {
    return this.service.supprimer(u, id, Number(remplacerPar) || undefined);
  }

  /** Ce qui dépend d'un niveau (classes, quota horaire) : dit avant de le supprimer. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('niveaux/:id/usage')
  usageNiveau(@Param('id', ParseIntPipe) id: number) {
    return this.service.usageNiveau(id);
  }

  /** Quota horaire d'un cycle : ses niveaux et, pour le niveau choisi, chaque matière. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('quota-horaire')
  quotaHoraire(
    @Query('cycle') cycle: string,
    @Query('niveau') niveau?: string,
  ) {
    return this.service.quotaHoraire(String(cycle ?? ''), niveau || undefined);
  }

  @Roles('DG')
  @Put('quota-horaire')
  enregistrerQuotaHoraire(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: QuotaHoraireDto,
  ) {
    return this.service.enregistrerQuotaHoraire(u, dto);
  }

  /** Reprise (ou complément) des référentiels de l'ancien système : n'écrase rien. */
  @Roles('DG')
  @Post('import-ancien')
  importer(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.importerAncien(u);
  }
}
