import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ROLES_CONTROLE, type UtilisateurConnecte } from '../auth/auth';
import { montantArrete } from '../common/lettres';
import { moisEnClair } from '../common/mois';
import { motsDuNom, ressemblance } from '../common/ressemblance';
import { StockageService } from '../common/stockage';
import { chercher, noter, preparer } from '../common/recherche-souple';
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
import {
  BottinService,
  etatVu,
  type Population,
  volet,
} from './bottin.service';
import {
  type ClasseurModele,
  classeurModele,
  departementDe,
  type FeuilleModele,
  type LigneListeModele,
  type LigneRetraitModele,
} from './classeur-bourse-modele';
import { ConfigEnrolementService } from './configuration';
import {
  DIPLOMES_ENROLEMENT,
  SPECIALITES_ENROLEMENT,
} from './enrolement.service';
import { VolontairesService } from './volontaires.service';

/**
 * Pointage du bottin (DG, 03/12/2026 ; refait le 04/12/2026) : chaque opération du compte qui pointe
 * (sortie au bottin, retrait, changement de département, réintégration, ajout d'un volontaire)
 * s'applique tout de suite au registre, avec l'état d'avant gardé (`donnees.avant`). Le contrôle
 * (chef de service, directeur, bureau d'études, DG) la revoit ensuite : il la confirme ou l'annule,
 * et l'annulation remet la personne comme avant. Le compte qui pointe ne voit rien du contrôle.
 * États : APPLIQUEE (faite, à revoir), VALIDEE (confirmée), ANNULEE (défaite) ; A_CONTROLER et
 * REJETEE : anciennes demandes d'avant le 04/12/2026 (pas encore appliquées / refusées).
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Motifs d'un changement de département (DGRHAS, 03/12/2026) : un motif et une explication, obligatoires. */
export const MOTIFS_TRANSFERT: Record<string, string> = {
  SANTE: 'Raison de santé (maladie)',
  FAMILLE: 'Rapprochement familial',
  SERVICE: 'Besoin du service',
  SECURITE: 'Sécurité',
  DDEPPSA: 'Décision de la DDEPPSA',
  AUTRE: 'Autre raison',
};

/** Catégorie de bourse proposée pour un diplôme de la saisie des enrôlements (modifiable). */
const CATEGORIE_DU_DIPLOME: Record<string, string> = {
  BET: 'PRESCOLAIRE',
  CFEEN: 'PRIMAIRE',
  DEMA: 'BEAUX_ARTS',
  DCAF: 'ADMINISTRATION',
  LICENCE: 'COLLEGE',
  MASTER: 'LYCEE',
};

/** Demandes qui portent sur une personne du registre : une seule à la fois. */
const TYPES_PERSONNE = ['SORTIE', 'RETRAIT', 'TRANSFERT', 'REINTEGRATION'];
const LIBELLE_TYPE: Record<string, string> = {
  SORTIE: 'sortie au bottin',
  RETRAIT: 'retrait',
  TRANSFERT: 'changement de département',
  REINTEGRATION: 'réintégration',
};

/**
 * Filtre de nom souple (fautes de frappe, sons OU/W, PH/F…, ordre des mots, accents, début de
 * mot), le même moteur que les autres recherches du système. null : pas de filtre.
 */
export const filtreSouple = (q?: string) => {
  const p = q ? preparer(q) : null;
  if (!p?.sons.length) return null;
  return (nom: string) => noter(p, preparer(nom)) >= 0.6;
};
export const ETATS_DEMANDE: Record<string, string> = {
  A_CONTROLER: 'À valider',
  VALIDEE: 'Validée',
  REJETEE: 'Refusée',
  APPLIQUEE: 'Faite',
  ANNULEE: 'Annulée',
};
/** Opérations qui ont pris effet dans le registre (faites, confirmées ou non). */
const ETATS_FAITS = ['APPLIQUEE', 'VALIDEE'];
/** Pour les listes : faite = comme validée, annulée = comme refusée (sans effet). */
const etatListe = (etat: string) =>
  etat === 'APPLIQUEE' ? 'VALIDEE' : etat === 'ANNULEE' ? 'REJETEE' : etat;
/** L'état d'avant une opération, gardé pour pouvoir l'annuler. */
interface AvantOperation {
  volontaire: Partial<Volontaire>;
  fiches: {
    id: number;
    statut: string;
    matricule: string | null;
    matriculeSolde: string | null;
    parcours: unknown;
    retrait: unknown;
  }[];
}
const CHAMPS_AVANT = [
  'statut',
  'motifSortie',
  'dateSortie',
  'premierMois',
  'departementId',
  'departementBrut',
  'etablissement',
] as const;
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

export type NomListe =
  | 'ajoutes'
  | 'sortis'
  | 'payes'
  | 'transferts'
  | 'reintegrations'
  | 'operations';

/** Filtres des listes à l'écran, repris tels quels par l'Excel et le PDF. */
export interface FiltreListe {
  departementId?: number;
  categorie?: string;
  motif?: string;
  etat?: string;
  q?: string;
  /** Le bottin (AAAA-MM) : période des listes et retraits « de ce bottin ». Sans lui : le dernier importé. */
  mois?: string;
  /** À l'écran : la liste générale et le RECAP, sans les feuilles des départements. */
  apercu?: boolean;
  /** Compte du contrôle : il voit aussi les anciennes demandes à valider et les annulées. */
  controle?: boolean;
  /** Retraits d'un bottin : seulement ses sorties au premier salaire (pas les retraits par motif). */
  sorties?: boolean;
  /** Seulement les retraits faits par le pointage (liste de toutes ses opérations). */
  pointageSeul?: boolean;
}

/** Les filtres lus dans l'adresse (?departement=&cycle=&motif=&etat=&q=&apercu=1). */
export const filtreDe = (q: Record<string, unknown>): FiltreListe => {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const etat = t(q.etat);
  return {
    departementId: Number(t(q.departement)) || undefined,
    categorie: t(q.cycle).slice(0, 40) || undefined,
    motif: t(q.motif).slice(0, 40) || undefined,
    etat: ['VALIDEE', 'A_CONTROLER', 'REJETEE'].includes(etat)
      ? etat
      : undefined,
    q: t(q.q).slice(0, 80) || undefined,
    mois: /^\d{4}-\d{2}$/.test(t(q.mois)) ? t(q.mois) : undefined,
    apercu: t(q.apercu) === '1',
    sorties: t(q.sorties) === '1',
  };
};

/**
 * Les filtres d'un compte : le compte du contrôle voit aussi les anciennes demandes à valider et
 * les opérations annulées ; les autres (« Pointage du bottin ») ne voient que ce qui est fait.
 */
export const filtrePour = (
  u: UtilisateurConnecte,
  q: Record<string, unknown>,
): FiltreListe => {
  const f = filtreDe(q);
  return DemandesBottinService.peutValider(u)
    ? { ...f, controle: true }
    : { ...f, etat: undefined, controle: false };
};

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
export class DemandesBottinService implements OnApplicationBootstrap {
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

