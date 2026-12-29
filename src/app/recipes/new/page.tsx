import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { RecipeForm } from "@/components/RecipeForm";
import { createRecipe } from "@/app/actions/recipes";
import { listAllCategories, listAllFolders } from "@/lib/recipes";
import { listPieceWeights } from "@/lib/ingredientInfo";
import { requirePage } from "@/lib/auth/guard";
import { placesRecettes } from "@/lib/limites";
import { dossierCooklog } from "@/lib/cooklog/dossier";
import { raccourcisPerso } from "@/lib/cooklog/raccourcis";
import { ImporterLien } from "@/components/cooklog/ImporterLien";
import { ChercherMC } from "@/components/cooklog/ChercherMC";

export const dynamic = "force-dynamic";

export default async function NewRecipePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage("recipes.edit");
  const sp = await searchParams;
  const preselectFolderId =
    typeof sp.folder === "string" && /^\d+$/.test(sp.folder)
      ? Number(sp.folder)
      : undefined;

  const [categories, folders, pieceWeights, places, cooklogFolder] = await Promise.all([
    listAllCategories(),
    listAllFolders(),
    listPieceWeights(),
    placesRecettes(),
    dossierCooklog(),
  ]);
  const pourRobot = cooklogFolder != null && preselectFolderId === cooklogFolder;

  return (
    <div>
      <Link href="/recipes" className="crumb">
        <ChevronLeft size={14} /> Recettes
      </Link>
      <div className="page-head">
        <h1>{pourRobot ? "Nouvelle recette CookLog" : "Nouvelle recette"}</h1>
        <p className="sub">Le nom et au moins un ingrédient suffisent : tu pourras compléter plus tard.</p>
      </div>
      {places === 0 ? (
        <p className="set-note">
          Ton offre ne permet pas de recettes en plus : supprime une recette pour en ajouter une autre, ou demande à RecipeLog
          d&apos;agrandir ton offre.
        </p>
      ) : (
      <>
      {pourRobot && <><ImporterLien /><ChercherMC /></>}
      <RecipeForm
        categories={categories}
        folders={folders}
        pieceWeights={pieceWeights}
        action={createRecipe}
        submitLabel="Créer la recette"
        cooklog={cooklogFolder != null ? { folderId: cooklogFolder, blocs: null, raccourcis: await raccourcisPerso() } : undefined}
        initial={preselectFolderId ? { folderId: preselectFolderId } : undefined}
      />
      </>
      )}
    </div>
  );
}
