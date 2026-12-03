import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

/**
 * Chaque route dit qui peut l'appeler (audit du 03/12/2026) : une route sans `@Roles` ni
 * `@Public` est ouverte à tous les comptes du ministère (DDEPPSA, cabinet, secrétariat…). Ainsi
 * la liste complète des volontaires, avec naissances et téléphones, était lisible par toute DDEPPSA.
 */
function controleurs(dossier: string): string[] {
  return readdirSync(dossier).flatMap((n) => {
    const p = join(dossier, n);
    if (statSync(p).isDirectory()) return controleurs(p);
    return n.endsWith('.controller.ts') ? [p] : [];
  });
}

describe('Rôles des routes', () => {
  it('aucune route sans @Roles ni @Public', () => {
    const sansRole: string[] = [];
    let routes = 0;
    for (const fichier of controleurs(join(__dirname, '..'))) {
      // (chargement à la volée : la liste des contrôleurs n'est connue qu'en lisant le dossier)
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const module = require(fichier) as Record<string, unknown>;
      for (const classe of Object.values(module)) {
        if (typeof classe !== 'function') continue;
        if (Reflect.getMetadata(PATH_METADATA, classe) === undefined) continue;
        const roleClasse = Reflect.getMetadata('roles', classe) as unknown[];
        const publique = Reflect.getMetadata('public', classe) === true;
        const proto = (classe as { prototype: object }).prototype as Record<
          string,
          unknown
        >;
        for (const nom of Object.getOwnPropertyNames(proto)) {
          const h = proto[nom];
          if (typeof h !== 'function' || nom === 'constructor') continue;
          if (Reflect.getMetadata(METHOD_METADATA, h) === undefined) continue;
          routes++;
          const roles =
            (Reflect.getMetadata('roles', h) as unknown[]) ?? roleClasse;
          if (!publique && !Reflect.getMetadata('public', h) && !roles?.length)
            sansRole.push(`${classe.name}.${nom}`);
        }
      }
    }
    expect(routes).toBeGreaterThan(500);
    expect(sansRole).toEqual([]);
  });
});
