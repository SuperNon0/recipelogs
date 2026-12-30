import { prisma } from "@/lib/prisma";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { horsVariantes } from "@/lib/recipes";

/** Dossiers montrés dans la barre du hub, avec leur nombre de recettes. */
export type NavCounts = {
  noFolder: number;
  folders: { id: number; name: string; count: number }[];
};

export const SANS_RECETTES: NavCounts = { noFolder: 0, folders: [] };

export async function loadNavCounts(): Promise<NavCounts> {
  // Les variantes sont rangées sous leur recette : comptées avec elle, pas à part.
  const rangees = { AND: [await horsVariantes(), await visibleRecipeWhere()] };
  const [noFolder, folders] = await Promise.all([
    prisma.recipe.count({ where: { folderId: null, ...rangees } }),
    prisma.folder.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, _count: { select: { recipes: { where: rangees } } } },
    }),
  ]);
  return { noFolder, folders: folders.map((f) => ({ id: f.id, name: f.name, count: f._count.recipes })) };
}
