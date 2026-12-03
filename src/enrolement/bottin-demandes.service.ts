import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { In, Repository } from 'typeorm';
import { ROLES_CONTROLE, type UtilisateurConnecte } from '../auth/auth';
import { moisEnClair } from '../common/mois';
import { motsDuNom, ressemblance } from '../common/ressemblance';
import { StockageService } from '../common/stockage';
import { enTexte, normaliser } from '../common/texte';
import { JournalService } from '../core/core.service';
import {
  Agent,
  AgentRecense,
  DemandeBottin,
  Departement,
  Enrole,
  LigneBottin,
  Volontaire,
} from '../entities';
import { BottinService, type Population, volet } from './bottin.service';
import { ConfigEnrolementService } from './configuration';
import { GENERE_PAR } from './export-volontaires';
import { VolontairesService } from './volontaires.service';

/**
 * Pointage du bottin sous contrôle (DG, 03/12/2026) : le compte qui pointe le bottin n'a pas le
 * dernier mot. Chaque sortie (volontaire ou communautaire retrouvé au bottin) et chaque ajout d'un
 * volontaire devient une demande « à valider » ; le registre ne change qu'à la validation par un
 * compte du contrôle (chef de service, directeur, bureau d'études, DG), jamais par son auteur.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ETATS_DEMANDE: Record<string, string> = {
  A_CONTROLER: 'À valider',
  VALIDEE: 'Validée',
  REJETEE: 'Refusée',
};
const dateFr = (d: unknown) =>
  typeof d === 'string' && DATE_RE.test(d.slice(0, 10))
    ? d.slice(0, 10).split('-').reverse().join('/')
    : '';
const quand = (d: Date | null) =>
  d
    ? new Date(d).toLocaleDateString('fr-FR', {
        timeZone: 'Africa/Brazzaville',
      })
    : '';
const texte = (v: unknown) => enTexte(v).replace(/\s+/g, ' ').trim();

/** Fiche saisie pour l'ajout d'un volontaire (les champs du registre). */
export interface AjoutVolontaire {
  nomComplet?: string;
  genre?: string;
  dateNaissance?: string;
  lieuNaissance?: string;
  diplome?: string;
  specialite?: string;
  categorie?: string;
  departementId?: number | string;
  etablissement?: string;
  telephone?: string;
  datePriseService?: string;
  observation?: string;
  forcer?: boolean | string;
}

/** Une liste à afficher, imprimer ou exporter : les mêmes colonnes partout. */
export interface ListeBottin {
  titre: string;
  colonnes: { titre: string; largeur: number }[];
  lignes: string[][];
}

export type NomListe = 'ajoutes' | 'sortis' | 'payes';

/** Une personne déjà connue quelque part, montrée pendant la saisie d'un ajout. */
export interface PersonneConnue {
  nom: string;
  naissance: string | null;
  /** Où et dans quelle situation : « Communautaire en poste », « Fonctionnaire (base du personnel) »… */
  situation: string;
  departement: string | null;
  etablissement: string | null;
  /** Très probablement la même personne (l'ajout est alors arrêté) ; sinon un nom proche à regarder. */
  probable: boolean;
  /** Mêmes mots du nom et même date de naissance. */
  sure: boolean;
}

/** « FONCTIONNAIRE » → « Fonctionnaire ». */
const enClair = (code: string | null | undefined) =>
  code ? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ') : '';

@Injectable()
export class DemandesBottinService {
  constructor(
    @InjectRepository(DemandeBottin)
    private readonly demandes: Repository<DemandeBottin>,
    @InjectRepository(Volontaire)
    private readonly volontaires: Repository<Volontaire>,
    @InjectRepository(LigneBottin)
    private readonly lignes: Repository<LigneBottin>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    @InjectRepository(AgentRecense)
    private readonly personnel: Repository<AgentRecense>,
    @InjectRepository(Agent) private readonly recrutes: Repository<Agent>,
    @InjectRepository(Enrole) private readonly enroles: Repository<Enrole>,
    private readonly bottin: BottinService,
    private readonly registre: VolontairesService,
    private readonly config: ConfigEnrolementService,
    private readonly stockage: StockageService,
    private readonly journal: JournalService,
  ) {}

