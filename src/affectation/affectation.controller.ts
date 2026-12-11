import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  Roles,
  ROLES_CONTROLE,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { JournalService } from '../core/core.service';
import { AffectationService } from './affectation.service';
import { ControleAffectationsService } from './controle.service';
import { StatistiquesService } from './statistiques.service';
import { ImportBaseService } from './import.service';
import { LotsReceptionService } from './lots-reception.service';
import { AffectationsPersonnelService } from '../recensement/affectations-personnel.service';
import { DoublonsService } from './doublons.service';
import { OubliesService } from './oublies.service';
import type { Response } from 'express';
import { listeExcel, listeWord } from './export-liste';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class LotDto {
  @IsOptional() @Matches(DATE) dateSignatureArretes?: string | null;
  @IsOptional() @Matches(DATE) dateSignatureDecrets?: string | null;
  @IsOptional() @Matches(DATE) dateReception?: string | null;
  @IsOptional() @IsString() observation?: string | null;
  /** Lot déjà traité : plus proposé à l'affectation. */
  @IsOptional() @IsBoolean() archive?: boolean;
}

class AgentDto {
  /* Informations de la fiche, modifiables dans la Base des recrutés (DG, 31/10/2026) */
  @IsOptional() @IsString() @MaxLength(200) nomComplet?: string;
  @IsOptional() @IsString() @MaxLength(120) lieuNaissance?: string | null;
  @IsOptional() @IsString() @MaxLength(200) specialite?: string | null;
  @IsOptional() @IsString() @MaxLength(200) qualification?: string | null;
  @IsOptional() @IsString() @MaxLength(40) cycleBrut?: string | null;
  @IsOptional() @IsString() @MaxLength(80) statut?: string | null;
  @IsOptional() @IsString() @MaxLength(80) source?: string | null;
  @IsOptional() @IsString() @MaxLength(500) observation?: string | null;
  @IsOptional() @Matches(DATE) dateNaissance?: string;
  @IsOptional() @IsInt() departementId?: number;
  @IsOptional() @IsString() diplomeCode?: string;
  @IsOptional() @IsString() @MaxLength(40) numeroTexte?: string;
  @IsOptional() @IsIn(['ARRETE', 'DECRET']) typeTexte?: 'ARRETE' | 'DECRET';
  @IsOptional() @Matches(DATE) dateSignatureTexte?: string | null;
  @IsOptional() @IsBoolean() contractuelForce?: boolean | null;
  /** Anomalies déclarées vérifiées (elles disparaissent de la fiche). */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  anomaliesVerifiees?: string[];
  /** Cycle différent du diplôme : avertissement masqué, cycle du fichier gardé. */
  @IsOptional() @IsBoolean() masquerCycle?: boolean;
  /** Grade à la demande (un des autres grades du diplôme) ; null : grade par défaut. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  gradeCode?: string | null;
}

/** Personne ajoutée à la main dans la base des recrutés (mêmes colonnes que le fichier). */
class FicheManuelleDto {
  @IsIn(['MEPPSA', 'AUTRES']) groupe: 'MEPPSA' | 'AUTRES';
  @IsString() @MaxLength(200) nomComplet: string;
  @Matches(DATE) dateNaissance: string;
  @IsOptional() @IsString() @MaxLength(120) lieuNaissance?: string | null;
  @IsString() @MaxLength(40) diplomeCode: string;
  @IsOptional() @IsString() @MaxLength(80) departement?: string | null;
  @IsOptional() @IsString() @MaxLength(80) source?: string | null;
  @IsOptional() @IsString() @MaxLength(40) cycle?: string | null;
  @IsOptional() @IsString() @MaxLength(200) specialite?: string | null;
  @IsOptional() @IsString() @MaxLength(200) qualification?: string | null;
  @IsOptional() @IsString() @MaxLength(80) statut?: string | null;
  @IsOptional() @IsIn(['ARRETE', 'DECRET']) typeTexte?: 'ARRETE' | 'DECRET';
  @IsOptional() @IsString() @MaxLength(40) numeroTexte?: string | null;
  @IsOptional() @IsString() @MaxLength(10) lot?: string | null;
  @IsOptional() @Matches(DATE) dateSignatureTexte?: string | null;
  @IsOptional() @IsInt() quota?: number | null;
  @IsOptional() @IsInt() numeroOrdre?: number | null;
  @IsOptional() @IsString() @MaxLength(500) observation?: string | null;
  /** Grade à la demande (autre grade du diplôme, ou grade d'une personne sans diplôme). */
  @IsOptional() @IsString() gradeCode?: string | null;
  /** Doute tranché : la fiche existante qui est la même personne. */
  @IsOptional() @IsString() meme?: string | null;
  /** Doute tranché : ce n'est pas la même personne, une nouvelle fiche est créée. */
  @IsOptional() @IsBoolean() autrePersonne?: boolean;
}

/** Décision sur une personne de la liste des oubliés. */
class DecisionOubliDto {
  @IsIn(['DEJA_AFFECTE', 'PAS_AFFECTE']) etat: 'DEJA_AFFECTE' | 'PAS_AFFECTE';
  /** Déjà affecté : la note où elle figure (« note n° 270 du 08/04/2026 »). */
  @IsOptional() @IsString() @MaxLength(200) precision?: string;
}

/** Personnes sans lot rangées dans le lot choisi (« Arrêtés — lot VIII »). */
class RangerLotDto {
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) ids: string[];
  @IsIn(['ARRETE', 'DECRET']) famille: 'ARRETE' | 'DECRET';
  @IsInt() numero: number;
}

class FichesDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ids?: string[];
}

class AffectationDto {
  @IsOptional() @IsString() @MaxLength(200) specialite?: string | null;
  @IsOptional() @IsString() @MaxLength(200) structure?: string | null;
  @IsOptional() @IsString() @MaxLength(200) etablissement?: string | null;
  @IsOptional() @IsString() @MaxLength(100) obs?: string | null;
}

class RecommandationDto {
  @IsOptional() @IsString() typeNote?: string | null;
  @IsOptional() @IsInt() departementId?: number | null;
  @IsOptional() @IsString() structure?: string | null;
  @IsOptional() @IsString() etablissement?: string | null;
  @IsString() @MaxLength(300) origine: string;
  @IsOptional() @IsString() @MaxLength(1000) motif?: string | null;
}

class ChangerDepartementDto {
  @IsOptional() @IsInt() departementId?: number | null;
  @IsOptional() @IsString() @MaxLength(40) typeNote?: string | null;
  @IsOptional() @IsString() @MaxLength(300) etablissement?: string | null;
  @IsOptional() @IsString() @MaxLength(300) structure?: string | null;
  @IsString() @MaxLength(2000) motif: string;
  /** Grade choisi quand la personne passe au personnel administratif (parmi ceux de son diplôme). */
  @IsOptional() @IsString() @MaxLength(40) gradeCode?: string | null;
}

class MotifDto {
  @IsString() motif: string;
}

const optInt = (v?: string) => (v ? Number(v) : undefined);
/** « 3,4 » -> [3, 4] */
const listeInt = (v?: string) =>
  v
    ? v
        .split(',')
        .map(Number)
        .filter((n) => Number.isInteger(n))
    : undefined;
const GROUPES = ['MEPPSA', 'AUTRES_AVEC', 'AUTRES_SANS'];
const listeGroupes = (v?: string) =>
  v ? v.split(',').filter((g) => GROUPES.includes(g)) : undefined;

class DoublonDto {
  @IsString() autreId: string;
  @IsIn(['SUPPRIMER', 'DIFFERENTES']) decision: 'SUPPRIMER' | 'DIFFERENTES';
}

class DeportDto {
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) ids: string[];
  /** Doublons possibles tranchés : n° de fiche du personnel, ou « NOUVELLE ». */
  @IsOptional() @IsObject() choix?: Record<string, number | 'NOUVELLE'>;
}

@Controller()
export class AffectationController {
  constructor(
    private readonly service: AffectationService,
    private readonly importation: ImportBaseService,
    private readonly lotsReception: LotsReceptionService,
    private readonly journal: JournalService,
    private readonly oublis: OubliesService,
    private readonly controle: ControleAffectationsService,
    private readonly statsSuivi: StatistiquesService,
    private readonly personnel: AffectationsPersonnelService,
    private readonly doublons: DoublonsService,
  ) {}

  /* --------------------- Doublons probables, spécialités --------------------- */

