import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';
import { ConfigEnrolementService } from '../enrolement/configuration';
import { CATEGORIE } from '../nominations/categories';
import { criteresDe } from '../recensement/criteres-agents';
import {
  RecensementService,
  type FiltresAgents,
} from '../recensement/recensement.service';
import {
  CALCULS,
  CRITERES,
  CYCLES,
  DemandeRefusee,
  libelleMois,
  lireDemande,
  phraseComprise,
  questionsPretes,
  type Demande,
} from './catalogue';

export interface LigneReponse {
  cle: string;
  libelle: string;
  n: number;
  /** La liste qui contient exactement ces fiches. */
  href?: string;
  /** Une autre présentation de la même question, plus précise. */
  detail?: string;
}

export interface Reponse {
  comprise: string;
  valeurs: Record<string, string>;
  par: string | null;
  total: number | null;
  unite: string;
  lignes: LigneReponse[];
  /** Les lignes s'ajoutent-elles (pourcentages et histogramme) ? */
  sommable: boolean;
  reserves: string[];
  /** Des écoles ou des structures (jamais des personnes). */
  liste?: {
    titre: string;
    total: number;
    lignes: {
      libelle: string;
      departement: string;
      precision: string;
      href?: string;
    }[];
  };
  lien: { href: string; libelle: string };
  calculeLe: string;
}

const ADMIS = `a.retrait IS NULL AND coalesce(a.contentieux->>'etat', 'CONFIRME') = 'CONFIRME'`;
const LISTE_MAX = 300;
const nf = new Intl.NumberFormat('fr-FR');
const pourcent = (n: number, total: number) =>
  total ? Math.round((100 * n) / total) : 0;
/** « 2 % », ou « moins de 1 % » quand il en reste quelques-uns. */
const part = (n: number, total: number) =>
  n && pourcent(n, total) < 1 ? 'moins de 1 %' : `${pourcent(n, total)} %`;

/** Dernière écriture au journal par compte et demande (une même demande n'est notée qu'une fois par dix minutes). */
const notees = new Map<string, number>();

