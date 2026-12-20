import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { avecPatience, coupureBase } from './connexion-base';
import {
  BASE_OCCUPEE,
  decrire,
  ErreursInattenduesFilter,
  type PanneServeur,
  routeSeule,
} from './erreurs-inattendues.filter';

const erreur = (code: string, message = 'x') =>
  Object.assign(new Error(message), { code });

describe('ouvrir une ligne vers la base', () => {
  it('reconnaît une coupure passagère', () => {
    for (const e of [
      erreur('ECONNREFUSED'),
      erreur('ECONNRESET'),
      erreur('53300'),
      erreur('57P03'),
      new Error('Connection terminated unexpectedly'),
      new Error('Connection terminated due to connection timeout'),
      erreur('XX000', 'MaxClientsInSessionMode: max clients reached'),
      new QueryFailedError('SELECT 1', [], erreur('ECONNRESET')),
      Object.assign(new Error(''), { errors: [erreur('ECONNREFUSED')] }),
    ])
      expect(coupureBase(e)).toBe(true);
    for (const e of [
      null,
      'texte',
      erreur('28P01', 'password authentication failed'),
      erreur('23505'),
      new TypeError('x is undefined'),
    ])
      expect(coupureBase(e)).toBe(false);
  });

  it('recommence tant que la coupure dure, puis abandonne', async () => {
    let n = 0;
    await expect(
      avecPatience(
        () =>
          (++n < 3
            ? Promise.reject(erreur('ECONNRESET'))
            : 'ouverte') as Promise<string>,
        [1, 1, 1],
      ),
    ).resolves.toBe('ouverte');
    expect(n).toBe(3);
    n = 0;
    await expect(
      avecPatience(() => (n++, Promise.reject(erreur('ECONNRESET'))), [1, 1]),
    ).rejects.toThrow();
    expect(n).toBe(3);
  });

  it('ne recommence pas un vrai refus', async () => {
    let n = 0;
    await expect(
      avecPatience(() => (n++, Promise.reject(erreur('28P01'))), [1, 1]),
    ).rejects.toThrow();
    expect(n).toBe(1);
  });
});

describe('pannes du serveur', () => {
  const essayer = async (
    e: unknown,
    garder: (p: PanneServeur) => Promise<unknown> = () => Promise.resolve(),
    fois = 1,
  ) => {
    let statut = 0;
    let corps: { message?: string } = {};
    const f = new ErreursInattenduesFilter(
      {
        isHeadersSent: () => false,
        reply: (_: unknown, c: { message?: string }, s: number) => {
          corps = c;
          statut = s;
        },
      } as never,
      garder,
    );
    jest.spyOn(f['log'], 'error').mockImplementation(() => undefined);
    const hote = {
      getArgByIndex: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/agents/12?nom=X',
        }),
      }),
    } as unknown as ArgumentsHost;
    for (let k = 0; k < fois; k++) f.catch(e, hote);
    await Promise.resolve();
    return { statut, message: corps.message };
  };

  it('base injoignable : « réessayez » (503), l’appareil garde tout', async () => {
    expect(await essayer(erreur('ECONNREFUSED'))).toEqual({
      statut: 503,
      message: BASE_OCCUPEE,
    });
  });

  it('autre panne : en français, jamais « Internal server error »', async () => {
    const r = await essayer(new TypeError('x is undefined'));
    expect(r.statut).toBe(500);
    expect(r.message).toMatch(/^Le serveur a rencontré un problème/);
  });

  it('un refus voulu passe tel quel, sans trace', async () => {
    const garder = jest.fn(() => Promise.resolve());
    const r = await essayer(new BadRequestException('Nom trop court.'), garder);
    expect(r).toEqual({ statut: 400, message: 'Nom trop court.' });
    await essayer(new HttpException('Non', 403), garder);
    expect(garder).not.toHaveBeenCalled();
  });

  it('la même panne n’est gardée qu’une fois, sans identifiant ni saisie', async () => {
    const gardees: PanneServeur[] = [];
    await essayer(
      new TypeError('Cannot read « MAKAYA Jean » of undefined'),
      (p) => (gardees.push(p), Promise.resolve()),
      3,
    );
    expect(gardees).toHaveLength(1);
    expect(gardees[0].adresse).toBe('/api/agents/:id');
    expect(gardees[0].message).not.toMatch(/MAKAYA/);
  });

  it('base : la table et la contrainte, jamais la valeur', () => {
    const d = decrire(
      new QueryFailedError(
        'INSERT',
        ['MAKAYA'],
        Object.assign(new Error('null value in column "nom" MAKAYA'), {
          code: '23502',
          table: 'agent',
          column: 'nom',
          detail: 'Failing row contains (MAKAYA)',
        }),
      ),
    );
    expect(d.message).toBe('code 23502, table agent, column nom');
  });

  it('la route sans ses identifiants', () => {
    expect(routeSeule('/api/a/0b9e-11/pieces?q=x')).toBe('/api/a/:id/pieces');
  });
});
