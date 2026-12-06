import { Controller, Get } from '@nestjs/common';
import { Roles } from './auth/auth';
import { FONCTIONS_DESACTIVEES } from './fonctions-desactivees';

/** Administration › Fonctions désactivées : la liste, en lecture seulement (DG, administrateur, Informatique). */
@Roles('DG')
@Controller('fonctions-desactivees')
export class FonctionsDesactiveesController {
  @Get()
  liste() {
    return FONCTIONS_DESACTIVEES;
  }
}
