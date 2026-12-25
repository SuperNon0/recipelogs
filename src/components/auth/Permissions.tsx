"use client";

import { createContext, useContext } from "react";
import type { Permission } from "@/lib/auth/permissions";
import { besoinCoupe, moduleDeLaPage, permissionsCoupees, type Besoin, type ModuleCle } from "@/lib/modules";

/**
 * Permissions du visiteur, pour masquer ce qu'il ne peut pas faire.
 * Ce n'est qu'un confort d'affichage : chaque action est aussi vérifiée
 * côté serveur (lib/auth/guard.ts).
 */
const Ctx = createContext<Permission[] | null>(null);
/** Modules coupés dans le panel admin (plateforme, src/lib/modules.ts). */
const CtxModules = createContext<ModuleCle[]>([]);

export function PermissionsProvider({ permissions, modulesOff = [], children }: { permissions: Permission[]; modulesOff?: ModuleCle[]; children: React.ReactNode }) {
  return (
    <Ctx.Provider value={permissions}>
      <CtxModules.Provider value={modulesOff}>{children}</CtxModules.Provider>
    </Ctx.Provider>
  );
}

/**
 * module("factures") → false si ce module est coupé pour ce site (toujours vrai hors de la
 * plateforme). Une liste : l'un des modules suffit.
 */
export function useModule(): (m: Besoin) => boolean {
  const off = new Set(useContext(CtxModules));
  return (m) => !besoinCoupe([m], off);
}

/** Cette adresse est-elle ouverte ? (son module, trouvé d'après l'adresse, est compris dans l'offre) */
export function useAdresseOuverte(): (href: string) => boolean {
  const mod = useModule();
  return (href) => {
    const m = moduleDeLaPage(href);
    return !m || mod(m);
  };
}

/** Affiche son contenu seulement si le module est compris dans l'offre. */
export function SiModule({ module, children }: { module: Besoin; children: React.ReactNode }) {
  return useModule()(module) ? <>{children}</> : null;
}

/** Permissions d'un module coupé : elles ne servent à rien sur ce site, on ne les propose pas. */
export function usePermissionsCoupees(): Permission[] {
  return permissionsCoupees(new Set(useContext(CtxModules)));
}

/** can("costs.view") → true si le visiteur a la permission (toujours vrai hors du site, ex. partage). */
export function useCan(): (p: Permission) => boolean {
  const perms = useContext(Ctx);
  return (p) => perms === null || perms.includes(p);
}