  /** Un compte du contrôle, qui n'est pas un compte vide (le profil « Pointage du bottin » en est un). */
  static peutValider(u: UtilisateurConnecte) {
    return (
      (u.role === 'ADMIN' || ROLES_CONTROLE.includes(u.role)) && !u.compteVide
    );
  }

  /* ------------------------------ Demandes ------------------------------ */

  /** Sorties des personnes cochées au pointage : des demandes, rien ne change encore dans le registre. */
  async demanderSorties(
    u: UtilisateurConnecte,
    choix: { volontaireId: string; ligneId: number; statut?: string }[],
    population: Population,
  ) {
    if (!Array.isArray(choix) || !choix.length)
      throw new BadRequestException(
        'Cochez les personnes retrouvées dans le bottin.',
      );
    const liste = choix.slice(0, 500);
    const vols = new Map(
      (
        await this.volontaires.find({
          where: { id: In(liste.map((c) => String(c.volontaireId))) },
        })
      ).map((v) => [v.id, v]),
    );
    const lignes = new Map(
      (
        await this.lignes.find({
          where: { id: In(liste.map((c) => Number(c.ligneId) || 0)) },
        })
      ).map((l) => [l.id, l]),
    );
    const enAttente = new Set(
      (
        await this.demandes.find({
          where: {
            type: 'SORTIE',
            etat: 'A_CONTROLER',
            volontaireId: In([...vols.keys()]),
          },
          select: { volontaireId: true },
        })
      ).map((d) => d.volontaireId),
    );
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    const erreurs: string[] = [];
    const nouvelles: DemandeBottin[] = [];
    for (const c of liste) {
      const v = vols.get(String(c.volontaireId));
      const l = lignes.get(Number(c.ligneId));
      if (!v || !l) {
        erreurs.push('Personne ou ligne du bottin introuvable.');
        continue;
      }
      if (v.population !== population) {
        erreurs.push(`${v.nomComplet} : pas dans cette liste.`);
        continue;
      }
      if (v.statut !== 'EN_POSTE') {
        erreurs.push(`${v.nomComplet} : déjà sorti du registre.`);
        continue;
      }
      if (enAttente.has(v.id)) {
        erreurs.push(`${v.nomComplet} : sortie déjà demandée.`);
        continue;
      }
      enAttente.add(v.id);
      nouvelles.push(
        this.demandes.create({
          type: 'SORTIE',
          population,
          etat: 'A_CONTROLER',
          nomComplet: v.nomComplet,
          volontaireId: v.id,
          ligneId: l.id,
          statut: c.statut === 'CONTRACTUEL' ? 'CONTRACTUEL' : 'FONCTIONNAIRE',
          donnees: {
            dateNaissance: v.dateNaissance,
            departement: v.departementId
              ? (deps.get(v.departementId) ?? null)
              : null,
            etablissement: v.etablissement,
            categorie: v.categorie,
            mois: l.mois,
            matricule: l.matricule,
            nomBottin: l.nomComplet,
            naissanceBottin: l.dateNaissance,
            departementBottin: l.departement,
            grade: l.grade,
            indice: l.indice,
          },
          faiteParId: u.id,
          faitePar: u.nom,
        }),
      );
    }
    if (nouvelles.length) await this.demandes.save(nouvelles);
    await this.journal.log(u, 'BOTTIN_DEMANDE_SORTIE', 'demande_bottin', null, {
      population,
      demandes: nouvelles.length,
      erreurs: erreurs.length,
    });
    return { demandes: nouvelles.length, erreurs };
  }