/**
 * Catalogue des calculs du DG (01/12/2026) : compte, ne modifie rien. Les agents passent par les
 * règles de la base du personnel (périmètre du compte compris).
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly ds: DataSource,
    private readonly rec: RecensementService,
    private readonly enrolement: ConfigEnrolementService,
    private readonly journal: JournalService,
  ) {}

  private async departements() {
    return this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, nom FROM departement ORDER BY ordre, nom`,
    );
  }

  /** Ce que la page propose : questions prêtes, calculs, critères, et ce qui n'a pas de réponse. */
  async catalogue() {
    const [departements, mois, campagnes, annees, sansReponse] =
      await Promise.all([
        this.departements(),
        this.ds.query<{ mois: string }[]>(
          `SELECT DISTINCT mois FROM etat_bourse ORDER BY mois DESC LIMIT 24`,
        ),
        this.ds.query<{ annee: number }[]>(
          `SELECT annee FROM campagne_enrolement ORDER BY annee DESC`,
        ),
        this.ds.query<{ annee: string }[]>(
          `SELECT DISTINCT annee FROM nomination ORDER BY annee DESC`,
        ),
        this.sansReponse(),
      ]);
    return {
      questions: questionsPretes(),
      calculs: CALCULS,
      criteres: CRITERES,
      departements,
      mois: mois.map((x) => ({ code: x.mois, libelle: libelleMois(x.mois) })),
      annees: {
        ENROLEMENT: campagnes.map((x) => String(x.annee)),
        NOMINATIONS: annees.map((x) => x.annee),
      },
      sansReponse,
    };
  }

  /** Questions sans réponse fiable aujourd'hui, avec le chiffre du moment qui dit pourquoi. */
  private async sansReponse() {
    const [[p], [e]] = await Promise.all([
      this.ds.query<
        {
          fc: number;
          specialite: number;
          positions: number;
        }[]
      >(
        `SELECT count(*) FILTER (WHERE a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL'))::int AS fc,
                count(*) FILTER (WHERE a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL') AND trim(coalesce(a.donnees->>'SPECIALITE', '')) <> '')::int AS specialite,
                count(*) FILTER (WHERE coalesce(nullif(a.donnees->>'POSITION', ''), 'ACTIVITE') <> 'ACTIVITE')::int AS positions
           FROM agent_recense a WHERE ${ADMIS}`,
      ),
      this.ds.query<{ edt: number }[]>(
        `SELECT count(*)::int AS edt FROM emploi_du_temps`,
      ),
    ]);
    const l: { question: string; pourquoi: string; aFaire: string }[] = [];
    if (pourcent(p.specialite, p.fc) < 80) {
      const pourquoi = `La spécialité est écrite pour ${part(p.specialite, p.fc)} des fonctionnaires et contractuels (${nf.format(p.specialite)} sur ${nf.format(p.fc)}).`;
      const aFaire =
        'Recueillir la spécialité (recensement, états des DDEPPSA), avec une seule écriture par matière.';
      l.push(
        {
          question: 'Combien de professeurs de maths dans un département ?',
          pourquoi,
          aFaire,
        },
        {
          question: 'Combien de professeurs manquent, par matière ?',
          pourquoi,
          aFaire,
        },
      );
    }
    if (!p.positions)
      l.push({
        question: 'Combien d’agents en détachement ou en disponibilité ?',
        pourquoi:
          'Aucune fiche ne porte une autre position que « en activité ».',
        aFaire: 'Enregistrer la position sur les fiches.',
      });
    if (e.edt < 100)
      l.push({
        question: 'Quel est le taux de présence des enseignants ?',
        pourquoi: `${nf.format(e.edt)} emploi(s) du temps saisi(s).`,
        aFaire: 'Saisir les emplois du temps, puis pointer.',
      });
    return l;
  }

  /** Une question : contrôlée, calculée, notée au journal. */
  async calculer(
    u: UtilisateurConnecte,
    code: string,
    q: Record<string, unknown>,
  ): Promise<Reponse> {
    const departements = await this.departements();
    const nomDep = new Map(departements.map((d) => [d.id, d.nom]));
    let d: Demande;
    try {
      d = lireDemande(code, q, new Set(nomDep.keys()));
    } catch (e) {
      if (e instanceof DemandeRefusee) throw new BadRequestException(e.message);
      throw e;
    }
    // Les départs sans année demandée : les dix prochaines années, dit dans « J'ai compris »
    if (d.calcul.code === 'RETRAITES' && !d.valeurs.retraite) {
      const a = new Date().getFullYear();
      d.valeurs.retraite = `${a}-${a + 9}`;
    }
    const dep = (id: number | string | null) =>
      id === null || id === 'INCONNU'
        ? 'Département pas indiqué'
        : (nomDep.get(Number(id)) ?? 'Département inconnu');
    const partie = await this.executer(u, d, dep);
    const rang = new Map(departements.map((x, i) => [String(x.id), i]));
    const reponse: Reponse = {
      sommable: true,
      reserves: [],
      lien: d.calcul.page,
      ...partie,
      lignes: trier(partie.lignes ?? [], d, rang),
      comprise: phraseComprise(d, dep),
      valeurs: d.valeurs,
      par: d.par,
      unite: d.calcul.unite,
      calculeLe: new Date().toISOString(),
    };
    await this.noter(u, d, reponse.total);
    return reponse;
  }

  private async noter(
    u: UtilisateurConnecte,
    d: Demande,
    total: number | null,
  ) {
    const cle = `${u.id}|${d.calcul.code}|${d.par}|${JSON.stringify(d.valeurs)}`;
    const maintenant = Date.now();
    if (maintenant - (notees.get(cle) ?? 0) < 600_000) return;
    if (notees.size > 2000) notees.clear();
    notees.set(cle, maintenant);
    await this.journal.log(u, 'ASSISTANT_CALCUL', 'assistant', d.calcul.code, {
      par: d.par,
      criteres: d.valeurs,
      total,
    });
  }

  private executer(
    u: UtilisateurConnecte,
    d: Demande,
    dep: (id: number | string | null) => string,
  ): Promise<Partial<Reponse> & { total: number | null }> {
    switch (d.calcul.code) {
      case 'AGENTS':
      case 'RETRAITES':
        return this.agents(u, d, dep);
      case 'ECOLES':
        return this.ecoles(d, dep);
      case 'STRUCTURES':
        return this.structures(d, dep);
      case 'REGISTRE':
        return this.registre(d, dep);
      case 'PAIEMENT':
        return this.paiement(d);
      case 'ENROLEMENT':
        return this.dossiers(d, dep);
      case 'MUTATIONS':
        return this.mutations(d, dep);
      case 'NOMINATIONS':
        return this.nominations(d, dep);
      case 'QUALITE':
        return this.qualite(u);
    }
  }

  /* ------------------------------ Agents ------------------------------ */

  private async agents(
    u: UtilisateurConnecte,
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = { ...d.valeurs };
    const retraites = d.calcul.code === 'RETRAITES';
    const filtres = (x: Record<string, string>): FiltresAgents => ({
      statut: x.statut,
      departement: x.departement ? Number(x.departement) : undefined,
      ...criteresDe(x),
      admis: true,
    });
    const adresse = (x: Record<string, string>) =>
      `/personnel/agents?${new URLSearchParams({ ...x, admis: '1' }).toString()}`;
    const par = (d.par ?? undefined) as
      Parameters<RecensementService['compter']>[2] | undefined;
    const r = await this.rec.compter(u, filtres(v), par);
    const lignes = r.lignes.map((l) => {
      const ajout: Record<string, string> =
        par === 'age'
          ? l.cle === 'INCONNU'
            ? { age: 'INCONNU' }
            : { ageMin: l.cle.split('-')[0], ageMax: l.cle.split('-')[1] }
          : par === 'departement' && l.cle === 'INCONNU'
            ? {}
            : par === 'cycle' && l.cle === 'HORS_ECOLE'
              ? {}
              : { [par as string]: l.cle };
      const possible = Object.keys(ajout).length > 0;
      // Deux critères d'âge ensemble : la liste garde le plus étroit des deux
      if (par === 'age' && ajout.ageMin) {
        if (v.ageMin && Number(v.ageMin) > Number(ajout.ageMin))
          ajout.ageMin = v.ageMin;
        if (v.ageMax && Number(v.ageMax) < Number(ajout.ageMax))
          ajout.ageMax = v.ageMax;
      }
      return {
        cle: l.cle,
        n: l.n,
        libelle: this.libelleAgent(par, l.cle, dep),
        href: possible ? adresse({ ...v, ...ajout }) : undefined,
      };
    });
    const reserves: string[] = [];
    // Ce qui n'est pas écrit sur les fiches comptées : dit à côté du chiffre
    const sans = async (
      champs: string[],
      critere: Record<string, string>,
      phrase: (n: number, total: number) => string,
    ) => {
      const x = Object.fromEntries(
        Object.entries(v).filter(([k]) => !champs.includes(k)),
      );
      const [tout, inconnus] = await Promise.all([
        this.rec.compter(u, filtres(x)),
        this.rec.compter(u, filtres({ ...x, ...critere })),
      ]);
      if (inconnus.total) reserves.push(phrase(inconnus.total, tout.total));
    };
    if (!retraites) {
      if (v.genre || par === 'genre')
        await sans(
          ['genre'],
          { genre: 'INCONNU' },
          (n, t) =>
            `Genre pas écrit pour ${nf.format(n)} agent(s) sur ${nf.format(t)} (${part(n, t)}).`,
        );
      if (v.ageMin || v.ageMax || par === 'age')
        await sans(
          ['ageMin', 'ageMax', 'age'],
          { age: 'INCONNU' },
          (n, t) =>
            `Date de naissance pas écrite ou impossible pour ${nf.format(n)} agent(s) sur ${nf.format(t)} (${part(n, t)}).`,
        );
      if (v.categorie || par === 'categorie')
        await sans(
          ['categorie'],
          { categorie: 'INCONNU' },
          (n, t) =>
            `Catégorie pas écrite pour ${nf.format(n)} agent(s) sur ${nf.format(t)} (${part(n, t)}). Les volontaires et communautaires n’en ont pas.`,
        );
      if (v.lieu || v.cycle || par === 'lieu' || par === 'cycle')
        await sans(
          ['lieu', 'cycle'],
          { lieu: 'DDEPPSA' },
          (n) =>
            `${nf.format(n)} agent(s) sont rattachés à leur direction départementale : certains travaillent peut-être dans une école.`,
        );
    } else {
      await sans(
        ['retraite'],
        { retraite: 'INCONNU' },
        (n) =>
          `${nf.format(n)} fonctionnaire(s) ou contractuel(s) sans date de départ connue (naissance ou catégorie pas écrite) : ils ne sont dans aucune année.`,
      );
      if (v.retraite === 'DEPASSE')
        reserves.push(
          'Un âge dépassé peut venir d’une date de naissance fausse : vérifier la fiche avant toute décision.',
        );
      else {
        const { total } = await this.rec.compter(
          u,
          filtres({ ...v, retraite: 'DEPASSE' }),
        );
        if (total)
          reserves.push(
            `${nf.format(total)} agent(s) ont déjà dépassé l’âge et ne sont pas comptés ici.`,
          );
      }
    }
    return {
      total: r.total,
      lignes,
      reserves,
      lien: {
        href: adresse(v),
        libelle: 'Voir la liste des agents',
      },
    };
  }

  private libelleAgent(
    par: string | undefined,
    cle: string,
    dep: (id: number | string | null) => string,
  ): string {
    if (par === 'departement') return dep(cle);
    if (par === 'age')
      return cle === 'INCONNU'
        ? 'Date de naissance pas écrite ou impossible'
        : cle === '0-29'
          ? 'Moins de 30 ans'
          : cle === '60-120'
            ? '60 ans et plus'
            : `${cle.replace('-', ' à ')} ans`;
    if (par === 'retraite')
      return cle === 'DEPASSE'
        ? 'Âge déjà dépassé'
        : cle === 'INCONNU'
          ? 'Date inconnue'
          : cle;
    if (par === 'cycle' && cle === 'HORS_ECOLE') return 'Pas dans une école';
    if (par === 'cycle' && cle === 'INCONNU') return 'École sans cycle';
    return (
      CRITERES.find((x) => x.code === par)?.choix?.find((x) => x.code === cle)
        ?.libelle ?? cle
    );
  }

  /* ------------------------------ Écoles et structures ------------------------------ */

  private async ecoles(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    const conds: string[] = [];
    const params: unknown[] = [];
    if (v.departement)
      conds.push(`s."departementId" = $${params.push(Number(v.departement))}`);
    if (v.cycle) conds.push(`s.cycle = $${params.push(v.cycle)}`);
    const condition = {
      SANS_AGENT: 'coalesce(n.tous, 0) = 0',
      SANS_FC: 'coalesce(n.fc, 0) = 0',
      MOINS_3: 'coalesce(n.fc, 0) < 3',
      AU_MOINS_3: 'coalesce(n.fc, 0) >= 3',
    }[v.condition ?? ''];
    if (condition) conds.push(condition);
    const ecoles = await this.ds.query<
      {
        id: number;
        nom: string;
        cycle: string | null;
        dep: number | null;
        fc: number;
        tous: number;
      }[]
    >(
      `SELECT s.id, s.nom, s.cycle, s."departementId" AS dep, coalesce(n.fc, 0)::int AS fc, coalesce(n.tous, 0)::int AS tous
         FROM structure s
         LEFT JOIN (SELECT a."structureId" AS id, count(*) AS tous,
                           count(*) FILTER (WHERE a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL')) AS fc
                      FROM agent_recense a WHERE ${ADMIS} GROUP BY 1) n ON n.id = s.id
        WHERE s.actif AND s.type = 'ETABLISSEMENT'${conds.map((x) => ` AND ${x}`).join('')}
        ORDER BY s."departementId" NULLS LAST, s.cycle, s.nom`,
      params,
    );
    const cle = (e: (typeof ecoles)[number]) =>
      d.par === 'departement'
        ? String(e.dep ?? 'INCONNU')
        : (e.cycle ?? 'INCONNU');
    const reserves: string[] = [];
    if (condition) {
      const p = v.departement ? [Number(v.departement)] : [];
      const [{ n }] = await this.ds.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM agent_recense a JOIN structure s ON s.id = a."structureId"
          WHERE s.type = 'DDEPPSA' AND ${ADMIS}${p.length ? ' AND a."departementId" = $1' : ''}`,
        p,
      );
      if (n)
        reserves.push(
          `À ne pas annoncer sans cette réserve : ${nf.format(n)} agent(s) sont rattachés à leur direction départementale et non à une école ; certains travaillent peut-être dans ces écoles.`,
        );
    }
    const libCycle = (x: string) =>
      CYCLES.find((y) => y.code === x)?.libelle ?? 'Sans cycle';
    return {
      total: ecoles.length,
      lignes: grouper(ecoles, cle).map(([k, n]) => ({
        cle: k,
        n,
        libelle: d.par === 'departement' ? dep(k) : libCycle(k),
      })),
      reserves,
      ...(condition
        ? {
            liste: {
              titre: 'Les écoles',
              total: ecoles.length,
              lignes: ecoles.slice(0, LISTE_MAX).map((e) => ({
                libelle: e.nom,
                departement: dep(e.dep),
                precision: `${libCycle(e.cycle ?? '')} · ${e.fc} fonctionnaire(s) ou contractuel(s), ${e.tous - e.fc} volontaire(s) ou communautaire(s)`,
                href: `/ecoles/${e.id}`,
              })),
            },
          }
        : {}),
    };
  }

  private async structures(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    const type = `CASE WHEN s.type = 'INSPECTION' THEN 'INSPECTIONS' WHEN s.type = 'DDEPPSA' THEN 'DDEPPSA'
      WHEN s.type = 'SERVICE_DEPARTEMENTAL' THEN 'SERVICES_DEPARTEMENTAUX'
      WHEN s.type IN ('SERVICE', 'SERVICE_DGRHAS') THEN 'SERVICES'
      WHEN s.type IN ('BUREAU', 'BUREAU_DGRHAS') THEN 'BUREAUX' ELSE 'DIRECTIONS' END`;
    const conds: string[] = [];
    const params: unknown[] = [];
    if (v.departement)
      conds.push(`s."departementId" = $${params.push(Number(v.departement))}`);
    if (v.typeStructure)
      conds.push(`${type} = $${params.push(v.typeStructure)}`);
    if (v.responsable)
      conds.push(
        `s."responsableId" IS ${v.responsable === 'SANS' ? '' : 'NOT '}NULL`,
      );
    const l = await this.ds.query<
      { nom: string; dep: number | null; type: string; id: number }[]
    >(
      `SELECT s.id, s.nom, s."departementId" AS dep, ${type} AS type FROM structure s
        WHERE s.actif AND s.type <> 'ETABLISSEMENT'${conds.map((x) => ` AND ${x}`).join('')}
        ORDER BY s."departementId" NULLS FIRST, 4, s.nom`,
      params,
    );
    const libType = (x: string) =>
      CRITERES.find((y) => y.code === 'typeStructure')!.choix!.find(
        (y) => y.code === x,
      )?.libelle ?? x;
    return {
      total: l.length,
      lignes: grouper(l, (x) =>
        d.par === 'departement' ? String(x.dep ?? 'INCONNU') : x.type,
      ).map(([k, n]) => ({
        cle: k,
        n,
        libelle:
          d.par === 'departement'
            ? k === 'INCONNU'
              ? 'Structures centrales (sans département)'
              : dep(k)
            : libType(k),
      })),
      reserves: v.responsable
        ? [
            'Un responsable qui n’est pas renseigné peut être un poste vacant, ou un responsable qu’on n’a pas encore enregistré.',
          ]
        : [],
      ...(v.responsable
        ? {
            liste: {
              titre: 'Les structures',
              total: l.length,
              lignes: l.slice(0, LISTE_MAX).map((x) => ({
                libelle: x.nom,
                departement: x.dep ? dep(x.dep) : 'Administration centrale',
                precision: libType(x.type),
                href: `/structures/${x.id}`,
              })),
            },
          }
        : {}),
    };
  }

  /* ------------------------------ Volontaires et communautaires ------------------------------ */

  private async registre(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    const conds: string[] = ['TRUE'];
    const params: unknown[] = [];
    if (v.population) conds.push(`population = $${params.push(v.population)}`);
    // Les motifs ne concernent que les sortis
    const situation = v.situation ?? (d.par === 'motif' ? 'SORTI' : undefined);
    if (situation) conds.push(`statut = $${params.push(situation)}`);
    if (v.departement)
      conds.push(`"departementId" = $${params.push(Number(v.departement))}`);
    const champ = {
      population: 'population',
      departement: `coalesce("departementId"::text, 'INCONNU')`,
      situation: 'statut',
      motif: `coalesce(nullif("motifSortie", ''), 'INCONNU')`,
    }[d.par ?? 'population']!;
    const l = await this.ds.query<{ cle: string; n: number }[]>(
      `SELECT ${champ} AS cle, count(*)::int AS n FROM volontaire WHERE ${conds.join(' AND ')} GROUP BY 1`,
      params,
    );
    return {
      total: l.reduce((s, x) => s + x.n, 0),
      lignes: l.map((x) => ({
        ...x,
        libelle:
          d.par === 'departement'
            ? dep(x.cle)
            : d.par === 'motif'
              ? x.cle === 'INCONNU'
                ? 'Motif pas écrit'
                : (this.enrolement.motif(x.cle)?.libelle ?? x.cle)
              : (CRITERES.find((c) => c.code === d.par)?.choix?.find(
                  (c) => c.code === x.cle,
                )?.libelle ?? x.cle),
      })),
      reserves:
        situation || d.par === 'situation'
          ? []
          : ['En poste et sortis ensemble : choisissez la situation.'],
    };
  }

  private async paiement(d: Demande) {
    const v = d.valeurs;
    const etats = await this.ds.query<
      { mois: string; population: string; effectif: number; statut: string }[]
    >(
      `SELECT mois, population, effectif::int AS effectif, statut FROM etat_bourse
        ${v.population ? 'WHERE population = $1' : ''} ORDER BY mois DESC, population`,
      v.population ? [v.population] : [],
    );
    const libPop = (p: string) =>
      p === 'VOLONTAIRE' ? 'Volontaires' : 'Communautaires';
    const brouillons = (l: typeof etats) =>
      l.filter((x) => x.statut === 'BROUILLON');
    if (d.par === 'mois') {
      const mois = (
        v.mois ? [v.mois] : [...new Set(etats.map((x) => x.mois))].slice(0, 12)
      ).filter((m) => etats.some((x) => x.mois === m));
      return {
        total: null,
        sommable: false,
        lignes: mois.map((m) => {
          const l = etats.filter((x) => x.mois === m);
          return {
            cle: m,
            libelle: libelleMois(m),
            n: l.reduce((s, x) => s + x.effectif, 0),
            detail: l
              .map(
                (x) =>
                  `${libPop(x.population).toLowerCase()} ${nf.format(x.effectif)}${x.statut === 'BROUILLON' ? ' (brouillon)' : ''}`,
              )
              .join(', '),
          };
        }),
        reserves: brouillons(etats.filter((x) => mois.includes(x.mois))).length
          ? ['Les états en brouillon peuvent encore changer.']
          : [],
      };
    }
    const mois = v.mois ?? etats[0]?.mois;
    const l = etats.filter((x) => x.mois === mois);
    return {
      total: l.reduce((s, x) => s + x.effectif, 0),
      lignes: l.map((x) => ({
        cle: x.population,
        libelle: libPop(x.population),
        n: x.effectif,
      })),
      reserves: !l.length
        ? ['Aucun état de paiement pour ce mois.']
        : [
            `État de ${libelleMois(mois)}${v.mois ? '' : ', le dernier préparé'}${brouillons(l).length ? ' : encore en brouillon, il peut changer' : ''}.`,
            ...(v.population
              ? []
              : ['VOLONTAIRE', 'COMMUNAUTAIRE']
                  .filter((p) => !l.some((x) => x.population === p))
                  .map(
                    (p) =>
                      `Pas d’état des ${libPop(p).toLowerCase()} pour ce mois.`,
                  )),
          ],
    };
  }

  private async dossiers(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    const [campagne] = await this.ds.query<{ id: number; annee: number }[]>(
      v.annee
        ? `SELECT id, annee FROM campagne_enrolement WHERE annee = $1`
        : `SELECT id, annee FROM campagne_enrolement ORDER BY annee DESC LIMIT 1`,
      v.annee ? [Number(v.annee.slice(0, 4))] : [],
    );
    if (!campagne)
      return {
        total: 0,
        lignes: [],
        reserves: ['Aucune campagne d’enrôlement pour cette année.'],
      };
    const conds = ['"campagneId" = $1'];
    const params: unknown[] = [campagne.id];
    if (v.etatDossier) conds.push(`etat = $${params.push(v.etatDossier)}`);
    if (v.departement)
      conds.push(
        `"departementRetenuId" = $${params.push(Number(v.departement))}`,
      );
    // Le cycle des dossiers est écrit en toutes lettres (« Collège »)
    if (v.cycle)
      conds.push(
        `cycle = $${params.push(CYCLES.find((x) => x.code === v.cycle)!.libelle)}`,
      );
    const champ = {
      etatDossier: 'etat',
      departement: `coalesce("departementRetenuId"::text, 'INCONNU')`,
      cycle: `coalesce(nullif(cycle, ''), 'INCONNU')`,
    }[d.par ?? 'etatDossier']!;
    const l = await this.ds.query<{ cle: string; n: number }[]>(
      `SELECT ${champ} AS cle, count(*)::int AS n FROM enrole WHERE ${conds.join(' AND ')} GROUP BY 1`,
      params,
    );
    return {
      total: l.reduce((s, x) => s + x.n, 0),
      lignes: l.map((x) => ({
        ...x,
        libelle:
          d.par === 'departement'
            ? x.cle === 'INCONNU'
              ? 'Département pas encore retenu'
              : dep(x.cle)
            : d.par === 'cycle'
              ? x.cle === 'INCONNU'
                ? 'Cycle pas écrit'
                : x.cle
              : (CRITERES.find((c) => c.code === 'etatDossier')!.choix!.find(
                  (c) => c.code === x.cle,
                )?.libelle ?? x.cle),
      })),
      reserves: [`Campagne ${campagne.annee}.`],
    };
  }

  /* ------------------------------ Mutations et nominations ------------------------------ */

  private async mutations(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    // Les mutations seulement (ni congés ni attestations), avec la même décision que le tableau de bord
    const l = (
      await this.ds.query<
        { decision: string; origine: number | null; sollicite: number | null }[]
      >(
        `SELECT CASE
             WHEN m.decision IS NOT DISTINCT FROM 'ACCORDEE' OR (m.decision IS NULL AND m."instructionMinistre" IS NOT DISTINCT FROM 'ACCORDEE') THEN 'ACCORDEE'
             WHEN m.decision IS NOT DISTINCT FROM 'REJETEE' OR (m.decision IS NULL AND m."instructionMinistre" IS NOT DISTINCT FROM 'REFUSEE') THEN 'REJETEE'
             WHEN m.decision = 'EN_INSTANCE' THEN 'EN_INSTANCE' ELSE 'EN_COURS' END AS decision,
             m."departementOrigineId" AS origine, m."departementSolliciteId" AS sollicite
           FROM demande_mutation m LEFT JOIN type_prestation t ON t.code = m."typePrestation"
          WHERE NOT m.retiree
            AND (m."typePrestation" IS NULL OR m."typePrestation" ~ '^(MUTATION|PERMUTATION)' OR t."motifMutation" IS NOT NULL)`,
      )
    )
      .filter((x) => !v.decision || x.decision === v.decision)
      .filter(
        (x) =>
          !v.departement ||
          x.origine === Number(v.departement) ||
          x.sollicite === Number(v.departement),
      );
    const reserves = v.departement
      ? ['Demandes qui partent de ce département ou qui le demandent.']
      : [];
    if (d.par === 'solde') {
      const dans = l.filter(
        (x) => x.origine && x.sollicite && x.origine !== x.sollicite,
      );
      const ids = [
        ...new Set(dans.flatMap((x) => [x.origine!, x.sollicite!])),
      ].filter((id) => !v.departement || id === Number(v.departement));
      reserves.push(
        v.decision === 'ACCORDEE'
          ? 'Demandes accordées : départs et arrivées d’un département à l’autre.'
          : 'Ce que donneraient les demandes si elles étaient accordées : départs et arrivées d’un département à l’autre.',
      );
      const autres = l.length - dans.length;
      if (autres)
        reserves.push(
          `${nf.format(autres)} demande(s) dans le même département, ou sans l’un des deux départements, ne comptent pas ici.`,
        );
      return {
        total: l.length,
        sommable: false,
        reserves,
        lignes: ids.map((id) => {
          const partent = dans.filter((x) => x.origine === id).length;
          const arrivent = dans.filter((x) => x.sollicite === id).length;
          return {
            cle: String(id),
            libelle: dep(id),
            n: arrivent - partent,
            detail: `${nf.format(arrivent)} arrivée(s), ${nf.format(partent)} départ(s)`,
          };
        }),
      };
    }
    const cle = (x: (typeof l)[number]) =>
      d.par === 'origine'
        ? String(x.origine ?? 'INCONNU')
        : d.par === 'sollicite'
          ? String(x.sollicite ?? 'INCONNU')
          : x.decision;
    const choix = CRITERES.find((c) => c.code === 'decision')!.choix!;
    return {
      total: l.length,
      reserves,
      lignes: grouper(l, cle).map(([k, n]) => ({
        cle: k,
        n,
        libelle:
          d.par === 'decision' || !d.par
            ? (choix.find((c) => c.code === k)?.libelle ?? k)
            : dep(k),
      })),
    };
  }

  private async nominations(
    d: Demande,
    dep: (id: number | string | null) => string,
  ) {
    const v = d.valeurs;
    const [derniere] = await this.ds.query<{ annee: string }[]>(
      `SELECT annee FROM nomination ORDER BY annee DESC LIMIT 1`,
    );
    const annee = v.annee ?? derniere?.annee;
    const params: unknown[] = [annee ?? ''];
    const conds = ['annee = $1'];
    if (v.departement)
      conds.push(`"departementId" = $${params.push(Number(v.departement))}`);
    const champ = {
      categorie: 'categorie',
      departement: `coalesce("departementId"::text, 'INCONNU')`,
      statut: 'statut',
    }[d.par ?? 'categorie']!;
    const l = await this.ds.query<{ cle: string; n: number }[]>(
      `SELECT ${champ} AS cle, count(*)::int AS n FROM nomination WHERE ${conds.join(' AND ')} GROUP BY 1`,
      params,
    );
    const ETATS: Record<string, string> = {
      PROPOSEE: 'Proposées',
      VALIDEE: 'Validées',
      REJETEE: 'Rejetées',
    };
    return {
      total: l.reduce((s, x) => s + x.n, 0),
      lignes: l.map((x) => ({
        ...x,
        libelle:
          d.par === 'departement'
            ? x.cle === 'INCONNU'
              ? 'Sans département'
              : dep(x.cle)
            : d.par === 'statut'
              ? (ETATS[x.cle] ?? x.cle)
              : (CATEGORIE.get(x.cle)?.libelle ?? x.cle),
      })),
      reserves: annee
        ? [
            `Année ${annee}${d.par === 'statut' ? '' : ', proposées, validées et rejetées ensemble'}.`,
          ]
        : ['Aucune nomination enregistrée.'],
    };
  }

  /* ------------------------------ Qualité ------------------------------ */

  private async qualite(u: UtilisateurConnecte) {
    const t = await this.rec.calculerTableau(u);
    return {
      total: t.total,
      sommable: false,
      reserves: [
        'Une même fiche peut avoir plusieurs problèmes : les lignes ne s’additionnent pas.',
      ],
      lignes: [
        {
          cle: 'INCOMPLETES',
          libelle:
            'Fiches incomplètes (une rubrique ou une pièce obligatoire manque)',
          n: t.total - t.complets,
          href: '/personnel/agents?complet=non',
        },
        ...t.controles.map((x) => ({
          cle: x.code,
          libelle: x.libelle,
          n: x.n,
          href: `/personnel/agents?controle=${encodeURIComponent(x.code)}`,
        })),
      ],
    };
  }
}

/** Nombre d'éléments par clé. */
export function grouper<T>(l: T[], cle: (x: T) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const x of l) m.set(cle(x), (m.get(cle(x)) ?? 0) + 1);
  return [...m];
}

/** L'ordre des choix du catalogue, celui des départements, les années et mois à la suite ; sinon les plus nombreux d'abord. */
export function trier(
  lignes: LigneReponse[],
  d: Demande,
  rangDepartement: Map<string, number>,
): LigneReponse[] {
  const choix = CRITERES.find((c) => c.code === d.par)?.choix;
  const parDepartement = ['departement', 'origine', 'sollicite'].includes(
    d.par ?? '',
  );
  const rang = (l: LigneReponse): number => {
    if (l.cle === 'INCONNU') return 1e9;
    if (l.cle === 'HORS_ECOLE') return 1e8;
    if (parDepartement) return rangDepartement.get(l.cle) ?? 1e7;
    if (choix) {
      const i = choix.findIndex((c) => c.code === l.cle);
      return i < 0 ? 1e7 : i;
    }
    if (d.par === 'age') return Number(l.cle.split('-')[0]);
    if (d.par === 'retraite') return l.cle === 'DEPASSE' ? 0 : Number(l.cle);
    if (d.par === 'mois') return -Number(l.cle.replace('-', ''));
    return -l.n;
  };
  return [...lignes].sort(
    (a, b) => rang(a) - rang(b) || a.libelle.localeCompare(b.libelle, 'fr'),
  );
}
