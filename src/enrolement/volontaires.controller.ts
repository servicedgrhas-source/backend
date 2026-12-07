import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { volontairesExcel, volontairesWord } from './export-volontaires';
import {
  Roles,
  ROLES_CONTROLE,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { DEPARTEMENTS } from '../common/referentiels';
import { BottinService } from './bottin.service';
import {
  DemandesBottinService,
  filtrePour,
  nomListe,
  volet,
  type AjoutVolontaire,
} from './bottin-demandes.service';
import { StockageService } from '../common/stockage';
import {
  BourseService,
  CONTROLES,
  orientationDocument,
  policeDocument,
} from './bourse.service';
import { ConfigEnrolementService, LIBELLES_DEBUT } from './configuration';
import { CYCLES_ENROLEMENT } from './enrolement.service';
import { EcartsVolontairesService } from '../recensement/ecarts-volontaires.service';
import {
  CHAMPS_MISE_A_JOUR,
  VolontairesService,
  type VolontaireDto,
} from './volontaires.service';
import { ListeOfficielleService } from './liste-officielle';

/** Volet du pointage du bottin d'après l'adresse appelée. */
const voletDe = (req: Request) =>
  volet(
    /\/bottin\/communautaires(\/|$)/i.test(req.path) ? 'COMMUNAUTAIRE' : '',
  );

const entierOuRien = (v?: string) =>
  v && /^\d+$/.test(v) ? Number(v) : undefined;

@Controller('enrolement')
export class VolontairesController {
  constructor(
    private readonly volontaires: VolontairesService,
    private readonly bourse: BourseService,
    private readonly bottin: BottinService,
    private readonly demandesBottin: DemandesBottinService,
    private readonly stockage: StockageService,
    private readonly config: ConfigEnrolementService,
    private readonly ecarts: EcartsVolontairesService,
    private readonly listeOfficielleService: ListeOfficielleService,
  ) {}

  /* ---- Écarts avec la base du personnel (07/11/2026) : registre ↔ fiche du personnel ---- */

  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/ecarts')
  bilanEcarts(@Query('population') population: string) {
    return this.ecarts.bilan(population);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/ecarts/liste')
  listeEcarts(
    @Query('population') population: string,
    @Query('cle') cle: string,
    @Query('type') type: string,
    @Query('page') page?: string,
    @Query('recherche') recherche?: string,
  ) {
    return this.ecarts.liste(
      population,
      cle,
      type === 'DIFFERENT' ? 'DIFFERENT' : 'COMPLETER',
      Math.max(1, Number(page) || 1),
      recherche ?? '',
    );
  }

  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/ecarts/appliquer')
  appliquerEcarts(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    corps: {
      population: string;
      cle: string;
      type: 'COMPLETER' | 'DIFFERENT';
      choix: 'PERSONNEL' | 'REGISTRE';
      ids?: string[];
    },
  ) {
    return this.ecarts.appliquer(u, corps ?? ({} as never));
  }

  /* ---------------------------- Configuration ---------------------------- */

  /** Configuration en vigueur, ses libellés et la bourse de chaque cycle des campagnes. */
  @Roles(...ROLES_TRAITEMENT, 'DDEPPSA')
  @Get('configuration')
  configuration() {
    const c = this.config.get();
    return {
      configuration: c,
      defaut: this.config.defaut(),
      departements: DEPARTEMENTS.map((d) => ({ code: d.code, nom: d.nom })),
      reglesDebut: LIBELLES_DEBUT,
      controles: {
        ...CONTROLES,
        MISE_EN_ROUTE: {
          libelle: 'Mise en route déjà payée',
          gravite: 'BLOQUANT',
        },
      },
      boursesParCycle: Object.fromEntries(
        CYCLES_ENROLEMENT.map((cy) => [
          cy,
          this.config.categorieDepuisTexte(cy)?.bourse ?? 0,
        ]),
      ),
    };
  }

  @Roles('DG')
  @Put('configuration')
  enregistrerConfiguration(@Body() dto: unknown) {
    return this.config.enregistrer(dto);
  }

  /* ------------------------------ Registre ------------------------------ */

  /** Le rapport du dernier import de liste, gardé pour le revoir après coup. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/dernier-import')
  dernierImport(@Query('population') population?: string) {
    return this.volontaires.dernierImport(
      population === 'COMMUNAUTAIRE' ? 'COMMUNAUTAIRE' : 'VOLONTAIRE',
    );
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires')
  liste(
    @Query('recherche') recherche?: string,
    @Query('statut') statut?: string,
    @Query('departement') departement?: string,
    @Query('categorie') categorie?: string,
    @Query('motif') motif?: string,
    @Query('page') page?: string,
    @Query('taille') taille?: string,
    @Query('population') population?: string,
    @Query('vague') vague?: string,
  ) {
    return this.volontaires.liste({
      population,
      // « aucune » : les volontaires dont la vague n'est pas reconnue
      vague:
        vague === undefined || vague === ''
          ? undefined
          : vague === 'aucune'
            ? null
            : Number(vague),
      recherche,
      statut: statut || undefined,
      departementId: entierOuRien(departement),
      categorie: categorie || undefined,
      motif: motif || undefined,
      page: entierOuRien(page),
      taille: entierOuRien(taille),
    });
  }

  /** Recherche rapide par le nom (tableau de bord, « Retrouver un dossier »). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/recherche')
  recherche(@Query('q') q?: string) {
    return this.volontaires.recherche(String(q ?? '').slice(0, 120));
  }

  /**
   * Toute la liste filtrée (impression en PDF), avec les libellés. Mêmes comptes que la liste
   * (audit du 03/12/2026 : sans rôle, toute DDEPPSA lisait les naissances et téléphones du pays).
   */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/complete')
  listeComplete(
    @Query('recherche') recherche?: string,
    @Query('statut') statut?: string,
    @Query('departement') departement?: string,
    @Query('categorie') categorie?: string,
    @Query('motif') motif?: string,
    @Query('population') population?: string,
    @Query('vague') vague?: string,
  ) {
    return this.volontaires.listeComplete(
      filtresListe({
        recherche,
        statut,
        departement,
        categorie,
        motif,
        population,
        vague,
      }),
    );
  }

  /** La même liste en Excel ou en Word (paysage, mention du système au pied de chaque page). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/export')
  async exporterListe(
    @Res() res: Response,
    @Query('format') format: string,
    @Query('titre') titre?: string,
    @Query('recherche') recherche?: string,
    @Query('statut') statut?: string,
    @Query('departement') departement?: string,
    @Query('categorie') categorie?: string,
    @Query('motif') motif?: string,
    @Query('population') population?: string,
    @Query('vague') vague?: string,
  ) {
    if (format !== 'xlsx' && format !== 'docx')
      throw new BadRequestException('Format : xlsx ou docx');
    const pop = population === 'COMMUNAUTAIRE' ? 'COMMUNAUTAIRE' : 'VOLONTAIRE';
    const lignes = await this.volontaires.listeComplete(
      filtresListe({
        recherche,
        statut,
        departement,
        categorie,
        motif,
        population,
        vague,
      }),
    );
    const t =
      (titre ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) ||
      (pop === 'COMMUNAUTAIRE'
        ? 'Liste des communautaires'
        : 'Liste des volontaires');
    const contenu =
      format === 'xlsx'
        ? await volontairesExcel(lignes, t, pop)
        : await volontairesWord(lignes, t, pop);
    const nom = `${t.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)}.${format}`;
    res.setHeader(
      'Content-Type',
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /**
   * Liste officielle des communautaires (ou volontaires) en poste, au format de la DGRHAS
   * (07/12/2026) : en-tête, 23 colonnes, signature du Directeur général. Mêmes filtres que l'écran.
   */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/liste-officielle')
  async listeOfficielle(
    @Res() res: Response,
    @Query('mois') mois: string,
    @Query('recherche') recherche?: string,
    @Query('departement') departement?: string,
    @Query('categorie') categorie?: string,
    @Query('population') population?: string,
    @Query('vague') vague?: string,
  ) {
    const { contenu, nom } = await this.listeOfficielleService.classeur(
      filtresListe({ recherche, departement, categorie, population, vague }),
      String(mois ?? ''),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Enrôlés des notes signées qui ne sont pas encore dans le registre. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/a-integrer')
  async aIntegrer() {
    const l = await this.volontaires.enAttente();
    return l.map((e) => ({
      id: e.id,
      nomComplet: e.nomComplet,
      cycle: e.cycle,
      note: e.noteNumero,
    }));
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/integration')
  integrer(@Utilisateur() u: UtilisateurConnecte) {
    return this.volontaires.integrerNotes(u);
  }

  /** Chercher dans la base du personnel une personne à prendre en charge, avec sa situation. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Get('volontaires/candidats-prise-en-charge')
  candidatsPriseEnCharge(
    @Query('q') q: string,
    @Query('population') population: string,
    @Query('agent') agent?: string,
  ) {
    return this.volontaires.candidatsPriseEnCharge(
      String(q ?? '').slice(0, 80),
      population,
      agent && /^\d+$/.test(agent) ? Number(agent) : null,
    );
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires')
  creer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    dto: VolontaireDto & {
      forcer?: boolean;
      agentRecenseId?: number;
      forcerFonctionnaire?: boolean;
    },
  ) {
    return this.volontaires.creer(u, dto ?? {});
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('volontaires/:id')
  fiche(@Param('id', ParseUUIDPipe) id: string) {
    return this.volontaires.fiche(id);
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Put('volontaires/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VolontaireDto,
  ) {
    return this.volontaires.modifier(u, id, dto ?? {});
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/sortie')
  sortirPlusieurs(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    dto: {
      ids: string[];
      motif: string;
      date: string;
      observation?: string;
      observations?: Record<string, string>;
    },
  ) {
    return this.volontaires.sortirPlusieurs(u, dto ?? ({} as never));
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/:id/sortie')
  sortir(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: { motif: string; date: string; observation?: string },
  ) {
    return this.volontaires.sortir(u, id, dto ?? ({} as never));
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/:id/reintegration')
  reintegrer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: { date: string; observation?: string },
  ) {
    return this.volontaires.reintegrer(u, id, dto ?? ({} as never));
  }

  /** Changer la date de sortie de plusieurs fiches (même population, département, motif, date). */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/dates-sortie')
  changerDatesSortie(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    b: {
      population?: string;
      departementId?: number | null;
      motif?: string | null;
      dateActuelle?: string;
      nouvelleDate?: string;
      essai?: boolean;
    },
  ) {
    return this.volontaires.changerDatesSortie(u, {
      population: String(b?.population ?? ''),
      departementId:
        typeof b?.departementId === 'number' ? b.departementId : null,
      motif: typeof b?.motif === 'string' && b.motif ? b.motif : null,
      dateActuelle: String(b?.dateActuelle ?? ''),
      nouvelleDate: String(b?.nouvelleDate ?? ''),
      essai: b?.essai !== false,
    });
  }

  /** Décisions sur les contrôles de la bourse, une par une ou en masse (cases cochées). */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/decisions-controles')
  deciderControles(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() b: { decisions?: unknown },
  ) {
    const actions = [
      'SORTIR',
      'VERIFIER',
      'DEUX_PERSONNES',
      'GARDER',
      'COMPLETER',
    ];
    const texte = (x: unknown) => (typeof x === 'string' ? x : undefined);
    const decisions = (Array.isArray(b?.decisions) ? b.decisions : [])
      .filter(
        (d): d is Record<string, unknown> =>
          !!d &&
          typeof d === 'object' &&
          typeof (d as Record<string, unknown>).id === 'string' &&
          actions.includes(String((d as Record<string, unknown>).action)),
      )
      .map((d) => ({
        action: d.action as
          'SORTIR' | 'VERIFIER' | 'DEUX_PERSONNES' | 'GARDER' | 'COMPLETER',
        id: String(d.id),
        autreId: texte(d.autreId),
        controle: texte(d.controle),
        motif: texte(d.motif),
        date: texte(d.date),
        note: texte(d.note)?.slice(0, 500),
        departementId:
          typeof d.departementId === 'number' ? d.departementId : undefined,
        categorie: texte(d.categorie),
        premierMois: texte(d.premierMois),
      }));
    return this.volontaires.deciderControles(u, { decisions });
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('volontaires/:id/verification')
  verifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: { controle: string; note: string },
  ) {
    return this.volontaires.verifier(u, id, dto ?? ({} as never));
  }

  /** Feuilles d'un fichier de bourse (avant de choisir celle à reprendre). */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/analyse')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  analyser(@UploadedFile() fichier?: Express.Multer.File) {
    return this.volontaires.analyser(this.classeur(fichier));
  }

  /**
   * Nouvelle liste des communautaires d'un département (DG, 12/11/2026) : ceux de la liste restent
   * ou entrent, les autres de ce département sortent. `essai=1` : le rapport, sans rien enregistrer.
   */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/remplacer-departement')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  remplacerDepartement(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('departementId') departementId: string,
    @Query('premierMois') premierMois: string,
    @Query('dateSortie') dateSortie: string,
    @Query('essai') essai: string,
    @Body() body: { memes?: string },
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    let memes: string[] = [];
    try {
      const v = JSON.parse(body?.memes || '[]') as unknown;
      if (Array.isArray(v))
        memes = v
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 5000);
    } catch {
      throw new BadRequestException('Confirmations illisibles.');
    }
    return this.volontaires.remplacerDepartement(
      u,
      this.classeur(fichier),
      fichier!.originalname,
      {
        departementId: Number(departementId) || 0,
        premierMois,
        dateSortie,
        memes,
        essai: essai === '1',
      },
    );
  }

  /**
   * Aligner le registre des volontaires sur la bourse payée d'un mois (DG, 12/11/2026 : septembre,
   * puis octobre). `essai=1` : le rapport, sans rien enregistrer.
   */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/aligner-bourse')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  alignerSurBourse(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('mois') mois: string,
    @Query('feuille') feuille: string,
    @Query('retraits') retraits: string | undefined,
    @Query('essai') essai: string,
    @Body() body: { memes?: string },
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    let memes: string[] = [];
    try {
      const v = JSON.parse(body?.memes || '[]') as unknown;
      if (Array.isArray(v))
        memes = v
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 5000);
    } catch {
      throw new BadRequestException('Confirmations illisibles.');
    }
    return this.volontaires.alignerSurBourse(
      u,
      this.classeur(fichier),
      fichier!.originalname,
      {
        mois,
        feuille,
        feuilleRetraits: retraits || undefined,
        memes,
        essai: essai === '1',
      },
    );
  }

  /**
   * Aligner le registre des communautaires sur un état de paiement mis à jour (DG, 13/11/2026), une
   * feuille par département lues ensemble. Corps : `feuilles` (noms), `memes` (paires confirmées),
   * `choix` (nouveaux : ajouter ou non, département, cycle). `essai=1` : le rapport seulement.
   */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/aligner-communautaires')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  alignerCommunautaires(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('mois') mois: string,
    @Query('retraits') retraits: string | undefined,
    @Query('essai') essai: string,
    @Body() body: { feuilles?: string; memes?: string; choix?: string },
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    const lire = (texte: string | undefined, quoi: string): unknown => {
      try {
        return JSON.parse(texte || 'null') as unknown;
      } catch {
        throw new BadRequestException(`${quoi} illisibles.`);
      }
    };
    const chaines = (v: unknown, max: number) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string').slice(0, max)
        : [];
    const brut = lire(body?.choix, 'Choix des nouveaux');
    const choix: Record<
      string,
      {
        ajouter?: boolean;
        departementId?: number | null;
        categorie?: string | null;
      }
    > = {};
    if (brut && typeof brut === 'object' && !Array.isArray(brut))
      for (const [k, x] of Object.entries(
        brut as Record<string, unknown>,
      ).slice(0, 20000)) {
        if (!x || typeof x !== 'object') continue;
        const c = x as Record<string, unknown>;
        choix[k] = {
          ...(typeof c.ajouter === 'boolean' ? { ajouter: c.ajouter } : {}),
          ...(c.departementId === null ||
          (typeof c.departementId === 'number' &&
            Number.isInteger(c.departementId))
            ? { departementId: c.departementId }
            : {}),
          ...(c.categorie === null || typeof c.categorie === 'string'
            ? { categorie: c.categorie }
            : {}),
        };
      }
    return this.volontaires.alignerCommunautaires(
      u,
      this.classeur(fichier),
      fichier!.originalname,
      {
        mois,
        feuilles: chaines(lire(body?.feuilles, 'Feuilles'), 100),
        feuilleRetraits: retraits || undefined,
        memes: chaines(lire(body?.memes, 'Confirmations'), 5000),
        choix,
        essai: essai === '1',
      },
    );
  }

  /**
   * Reprendre un mois déjà payé par le DG avant le système (août 2026) : le premier mois payé des
   * personnes de l'état recule à ce mois, sans sortie ni réintégration. Corps : `feuilles`, `memes`,
   * `choix` (absents du registre : ajouter ou non, département, cycle), `motif` des ajoutés.
   * `essai=1` : le rapport seulement.
   */
  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/reprendre-mois')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  reprendreMois(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('mois') mois: string,
    @Query('population') population: string,
    @Query('essai') essai: string,
    @Body()
    body: {
      feuilles?: string;
      memes?: string;
      choix?: string;
      motif?: string;
      nomsSansNom?: string;
    },
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    const lire = (texte: string | undefined, quoi: string): unknown => {
      try {
        return JSON.parse(texte || 'null') as unknown;
      } catch {
        throw new BadRequestException(`${quoi} illisibles.`);
      }
    };
    const chaines = (v: unknown, max: number) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string').slice(0, max)
        : [];
    const brut = lire(body?.choix, 'Choix des absents du registre');
    const choix: Record<
      string,
      {
        ajouter?: boolean;
        departementId?: number | null;
        categorie?: string | null;
      }
    > = {};
    if (brut && typeof brut === 'object' && !Array.isArray(brut))
      for (const [k, x] of Object.entries(
        brut as Record<string, unknown>,
      ).slice(0, 20000)) {
        if (!x || typeof x !== 'object') continue;
        const c = x as Record<string, unknown>;
        choix[k] = {
          ...(typeof c.ajouter === 'boolean' ? { ajouter: c.ajouter } : {}),
          ...(c.departementId === null ||
          (typeof c.departementId === 'number' &&
            Number.isInteger(c.departementId))
            ? { departementId: c.departementId }
            : {}),
          ...(c.categorie === null || typeof c.categorie === 'string'
            ? { categorie: c.categorie }
            : {}),
        };
      }
    return this.volontaires.reprendreMois(
      u,
      this.classeur(fichier),
      // Le nom arrive encodé en latin1 par le navigateur (« Août ») : remis en UTF-8
      Buffer.from(fichier!.originalname, 'latin1').toString('utf8'),
      {
        population,
        mois,
        feuilles: chaines(lire(body?.feuilles, 'Feuilles'), 100),
        memes: chaines(lire(body?.memes, 'Confirmations'), 5000),
        motifNouveaux: typeof body?.motif === 'string' ? body.motif : undefined,
        choix,
        nomsSansNom: Object.fromEntries(
          Object.entries(
            (lire(body?.nomsSansNom, 'Noms des lignes sans nom') ??
              {}) as Record<string, unknown>,
          )
            .filter((x): x is [string, string] => typeof x[1] === 'string')
            .slice(0, 2000),
        ),
        essai: essai === '1',
      },
    );
  }

  @Roles('CHEF_SERVICE', 'DG')
  @Post('volontaires/import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  importer(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('feuille') feuille: string,
    @Query('type') type: string,
    @Query('motif') motif: string | undefined,
    @Query('premierMois') premierMois: string | undefined,
    @Query('note') note: string | undefined,
    @Query('dateNote') dateNote: string | undefined,
    @Query('categorie') categorie: string | undefined,
    @Query('essai') essai: string,
    @Query('population') population: string | undefined,
    // Fiches déjà dans le registre : « VIDES » (compléter, par défaut) ou « NON » ; rubriques
    // dont la valeur du fichier remplace celle du registre (« dateNaissance,telephone »)
    @Query('miseAJour') miseAJour: string | undefined,
    @Query('remplacer') remplacer: string | undefined,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (
      type !== 'EN_POSTE' &&
      type !== 'SORTI' &&
      type !== 'NOTE' &&
      type !== 'MISE_A_JOUR'
    )
      throw new BadRequestException(
        'Type de liste : volontaires en poste, sortants, note de service ou mise à jour des fiches.',
      );
    if (!feuille)
      throw new BadRequestException('Choisissez la feuille à reprendre.');
    return this.volontaires.importer(
      u,
      this.classeur(fichier),
      fichier!.originalname,
      {
        feuille,
        type,
        motif: motif || undefined,
        premierMois: premierMois || undefined,
        noteReference: note || undefined,
        dateNote: dateNote || undefined,
        categorie: categorie || undefined,
        population: population || undefined,
        miseAJour: miseAJour === 'NON' ? 'NON' : 'VIDES',
        remplacer: (remplacer ?? '')
          .split(',')
          .map((x) => x.trim())
          .filter((x) => x in CHAMPS_MISE_A_JOUR),
        essai: essai === '1',
      },
    );
  }

  private classeur(fichier?: Express.Multer.File) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException('Choisissez un fichier Excel (.xlsx).');
    return fichier.buffer;
  }

  /* ------------------------------- Bottin de la solde ------------------------------- */
  // Deux volets (DG, 03/12/2026) : « bottin/… » pour les volontaires, « bottin/communautaires/… »
  // pour les communautaires. Chacun est une rubrique à part dans les droits : un compte peut
  // n'avoir que l'un des deux, et un import ne touche jamais l'autre liste.

  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin', 'bottin/communautaires'])
  moisBottin(@Req() req: Request) {
    return this.bottin.mois(voletDe(req));
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post(['bottin/import', 'bottin/communautaires/import'])
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  importerBottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Query('mois') mois: string,
    @Query('essai') essai: string | undefined,
    @UploadedFile() fichier?: Express.Multer.File,
  ) {
    if (!fichier || !/\.(xlsx|pdf)$/i.test(fichier.originalname))
      throw new BadRequestException(
        'Choisissez un fichier Excel (.xlsx) ou le PDF « Liste des agents pris en charge » de la Solde.',
      );
    return this.bottin.importer(u, fichier.buffer, fichier.originalname, {
      mois,
      essai: essai !== '0',
      population: voletDe(req),
    });
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Delete(['bottin/communautaires/mois/:mois', 'bottin/:mois'])
  supprimerBottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Param('mois') mois: string,
  ) {
    return this.bottin.supprimerMois(u, mois, voletDe(req));
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/pointage', 'bottin/communautaires/pointage'])
  pointage(@Req() req: Request) {
    return this.bottin.pointage(voletDe(req));
  }

  /** Un bottin importé revu : ses fichiers, chaque personne lue et la suite donnée. */
  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/mois/:mois', 'bottin/communautaires/mois/:mois'])
  async detailBottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Param('mois') mois: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (format !== 'xlsx' && format !== 'modele')
      return this.bottin.detailMois(
        mois,
        voletDe(req),
        DemandesBottinService.peutValider(u),
      );
    if (!/^\d{4}-\d{2}$/.test(mois))
      throw new BadRequestException('Mois du bottin invalide.');
    // Ce qu'a donné ce bottin, au modèle de la bourse : RETRAITS, puis à valider et refusées
    const doc = await this.demandesBottin.classeurRetraits(
      voletDe(req),
      mois,
      filtrePour(u, req.query),
    );
    if (format !== 'xlsx') return doc;
    const f = await this.demandesBottin.excelModele(doc);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.nom)}`,
    );
    return new StreamableFile(f.contenu);
  }

  /** Le fichier de la Solde tel qu'il a été déposé. */
  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/fichiers/:id', 'bottin/communautaires/fichiers/:id'])
  async fichierBottin(
    @Req() req: Request,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const f = await this.bottin.fichierImport(id, voletDe(req));
    await this.stockage.servir(res, 'justificatifs', f.fichier!, {
      nomAffiche: f.nomFichier,
    });
  }

  /** Sorties cochées : des demandes à valider par le contrôle, pas encore des sorties. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post(['bottin/sortie', 'bottin/communautaires/sortie'])
  sortirPointes(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Body()
    dto: {
      choix: { volontaireId: string; ligneId: number; statut?: string }[];
    },
  ) {
    return this.demandesBottin.demanderSorties(u, dto?.choix, voletDe(req));
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post(['bottin/ecart/:id', 'bottin/communautaires/ecart/:id'])
  ecarterBottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: { note: string },
  ) {
    return this.bottin.ecarter(u, id, dto?.note);
  }

  /** Pendant la saisie d'un ajout : la même personne est-elle déjà connue quelque part, et où ? */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Get('bottin/connus')
  connusDuBottin(
    @Query('nom') nom?: string,
    @Query('naissance') naissance?: string,
  ) {
    return this.demandesBottin.connus(nom ?? '', naissance || null);
  }

  /** Où en est tel nom ? Volontaires et communautaires, en bourse ou retirés (lecture). */
  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/situation', 'bottin/communautaires/situation'])
  situationBottin(@Query('q') q?: string) {
    return this.demandesBottin.situation(String(q ?? '').slice(0, 120));
  }

  /** Volontaires en poste, cherchés par le nom, pour le formulaire de retrait. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Get(['bottin/recherche', 'bottin/communautaires/recherche'])
  rechercherBottin(
    @Req() req: Request,
    @Query('q') q?: string,
    @Query('statut') statut?: string,
  ) {
    return this.demandesBottin.rechercher(
      String(q ?? '').slice(0, 120),
      voletDe(req),
      statut,
    );
  }

  /** Listes des formulaires : diplômes (comme la saisie des enrôlements), motifs d'un changement de département. */
  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/references', 'bottin/communautaires/references'])
  referencesBottin() {
    return this.demandesBottin.references();
  }

  /** Changement de département : une demande validée par le contrôle (motif et explication obligatoires). */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post(['bottin/transfert', 'bottin/communautaires/transfert'])
  @UseInterceptors(
    FileInterceptor('piece', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.originalname)),
    }),
  )
  demanderTransfert(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Body()
    dto: {
      volontaireId?: string;
      departementId?: string;
      etablissement?: string;
      motif?: string;
      explication?: string;
      date?: string;
    },
    @UploadedFile() piece?: Express.Multer.File,
  ) {
    return this.demandesBottin.demanderTransfert(
      u,
      dto ?? {},
      piece,
      voletDe(req),
    );
  }

  /** Réintégration d'un retiré : une demande validée par le contrôle (explication obligatoire). */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post(['bottin/reintegration', 'bottin/communautaires/reintegration'])
  @UseInterceptors(
    FileInterceptor('piece', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.originalname)),
    }),
  )
  demanderReintegration(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Body() dto: { volontaireId?: string; date?: string; explication?: string },
    @UploadedFile() piece?: Express.Multer.File,
  ) {
    return this.demandesBottin.demanderReintegration(
      u,
      dto ?? {},
      piece,
      voletDe(req),
    );
  }

  /** Retrait pour un autre motif que le bottin (déserteur, décès…) : une demande à valider. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post(['bottin/retrait', 'bottin/communautaires/retrait'])
  @UseInterceptors(
    FileInterceptor('piece', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, f, cb) =>
        cb(null, /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.originalname)),
    }),
  )
  demanderRetrait(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Body()
    dto: {
      volontaireId?: string;
      motif?: string;
      date?: string;
      explication?: string;
    },
    @UploadedFile() piece?: Express.Multer.File,
  ) {
    return this.demandesBottin.demanderRetrait(
      u,
      dto ?? {},
      piece,
      voletDe(req),
    );
  }

  /** Ajout d'un volontaire (jamais d'un communautaire), photos de présence et de prise de service facultatives. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'BUREAU_ETUDES', 'DG')
  @Post('bottin/ajout')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'presence', maxCount: 1 },
        { name: 'priseService', maxCount: 1 },
      ],
      {
        limits: { fileSize: 10 * 1024 * 1024 },
        fileFilter: (_req, f, cb) =>
          cb(null, /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.originalname)),
      },
    ),
  )
  demanderAjout(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: AjoutVolontaire,
    @UploadedFiles()
    photos: {
      presence?: Express.Multer.File[];
      priseService?: Express.Multer.File[];
    } = {},
  ) {
    return this.demandesBottin.demanderAjout(u, dto ?? {}, {
      presence: photos?.presence?.[0],
      priseService: photos?.priseService?.[0],
    });
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/demandes', 'bottin/communautaires/demandes'])
  demandesDuBottin(@Utilisateur() u: UtilisateurConnecte, @Req() req: Request) {
    return this.demandesBottin.liste(u, voletDe(req));
  }

  @Roles(...ROLES_CONTROLE)
  @Post(['bottin/demandes/decision', 'bottin/communautaires/demandes/decision'])
  deciderDemandes(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Body() dto: { ids?: number[]; decision?: string; note?: string },
  ) {
    return this.demandesBottin.decider(u, voletDe(req), dto ?? {});
  }

  @Roles(...ROLES_TRAITEMENT)
  @Delete(['bottin/demandes/:id', 'bottin/communautaires/demandes/:id'])
  retirerDemande(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.demandesBottin.retirer(u, id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get([
    'bottin/demandes/:id/photo/:quoi',
    'bottin/communautaires/demandes/:id/photo/:quoi',
  ])
  async photoDemande(
    @Param('id', ParseIntPipe) id: number,
    @Param('quoi') quoi: string,
    @Res() res: Response,
  ) {
    const nom = await this.demandesBottin.photo(id, quoi);
    await this.stockage.servir(res, 'justificatifs', nom);
  }

  /** Ajoutés, retraits ou payés aujourd'hui, au modèle de la bourse, filtrés : à l'écran (JSON) ou en Excel (?format=xlsx). */
  @Roles(...ROLES_TRAITEMENT)
  @Get(['bottin/listes/:liste', 'bottin/communautaires/listes/:liste'])
  async listeBottin(
    @Utilisateur() u: UtilisateurConnecte,
    @Req() req: Request,
    @Param('liste') liste: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const nom = nomListe(liste);
    // Au modèle de la bourse (« Bourse Octobre 2026 Final.xlsx ») : le document pour l'impression,
    // ou le classeur Excel
    const doc = await this.demandesBottin.classeurListe(
      nom,
      voletDe(req),
      filtrePour(u, req.query),
    );
    if (format !== 'xlsx') return doc;
    const f = await this.demandesBottin.excelModele(doc);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.nom)}`,
    );
    return new StreamableFile(f.contenu);
  }

  /* ------------------------------- Bourse ------------------------------- */

  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse')
  etats(@Query('population') population?: string) {
    return this.bourse.liste(population);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id')
  detail(
    @Param('id', ParseIntPipe) id: number,
    @Query('recherche') recherche?: string,
    @Query('departement') departement?: string,
    @Query('categorie') categorie?: string,
    @Query('page') page?: string,
    @Query('taille') taille?: string,
  ) {
    return this.bourse.detail(id, {
      recherche,
      departementId: entierOuRien(departement),
      categorie: categorie || undefined,
      page: entierOuRien(page),
      taille: entierOuRien(taille),
    });
  }

  /** Prépare ou recalcule l'état d'un mois. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('bourse')
  preparer(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() dto: { mois: string; population?: string },
  ) {
    return this.bourse.preparer(u, dto?.mois, dto?.population);
  }

  /** Les sortants du mois et leur incidence financière, pour la page. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/sortants')
  sortantsDuMois(@Param('id', ParseIntPipe) id: number) {
    return this.bourse.sortantsDuMois(id);
  }

  /** Les sortants du mois de cet état (bourse arrêtée ce mois-ci), avec leur motif en clair. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/sortants/excel')
  async sortantsExcel(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
  ) {
    const { nom, contenu } = await this.bourse.sortantsExcel(
      id,
      policeDocument(police),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Ce que « Recalculer » changerait, sans rien enregistrer. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('bourse/:id/apercu')
  apercuRecalcul(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bourse.apercuRecalcul(u, id);
  }

  /** Les contrôles remis à jour, sans toucher aux lignes ni aux montants. */
  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Post('bourse/:id/controles')
  controlesAJour(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bourse.controlesAJour(u, id);
  }

  @Roles('DG')
  @Post('bourse/:id/validation')
  valider(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bourse.valider(u, id);
  }

  @Roles('DG')
  @Post('bourse/:id/reouverture')
  rouvrir(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { motif: string },
  ) {
    return this.bourse.rouvrir(u, id, dto?.motif);
  }

  @Roles('CHEF_SERVICE', 'DIRECTEUR', 'DG')
  @Delete('bourse/:id')
  supprimer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bourse.supprimer(u, id);
  }

  /** État de paiement au modèle officiel, pour l'impression (PDF). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/etat-paiement')
  etatPaiement(@Param('id', ParseIntPipe) id: number) {
    return this.bourse.etatPaiement(id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/word')
  async word(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
    @Query('orientation') orientation?: string,
    @Query('recap') recap?: string,
  ) {
    // ?recap=1 : le récapitulatif seul (13/11/2026)
    const { nom, contenu } = await this.bourse.word(
      id,
      policeDocument(police),
      orientationDocument(orientation),
      recap === '1',
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${nom}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Payés deux fois : inscrits deux fois, ou payés aussi sur l'autre liste (une ligne par paire). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/payes-deux-fois')
  payesDeuxFois(@Param('id', ParseIntPipe) id: number) {
    return this.bourse.payesDeuxFois(id);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/payes-deux-fois/excel')
  async payesDeuxFoisExcel(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
  ) {
    const { nom, contenu } = await this.bourse.payesDeuxFoisExcel(
      id,
      policeDocument(police),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${nom}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Fiche de prise en charge : ses données, pour l'impression (PDF) au modèle du cabinet. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/prise-en-charge/donnees')
  ficheDonnees(@Param('id', ParseIntPipe) id: number) {
    return this.bourse.ficheDonnees(id);
  }

  /** Fiche de prise en charge en Word, au modèle du cabinet. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/prise-en-charge/word')
  async ficheWord(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
  ) {
    const { nom, contenu } = await this.bourse.ficheWord(
      id,
      policeDocument(police),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Fiche de prise en charge : département × cycle, montants mensuel, trimestriel, annuel. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/prise-en-charge')
  async priseEnCharge(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
  ) {
    const { nom, contenu } = await this.bourse.priseEnChargeExcel(
      id,
      policeDocument(police),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('bourse/:id/excel')
  async excel(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Query('police') police?: string,
    @Query('recap') recap?: string,
  ) {
    // ?recap=1 : le RECAP seul, sans les listes (13/11/2026)
    const { nom, contenu } = await this.bourse.excel(
      id,
      policeDocument(police),
      recap === '1',
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${nom}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }
}

/** Filtres de la liste lus dans l'adresse (comme l'écran, sans page). */
function filtresListe(q: Record<string, string | undefined>) {
  const n = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  return {
    population: q.population,
    vague:
      q.vague === undefined || q.vague === ''
        ? undefined
        : q.vague === 'aucune'
          ? null
          : Number(q.vague),
    recherche: q.recherche,
    statut: q.statut || undefined,
    departementId: n(q.departement),
    categorie: q.categorie || undefined,
    motif: q.motif || undefined,
  };
}