  /**
   * Personnes déjà connues sous ce nom (DG, 03/12/2026 : comme à la saisie des enrôlements) :
   * registre des volontaires et communautaires, base du personnel (fonctionnaires, contractuels…,
   * retraits compris), recrutés de la Fonction publique, enrôlés retenus, ajouts déjà demandés.
   * Chacune avec sa situation et son département.
   */
  async connus(nomSaisi: string, naissanceSaisie?: string | null) {
    const mots = motsDuNom(nomSaisi);
    if (mots.length < 2) return [];
    const naissance =
      naissanceSaisie && DATE_RE.test(naissanceSaisie) ? naissanceSaisie : null;
    // On ne lit que les noms qui contiennent le mot le plus long (comme la saisie des enrôlements)
    const long = [...mots].sort((a, b) => b.length - a.length)[0];
    const motif = `%${normaliser(long)}%`;
    const nomsDep = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    const dep = (id: number | null | undefined, brut?: string | null) =>
      (id ? nomsDep.get(id) : null) ?? brut ?? null;
    const res: PersonneConnue[] = [];
    const voir = (p: Omit<PersonneConnue, 'probable' | 'sure'>) => {
      const autres = motsDuNom(p.nom);
      const r = ressemblance(mots, naissance, autres, p.naissance);
      if (!r) return;
      res.push({
        ...p,
        probable: r === 'PROBABLE',
        sure:
          [...mots].sort().join(' ') === [...autres].sort().join(' ') &&
          !!naissance &&
          p.naissance?.slice(0, 10) === naissance,
      });
    };
    const [vols, fiches, recrutes, enroles, demandes] = await Promise.all([
      this.volontaires
        .createQueryBuilder('v')
        .where('v.nomNormalise LIKE :m', { m: motif })
        .getMany(),
      this.personnel
        .createQueryBuilder('a')
        .where('a.nomNormalise LIKE :m', { m: motif })
        .getMany(),
      this.recrutes
        .createQueryBuilder('a')
        .where('a.nomNormalise LIKE :m', { m: motif })
        .getMany(),
      this.enroles
        .createQueryBuilder('e')
        .where('e.nomNormalise LIKE :m', { m: motif })
        .andWhere(`e.etat = 'RETENU'`)
        .getMany(),
      this.demandes.find({ where: { type: 'AJOUT', etat: 'A_CONTROLER' } }),
    ]);
    const idsStructures = [
      ...new Set(fiches.map((f) => f.structureId).filter((x) => x != null)),
    ];
    const structures = new Map<number, string>(
      idsStructures.length
        ? (
            await this.demandes.manager.query<{ id: number; nom: string }[]>(
              `SELECT id, nom FROM structure WHERE id = ANY($1)`,
              [idsStructures],
            )
          ).map((s) => [s.id, s.nom])
        : [],
    );
    for (const v of vols) {
      const qui =
        v.population === 'COMMUNAUTAIRE' ? 'Communautaire' : 'Volontaire';
      const motifSortie = v.motifSortie
        ? (this.config.motif(v.motifSortie)?.libelle ?? v.motifSortie)
        : null;
      voir({
        nom: v.nomComplet,
        naissance: v.dateNaissance,
        situation:
          v.statut === 'SORTI'
            ? `${qui} sorti${motifSortie ? ` (${motifSortie})` : ''}`
            : `${qui} en poste`,
        departement: dep(v.departementId, v.departementBrut),
        etablissement: v.etablissement,
      });
    }
    for (const f of fiches)
      voir({
        nom: f.nomComplet,
        naissance: f.dateNaissance,
        situation: `${enClair(f.statut) || 'Agent'} (base du personnel${
          f.retrait ? ', dans les retraits' : ''
        })${f.matricule ? ` · matricule ${f.matricule}` : ''}`,
        departement: dep(f.departementId),
        etablissement: f.structureId
          ? (structures.get(f.structureId) ?? null)
          : null,
      });
    for (const a of recrutes)
      voir({
        nom: a.nomComplet,
        naissance: a.dateNaissance,
        situation: `Recruté par la Fonction publique (${
          a.feuille === 'QUOTA_AUTRES'
            ? 'quota « Autres »'
            : `quota ${a.quota ?? '?'}`
        })`,
        departement: dep(a.departementId, a.departementBrut),
        etablissement: a.lieuServiceBrut,
      });
    for (const e of enroles)
      voir({
        nom: e.nomComplet,
        naissance: e.dateNaissance,
        situation: 'Retenu à l’enrôlement',
        departement: dep(e.departementRetenuId),
        etablissement: e.etablissement,
      });
    for (const d of demandes)
      voir({
        nom: d.nomComplet,
        naissance: texte(d.donnees.dateNaissance) || null,
        situation: `Ajout déjà demandé par ${d.faitePar ?? '?'}, pas encore validé`,
        departement: texte(d.donnees.departement) || null,
        etablissement: texte(d.donnees.etablissement) || null,
      });
    return res
      .sort(
        (a, b) =>
          Number(b.sure) - Number(a.sure) ||
          Number(b.probable) - Number(a.probable) ||
          a.nom.localeCompare(b.nom, 'fr'),
      )
      .slice(0, 12);
  }

