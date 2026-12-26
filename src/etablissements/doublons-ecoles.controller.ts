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
} from '@nestjs/common';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import {
  DoublonsEcolesService,
  type PaireDemandee,
} from './doublons-ecoles.service';

const entier = (x: unknown): x is number => Number.isInteger(x);

/**
 * Écoles enregistrées deux fois, surtout à cause de l'ancien découpage des départements
 * (26/12/2026). Lecture : la DGRHAS ; fondre et décider : le DG (et administrateurs).
 */
@Roles(...ROLES_TRAITEMENT)
@Controller('ecoles-doublons')
export class DoublonsEcolesController {
  constructor(private readonly service: DoublonsEcolesService) {}

  @Get()
  analyse() {
    return this.service.analyse();
  }

  /** Fond les paires cochées ; essai d'abord : les chiffres seulement, rien n'est changé. */
  @Roles('DG')
  @Post('fondre')
  @HttpCode(200)
  fondre(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { paires?: unknown; essai?: unknown },
  ) {
    const paires = corps?.paires;
    if (
      !Array.isArray(paires) ||
      paires.length > 2000 ||
      !paires.every(
        (p: Partial<PaireDemandee> | null) =>
          entier(p?.fermer) && entier(p?.garder),
      )
    )
      throw new BadRequestException('Cochez les paires d’écoles à fondre.');
    return this.service.fondre(
      u,
      (paires as PaireDemandee[]).map(({ fermer, garder }) => ({
        fermer,
        garder,
      })),
      corps.essai !== false,
    );
  }

  /** « Ce sont deux écoles ». */
  @Roles('DG')
  @Post('distinctes')
  @HttpCode(200)
  distinguer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { a?: unknown; b?: unknown },
  ) {
    if (!entier(corps?.a) || !entier(corps?.b))
      throw new BadRequestException('Choisissez deux écoles.');
    return this.service.distinguer(u, corps.a, corps.b);
  }

  @Roles('DG')
  @Delete('distinctes/:id')
  rapprocher(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.rapprocher(u, id);
  }

  @Roles('DG')
  @Post('inspections/fondre')
  @HttpCode(200)
  fondreInspections(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { choix?: unknown; essai?: unknown },
  ) {
    const choix = corps?.choix;
    if (
      !Array.isArray(choix) ||
      choix.length > 200 ||
      !choix.every(
        (c: { id?: unknown; dansId?: unknown } | null) =>
          entier(c?.id) && entier(c?.dansId),
      )
    )
      throw new BadRequestException('Choisissez l’inspection de destination.');
    return this.service.fondreInspections(
      u,
      (choix as { id: number; dansId: number }[]).map(({ id, dansId }) => ({
        id,
        dansId,
      })),
      corps.essai !== false,
    );
  }
}
