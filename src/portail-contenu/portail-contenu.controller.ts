import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Repository } from 'typeorm';
import {
  Public,
  Roles,
  Utilisateur,
  type UtilisateurConnecte,
} from '../auth/auth';
import { NOM_SUR, StockageService, typeReel } from '../common/stockage';
import { JournalService } from '../core/core.service';
import { Parametre } from '../entities';

/**
 * Contenu du site public (/portail) saisi dans le système (DG, vocal du 05/12/2026) : présentation,
 * mot du directeur général, actualités et communiqués, coordonnées du siège et des directions
 * départementales. Publié tout de suite, sans toucher au code. Pas de chiffres sur le portail : le DG
 * préfère les garder dans le système.
 *
 * Gardé dans la table des paramètres (clé PORTAIL_CONTENU, en JSON), hors de la page Paramètres.
 */
const CLE = 'PORTAIL_CONTENU';

export const TYPES_ACTUALITE = [
  'Communiqué',
  'Note de service',
  'Actualité',
  'Avis',
] as const;

class MotDto {
  @IsOptional() @IsString() @MaxLength(150) nom: string;
  @IsOptional() @IsString() @MaxLength(200) titre: string;
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(4000, { each: true })
  texte: string[];
}

class ActualiteDto {
  @IsString() @MaxLength(40) id: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Date d’une actualité : choisissez un jour.',
  })
  date: string;
  @IsIn(TYPES_ACTUALITE) type: (typeof TYPES_ACTUALITE)[number];
  @IsString() @MaxLength(250) titre: string;
  @IsString() @MaxLength(800) resume: string;
  /** Image de l'actualité (nom rendu par « portail-contenu/image »), facultative. */
  @IsOptional()
  @Matches(NOM_SUR, { message: 'Image d’une actualité : envoyez-la de nouveau.' })
  image?: string | null;
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(4000, { each: true })
  texte: string[];
}

class ContactDto {
  @IsOptional() @IsString() @MaxLength(300) adresse: string;
  @IsOptional() @IsString() @MaxLength(100) boitePostale: string;
  @IsOptional() @IsString() @MaxLength(100) telephone: string;
  @IsOptional() @IsString() @MaxLength(150) courriel: string;
  @IsOptional() @IsString() @MaxLength(200) horaires: string;
}

class DepartementDto {
  @IsString() @MaxLength(80) departement: string;
  @IsOptional() @IsString() @MaxLength(300) adresse: string;
  @IsOptional() @IsString() @MaxLength(100) telephone: string;
}

class ContenuDto {
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(4000, { each: true })
  presentation: string[];
  @ValidateNested() @Type(() => MotDto) motDuDirecteur: MotDto;
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => ActualiteDto)
  actualites: ActualiteDto[];
  @ValidateNested() @Type(() => ContactDto) contact: ContactDto;
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DepartementDto)
  departements: DepartementDto[];
}

/** Ce que lit le site : les textes vides sont null (le site affiche « à compléter »). */
export interface ContenuPortail {
  presentation: string[];
  motDuDirecteur: { nom: string | null; titre: string | null; texte: string[] };
  actualites: {
    id: string;
    date: string;
    type: string;
    titre: string;
    resume: string;
    texte: string[];
    /** Nom de l'image dans le stockage (dossier « portail »), servie par /portail/contenu/image/:nom. */
    image?: string | null;
  }[];
  contact: {
    adresse: string | null;
    boitePostale: string | null;
    telephone: string | null;
    courriel: string | null;
    horaires: string | null;
  };
  departements: {
    departement: string;
    adresse: string | null;
    telephone: string | null;
  }[];
  modifieLe?: string;
  modifiePar?: string;
}

const VIDE: ContenuPortail = {
  presentation: [],
  motDuDirecteur: { nom: null, titre: null, texte: [] },
  actualites: [],
  contact: {
    adresse: null,
    boitePostale: null,
    telephone: null,
    courriel: null,
    horaires: null,
  },
  departements: [],
};

const texte = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : null;
const paragraphes = (v: unknown) =>
  Array.isArray(v)
    ? v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
    : [];

@Injectable()
export class PortailContenuService {
  constructor(
    @InjectRepository(Parametre) private readonly repo: Repository<Parametre>,
    private readonly journal: JournalService,
    readonly stockage: StockageService,
  ) {}

  /**
   * Garde l'image d'une actualité (DG, 09/12/2026) : une photo JPEG, PNG ou WebP, rien d'autre (un
   * PDF ou une photo HEIC ne s'affichent pas dans tous les navigateurs). Elle n'est publiée qu'à
   * l'enregistrement du contenu.
   */
  async deposerImage(f?: Express.Multer.File) {
    if (!f?.buffer?.length)
      throw new BadRequestException('Choisissez une image (photo JPEG, PNG ou WebP).');
    const type = typeReel(f.buffer);
    if (!type || !['image/jpeg', 'image/png', 'image/webp'].includes(type))
      throw new BadRequestException(
        `« ${f.originalname.slice(0, 80)} » n’est pas une photo JPEG, PNG ou WebP : enregistrez-la dans l’un de ces formats.`,
      );
    return { image: await this.stockage.enregistrer('portail', f) };
  }

