import { criteresDe } from './criteres-agents';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { excelListe, wordListe } from '../common/export-liste';
import { StockageService } from '../common/stockage';
import { JournalService } from '../core/core.service';
import { CarriereService, type EvenementDto } from './carriere.service';
import { ControleEffectifsService } from './controle-effectifs.service';
import {
  RetardsEchelonsService,
  type FiltresRetards,
} from './retards-echelons.service';
import { configDefaut, LIBELLES_TYPES } from './configuration';
import { ExcelRecensementService } from './excel-recensement.service';
import { rubriquesTerrain } from './rubriques-terrain';
import { RetraitsService } from './retraits.service';
import {
  RecensementService,
  type ChangementStatutDto,
  type FicheDto,
  type FiltresAgents,
} from './recensement.service';

/** Agents de la DGRHAS, DDEPPSA (leur département), comptes d'établissement ou d'inspection (leurs agents). */
const ROLES_RECENSEMENT = [
  ...ROLES_TRAITEMENT,
  'DDEPPSA',
  'STRUCTURE',
] as const;
const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function envoyer(res: Response, nom: string, contenu: Buffer) {
  res.setHeader('Content-Type', XLSX);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${nom.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
  );
  res.send(contenu);
}

function classeur(fichier?: Express.Multer.File) {
  if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
    throw new BadRequestException('Choisissez un fichier Excel (.xlsx).');
  return fichier.buffer;
}

const nombre = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
/** « 1,7 » : plusieurs départements (liste ouverte depuis l'assistant du DG). */
const nombres = (v?: string) =>
  v && /^\d+(,\d+){1,7}$/.test(v) ? v.split(',').map(Number) : undefined;
function filtres(q: Record<string, string | undefined>): FiltresAgents {
  return {
    recherche: q.recherche,
    statut: q.statut || undefined,
    departement: nombre(q.departement),
    departements: nombres(q.departement),
    structures:
      q.structures === 'CENTRALE' || q.structures === 'DEPARTEMENTALE'
        ? q.structures
        : undefined,
    structure: nombre(q.structure),
    complet: q.complet === 'oui' || q.complet === 'non' ? q.complet : undefined,
    manque: q.manque || undefined,
    controle: q.controle || undefined,
    anomalies: q.anomalies === '1' || undefined,
    ajout: q.ajout || undefined,
    campagne: nombre(q.campagne),
    effectif: q.effectif?.slice(0, 40) || undefined,
    rattachement: q.rattachement?.slice(0, 40) || undefined,
    bourse: q.bourse?.slice(0, 20) || undefined,
    ...criteresDe(q),
    page: nombre(q.page),
  };
}

/** Recensement du personnel : fiches de renseignements, pièces, import et export Excel, contrôles. */
@Roles(...ROLES_RECENSEMENT)
@Controller('recensement')
export class RecensementController {
  constructor(
    private readonly rec: RecensementService,
    private readonly excel: ExcelRecensementService,
    private readonly stockage: StockageService,
    private readonly journal: JournalService,
    private readonly carriere: CarriereService,
    private readonly effectifs: ControleEffectifsService,
    private readonly retards: RetardsEchelonsService,
    private readonly retraits: RetraitsService,
  ) {}

  /* ------------------------------ Configuration ------------------------------ */

  @Get('configuration')
  async configuration() {
    return {
      configuration: this.rec.config.get(),
      defaut: configDefaut(),
      types: LIBELLES_TYPES,
      // Dans la fiche, le cycle du diplôme suit le diplôme choisi (28/12/2026)
      cyclesDiplomes: await this.rec.cyclesDesDiplomes(),
    };
  }

