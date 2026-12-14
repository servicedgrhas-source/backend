import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  Roles,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { SuiviService } from './suivi.service';

const nombre = (v?: string | number) =>
  v !== undefined && /^\d+$/.test(String(v)) ? Number(v) : undefined;

/** Présence et évaluation du personnel (chefs de structure, DDEPPSA, DGRHAS). */
@Roles(...ROLES_TRAITEMENT, 'DDEPPSA', 'STRUCTURE')
@Controller()
export class SuiviController {
  constructor(private readonly service: SuiviService) {}

  /* ------------------------------ Présence ------------------------------ */

  @Get('presence/semaine')
  semaine(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('structure') structure: string,
    @Query('date') date?: string,
    @Query('agent') agent?: string,
  ) {
    return this.service.semaine(
      u,
      nombre(structure) ?? 0,
      date,
      nombre(agent) ?? undefined,
    );
  }

  @Put('presence/semaine')
  pointer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    body: {
      structureId: number;
      saisies: {
        agentId: number;
        date: string;
        statut: string | null;
        motif?: string | null;
      }[];
    },
  ) {
    return this.service.pointer(
      u,
      nombre(body?.structureId) ?? 0,
      body?.saisies,
    );
  }

  @Post('presence/semaine/valider')
  valider(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { structureId: number; date?: string },
  ) {
    return this.service.valider(u, nombre(body?.structureId) ?? 0, body?.date);
  }

  @Put('presence/horaires/:agentId')
  horaire(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('agentId', ParseIntPipe) agentId: number,
    @Body()
    body: {
      structureId: number;
      jours: Record<string, { debut?: string | null; fin?: string | null }>;
    },
  ) {
    return this.service.horaire(
      u,
      nombre(body?.structureId) ?? 0,
      agentId,
      body?.jours,
    );
  }

  /** Les alertes de présence récentes (panneau « Alertes »). */
  @Get('presence/alertes')
  alertes(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('du') du?: string,
    @Query('au') au?: string,
  ) {
    return this.service.alertesPresence(u, { du, au });
  }

  @Get('presence/rapport')
  rapport(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.service.rapport(u, {
      departement: nombre(q.departement),
      structure: nombre(q.structure),
      du: q.du,
      au: q.au,
    });
  }

  /** Retards, départs anticipés, cours manqués et absences de la période, et la journée d'aujourd'hui. */
  @Get('presence/analyse')
  analyse(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.service.analyse(u, {
      departement: nombre(q.departement),
      structure: nombre(q.structure),
      agent: nombre(q.agent),
      du: q.du,
      au: q.au,
    });
  }

  /** Marges et seuils de la présence (réglés dans les paramètres). */
  @Get('presence/reglages')
  reglages() {
    return this.service.reglages();
  }

  /* ------------------------------ Évaluation ------------------------------ */

  @Get('evaluations')
  campagne(
    @Utilisateur() u: UtilisateurConnecte,
    @Query() q: Record<string, string | undefined>,
  ) {
    return this.service.campagne(u, {
      annee: q.annee,
      structure: nombre(q.structure),
      departement: nombre(q.departement),
      q: q.q,
      etat: q.etat,
      appreciation: q.appreciation,
      page: nombre(q.page),
      garder: (q.garder ?? '')
        .split(',')
        .map(Number)
        .filter((x) => x > 0),
    });
  }

  @Get('evaluations/agents/:id')
  evaluationsAgent(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.evaluationsAgent(u, id);
  }

  @Get('evaluations/agents/:id/fiche/:ev')
  ficheEvaluation(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
  ) {
    return this.service.ficheEvaluation(u, id, ev);
  }

  @Post('evaluations/agents/:id')
  evaluer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: Parameters<SuiviService['evaluer']>[2],
  ) {
    return this.service.evaluer(u, id, dto);
  }

  /** Avis de la DGRHAS, après la validation par le chef de la structure (DG, 11/12/2026). */
  @Post('evaluations/agents/:id/:ev/avis')
  viser(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
    @Body() dto: { avis?: string | null },
  ) {
    return this.service.viserEvaluation(u, id, ev, dto);
  }

  /** Annulation par la DGRHAS, avec un avis motivé : l'évaluation redevient un brouillon. */
  @Post('evaluations/agents/:id/:ev/annuler')
  annuler(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
    @Body() dto: { motif?: string | null },
  ) {
    return this.service.annulerEvaluation(u, id, ev, dto);
  }

  @Delete('evaluations/agents/:id/:ev')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Param('ev') ev: string,
  ) {
    return this.service.supprimerEvaluation(u, id, ev);
  }
}