  /** Le contenu enregistré (relu en base : une seule ligne, lue par sa clé). */
  async lire(): Promise<ContenuPortail> {
    const p = await this.repo.findOneBy({ cle: CLE });
    if (!p) return { ...VIDE };
    try {
      return { ...VIDE, ...(JSON.parse(p.valeur) as ContenuPortail) };
    } catch {
      return VIDE;
    }
  }

  async enregistrer(u: UtilisateurConnecte, dto: ContenuDto) {
    const courriel = texte(dto.contact?.courriel);
    if (courriel && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(courriel))
      throw new BadRequestException(
        `Courriel « ${courriel} » mal écrit : il faut une adresse comme nom@domaine.cg.`,
      );
    const ids = new Set<string>();
    for (const a of dto.actualites) {
      if (!texte(a.titre) || !texte(a.resume))
        throw new BadRequestException(
          'Chaque actualité a besoin d’un titre et d’un résumé.',
        );
      if (ids.has(a.id))
        throw new BadRequestException('Deux actualités ont le même numéro.');
      ids.add(a.id);
    }
    const avant = await this.lire();
    const contenu: ContenuPortail = {
      presentation: paragraphes(dto.presentation),
      motDuDirecteur: {
        nom: texte(dto.motDuDirecteur?.nom),
        titre: texte(dto.motDuDirecteur?.titre),
        texte: paragraphes(dto.motDuDirecteur?.texte),
      },
      // Du plus récent au plus ancien
      actualites: dto.actualites
        .map((a) => ({
          id: a.id,
          date: a.date,
          type: a.type,
          titre: a.titre.trim(),
          resume: a.resume.trim(),
          texte: paragraphes(a.texte),
          image: a.image || null,
        }))
        .sort((a, b) => b.date.localeCompare(a.date)),
      contact: {
        adresse: texte(dto.contact?.adresse),
        boitePostale: texte(dto.contact?.boitePostale),
        telephone: texte(dto.contact?.telephone),
        courriel,
        horaires: texte(dto.contact?.horaires),
      },
      departements: dto.departements
        .map((d) => ({
          departement: d.departement.trim(),
          adresse: texte(d.adresse),
          telephone: texte(d.telephone),
        }))
        .filter((d) => d.departement && (d.adresse || d.telephone)),
      modifieLe: new Date().toISOString(),
      modifiePar: u.nom,
    };
    await this.repo.save({
      cle: CLE,
      valeur: JSON.stringify(contenu),
      description: 'Contenu du site public (Administration › Site public)',
    });
    // Images retirées (actualité supprimée ou image changée) : retirées du stockage
    const gardees = new Set(contenu.actualites.map((a) => a.image).filter(Boolean));
    await Promise.all(
      avant.actualites
        .map((a) => a.image)
        .filter((n): n is string => !!n && !gardees.has(n))
        .map((n) => this.stockage.supprimer('portail', n)),
    );
    await this.journal.log(u, 'PORTAIL_CONTENU', 'portail', null, {
      actualites: contenu.actualites.length,
      images: gardees.size,
    });
    return contenu;
  }
}

/** Le site public lit le contenu sans compte. */
@Public()
@Controller('portail/contenu')
export class PortailContenuPublicController {
  constructor(private readonly service: PortailContenuService) {}

  @Get()
  async lire() {
    const c = await this.service.lire();
    delete c.modifieLe;
    delete c.modifiePar;
    return c;
  }

  /** Image d'une actualité publiée (seules celles du contenu enregistré sont servies). */
  @Get('image/:nom')
  async image(@Param('nom') nom: string, @Res() res: Response) {
    const c = await this.service.lire();
    if (!NOM_SUR.test(nom) || !c.actualites.some((a) => a.image === nom))
      throw new NotFoundException('Image introuvable');
    // Le type d'après l'extension (donnée par le système à l'envoi) : un fichier lu sur le disque n'en a pas
    const ext = nom.split('.').pop();
    // Le site (dgrhas.com) et l'API (Render) n'ont pas la même adresse : l'image publique doit
    // pouvoir s'afficher ailleurs que sur l'adresse de l'API
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    await this.service.stockage.servir(res, 'portail', nom, {
      public: true,
      mime: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg',
    });
  }
}

/** Administration › Site public : le DG (ou ceux à qui il ouvre la rubrique) saisit le contenu. */
@Roles('DG')
@Controller('portail-contenu')
export class PortailContenuController {
  constructor(private readonly service: PortailContenuService) {}

  @Get()
  lire() {
    return this.service.lire();
  }

  @Put()
  enregistrer(@Utilisateur() u: UtilisateurConnecte, @Body() dto: ContenuDto) {
    return this.service.enregistrer(u, dto);
  }

  /** Envoi de l'image d'une actualité (5 Mo au plus), avant l'enregistrement du contenu. */
  @Post('image')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 5 * 1024 * 1024 } }))
  deposerImage(@UploadedFile() f?: Express.Multer.File) {
    return this.service.deposerImage(f);
  }
}
