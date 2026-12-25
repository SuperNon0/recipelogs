import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizeForSearch } from "@/lib/recipes";
import { apiDenied } from "@/lib/auth/guard";
import { visibleRecipeWhere } from "@/lib/auth/visibility";

/**
 * Liste légère des recettes pour l'autocomplétion de la modal
 * « Ajouter des recettes au dossier ».
 *
 * Query params :
 *  - q                : filtre par nom (contains, insensitive)
 *  - onlyNoFolder     : "1" pour ne renvoyer que les recettes sans dossier
 *  - excludeFolder=ID : exclure les recettes déjà rangées dans ce dossier
 *  - limit            : max résultats (défaut 50, max 200)
 */
export async function GET(req: Request) {
  const denied = await apiDenied("read", "recettes");
  if (denied) return denied;
  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const onlyNoFolder = url.searchParams.get("onlyNoFolder") === "1";
  const excludeFolderRaw = url.searchParams.get("excludeFolder");
  const limitRaw = url.searchParams.get("limit");
  const parsedLimit = limitRaw !== null ? parseInt(limitRaw, 10) : 50;
  const limit = isNaN(parsedLimit) || parsedLimit < 0 ? 50 : parsedLimit === 0 ? undefined : parsedLimit;

  const where: import("@prisma/client").Prisma.RecipeWhereInput = {};
  if (q.trim()) {
    const normalized = normalizeForSearch(q.trim());
    where.OR = [
      { nameNormalized: { contains: normalized, mode: "insensitive" } },
      { name: { contains: q.trim(), mode: "insensitive" } },
    ];
  }
  if (onlyNoFolder) {
    where.folderId = null;
  } else if (excludeFolderRaw && /^\d+$/.test(excludeFolderRaw)) {
    // AND : ne pas écraser le filtre de recherche (where.OR) ci-dessus.
    const fid = Number(excludeFolderRaw);
    where.AND = [{ OR: [{ folderId: null }, { folderId: { not: fid } }] }];
  }

  // Rôle limité à certaines catégories : seulement ses recettes.
  Object.assign(where, await visibleRecipeWhere());
  const recipes = await prisma.recipe.findMany({
    where,
    select: {
      id: true,
      name: true,
      folderId: true,
      folder: { select: { name: true, color: true } },
    },
    orderBy: { name: "asc" },
    ...(limit !== undefined ? { take: limit } : {}),
  });

  return NextResponse.json({ recipes });
}
