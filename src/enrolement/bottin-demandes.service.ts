import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ROLES_CONTROLE, type UtilisateurConnecte } from '../auth/auth';
import { montantArrete } from '../common/lettres';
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
import {
  type ClasseurModele,
  classeurModele,
  departementDe,
  type FeuilleModele,
  type LigneListeModele,
  type LigneRetraitModele,
} from './classeur-bourse-modele';
import { ConfigEnrolementService } from './configuration';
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

  /* ---------------------- Classeur au modèle de la bourse ---------------------- */

  /**
   * Les cycles comme dans « Bourse Octobre 2026 Final.xlsx » : « 1-Préscolaire »… « 6-Lycée », et les
   * blocs par montant (« CYCLES : PRESCOLAIRE-PRIMAIRE-DEMA-ADM. SCOLAIRE », « CYCLE : COLLEGE »…).
   */
  private cyclesDuModele(population: Population) {
    const NUMEROS: Record<string, string> = {
      PRESCOLAIRE: '1-Préscolaire',
      PRIMAIRE: '2-Primaire',
      BEAUX_ARTS: '3-Beaux-Arts/DEMA',
      ADMINISTRATION: '4-Adm. scolaire',
      COLLEGE: '5-Collège',
      LYCEE: '6-Lycée',
    };
    const cats = this.config.categoriesDe(population);
    const montants = [...new Set(cats.map((c) => c.bourse))].sort(
      (a, b) => a - b,
    );
    const sansAccent = (s: string) =>
      s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    const groupes = montants.map((m) => {
      const codes = cats.filter((c) => c.bourse === m).map((c) => c.code);
      const de = (liste: string[]) => codes.every((c) => liste.includes(c));
      if (population === 'VOLONTAIRE' && de(['COLLEGE']))
        return { montant: m, titre: 'CYCLE : COLLEGE', recap: 'Collège' };
      if (population === 'VOLONTAIRE' && de(['LYCEE']))
        return { montant: m, titre: 'CYCLE : LYCEE', recap: 'Lycée' };
      if (
        population === 'VOLONTAIRE' &&
        de(['PRESCOLAIRE', 'PRIMAIRE', 'BEAUX_ARTS', 'ADMINISTRATION'])
      )
        return {
          montant: m,
          titre: 'CYCLES : PRESCOLAIRE-PRIMAIRE-DEMA-ADM. SCOLAIRE',
          recap: 'Préscolaire-Primaire-Adm. scolaire-DEMA',
        };
      const libs = cats.filter((c) => c.bourse === m).map((c) => c.libelle);
      return {
        montant: m,
        titre: `${libs.length > 1 ? 'CYCLES' : 'CYCLE'} : ${sansAccent(libs.join('-'))}`,
        recap: libs.join('-'),
      };
    });
    const parCode = new Map(
      cats.map((c, i) => [
        c.code,
        {
          rang: i,
          libelle:
            population === 'VOLONTAIRE' && NUMEROS[c.code]
              ? NUMEROS[c.code]
              : `${i + 1}-${c.libelle}`,
          montant: c.bourse,
          groupe: montants.indexOf(c.bourse),
        },
      ]),
    );
    const de = (code: string | null | undefined) =>
      (code ? parCode.get(code) : null) ?? {
        rang: 99,
        libelle: '',
        montant: 0,
        groupe: -1,
      };
    return { groupes, de, sansAccent };
  }

  /** Les mots du modèle selon le volet, le mois et la signature. */
  private async cadreDuModele(population: Population) {
    const vol = population === 'VOLONTAIRE';
    const aujourdhui = new Date().toLocaleDateString('fr-CA', {
      timeZone: 'Africa/Brazzaville',
    });
    const mois = aujourdhui.slice(0, 7);
    const { sansAccent } = this.cyclesDuModele(population);
    const enClair = moisEnClair(mois);
    const Mois = enClair.charAt(0).toUpperCase() + enClair.slice(1);
    const deps = (await this.deps.find()).sort((a, b) =>
      a.nom.localeCompare(b.nom, 'fr'),
    );
    const c = this.config.get();
    return {
      vol,
      mois,
      Mois,
      annee: mois.slice(0, 4),
      date: aujourdhui.split('-').reverse().join('-'),
      deps,
      nomDep: new Map(deps.map((d) => [d.id, d.nom])),
      titre: vol
        ? 'BOURSES DES ENSEIGNANTS VOLONTAIRES'
        : 'PAIEMENT DES ENSEIGNANTS COMMUNAUTAIRES',
      periode: ` PERIODE : ${sansAccent(enClair)} (1 MOIS) `,
      gauche: `${vol ? 'Bourses des enseignants volontaires' : 'Paiement des enseignants communautaires'}/${Mois}`,
      qui: vol ? 'VOLONTAIRES' : 'COMMUNAUTAIRES',
      signature: {
        titre: c.signatairePaiementTitre,
        nom: c.signatairePaiementNom,
      },
    };
  }

  /** Le classeur d'une liste (ajoutés, sortis, payés), au modèle de la bourse. */
  async classeurListe(
    nom: NomListe,
    population: Population,
  ): Promise<ClasseurModele> {
    if (nom === 'sortis') return this.classeurRetraits(population, null);
    if (nom === 'ajoutes') return this.classeurAjoutes(population);
    return this.classeurPayes(population);
  }

  /** Volontaires payés aujourd'hui : liste générale, une feuille par département, RECAP. */
  private async classeurPayes(population: Population): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population);
    const { groupes, de } = this.cyclesDuModele(population);
    const rangDep = new Map(k.deps.map((d, i) => [d.id, i]));
    const vols = (
      await this.volontaires.find({ where: { population, statut: 'EN_POSTE' } })
    ).sort(
      (a, b) =>
        (rangDep.get(a.departementId ?? 0) ?? 99) -
          (rangDep.get(b.departementId ?? 0) ?? 99) ||
        de(a.categorie).rang - de(b.categorie).rang ||
        a.nomComplet.localeCompare(b.nomComplet, 'fr'),
    );
    const ligne = (v: Volontaire): LigneListeModele => ({
      nom: v.nomComplet,
      cycle: de(v.categorie).libelle || texte(v.categorie),
      departement: v.departementId
        ? (k.nomDep.get(v.departementId) ?? '')
        : texte(v.departementBrut),
      etablissement: texte(v.etablissement),
      vague: texte(v.vague),
      montant: de(v.categorie).montant,
      telephone: texte(v.telephone),
      obs: texte(v.observation),
    });
    const feuilles: FeuilleModele[] = [
      {
        type: 'LISTE',
        nom: 'Liste générale',
        entete: 'CABINET',
        titre: k.titre,
        periode: k.periode,
        sousTitre: `LISTE GENERALE / EFF : ${vols.length}`,
        blocs: [{ titre: null, lignes: vols.map(ligne) }],
        signature: false,
        pied: null,
      },
    ];
    // Une feuille par département (« 1-Bouenza »…), un bloc par cycle ; ceux sans département à la fin
    const parDep = [
      ...k.deps.map((d, i) => ({
        feuille: `${i + 1}-${d.nom}`,
        nom: d.nom,
        vols: vols.filter((v) => v.departementId === d.id),
      })),
      {
        feuille: 'Département non renseigné',
        nom: 'Département non renseigné',
        vols: vols.filter(
          (v) => !v.departementId || !rangDep.has(v.departementId),
        ),
      },
    ];
    for (const d of parDep) {
      if (!d.vols.length) continue;
      const blocs = [
        ...groupes.map((g, gi) => ({
          titre: g.titre,
          vols: d.vols.filter((v) => de(v.categorie).groupe === gi),
        })),
        {
          titre: 'CYCLE NON RENSEIGNE',
          vols: d.vols.filter((v) => de(v.categorie).groupe < 0),
        },
      ]
        .filter((b) => b.vols.length)
        .map((b) => ({
          titre: `${b.titre} (${b.vols.length})`,
          lignes: b.vols.map(ligne),
        }));
      feuilles.push({
        type: 'LISTE',
        nom: d.feuille,
        entete: 'DGRHAS',
        titre: k.titre,
        periode: k.periode,
        sousTitre: null,
        blocs,
        signature: true,
        pied: {
          gauche: k.gauche,
          droite: `${departementDe(d.nom)}/MEPPSA ${k.annee}`,
        },
      });
    }
    const recap = parDep
      .filter((d) => d.feuille !== 'Département non renseigné' || d.vols.length)
      .map((d) => ({
        nom: d.nom,
        cycles: groupes.map((g, gi) => ({
          libelle: g.recap,
          effectif: d.vols.filter((v) => de(v.categorie).groupe === gi).length,
          montant: g.montant,
        })),
      }));
    const total = recap
      .flatMap((d) => d.cycles)
      .reduce((s, c) => s + c.effectif * c.montant, 0);
    feuilles.push({
      type: 'RECAP',
      nom: 'RECAP',
      titre: k.titre,
      periode: k.periode.trim() + ' ',
      departements: recap,
      arrete: `ARRETE LE PRESENT RECAPITULATIF A LA SOMME DE : ${montantArrete(total)}.`,
      pied: { gauche: k.gauche, droite: `MEPPSA ${k.annee}` },
    });
    return {
      nomFichier: `Bourse ${k.Mois} - ${k.vol ? 'volontaires' : 'communautaires'} payés au ${k.date}`,
      feuilles,
      signature: k.signature,
    };
  }

  /**
   * Les retraits par le pointage du bottin, au format de la feuille RETRAITS : tous, ou ceux d'un
   * bottin (mois du premier salaire). Les sorties à valider et les refusées suivent, chacune sur
   * sa feuille. « Nombre de mois » : mois de bourse payés (états validés) depuis le premier salaire.
   */
  async classeurRetraits(
    population: Population,
    mois: string | null,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population);
    const { de } = this.cyclesDuModele(population);
    const ds = (
      await this.demandes.find({
        where: { type: 'SORTIE', population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      })
    ).filter((d) => !mois || texte(d.donnees.mois) === mois);
    // Sorties faites avant le contrôle des demandes (pointages d'avant le 03/12/2026)
    const avant = (
      await this.volontaires.query<{ id: string; dateSortie: string | null }[]>(
        `SELECT v.id, v."dateSortie"::text AS "dateSortie"
           FROM volontaire v
           JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                          ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
          WHERE v.population = $1 AND v.statut = 'SORTI' AND v."motifSortie" = 'RECRUTE_FP'
            AND m.details->>'observation' LIKE 'Premier salaire au bottin%'
            AND NOT EXISTS (SELECT 1 FROM demande_bottin d WHERE d."volontaireId" = v.id AND d.type = 'SORTIE')`,
        [population],
      )
    ).filter((v) => !mois || v.dateSortie?.slice(0, 7) === mois);
    const ids = [
      ...new Set([
        ...ds.map((d) => d.volontaireId).filter((x): x is string => !!x),
        ...avant.map((v) => v.id),
      ]),
    ];
    const vols = new Map(
      (ids.length
        ? await this.volontaires.find({ where: { id: In(ids) } })
        : []
      ).map((v) => [v.id, v]),
    );
    const premier = new Map<string, string>([
      ...ds
        .filter((d) => d.volontaireId)
        .map((d): [string, string] => [d.volontaireId!, texte(d.donnees.mois)]),
      ...avant.map((v): [string, string] => [
        v.id,
        (v.dateSortie ?? '').slice(0, 7),
      ]),
    ]);
    // Mois de bourse payés depuis le premier salaire (états de bourse validés)
    const payes = new Map<string, number>();
    if (ids.length)
      for (const r of await this.volontaires.query<
        { id: string; du: string | null; n: number }[]
      >(
        `SELECT l."volontaireId" AS id, e.mois AS du, sum(l.mois)::int AS n
           FROM ligne_bourse l JOIN etat_bourse e ON e.id = l."etatId"
          WHERE e.statut = 'VALIDE' AND l."volontaireId" = ANY($1)
          GROUP BY 1, 2`,
        [ids],
      ))
        if (r.du && r.du >= (premier.get(r.id) ?? '9999'))
          payes.set(r.id, (payes.get(r.id) ?? 0) + r.n);
    const dateDe = (m: string) =>
      /^\d{4}-\d{2}$/.test(m) ? `01/${m.slice(5, 7)}/${m.slice(0, 4)}` : '';
    const ligne = (
      id: string | null,
      nom: string,
      depSecours: string,
      obs: string,
    ): LigneRetraitModele => {
      const v = id ? vols.get(id) : undefined;
      const c = de(v?.categorie);
      return {
        nom,
        cycle: c.libelle,
        departement:
          (v?.departementId ? k.nomDep.get(v.departementId) : null) ??
          depSecours,
        montant: c.montant,
        mois: id ? (payes.get(id) ?? 0) : 0,
        obs,
        date: dateDe(id ? (premier.get(id) ?? '') : ''),
      };
    };
    const retires = [
      ...avant.map((a) =>
        ligne(a.id, vols.get(a.id)?.nomComplet ?? '', '', 'SALARIE'),
      ),
      ...ds
        .filter((d) => d.etat === 'VALIDEE')
        .map((d) =>
          ligne(
            d.volontaireId,
            d.nomComplet,
            texte(d.donnees.departement),
            'SALARIE',
          ),
        ),
    ];
    const qui = k.vol ? 'VOLONTAIRES' : 'COMMUNAUTAIRES';
    const pied = {
      gauche: `Liste des enseignants ${k.vol ? 'volontaires' : 'communautaires'} retirés`,
      droite: `MEPPSA/${k.annee}`,
    };
    const sous = mois
      ? `BOTTIN DE LA SOLDE : ${this.cyclesDuModele(population).sansAccent(moisEnClair(mois))} (PREMIER SALAIRE)`
      : 'RETIRES PAR LE POINTAGE DU BOTTIN DE LA SOLDE';
    const feuilles: FeuilleModele[] = [
      {
        type: 'RETRAITS',
        nom: 'RETRAITS',
        titre: `LISTE DES ENSEIGNANTS ${qui} RETIRES`,
        sousTitre: sous,
        lignes: retires,
        pied,
      },
    ];
    const enAttente = ds.filter((d) => d.etat === 'A_CONTROLER');
    if (enAttente.length)
      feuilles.push({
        type: 'RETRAITS',
        nom: 'A VALIDER',
        titre: `LISTE DES ENSEIGNANTS ${qui} A RETIRER (SORTIES A VALIDER)`,
        sousTitre: sous,
        lignes: enAttente.map((d) =>
          ligne(
            d.volontaireId,
            d.nomComplet,
            texte(d.donnees.departement),
            'A VALIDER',
          ),
        ),
        pied,
      });
    const refusees = ds.filter((d) => d.etat === 'REJETEE');
    if (refusees.length)
      feuilles.push({
        type: 'RETRAITS',
        nom: 'REFUSEES',
        titre: `SORTIES REFUSEES PAR LE CONTROLE (${qui} NON RETIRES)`,
        sousTitre: sous,
        lignes: refusees.map((d) =>
          ligne(
            d.volontaireId,
            d.nomComplet,
            texte(d.donnees.departement),
            `REFUSEE${d.note ? ` : ${d.note}` : ''}`,
          ),
        ),
        pied,
      });
    return {
      nomFichier: mois
        ? `Bottin ${moisEnClair(mois)} - retraits ${k.vol ? 'des volontaires' : 'des communautaires'}`
        : `Retraits par le bottin - ${k.vol ? 'volontaires' : 'communautaires'} au ${k.date}`,
      feuilles,
      signature: k.signature,
    };
  }

  /** Les volontaires ajoutés : au format de la liste générale, un bloc par état de la demande. */
  private async classeurAjoutes(
    population: Population,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population);
    const { de } = this.cyclesDuModele(population);
    const ds = await this.demandes.find({
      where: { type: 'AJOUT', population },
      order: { faiteLe: 'ASC', id: 'ASC' },
    });
    const ligne = (d: DemandeBottin, obs: string): LigneListeModele => {
      const x = d.donnees;
      const c = de(texte(x.categorie));
      return {
        nom: d.nomComplet,
        cycle: c.libelle,
        departement: texte(x.departement),
        etablissement: texte(x.etablissement),
        vague: '',
        montant: c.montant,
        telephone: texte(x.telephone),
        obs,
      };
    };
    const blocs = [
      {
        titre: 'AJOUTS VALIDES',
        lignes: ds
          .filter((d) => d.etat === 'VALIDEE')
          .map((d) => ligne(d, `Ajouté le ${quand(d.controleLe)}`)),
      },
      {
        titre: 'AJOUTS A VALIDER',
        lignes: ds
          .filter((d) => d.etat === 'A_CONTROLER')
          .map((d) => ligne(d, `Demandé le ${quand(d.faiteLe)}`)),
      },
      {
        titre: 'AJOUTS REFUSES',
        lignes: ds
          .filter((d) => d.etat === 'REJETEE')
          .map((d) => ligne(d, `Refusé${d.note ? ` : ${d.note}` : ''}`)),
      },
    ]
      .filter((b) => b.lignes.length)
      .map((b) => ({ ...b, titre: `${b.titre} (${b.lignes.length})` }));
    return {
      nomFichier: `${k.vol ? 'Volontaires' : 'Communautaires'} ajoutés au bottin - ${k.date}`,
      feuilles: [
        {
          type: 'LISTE',
          nom: 'Ajoutés',
          entete: 'CABINET',
          titre: k.titre,
          periode: ` AJOUTES PAR LE POINTAGE DU BOTTIN AU ${k.date.replace(/-/g, '/')} `,
          sousTitre: `${k.qui} AJOUTES / EFF : ${ds.filter((d) => d.etat === 'VALIDEE').length}`,
          blocs: blocs.length ? blocs : [{ titre: null, lignes: [] }],
          signature: false,
          pied: null,
        },
      ],
      signature: k.signature,
    };
  }

  /** Le classeur Excel au modèle de la bourse. */
  async excelModele(doc: ClasseurModele) {
    return {
      nom: `${doc.nomFichier}.xlsx`,
      contenu: await classeurModele(doc),
    };
  }
}

export const nomListe = (v: unknown): NomListe =>
  v === 'sortis' || v === 'payes' ? v : 'ajoutes';
export { volet };
