import { FICHES, GROUPES, LIMITES_SITE, type Fiche } from "./fiches";

/** Ce que le panel a besoin de savoir de chaque module : pas ses pages ni ses outils, qui ne regardent que le site. */
export function fichesPourLePanel(): string {
  const modules = (FICHES as readonly Fiche[]).map(({ cle, nom, groupe, aide, avant, besoins, unSuffit, limites }) => ({ cle, nom, groupe, aide, avant, besoins, unSuffit, limites }));
  return `${JSON.stringify({ groupes: GROUPES, site: LIMITES_SITE, modules }, null, 2)}\n`;
}
