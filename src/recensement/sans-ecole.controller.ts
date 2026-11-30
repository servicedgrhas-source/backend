import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { PlacementGeneralService } from './placement-general.service';
import { SansEcoleService } from './sans-ecole.service';

/** Lieu de service : lieux écrits à rattacher, lieux écrits qui contredisent la structure. */
@Roles(...ROLES_TRAITEMENT)
@Controller('recensement/sans-ecole')
export class SansEcoleController {
  constructor(
    private readonly service: SansEcoleService,
    private readonly placement: PlacementGeneralService,
  ) {}

  /** Placement général (30/11/2026) : fait (compte rendu), en cours, ou à faire (aperçu). */
  @Get('placement')
  etatPlacement() {
    return this.placement.etat();
  }

  /** Lance le placement général de tous les agents (DG et administrateurs). */
  @Roles('DG')
  @Post('placement')
  lancerPlacement(@Utilisateur() u: UtilisateurConnecte) {
    return this.placement.lancer(u);
  }

  @Get()
  analyse() {
    return this.service.analyse();
  }

  /** Exactement les fiches d'un groupe (un lieu écrit, ou un écart lieu écrit ≠ école). */
  @Get('fiches')
  fiches(@Query('sorte') sorte: string, @Query('cle') cle: string) {
    return this.service.fichesDe(
      sorte === 'ecart' ? 'ecart' : 'lieu',
      cle ?? '',
    );
  }

  /** L'Excel des situations à faire vérifier par les DDEPPSA (une, ou toutes). */
  @Get('excel')
  async excel(
    @Query('departement') departement: string | undefined,
    @Query('tout') tout: string | undefined,
    @Query('par') par: string | undefined,
    @Res() res: Response,
  ) {
    const dep = Number(departement) || null;
    // Une ligne par lieu écrit (écoles et structures à reconnaître), ou une ligne par personne
    const parLieu = par === 'lieu';
    const { tampon } = parLieu
      ? await this.service.excelLieux(dep, tout === '1')
      : await this.service.excel(dep, tout === '1');
    const jour = new Date().toLocaleDateString('fr-FR').replaceAll('/', '-');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      parLieu
        ? `attachment; filename="Lieux ecrits a reconnaitre - ${jour}.xlsx"`
        : `attachment; filename="Agents sans ecole - a verifier par les DDEPPSA - ${jour}.xlsx"`,
    );
    res.send(tampon);
  }

  /** Rattacher et aligner (DG et administrateurs) : touche des milliers de fiches d'un coup. */
  @Roles('DG')
  @Post('appliquer')
  appliquer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    corps: {
      rattacher?: unknown;
      aligner?: unknown;
      detacher?: unknown;
      deplacer?: unknown;
      sur?: unknown;
    },
  ) {
    const paires = (v: unknown) =>
      Array.isArray(v)
        ? (v as { cle?: unknown; structureId?: unknown }[])
            .filter(
              (x) =>
                typeof x?.cle === 'string' && Number.isInteger(x?.structureId),
            )
            .map((x) => ({
              cle: x.cle as string,
              structureId: x.structureId as number,
            }))
            .slice(0, 20000)
        : [];
    const textes = (v: unknown) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string').slice(0, 20000)
        : [];
    const rattacher = Array.isArray(corps?.rattacher)
      ? (corps.rattacher as { cle?: unknown; structureId?: unknown }[])
          .filter(
            (x) =>
              typeof x?.cle === 'string' && Number.isInteger(x?.structureId),
          )
          .map((x) => ({
            cle: x.cle as string,
            structureId: x.structureId as number,
          }))
          .slice(0, 20000)
      : [];
    const aligner = Array.isArray(corps?.aligner)
      ? corps.aligner
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 20000)
      : [];
    return this.service.appliquer(u, {
      rattacher,
      aligner,
      detacher: textes(corps?.detacher),
      deplacer: paires(corps?.deplacer),
      sur: corps?.sur === true,
    });
  }
}
