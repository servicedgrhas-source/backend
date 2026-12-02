import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsInt, IsOptional, IsUUID, Min } from 'class-validator';
import type { Response } from 'express';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { RapprochementRapportsService } from './rapprochement-rapports.service';

class DecisionBody {
  @IsOptional()
  @IsIn(['CONFIRME', 'AUTRE_FICHE', 'ABSENT', null])
  decision: string | null;
  @IsOptional() @IsInt() @Min(1) agentId?: number;
  @IsOptional() @IsUUID() volontaireId?: string;
}

const EXCEL =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Rapprochement des rapports de fin d'année des DDEPPSA avec la base (Banque mondiale,
 * 17/11/2026) : import d'un état nominatif (Excel), rapprochement avec toute la base du personnel
 * et tout le registre, décisions gardées, export Excel des champs demandés.
 */
@Roles(...ROLES_TRAITEMENT)
@Controller('enrolement/rapprochement-rapports')
export class RapprochementRapportsController {
  constructor(private readonly rap: RapprochementRapportsService) {}

  /** Les rapports de la page : ?usage=PLACEMENT (placer le personnel), sinon ceux de la Banque mondiale. */
  @Get()
  liste(@Query('usage') usage?: string) {
    return this.rap.liste(
      usage === 'PLACEMENT' ? 'PLACEMENT' : 'BANQUE_MONDIALE',
    );
  }

  /** Le modèle Excel à remplir. */
  @Get('modele')
  async modele(@Res() res: Response) {
    res.setHeader('Content-Type', EXCEL);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent('Modèle - état nominatif du personnel.xlsx')}`,
    );
    res.send(await this.rap.modele());
  }

  /** Chercher une autre fiche (personnel et registre) par le nom. */
  @Get('fiches')
  fiches(@Query('q') q?: string) {
    return this.rap.chercherFiche(String(q ?? '').slice(0, 120));
  }

  @Post('import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 20 * 1024 * 1024 } }),
  )
  importer(
    @Utilisateur() u: UtilisateurConnecte,
    @UploadedFile() fichier?: Express.Multer.File,
    @Body() b: Record<string, string | undefined> = {},
  ) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException(
        'Choisissez l’état nominatif en Excel (.xlsx).',
      );
    const dep = Number(b.departementId);
    // Les noms de fichiers accentués arrivent en latin1
    const nom = Buffer.from(fichier.originalname, 'latin1').toString('utf8');
    return this.rap.importer(u, fichier.buffer, nom, {
      departementId: Number.isInteger(dep) && dep > 0 ? dep : undefined,
      anneeScolaire: b.anneeScolaire,
      usage: b.usage,
    });
  }

  /** Le rapport ; ?lignes=1,2,3 : seulement ces lignes (relecture après une action). */
  @Get(':id')
  detail(
    @Param('id', ParseIntPipe) id: number,
    @Query('lignes') lignes?: string,
  ) {
    const ids = String(lignes ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 500);
    return this.rap.detail(id, ids.length ? ids : undefined);
  }

  /** Refaire le rapprochement (après des corrections dans la base) ; les décisions restent. */
  @Post(':id/recalculer')
  recalculer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rap.recalculer(u, id);
  }

  @Get(':id/excel')
  async excel(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('colonnes') colonnes?: string,
  ) {
    // Les colonnes choisies à l'export (« NOM,MATRICULE,… ») ; sans choix, les colonnes habituelles
    const { nom, contenu } = await this.rap.excel(
      id,
      colonnes ? String(colonnes).split(',').slice(0, 40) : undefined,
    );
    res.setHeader('Content-Type', EXCEL);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  @Delete(':id')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rap.supprimer(u, id);
  }

  /** Ajouter à la base du personnel une personne absente (statut du rapport, ou choisi). */
  @Post('lignes/:id/ajouter')
  ajouter(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { statut?: string },
  ) {
    return this.rap.ajouter(u, id, b?.statut || undefined);
  }

  /** Proposer d'ajouter une personne absente à la base du personnel (créée seulement si validée). */
  @Post('lignes/:id/proposer-ajout')
  proposerAjout(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { statut?: string },
  ) {
    return this.rap.proposerAjout(u, id, b?.statut || undefined);
  }

  /** Proposer les corrections d'une ligne au contrôle des modifications (la fiche ne change pas). */
  @Post('lignes/:id/proposer')
  proposer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { infos?: unknown; remplacer?: unknown },
  ) {
    return this.rap.proposer(u, id, {
      infos: Array.isArray(b?.infos) ? b.infos.map(String) : undefined,
      remplacer: b?.remplacer === true,
    });
  }

  /** Plusieurs lignes d'un coup : CONFIRMER, AJOUTER (garder dans la liste), ABSENT, ANNULER, PROPOSER, PRENDRE_RAPPORT (+ options). */
  @Post(':id/lot')
  lot(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    b: {
      action?: string;
      ids?: unknown;
      rubriques?: unknown;
      infos?: unknown;
      remplacer?: unknown;
      proposer?: unknown;
      structures?: unknown;
    },
  ) {
    const ids = Array.isArray(b?.ids)
      ? b.ids.filter((x): x is number => Number.isInteger(x)).slice(0, 20000)
      : [];
    const liste = (v: unknown) =>
      Array.isArray(v) ? v.map(String).slice(0, 50) : undefined;
    // PLACER : lieu de service écrit → structure choisie
    const structures =
      b?.structures && typeof b.structures === 'object'
        ? Object.fromEntries(
            Object.entries(b.structures as Record<string, unknown>)
              .filter(([, v]) => Number.isInteger(v) && (v as number) > 0)
              .slice(0, 5000)
              .map(([k, v]) => [k.slice(0, 250), v as number]),
          )
        : undefined;
    return this.rap.lot(u, id, String(b?.action ?? ''), ids, {
      rubriques: liste(b?.rubriques),
      infos: liste(b?.infos),
      remplacer: b?.remplacer === true,
      proposer: b?.proposer === true,
      structures,
    });
  }

  /** Où placer les personnes cochées : la structure de l'organigramme de chaque lieu écrit. */
  @Post(':id/placement')
  placement(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { ids?: unknown },
  ) {
    const ids = Array.isArray(b?.ids)
      ? b.ids.filter((x): x is number => Number.isInteger(x)).slice(0, 20000)
      : undefined;
    return this.rap.placement(id, ids);
  }

  /** Stabilisation : proposer la mise à jour d'une fiche avec les rubriques choisies de l'état. */
  @Post('lignes/:id/mettre-a-jour')
  mettreAJour(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { rubriques?: unknown },
  ) {
    return this.rap.mettreAJour(
      u,
      id,
      Array.isArray(b?.rubriques) ? b.rubriques.map(String).slice(0, 40) : [],
    );
  }

  /** Recopier dans la fiche du personnel les rubriques choisies du rapport. */
  @Post('lignes/:id/appliquer')
  appliquer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() b: { champs?: Record<string, unknown> },
  ) {
    return this.rap.appliquer(u, id, b?.champs ?? {});
  }

  @Post('lignes/:id/decision')
  decider(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() d: DecisionBody,
  ) {
    return this.rap.decider(u, id, d);
  }
}
