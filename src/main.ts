import { Logger } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import helmet from 'helmet';
import { types } from 'pg';
import { AmorcageService } from './amorcage/amorcage.service';
import { AppModule } from './app.module';
import { ErreursBaseFilter } from './common/erreurs-base.filter';
import { ErreursEnvoiFilter } from './common/erreurs-envoi.filter';
import { ErreursInattenduesFilter } from './common/erreurs-inattendues.filter';
import { FichiersLusInterceptor } from './common/fichiers-lus';
import { SessionService } from './auth/session.service';
import { JournalService } from './core/core.service';
import { ValidationSurveillee } from './securite/route';
import { requeteEnCours, SecuriteService } from './securite/securite.service';
import type { NextFunction, Request, Response } from 'express';

// Les colonnes DATE restent des chaînes « AAAA-MM-JJ » : sans cela, le pilote
// les convertit en minuit heure locale et elles reculent d'un jour en UTC.
types.setTypeParser(1082, (v: string) => v);

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // En ligne, le serveur est derrière le proxy de l'hébergeur (Render) : l'adresse du
  // visiteur est dans X-Forwarded-For (limite d'envois du portail par appareil).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.setGlobalPrefix('api');
  app.use(helmet());
  // Réponses compressées (gzip) : le JSON pèse environ dix fois moins sur le réseau. Seuls les
  // types qui s'y prêtent le sont (pas les PDF ni les images), et pas les très petites réponses.
  app.use(compression({ threshold: 1024 }));
  // Les réponses de l'API ne se gardent pas dans le navigateur (25/11/2026) : un « effacez
  // l'appareil » (410) gardé en cache revenait après l'effacement, qui recommençait sans fin.
  // (Un fichier téléchargé peut donner ses propres règles de cache après.)
  // (adresse comparée en minuscules : « /API/… » mène aux mêmes routes, audit du 03/12/2026)
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.toLowerCase().startsWith('/api/'))
      res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // Outil de détection (08/11/2026) : après chaque réponse, les refus en série et les adresses
  // inconnues ou pièges (une route inexistante ne passe jamais par le contrôle des droits)
  const securite = app.get(SecuriteService);
  const sessions = app.get(SessionService);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!req.path.toLowerCase().startsWith('/api/')) return next();
    res.on('finish', () => {
      const r = req as Request & { routeTrouvee?: boolean };
      if (r.routeTrouvee) {
        void securite.apres(req, res.statusCode).catch(() => undefined);
        return;
      }
      const entete = req.headers.authorization ?? '';
      if (res.statusCode === 404 && entete.startsWith('Bearer '))
        void sessions
          .profilDuJeton(entete.slice(7).trim())
          .then((u) => securite.adresseInconnue(req, u))
          .catch(() => undefined);
    });
    requeteEnCours.run({ req }, () => next());
  });
  // Envois groupés (5 000 dossiers déclarés conformes d'un coup : 200 Ko d'identifiants) : la
  // limite par défaut de 100 Ko renvoyait « requête trop grande » (05/11/2026)
  app.useBodyParser('json', { limit: '10mb' });
  // X-Jeton : nouveau jeton après changement de son propre code ou mot de passe
  app.enableCors({ origin: originesAutorisees(), exposedHeaders: ['X-Jeton'] });
  app.useGlobalPipes(
    new ValidationSurveillee(securite, { whitelist: true, transform: true }),
  );
  app.useGlobalInterceptors(new FichiersLusInterceptor());
  const adaptateur = app.get(HttpAdapterHost).httpAdapter;
  const journal = app.get(JournalService);
  app.useGlobalFilters(
    // (le premier de la liste ne reçoit que ce que les suivants n'ont pas traité)
    new ErreursInattenduesFilter(adaptateur, (p) =>
      journal.log(null, 'PANNE_SERVEUR', 'serveur', null, p),
    ),
    new ErreursBaseFilter(adaptateur),
    new ErreursEnvoiFilter(adaptateur),
  );
  const port = Number(process.env.PORT ?? 4000);
  // Tables à jour (migrations) et valeurs par défaut créées, puis configuration d'amorçage
  await app.init();
  await app.get(AmorcageService).amorcerAuDemarrage();
  await app.listen(port);
  // Le proxy de l'interface garde ses connexions ouvertes : si le serveur les fermait
  // avant lui (5 s par défaut), une requête tomberait sur une connexion coupée (ECONNRESET).
  const serveur = app.getHttpServer();
  serveur.keepAliveTimeout = 65_000;
  serveur.headersTimeout = 66_000;
  Logger.log(
    `API DGRHAS démarrée sur http://localhost:${port}/api`,
    'Bootstrap',
  );
}
/**
 * Adresses de l'interface autorisées à appeler l'API (FRONTEND_ORIGIN, séparées par des
 * virgules). « https://*.vercel.app » autorise aussi les aperçus de Vercel.
 */
function originesAutorisees(): (string | RegExp)[] {
  return (process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .map((o) =>
      o.includes('*')
        ? new RegExp(
            `^${o.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+')}$`,
          )
        : o,
    );
}

void bootstrap();
