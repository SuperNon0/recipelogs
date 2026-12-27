import { prisma } from "./prisma";
import { aggregateIngredients, shoppingKey } from "./shopping";
import { loadSnapshotSources, snapshotFrom } from "./cookbooks";
import { checkedAfterRegeneration } from "./shoppingChecked";

/**
 * Recalcule les articles d'une liste de courses d'après ses recettes. Les articles
 * ajoutés à la main restent, après les autres.
 *
 * `sauf` : recettes sur le point d'être supprimées. Leurs ingrédients partent avec elles ;
 * sinon la base les laisserait dans la liste, comme s'ils avaient été ajoutés à la main.
 */
export async function regenererListe(listId: number, sauf: readonly number[] = []): Promise<void> {
  const [listRecipes, previous] = await Promise.all([
    prisma.shoppingListRecipe.findMany({
      where: { shoppingListId: listId, recipeId: { notIn: [...sauf] } },
      orderBy: { id: "asc" },
      select: { recipeId: true, coefficient: true },
    }),
    prisma.shoppingListItem.findMany({ where: { shoppingListId: listId }, orderBy: { position: "asc" } }),
  ]);

  // Le snapshot applique le coefficient avec les mêmes règles que la fiche
  // recette (arrondi, L → g, sous-recettes verrouillées ou non…) : la liste
  // contient donc aussi les ingrédients des sous-recettes.
  const lues = await loadSnapshotSources(listRecipes.map((r) => r.recipeId));
  const aggregated = aggregateIngredients(
    listRecipes.flatMap((r) => {
      const source = lues.get(r.recipeId);
      if (!source) return [];
      const snap = snapshotFrom(source, Number(r.coefficient));
      return [{ recipeId: r.recipeId, ingredients: [...snap.ingredients, ...snap.subRecipes.flatMap((sr) => sr.ingredients)] }];
    }),
  );

  // Garde les achats acquis seulement si leur quantité couvre encore le besoin.
  const checkedKeys = checkedAfterRegeneration(previous.map((item) => ({
    ...item, quantityG: item.quantityG === null ? null : Number(item.quantityG),
  })), aggregated);
  // Reste d'une recette supprimée autrefois (un article tapé à la main n'a pas d'unité) :
  // il ferait doublon avec le même ingrédient recalculé.
  const calcules = new Set(aggregated.map((i) => shoppingKey(i.name, i.unit)));
  const reste = (i: (typeof previous)[number]) => i.recipeId === null && i.unit !== null && calcules.has(shoppingKey(i.name, i.unit));
  const manualItems = previous.filter((i) => i.recipeId === null && !reste(i));

  await prisma.$transaction([
    prisma.shoppingListItem.deleteMany({
      where: { shoppingListId: listId, OR: [{ recipeId: { not: null } }, { id: { in: previous.filter(reste).map((i) => i.id) } }] },
    }),
    prisma.shoppingListItem.createMany({
      data: aggregated.map((ing, idx) => ({
        shoppingListId: listId,
        name: ing.name,
        quantityG: ing.quantityG && ing.quantityG > 0 ? ing.quantityG : null,
        unit: ing.unit,
        recipeId: ing.recipeId,
        checked: checkedKeys.has(shoppingKey(ing.name, ing.unit)),
        position: idx,
      })),
    }),
    // Les articles ajoutés à la main restent après les articles générés
    ...manualItems.map((item, idx) =>
      prisma.shoppingListItem.update({
        where: { id: item.id },
        data: { position: aggregated.length + idx },
      }),
    ),
  ]);
}

/** Avant de supprimer des recettes : retire leurs ingrédients des listes de courses où elles sont. Rend ces listes. */
export async function retirerDesListes(recipeIds: readonly number[]): Promise<number[]> {
  const ids = [...recipeIds];
  const listes = await prisma.shoppingList.findMany({
    where: { OR: [{ recipes: { some: { recipeId: { in: ids } } } }, { items: { some: { recipeId: { in: ids } } } }] },
    select: { id: true },
  });
  for (const l of listes) await regenererListe(l.id, ids);
  return listes.map((l) => l.id);
}
