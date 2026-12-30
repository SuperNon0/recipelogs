import { besoinCoupe, moduleDeLOutil, type ModuleCle } from "@/lib/modules";
import type { McpTool } from "../protocol";
import { COOKBOOK_TOOLS } from "./cookbooks";
import { COOKLOG_TOOLS } from "./cooklog";
import { INGREDIENT_TOOLS } from "./ingredients";
import { LABO_TOOLS } from "./labo";
import { ORDER_TOOLS } from "./orders";
import { ORGANISATION_TOOLS } from "./organisation";
import { RECIPE_TOOLS } from "./recipes";
import { SHOPPING_TOOLS } from "./shopping";
import { SITE_TOOLS } from "./site";
import { SUPPLIER_TOOLS } from "./suppliers";
import { VIDEO_TOOLS } from "./video";

/** Groupes d'outils proposés à Claude, dans l'ordre affiché dans Paramètres → Accès MCP. */
export const MCP_TOOL_GROUPS: { title: string; tools: McpTool[] }[] = [
  { title: "Ingrédients", tools: INGREDIENT_TOOLS },
  { title: "Fournisseurs, factures et prix", tools: SUPPLIER_TOOLS },
  { title: "Commandes et produits vendus", tools: ORDER_TOOLS },
  { title: "Recettes", tools: RECIPE_TOOLS },
  { title: "Variantes, moules, production et recherche", tools: LABO_TOOLS },
  { title: "Vidéos et liens", tools: VIDEO_TOOLS },
  { title: "Dossiers et catégories", tools: ORGANISATION_TOOLS },
  { title: "Listes de courses", tools: SHOPPING_TOOLS },
  { title: "Cahiers", tools: COOKBOOK_TOOLS },
  { title: "Robot CookLog", tools: COOKLOG_TOOLS },
  { title: "Site", tools: SITE_TOOLS },
];

export const MCP_TOOLS: McpTool[] = MCP_TOOL_GROUPS.flatMap((g) => g.tools);

/**
 * Un outil d'un module coupé dans le panel n'existe pas pour Claude : ni listé, ni appelable. Site
 * en lecture seule : il ne reste que ceux qui lisent (lire une vidéo ne sert qu'à créer une recette).
 */
export function outilOuvert(tool: McpTool, off: ReadonlySet<ModuleCle>, lecture = false): boolean {
  const m = moduleDeLOutil(tool.name);
  if (lecture && (!tool.annotations?.readOnlyHint || m === "imports")) return false;
  return !besoinCoupe([...(m ? [m] : []), ...(tool.besoins ?? [])], off);
}
