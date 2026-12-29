import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { classeurEnroles, ETAPES_ENROLE } from './export-enroles';
import {
  excelListe,
  wordListe,
  type ListeExportee,
} from '../common/export-liste';
import {
  Roles,
  ROLES_CONTROLE,
  saisieSeule,
  MESSAGE_SAISIE_SEULE,
  ROLES_TRAITEMENT,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import {
  CYCLES_ENROLEMENT,
  DIPLOMES_ENROLEMENT,
  EnrolementService,
  SPECIALITES_ENROLEMENT,
  type EnroleDto,
} from './enrolement.service';
import {
  OriginesEnrolementService,
  voitOrigine,
} from './origines-enrolement.service';

/** La fiche d'un enrôlé sans son origine (comptes hors DGRHAS). */
function masquerOrigine<T>(f: T): T {
  const x = f as unknown as Record<string, unknown> | undefined;
  return x && typeof x === 'object' && 'origineBrute' in x
    ? ({ ...x, origineBrute: null } as T)
    : f;
}

@Controller('enrolement')
export class EnrolementController {
  constructor(
    private readonly service: EnrolementService,
    private readonly origines: OriginesEnrolementService,
  ) {}

  @Roles(...ROLES_TRAITEMENT)
  @Get('diplomes')
  diplomes() {
    return Object.entries(DIPLOMES_ENROLEMENT).map(([code, d]) => ({
      code,
      ...d,
    }));
  }

  /** Cycles, et spécialités proposées dans la saisie (liste déroulante). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('referentiel')
  referentiel() {
    return { cycles: CYCLES_ENROLEMENT, specialites: SPECIALITES_ENROLEMENT };
  }

  /* ------------------------------ Campagnes ------------------------------ */

  @Roles(...ROLES_TRAITEMENT)
  @Get('campagnes')
  campagnes() {
    return this.service.listeCampagnes();
  }

  @Roles('DG')
  @Post('campagnes')
  ouvrir(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    dto: {
      annee: number;
      anneeScolaire?: string;
      quota?: number;
      enveloppe?: number;
      placesParCycle?: Record<string, number>;
      montantsParCycle?: Record<string, number>;
      observation?: string | null;
    },
  ) {
    return this.service.enregistrerCampagne(u, null, dto);
  }

  @Roles('DG')
  @Put('campagnes/:id')
  modifierCampagne(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    dto: {
      annee: number;
      anneeScolaire?: string;
      quota?: number;
      enveloppe?: number;
      placesParCycle?: Record<string, number>;
      montantsParCycle?: Record<string, number>;
      ouverte?: boolean;
      observation?: string | null;
    },
  ) {
    return this.service.enregistrerCampagne(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('campagnes/:id/compteurs')
  compteurs(@Param('id', ParseIntPipe) id: number) {
    return this.service.compteurs(id);
  }

  /* ------------------------------ Commission ------------------------------ */

  @Roles(...ROLES_TRAITEMENT)
  @Get('membres')
  membres(@Query('campagne', ParseIntPipe) campagne: number) {
    return this.service.listeMembres(campagne);
  }

  @Roles('DG')
  @Post('membres')
  ajouterMembre(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    dto: {
      campagneId: number;
      nom: string;
      fonction?: string | null;
      places: number;
    },
  ) {
    return this.service.enregistrerMembre(u, null, dto);
  }

  @Roles('DG')
  @Put('membres/:id')
  modifierMembre(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body()
    dto: {
      campagneId: number;
      nom: string;
      fonction?: string | null;
      places: number;
    },
  ) {
    return this.service.enregistrerMembre(u, id, dto);
  }

  @Roles('DG')
  @Delete('membres/:id')
  retirerMembre(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
  ) {
    return this.service.supprimerMembre(u, id);
  }

  /* ------------------------------- Dossiers ------------------------------- */

  @Roles(...ROLES_TRAITEMENT)
  @Get('dossiers')
  async dossiers(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne', ParseIntPipe) campagne: number,
    @Query('etat') etat?: string,
    @Query('recherche') recherche?: string,
    @Query('diplome') diplome?: string,
    @Query('departement') departement?: string,
    @Query('origine') origine?: string,
  ) {
    // Compte de saisie seule : seulement l'étape « à contrôler »
    if (saisieSeule(u)) {
      if (etat && etat !== 'A_CONTROLER')
        throw new ForbiddenException(MESSAGE_SAISIE_SEULE);
      etat = 'A_CONTROLER';
    }
    const liste = await this.service.liste({
      campagneId: campagne,
      etat: etat || undefined,
      recherche,
      diplome: diplome || undefined,
      departementId: Number(departement) || undefined,
    });
    // L'origine (qui a recommandé) : pour la DGRHAS seulement (DG, 16/11/2026)
    if (!voitOrigine(u))
      return liste.map((e) => ({ ...e, origineBrute: null, origine: null }));
    const parEnrole = await this.origines.libellesParEnrole(campagne);
    return liste
      .map((e) => ({ ...e, origine: parEnrole.get(e.id) ?? null }))
      .filter(
        (e) =>
          !origine ||
          (origine === 'SANS' ? !e.origine : e.origine?.cle === origine),
      );
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('dossiers/:id/fiche')
  async fiche(@Utilisateur() u: UtilisateurConnecte, @Param('id') id: string) {
    const f = await this.service.fiche(id);
    return voitOrigine(u) ? f : masquerOrigine(f);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Get('doublons')
  doublons(
    @Query('nom') nom: string,
    @Query('naissance') naissance?: string,
    @Query('exclure') exclure?: string,
  ) {
    return this.service.doublons(
      nom ?? '',
      naissance || null,
      exclure || undefined,
    );
  }

  @Roles(...ROLES_TRAITEMENT)
  @Post('dossiers')
  creer(@Utilisateur() u: UtilisateurConnecte, @Body() dto: EnroleDto) {
    return this.service.creer(u, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Put('dossiers/:id')
  modifier(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body() dto: EnroleDto,
  ) {
    return this.service.modifier(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Put('dossiers/:id/placement')
  placer(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
    @Body()
    dto: { departementRetenuId?: number | null; etablissement?: string | null },
  ) {
    return this.service.placer(u, id, dto);
  }

  @Roles(...ROLES_TRAITEMENT)
  @Delete('dossiers/:id')
  supprimer(@Utilisateur() u: UtilisateurConnecte, @Param('id') id: string) {
    return this.service.supprimer(u, id);
  }

  @Roles(...ROLES_CONTROLE)
  @Post('controler')
  controler(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { ids: string[]; conforme: boolean; remarque?: string },
  ) {
    return this.service.controler(
      u,
      body?.ids ?? [],
      !!body?.conforme,
      body?.remarque,
    );
  }

  /** Dossiers qui ressemblent à un recruté, un volontaire ou un enrôlé d'avant (06/11/2026). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('deja-connus')
  dejaConnus(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne', ParseIntPipe) campagne: number,
  ) {
    if (saisieSeule(u)) throw new ForbiddenException(MESSAGE_SAISIE_SEULE);
    return this.service.dejaConnus(campagne);
  }

  /** Les écartés : non retenus parce que déjà connus ailleurs, avec où (12/11/2026). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('ecartes')
  ecartes(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne', ParseIntPipe) campagne: number,
  ) {
    if (saisieSeule(u)) throw new ForbiddenException(MESSAGE_SAISIE_SEULE);
    return this.service.ecartes(campagne);
  }

  /** Remettre des écartés parmi les retenus : pas la même personne, ou gardés malgré tout. */
  @Roles(...ROLES_CONTROLE)
  @Post('ecartes/remettre')
  remettreEcartes(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    body: { ids: string[]; raison: 'DIFFERENT' | 'GARDER'; motif?: string },
  ) {
    if (!['DIFFERENT', 'GARDER'].includes(body?.raison))
      throw new BadRequestException('Raison inconnue.');
    return this.service.remettreEcartes(
      u,
      Array.isArray(body?.ids) ? body.ids.map(String) : [],
      body.raison,
      body.motif,
    );
  }

  /**
   * Liste des retenus (avec l'âge) ou des écartés : `json` pour la page d'impression (PDF), `excel`
   * ou `word` à télécharger, avec la mention « Généré par le Système d'Information… ».
   */
  @Roles(...ROLES_TRAITEMENT)
  @Get('listes/:quoi/:format')
  async listeEnrolement(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('quoi') quoi: string,
    @Param('format') format: string,
    @Query('campagne', ParseIntPipe) campagne: number,
    @Res() res: Response,
  ) {
    // (compte de saisie seule : seulement la liste « à contrôler »)
    if (saisieSeule(u) && quoi !== 'a-controler')
      throw new ForbiddenException(MESSAGE_SAISIE_SEULE);
    if (
      quoi !== 'retenus' &&
      quoi !== 'ecartes' &&
      quoi !== 'non-retenus' &&
      quoi !== 'a-controler' &&
      quoi !== 'a-decider'
    )
      throw new BadRequestException('Liste inconnue.');
    const brut = await this.service.listeEnrolement(campagne, quoi);
    // L'origine (qui a recommandé) : pour la DGRHAS seulement (DG, 16/11/2026)
    const avecOrigine = voitOrigine(u);
    const parEnrole = avecOrigine
      ? await this.origines.libellesParEnrole(campagne)
      : new Map<string, { libelle: string }>();
    const l = {
      ...brut,
      lignes: (brut.lignes as { id?: string }[]).map((x) => ({
        ...x,
        origine: avecOrigine
          ? ((x.id && parEnrole.get(x.id)?.libelle) ?? null)
          : undefined,
      })),
    };
    if (format === 'json') return res.json(l);
    if (format !== 'excel' && format !== 'word')
      throw new BadRequestException('Format inconnu.');
    const ecartes = quoi === 'ecartes';
    const nonRetenus = quoi === 'non-retenus';
    const enCours = quoi === 'a-controler' || quoi === 'a-decider';
    const aDecider = quoi === 'a-decider';
    const lignes = l.lignes as unknown as Record<
      string,
      string | number | boolean | null
    >[];
    const colonnes: [string, string, number][] = enCours
      ? [
          ['N°', 'n', 6],
          ['Noms et prénoms', 'nom', 32],
          ['Date de naissance', 'naissance', 12],
          ['Âge', 'age', 6],
          ['Lieu de naissance', 'lieu', 16],
          ['Diplôme', 'diplome', 20],
          ['Promotion', 'promotion', 10],
          ['Cycle', 'cycle', 14],
          ['Spécialité', 'specialite', 16],
          ['Département souhaité 1', 'souhaite1', 15],
          ['Département souhaité 2', 'souhaite2', 15],
          ['Département souhaité 3', 'souhaite3', 15],
          ['Téléphone', 'telephone', 14],
          ['Observation', 'observation', 20],
          ['Saisi par', 'saisiePar', 18],
          ...(aDecider
            ? ([['Contrôlé par', 'controlePar', 18]] as [
                string,
                string,
                number,
              ][])
            : []),
          ['Remarque du contrôle', 'remarque', 24],
          ...(avecOrigine
            ? ([['Origine', 'origine', 18]] as [string, string, number][])
            : []),
        ]
      : nonRetenus
        ? [
            ['N°', 'n', 6],
            ['Noms et prénoms', 'nom', 32],
            ['Date de naissance', 'naissance', 12],
            ['Âge', 'age', 6],
            ['Diplôme', 'diplome', 20],
            ['Promotion', 'promotion', 10],
            ['Cycle', 'cycle', 14],
            ['Spécialité', 'specialite', 16],
            ['Département souhaité 1', 'souhaite1', 15],
            ['Département souhaité 2', 'souhaite2', 15],
            ['Département souhaité 3', 'souhaite3', 15],
            ['Motif (où il est déjà connu)', 'motif', 46],
            ['Observation saisie', 'observation', 18],
            ['Décidé par', 'decision', 22],
            ...(avecOrigine
              ? ([['Origine', 'origine', 18]] as [string, string, number][])
              : []),
          ]
        : ecartes
          ? [
              ['N°', 'n', 6],
              ['Noms et prénoms', 'nom', 30],
              ['Date de naissance', 'naissance', 12],
              ['Âge', 'age', 6],
              ['Diplôme', 'diplome', 18],
              ['Trouvé dans', 'source', 22],
              ['Statut', 'statut', 24],
              ['Établissement', 'etablissement', 24],
              ['Département', 'departement', 16],
              ['Correspondance', 'correspondance', 13],
              ['Motif', 'motif', 26],
              ...(avecOrigine
                ? ([['Origine', 'origine', 18]] as [string, string, number][])
                : []),
            ]
          : [
              ['N°', 'n', 6],
              ['Noms et prénoms', 'nom', 32],
              ['Date de naissance', 'naissance', 12],
              ['Âge', 'age', 6],
              ['Lieu de naissance', 'lieu', 16],
              ['Diplôme', 'diplome', 20],
              ['Promotion', 'promotion', 10],
              ['Cycle', 'cycle', 14],
              ['Spécialité', 'specialite', 16],
              ['Département souhaité 1', 'souhaite1', 15],
              ['Département souhaité 2', 'souhaite2', 15],
              ['Département souhaité 3', 'souhaite3', 15],
              ['Département retenu', 'departement', 18],
              ['Établissement', 'etablissement', 26],
              ...(avecOrigine
                ? ([['Origine', 'origine', 18]] as [string, string, number][])
                : []),
            ];
    const colAge = colonnes.findIndex(([, k]) => k === 'age');
    const liste: ListeExportee = {
      titre: l.titre,
      sousTitre: l.sousTitre,
      entetes: colonnes.map(([t]) => t),
      largeurs: colonnes.map(([, , w]) => w),
      nombres: [0, colAge],
      nomFeuille: aDecider
        ? 'À décider'
        : enCours
          ? 'À contrôler'
          : nonRetenus
            ? 'Non retenus'
            : ecartes
              ? 'Écartés'
              : 'Retenus',
      lignes: lignes.map((x, i) =>
        colonnes.map(([, k]) =>
          k === 'n'
            ? i + 1
            : k === 'source' && x.autres
              ? `${String(x.source)} (+${Number(x.autres)} autre(s))`
              : typeof x[k] === 'boolean'
                ? null
                : (x[k] ?? null),
        ),
      ),
      rouges: lignes.flatMap((x, i) =>
        x.horsLimite ? [[i, colAge] as [number, number]] : [],
      ),
      fin: `Arrêtée la présente liste à ${lignes.length.toLocaleString('fr-FR')} ${enCours ? 'dossier(s)' : nonRetenus ? 'non retenu(s)' : ecartes ? 'écarté(s)' : 'retenu(s)'}.`,
    };
    const contenu =
      format === 'excel' ? await excelListe(liste) : await wordListe(liste);
    const nom = `${aDecider ? 'A decider' : enCours ? 'A controler' : nonRetenus ? 'Non retenus' : ecartes ? 'Ecartes' : 'Retenus'} enrolement ${new Date().toLocaleDateString('fr-FR').replaceAll('/', '-')}.${format === 'excel' ? 'xlsx' : 'docx'}`;
    res.setHeader(
      'Content-Type',
      format === 'excel'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(nom)}`,
    );
    res.send(contenu);
  }

  /** Envoyer des dossiers dans une autre note (lycée, collège, primaire, préscolaire) ou à la règle. */
  @Roles(...ROLES_TRAITEMENT)
  @Post('dossiers/note')
  changerNote(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    body: { ids: string[]; cible: string | null; specialite?: string | null },
  ) {
    // (compte de saisie seule : il saisit, il ne change pas la note d'un dossier)
    if (saisieSeule(u))
      throw new ForbiddenException(
        'Votre compte saisit les dossiers : le changement de note se fait au contrôle.',
      );
    return this.service.changerNote(
      u,
      Array.isArray(body?.ids) ? body.ids.map(String) : [],
      body?.cible ? String(body.cible) : null,
      body?.specialite ? String(body.specialite).slice(0, 120) : null,
    );
  }

  /** Spécialité de dossiers choisis ; vide : la règle (préscolaire, primaire). */
  @Roles(...ROLES_TRAITEMENT)
  @Post('dossiers/specialite')
  ecrireSpecialite(
    @Utilisateur() u: UtilisateurConnecte,
    @Body() body: { ids: string[]; specialite?: string | null },
  ) {
    return this.service.ecrireSpecialite(
      u,
      Array.isArray(body?.ids) ? body.ids.map(String) : [],
      body?.specialite ? String(body.specialite).slice(0, 120) : null,
    );
  }

  /** Spécialités proposées (liste de référence et celles déjà écrites dans la campagne). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('specialites')
  specialitesConnues(@Query('campagne', ParseIntPipe) campagne: number) {
    return this.service.specialitesConnues(campagne);
  }

  @Roles(...ROLES_CONTROLE)
  @Post('deja-connus')
  trancherDejaConnu(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    body: {
      ids: string[];
      decision: 'ECARTER' | 'DIFFERENT' | 'GARDER';
      motif?: string;
    },
  ) {
    if (!['ECARTER', 'DIFFERENT', 'GARDER'].includes(body?.decision))
      throw new BadRequestException('Décision inconnue.');
    return this.service.trancherDejaConnu(
      u,
      Array.isArray(body?.ids) ? body.ids.map(String) : [],
      body.decision,
      body.motif,
    );
  }

  @Roles('DG')
  @Post('decider')
  decider(
    @Utilisateur() u: UtilisateurConnecte,
    @Body()
    body: { ids: string[]; decision: 'RETENU' | 'NON_RETENU'; motif?: string },
  ) {
    if (body?.decision !== 'RETENU' && body?.decision !== 'NON_RETENU')
      throw new BadRequestException(
        'Décision attendue : retenu ou non retenu.',
      );
    return this.service.decider(u, body.ids ?? [], body.decision, body.motif);
  }

  @Roles('DG')
  @Post('dossiers/:id/annuler-decision')
  annulerDecision(
    @Utilisateur() u: UtilisateurConnecte,
    @Param('id') id: string,
  ) {
    return this.service.annulerDecision(u, id);
  }

  @Roles('CHEF_SERVICE', 'DG')
  @Post('import')
  @UseInterceptors(
    FileInterceptor('fichier', { limits: { fileSize: 40 * 1024 * 1024 } }),
  )
  importer(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne', ParseIntPipe) campagne: number,
    @Query('essai') essai: string,
    @UploadedFile() fichier?: Express.Multer.File,
    // Feuilles choisies et décisions prises sur l'essai (06/11/2026), en champs du formulaire
    @Body() corps?: { feuilles?: string; decisions?: string },
  ) {
    if (!fichier || !/\.xlsx$/i.test(fichier.originalname))
      throw new BadRequestException(
        'Choisissez la liste Excel (.xlsx) des dossiers déposés.',
      );
    const lire = <T>(v: string | undefined, defaut: T): T => {
      try {
        return v ? (JSON.parse(v) as T) : defaut;
      } catch {
        throw new BadRequestException('Décisions de l’import illisibles.');
      }
    };
    const feuilles = lire<string[] | null>(corps?.feuilles, null);
    const decisions = lire<Record<string, string>>(corps?.decisions, {});
    return this.service.importer(
      u,
      campagne,
      fichier.buffer,
      essai === '1',
      Array.isArray(feuilles) ? feuilles.map(String) : null,
      decisions && typeof decisions === 'object' ? decisions : {},
    );
  }

  /** Statistiques de l'enrôlement : cycle et diplôme, spécialités du collège et du lycée. */
  @Roles(...ROLES_TRAITEMENT)
  @Get('statistiques')
  statistiques(
    @Query('campagne', ParseIntPipe) campagne: number,
    @Query('parmi') parmi?: string,
  ) {
    return this.service.statistiques(
      campagne,
      parmi === 'reste' ? 'reste' : 'tous',
    );
  }

  /** Les mêmes statistiques en Excel (une feuille). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('statistiques/excel')
  async statistiquesExcel(
    @Query('campagne', ParseIntPipe) campagne: number,
    @Query('parmi') parmi: string | undefined,
    @Res() res: Response,
  ) {
    const s = await this.service.statistiques(
      campagne,
      parmi === 'reste' ? 'reste' : 'tous',
    );
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Statistiques');
    const titre = (t: string) => {
      ws.addRow([]);
      ws.addRow([t]).font = { bold: true, size: 12 };
    };
    const entete = (cols: string[]) => {
      const r = ws.addRow(cols);
      r.font = { bold: true };
      r.eachCell((c) => {
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFE6F0EA' },
        };
        c.border = { bottom: { style: 'thin' } };
      });
    };
    ws.addRow([
      `ENRÔLEMENT ${s.campagne.annee} (${s.campagne.anneeScolaire}) — STATISTIQUES`,
    ]).font = { bold: true, size: 13 };
    titre('1. Par cycle et diplôme');
    entete([
      'Cycle',
      'Diplôme',
      'Base générale',
      'Affectés',
      'Non retenus',
      'Reste à affecter',
    ]);
    for (const l of s.parDiplome)
      ws.addRow([
        l.cycle,
        l.diplome,
        l.total,
        l.affectes,
        l.nonRetenus,
        l.reste,
      ]);
    ws.addRow([
      'Total',
      '',
      s.total.total,
      s.total.affectes,
      s.total.nonRetenus,
      s.total.reste,
    ]).font = { bold: true };
    const parmiTexte =
      s.parmi === 'reste' ? 'reste à affecter' : 'tous les dossiers';
    for (const [t, b] of [
      [`2. Spécialités du collège (${parmiTexte})`, s.college],
      [`3. Spécialités du lycée (${parmiTexte})`, s.lycee],
    ] as const) {
      titre(t);
      entete(['Spécialité', ...b.colonnes, 'Cumul']);
      for (const l of b.lignes)
        ws.addRow([l.specialite, ...l.valeurs, l.cumul]);
      ws.addRow([
        'Total',
        ...b.colonnes.map((_, i) =>
          b.lignes.reduce((a, l) => a + l.valeurs[i], 0),
        ),
        b.lignes.reduce((a, l) => a + l.cumul, 0),
      ]).font = { bold: true };
    }
    // Face à l'enveloppe (DG, 06/11/2026)
    titre(`4. Face à l’enveloppe de bourse (${s.budget.mois} mois)`);
    entete([
      'Cycle',
      'Dossiers',
      'Places prévues',
      'Bourse par mois',
      'Coût si tous',
    ]);
    for (const l of s.budget.parCycle)
      ws.addRow([l.cycle, l.dossiers, l.places || '', l.bourse, l.coutTous]);
    ws.addRow(['Total', '', '', '', s.budget.coutTous]).font = { bold: true };
    ws.addRow(['Enveloppe', '', '', '', s.budget.enveloppe || 'non fixée']);
    if (s.budget.ecart !== null)
      ws.addRow([
        s.budget.ecart >= 0 ? 'Reste' : 'Dépassement',
        '',
        '',
        '',
        Math.abs(s.budget.ecart),
      ]).font = { bold: true };
    ws.columns = [
      { width: 24 },
      { width: 26 },
      { width: 16 },
      { width: 12 },
      { width: 13 },
      { width: 17 },
    ];
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`Statistiques enrôlement ${s.campagne.annee}.xlsx`)}`,
    );
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** Base des enrôlés (ou une étape) en Excel, bien présentée (07/11/2026). */
  @Roles(...ROLES_TRAITEMENT)
  @Get('dossiers/excel')
  async excel(
    @Utilisateur() u: UtilisateurConnecte,
    @Query('campagne', ParseIntPipe) campagne: number,
    @Query('etat') etat: string | undefined,
    @Res() res: Response,
  ) {
    const c = await this.service.campagne(campagne);
    const liste = await this.service.liste({
      campagneId: campagne,
      etat: etat || undefined,
    });
    const avecOrigine = voitOrigine(u);
    const parEnrole = avecOrigine
      ? await this.origines.libellesParEnrole(campagne)
      : new Map<string, { libelle: string }>();
    const nonRetenus = etat === 'NON_RETENU';
    const motifs = nonRetenus
      ? await this.service.motifsNonRetenus(campagne, liste)
      : new Map<string, string>();
    const titre = `${nonRetenus ? 'NON RETENUS' : 'BASE DES ENRÔLÉS'} — ENRÔLEMENT ${c.annee} (${c.anneeScolaire})`;
    const tampon = await classeurEnroles(
      liste.map((e) => ({
        nom: e.nomComplet,
        dateNaissance: e.dateNaissance,
        ...this.service.ageDe(e.dateNaissance, c.annee),
        lieuNaissance: e.lieuNaissance,
        diplome: e.diplomeLibelle,
        promotion: e.promotion,
        cycle: e.cycle,
        specialite: e.specialite,
        souhaites: e.departementsSouhaitesNoms.join(', '),
        retenu: e.departementRetenu,
        etablissement: e.etablissement,
        telephone: e.telephone,
        origine: avecOrigine ? (parEnrole.get(e.id)?.libelle ?? null) : null,
        origineEcrite: avecOrigine ? e.origineBrute : null,
        membre: e.membre,
        etat: e.etat,
        motif: motifs.get(e.id) ?? null,
        observation: e.observation,
      })),
      {
        titre,
        nonRetenus,
        filtres: etat
          ? `étape : ${ETAPES_ENROLE[etat] ?? etat}`
          : 'toutes les étapes',
        par: u.nom,
      },
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Enrolement ${c.annee}${nonRetenus ? ' - non retenus' : ''}.xlsx"`,
    );
    res.send(tampon);
  }
}
