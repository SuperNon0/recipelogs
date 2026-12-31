import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/guard";
import { loadSoldProducts } from "@/lib/soldProducts";
import { SoldProducts } from "@/components/SoldProducts";

export const dynamic = "force-dynamic";

/** Produits vendus : la marge de chaque recette cochée « Produit vendu ». */
export default async function SoldProductsPage() {
  await requirePage("costs.view");
  const data = await loadSoldProducts();
  return (
    <div className="set-page">
      <a href="/parametres" className="crumb">
        <ChevronLeft size={14} /> Paramètres
      </a>
      <SoldProducts {...data} />
    </div>
  );
}