  /** Ajout d'un volontaire (jamais d'un communautaire), avec deux photos facultatives. */
  async demanderAjout(
    u: UtilisateurConnecte,
    dto: AjoutVolontaire,
    photos: {
      presence?: Express.Multer.File;
      priseService?: Express.Multer.File;
    },
  ) {
    const t = (k: keyof AjoutVolontaire) => texte(dto?.[k]);
    const nom = t('nomComplet').toUpperCase();
    if (motsDuNom(nom).length < 2)
      throw new BadRequestException('Écrivez le nom et au moins un prénom.');
    const genre = t('genre').toUpperCase().slice(0, 1);
    if (!['M', 'F'].includes(genre))
      throw new BadRequestException('Choisissez le sexe.');
    for (const [k, libelle] of [
      ['dateNaissance', 'la date de naissance'],
      ['datePriseService', 'la date de prise de service'],
    ] as const)
      if (!DATE_RE.test(t(k)))
        throw new BadRequestException(`Indiquez ${libelle}.`);
    if (t('dateNaissance') >= t('datePriseService'))
      throw new BadRequestException(
        'La date de prise de service doit suivre la date de naissance.',
      );
    const categorie = this.config.categorie(t('categorie'), 'VOLONTAIRE');
    if (!categorie || !categorie.actif)
      throw new BadRequestException(
        'Choisissez le cycle (catégorie de bourse).',
      );
    const departementId = Number(dto.departementId) || 0;
    const dep = await this.deps.findOne({ where: { id: departementId } });
    if (!dep) throw new BadRequestException('Choisissez le département.');
    if (!t('etablissement'))
      throw new BadRequestException('Indiquez l’établissement.');
    const forcer = dto.forcer === true || dto.forcer === 'true';
    if (!forcer) {
      const deja = (await this.connus(nom, t('dateNaissance'))).filter(
        (c) => c.probable,
      );
      if (deja.length)
        throw new BadRequestException(
          `Déjà connu : ${deja
            .slice(0, 3)
            .map(
              (c) =>
                `${c.nom} — ${c.situation}${c.departement ? `, ${c.departement}` : ''}`,
            )
            .join(
              ' ; ',
            )}. Vérifiez ; s’il s’agit d’une autre personne, cochez « autre personne » et envoyez de nouveau.`,
        );
    }
    const [photoPresence, photoPriseService] = await Promise.all([
      photos.presence
        ? this.stockage.enregistrer('justificatifs', photos.presence)
        : null,
      photos.priseService
        ? this.stockage.enregistrer('justificatifs', photos.priseService)
        : null,
    ]);
    const d = await this.demandes.save(
      this.demandes.create({
        type: 'AJOUT',
        population: 'VOLONTAIRE',
        etat: 'A_CONTROLER',
        nomComplet: nom,
        donnees: {
          nomComplet: nom,
          genre,
          dateNaissance: t('dateNaissance'),
          lieuNaissance: t('lieuNaissance') || null,
          diplome: t('diplome') || null,
          specialite: t('specialite') || null,
          categorie: categorie.code,
          departementId: dep.id,
          departement: dep.nom,
          etablissement: t('etablissement'),
          telephone: t('telephone') || null,
          datePriseService: t('datePriseService'),
          observation: t('observation') || null,
          autrePersonne: forcer,
        },
        photoPresence,
        photoPriseService,
        faiteParId: u.id,
        faitePar: u.nom,
      }),
    );
    await this.journal.log(u, 'BOTTIN_DEMANDE_AJOUT', 'demande_bottin', d.id, {
      nom,
    });
    return { id: d.id };
  }

