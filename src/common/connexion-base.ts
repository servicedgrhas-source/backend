import { Logger } from '@nestjs/common';
import * as pg from 'pg';

/*
 * Ouvrir une ligne vers la base sans lâcher au premier raté (19/12/2026).
 *
 * En ligne, le serveur et la base sont deux machines : au réveil, pendant une mise à jour ou quand
 * toutes les places de la base sont prises quelques secondes, l'ouverture d'une ligne peut échouer.
 * Avant, la personne recevait aussitôt « Internal server error » (vu à la connexion d'un recenseur).
 * L'ouverture est maintenant retentée pendant quelques secondes. Rien n'est refait deux fois : tant
 * que la ligne n'est pas ouverte, aucune demande n'est partie à la base.
 */

/** Attentes entre deux essais (un peu moins de 7 secondes en tout). */
const ATTENTES = [200, 500, 1000, 2000, 3000];
/** Une ligne qui ne s'ouvre pas en 10 secondes est abandonnée (puis retentée). */
const OUVERTURE_MAX = 10_000;

const CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '53300', // plus de place
  '57P01', // la base s'arrête
  '57P02',
  '57P03', // la base démarre
]);
const PHRASES =
  /Connection terminated|connection timeout|timeout expired|timeout exceeded when trying to connect|max clients|MaxClients|too many (clients|connections)|remaining connection slots|Client has encountered a connection error|not queryable|socket (hang up|disconnected)|server closed the connection|DbHandler exited/i;

/** La base est injoignable ou débordée un instant : la même demande peut réussir juste après. */
export function coupureBase(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const x = e as {
    code?: unknown;
    message?: unknown;
    driverError?: unknown;
    errors?: unknown;
  };
  if (typeof x.code === 'string' && CODES.has(x.code)) return true;
  if (typeof x.message === 'string' && PHRASES.test(x.message)) return true;
  // (adresse à deux numéros, IPv4 et IPv6 : Node rend les deux échecs ensemble)
  if (Array.isArray(x.errors) && x.errors.some(coupureBase)) return true;
  return x.driverError !== undefined && x.driverError !== e
    ? coupureBase(x.driverError)
    : false;
}

/** Refaire « ouvrir » tant que l'échec est passager. Les autres échecs sortent tout de suite. */
export async function avecPatience<T>(
  ouvrir: () => Promise<T>,
  attentes: number[] = ATTENTES,
): Promise<T> {
  for (let essai = 0; ; essai++) {
    try {
      return await ouvrir();
    } catch (e) {
      if (essai >= attentes.length || !coupureBase(e)) throw e;
      if (essai === 0)
        new Logger('Base').warn(
          `Ligne vers la base non ouverte (${(e as Error).message || (e as { code?: string }).code}) : nouvel essai`,
        );
      await new Promise((r) => setTimeout(r, attentes[essai]));
    }
  }
}

type Rappel = (
  e: Error | undefined,
  client: pg.PoolClient | undefined,
  rendre: (e?: Error | boolean) => void,
) => void;

/** L'ouverture seule a une limite de temps (attendre son tour quand tout est occupé n'en a pas). */
class ClientPresse extends pg.Client {
  constructor(options?: pg.ClientConfig) {
    // (pg cache le mot de passe dans ses options : une simple copie le perdrait)
    super({
      ...options,
      password: options?.password,
      connectionTimeoutMillis: OUVERTURE_MAX,
    });
  }
}

class ReservePatiente extends pg.Pool {
  constructor(options?: pg.PoolConfig) {
    super({ ...options, Client: ClientPresse });
  }
  connect(): Promise<pg.PoolClient>;
  connect(rappel: Rappel): void;
  connect(rappel?: Rappel): Promise<pg.PoolClient> | void {
    const p = avecPatience(() => super.connect());
    if (!rappel) return p;
    p.then(
      (c) => rappel(undefined, c, (e) => c.release(e)),
      (e: Error) => rappel(e, undefined, () => undefined),
    );
  }
}

/** Le pilote PostgreSQL donné à TypeORM : le même, avec cette réserve de lignes. */
export const piloteBase: typeof pg = Object.create(pg, {
  Pool: { value: ReservePatiente, enumerable: true },
}) as typeof pg;
