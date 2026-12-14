import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { PersonnesEcarteesService } from './personnes-ecartees.service';

const ids = (x: unknown) =>
  Array.isArray(x) ? x.map(Number).filter((n) => Number.isInteger(n)) : [];

/** Personnes mises à l'écart : table isolée, hors de tous les chiffres (DG, 14/12/2026). */
@Roles(...ROLES_TRAITEMENT)
@Controller('recensement/ecartees')
export class PersonnesEcarteesController {
  constructor(private readonly service: PersonnesEcarteesService) {}

  @Get()
  liste(@Query() q: Record<string, string | undefined>) {
    return this.service.liste({ ...q, page: Number(q.page) || 1 });
  }

  @Get('excel')
  async excel(
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const contenu = await this.service.excel(q);
    const nom = 'Personnes mises à l’écart.xlsx';
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${nom.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Les volontaires et communautaires non payés que l'on mettrait à l'écart (DG). */
  @Roles('DG')
  @Get('apercu')
  apercu() {
    return this.service.apercu();
  }

  /** Mettre à l'écart tous les non payés (DG). */
  @Roles('DG')
  @Post('non-payes')
  @HttpCode(200)
  nonPayes(@Utilisateur() u: UtilisateurConnecte) {
    return this.service.ecarterNonPayes(u);
  }

  /** Mettre à l'écart une ou plusieurs fiches (DG, depuis la fiche). */
  @Roles('DG')
  @Post()
  @HttpCode(200)
  ecarter(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { ids?: unknown; motif?: unknown; note?: unknown },
  ) {
    return this.service.ecarter(
      u,
      ids(corps?.ids),
      typeof corps?.motif === 'string' ? corps.motif : null,
      typeof corps?.note === 'string' ? corps.note : null,
    );
  }

  /** Faire revenir dans la base du personnel (DG). */
  @Roles('DG')
  @Post('revenir')
  @HttpCode(200)
  revenir(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() corps: { ids?: unknown },
  ) {
    return this.service.revenir(u, ids(corps?.ids));
  }
}
