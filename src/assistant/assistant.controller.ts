import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../auth/auth';
import { AssistantService } from './assistant.service';

/**
 * Questions et chiffres du DG (01/12/2026) : lecture seule, au DG et à l'administrateur pendant
 * l'essai. Pas dans les droits par rubrique : on ne peut pas encore l'ouvrir à un autre compte.
 */
@Roles('DG')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly service: AssistantService) {}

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
}
