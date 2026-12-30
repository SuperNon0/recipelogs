import { redirect } from "next/navigation";
import { getViewer, realAccountOf, roleCan, viewerCan, type Viewer } from "./viewer";
import { PERMISSIONS, PERMISSIONS_ECRITURE, type Access } from "./permissions";
import { authMode } from "./config";
import { isMaintenanceEmail } from "./maintenance";
import { getAnnonces } from "./passerelle";
import { PATH_HEADER } from "./path";
import { ErreurAffichable } from "@/lib/actionResult";
import { lectureSeule, modulesCoupes } from "@/lib/droits";
import { PAGE_OFFRE, besoinCoupe, besoinsDeLaPermission, moduleDeLaPage, moduleEteint, pageExplication, type Besoin, type ModuleCle } from "@/lib/modules";

/**
 * Gardes des droits. Chaque Server Action, page et route d'API commence par
 * l'une d'elles (tests/authGuards.test.ts le vérifie) : la page d'accueil
 * n'est pas un rempart suffisant, une action peut être appelée directement.
 *
 * Après la permission, chaque garde prend le ou les modules dont elle fait partie :
 * requireAccess("costs.edit", "factures"). Si l'un d'eux est coupé dans le panel, le serveur
 * refuse, même quand la permission appartient à un module encore allumé (tests/serrures.test.ts).
 *
 * Site en lecture seule (essai fini) : tout ce qui modifie est refusé ici aussi (PERMISSIONS_ECRITURE).
 */

export const MESSAGE_MAINTENANCE = "RecipeLog est en maintenance : rien ne peut être enregistré pour l'instant. Réessaie dans quelques minutes.";

/**
 * Plateforme : pendant une maintenance, le site est un vrai verrou. Les actions, les
 * routes d'API et le MCP sont refusés, pas seulement les pages : quelqu'un déjà dans
 * l'appli ne peut plus rien enregistrer pendant une restauration ou un déménagement.
 * L'équipe RecipeLog (compte de maintenance) garde l'accès pour vérifier le site.
 */
export async function enMaintenance(viewer: Viewer): Promise<boolean> {
  if (authMode() !== "oidc") return false;
  const { maintenance } = await getAnnonces();
  if (!maintenance) return false;
  return !isMaintenanceEmail(viewer.kind === "unknown" ? viewer.email : realAccountOf(viewer)?.email);
}

function deniedMessage(access: Access, viewer?: Viewer): string {
  // Plateforme : session finie (7 jours sans visite) ou déconnexion dans un autre onglet.
  if (viewer?.kind === "anonymous" && authMode() === "oidc") return "Ta session a expiré : recharge la page pour te reconnecter (ce que tu étais en train d'écrire n'est pas enregistré).";
  if (access === "read") return "Accès refusé : ton compte n'est pas actif.";
  if (authMode() === "hub") return "Réservé aux administrateurs du hub.";
  const p = PERMISSIONS.find((x) => x.key === access);
  return `Ton rôle n'a pas la permission « ${p?.label ?? access} ».`;
}

export const MESSAGE_MODULE = "Cette partie de RecipeLog n'est pas activée sur ton site.";

export const MESSAGE_LECTURE =
  "Ce RecipeLog est en lecture seule : tu peux tout lire et tout exporter, mais plus rien créer ni modifier. Paramètres → Mon offre t'explique pourquoi.";

/** Plateforme : le module coupé dans le panel qui ferme cette partie (null si elle est ouverte). */
async function partieCoupee(access: Access, besoins: readonly Besoin[]): Promise<ModuleCle | null> {
  const off = await modulesCoupes();
  return off.size ? moduleEteint([...besoins, ...besoinsDeLaPermission(access)], off) : null;
}

/** Plateforme : le module coupé dont fait partie l'adresse demandée (null si elle est ouverte). */
async function pageCoupee(): Promise<ModuleCle | null> {
  const off = await modulesCoupes();
  if (!off.size) return null;
  let path = "";
  try {
    const { headers } = await import("next/headers");
    path = (await headers()).get(PATH_HEADER) ?? "";
  } catch {
    return null;
  }
  const m = moduleDeLaPage(path);
  return m && moduleEteint([m], off);
}

/** Son rôle le permettrait, mais le site est en lecture seule. */
async function figee(viewer: Viewer, access: Access): Promise<boolean> {
  return (PERMISSIONS_ECRITURE as readonly Access[]).includes(access) && roleCan(viewer, access) && (await lectureSeule());
}

/** Server Action : lève une erreur si le visiteur n'a pas le droit, ou si son module est coupé. */
export async function requireAccess(access: Access, ...besoins: Besoin[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (viewerCan(viewer, "read") && (await partieCoupee(access, besoins))) throw new ErreurAffichable(MESSAGE_MODULE);
  if (await figee(viewer, access)) throw new ErreurAffichable(MESSAGE_LECTURE);
  if (!viewerCan(viewer, access)) throw new ErreurAffichable(deniedMessage(access, viewer));
  if (await enMaintenance(viewer)) throw new ErreurAffichable(MESSAGE_MAINTENANCE);
  return viewer;
}

/** Une partie seulement d'une action dépend d'un module (par exemple le type du document envoyé). */
export async function requireModule(...besoins: Besoin[]): Promise<void> {
  if (besoinCoupe(besoins, await modulesCoupes())) throw new ErreurAffichable(MESSAGE_MODULE);
}

/** Page : renvoie vers /acces (qui explique pourquoi) si le visiteur n'a pas le droit. */
export async function requirePage(access: Access, ...besoins: Besoin[]): Promise<Viewer> {
  const viewer = await getViewer();
  // Module coupé dans le panel admin, ou site en lecture seule : « Mon offre » explique pourquoi.
  if (viewerCan(viewer, "read")) {
    const coupe = (await pageCoupee()) ?? (await partieCoupee(access, besoins));
    if (coupe) redirect(pageExplication(coupe));
    if (await figee(viewer, access)) redirect(PAGE_OFFRE);
  }
  if (!viewerCan(viewer, access)) redirect(`/acces?besoin=${access}`);
  return viewer;
}

/** Route d'API : renvoie une réponse 403 à retourner telle quelle, ou null si c'est permis. */
export async function apiDenied(access: Access, ...besoins: Besoin[]): Promise<Response | null> {
  const viewer = await getViewer();
  if (viewerCan(viewer, "read") && ((await pageCoupee()) || (await partieCoupee(access, besoins)))) {
    return Response.json({ error: MESSAGE_MODULE }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (await figee(viewer, access)) {
    return Response.json({ error: MESSAGE_LECTURE }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!viewerCan(viewer, access)) {
    return Response.json({ error: deniedMessage(access, viewer) }, { status: viewer.kind === "anonymous" ? 401 : 403, headers: { "Cache-Control": "no-store" } });
  }
  if (await enMaintenance(viewer)) {
    return Response.json({ error: MESSAGE_MAINTENANCE }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "120" } });
  }
  return null;
}