  /** Sorties des personnes cochées au pointage : faites tout de suite, revues ensuite par le contrôle. */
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
            type: In(['SORTIE', 'RETRAIT']),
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
    // Sorties faites tout de suite ; le contrôle peut les annuler ensuite
    const r = await this.executer(u, nouvelles);
    erreurs.push(...r.erreurs);
    await this.journal.log(u, 'BOTTIN_DEMANDE_SORTIE', 'demande_bottin', null, {
      population,
      demandes: r.faites.size,
      erreurs: erreurs.length,
    });
    return { demandes: r.faites.size, erreurs };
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
    if (!t('diplome'))
      throw new BadRequestException(
        'Choisissez le diplôme (liste de la saisie des enrôlements).',
      );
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
    // L'opération prend effet tout de suite ; le contrôle peut l'annuler ensuite
    return this.executerUne(u, d);
  }

  /**
   * Personnes d'un volet cherchées par le nom, pour les demandes (retrait, changement de
   * département : en bourse ; réintégration : retirées). Recherche souple (DGRHAS, 03/12/2026) :
   * fautes de frappe, sons (OU/W, PH/F…), ordre des mots, accents.
   */
  async rechercher(q: string, population: Population, statut = 'EN_POSTE') {
    if (!preparer(q).sons.length) return [];
    const tous = await this.volontaires.find({
      where: { population, statut: statut === 'SORTI' ? 'SORTI' : 'EN_POSTE' },
    });
    const vols = chercher(
      q,
      tous.map((v) => ({ item: v, prepare: preparer(v.nomComplet) })),
      15,
    ).map((x) => x.item);
    if (!vols.length) return [];
    const attente = new Map(
      (
        await this.demandes.find({
          where: {
            type: In(TYPES_PERSONNE),
            etat: 'A_CONTROLER',
            volontaireId: In(vols.map((v) => v.id)),
          },
        })
      ).map((d) => [d.volontaireId, LIBELLE_TYPE[d.type] ?? d.type]),
    );
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    return vols.map((v) => {
      const m = v.motifSortie ? this.config.motif(v.motifSortie) : null;
      return {
        id: v.id,
        nomComplet: v.nomComplet,
        dateNaissance: v.dateNaissance,
        departementId: v.departementId,
        departement: v.departementId
          ? (deps.get(v.departementId) ?? null)
          : v.departementBrut,
        etablissement: v.etablissement,
        cycle: this.config.categorie(v.categorie, population)?.libelle ?? null,
        vague: v.vague,
        motif: m?.libelle ?? v.motifSortie,
        dateSortie: v.dateSortie,
        reintegrable: v.statut === 'SORTI' && (!m || m.reintegrable),
        /** Une demande sur cette personne attend déjà le contrôle (laquelle). */
        enAttente: attente.get(v.id) ?? null,
      };
    });
  }

  /**
   * La situation d'une personne cherchée par son nom (DGRHAS, 03/12/2026 : on vient demander au
   * pointage « où en est tel nom ? ») : volontaires et communautaires, en bourse ou retirés (motif,
   * date), dernier mois payé, demande en attente. Recherche souple : ordre des mots, accents,
   * début de mot et faute de frappe.
   */
  async situation(q: string) {
    const requete = preparer(q);
    if (!requete.sons.length) return { total: 0, personnes: [] };
    // Le même moteur souple que les autres recherches (sons, fautes, ordre, début de mot)
    const tous = await this.volontaires.find();
    const notes = tous
      .map((v) => ({ v, note: noter(requete, preparer(v.nomComplet)) }))
      .filter((x) => x.note >= 0.6)
      .sort(
        (a, b) =>
          b.note - a.note || a.v.nomComplet.localeCompare(b.v.nomComplet, 'fr'),
      );
    const vols = notes.slice(0, 30).map((x) => x.v);
    if (!vols.length) return { total: 0, personnes: [] };
    const ids = vols.map((v) => v.id);
    const [deps, paye, attente] = await Promise.all([
      this.deps.find(),
      this.volontaires.query<{ id: string; mois: string }[]>(
        `SELECT l."volontaireId" AS id, max(e.mois) AS mois
           FROM ligne_bourse l JOIN etat_bourse e ON e.id = l."etatId"
          WHERE e.statut = 'VALIDE' AND l."volontaireId" = ANY($1) GROUP BY 1`,
        [ids],
      ),
      this.demandes.find({
        where: { volontaireId: In(ids), etat: 'A_CONTROLER' },
        order: { faiteLe: 'DESC' },
      }),
    ]);
    const nomDep = new Map(deps.map((d) => [d.id, d.nom]));
    const dernier = new Map(paye.map((x) => [x.id, x.mois]));
    return {
      total: notes.length,
      personnes: vols.map((v) => {
        const pop =
          v.population === 'COMMUNAUTAIRE' ? 'COMMUNAUTAIRE' : 'VOLONTAIRE';
        const d = attente.find((x) => x.volontaireId === v.id);
        return {
          id: v.id,
          nom: v.nomComplet,
          naissance: v.dateNaissance,
          lieuNaissance: v.lieuNaissance,
          population: pop,
          enBourse: v.statut === 'EN_POSTE',
          reintegrable:
            v.statut === 'SORTI' &&
            (this.config.motif(v.motifSortie)?.reintegrable ?? true),
          motif: v.motifSortie
            ? (this.config.motif(v.motifSortie)?.libelle ?? v.motifSortie)
            : null,
          dateSortie: v.dateSortie,
          observation: v.observation,
          departement: v.departementId
            ? (nomDep.get(v.departementId) ?? null)
            : v.departementBrut,
          etablissement: v.etablissement,
          cycle:
            this.config.categorie(v.categorie, pop)?.libelle ??
            v.cycleBrut ??
            null,
          vague: v.vague,
          telephone: v.telephone,
          premierMois: v.premierMois,
          dernierMoisPaye: dernier.get(v.id) ?? null,
          enAttente: d
            ? {
                type: d.type,
                motif:
                  d.type === 'TRANSFERT'
                    ? `vers ${texte(d.donnees.versDepartement)}`
                    : texte(d.donnees.motifLibelle) || null,
                le: d.faiteLe,
              }
            : null,
        };
      }),
    };
  }

  /**
   * Retrait d'un volontaire pour un autre motif que le bottin (déserteur, décès, non partant…) :
   * une demande, validée par le contrôle comme les sorties. « Retiré par la DDEPPSA » est trop
   * vague : l'explication y est obligatoire (DGRHAS, 03/12/2026).
   */
  async demanderRetrait(
    u: UtilisateurConnecte,
    dto: {
      volontaireId?: string;
      motif?: string;
      date?: string;
      explication?: string;
    },
    piece: Express.Multer.File | undefined,
    population: Population,
  ) {
    const v = await this.volontaires.findOne({
      where: { id: texte(dto?.volontaireId) || undefined },
    });
    if (!v || !texte(dto?.volontaireId))
      throw new BadRequestException('Choisissez le volontaire à retirer.');
    if (v.population !== population)
      throw new BadRequestException(`${v.nomComplet} : pas dans cette liste.`);
    if (v.statut !== 'EN_POSTE')
      throw new BadRequestException(
        `${v.nomComplet} : déjà sorti du registre.`,
      );
    const motif = this.config.motif(texte(dto.motif));
    if (!motif || !motif.actif || motif.code === 'RECRUTE_FP')
      throw new BadRequestException(
        motif?.code === 'RECRUTE_FP'
          ? 'Un volontaire devenu fonctionnaire ou contractuel se retire par le bottin de la Solde.'
          : 'Choisissez le motif du retrait.',
      );
    const date = texte(dto.date);
    if (!DATE_RE.test(date))
      throw new BadRequestException(
        'Indiquez la date du retrait (départ, décès, abandon…).',
      );
    const explication = texte(dto.explication);
    if (motif.code === 'RETIRE_DDEPPSA' && explication.length < 10)
      throw new BadRequestException(
        '« Retiré par la DDEPPSA » : expliquez pourquoi la DDEPPSA le retire (10 caractères au moins).',
      );
    const deja = await this.demandes.findOne({
      where: {
        type: In(TYPES_PERSONNE),
        etat: 'A_CONTROLER',
        volontaireId: v.id,
      },
    });
    if (deja)
      throw new BadRequestException(
        `${v.nomComplet} : une opération (${LIBELLE_TYPE[deja.type] ?? deja.type}) est déjà en cours sur cette personne.`,
      );
    const fichier = piece
      ? await this.stockage.enregistrer('justificatifs', piece)
      : null;
    const dep = v.departementId
      ? await this.deps.findOne({ where: { id: v.departementId } })
      : null;
    const d = await this.demandes.save(
      this.demandes.create({
        type: 'RETRAIT',
        population,
        etat: 'A_CONTROLER',
        nomComplet: v.nomComplet,
        volontaireId: v.id,
        donnees: {
          motif: motif.code,
          motifLibelle: motif.libelle,
          date,
          explication: explication || null,
          dateNaissance: v.dateNaissance,
          departementId: v.departementId,
          departement: dep?.nom ?? v.departementBrut ?? null,
          etablissement: v.etablissement,
          categorie: v.categorie,
        },
        // La pièce (acte de décès, rapport de la DDEPPSA…) dans la place de la première photo
        photoPresence: fichier,
        faiteParId: u.id,
        faitePar: u.nom,
      }),
    );
    await this.journal.log(
      u,
      'BOTTIN_DEMANDE_RETRAIT',
      'demande_bottin',
      d.id,
      {
        nom: v.nomComplet,
        motif: motif.code,
      },
    );
    // L'opération prend effet tout de suite ; le contrôle peut l'annuler ensuite
    return this.executerUne(u, d);
  }

  /** Listes du formulaire : diplômes et spécialités (comme la saisie des enrôlements), motifs d'un changement de département. */
  references() {
    return {
      diplomes: Object.entries(DIPLOMES_ENROLEMENT).map(([code, d]) => ({
        code,
        libelle: d.libelle,
        categorie: CATEGORIE_DU_DIPLOME[code] ?? null,
      })),
      // Comme à la saisie des enrôlements : au collège et au lycée seulement
      specialites: SPECIALITES_ENROLEMENT,
      motifsTransfert: Object.entries(MOTIFS_TRANSFERT).map(
        ([code, libelle]) => ({
          code,
          libelle,
        }),
      ),
    };
  }

  /** La personne d'une demande (retrait, transfert, réintégration) : de ce volet, sans autre demande en attente. */
  private async personneDuVolet(
    id: unknown,
    population: Population,
    quoi: string,
  ) {
    const v = texte(id)
      ? await this.volontaires.findOne({ where: { id: texte(id) } })
      : null;
    if (!v) throw new BadRequestException(`Choisissez ${quoi}.`);
    if (v.population !== population)
      throw new BadRequestException(`${v.nomComplet} : pas dans cette liste.`);
    const deja = await this.demandes.findOne({
      where: {
        type: In(TYPES_PERSONNE),
        etat: 'A_CONTROLER',
        volontaireId: v.id,
      },
    });
    if (deja)
      throw new BadRequestException(
        `${v.nomComplet} : une opération (${LIBELLE_TYPE[deja.type] ?? deja.type}) est déjà en cours sur cette personne.`,
      );
    return v;
  }

  /**
   * Changement de département (DGRHAS, 03/12/2026 : il quitte la Sangha pour Pointe-Noire, pour
   * raison de santé ou autre) : une demande validée par le contrôle, motif ET explication
   * obligatoires. Validée : le département change dans le registre, les listes et le RECAP suivent.
   */
  async demanderTransfert(
    u: UtilisateurConnecte,
    dto: {
      volontaireId?: string;
      departementId?: string | number;
      etablissement?: string;
      motif?: string;
      explication?: string;
      date?: string;
    },
    piece: Express.Multer.File | undefined,
    population: Population,
  ) {
    const v = await this.personneDuVolet(
      dto?.volontaireId,
      population,
      'la personne à changer de département',
    );
    if (v.statut !== 'EN_POSTE')
      throw new BadRequestException(
        `${v.nomComplet} : retiré du registre. Demandez d’abord sa réintégration.`,
      );
    const vers = await this.deps.findOne({
      where: { id: Number(dto.departementId) || 0 },
    });
    if (!vers)
      throw new BadRequestException('Choisissez le nouveau département.');
    if (vers.id === v.departementId)
      throw new BadRequestException(
        `${v.nomComplet} est déjà dans le département ${vers.nom}.`,
      );
    const motif = texte(dto.motif);
    if (!MOTIFS_TRANSFERT[motif])
      throw new BadRequestException('Choisissez le motif du changement.');
    const explication = texte(dto.explication);
    if (explication.length < 10)
      throw new BadRequestException(
        'Expliquez le changement de département (10 caractères au moins) : maladie, certificat, décision…',
      );
    const date = texte(dto.date);
    if (!DATE_RE.test(date))
      throw new BadRequestException('Indiquez la date du changement.');
    const avant = v.departementId
      ? await this.deps.findOne({ where: { id: v.departementId } })
      : null;
    const fichier = piece
      ? await this.stockage.enregistrer('justificatifs', piece)
      : null;
    const d = await this.demandes.save(
      this.demandes.create({
        type: 'TRANSFERT',
        population,
        etat: 'A_CONTROLER',
        nomComplet: v.nomComplet,
        volontaireId: v.id,
        donnees: {
          motif,
          motifLibelle: MOTIFS_TRANSFERT[motif],
          explication,
          date,
          dateNaissance: v.dateNaissance,
          departementId: v.departementId,
          departement: avant?.nom ?? v.departementBrut ?? null,
          etablissement: v.etablissement,
          versDepartementId: vers.id,
          versDepartement: vers.nom,
          versEtablissement: texte(dto.etablissement).slice(0, 200) || null,
          categorie: v.categorie,
        },
        photoPresence: fichier,
        faiteParId: u.id,
        faitePar: u.nom,
      }),
    );
    await this.journal.log(
      u,
      'BOTTIN_DEMANDE_TRANSFERT',
      'demande_bottin',
      d.id,
      { nom: v.nomComplet, de: avant?.nom ?? null, vers: vers.nom, motif },
    );
    // L'opération prend effet tout de suite ; le contrôle peut l'annuler ensuite
    return this.executerUne(u, d);
  }

  /**
   * Réintégration d'un retiré (DGRHAS, 03/12/2026) : une demande validée par le contrôle, avec
   * l'explication. Seulement si le motif de sortie le permet (Paramètres de l'enrôlement :
   * pas un décès ni un passage en fonctionnaire). Validée : la bourse reprend le mois de la reprise.
   */
  async demanderReintegration(
    u: UtilisateurConnecte,
    dto: { volontaireId?: string; date?: string; explication?: string },
    piece: Express.Multer.File | undefined,
    population: Population,
  ) {
    const v = await this.personneDuVolet(
      dto?.volontaireId,
      population,
      'la personne à réintégrer',
    );
    if (v.statut !== 'SORTI')
      throw new BadRequestException(`${v.nomComplet} est en bourse.`);
    const motif = this.config.motif(v.motifSortie);
    if (motif && !motif.reintegrable)
      throw new BadRequestException(
        `${v.nomComplet} : retiré pour « ${motif.libelle} », la réintégration n’est pas permise (Paramètres de l’enrôlement).`,
      );
    const explication = texte(dto.explication);
    if (explication.length < 10)
      throw new BadRequestException(
        'Expliquez la réintégration (10 caractères au moins) : retour au poste, erreur de retrait…',
      );
    const date = texte(dto.date);
    if (!DATE_RE.test(date))
      throw new BadRequestException(
        'Indiquez la date de reprise : la bourse reprend ce mois-là.',
      );
    if (v.dateSortie && date < String(v.dateSortie).slice(0, 10))
      throw new BadRequestException(
        `La reprise ne peut pas précéder la sortie (${String(v.dateSortie).slice(0, 10).split('-').reverse().join('/')}).`,
      );
    const dep = v.departementId
      ? await this.deps.findOne({ where: { id: v.departementId } })
      : null;
    const fichier = piece
      ? await this.stockage.enregistrer('justificatifs', piece)
      : null;
    const d = await this.demandes.save(
      this.demandes.create({
        type: 'REINTEGRATION',
        population,
        etat: 'A_CONTROLER',
        nomComplet: v.nomComplet,
        volontaireId: v.id,
        donnees: {
          date,
          explication,
          motifSortie: v.motifSortie,
          motifSortieLibelle: motif?.libelle ?? v.motifSortie,
          dateSortie: v.dateSortie ? String(v.dateSortie).slice(0, 10) : null,
          dateNaissance: v.dateNaissance,
          departementId: v.departementId,
          departement: dep?.nom ?? v.departementBrut ?? null,
          etablissement: v.etablissement,
          categorie: v.categorie,
        },
        photoPresence: fichier,
        faiteParId: u.id,
        faitePar: u.nom,
      }),
    );
    await this.journal.log(
      u,
      'BOTTIN_DEMANDE_REINTEGRATION',
      'demande_bottin',
      d.id,
      { nom: v.nomComplet, motifSortie: v.motifSortie },
    );
    // L'opération prend effet tout de suite ; le contrôle peut l'annuler ensuite
    return this.executerUne(u, d);
  }

  /**
   * Opérations d'un volet, les plus récentes d'abord. Le compte du contrôle voit leur état de revue
   * (à revoir, confirmée, annulée) ; le compte qui pointe voit seulement « faite » ou « annulée ».
   */
  async liste(u: UtilisateurConnecte, population: Population) {
    const ds = await this.demandes.find({
      where: { population },
      order: { faiteLe: 'DESC', id: 'DESC' },
      take: 3000,
    });
    const controle = DemandesBottinService.peutValider(u);
    // À revoir : faites et pas encore confirmées, ou anciennes demandes pas encore appliquées
    const compter = (type: string) =>
      ds.filter(
        (d) =>
          d.type === type &&
          (d.etat === 'A_CONTROLER' || d.etat === 'APPLIQUEE'),
      ).length;
    const etatPour = (etat: string) => etatVu(etat, controle);
    return {
      peutValider: controle,
      aValider: {
        SORTIE: compter('SORTIE'),
        AJOUT: compter('AJOUT'),
        RETRAIT: compter('RETRAIT'),
        TRANSFERT: compter('TRANSFERT'),
        REINTEGRATION: compter('REINTEGRATION'),
      },
      demandes: ds.map((d) => ({
        id: d.id,
        type: d.type,
        etat: etatPour(d.etat),
        nomComplet: d.nomComplet,
        statut: d.statut,
        donnees: d.donnees,
        photos: {
          presence: !!d.photoPresence,
          priseService: !!d.photoPriseService,
        },
        faitePar: d.faitePar,
        faiteLe: d.faiteLe,
        /** L'opération est de la personne connectée : elle peut la défaire, pas la revoir. */
        moi: d.faiteParId === u.id,
        /** Son auteur peut encore la défaire (faite, pas encore confirmée). */
        defaire:
          d.faiteParId === u.id &&
          (d.etat === 'APPLIQUEE' || d.etat === 'A_CONTROLER'),
        controlePar: controle ? d.controlePar : null,
        controleLe: controle ? d.controleLe : null,
        note: controle ? d.note : null,
        volontaireId: d.volontaireId,
      })),
    };
  }

  /**
   * Revue par un compte du contrôle. Opération faite (APPLIQUEE) : « VALIDER » la confirme,
   * « REFUSER » l'annule (la personne redevient comme avant). Ancienne demande pas encore appliquée
   * (A_CONTROLER, d'avant le 04/12/2026) : « VALIDER » l'applique, « REFUSER » la refuse.
   */
  async decider(
    u: UtilisateurConnecte,
    population: Population,
    dto: { ids?: number[]; decision?: string; note?: string },
  ) {
    if (!DemandesBottinService.peutValider(u))
      throw new ForbiddenException(
        'Seuls les comptes du contrôle (chef de service, directeur, bureau d’études, DG) revoient les opérations du bottin.',
      );
    const ids = (Array.isArray(dto?.ids) ? dto.ids : [])
      .map(Number)
      .filter((x) => x > 0);
    if (!ids.length) throw new BadRequestException('Cochez les opérations.');
    const valider = dto.decision === 'VALIDER';
    const note = texte(dto.note);
    if (!valider && note.length < 3)
      throw new BadRequestException('Écrivez pourquoi vous annulez.');
    const toutes = await this.demandes.find({
      where: {
        id: In(ids),
        population,
        etat: In(['A_CONTROLER', ...ETATS_FAITS]),
      },
    });
    const erreurs: string[] = [];
    // L'auteur d'une opération ne la revoit pas lui-même (sauf le DG)
    const ds = toutes.filter((d) => {
      if (d.faiteParId === u.id && u.role !== 'DG') {
        erreurs.push(
          `${d.nomComplet} : c’est votre opération, un autre compte du contrôle la revoit.`,
        );
        return false;
      }
      return true;
    });
    let faites = 0;
    const anciennes = ds.filter((d) => d.etat === 'A_CONTROLER');
    const appliquees = ds.filter((d) => ETATS_FAITS.includes(d.etat));
    if (valider) {
      const r = await this.appliquer(u, anciennes, 'VALIDEE', note);
      faites += r.faites.size;
      erreurs.push(...r.erreurs);
      const aConfirmer = appliquees.filter((d) => d.etat === 'APPLIQUEE');
      if (aConfirmer.length)
        await this.demandes.update(
          { id: In(aConfirmer.map((d) => d.id)) },
          {
            etat: 'VALIDEE',
            controlePar: u.nom,
            controleLe: new Date(),
            note: note || null,
          },
        );
      faites += aConfirmer.length;
    } else {
      if (anciennes.length)
        await this.demandes.update(
          { id: In(anciennes.map((d) => d.id)) },
          {
            etat: 'REJETEE',
            controlePar: u.nom,
            controleLe: new Date(),
            note,
          },
        );
      faites += anciennes.length;
      const r = await this.annuler(u, appliquees, note);
      faites += r.faites;
      erreurs.push(...r.erreurs);
    }
    await this.journal.log(
      u,
      valider ? 'BOTTIN_DEMANDE_VALIDEE' : 'BOTTIN_OPERATION_ANNULEE',
      'demande_bottin',
      null,
      { population, demandes: faites, erreurs: erreurs.length },
    );
    return { faites, erreurs };
  }

  /**
   * L'opération enregistrée prend effet tout de suite (DG, 04/12/2026). Si le registre la refuse
   * (déjà sorti, motif inactif…), elle n'est pas gardée et la raison est renvoyée.
   */
  private async executer(u: UtilisateurConnecte, ds: DemandeBottin[]) {
    const r = await this.appliquer(u, ds, 'APPLIQUEE', '');
    const ratees = ds.filter((d) => !r.faites.has(d.id));
    if (ratees.length) {
      await this.demandes.delete({ id: In(ratees.map((d) => d.id)) });
      for (const d of ratees) {
        await this.stockage.supprimer('justificatifs', d.photoPresence);
        await this.stockage.supprimer('justificatifs', d.photoPriseService);
      }
    }
    return r;
  }

  /** Une seule opération : faite, ou la raison du refus. */
  private async executerUne(u: UtilisateurConnecte, d: DemandeBottin) {
    const r = await this.executer(u, [d]);
    if (!r.faites.has(d.id))
      throw new BadRequestException(
        (r.erreurs[0] ?? `${d.nomComplet} : opération impossible.`).replace(
          `${d.nomComplet} : `,
          '',
        ),
      );
    return { id: d.id, fait: true };
  }

  /** Au démarrage, sans le retarder : les anciennes demandes encore en attente prennent effet. */
  onApplicationBootstrap() {
    setTimeout(() => {
      this.appliquerAnciennes().catch((e: Error) =>
        console.error('Pointage du bottin, anciennes demandes :', e.message),
      );
    }, 5000);
  }

  /**
   * Les demandes d'avant le 04/12/2026 encore « à valider » prennent effet comme si elles venaient
   * d'être faites (DGRHAS, 04/12/2026 : le compte qui pointe ne doit jamais voir son travail « pas
   * appliqué »). Faites au nom de leur auteur ; le contrôle peut toujours les annuler. Une demande
   * que le registre refuse reste en attente, pour le contrôle.
   */
  async appliquerAnciennes() {
    const ds = await this.demandes.find({
      where: { etat: 'A_CONTROLER' },
      order: { id: 'ASC' },
    });
    const parAuteur = new Map<string, DemandeBottin[]>();
    for (const d of ds)
      if (d.faiteParId)
        parAuteur.set(d.faiteParId, [
          ...(parAuteur.get(d.faiteParId) ?? []),
          d,
        ]);
    for (const [id, liste] of parAuteur) {
      const [x] = await this.demandes.query<
        {
          id: string;
          email: string;
          nom: string;
          role: UtilisateurConnecte['role'];
          departementId: number | null;
        }[]
      >(
        `SELECT id, email, nom, role, "departementId" FROM utilisateur WHERE id::text = $1`,
        [id],
      );
      if (!x) continue;
      const u: UtilisateurConnecte = { ...x, initiales: null };
      const r = await this.appliquer(u, liste, 'APPLIQUEE', '');
      await this.journal.log(
        u,
        'BOTTIN_ANCIENNES_APPLIQUEES',
        'demande_bottin',
        null,
        { faites: r.faites.size, erreurs: r.erreurs },
      );
    }
  }

  /** L'état d'avant (registre et fiches du personnel liées), gardé pour pouvoir annuler. */
  private async photographier(volontaireId: string): Promise<AvantOperation> {
    const v = await this.volontaires.findOne({ where: { id: volontaireId } });
    const volontaire: Record<string, unknown> = {};
    for (const k of CHAMPS_AVANT) volontaire[k] = v ? v[k] : null;
    const fiches = await this.volontaires.query<AvantOperation['fiches']>(
      `SELECT id, statut, matricule, donnees->>'MATRICULE_SOLDE' AS "matriculeSolde", parcours, retrait
         FROM agent_recense WHERE "volontaireId" = $1`,
      [volontaireId],
    );
    return { volontaire: volontaire, fiches };
  }

  /** Fin d'une opération : son état, l'état d'avant, qui l'a confirmée. */
  private async marquer(
    d: DemandeBottin,
    etat: 'APPLIQUEE' | 'VALIDEE',
    u: UtilisateurConnecte,
    note: string,
    avant: AvantOperation | undefined,
  ) {
    d.etat = etat;
    if (avant) d.donnees = { ...d.donnees, avant };
    // Faite tout de suite (pas une ancienne demande validée plus tard) : sa date est celle de l'opération
    if (etat === 'APPLIQUEE') d.donnees = { ...d.donnees, immediat: true };
    if (etat === 'VALIDEE') {
      d.controlePar = u.nom;
      d.controleLe = new Date();
      d.note = note || null;
    }
    await this.demandes.save(d);
  }

  /** Les effets dans le registre (sortie, retrait, changement, réintégration, ajout). */
  private async appliquer(
    u: UtilisateurConnecte,
    ds: DemandeBottin[],
    etat: 'APPLIQUEE' | 'VALIDEE',
    note: string,
  ) {
    const erreurs: string[] = [];
    const faites = new Set<number>();
    if (!ds.length) return { faites, erreurs };
    const qui =
      etat === 'APPLIQUEE' ? `faite par ${u.nom}` : `validée par ${u.nom}`;
    const avants = new Map<number, AvantOperation>();
    for (const d of ds)
      if (d.volontaireId && d.type !== 'AJOUT')
        avants.set(d.id, await this.photographier(d.volontaireId));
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
          await this.marquer(d, etat, u, note, avants.get(d.id));
          faites.add(d.id);
        } else
          erreurs.push(
            `${d.nomComplet} : ${r.erreursPar[d.volontaireId!] ?? 'sortie impossible'}`,
          );
    }
    // Retraits (déserteur, décès…) : la sortie du registre avec le motif, la date et l'explication
    const retraits = ds.filter((d) => d.type === 'RETRAIT' && d.volontaireId);
    for (const d of retraits) {
      const x = d.donnees;
      try {
        await this.registre.sortir(
          u,
          d.volontaireId!,
          {
            motif: texte(x.motif),
            date: texte(x.date),
            observation:
              `Retrait demandé au pointage du bottin (demande n° ${d.id} de ${d.faitePar ?? '—'}, ${qui})${x.explication ? ` : ${texte(x.explication)}` : ''}`.slice(
                0,
                1000,
              ),
          },
          false,
        );
        await this.marquer(d, etat, u, note, avants.get(d.id));
        faites.add(d.id);
      } catch (e) {
        erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
      }
    }
    // Changements de département : le registre change, les listes et le RECAP suivent
    const transferts = ds.filter(
      (d) => d.type === 'TRANSFERT' && d.volontaireId,
    );
    for (const d of transferts) {
      const x = d.donnees;
      try {
        await this.registre.transferer(
          u,
          d.volontaireId!,
          {
            departementId: Number(x.versDepartementId),
            etablissement: texte(x.versEtablissement) || null,
            date: texte(x.date),
            motif: texte(x.motif),
            observation:
              `Changement de département demandé au pointage du bottin (demande n° ${d.id} de ${d.faitePar ?? '—'}, ${qui}) : ${texte(x.motifLibelle)} — ${texte(x.explication)}`.slice(
                0,
                1000,
              ),
          },
          false,
        );
        await this.marquer(d, etat, u, note, avants.get(d.id));
        faites.add(d.id);
      } catch (e) {
        erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
      }
    }
    // Réintégrations : la personne revient en bourse le mois de la reprise
    const reintegrations = ds.filter(
      (d) => d.type === 'REINTEGRATION' && d.volontaireId,
    );
    for (const d of reintegrations) {
      const x = d.donnees;
      try {
        await this.registre.reintegrer(
          u,
          d.volontaireId!,
          {
            date: texte(x.date),
            observation:
              `Réintégration demandée au pointage du bottin (demande n° ${d.id} de ${d.faitePar ?? '—'}, ${qui}) : ${texte(x.explication)}`.slice(
                0,
                1000,
              ),
          },
          false,
        );
        await this.marquer(d, etat, u, note, avants.get(d.id));
        faites.add(d.id);
      } catch (e) {
        erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
      }
    }
    if (retraits.length || transferts.length || reintegrations.length)
      await this.registre.lierApresSerie();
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
            `Ajouté au pointage du bottin : demande n° ${d.id} de ${d.faitePar ?? '—'}, ${qui}.${x.observation ? ` ${texte(x.observation)}` : ''}`.slice(
              0,
              1000,
            ),
          // Le doublon a été vérifié à la demande, puis par le contrôle
          forcer: true,
        })) as { volontaire: { id: string } };
        d.volontaireId = f.volontaire.id;
        await this.marquer(d, etat, u, note, undefined);
        faites.add(d.id);
      } catch (e) {
        erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
      }
    }
    return { faites, erreurs };
  }

  /**
   * Annulation d'opérations faites : la personne redevient comme avant (registre et fiche du
   * personnel) ; un ajout est effacé s'il n'a encore été payé sur aucun état. Les plus récentes
   * d'abord : une opération suivie d'une autre sur la même personne s'annule après elle.
   */
  private async annuler(
    u: UtilisateurConnecte,
    ds: DemandeBottin[],
    note: string,
  ) {
    const erreurs: string[] = [];
    let faites = 0;
    for (const d of [...ds].sort((a, b) => b.id - a.id)) {
      try {
        await this.annulerUne(u, d, note);
        faites++;
      } catch (e) {
        erreurs.push(`${d.nomComplet} : ${(e as Error).message}`);
      }
    }
    if (faites) await this.registre.lierApresSerie();
    return { faites, erreurs };
  }

  private async annulerUne(
    u: UtilisateurConnecte,
    d: DemandeBottin,
    note: string,
  ) {
    const id = d.volontaireId;
    if (!id) throw new Error('personne introuvable.');
    const suivante = await this.demandes
      .createQueryBuilder('d')
      .where('d."volontaireId" = :id AND d.id > :n AND d.etat IN (:...etats)', {
        id,
        n: d.id,
        etats: ETATS_FAITS,
      })
      .getOne();
    if (suivante)
      throw new Error(
        `une opération plus récente (${LIBELLE_TYPE[suivante.type] ?? suivante.type}) a suivi : annulez-la d’abord.`,
      );
    if (d.type === 'AJOUT') {
      const [n] = await this.volontaires.query<{ n: number }[]>(
        `SELECT (SELECT count(*) FROM ligne_bourse WHERE "volontaireId" = $1)
              + (SELECT count(*) FROM ligne_mise_en_route WHERE "volontaireId" = $1)
              + (SELECT count(*) FROM regularisation WHERE "volontaireId" = $1) AS n`,
        [id],
      );
      if (Number(n?.n) > 0)
        throw new Error(
          'déjà sur un état de la bourse : retirez-le plutôt (motif Doublon ou autre).',
        );
      // Le volontaire est né de cet ajout : toute fiche que le registre a créée pour lui est
      // effacée (elle peut précéder l'opération de quelques millisecondes) ; une fiche qui existait
      // déjà (liée par nom) est seulement déliée
      await this.volontaires.query(
        `DELETE FROM agent_recense WHERE "volontaireId" = $1 AND "creePar" = 'Registre des volontaires'`,
        [id],
      );
      await this.volontaires.query(
        `UPDATE agent_recense SET "volontaireId" = NULL WHERE "volontaireId" = $1`,
        [id],
      );
      await this.volontaires.query(
        `UPDATE ligne_rapport_personnel SET "volontaireId" = NULL WHERE "volontaireId" = $1`,
        [id],
      );
      await this.volontaires.query(
        `DELETE FROM mouvement_volontaire WHERE "volontaireId" = $1`,
        [id],
      );
      await this.volontaires.delete(id);
    } else {
      const avant = d.donnees.avant as AvantOperation | undefined;
      if (!avant?.volontaire)
        throw new Error(
          'opération faite avant le 04/12/2026 : elle ne s’annule pas ici (corrigez la fiche du registre).',
        );
      await this.volontaires.update(id, avant.volontaire);
      const gardees = avant.fiches.map((f) => f.id);
      // Fiche du personnel créée par l'opération (sortie au bottin sans fiche) : effacée
      await this.volontaires.query(
        `DELETE FROM agent_recense WHERE "volontaireId" = $1 AND NOT (id = ANY($2::int[]))
            AND "creePar" = 'Registre des volontaires' AND "creeLe" >= $3`,
        [id, gardees, d.faiteLe],
      );
      for (const f of avant.fiches)
        await this.volontaires.query(
          `UPDATE agent_recense
              SET statut = $2, matricule = $3,
                  donnees = CASE WHEN $4::text IS NULL THEN donnees - 'MATRICULE_SOLDE'
                                 ELSE jsonb_set(donnees, '{MATRICULE_SOLDE}', to_jsonb($4::text)) END,
                  parcours = $5::jsonb, retrait = $6::jsonb
            WHERE id = $1`,
          [
            f.id,
            f.statut,
            f.matricule,
            f.matriculeSolde,
            JSON.stringify(f.parcours ?? []),
            f.retrait === null || f.retrait === undefined
              ? null
              : JSON.stringify(f.retrait),
          ],
        );
      await this.volontaires.query(
        `INSERT INTO mouvement_volontaire ("volontaireId", type, "dateEffet", motif, details, par)
         VALUES ($1, 'ANNULATION', CURRENT_DATE, $2, $3::jsonb, $4)`,
        [
          id,
          d.type,
          JSON.stringify({
            observation: `Annulation de l’opération n° ${d.id} (${LIBELLE_TYPE[d.type] ?? d.type})${note ? ` : ${note}` : ''}`,
          }),
          u.nom,
        ],
      );
    }
    await this.demandes.update(d.id, {
      etat: 'ANNULEE',
      controlePar: u.nom,
      controleLe: new Date(),
      note: note || null,
    });
  }

  /**
   * Son auteur défait son opération (erreur de saisie) tant que le contrôle ne l'a pas confirmée ;
   * une ancienne demande pas encore appliquée est simplement retirée.
   */
  async retirer(u: UtilisateurConnecte, id: number) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d) throw new NotFoundException('Opération introuvable.');
    if (d.faiteParId !== u.id)
      throw new ForbiddenException('Seul son auteur défait une opération.');
    if (d.etat === 'APPLIQUEE') {
      const r = await this.annuler(u, [d], 'Défaite par son auteur');
      if (!r.faites)
        throw new BadRequestException(
          (r.erreurs[0] ?? 'Impossible de défaire.').replace(
            `${d.nomComplet} : `,
            '',
          ),
        );
      await this.journal.log(
        u,
        'BOTTIN_OPERATION_DEFAITE',
        'demande_bottin',
        id,
        { nom: d.nomComplet },
      );
      return { retiree: true };
    }
    if (d.etat !== 'A_CONTROLER')
      throw new BadRequestException(
        'Opération déjà revue : elle ne se défait plus.',
      );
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
    // La pièce d'un retrait est gardée à la place de la photo de présence
    const nom =
      quoi === 'presence' || quoi === 'piece'
        ? d?.photoPresence
        : d?.photoPriseService;
    if (!d || !nom) throw new NotFoundException('Photo introuvable.');
    return nom;
  }

  /* ------------------------------- Listes ------------------------------- */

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
  private async cadreDuModele(population: Population, periode?: string | null) {
    const vol = population === 'VOLONTAIRE';
    const aujourdhui = new Date().toLocaleDateString('fr-CA', {
      timeZone: 'Africa/Brazzaville',
    });
    // La période est le mois du bottin (le dernier importé), pas le jour de l'impression (DGRHAS, 03/12/2026)
    const mois =
      periode ??
      (await this.moisDePeriode(population)) ??
      aujourdhui.slice(0, 7);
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

  /** Les bottins importés dans ce volet (les bottins communs d'avant comptent pour les deux), du plus ancien au plus récent. */
  private async bottinsDuVolet(population: Population) {
    return this.volontaires.query<{ mois: string; debut: Date }[]>(
      `SELECT mois, min("creeLe") AS debut FROM ligne_bottin
        WHERE population = $1 OR population IS NULL
        GROUP BY mois ORDER BY mois`,
      [population],
    );
  }

  /** Le mois du dernier bottin importé dans ce volet (null : aucun). */
  private async moisDePeriode(population: Population) {
    return (await this.bottinsDuVolet(population)).at(-1)?.mois ?? null;
  }

  /**
   * Les demandes faites « pendant » un bottin : de son import à l'import du bottin suivant (le
   * premier bottin prend aussi tout ce qui précède, le dernier tout ce qui suit).
   */
  private async pendantLeBottin(population: Population, mois: string) {
    const b = await this.bottinsDuVolet(population);
    const i = b.findIndex((x) => x.mois === mois);
    if (i < 0) return () => false;
    const du = i === 0 ? null : new Date(b[i].debut).getTime();
    const au = b[i + 1] ? new Date(b[i + 1].debut).getTime() : null;
    return (d: Date) => {
      const t = new Date(d).getTime();
      return (du === null || t >= du) && (au === null || t < au);
    };
  }

  /** Le classeur d'une liste (ajoutés, retraits, payés), au modèle de la bourse, filtré comme à l'écran. */
  async classeurListe(
    nom: NomListe,
    population: Population,
    f: FiltreListe = {},
  ): Promise<ClasseurModele> {
    // Hors contrôle : seulement ce qui est fait (ni anciennes demandes, ni annulées)
    if (!f.controle && f.controle !== undefined) f = { ...f, etat: 'VALIDEE' };
    if (nom === 'sortis')
      return this.classeurRetraits(population, f.mois ?? null, f);
    if (nom === 'ajoutes') return this.classeurAjoutes(population, f);
    if (nom === 'transferts' || nom === 'reintegrations')
      return this.classeurMouvements(
        population,
        nom === 'transferts' ? 'TRANSFERT' : 'REINTEGRATION',
        f,
      );
    if (nom === 'operations') return this.classeurOperations(population, f);
    return this.classeurPayes(population, f);
  }

  /** Les filtres en clair, pour le nom du fichier (« Bouenza - Collège - Déserteur »). */
  private async filtresEnClair(f: FiltreListe, population: Population) {
    const morceaux: string[] = [];
    if (f.departementId)
      morceaux.push(
        (await this.deps.findOne({ where: { id: f.departementId } }))?.nom ??
          '',
      );
    if (f.categorie)
      morceaux.push(
        this.config.categorie(f.categorie, population)?.libelle ?? f.categorie,
      );
    if (f.motif)
      morceaux.push(this.config.motif(f.motif)?.libelle.split(' (')[0] ?? '');
    // Le compte du pointage ne voit jamais l’état du contrôle, même dans le nom du fichier
    if (f.etat && f.controle !== false)
      morceaux.push(ETATS_DEMANDE[f.etat] ?? '');
    if (f.q) morceaux.push(`« ${f.q} »`);
    const t = morceaux.filter(Boolean).join(' - ');
    return t ? ` (${t})` : '';
  }

  /** Volontaires payés aujourd'hui : liste générale, une feuille par département, RECAP. */
  private async classeurPayes(
    population: Population,
    f: FiltreListe,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population, f.mois);
    const { groupes, de } = this.cyclesDuModele(population);
    const rangDep = new Map(k.deps.map((d, i) => [d.id, i]));
    const garde = filtreSouple(f.q);
    const vols = (
      await this.volontaires.find({ where: { population, statut: 'EN_POSTE' } })
    )
      .filter(
        (v) =>
          (!f.departementId || v.departementId === f.departementId) &&
          (!f.categorie || v.categorie === f.categorie) &&
          (!garde || garde(v.nomComplet)),
      )
      .sort(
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
        id: d.id,
        vols: vols.filter((v) => v.departementId === d.id),
      })),
      {
        feuille: 'Département non renseigné',
        nom: 'Département non renseigné',
        id: null,
        vols: vols.filter(
          (v) => !v.departementId || !rangDep.has(v.departementId),
        ),
      },
    ];
    // À l'écran (aperçu), seulement la liste générale et le RECAP
    if (!f.apercu)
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
    // Le RECAP : tous les départements (un département filtré : lui seul)
    const recap = parDep
      .filter((d) =>
        f.departementId
          ? d.id === f.departementId
          : d.id !== null || d.vols.length,
      )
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
    // Avant le RECAP : les retraits validés de ce bottin (DGRHAS, 03/12/2026), mêmes filtres
    const retraits = await this.classeurRetraits(population, k.mois, {
      ...f,
      etat: 'VALIDEE',
      motif: undefined,
    });
    feuilles.push(...retraits.feuilles.filter((x) => x.type === 'RETRAITS'));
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
      nomFichier: `Bourse ${k.Mois} - ${k.vol ? 'volontaires' : 'communautaires'} payés au ${k.date}${await this.filtresEnClair(f, population)}`,
      feuilles,
      signature: k.signature,
    };
  }

  /**
   * Les retraits au format de la feuille RETRAITS : retrouvés au bottin de la Solde (devenus
   * fonctionnaires ou contractuels) et retraits pour un autre motif (déserteur, décès…). Tous, ou
   * ceux d'un bottin (mois du premier salaire). Les demandes à valider et les refusées suivent,
   * chacune sur sa feuille. « Nombre de mois » : mois de bourse payés (états validés) depuis le
   * premier salaire ou la date du retrait.
   */
  async classeurRetraits(
    population: Population,
    mois: string | null,
    f: FiltreListe = {},
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population, mois);
    const { de, sansAccent } = this.cyclesDuModele(population);
    // Un bottin : ses sorties (premier salaire ce mois) et les retraits demandés pendant ce bottin
    const pendant = mois ? await this.pendantLeBottin(population, mois) : null;
    const ds = (
      await this.demandes.find({
        where: { type: In(['SORTIE', 'RETRAIT']), population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      })
    ).filter(
      (d) =>
        (!f.sorties || d.type === 'SORTIE') &&
        (!mois ||
          (d.type === 'SORTIE'
            ? texte(d.donnees.mois) === mois
            : !!pendant?.(d.faiteLe))),
    );
    // Sorties faites avant le contrôle des demandes (pointages d'avant le 03/12/2026)
    const avant = (
      await this.volontaires.query<
        { id: string; dateSortie: string | null; par: string | null }[]
      >(
        `SELECT v.id, v."dateSortie"::text AS "dateSortie", m.par
           FROM volontaire v
           JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                          ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
          WHERE v.population = $1 AND v.statut = 'SORTI' AND v."motifSortie" = 'RECRUTE_FP'
            AND m.details->>'observation' LIKE 'Premier salaire au bottin%'
            AND NOT EXISTS (SELECT 1 FROM demande_bottin d WHERE d."volontaireId" = v.id AND d.type = 'SORTIE')`,
        [population],
      )
    ).filter((v) => !mois || v.dateSortie?.slice(0, 7) === mois);
    // La liste générale des retraits (sans bottin) : TOUS les retirés du registre, même ceux sortis
    // ailleurs que par le pointage (états de paiement, registre, alignement) — DGRHAS, 04/12/2026
    const dejaVus = new Set([
      ...ds
        .filter((d) => etatListe(d.etat) !== 'REJETEE')
        .map((d) => d.volontaireId),
      ...avant.map((v) => v.id),
    ]);
    const registre =
      mois || f.sorties || f.pointageSeul
        ? []
        : (
            await this.volontaires.query<
              {
                id: string;
                dateSortie: string | null;
                motif: string | null;
                par: string | null;
                comment: string | null;
              }[]
            >(
              `SELECT v.id, v."dateSortie"::text AS "dateSortie", v."motifSortie" AS motif,
                      m.par, m.details->>'observation' AS comment
                 FROM volontaire v
                 LEFT JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                                     ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
                WHERE v.population = $1 AND v.statut = 'SORTI'
                ORDER BY v."dateSortie" NULLS FIRST, v."nomComplet"`,
              [population],
            )
          ).filter((v) => !dejaVus.has(v.id));
    const ids = [
      ...new Set([
        ...ds.map((d) => d.volontaireId).filter((x): x is string => !!x),
        ...avant.map((v) => v.id),
        ...registre.map((v) => v.id),
      ]),
    ];
    const vols = new Map(
      (ids.length
        ? await this.volontaires.find({ where: { id: In(ids) } })
        : []
      ).map((v) => [v.id, v]),
    );
    // Chaque retrait : son motif, son état, et le mois d'où la bourse ne devait plus être payée
    type Retrait = {
      par?: string | null;
      comment?: string | null;
      id: string | null;
      nom: string;
      depSecours: string;
      etat: string;
      motif: string;
      depuis: string;
      date: string;
      obs: string;
    };
    const obsMotif = (code: string, explication: string) => {
      if (code === 'DECES') return 'DECEDE';
      if (code === 'RETIRE_DDEPPSA')
        return `RETIRE PAR LA DDEPPSA${explication ? ` : ${explication}` : ''}`;
      const m = this.config.motif(code);
      return sansAccent((m?.libelle ?? code).split(' (')[0]);
    };
    const dateFrDe = (m: string) =>
      /^\d{4}-\d{2}$/.test(m) ? `01/${m.slice(5, 7)}/${m.slice(0, 4)}` : '';
    const tous: Retrait[] = [
      ...registre.map((r) => {
        const motif = r.motif ?? '';
        return {
          id: r.id,
          nom: vols.get(r.id)?.nomComplet ?? '',
          depSecours: vols.get(r.id)?.departementBrut ?? '',
          etat: 'VALIDEE',
          motif,
          depuis: (r.dateSortie ?? '').slice(0, 7),
          date: dateFr(r.dateSortie),
          obs:
            motif === 'RECRUTE_FP'
              ? 'SALARIE'
              : motif
                ? obsMotif(motif, '')
                : 'RETIRE',
          // Sans mouvement de sortie : la personne est arrivée déjà retirée à l'import du registre
          par: r.par,
          comment: r.par
            ? r.comment
            : 'Déjà retiré à l’import du registre des volontaires',
        };
      }),
      ...avant.map((a) => ({
        id: a.id,
        nom: vols.get(a.id)?.nomComplet ?? '',
        depSecours: '',
        etat: 'VALIDEE',
        motif: 'RECRUTE_FP',
        depuis: (a.dateSortie ?? '').slice(0, 7),
        date: dateFrDe((a.dateSortie ?? '').slice(0, 7)),
        obs: 'SALARIE',
        par: a.par,
        comment: 'Pointage du bottin d’avant le 03/12/2026',
      })),
      ...ds.map((d) => {
        const x = d.donnees;
        const retrait = d.type === 'RETRAIT';
        const motif = retrait ? texte(x.motif) : 'RECRUTE_FP';
        const depuis = retrait ? texte(x.date).slice(0, 7) : texte(x.mois);
        const base = retrait
          ? obsMotif(motif, texte(x.explication))
          : `SALARIE (${d.statut === 'CONTRACTUEL' ? 'CONTRACTUEL' : 'FONCTIONNAIRE'})`;
        return {
          id: d.volontaireId,
          nom: d.nomComplet,
          depSecours: texte(x.departement),
          etat: etatListe(d.etat),
          motif,
          depuis,
          date: retrait ? dateFr(x.date) : dateFrDe(depuis),
          obs:
            etatListe(d.etat) === 'REJETEE'
              ? `${d.etat === 'ANNULEE' ? 'ANNULE' : 'REFUSE'}${d.note ? ` : ${d.note}` : ''} (${base})`
              : base,
        };
      }),
    ];
    const garde = filtreSouple(f.q);
    const retenus = tous.filter((r) => {
      const v = r.id ? vols.get(r.id) : undefined;
      return (
        (!f.departementId || v?.departementId === f.departementId) &&
        (!f.categorie || v?.categorie === f.categorie) &&
        (!f.motif || r.motif === f.motif) &&
        (!garde || garde(r.nom))
      );
    });
    // Mois de bourse payés depuis le premier salaire ou le retrait (états de bourse validés)
    const payes = new Map<string, number>();
    const idsRetenus = [
      ...new Set(retenus.map((r) => r.id).filter((x): x is string => !!x)),
    ];
    const depuis = new Map(retenus.map((r) => [r.id, r.depuis]));
    if (idsRetenus.length)
      for (const r of await this.volontaires.query<
        { id: string; du: string | null; n: number }[]
      >(
        `SELECT l."volontaireId" AS id, e.mois AS du, sum(l.mois)::int AS n
           FROM ligne_bourse l JOIN etat_bourse e ON e.id = l."etatId"
          WHERE e.statut = 'VALIDE' AND l."volontaireId" = ANY($1)
          GROUP BY 1, 2`,
        [idsRetenus],
      ))
        if (r.du && r.du >= (depuis.get(r.id) || '9999'))
          payes.set(r.id, (payes.get(r.id) ?? 0) + r.n);
    const ligne = (r: Retrait): LigneRetraitModele => {
      const v = r.id ? vols.get(r.id) : undefined;
      const c = de(v?.categorie);
      return {
        nom: r.nom,
        cycle: c.libelle,
        departement:
          (v?.departementId ? k.nomDep.get(v.departementId) : null) ??
          r.depSecours,
        montant: c.montant,
        mois: r.id ? (payes.get(r.id) ?? 0) : 0,
        // Réintégré depuis : il reste dans la liste des retraits, avec la mention
        obs:
          r.etat === 'VALIDEE' && v?.statut === 'EN_POSTE'
            ? `${r.obs} (REINTEGRE)`
            : r.obs,
        date: r.date,
        volontaireId: r.id,
        par: r.par ?? null,
        comment: r.comment ?? null,
      };
    };
    const qui = k.vol ? 'VOLONTAIRES' : 'COMMUNAUTAIRES';
    const pied = {
      gauche: `Liste des enseignants ${k.vol ? 'volontaires' : 'communautaires'} retirés`,
      droite: `MEPPSA/${k.annee}`,
    };
    const sous =
      [
        mois ? `BOTTIN DE LA SOLDE : ${sansAccent(moisEnClair(mois))}` : '',
        f.motif ? `MOTIF : ${obsMotif(f.motif, '')}` : '',
      ]
        .filter(Boolean)
        .join(' - ') || null;
    const feuilles: FeuilleModele[] = [];
    const de3 = (etat: string) => retenus.filter((r) => r.etat === etat);
    if (!f.etat || f.etat === 'VALIDEE')
      feuilles.push({
        type: 'RETRAITS',
        nom: 'RETRAITS',
        titre: `LISTE DES ENSEIGNANTS ${qui} RETIRES`,
        sousTitre: sous,
        lignes: de3('VALIDEE').map(ligne),
        pied,
      });
    if ((!f.etat && de3('A_CONTROLER').length) || f.etat === 'A_CONTROLER')
      feuilles.push({
        type: 'RETRAITS',
        nom: 'A VALIDER',
        titre: `LISTE DES ENSEIGNANTS ${qui} A RETIRER (A VALIDER)`,
        sousTitre: sous,
        lignes: de3('A_CONTROLER').map(ligne),
        pied,
      });
    if ((!f.etat && de3('REJETEE').length) || f.etat === 'REJETEE')
      feuilles.push({
        type: 'RETRAITS',
        nom: 'ANNULES',
        titre: `RETRAITS ANNULES OU REFUSES (${qui} NON RETIRES)`,
        sousTitre: sous,
        lignes: de3('REJETEE').map(ligne),
        pied,
      });
    return {
      nomFichier: `${
        mois
          ? `Bottin ${moisEnClair(mois)} - retraits ${k.vol ? 'des volontaires' : 'des communautaires'}`
          : `Retraits - ${k.vol ? 'volontaires' : 'communautaires'} au ${k.date}`
      }${await this.filtresEnClair(f, population)}`,
      feuilles,
      signature: k.signature,
    };
  }

  /** Les volontaires ajoutés : au format de la liste générale, un bloc par état de la demande. */
  private async classeurAjoutes(
    population: Population,
    f: FiltreListe,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population, f.mois);
    const { de } = this.cyclesDuModele(population);
    const garde = filtreSouple(f.q);
    const pendant = f.mois
      ? await this.pendantLeBottin(population, f.mois)
      : null;
    const ds = (
      await this.demandes.find({
        where: { type: 'AJOUT', population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      })
    ).filter(
      (d) =>
        (!pendant || pendant(d.faiteLe)) &&
        (!f.departementId ||
          Number(d.donnees.departementId) === f.departementId) &&
        (!f.categorie || texte(d.donnees.categorie) === f.categorie) &&
        (!f.etat || etatListe(d.etat) === f.etat) &&
        (!garde || garde(d.nomComplet)),
    );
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
        titre: 'AJOUTS',
        lignes: ds
          .filter((d) => etatListe(d.etat) === 'VALIDEE')
          .map((d) =>
            ligne(
              d,
              `Ajouté le ${quand(d.etat === 'VALIDEE' && !d.donnees.immediat ? (d.controleLe ?? d.faiteLe) : d.faiteLe)}`,
            ),
          ),
      },
      {
        titre: 'AJOUTS A VALIDER',
        lignes: ds
          .filter((d) => d.etat === 'A_CONTROLER')
          .map((d) => ligne(d, `Demandé le ${quand(d.faiteLe)}`)),
      },
      {
        titre: 'AJOUTS ANNULES OU REFUSES',
        lignes: ds
          .filter((d) => etatListe(d.etat) === 'REJETEE')
          .map((d) =>
            ligne(
              d,
              `${d.etat === 'ANNULEE' ? 'Annulé' : 'Refusé'}${d.note ? ` : ${d.note}` : ''}`,
            ),
          ),
      },
    ]
      .filter((b) => b.lignes.length)
      .map((b) => ({ ...b, titre: `${b.titre} (${b.lignes.length})` }));
    return {
      nomFichier: `${k.vol ? 'Volontaires' : 'Communautaires'} ajoutés au bottin - ${k.date}${await this.filtresEnClair(f, population)}`,
      feuilles: [
        {
          type: 'LISTE',
          nom: 'Ajoutés',
          entete: 'CABINET',
          titre: k.titre,
          periode: ` AJOUTES PAR LE POINTAGE DU BOTTIN AU ${k.date.replace(/-/g, '/')} `,
          sousTitre: `${k.qui} AJOUTES / EFF : ${ds.filter((d) => etatListe(d.etat) === 'VALIDEE').length}`,
          blocs: blocs.length ? blocs : [{ titre: null, lignes: [] }],
          signature: false,
          pied: null,
        },
      ],
      signature: k.signature,
    };
  }

  /**
   * Changements de département ou réintégrations (DGRHAS, 04/12/2026 : chaque onglet des
   * opérations s'imprime) : au format de la liste générale, un bloc par état.
   */
  private async classeurMouvements(
    population: Population,
    type: 'TRANSFERT' | 'REINTEGRATION',
    f: FiltreListe,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population, f.mois);
    const { de } = this.cyclesDuModele(population);
    const garde = filtreSouple(f.q);
    const ds = (
      await this.demandes.find({
        where: { type, population },
        order: { faiteLe: 'ASC', id: 'ASC' },
      })
    ).filter(
      (d) =>
        (!f.etat || etatListe(d.etat) === f.etat) &&
        (!garde || garde(d.nomComplet)),
    );
    const ids = ds.map((d) => d.volontaireId).filter((x): x is string => !!x);
    const vols = new Map(
      (ids.length
        ? await this.volontaires.find({ where: { id: In(ids) } })
        : []
      ).map((v) => [v.id, v]),
    );
    const transfert = type === 'TRANSFERT';
    const ligne = (d: DemandeBottin, suite = ''): LigneListeModele => {
      const x = d.donnees;
      const v = d.volontaireId ? vols.get(d.volontaireId) : undefined;
      const c = de(v?.categorie ?? texte(x.categorie));
      return {
        nom: d.nomComplet,
        cycle: c.libelle,
        departement: transfert
          ? texte(x.versDepartement)
          : ((v?.departementId ? k.nomDep.get(v.departementId) : null) ??
            texte(x.departement)),
        etablissement:
          (transfert ? texte(x.versEtablissement) : '') ||
          v?.etablissement ||
          texte(x.etablissement),
        vague: v?.vague ?? '',
        montant: c.montant,
        telephone: v?.telephone ?? '',
        obs: `${
          transfert
            ? `Venu de ${texte(x.departement) || '?'} le ${dateFr(x.date)} : ${texte(x.motifLibelle)}`
            : `Réintégré le ${dateFr(x.date)} (retiré pour ${texte(x.motifSortieLibelle) || '?'})`
        }${suite}`,
      };
    };
    const blocs = [
      {
        titre: transfert ? 'CHANGEMENTS DE DEPARTEMENT' : 'REINTEGRATIONS',
        lignes: ds
          .filter((d) => etatListe(d.etat) === 'VALIDEE')
          .map((d) => ligne(d)),
      },
      {
        titre: 'A VALIDER',
        lignes: ds
          .filter((d) => d.etat === 'A_CONTROLER')
          .map((d) => ligne(d, ' — à valider')),
      },
      {
        titre: 'ANNULES OU REFUSES',
        lignes: ds
          .filter((d) => etatListe(d.etat) === 'REJETEE')
          .map((d) =>
            ligne(
              d,
              ` — ${d.etat === 'ANNULEE' ? 'annulé' : 'refusé'}${d.note ? ` : ${d.note}` : ''}`,
            ),
          ),
      },
    ]
      .filter((b) => b.lignes.length)
      .map((b) => ({ ...b, titre: `${b.titre} (${b.lignes.length})` }));
    const faits = ds.filter((d) => etatListe(d.etat) === 'VALIDEE').length;
    return {
      nomFichier: `${transfert ? 'Changements de département' : 'Réintégrations'} - ${k.vol ? 'volontaires' : 'communautaires'} au ${k.date}${await this.filtresEnClair(f, population)}`,
      feuilles: [
        {
          type: 'LISTE',
          nom: transfert ? 'Changements' : 'Réintégrations',
          entete: 'CABINET',
          titre: k.titre,
          periode: ` ${transfert ? 'CHANGEMENTS DE DEPARTEMENT' : 'REINTEGRATIONS'} AU ${k.date.replace(/-/g, '/')} `,
          sousTitre: `${k.qui} ${transfert ? 'AYANT CHANGE DE DEPARTEMENT' : 'REINTEGRES'} / EFF : ${faits}`,
          blocs: blocs.length ? blocs : [{ titre: null, lignes: [] }],
          signature: false,
          pied: null,
        },
      ],
      signature: k.signature,
    };
  }

  /** Toutes les opérations du pointage : ajouts, retraits, changements de département, réintégrations. */
  private async classeurOperations(
    population: Population,
    f: FiltreListe,
  ): Promise<ClasseurModele> {
    const k = await this.cadreDuModele(population, f.mois);
    const parts = [
      ...(population === 'VOLONTAIRE'
        ? [await this.classeurAjoutes(population, f)]
        : []),
      await this.classeurRetraits(population, null, {
        ...f,
        pointageSeul: true,
      }),
      await this.classeurMouvements(population, 'TRANSFERT', f),
      await this.classeurMouvements(population, 'REINTEGRATION', f),
    ];
    // Pas de page vide à l'impression : seulement les feuilles qui ont des noms
    const tout = parts.flatMap((p) => p.feuilles);
    const noms = (x: (typeof tout)[number]) => {
      const y = x as { lignes?: unknown[]; blocs?: { lignes?: unknown[] }[] };
      return (
        (y.lignes?.length ?? 0) +
        (y.blocs ?? []).reduce((n, b) => n + (b.lignes?.length ?? 0), 0)
      );
    };
    const avecDesNoms = tout.filter((x) => noms(x) > 0);
    return {
      nomFichier: `Opérations du pointage du bottin - ${k.vol ? 'volontaires' : 'communautaires'} au ${k.date}${await this.filtresEnClair(f, population)}`,
      feuilles: avecDesNoms.length ? avecDesNoms : tout.slice(0, 1),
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
  v === 'sortis' ||
  v === 'payes' ||
  v === 'transferts' ||
  v === 'reintegrations' ||
  v === 'operations'
    ? v
    : 'ajoutes';
export { volet };
