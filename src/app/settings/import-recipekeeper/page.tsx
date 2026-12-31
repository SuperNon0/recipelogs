import { ChevronLeft } from "lucide-react";
import { RecipeKeeperImport } from "@/components/RecipeKeeperImport";
import { requirePage } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export default async function ImportRecipeKeeperPage() {
  await requirePage("import.run");
  return (
    <div className="set-page">
      <a href="/parametres" className="crumb">
        <ChevronLeft size={14} /> Paramètres
      </a>
      <div className="page-head">
        <h1>Import Recipe Keeper</h1>
        <p className="sub">
          Récupère tes recettes depuis l&apos;application Recipe Keeper. Les recettes déjà présentes
          (même nom) sont ignorées.
        </p>
      </div>
      <RecipeKeeperImport />
    </div>
  );
}