  /** La fiche et celles qui lui ressemblent, pour les comparer. */
  @Roles(...ROLES_TRAITEMENT)
  /** Une fiche, pour la corriger (« Modifier » dans la liste des oubliés). */
  @Get('agents/:id/fiche')
  async ficheAgent(@Param('id') id: string) {
    const a = await this.service.ficheAgent(id);
    if (!a) throw new NotFoundException('Fiche introuvable');
    return a;
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('agents/:id/doublons')
  candidatsDoublon(@Param('id') id: string) {
    return this.doublons.candidats(id);
  }

  /** Supprimer définitivement la fiche `:id` (gardée : autreId), ou deux personnes différentes. */
  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/:id/doublon')
  trancherDoublon(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: DoublonDto,
  ) {
    if (
      dto.decision === 'SUPPRIMER' &&
      u.role !== 'ADMIN' &&
      !ROLES_CONTROLE.includes(u.role)
    )
      throw new ForbiddenException(
        'Supprimer une fiche est réservé au chef de service, au directeur, au bureau d’études et au DG.',
      );
    return this.doublons.trancher(u, id, dto.autreId, dto.decision);
  }

  /** Primaire et préscolaire : la spécialité est le cycle. */
  @Roles(...ROLES_TRAITEMENT)
  @Post('affectations/specialites')
  completerSpecialites(@Utilisateur() u: UtilisateurConnecte) {
    return this.doublons.completerSpecialites(u);
  }

  /* ------------- Déport des affectés dans la base du personnel ------------- */

  /** Affectés (note signée) pas encore déportés : fiche créée, mise à jour, doublon possible. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('deport/apercu')
  apercuDeport(@Query('lots') lots?: string) {
    return this.personnel.apercuDeport(listeInt(lots) ?? []);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('deport')
  deporter(@Utilisateur() u: UtilisateurConnecte, @Body() dto: DeportDto) {
    return this.personnel.deporter(u, dto.ids, dto.choix ?? {});
  }

  /* ------------- Statistiques de suivi et contrôle des affectations ------------- */

  @Roles(...ROLES_TRAITEMENT)
  @Get('statistiques/recrutement')
  statistiquesRecrutement() {
    return this.statsSuivi.recrutement();
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('controle-affectations')
  resumeControle() {
    return this.controle.resume();
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('controle-affectations/doubles')
  doublesAffectations() {
    return this.controle.doubles();
  }

  /** Lecture du fichier de contrôle, sans rien enregistrer (rapport à confirmer). */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('controle-affectations/analyse')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  analyserControle(@UploadedFile() fichier?: Express.Multer.File) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException(
        'Choisissez le fichier Excel (.xlsx) du contrôle des affectations',
      );
    return this.controle.analyser(fichier.buffer);
  }

  @Roles('CHEF_SERVICE', 'DG')
  @Post('controle-affectations/import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  importerControle(
    @Utilisateur() u: UtilisateurConnecte,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException(
        'Choisissez le fichier Excel (.xlsx) du contrôle des affectations',
      );
    return this.controle.importer(u, fichier.buffer, fichier.originalname);
  }

  /** Seule entrée sans le circuit (saisie → contrôle → validation → envoi) : réservée. */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('import/base')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  async importerBase(
    @Utilisateur() u: UtilisateurConnecte,
    @UploadedFile() fichier?: Express.Multer.File,
    @Body('groupe') groupe?: string,
    @Body('feuilles') feuilles?: string,
    @Body('memes') memes?: string,
  ) {
    if (!fichier) throw new BadRequestException('Fichier Excel manquant');
    if (!/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException('Seuls les fichiers .xlsx sont acceptés');
    if (groupe && !['MEPPSA', 'AUTRES'].includes(groupe))
      throw new BadRequestException('Bloc inconnu (MEPPSA ou AUTRES)');
    const rapport = await this.importation.importer(fichier.buffer, {
      groupe: groupe as 'MEPPSA' | 'AUTRES' | undefined,
      feuilles: feuilles ? (JSON.parse(feuilles) as string[]) : undefined,
      // Doutes cochés « même personne » à l'aperçu : « feuille|ligne » → fiche
      memes: memes ? (JSON.parse(memes) as Record<string, string>) : undefined,
    });
    await this.journal.log(u, 'IMPORT_BASE_RECRUTEMENT', 'agent', null, {
      fichier: fichier.originalname,
      ...rapport,
    });
    return rapport;
  }

  /** Personnes sans lot de publication : elles n'entrent dans aucune note. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('recrutes/sans-lot')
  sansLot() {
    return this.importation.sansLot();
  }

  /** À la demande : les personnes cochées sont rangées dans le lot choisi. */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('recrutes/sans-lot/ranger')
  async rangerDansLot(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: RangerLotDto,
  ) {
    const r = await this.importation.rangerDansLot(
      dto.ids,
      dto.famille,
      dto.numero,
    );
    await this.journal.log(u, 'RANGEMENT_SANS_LOT', 'agent', null, {
      ...r,
      personnes: dto.ids.length,
    });
    return r;
  }

  /** Liste des oubliés : personnes ajoutées à la main, contrôlées avant d'entrer dans une note. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('recrutes/oublies')
  oublies() {
    return this.oublis.liste();
  }

  @Roles(...ROLES_CONTROLE)
  @Post('recrutes/oublies/:id/decision')
  deciderOubli(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: DecisionOubliDto,
  ) {
    return this.oublis.decider(u, id, dto.etat, dto.precision);
  }

  @Roles(...ROLES_CONTROLE)
  @Delete('recrutes/oublies/:id')
  supprimerOubli(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
  ) {
    return this.oublis.supprimer(u, id);
  }

  /** Ajout manuel : ce que le système fera de la personne, avant de l'enregistrer. */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('recrutes/manuel/verifier')
  verifierManuelle(@Body() dto: FicheManuelleDto) {
    const { groupe, ...fiche } = dto;
    return this.importation.verifierManuelle(fiche, groupe);
  }

  /** Ajout manuel d'une personne, sans fichier Excel : mêmes contrôles qu'une ligne du fichier. */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('recrutes/manuel')
  async ajouterManuelle(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: FicheManuelleDto,
  ) {
    const { groupe, meme, autrePersonne, ...fiche } = dto;
    const r = await this.importation.ajouterManuelle(
      fiche,
      groupe,
      { meme, autrePersonne },
      u.nom,
    );
    await this.journal.log(u, 'AJOUT_MANUEL_RECRUTE', 'agent', r.id, {
      groupe,
      cree: r.cree,
      meme: meme ?? null,
      lot: r.lot,
    });
    return r;
  }

  /** Feuilles du classeur, leurs lignes et leurs lots, avant l'import (aucun nom). */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('import/base/apercu')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  apercuBase(
    @UploadedFile() fichier?: Express.Multer.File,
    @Body('groupe') groupe?: string,
  ) {
    if (!fichier) throw new BadRequestException('Fichier Excel manquant');
    if (!/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException('Seuls les fichiers .xlsx sont acceptés');
    return this.importation.apercu(
      fichier.buffer,
      groupe === 'MEPPSA' || groupe === 'AUTRES' ? groupe : undefined,
    );
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('lots')
  lots() {
    return this.service.listeLots();
  }

  @Roles(...ROLES_TRAITEMENT)
  @Patch('lots/:id')
  modifierLot(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LotDto,
  ) {
    return this.service.modifierLot(u, id, dto);
  }

  /**
   * Range une fois les anciens lots selon la règle : paquet (date de réception), puis un
   * lot par quota et par type de texte. `essai=1` : rapport sans rien changer.
   */
  @Roles('DG')
  @Post('lots/reorganiser')
  reorganiser(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('essai') essai?: string,
  ) {
    return this.lotsReception.reorganiser(u, essai === '1');
  }

  /** Plusieurs lots et groupes de quota à la fois : « ?lots=3,4&groupes=MEPPSA,AUTRES_AVEC ». */
  @Roles(...ROLES_TRAITEMENT)
  @Get('lots/selection/resume')
  resumeSelection(
    @Query('lots') lots?: string,
    @Query('groupes') groupes?: string,
  ) {
    return this.service.resumeSelection(
      listeInt(lots) ?? [],
      listeGroupes(groupes) ?? [],
    );
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('lots/:numero/resume')
  resume(@Param('numero', ParseIntPipe) numero: number) {
    return this.service.resumeLot(numero);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('agents')
  agents(
    @Query('recherche') recherche?: string,
    @Query('lot') lot?: string,
    @Query('texte') texte?: 'recu' | 'attente',
    @Query('feuille') feuille?: string,
    @Query('anomalies') anomalies?: string,
    @Query('page') page?: string,
    @Query('taille') taille?: string,
  ) {
    return this.service.listeAgents({
      recherche,
      lot: optInt(lot),
      texte,
      feuille,
      anomalies: anomalies === '1',
      page: optInt(page),
      taille: optInt(taille),
    });
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('agents/anomalies')
  anomalies() {
    return this.service.resumeAnomalies();
  }

  /** Cycle du fichier différent de celui du diplôme : fiches avec l'avertissement, et masquées. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('agents/anomalies/cycle')
  cyclesDifferents() {
    return this.service.cyclesDifferents();
  }

  /** La règle du diplôme s'applique (à toutes, ou aux fiches cochées). */
  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/anomalies/cycle')
  appliquerCycle(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: FichesDto,
  ) {
    return this.service.appliquerReglesCycle(u, dto?.ids);
  }

  /** « J'ai vérifié » : l'avertissement des fiches cochées est masqué, leur cycle gardé. */
  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/anomalies/cycle/masquer')
  masquerCycles(@Utilisateur() u: UtilisateurConnecte, @Body() dto: FichesDto) {
    return this.service.masquerCycles(u, dto.ids ?? []);
  }

  /** Fait réapparaître l'avertissement des fiches cochées. */
  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/anomalies/cycle/reafficher')
  reafficherCycles(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: FichesDto,
  ) {
    return this.service.reafficherCycles(u, dto.ids ?? []);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('agents/statistiques')
  statistiques() {
    return this.service.statistiquesAgents();
  }

  @Roles(...ROLES_TRAITEMENT)
  @Patch('agents/:id')
  modifierAgent(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: AgentDto,
  ) {
    return this.service.modifierAgent(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('affectations')
  affectations(
    @Query('lot') lot?: string,
    @Query('typeNote') typeNote?: string,
    @Query('departementId') departementId?: string,
    @Query('statut') statut?: string,
    @Query('recherche') recherche?: string,
    @Query('probleme') probleme?: 'bloquant' | 'avertissement',
    @Query('lots') lots?: string,
    @Query('groupes') groupes?: string,
    @Query('cycle') cycle?: string,
  ) {
    return this.service.listeAffectations({
      lot: optInt(lot),
      lots: listeInt(lots),
      groupes: listeGroupes(groupes),
      typeNote,
      // « SANS » : les personnes encore sans département (DG, 01/11/2026)
      departementId:
        departementId === 'SANS' ? undefined : optInt(departementId),
      sansDepartement: departementId === 'SANS',
      cycle: cycle || undefined,
      statut,
      recherche,
      probleme,
    });
  }

  /** La même liste, filtrée, en Excel ou en Word (DG, 01/11/2026). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('affectations/export')
  async exporter(
    @Res() res: Response,
    @Query('format') format: string,
    @Query('titre') titre?: string,
    @Query('typeNote') typeNote?: string,
    @Query('departementId') departementId?: string,
    @Query('statut') statut?: string,
    @Query('lots') lots?: string,
    @Query('groupes') groupes?: string,
    @Query('cycle') cycle?: string,
  ) {
    if (format !== 'xlsx' && format !== 'docx')
      throw new BadRequestException('Format : xlsx ou docx');
    const personnes = await this.service.listeAffectations({
      lots: listeInt(lots),
      groupes: listeGroupes(groupes),
      typeNote,
      departementId:
        departementId === 'SANS' ? undefined : optInt(departementId),
      sansDepartement: departementId === 'SANS',
      cycle: cycle || undefined,
      statut,
    });
    const t =
      (titre ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) ||
      'Liste des personnes à affecter';
    const contenu =
      format === 'xlsx'
        ? await listeExcel(personnes, t)
        : await listeWord(personnes, t);
    const nom = `${t.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)}.${format}`;
    res.setHeader(
      'Content-Type',
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Patch('affectations/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: AffectationDto,
  ) {
    return this.service.modifier(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('affectations/:id/exclure')
  exclure(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: MotifDto,
  ) {
    return this.service.exclure(u, id, dto.motif);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('affectations/:id/changer-departement')
  changerDepartement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: ChangerDepartementDto,
  ) {
    return this.service.changerDepartement(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('affectations/:id/reintegrer')
  reintegrer(@Utilisateur() u: UtilisateurConnecte, @Param('id') id: string) {
    return this.service.reintegrer(u, id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('affectations/:id/recommandations')
  recommander(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: RecommandationDto,
  ) {
    return this.service.proposerRecommandation(u, id, dto);
  }
}
