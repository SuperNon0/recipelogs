import { prisma } from "@/lib/prisma";
import { hiddenCookbookIds, visibleRecipeWhere } from "@/lib/auth/visibility";
import { horsVariantes } from "@/lib/recipes";

/** Les nombres montrés dans la barre du hub, et les dossiers de recettes. */
export type NavCounts = {
  /** Par menu (« page » de kit.menu, hub/serveur.ts). */
  menus: Record<string, number>;
  noFolder: number;
  folders: { id: number; name: string; color: string; count: number }[];
};

export async function loadNavCounts(): Promise<NavCounts> {
  const vis = await visibleRecipeWhere();
  // Les variantes sont rangées sous leur recette : comptées avec elle, pas à part.
  const rangees = { AND: [await horsVariantes(), vis] };
  const [recipes, favorites, cookbooks, hiddenCookbooks, shopping, production, noFolder, folders] = await Promise.all([
    prisma.recipe.count({ where: rangees }),
    prisma.recipe.count({ where: { favorite: true, ...vis } }),
    prisma.cookbook.count(),
    hiddenCookbookIds(),
    prisma.shoppingList.count(),
    prisma.productionItem.count({ where: { recipe: vis } }),
    prisma.recipe.count({ where: { folderId: null, ...rangees } }),
    prisma.folder.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true, _count: { select: { recipes: { where: rangees } } } },
    }),
  ]);
  return {
    menus: { recipes, favorites, cookbooks: cookbooks - hiddenCookbooks.size, shopping, production },
    noFolder,
    folders: folders.map((f) => ({ id: f.id, name: f.name, color: f.color, count: f._count.recipes })),
  };
}
