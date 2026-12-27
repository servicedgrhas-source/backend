import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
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
import { StockageService } from '../common/stockage';
import type { Response } from 'express';
import {
  excelListe,
  wordListe,
  type ListeExportee,
} from '../common/export-liste';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { BesoinsAdministratifsService } from './besoins-administratifs.service';
import { EcoleGardee } from './ecole-gardee';
import { EtablissementsService } from './etablissements.service';
import { EmploisDuTempsService } from './emplois-du-temps.service';

const nombre = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
/** Envoie une liste exportée : en Excel, en Word, ou ses lignes pour la page d'impression. */
async function envoyerListe(
  res: Response,
  format: string,
  nom: string,
  r: { liste: ListeExportee } & Record<string, unknown>,
) {
  if (format === 'json') {
    const { liste: _l, ...reste } = r;
    void _l;
    // Le sous-titre (filtres rappelés) est le même que dans les fichiers Excel et Word
    return res.json({ ...reste, sousTitre: r.liste.sousTitre });
  }
  if (format !== 'excel' && format !== 'word')
    throw new NotFoundException('Format inconnu');
  const contenu =
    format === 'excel' ? await excelListe(r.liste) : await wordListe(r.liste);
  const fichier = `${nom} ${new Date().toLocaleDateString('fr-FR').replaceAll('/', '-')}.${format === 'excel' ? 'xlsx' : 'docx'}`;
  res.setHeader(
    'Content-Type',
    format === 'excel'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(fichier)}`,
  );
  res.send(contenu);
}

const QUOI = {
  batiments: 'batiment',
  salles: 'salle',
  classes: 'classe',
} as const;

/** Écoles : bâtiments, salles, classes et besoin en enseignants (DGRHAS, DDEPPSA, chefs d'établissement). */
@Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE')
@Controller('etablissements')
export class EtablissementsController {
  constructor(
    private readonly service: EtablissementsService,
    private readonly edt: EmploisDuTempsService,
    private readonly stockage: StockageService,
  ) {}

  /** Emploi du temps de l'année (général et par enseignant). */
  @Get(':id/emploi-du-temps')
  emploiDuTemps(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Query('annee') annee?: string,
  ) {
    return this.edt.lire(u, id, annee);
  }

  @Post(':id/emploi-du-temps/generer')
  genererEmploiDuTemps(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { anneeScolaire?: string },
  ) {
    return this.edt.generer(u, id, body?.anneeScolaire);
  }

  @Get()
  liste(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.service.liste(u, {
      q: q.q,
      departement: nombre(q.departement),
      cycle: q.cycle || undefined,
      annee: q.annee,
      eleves: q.eleves,
      page: nombre(q.page),
      taille: nombre(q.taille),
    });
  }

  /** Besoins en enseignants de toutes les écoles du périmètre (déficit, pléthore). */
  @Get('besoins')
  besoins(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.service.consolidation(u, {
      departement: nombre(q.departement),
      cycle: q.cycle || undefined,
      annee: q.annee,
    });
  }

  /** Liste des écoles du filtre choisi : « json » (impression), « excel » ou « word ». */
  @Get('export/:format')
  async exporter(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('format') format: string,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    return envoyerListe(
      res,
      format,
      'Liste des écoles',
      await this.service.exportEcoles(u, {
        q: q.q,
        departement: nombre(q.departement),
        cycle: q.cycle || undefined,
        annee: q.annee,
        eleves: q.eleves,
      }),
    );
  }

  /** Personnel d'une école : « json » (impression), « excel » ou « word » ; filtre « temps ». */
  @Get(':id/personnel/export/:format')
  async exporterPersonnel(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('format') format: string,
    @Query('temps') temps: string | undefined,
    @Res() res: Response,
  ) {
    const r = await this.service.exportPersonnelEcole(
      u,
      id,
      ['TEMPS_PLEIN', 'TEMPS_PARTIEL', 'AUCUN'].includes(temps ?? '')
        ? temps
        : undefined,
    );
    return envoyerListe(res, format, `Personnel ${r.ecole}`.slice(0, 120), r);
  }

  /** Matière enseignée par un enseignant de l'école (rubrique « Spécialité » de sa fiche). */
  // (aussi le recensement sur le terrain : horaires et plages notés sur place, DG 14/12/2026)
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Put(':id/emploi-du-temps/reglages')
  reglagesEdt(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body()
    dto: {
      jours?: number[];
      creneaux?: string;
      heuresEnseignant?: number;
      horaires?: unknown;
      general?: boolean;
    },
  ) {
    return this.edt.enregistrerReglages(u, id, dto?.general ? null : dto);
  }

  /** Plages horaires d'un enseignant (son emploi du temps, créneau par créneau) : l'emploi du temps est regénéré. */
  // (aussi le recensement sur le terrain : horaires et plages notés sur place, DG 14/12/2026)
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Put(':id/emploi-du-temps/enseignants/:agent/plages')
  plagesEnseignant(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Param('agent', ParseIntPipe) agent: number,
    @Body() dto: { plages?: unknown[] },
  ) {
    return this.edt.plagesEnseignant(u, id, agent, dto?.plages);
  }

  @Put(':id/enseignants/:agent/matiere')
  definirMatiere(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('agent', ParseIntPipe) agent: number,
    @Body() body: { matiere?: string | null },
  ) {
    return this.service.definirMatiere(
      u,
      id,
      agent,
      typeof body?.matiere === 'string' && body.matiere ? body.matiere : null,
    );
  }

  @Get(':id')
  fiche(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Query('annee') annee?: string,
  ) {
    return this.service.fiche(u, id, annee);
  }

  /** Photo de l'école ou de la structure (bandeau de sa page) : une image, jamais un téléchargement. */
  @Get(':id/photo')
  async photo(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const s = await this.service.photo(u, id);
    await this.stockage.servir(res, 'structures', s.photo!, {
      mime: s.photoMime,
    });
  }

  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Post(':id/photo')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  mettrePhoto(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier)
      throw new BadRequestException('Choisissez une photo (10 Mo au plus).');
    return this.service.mettrePhoto(u, id, fichier);
  }

  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Delete(':id/photo')
  retirerPhoto(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.retirerPhoto(u, id);
  }

  /** Quartier et adresse de la structure (mission de terrain) ; vide efface. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Put(':id/adresse')
  adresser(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body() dto: { quartier?: unknown; adresse?: unknown },
  ) {
    return this.service.adresser(u, id, dto ?? {});
  }

  /** Position GPS de l'école (mission de terrain) ; null / null l'efface. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Put(':id/localisation')
  localiser(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body()
    dto: { latitude?: unknown; longitude?: unknown; precision?: unknown },
  ) {
    return this.service.localiser(u, id, dto);
  }

  /** Position GPS d'un bâtiment de l'école (une annexe peut être ailleurs). */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
  @Put(':id/batiments/:x/localisation')
  localiserBatiment(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Param('x', ParseIntPipe) x: number,
    @Body()
    dto: { latitude?: unknown; longitude?: unknown; precision?: unknown },
  ) {
    return this.service.localiser(u, id, dto, x);
  }

  @Post(':id/classes/ouvrir')
  ouvrir(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.service.ouvrirClasses(u, id, dto);
  }

  @Post(':id/:quoi')
  ajouter(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('quoi') quoi: string,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.enregistrer(u, id, quoi, null, dto);
  }

  @Put(':id/:quoi/:x')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('quoi') quoi: string,
    @Param('x', ParseIntPipe) x: number,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.enregistrer(u, id, quoi, x, dto);
  }

  @Delete(':id/:quoi/:x')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('quoi') quoi: string,
    @Param('x', ParseIntPipe) x: number,
  ) {
    return this.service.supprimer(u, id, this.quoi(quoi), x);
  }

  private quoi(quoi: string) {
    const q = QUOI[quoi as keyof typeof QUOI];
    if (!q) throw new NotFoundException('Élément inconnu');
    return q;
  }

  private enregistrer(
    u: UtilisateurConnecte,
    id: number,
    quoi: string,
    x: number | null,
    dto: Record<string, unknown>,
  ) {
    const q = this.quoi(quoi);
    return q === 'batiment'
      ? this.service.enregistrerBatiment(u, id, x, dto)
      : q === 'salle'
        ? this.service.enregistrerSalle(u, id, x, dto)
        : this.service.enregistrerClasse(u, id, x, dto);
  }
}

/**
 * Structures administratives (DG, 24/10/2026) : du cabinet aux services, des DDEPPSA aux
 * inspections, chacune avec son personnel.
 */
@Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
@Controller('structures')
export class StructuresController {
  constructor(private readonly service: EtablissementsService) {}

  @Get('arbre')
  arbre(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.arbreStructures(u);
  }

  /** Liste des structures (filtres : recherche, type, département) : « json », « excel » ou « word ». */
  @Get('export/:format')
  async exporter(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('format') format: string,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    return envoyerListe(
      res,
      format,
      'Liste des structures administratives',
      await this.service.exportStructures(u, {
        q: q.q,
        type: q.type || undefined,
        departement: nombre(q.departement),
      }),
    );
  }

  @Get(':id/personnel')
  personnel(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.personnelStructure(u, id);
  }
}

/**
 * Besoins en personnel des structures administratives (DG, 28/10/2026) : cadre organique (effectif
 * normal de chaque poste) et demandes, auxquelles la DGRHAS répond.
 */
@Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE')
@Controller('besoins-administratifs')
export class BesoinsAdministratifsController {
  constructor(private readonly service: BesoinsAdministratifsService) {}

  @Get()
  liste(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('statut') statut?: string,
    @Query('departement') departement?: string,
  ) {
    return this.service.liste(u, { statut, departement: nombre(departement) });
  }

  @Get('postes')
  postes() {
    return this.service.postes();
  }

  @Get('structures/:id')
  situation(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.situation(u, id);
  }

  @Put('structures/:id/cadre')
  cadre(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { lignes: { poste: string; effectif: number }[] },
  ) {
    return this.service.fixerCadre(u, id, dto?.lignes);
  }

  @Post('structures/:id/demandes')
  exprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { poste: string; nombre: number; motif: string },
  ) {
    return this.service.exprimer(u, id, dto);
  }

  @Post('demandes/:id/decision')
  decider(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    dto: { decision: string; nombreAccorde?: number; commentaire?: string },
  ) {
    return this.service.decider(u, id, dto);
  }

  @Delete('demandes/:id')
  retirer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.retirer(u, id);
  }
}
