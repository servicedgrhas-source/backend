import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { RetraitsService } from './retraits.service';

/** Base des retraits : volontaires et communautaires non payés en bourse, hors des effectifs. */
@Roles(...ROLES_TRAITEMENT)
@Controller('recensement/retraits')
export class RetraitsController {
  constructor(private readonly service: RetraitsService) {}

  @Get()
  liste(
    @Query('motif') motif?: string,
    @Query('statut') statut?: string,
    @Query('recherche') recherche?: string,
    @Query('page') page?: string,
  ) {
    return this.service.liste({
      motif,
      statut,
      recherche,
      page: Number(page) || 1,
    });
  }

  /** Ce que la mise en retrait ferait, groupe par groupe (DG). */
  @Roles('DG')
  @Get('apercu')
  apercu() {
    return this.service.apercu();
  }

  /** Mettre en retrait les groupes choisis (DG : touche des milliers de fiches d'un coup). */
  @Roles('DG')
  @Post('appliquer')
  @HttpCode(200)
  appliquer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { motifs?: unknown },
  ) {
    // (en arrière-plan : la page suit l'avancement par « operation »)
    return this.service.lancerRetraits(
      u,
      Array.isArray(corps?.motifs) ? corps.motifs.map(String) : [],
    );
  }

  /** Où en est l'opération lancée (mise en retrait, statuts) : DG. */
  @Roles('DG')
  @Get('operation')
  operation() {
    return this.service.etatOperation();
  }

  /** Les statuts à aligner sur le registre (DG). */
  @Roles('DG')
  @Get('statuts')
  apercuStatuts() {
    return this.service.apercuStatuts();
  }

  /** Aligner les statuts sur le registre ; les volontaires et communautaires gardés deviennent fonctionnaires (DG). */
  @Roles('DG')
  @Post('statuts')
  @HttpCode(200)
  alignerStatuts(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.lancerStatuts(u);
  }

  /** Supprimer définitivement toute la base des retraits (DG, en arrière-plan). */
  @Roles('DG')
  @Post('supprimer-tout')
  @HttpCode(200)
  supprimerTout(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.lancerSuppression(u);
  }

  /** Réintégrer des fiches dans la base (DG). */
  @Roles('DG')
  @Post('reintegrer')
  @HttpCode(200)
  reintegrer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { ids?: unknown },
  ) {
    return this.service.reintegrer(
      u,
      Array.isArray(corps?.ids) ? corps.ids.map(Number) : [],
    );
  }
}