  /** Demandes d'un volet, les plus récentes d'abord. */
  async liste(u: UtilisateurConnecte, population: Population) {
    const ds = await this.demandes.find({
      where: { population },
      order: { faiteLe: 'DESC', id: 'DESC' },
      take: 3000,
    });
    const compter = (type: string) =>
      ds.filter((d) => d.type === type && d.etat === 'A_CONTROLER').length;
    return {
      peutValider: DemandesBottinService.peutValider(u),
      aValider: { SORTIE: compter('SORTIE'), AJOUT: compter('AJOUT') },
      demandes: ds.map((d) => ({
        id: d.id,
        type: d.type,
        etat: d.etat,
        nomComplet: d.nomComplet,
        statut: d.statut,
        donnees: d.donnees,
        photos: {
          presence: !!d.photoPresence,
          priseService: !!d.photoPriseService,
        },
        faitePar: d.faitePar,
        faiteLe: d.faiteLe,
        /** La demande est de la personne connectée : elle peut la retirer, pas la valider. */
        moi: d.faiteParId === u.id,
        controlePar: d.controlePar,
        controleLe: d.controleLe,
        note: d.note,
        volontaireId: d.volontaireId,
      })),
    };
  }

  /** Validation ou refus par un compte du contrôle. */
  async decider(
    u: UtilisateurConnecte,
    population: Population,
    dto: { ids?: number[]; decision?: string; note?: string },
  ) {
    if (!DemandesBottinService.peutValider(u))
      throw new ForbiddenException(
        'Seuls les comptes du contrôle (chef de service, directeur, bureau d’études, DG) valident les demandes du bottin.',
      );
    const ids = (Array.isArray(dto?.ids) ? dto.ids : [])
      .map(Number)
      .filter((x) => x > 0);
    if (!ids.length) throw new BadRequestException('Cochez les demandes.');
    const valider = dto.decision === 'VALIDER';
    const note = texte(dto.note);
    if (!valider && note.length < 3)
      throw new BadRequestException('Écrivez le motif du refus.');
    const toutes = await this.demandes.find({
      where: { id: In(ids), population, etat: 'A_CONTROLER' },
    });
    const erreurs: string[] = [];
    // L'auteur d'une demande ne la valide pas lui-même (sauf le DG)
    const ds = toutes.filter((d) => {
      if (d.faiteParId === u.id && u.role !== 'DG') {
        erreurs.push(
          `${d.nomComplet} : c’est votre demande, un autre compte du contrôle la valide.`,
        );
        return false;
      }
      return true;
    });
    const fin = { controlePar: u.nom, controleLe: new Date() };
    let faites = 0;
    if (!valider) {
      if (ds.length)
        await this.demandes.update(
          { id: In(ds.map((d) => d.id)) },
          { ...fin, etat: 'REJETEE', note },
        );
      faites = ds.length;
    } else {
      const sorties = ds.filter((d) => d.type === 'SORTIE' && d.volontaireId);
      if (sorties.length) {
        const r = await this.bottin.appliquerSorties(
          u,
          sorties.map((d) => ({
            volontaireId: d.volontaireId!,
            ligneId: d.ligneId ?? 0,
            statut: d.statut ?? 'FONCTIONNAIRE',
          })),
        );
        const ok = new Set(r.faits);
        for (const d of sorties)
          if (ok.has(d.volontaireId!)) {
            await this.demandes.update(d.id, {
              ...fin,
              etat: 'VALIDEE',
              note: note || null,
            });
            faites++;
          } else
            erreurs.push(
              `${d.nomComplet} : ${r.erreursPar[d.volontaireId!] ?? 'sortie impossible'}`,
            );
      }
      for (const d of ds.filter((x) => x.type === 'AJOUT').slice(0, 50)) {
        const x = d.donnees;
        try {
          const f = (await this.registre.creer(u, {
            population: 'VOLONTAIRE',
            nomComplet: texte(x.nomComplet) || d.nomComplet,
            genre: texte(x.genre) || null,
            dateNaissance: texte(x.dateNaissance) || null,
            lieuNaissance: texte(x.lieuNaissance) || null,
            diplome: texte(x.diplome) || null,
            specialite: texte(x.specialite) || null,
            categorie: texte(x.categorie) || null,
            departementId: Number(x.departementId) || null,
            etablissement: texte(x.etablissement) || null,
            telephone: texte(x.telephone) || null,
            datePriseService: texte(x.datePriseService) || null,
            observation:
              `Ajouté au pointage du bottin : demande n° ${d.id} de ${d.faitePar ?? '—'}, validée par ${u.nom}.${x.observation ? ` ${texte(x.observation)}` : ''}`.slice(
                0,
                1000,
              ),
            // Le doublon a été vérifié à la demande, puis par le contrôle
            forcer: true,
          })) as { volontaire: { id: string } };
          await this.demandes.update(d.id, {
            ...fin,
            etat: 'VALIDEE',
            note: note || null,
            volontaireId: f.volontaire.id,
          });
          faites++;
        } catch (e) {
          erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
        }
      }
    }
    await this.journal.log(
      u,
      valider ? 'BOTTIN_DEMANDE_VALIDEE' : 'BOTTIN_DEMANDE_REFUSEE',
      'demande_bottin',
      null,
      { population, demandes: faites, erreurs: erreurs.length },
    );
    return { faites, erreurs };
  }

