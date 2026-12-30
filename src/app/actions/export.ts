"use server";

import { requireAccess } from "@/lib/auth/guard";
import { roleCan } from "@/lib/auth/viewer";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { exportRecipes, type ExportFile } from "@/lib/recipeExport";

/**
 * Paramètres → Exporter des recettes : le fichier des recettes cochées, à importer dans
 * un autre RecipeLog (Paramètres → Import JSON). Un rôle limité à certaines catégories
 * n'exporte que les recettes qu'il voit, et les prix de vente ne partent que si le rôle
 * peut voir les prix.
 *
 * Aucun module ici, exprès : quelle que soit sa formule, le responsable peut toujours sortir
 * ses recettes (promis dans les conditions de vente).
 */
export async function exportRecipesJson(ids: number[], sousRecettes: boolean): Promise<{ ok: true; fichier: string; nombre: number } | { ok: false; error: string }> {
  const viewer = await requireAccess("read");
  if (!roleCan(viewer, "import.run")) return { ok: false, error: "Ton rôle n'a pas la permission « Importer et exporter des recettes »." };
  const propres = [...new Set(ids.filter((i) => Number.isInteger(i) && i > 0))].slice(0, 5000);
  if (!propres.length) return { ok: false, error: "Coche au moins une recette." };
  const recettes = await exportRecipes(propres, {
    sousRecettes,
    visible: await visibleRecipeWhere(),
    prix: roleCan(viewer, "costs.view"),
  });
  if (!recettes.length) return { ok: false, error: "Aucune de ces recettes n'existe encore." };
  const f: ExportFile = { recipelog_export: 1, exporte_le: new Date().toISOString(), recettes };
  return { ok: true, fichier: JSON.stringify(f, null, 1), nombre: recettes.length };
}
