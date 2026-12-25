import { SiModule } from "@/components/auth/Permissions";
import Link from "next/link";
import { Receipt, ShoppingCart, Store, Users } from "lucide-react";
import { requirePage } from "@/lib/auth/guard";
import { loadAllProducts } from "@/lib/purchaseOrders";
import { prisma } from "@/lib/prisma";
import { moduleActif } from "@/lib/droits";
import { EmptyState } from "@/components/EmptyState";
import { PriceComparison } from "@/components/suppliers/PriceComparison";
import { Help } from "@/components/ui/Help";

export const dynamic = "force-dynamic";

export default async function SuppliersPage() {
  await requirePage("costs.view");
  const [{ suppliers, products }, bases] = await Promise.all([
    loadAllProducts(),
    // Pour relier un produit à un ingrédient des recettes : seulement avec « Coût de revient ».
    moduleActif("cout").then((oui) => (oui ? prisma.ingredientBase.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : null)),
  ]);

  return (
    <div className="sup-page">
      <div className="page-head">
        <h1>Comparer les prix</h1>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <SiModule module="commandes">
            <Link href="/fournisseurs/commandes" className="fl-btn fl-btn-primary">
              <ShoppingCart size={15} /> Commandes
            </Link>
          </SiModule>
          <Link href="/fournisseurs/liste" className="fl-btn fl-btn-secondary">
            <Users size={15} /> Mes fournisseurs
          </Link>
          <SiModule module="factures">
            <Link href="/factures" className="fl-btn fl-btn-secondary">
              <Receipt size={15} /> Factures
            </Link>
          </SiModule>
        </span>
        <p className="sub">
          Prix payés à la dernière facture, ramenés au kg, au litre ou à la pièce. Coche jusqu&apos;à 3 fournisseurs.
          <Help title="D'où viennent ces prix ?" example="Envoie la photo d'une facture Metro à Claude : « enregistre cette facture dans RecipeLog ».">
            Chaque facture envoyée à Claude (connecteur RecipeLog) est enregistrée avec sa date : tous les produits
            achetés et leur prix. Rien n&apos;est jamais écrasé : touche un
            prix pour voir tout son historique et la facture d&apos;où il vient. Pour tout faire à la main (créer, renommer,
            supprimer un fournisseur, ajouter ou corriger un prix), touche « Mes fournisseurs ».
          </Help>
        </p>
      </div>
      {products.length === 0 ? (
        <EmptyState
          icon={Store}
          title="Aucun prix pour l'instant"
          ctaHref="/fournisseurs/liste"
          ctaLabel="Mes fournisseurs"
          description="Envoie la photo ou le PDF d'une facture à Claude en lui demandant de l'enregistrer dans RecipeLog : les fournisseurs, les produits et leurs prix arrivent ici tout seuls. Tu peux aussi les créer toi-même dans « Mes fournisseurs »."
        />
      ) : (
        <PriceComparison suppliers={suppliers} products={products} bases={bases} />
      )}
    </div>
  );
}