  /** L'auteur retire sa demande tant qu'elle n'est pas contrôlée. */
  async retirer(u: UtilisateurConnecte, id: number) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d) throw new NotFoundException('Demande introuvable.');
    if (d.etat !== 'A_CONTROLER')
      throw new BadRequestException('Demande déjà contrôlée.');
    if (d.faiteParId !== u.id)
      throw new ForbiddenException('Seul son auteur retire une demande.');
    await this.demandes.delete(id);
    await this.stockage.supprimer('justificatifs', d.photoPresence);
    await this.stockage.supprimer('justificatifs', d.photoPriseService);
    await this.journal.log(u, 'BOTTIN_DEMANDE_RETIREE', 'demande_bottin', id, {
      nom: d.nomComplet,
    });
    return { retiree: true };
  }

  /** Nom du fichier d'une photo (contrôles d'accès faits par la route). */
  async photo(id: number, quoi: string) {
    const d = await this.demandes.findOne({ where: { id } });
    const nom = quoi === 'presence' ? d?.photoPresence : d?.photoPriseService;
    if (!d || !nom) throw new NotFoundException('Photo introuvable.');
    return nom;
  }

  /* ------------------------------- Listes ------------------------------- */

  /** Ajoutés, sortis par le bottin, ou payés aujourd'hui : mêmes colonnes à l'écran, en Excel et en PDF. */
  async listeImprimable(
    nom: NomListe,
    population: Population,
  ): Promise<ListeBottin> {
    const vol = population === 'VOLONTAIRE';
    const cycle = (code: unknown) =>
      this.config.categorie(texte(code), population)?.libelle ?? texte(code);
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    const qui = (d: DemandeBottin) =>
      [d.faitePar, quand(d.faiteLe)].filter(Boolean).join(', le ');
    const controle = (d: DemandeBottin) =>
      d.controlePar
        ? `${d.controlePar}, le ${quand(d.controleLe)}${d.note ? ` : ${d.note}` : ''}`
        : '';

    if (nom === 'ajoutes') {
      const ds = await this.demandes.find({
        where: { type: 'AJOUT', population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      });
      return {
        titre: `Volontaires ajoutés au pointage du bottin`,
        colonnes: [
          { titre: 'Noms et prénoms', largeur: 24 },
          { titre: 'Sexe', largeur: 6 },
          { titre: 'Date et lieu de naissance', largeur: 18 },
          { titre: 'Diplôme', largeur: 12 },
          { titre: 'Cycle', largeur: 14 },
          { titre: 'Département', largeur: 14 },
          { titre: 'Établissement', largeur: 22 },
          { titre: 'Téléphone', largeur: 13 },
          { titre: 'Prise de service', largeur: 12 },
          { titre: 'Demandé par', largeur: 18 },
          { titre: 'État', largeur: 10 },
          { titre: 'Contrôle', largeur: 22 },
        ],
        lignes: ds.map((d) => {
          const x = d.donnees;
          return [
            d.nomComplet,
            texte(x.genre),
            [dateFr(x.dateNaissance), texte(x.lieuNaissance)]
              .filter(Boolean)
              .join(' à '),
            texte(x.diplome),
            cycle(x.categorie),
            texte(x.departement),
            texte(x.etablissement),
            texte(x.telephone),
            dateFr(x.datePriseService),
            qui(d),
            ETATS_DEMANDE[d.etat] ?? d.etat,
            controle(d),
          ];
        }),
      };
    }

    if (nom === 'sortis') {
      const ds = await this.demandes.find({
        where: { type: 'SORTIE', population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      });
      const lignes = ds.map((d) => {
        const x = d.donnees;
        return [
          d.nomComplet,
          dateFr(x.dateNaissance),
          texte(x.departement),
          texte(x.etablissement),
          texte(x.matricule),
          x.mois ? moisEnClair(texte(x.mois)) : '',
          d.statut === 'CONTRACTUEL' ? 'Contractuel' : 'Fonctionnaire',
          qui(d),
          ETATS_DEMANDE[d.etat] ?? d.etat,
          controle(d),
        ];
      });
      // Sorties faites avant le contrôle (pointages d'avant le 03/12/2026) : déjà dans le registre
      const avant = await this.volontaires.query<
        {
          nomComplet: string;
          dateNaissance: string | null;
          departementId: number | null;
          etablissement: string | null;
          dateSortie: string | null;
          observation: string | null;
          par: string | null;
          le: Date;
          statut: string | null;
          matricule: string | null;
        }[]
      >(
        `SELECT v."nomComplet", v."dateNaissance"::text AS "dateNaissance", v."departementId", v.etablissement,
                v."dateSortie"::text AS "dateSortie", m.details->>'observation' AS observation, m.par, m."creeLe" AS le,
                a.statut, a.matricule
           FROM volontaire v
           JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                          ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
           LEFT JOIN agent_recense a ON a."volontaireId" = v.id
          WHERE v.population = $1 AND v.statut = 'SORTI' AND v."motifSortie" = 'RECRUTE_FP'
            AND m.details->>'observation' LIKE 'Premier salaire au bottin%'
            AND NOT EXISTS (SELECT 1 FROM demande_bottin d WHERE d."volontaireId" = v.id AND d.type = 'SORTIE')
          ORDER BY m."creeLe", v."nomComplet"`,
        [population],
      );
      return {
        titre: `${vol ? 'Volontaires' : 'Communautaires'} sortis par le pointage du bottin`,
        colonnes: [
          { titre: 'Noms et prénoms', largeur: 24 },
          { titre: 'Date de naissance', largeur: 12 },
          { titre: 'Département', largeur: 14 },
          { titre: 'Établissement', largeur: 22 },
          { titre: 'Matricule', largeur: 12 },
          { titre: 'Premier salaire', largeur: 14 },
          { titre: 'Devient', largeur: 13 },
          { titre: 'Demandé par', largeur: 18 },
          { titre: 'État', largeur: 10 },
          { titre: 'Contrôle', largeur: 22 },
        ],
        lignes: [
          ...avant.map((v) => [
            v.nomComplet,
            dateFr(v.dateNaissance),
            v.departementId ? (deps.get(v.departementId) ?? '') : '',
            texte(v.etablissement),
            texte(v.matricule),
            v.dateSortie ? moisEnClair(v.dateSortie.slice(0, 7)) : '',
            v.statut === 'CONTRACTUEL' ? 'Contractuel' : 'Fonctionnaire',
            [v.par, quand(v.le)].filter(Boolean).join(', le '),
            'Validée',
            'Sortie faite avant le contrôle des demandes',
          ]),
          ...lignes,
        ],
      };
    }

    const vols = await this.volontaires.find({
      where: { population, statut: 'EN_POSTE' },
      order: { nomComplet: 'ASC' },
    });
    return {
      titre: `${vol ? 'Volontaires' : 'Communautaires'} payés aujourd’hui par la bourse`,
      colonnes: [
        { titre: 'Noms et prénoms', largeur: 26 },
        { titre: 'Sexe', largeur: 6 },
        { titre: 'Date et lieu de naissance', largeur: 18 },
        { titre: 'Diplôme', largeur: 12 },
        { titre: vol ? 'Catégorie' : 'Cycle', largeur: 14 },
        { titre: 'Département', largeur: 14 },
        { titre: 'Établissement', largeur: 24 },
        ...(vol ? [{ titre: 'Vague', largeur: 10 }] : []),
        { titre: 'Téléphone', largeur: 13 },
        { titre: 'Prise de service', largeur: 12 },
      ],
      lignes: vols.map((v) => [
        v.nomComplet,
        texte(v.genre),
        [dateFr(v.dateNaissance), texte(v.lieuNaissance)]
          .filter(Boolean)
          .join(' à '),
        texte(v.diplome),
        cycle(v.categorie),
        v.departementId ? (deps.get(v.departementId) ?? '') : '',
        texte(v.etablissement),
        ...(vol ? [texte(v.vague)] : []),
        texte(v.telephone),
        dateFr(v.datePriseService),
      ]),
    };
  }

  /** La même liste en Excel (sans volets figés). */
  async listeExcel(nom: NomListe, population: Population) {
    const l = await this.listeImprimable(nom, population);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIGRHAS-MEPPSA';
    const ws = wb.addWorksheet('Liste', {
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: '4:4',
      },
      headerFooter: { oddFooter: `&L&7${GENERE_PAR}&R&8Page &P sur &N` },
    });
    const n = l.colonnes.length + 1;
    ws.mergeCells(1, 1, 1, n);
    ws.getCell(1, 1).value = l.titre.toUpperCase();
    ws.getCell(1, 1).font = {
      bold: true,
      size: 14,
      color: { argb: 'FF07311D' },
    };
    ws.getCell(1, 1).alignment = { horizontal: 'center' };
    ws.mergeCells(2, 1, 2, n);
    ws.getCell(2, 1).value =
      `${l.lignes.length} personne(s) · Édité le ${new Date().toLocaleDateString('fr-FR', { timeZone: 'Africa/Brazzaville' })}`;
    ws.getCell(2, 1).font = {
      italic: true,
      size: 9,
      color: { argb: 'FF71717A' },
    };
    ws.getCell(2, 1).alignment = { horizontal: 'center' };
    const entete = ws.getRow(4);
    ['N°', ...l.colonnes.map((c) => c.titre)].forEach((t, i) => {
      const c = entete.getCell(i + 1);
      c.value = t;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      c.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF007F39' },
      };
      c.alignment = {
        vertical: 'middle',
        horizontal: 'center',
        wrapText: true,
      };
    });
    entete.height = 30;
    ws.getColumn(1).width = 6;
    l.colonnes.forEach((c, i) => (ws.getColumn(i + 2).width = c.largeur));
    l.lignes.forEach((x, i) => {
      const r = ws.addRow([i + 1, ...x]);
      r.alignment = { vertical: 'top', wrapText: true };
      r.font = { size: 10 };
    });
    return {
      nom: `${l.titre}.xlsx`,
      contenu: Buffer.from(await wb.xlsx.writeBuffer()),
    };
  }
}

export const nomListe = (v: unknown): NomListe =>
  v === 'sortis' || v === 'payes' ? v : 'ajoutes';
export { volet };
