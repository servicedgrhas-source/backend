import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../auth/auth';
import { AssistantService } from './assistant.service';
import { IaService } from './ia.service';

/**
 * Questions et chiffres du DG (01/12/2026) : lecture seule, au DG et à l'administrateur pendant
 * l'essai. Pas dans les droits par rubrique : on ne peut pas encore l'ouvrir à un autre compte.
 */
@Roles('DG')
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly service: AssistantService,
    private readonly ia: IaService,
  ) {}

  @Get('catalogue')
  catalogue() {
    return this.service.catalogue();
  }

  @Get('calculs/:code')
  calculer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('code') code: string,
    @Query() q: Record<string, unknown>,
  ) {
    return this.service.calculer(u, code, q);
  }

  /** L'assistant en langage courant est-il allumé ? */
  @Get('ia')
  etat(@Utilisateur() u: UtilisateurConnecte) {
    return this.ia.etat(u);
  }

  /** Allumer ou éteindre : le DG et le compte créé par le système au tout début. */
  @Post('ia')
  @HttpCode(200)
  activer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() b: { active?: unknown },
  ) {
    return this.ia.activer(u, b?.active === true);
  }

  /** Questions envoyées à l'IA par jour : les deux mêmes comptes. */
  @Post('ia/limite')
  @HttpCode(200)
  changerLimite(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() b: { limite?: unknown },
  ) {
    return this.ia.changerLimite(u, b?.limite);
  }

  /** Une question en français : traduite en un calcul du catalogue, jamais répondue par l'IA. */
  @Post('question')
  @HttpCode(200)
  poser(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() b: { texte?: unknown; suite?: unknown },
  ) {
    return this.ia.poser(u, b?.texte, b?.suite);
  }
}
