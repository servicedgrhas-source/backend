import {
  ArgumentsHost,
  Catch,
  HttpException,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BaseExceptionFilter, type AbstractHttpAdapter } from '@nestjs/core';
import type { Request } from 'express';
import { coupureBase } from './connexion-base';

/** Une panne, telle qu'elle est gardée : de quoi la retrouver, sans aucune donnée saisie. */
export interface PanneServeur {
  methode: string;
  adresse: string;
  type: string;
  message: string;
  nombre: number;
}

/** La même panne n'est écrite qu'une fois par période (avec le nombre de fois). */
const PERIODE = 10 * 60_000;
const DIFFERENTES_MAX = 50;

export const BASE_OCCUPEE =
  'Le serveur est occupé ou redémarre. Réessayez dans un instant.';
const PANNE =
  'Le serveur a rencontré un problème et n’a pas pu répondre. Réessayez ; si le message revient, signalez à la DGRHAS ce que vous étiez en train de faire et l’heure.';

/** « /api/agents/12/pieces/0b9e… » → « /api/agents/:id/pieces/:id » : la route, sans l'identifiant. */
export const routeSeule = (adresse: string) =>
  adresse
    .split('?')[0]
    .split('/')
    .map((x) => (/\d/.test(x) ? ':id' : x))
    .join('/')
    .slice(0, 150);

/** Ce qui se dit d'une panne : pour la base, la table et la contrainte, jamais la valeur refusée. */
export function decrire(e: unknown): { type: string; message: string } {
  const x = (e ?? {}) as {
    name?: string;
    message?: string;
    code?: string;
    driverError?: Record<string, unknown>;
  };
  const base = x.driverError;
  if (base) {
    const details = ['code', 'table', 'column', 'constraint', 'routine']
      .filter((k) => typeof base[k] === 'string')
      .map((k) => `${k} ${base[k] as string}`);
    return {
      type: 'Base de données',
      message: details.join(', ') || 'liaison coupée',
    };
  }
  return {
    type: x.name ?? typeof e,
    // (une valeur entre guillemets peut venir d'une saisie : elle n'est pas gardée)
    message: `${x.code ? `${x.code} ` : ''}${String(x.message ?? '')}`
      .replace(/(["'«`])[^"'»`]{1,200}(["'»`])/g, '$1…$2')
      .slice(0, 200),
  };
}

/**
 * Tout ce que rien d'autre n'a traité (19/12/2026) : avant, « Internal server error » sortait tel quel
 * à l'écran, sans trace dans le journal. Maintenant : un message en français, « réessayez » quand la
 * base est injoignable un instant (503 : l'appareil garde tout et renvoie plus tard), et la panne est
 * gardée pour en trouver la cause.
 */
@Catch()
export class ErreursInattenduesFilter extends BaseExceptionFilter {
  private readonly log = new Logger('Panne');
  private readonly vues = new Map<string, { le: number; nombre: number }>();

  constructor(
    adaptateur: AbstractHttpAdapter,
    private readonly garder: (p: PanneServeur) => Promise<unknown>,
  ) {
    super(adaptateur);
  }

  catch(e: unknown, hote: ArgumentsHost) {
    if (e instanceof HttpException) return super.catch(e, hote);
    // (envoi trop lourd, adresse mal formée… : refus de la bibliothèque, pas une panne)
    const statut = (e as { statusCode?: unknown } | null)?.statusCode;
    if (typeof statut === 'number' && statut < 500) return super.catch(e, hote);
    const coupure = coupureBase(e);
    this.noter(e, hote.switchToHttp().getRequest<Request>());
    return super.catch(
      coupure
        ? new ServiceUnavailableException(BASE_OCCUPEE)
        : new InternalServerErrorException(PANNE),
      hote,
    );
  }

  private noter(e: unknown, req: Request | undefined) {
    const methode = req?.method ?? '?';
    const adresse = routeSeule(req?.originalUrl ?? req?.url ?? '?');
    const d = decrire(e);
    const cle = `${methode} ${adresse} ${d.type} ${d.message}`;
    const avant = this.vues.get(cle);
    if (avant && Date.now() - avant.le < PERIODE) {
      avant.nombre++;
      return;
    }
    // (le détail complet, avec l'endroit du code, reste dans le journal technique de l'hébergeur)
    this.log.error(
      `${methode} ${adresse} : ${d.type}, ${d.message}`,
      e instanceof Error ? e.stack : undefined,
    );
    if (this.vues.size >= DIFFERENTES_MAX) this.vues.clear();
    this.vues.set(cle, { le: Date.now(), nombre: 1 });
    this.ecrire({
      methode,
      adresse,
      type: d.type,
      message: d.message,
      nombre: avant?.nombre ?? 1,
    });
  }

  /** La base peut être justement injoignable : la trace est réessayée un peu plus tard. */
  private ecrire(p: PanneServeur, essais = 5) {
    this.garder(p).catch(() => {
      if (essais > 1)
        setTimeout(() => this.ecrire(p, essais - 1), 60_000).unref();
    });
  }
}
