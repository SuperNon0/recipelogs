import { parseMold } from "@/lib/mold";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { RecipeForm } from "@/components/RecipeForm";
import { updateRecipe } from "@/app/actions/recipes";
import { getRecipeDetail, listAllCategories, listAllFolders } from "@/lib/recipes";
import { listPieceWeights } from "@/lib/ingredientInfo";
import { requirePage } from "@/lib/auth/guard";
import { requireVisibleRecipe } from "@/lib/auth/visibility";
import { dossierCooklog } from "@/lib/cooklog/dossier";
import { blocsDeLaRecette } from "@/lib/cooklog/donnees";
import { raccourcisPerso } from "@/lib/cooklog/raccourcis";

export const dynamic = "force-dynamic";

export default async function EditRecipePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePage("recipes.edit");
  const { id } = await params;
  const recipeId = Number(id);
  await requireVisibleRecipe(recipeId);
  if (!Number.isFinite(recipeId)) notFound();

  const [recipe, categories, folders, pieceWeights, cooklogFolder] = await Promise.all([
    getRecipeDetail(recipeId),
    listAllCategories(),
    listAllFolders(),
    listPieceWeights(),
    dossierCooklog(),
  ]);
  if (!recipe) notFound();

  const action = async (formData: FormData) => {
    "use server";
    return updateRecipe(recipeId, formData);
  };

  return (
    <div>
      <Link href={`/recipes/${recipeId}`} className="crumb">
        <ChevronLeft size={14} /> {recipe.name}
      </Link>
      <div className="page-head">
        <h1>Modifier la recette</h1>
      </div>
      <RecipeForm
        action={action}
        submitLabel="Enregistrer"
        categories={categories}
        folders={folders}
        pieceWeights={pieceWeights}
        cooklog={cooklogFolder != null ? { folderId: cooklogFolder, blocs: recipe.cooklog || recipe.folderId === cooklogFolder ? await blocsDeLaRecette(recipe.id) : null, raccourcis: await raccourcisPerso() } : undefined}
        initial={{
          id: recipe.id,
          name: recipe.name,
          source: recipe.source,
          notesTips: recipe.notesTips,
          favorite: recipe.favorite,
          rating: recipe.rating,
          steps: recipe.stepsBlock?.content ?? "",
          tags: recipe.tags.map((t) => t.name),
          categoryIds: recipe.categories.map((c) => c.categoryId),
          folderId: recipe.folderId,
          yieldCount: recipe.yieldCount,
          yieldLabel: recipe.yieldLabel,
          sold: recipe.sold,
          mold: parseMold(recipe.mold),
          ingredients: recipe.ingredients.map((i) => ({
            name: i.name ?? i.ingredientBase?.name ?? "",
            quantityG: Number(i.quantityG),
            quantityGMax: i.quantityGMax != null ? Number(i.quantityGMax) : null,
            unit: i.unit ?? "g",
          })),
          subRecipes: recipe.parentLinks.map((l) => ({
            label: l.label,
            childName: l.child.name,
            calcMode: l.calcMode,
            calcValue: Number(l.calcValue),
          })),
        }}
      />
    </div>
  );
}
