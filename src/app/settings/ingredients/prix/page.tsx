import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { listIngredientPrices } from "@/lib/recipes";
import { IngredientPriceList } from "@/components/IngredientPriceList";
import { requirePage } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

/** `?q=Beurre` : ouverte depuis le coût d'une recette, sur l'ingrédient sans prix. */
export default async function IngredientPricesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePage("costs.view");
  const { q } = await searchParams;
  const ingredients = await listIngredientPrices();
  return (
    <div className="set-page-wide">
      <Link href="/settings/ingredients" className="crumb">
        <ChevronLeft size={14} /> Ingrédients
      </Link>
      <IngredientPriceList ingredients={ingredients} recherche={typeof q === "string" ? q : ""} />
    </div>
  );
}