  /**
   * Rubriques demandées sur le terrain, à imprimer pour les agents (DG, 21/12/2026) : en Word, en
   * Excel, ou les lignes de la page imprimable (PDF). Le choix enregistré, celui des téléphones.
   */
  @Get('configuration/terrain/:format')
  async exporterRubriquesTerrain(
    @Param('format') format: string,
    @Res() res: Response,
  ) {
    const r = rubriquesTerrain(this.rec.config.get());
    if (format === 'json')
      return res.json({ lignes: r.lignes, sousTitre: r.sousTitre, fin: r.fin });
    if (format !== 'excel' && format !== 'word')
      throw new BadRequestException('Format inconnu');
    const le = new Date().toLocaleDateString('fr-FR').replaceAll('/', '-');
    const nom = `Rubriques recensées sur le terrain ${le}`;
    if (format === 'excel')
      return envoyer(res, `${nom}.xlsx`, await excelListe(r.liste));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`${nom}.docx`)}`,
    );
    res.send(await wordListe(r.liste));
  }

  /** Rubriques demandées sur le terrain (18/12/2026) : rien d'autre ne change, rien à recalculer. */
  @Roles('DG')
  @Put('configuration/terrain')
  async enregistrerRubriquesTerrain(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { retirees?: unknown },
  ) {
    const c = await this.rec.config.enregistrerTerrain(corps?.retirees);
    const retirees = c.champs
      .filter((x) => x.terrain === false)
      .map((x) => x.code);
    await this.journal.log(
      u,
      'RECENSEMENT_RUBRIQUES_TERRAIN',
      'parametre',
      'RECENSEMENT_CONFIG',
      { retirees },
    );
    return c;
  }

  @Roles('DG')
  @Put('configuration')
  async enregistrerConfiguration(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: unknown,
  ) {
    const c = await this.rec.config.enregistrer(corps);
    // Ce qui manque à chaque fiche dépend de la configuration : tout est recalculé
    await this.rec.reevaluer();
    await this.journal.log(
      u,
      'RECENSEMENT_CONFIGURATION',
      'parametre',
      'RECENSEMENT_CONFIG',
      {
        rubriques: c.champs.length,
        pieces: c.pieces.length,
      },
    );
    return c;
  }

  /* ------------------------------ Agents ------------------------------ */

  @Get('structures')
  structures(@Utilisateur() u: UtilisateurConnecte) {
    return this.rec.structuresPermises(u);
  }

  @Get('agents')
  liste(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.rec.liste(u, filtres(q));
  }

  /** Recherche rapide par le nom, le matricule ou le n° de fiche (tableau de bord). */
  @Get('agents/recherche')
  rechercheRapide(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('q') q?: string,
  ) {
    return this.rec.rechercheRapide(u, String(q ?? ''));
  }

  /**
   * « Même personne probable » traitée en série (01/12/2026) : les paires sûrement la même personne
   * (nom écrit pareil, fusion d'un clic) et les autres, à décider une à une (indices à côté).
   */
  @Roles(...ROLES_TRAITEMENT)
  @Get('agents/memes-personnes')
  memesPersonnesEnSerie(@Utilisateur() u: UtilisateurConnecte) {
    return this.rec.memesPersonnesEnSerie(u);
  }

  /** Fusionner, d'un coup, les paires qui sont sûrement la même personne (DG, en arrière-plan). */
  @Roles('DG')
  @Post('agents/memes-personnes/fusionner')
  @HttpCode(200)
  fusionnerEnSerie(@Utilisateur() u: UtilisateurConnecte) {
    // (la page suit l'avancement par « recensement/retraits/operation »)
    return this.retraits.lancer('MEMES_PERSONNES', () =>
      this.rec.fusionnerEnSerie(u),
    );
  }

  /** Bottin imprimable : toute la liste filtrée, par ordre alphabétique. */
  @Get('bottin')
  bottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.rec.bottin(u, filtres(q));
  }

  /** Les problèmes d'une fiche, avec les fiches liées (même matricule, même personne…). */
  @Get('agents/:id/anomalies')
  anomaliesAgent(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rec.anomaliesAgent(u, id);
  }

  @Get('agents/:id')
  fiche(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rec.fiche(u, id);
  }

  @Post('agents')
  creer(@Utilisateur() u: UtilisateurConnecte, @Body() dto: FicheDto) {
    return this.rec.creer(u, dto);
  }

  @Put('agents/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FicheDto,
  ) {
    return this.rec.modifier(u, id, dto);
  }

  @Delete('agents/:id')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rec.supprimer(u, id);
  }

  /** Avant de le mettre dans une autre structure, ou de l'y nommer : les postes de chef qu'il laisserait. */
  @Get('agents/:id/postes-quittes')
  postesQuittes(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Query('vers', ParseIntPipe) vers: number,
  ) {
    return this.rec.postesQuittes(u, id, vers);
  }

  /** Statut proposé à l'intégration (âge à la date du texte, catégorie du diplôme). */
  @Get('agents/:id/statut-prevu')
  statutPrevu(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Query('date') date?: string,
  ) {
    return this.rec.statutPrevu(u, id, date);
  }

  /** Changement de statut de la même personne (intégration…). */
  @Post('agents/:id/statut')
  changerStatut(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangementStatutDto,
  ) {
    return this.rec.changerStatut(u, id, dto);
  }

  /** Modifications faites au recensement qui attendent le contrôle (ancienne et nouvelle valeur). */
  @Get('modifications')
  modifications(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne') campagne?: string,
    @Query('recherche') recherche?: string,
  ) {
    return this.rec.modificationsAControler(u, nombre(campagne), recherche);
  }

  /** Bureau du contrôle : valider ou rejeter une ou plusieurs modifications à la fois. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post('modifications/controle')
  controlerModifications(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    corps: {
      ids: number[];
      decision: string;
      note?: string;
      /** Rubriques laissées de côté à la validation : { idModification: [codes] }. */
      retirer?: Record<string, string[]>;
    },
  ) {
    return this.rec.controlerModifications(
      u,
      (corps.ids ?? []).map(Number).filter(Number.isInteger),
      corps.decision,
      corps.note,
      corps.retirer && typeof corps.retirer === 'object'
        ? corps.retirer
        : undefined,
    );
  }

  /** Bureau du contrôle : avis sur un agent ajouté au recensement, avant la décision du DG. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES')
  @Post('agents/:id/controle')
  controlerContentieux(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() corps: { avis: string; note?: string },
  ) {
    return this.rec.controlerContentieux(u, id, corps.avis, corps.note);
  }

  @Roles('DG')
  @Post('agents/:id/contentieux')
  deciderContentieux(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() corps: { decision: string; note?: string },
  ) {
    return this.rec.deciderContentieux(u, id, corps.decision, corps.note);
  }

  @Get('agents/:id/memes-personnes')
  memesPersonnes(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rec.memesPersonnes(u, id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/:id/fusionner')
  fusionner(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body('avec', ParseIntPipe) avec: number,
    @Body('doublonRegistre') doublonRegistre?: unknown,
  ) {
    return this.rec.fusionner(u, id, avec, doublonRegistre === true);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/:id/distinct')
  distinguer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body('de', ParseIntPipe) de: number,
  ) {
    return this.rec.distinguer(u, id, de);
  }

  /* ------------------------------ Dossier de carrière ------------------------------ */

  @Get('agents/:id/carriere')
  dossierCarriere(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.carriere.dossier(u, id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/:id/carriere')
  ajouterEvenement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EvenementDto,
  ) {
    return this.carriere.ajouter(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Put('agents/:id/carriere/:ev')
  modifierEvenement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
    @Body() dto: EvenementDto,
  ) {
    return this.carriere.modifier(u, id, ev, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Delete('agents/:id/carriere/:ev')
  supprimerEvenement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
  ) {
    return this.carriere.supprimer(u, id, ev);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('agents/:id/carriere/:ev/acte')
  @UseInterceptors(
    FileInterceptor('fichier', {
      limits: { fileSize: 15 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png)$/i.test(f.originalname)),
    }),
  )
  joindreActe(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier)
      throw new BadRequestException(
        'Choisissez le scan de l’acte en PDF, JPG ou PNG (15 Mo au plus).',
      );
    return this.carriere.joindreActe(u, id, ev, fichier);
  }

  @Get('agents/:id/carriere/:ev/acte')
  async acteEvenement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
    @Res() res: Response,
  ) {
    const e = await this.carriere.acteFichier(u, id, ev);
    await this.stockage.servir(res, 'recensement', e.fichier!, {
      mime: e.mime ?? undefined,
      nomAffiche: e.nomOrigine ?? undefined,
    });
  }

  /* ------------------------------ Pièces ------------------------------ */

  @Post('agents/:id/pieces')
  @UseInterceptors(
    FileInterceptor('fichier', {
      limits: { fileSize: 15 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png)$/i.test(f.originalname)),
    }),
  )
  ajouterPiece(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body('type') type: string,
    @Body('ligne') ligne?: string,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier)
      throw new BadRequestException(
        'Choisissez un scan en PDF, JPG ou PNG (15 Mo au plus).',
      );
    const n = Number(ligne);
    return this.rec.ajouterPiece(
      u,
      id,
      type,
      fichier,
      Number.isInteger(n) && n >= 1 && n <= 50 ? n : null,
    );
  }

  /** Photo de profil, affichée dans la fiche (une image, jamais un téléchargement). */
  @Get('agents/:id/photo')
  async photo(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const p = await this.rec.photo(u, id);
    await this.stockage.servir(res, 'recensement', p.fichier, { mime: p.mime });
  }

  @Get('agents/:id/pieces/:piece')
  async piece(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('piece') piece: string,
    @Res() res: Response,
  ) {
    const p = await this.rec.piece(u, id, piece);
    await this.stockage.servir(res, 'recensement', p.fichier, {
      mime: p.mime,
      nomAffiche: p.nomOrigine,
    });
  }

  @Delete('agents/:id/pieces/:piece')
  supprimerPiece(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('piece') piece: string,
  ) {
    return this.rec.supprimerPiece(u, id, piece);
  }

  @Post('pieces')
  @UseInterceptors(
    FilesInterceptor('fichiers', 50, {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  piecesEnMasse(
    @Utilisateur() u: UtilisateurConnecte,
    @UploadedFiles() fichiers?: Express.Multer.File[],
  ) {
    if (!fichiers?.length)
      throw new BadRequestException('Choisissez les scans à déposer.');
    return this.rec.piecesEnMasse(u, fichiers);
  }

  /* ------------------------------ Excel ------------------------------ */

  @Get('modele')
  async modele(
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
    @Query('statut') statut?: string,
  ) {
    const s = statut ? this.rec.config.statut(statut) : null;
    envoyer(
      res,
      `Fiche de renseignements${s ? ` - ${s.libelle}` : ''}.xlsx`,
      await this.excel.classeur(u, { statut: s?.code }),
    );
  }

  @Get('export')
  async exporter(
    @Utilisateur() u: UtilisateurConnecte,
    @Res() res: Response,
    @Query() q: Record<string, string | undefined>,
  ) {
    envoyer(
      res,
      'Base du personnel.xlsx',
      await this.excel.exporter(u, filtres(q)),
    );
  }

  @Post('analyse')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  analyser(@UploadedFile() fichier?: Express.Multer.File) {
    return this.excel.analyser(classeur(fichier));
  }

  @Post('import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  importer(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('feuille') feuille: string,
    @Query('statut') statut: string | undefined,
    @Query('essai') essai: string | undefined,
    @Query('mode') mode: string | undefined,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    return this.excel.importer(u, classeur(fichier), {
      feuille,
      statutDefaut: statut || undefined,
      essai: essai !== '0',
      recensement: mode === 'recensement',
    });
  }

  /* ------------------------------ Tableau de bord ------------------------------ */

  @Get('tableau')
  tableau(@Utilisateur() u: UtilisateurConnecte) {
    return this.rec.tableau(u);
  }

  /** Centre de contrôle des effectifs : chaque fiche du système justifiée (DGRHAS, tout le pays). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('tableau/effectifs')
  tableauEffectifs() {
    return this.effectifs.tableau();
  }

  /** Les fiches à passer dans leur nouvelle DEPPSA (centre de contrôle). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('tableau/effectifs/nouvelle-deppsa')
  nouvelleDeppsa() {
    return this.rec.agentsNouvelleDeppsa();
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('tableau/effectifs/nouvelle-deppsa')
  passerNouvelleDeppsa(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() b: { ids?: unknown },
  ) {
    const ids = Array.isArray(b?.ids)
      ? b.ids.filter((x): x is number => Number.isInteger(x)).slice(0, 5000)
      : [];
    return this.rec.passerNouvelleDeppsa(u, ids);
  }

  /* ---------------- Échelons en retard (commission administrative paritaire) ---------------- */

  private filtresRetards(
    q: Record<string, string | undefined>,
  ): FiltresRetards {
    const n = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
    return {
      departement: n(q.departement),
      structure: n(q.structure),
      annee: n(q.annee),
      categorie: q.categorie || undefined,
      cycle: q.cycle || undefined,
      attendu: q.attendu || undefined,
      statut: q.statut || undefined,
      recherche: q.recherche || undefined,
    };
  }

  @Get('retards-echelons')
  retardsEchelons(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.retards.calculer(u, this.filtresRetards(q));
  }

  /** Gestion des carrières : retraites, promotions et avancements d'une année (DG, 14/12/2026). */
  @Get('carrieres/prevision')
  previsionCarrieres(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.retards.prevision(u, this.filtresRetards(q));
  }

  @Get('carrieres/prevision/excel')
  async previsionCarrieresExcel(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const contenu = await this.retards.previsionExcel(
      u,
      this.filtresRetards(q),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent('Gestion des carrières.xlsx')}`,
    );
    res.send(contenu);
  }

  @Get('retards-echelons/excel')
  async retardsExcel(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const contenu = await this.retards.excel(u, this.filtresRetards(q));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent('Échelons en retard.xlsx')}`,
    );
    res.send(contenu);
  }

  @Get('retards-echelons/word')
  async retardsWord(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const contenu = await this.retards.word(u, this.filtresRetards(q));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent('Échelons en retard.docx')}`,
    );
    res.send(contenu);
  }
}
