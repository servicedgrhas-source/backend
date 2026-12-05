import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { DataSource } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { normaliser } from '../common/texte';
import { JournalService } from '../core/core.service';
import { AssistantService } from './assistant.service';
import { lireDemande, questionsPretes, type QuestionPrete } from './catalogue';
import {
  consigne,
  lireReponse,
  parleDeMatiere,
  politesse,
  SCHEMA,
  type Interpretation,
} from './interprete';
import { masquer } from './masque';

/** Modèle choisi le 01/12/2026 (le moins cher) ; IA_MODELE permet d'en changer sans rien réécrire. */
const MODELE = () => process.env.IA_MODELE?.trim() || 'claude-haiku-5-5';
/**
 * Questions envoyées à l'IA par jour, tous comptes ensemble : 10 (décision de l'utilisateur,
 * 05/12/2026). Le DG et le compte créateur la changent dans SIRHAS (paramètre ASSISTANT_IA_LIMITE) ;
 * à défaut, IA_LIMITE_JOUR sur Render. Atteinte : l'IA est en pause jusqu'au lendemain.
 */
const LIMITE_PAR_DEFAUT = () => {
  const n = Number(process.env.IA_LIMITE_JOUR);
  return Number.isInteger(n) && n > 0 ? n : 10;
};
export const LIMITE_MAX = 500;
const CLE_ACTIVE = 'ASSISTANT_IA';
const CLE_LIMITE = 'ASSISTANT_IA_LIMITE';
const LONGUEUR_MAX = 300;

export interface ReponseQuestion {
  statut: 'COMPRISE' | 'PAS_COMPRISE';
  calcul?: string;
  valeurs?: Record<string, string>;
  par?: string | null;
  message?: string;
  proches?: {
    texte: string;
    calcul: string;
    valeurs: Record<string, string>;
  }[];
  lien?: { href: string; libelle: string };
  /** Exactement ce qui est parti vers l'IA ; null : rien n'est parti. */
  envoye: string | null;
}

/**
 * La question d'avant, renvoyée par la page : contrôlée comme toute demande (calcul et valeurs du
 * catalogue seulement), puis écrite en codes pour l'IA. Rien de valable : pas de suite.
 */
export function lireSuite(
  suite: unknown,
  departements: ReadonlySet<number>,
): string | null {
  if (!suite || typeof suite !== 'object') return null;
  const x = suite as {
    calcul?: unknown;
    valeurs?: unknown;
    par?: unknown;
  };
  if (typeof x.calcul !== 'string') return null;
  const valeurs =
    x.valeurs && typeof x.valeurs === 'object'
      ? (x.valeurs as Record<string, unknown>)
      : {};
  try {
    const d = lireDemande(
      x.calcul,
      { ...valeurs, ...(typeof x.par === 'string' ? { par: x.par } : {}) },
      departements,
    );
    const criteres = Object.entries(d.valeurs)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ; ');
    return `calcul ${d.calcul.code}${criteres ? ` ; critères : ${criteres}` : ''}${d.par ? ` ; par ${d.par}` : ''}`;
  } catch {
    return null;
  }
}

/** Noms de nos bases (mots à plat), gardés 30 minutes ; hors de l'instance, refaite à chaque demande. */
let memoireNoms: { le: number; noms: Promise<Set<string>> } | null = null;
/** Interprétations déjà demandées aujourd'hui : la même question ne repart pas. */
const dejaLues = new Map<string, { jour: string; i: Interpretation }>();

@Injectable()
export class IaService {
  private readonly log = new Logger(IaService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly assistant: AssistantService,
    private readonly journal: JournalService,
  ) {}

  private cle() {
    return process.env.ANTHROPIC_API_KEY?.trim() || null;
  }

  private async activee(): Promise<boolean> {
    const [p] = await this.ds.query<{ valeur: string }[]>(
      `SELECT valeur FROM parametre WHERE cle = $1`,
      [CLE_ACTIVE],
    );
    return p?.valeur === 'OUI';
  }

  private async limiteJour(): Promise<number> {
    const [p] = await this.ds.query<{ valeur: string }[]>(
      `SELECT valeur FROM parametre WHERE cle = $1`,
      [CLE_LIMITE],
    );
    const n = Number(p?.valeur);
    return Number.isInteger(n) && n > 0 && n <= LIMITE_MAX
      ? n
      : LIMITE_PAR_DEFAUT();
  }

