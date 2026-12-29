import {
  NotFoundException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  Roles,
  ROLES_CONTROLE,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { EcoleGardee } from '../etablissements/ecole-gardee';
import {
  ConstatsTerrainService,
  type SaisieConstatEcole,
  type SaisiePropositionEcole,
} from './constats-terrain.service';
import { RecensementService } from './recensement.service';
import { RecenseursService } from './recenseurs.service';
import { type ModificationTerrain, TerrainService } from './terrain.service';
import { ReferentielsService } from '../referentiels/referentiels.service';
import { listesDeChoixTerrain } from './listes-terrain';
import { FONCTIONS_PAR_LIEU } from './fonctions-du-lieu';

/** Recensement sur le terrain : paquet d'une école, puis envoi de ce qui a été complété. */
@Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE', 'RECENSEUR')
@Controller('recensement/terrain')
export class TerrainController {
  constructor(
    private readonly service: TerrainService,
    private readonly recenseurs: RecenseursService,
    private readonly constats: ConstatsTerrainService,
    private readonly refs: ReferentielsService,
    private readonly rec: RecensementService,
  ) {}

  private async avecChoix<T extends { colonnes: { code: string }[] }>(
    c: T,
  ): Promise<T> {
    const choix = await listesDeChoixTerrain((l) => this.refs.listeEntiere(l));
    const cycles = await this.rec.cyclesDesDiplomes();
    return {
      ...c,
      colonnes: c.colonnes.map((x) => ({
        ...x,
        ...(choix[x.code] ? { choix: choix[x.code] } : {}),
        // La fonction dépend du lieu : un bureau, un lycée, une inspection… (19/12/2026)
        ...(x.code === 'FONCTION_STRUCTURE'
          ? { parLieu: FONCTIONS_PAR_LIEU }
          : {}),
        // Le cycle suit le diplôme choisi, même sans réseau (28/12/2026)
        ...(x.code === 'CYCLE_DIPLOME' ? { parDiplome: cycles } : {}),
      })),
    };
  }

  /** Ce que le contrôle a refusé ou rejeté du travail de ce compte, avec le motif. */
  @Get('retours')
  retours(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.retours(u);
  }

  /** La photo d'une pièce prise sur place (ou ses pages scannées en un PDF, 15/12/2026), rangée dans la fiche de l'agent. */
  @Post('agent/:id/piece')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('fichier', {
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png)$/i.test(f.originalname)),
    }),
  )
  pieceTerrain(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    corps: {
      type?: string;
      cle?: string;
      ecoleId?: string;
      ligne?: string;
      remplace?: string;
    },
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    return this.service.pieceTerrain(u, id, corps ?? {}, fichier);
  }

  /** La mission du compte (recenseur) : départements, fin, jour de l'effacement de l'appareil. */
  @Get('mission')
  mission(@Utilisateur() u: UtilisateurConnecte) {
    return this.recenseurs.mission(u);
  }

  /** Positions relevées par la tablette du recenseur (envoyées par lots, gardées sans réseau). */
  @Post('positions')
  @HttpCode(200)
  positions(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    corps: {
      positions?: Parameters<RecenseursService['recevoirPositions']>[1];
    },
  ) {
    return this.recenseurs.recevoirPositions(u, corps?.positions ?? []);
  }

  /** L'appareil a effacé ce qu'il gardait (effacement à distance demandé). */
  @Post('mission/efface')
  @HttpCode(200)
  efface(@Utilisateur() u: UtilisateurConnecte) {
    return this.recenseurs.accuseEfface(u);
  }

  /** Tout un département : ses écoles et leurs agents, d'un seul téléchargement. */
  @Get('departement/:id')
  async departement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.avecChoix(await this.service.departement(u, id));
  }

  /** Base complète : le plan (départements, écoles, agents) pour la barre de progression. */
  @Get('base/plan')
  planBase(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.planBase(u);
  }

  /** Base complète : l'empreinte de chaque école du pays (synchronisation). */
  @Get('base/empreintes')
  empreintesBase(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.empreintesBase(u);
  }

  /** Base complète : les paquets des écoles qui ont changé. */
  @Post('base/ecoles')
  @HttpCode(200)
  ecolesBase(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { ids?: number[] },
  ) {
    return this.service.ecolesBase(u, corps?.ids ?? []);
  }

  /** La liste nationale très courte (reconnaître un agent venu d'un autre département). */
  @Get('annuaire-national')
  annuaireNational(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.annuaireNational(u);
  }

  @Get('colonnes')
  async colonnes() {
    const c = this.service.colonnes();
    return {
      ...(await this.avecChoix(c)),
      referentiels: await this.service.referentielsEcole(),
    };
  }

  /** Recherche intelligente d'un agent (nom tapé comme on l'entend, ou matricule). */
  @Get('agents')
  agents(@Utilisateur() u: UtilisateurConnecte, @Query('q') q?: string) {
    return this.service.rechercherAgents(u, String(q ?? ''));
  }

  /** La fiche d'un agent (colonnes du formulaire), même enregistré dans un autre département. */
  @Get('agent/:id')
  agent(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.agent(u, id);
  }

  /** Un bâtiment ou une annexe découvert sur place (nom, et sa position si prélevée). */
  @Post('ecole/:id/batiments')
  @HttpCode(200)
  ajouterBatiment(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body()
    corps: {
      nom?: unknown;
      type?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      precision?: unknown;
    },
  ) {
    return this.service.ajouterBatiment(u, id, corps ?? {});
  }

  /** L'annuaire d'un département (recherche d'un agent sans réseau). */
  @Get('annuaire/:departement')
  annuaire(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('departement', ParseIntPipe) departement: number,
  ) {
    return this.service.annuaire(u, departement);
  }

  @Get('ecole/:id')
  async paquet(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    /** Ce que l'appareil a déjà (son empreinte) : l'école ne revient que si elle a changé (28/12/2026). */
    @Query('empreinte') empreinte?: string,
  ) {
    if (empreinte !== undefined)
      return this.service.paquetSiChange(u, id, String(empreinte));
    return this.avecChoix(await this.service.paquet(u, id));
  }

  /** Signalements du terrain (absent, parti, inconnu ici) : à traiter, ou déjà traités (?traites=1). */
  @Get('signalements')
  signalements(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('traites') traites?: string,
    @Query('campagne') campagne?: string,
  ) {
    return this.service.signalements(
      u,
      traites === '1',
      Number(campagne) || undefined,
    );
  }

  /** Traiter, confirmer, annuler, décider : le contrôle, comme les boutons de l'écran (27/12/2026). */
  @Roles(...ROLES_CONTROLE)
  @Post('signalements/:id/traite')
  @HttpCode(200)
  traiter(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.traiter(u, id);
  }

  /** Confirmer un décès (la fiche le dit) ou une même personne (les deux fiches n'en font plus qu'une). */
  @Roles(...ROLES_CONTROLE)
  @Post('signalements/:id/confirmer')
  @HttpCode(200)
  confirmer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.confirmer(u, id);
  }

  /** Annuler le retrait fait par une équipe (l'agent revient dans sa structure). */
  @Roles(...ROLES_CONTROLE)
  @Post('signalements/:id/annuler-retrait')
  @HttpCode(200)
  annulerRetrait(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.annulerRetrait(u, id);
  }

  /** Une salle vue sur place. */
  @Post('ecole/:id/salles')
  @HttpCode(200)
  ajouterSalle(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body() corps: Record<string, unknown>,
  ) {
    return this.service.ajouterSalle(u, id, corps ?? {});
  }

  /** Une classe ouverte cette année, vue sur place. */
  @Post('ecole/:id/classes')
  @HttpCode(200)
  ajouterClasse(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body() corps: Record<string, unknown>,
  ) {
    return this.service.ajouterClasse(u, id, corps ?? {});
  }

  /**
   * Un bâtiment, une salle ou une classe déjà enregistré, vu sur place (18/12/2026) : le renommer
   * (corps { nom }) ou le supprimer (corps { supprimer: true }) ; pour une classe, aussi ses élèves
   * (corps { effectif, effectifFilles }, 26/12/2026).
   */
  @Post('ecole/:id/:quoi/:x')
  @HttpCode(200)
  changerInfrastructure(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Param('quoi') quoi: string,
    @Param('x', ParseIntPipe) x: number,
    @Body()
    corps: {
      nom?: unknown;
      supprimer?: unknown;
      effectif?: unknown;
      effectifFilles?: unknown;
    },
  ) {
    if (quoi !== 'batiment' && quoi !== 'salle' && quoi !== 'classe')
      throw new NotFoundException('Élément inconnu');
    return this.service.changerInfrastructure(u, id, quoi, x, corps ?? {});
  }

  /** Ce que l'équipe constate sur l'école (fermée, introuvable, autre nom…), « école terminée ». */
  @Post('ecole/:id/constat')
  @HttpCode(200)
  constatEcole(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body() corps: SaisieConstatEcole,
  ) {
    return this.constats.ecole(u, id, corps ?? {});
  }

  /** L'ordre des unités sous une structure, vu sur place (corps { ids } dans l'ordre). */
  @Post('ecole/:id/ordre-unites')
  @HttpCode(200)
  ordonnerUnites(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe, EcoleGardee) id: number,
    @Body() corps: { ids?: unknown },
  ) {
    return this.constats.ordonnerUnites(u, id, corps?.ids);
  }

  /** Une école trouvée sur place mais absente de la liste : signalée à la DGRHAS. */
  @Post('ecoles-signalees')
  @HttpCode(200)
  proposerEcole(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: SaisiePropositionEcole,
  ) {
    return this.constats.proposer(u, corps ?? {});
  }

  /** À la DGRHAS : les constats sur les écoles à vérifier, et les écoles signalées. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('constats-ecoles')
  constatsEcoles(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('traites') traites?: string,
    @Query('campagne') campagne?: string,
  ) {
    return this.constats.liste(
      u,
      traites === '1',
      Number(campagne) || undefined,
    );
  }

  /** La signature du chef qui a confirmé la fin du recensement de la structure. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('constats-ecoles/:id/signature')
  signatureConstat(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.constats.signature(u, id);
  }

  /** Le contrôle décide : appliquer la correction de l'école, la refuser (motif), ou « vu ». */
  @Roles(...ROLES_CONTROLE)
  @Post('constats-ecoles/:id/decision')
  @HttpCode(200)
  deciderConstatEcole(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() corps: { decision?: string; motif?: string },
  ) {
    return this.constats.decider(
      u,
      id,
      String(corps?.decision ?? ''),
      corps?.motif,
    );
  }

  @Roles(...ROLES_CONTROLE)
  @Post('constats-ecoles/:id/traite')
  @HttpCode(200)
  traiterConstatEcole(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.constats.traiter(u, id);
  }

  /** Premier usage d'un appareil : sa clé de secours (une seule fois). */
  @Post('cle-secours')
  @HttpCode(200)
  creerCleSecours(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { appareil?: string; manque?: boolean },
  ) {
    return this.constats.creerCleSecours(
      u,
      String(corps?.appareil ?? ''),
      corps?.manque === true,
    );
  }

  /** Code de l'appareil oublié : le mot de passe du compte rend la clé de secours. */
  @Post('cle-secours/recuperer')
  @HttpCode(200)
  recupererCleSecours(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { appareil?: string; motDePasse?: string },
  ) {
    return this.constats.recupererCleSecours(
      u,
      String(corps?.appareil ?? ''),
      String(corps?.motDePasse ?? ''),
    );
  }

  @Post('envoyer')
  @HttpCode(200)
  envoyer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { modifications?: ModificationTerrain[]; partiel?: boolean },
  ) {
    return this.service.envoyer(
      u,
      corps?.modifications ?? [],
      corps?.partiel === true,
    );
  }
}