  private async envoyeesAujourdhui(): Promise<number> {
    const [{ n }] = await this.ds.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM journal
        WHERE action = 'ASSISTANT_QUESTION' AND date >= current_date AND details->>'envoyee' = 'true'`,
    );
    return n;
  }

  async etat(u: UtilisateurConnecte) {
    const active = await this.activee();
    const peut = await this.peutActiver(u);
    const limite = await this.limiteJour();
    const envoyees = await this.envoyeesAujourdhui();
    // Les questions du jour sont toutes utilisées : en pause jusqu'à demain
    const enPause = active && !!this.cle() && envoyees >= limite;
    return {
      /** Une clé est enregistrée sur le serveur (jamais montrée). */
      cle: !!this.cle(),
      active,
      prete: active && !!this.cle() && !enPause,
      enPause,
      modele: MODELE(),
      limite,
      envoyees,
      peutActiver: peut,
      visibleEteint: peut,
    };
  }

  /**
   * Deux comptes allument et éteignent (01/12/2026) : le DG, et le compte créé par le système au
   * tout début (le développeur, qui essaie avant le DG). Ils voient l'icône même éteinte.
   */
  private async peutActiver(u: UtilisateurConnecte): Promise<boolean> {
    if (u.informatique) return false;
    if (u.role === 'DG') return true;
    if (u.role !== 'ADMIN') return false;
    const [premier] = await this.ds.query<{ id: string }[]>(
      `SELECT id FROM utilisateur ORDER BY "creeLe", id LIMIT 1`,
    );
    return premier?.id === u.id;
  }

  /** Allumer ou éteindre : noté au journal avec le nom de la personne. */
  async activer(u: UtilisateurConnecte, active: boolean) {
    if (!(await this.peutActiver(u)))
      throw new ForbiddenException(
        'Seuls le DG et le compte créateur du système peuvent allumer ou éteindre SIRHAS.',
      );
    await this.ds.query(
      `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
       ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur`,
      [
        CLE_ACTIVE,
        active ? 'OUI' : 'NON',
        'SIRHAS (assistant du DG) : les questions (sans nom) partent vers l’IA',
      ],
    );
    await this.journal.log(
      u,
      active ? 'ASSISTANT_IA_ALLUMEE' : 'ASSISTANT_IA_ETEINTE',
      'assistant',
      null,
      { modele: MODELE() },
    );
    return this.etat(u);
  }

  /** Nombre de questions envoyées à l'IA par jour : réglé par les deux mêmes comptes, noté au journal. */
  async changerLimite(u: UtilisateurConnecte, valeur: unknown) {
    if (!(await this.peutActiver(u)))
      throw new ForbiddenException(
        'Seuls le DG et le compte créateur du système règlent la limite de SIRHAS.',
      );
    const n = Number(valeur);
    if (!Number.isInteger(n) || n < 1 || n > LIMITE_MAX)
      throw new BadRequestException(
        `Limite : un nombre entier de 1 à ${LIMITE_MAX} questions par jour.`,
      );
    const avant = await this.limiteJour();
    await this.ds.query(
      `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
       ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur`,
      [
        CLE_LIMITE,
        String(n),
        'SIRHAS : questions envoyées à l’IA par jour, tous comptes ensemble',
      ],
    );
    await this.journal.log(u, 'ASSISTANT_IA_LIMITE', 'assistant', null, {
      avant,
      apres: n,
    });
    return this.etat(u);
  }

  async poser(
    u: UtilisateurConnecte,
    texte: unknown,
    suite?: unknown,
  ): Promise<ReponseQuestion> {
    if (u.informatique)
      throw new ForbiddenException('SIRHAS est ouvert au DG.');
    const question = typeof texte === 'string' ? texte.trim() : '';
    if (question.length < 5)
      throw new BadRequestException('Écrivez votre question.');
    if (question.length > LONGUEUR_MAX)
      throw new BadRequestException(
        `Question trop longue : ${LONGUEUR_MAX} caractères au plus.`,
      );
    // Une salutation ou un merci : SIRHAS répond lui-même, rien ne part, rien ne compte
    const poli = politesse(question);
    if (poli) {
      const pretes = questionsPretes();
      const exemples = ['Paie et budget', 'Effectifs', 'Retraites']
        .map((t) => pretes.find((x) => x.theme === t))
        .filter((x): x is QuestionPrete => !!x);
      return {
        statut: 'PAS_COMPRISE',
        envoye: null,
        message:
          poli === 'MERCI'
            ? 'Avec plaisir. Une autre question ?'
            : 'Bonjour ! Je suis SIRHAS. Posez-moi une question avec vos mots sur le personnel, la paie, les écoles, les retraites… Par exemple :',
        proches:
          poli === 'MERCI'
            ? []
            : exemples.map((x) => ({
                texte: x.texte,
                calcul: x.calcul,
                valeurs: x.valeurs ?? {},
              })),
      };
    }
    if (!this.cle() || !(await this.activee()))
      throw new ServiceUnavailableException(
        'SIRHAS n’est pas allumé. Choisissez une question dans la liste.',
      );
    const catalogue = await this.assistant.catalogue();
    const manque = (debut: string) =>
      catalogue.sansReponse.find((x) => x.question.includes(debut));

    // La matière : le système sait déjà que l'information manque, rien ne part
    const specialite = manque('professeurs de maths');
    if (specialite && parleDeMatiere(question))
      return this.pasComprise(u, 'SPECIALITE', [], null, catalogue.sansReponse);

    const masquee = masquer(
      question,
      await this.noms(),
      new Set(
        catalogue.departements.flatMap((d) =>
          normaliser(d.nom)
            .split(/[^A-Z]+/)
            .filter(Boolean),
        ),
      ),
    );
    if (masquee.personne)
      return this.pasComprise(u, 'PERSONNE', [], null, catalogue.sansReponse);

    // La question d'avant, déjà comprise (des codes du catalogue, aucun nom) : « fais ça par
    // département » en est la suite (05/12/2026)
    const precedente = lireSuite(
      suite,
      new Set(catalogue.departements.map((d) => d.id)),
    );
    const jour = new Date().toISOString().slice(0, 10);
    const cle = `${normaliser(masquee.texte)}|${precedente ?? ''}`;
    const lue = dejaLues.get(cle);
    let i: Interpretation;
    let usage: { entree: number; sortie: number } | null = null;
    if (lue?.jour === jour) i = lue.i;
    else {
      const limite = await this.limiteJour();
      if ((await this.envoyeesAujourdhui()) >= limite)
        throw new HttpException(
          `${limite === 1 ? 'La question du jour est utilisée' : `Les ${limite} questions du jour sont utilisées`} : SIRHAS reprend demain. D’ici là, choisissez une question dans la liste.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      const r = await this.interpreter(
        masquee.texte,
        catalogue.departements,
        precedente,
      );
      i = r.i;
      usage = r.usage;
      if (dejaLues.size > 500) dejaLues.clear();
      dejaLues.set(cle, { jour, i });
    }
    await this.journal.log(u, 'ASSISTANT_QUESTION', 'assistant', null, {
      envoye: masquee.texte,
      envoyee: !!usage,
      ...(precedente ? { suite: precedente } : {}),
      ...(i.compris
        ? { calcul: i.calcul, criteres: i.valeurs, par: i.par }
        : { motif: i.motif }),
      ...(usage ? { modele: MODELE(), ...usage } : {}),
    });
    const envoye = usage ? masquee.texte : null;
    if (!i.compris)
      return this.pasComprise(
        null,
        i.motif,
        i.proches,
        envoye,
        catalogue.sansReponse,
      );
    return {
      statut: 'COMPRISE',
      calcul: i.calcul,
      valeurs: i.valeurs,
      par: i.par,
      envoye,
    };
  }

  /** L'appel à l'IA : la question masquée et la consigne, rien d'autre. */
  async interpreter(
    texte: string,
    departements: { id: number; nom: string }[],
    precedente?: string | null,
  ): Promise<{ i: Interpretation; usage: { entree: number; sortie: number } }> {
    const client = new Anthropic({
      apiKey: this.cle()!,
      timeout: 20_000,
      maxRetries: 1,
    });
    try {
      const r = await client.messages.create({
        model: MODELE(),
        max_tokens: 4000,
        output_config: {
          effort: 'low',
          format: {
            type: 'json_schema',
            schema: SCHEMA as unknown as Record<string, unknown>,
          },
        },
        // La consigne ne change pas d'une question à l'autre : relue à moindre coût
        system: [
          {
            type: 'text',
            text: consigne(departements),
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [
          {
            role: 'user',
            content: `Nous sommes en ${new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}.\n${precedente ? `Question précédente, déjà traduite : ${precedente}\n` : ''}Question : ${texte}`,
          },
        ],
      });
      const usage = {
        entree:
          r.usage.input_tokens +
          (r.usage.cache_read_input_tokens ?? 0) +
          (r.usage.cache_creation_input_tokens ?? 0),
        sortie: r.usage.output_tokens,
      };
      // Refus du service, ou réponse coupée : la question n'est pas comprise
      if (r.stop_reason !== 'end_turn')
        return {
          i: { compris: false, motif: 'PAS_CLAIR', proches: [] },
          usage,
        };
      const json = r.content
        .map((b) => (b.type === 'text' ? b.text : ''))
        .join('');
      let lu: unknown = null;
      try {
        lu = JSON.parse(json);
      } catch {
        lu = null;
      }
      return {
        i: lireReponse(lu, new Set(departements.map((d) => d.id))),
        usage,
      };
    } catch (e) {
      // (jamais la clé ni la question dans le journal du serveur)
      this.log.warn(
        `Assistant : ${e instanceof Error ? e.constructor.name : 'erreur'}${e instanceof Anthropic.APIError && e.status ? ` ${e.status}` : ''}`,
      );
      let message =
        'SIRHAS ne répond pas pour le moment. Choisissez une question dans la liste.';
      if (
        e instanceof Anthropic.AuthenticationError ||
        e instanceof Anthropic.PermissionDeniedError
      )
        message =
          'La clé de SIRHAS est refusée : l’administrateur doit la vérifier. Choisissez une question dans la liste.';
      else if (e instanceof Anthropic.RateLimitError)
        message =
          'Trop de questions à la fois : réessayez dans une minute, ou choisissez une question dans la liste.';
      else if (e instanceof Anthropic.APIError && e.status === 402)
        message =
          'Le crédit de SIRHAS est épuisé. Choisissez une question dans la liste.';
      throw new ServiceUnavailableException(message);
    }
  }

  private async pasComprise(
    u: UtilisateurConnecte | null,
    motif: Exclude<Interpretation, { compris: true }>['motif'],
    proches: number[],
    envoye: string | null,
    sansReponse: { question: string; pourquoi: string; aFaire: string }[],
  ): Promise<ReponseQuestion> {
    // (u : rien n'est parti, la question n'a pas encore été notée)
    if (u)
      await this.journal.log(u, 'ASSISTANT_QUESTION', 'assistant', null, {
        envoyee: false,
        motif,
      });
    const cherche = {
      SPECIALITE: 'professeurs de maths',
      POSITION: 'détachement',
      PRESENCE: 'présence',
    }[motif as string];
    const info = cherche
      ? sansReponse.find((x) => x.question.includes(cherche))
      : undefined;
    const questions = questionsPretes();
    return {
      statut: 'PAS_COMPRISE',
      envoye,
      message: info
        ? `Je ne peux pas répondre de façon fiable. ${info.pourquoi} À faire : ${info.aFaire}`
        : motif === 'PERSONNE'
          ? 'Cette question semble porter sur une personne. Aucun nom ne part vers l’IA : cherchez la personne dans la base du personnel.'
          : motif === 'PAS_CLAIR'
            ? 'Je n’ai pas compris tout ce que vous demandez, et un chiffre à moitié juste vous tromperait. Dites-le autrement, ou choisissez une question proche.'
            : 'Le système ne sait pas calculer cela.',
      ...(motif === 'PERSONNE'
        ? {
            lien: {
              href: '/personnel/agents',
              libelle: 'Chercher dans la base du personnel',
            },
          }
        : {}),
      proches: proches.map((n) => ({
        texte: questions[n].texte,
        calcul: questions[n].calcul,
        valeurs: questions[n].valeurs ?? {},
      })),
    };
  }

  /** Tous les mots des noms écrits dans nos bases. S'ils ne se lisent pas, rien ne part. */
  private noms(): Promise<Set<string>> {
    if (!memoireNoms || Date.now() - memoireNoms.le > 30 * 60_000) {
      const noms = this.ds
        .query<{ mot: string }[]>(
          `SELECT DISTINCT regexp_split_to_table("nomNormalise", '[^A-Z]+') AS mot FROM (
             SELECT "nomNormalise" FROM agent_recense UNION SELECT "nomNormalise" FROM volontaire
             UNION SELECT "nomNormalise" FROM enrole UNION SELECT "nomNormalise" FROM agent
             UNION SELECT "nomNormalise" FROM nomination UNION SELECT "nomNormalise" FROM ancien_recrute
             UNION SELECT upper(translate("nomComplet", 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC')) FROM demande_mutation
             UNION SELECT upper(translate(nom, 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC')) FROM utilisateur
             UNION SELECT upper(translate(nom, 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC')) FROM membre_commission) x`,
        )
        .then((l) => new Set(l.map((x) => x.mot).filter((m) => m.length >= 2)));
      const m = { le: Date.now(), noms };
      memoireNoms = m;
      noms.catch(() => {
        if (memoireNoms === m) memoireNoms = null;
      });
    }
    return memoireNoms.noms;
  }
}
