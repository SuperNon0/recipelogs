import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Download, FileSpreadsheet } from "lucide-react";
import { TABLEAUX, type Tableau } from "@/lib/achatsExport";
import { moduleActif } from "@/lib/droits";
import { prisma } from "@/lib/prisma";
import { requirePage } from "@/lib/auth/guard";
import { roleCan } from "@/lib/auth/viewer";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { RecipeExport } from "@/components/RecipeExport";
import { Help } from "@/components/ui/Help";

export const dynamic = "force-dynamic";

export default async function ExportPage() {
  // Ouvert quelle que soit la formule, même en lecture seule : on peut toujours sortir ses données.
  const viewer = await requirePage("read");
  const sesRecettes = roleCan(viewer, "import.run");
  const sesAchats = roleCan(viewer, "costs.view") && (await prisma.supplier.count()) > 0;
  if (!sesRecettes && !sesAchats) redirect("/acces?besoin=import.run");
  const recettes = sesRecettes
    ? await prisma.recipe.findMany({
        where: await visibleRecipeWhere(),
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          folder: { select: { name: true, color: true } },
          categories: { select: { category: { select: { name: true } } } },
          _count: { select: { parentLinks: true } },
        },
      })
    : [];
  // Sans le module Recettes et sans aucune recette, inutile d'en parler.
  const parlerRecettes = sesRecettes && (recettes.length > 0 || !sesAchats || (await moduleActif("recettes")));
  return (
    <div className="set-page">
      <Link href="/settings" className="crumb">
        <ChevronLeft size={14} /> Réglages
      </Link>
      <div className="page-head">
        <h1>{sesAchats ? "Exporter mes données" : "Exporter des recettes"}</h1>
        <p className="sub">Tes données sont à toi : tu peux les sortir quand tu veux, quelle que soit ton offre</p>
      </div>

      {sesAchats && (
        <>
          <div className="sect-title">
            <h2>
              Achats
              <Help title="Exporter les achats" example="Ouvre « Factures ligne par ligne » dans Excel et trie par fournisseur pour voir ce que tu as payé chez chacun.">
                Deux tableaux à ouvrir avec Excel, Numbers ou Google Sheets. « Produits et prix » : tous tes produits avec leur fournisseur et leur dernier
                prix. « Factures ligne par ligne » : tout l&apos;historique des prix payés. Les photos et les PDF des factures s&apos;ouvrent depuis chaque facture.
              </Help>
            </h2>
          </div>
          <div className="fl-list">
            {(Object.keys(TABLEAUX) as Tableau[]).map((t) => (
              // Simple lien (pas next/link) : c'est un fichier à télécharger.
              <a key={t} href={`/settings/export/achats/${t}`} className="fl-row" download>
                <span className="ic">
                  <FileSpreadsheet size={17} />
                </span>
                <span className="set-tx">
                  <b>
                    <span>{TABLEAUX[t]}</span>
                  </b>
                  <small>Tableau CSV</small>
                </span>
                <Download size={16} className="set-chev" />
              </a>
            ))}
          </div>
        </>
      )}

      {parlerRecettes && (
        <>
          <div className="sect-title">
            <h2>
              Recettes
              <Help
                title="Exporter des recettes"
                example="Coche « Tarte au citron », télécharge le fichier, puis dans l'autre RecipeLog : Réglages → Import JSON → choisis ce fichier → Importer."
              >
                Coche les recettes à copier, puis télécharge le fichier. Dans l&apos;autre RecipeLog, ouvre
                Réglages → Import JSON et choisis ce fichier : les recettes y sont recréées avec leurs
                ingrédients, étapes, notes, rendement, moule, prix de vente, dossier et catégories (créés
                s&apos;ils n&apos;existent pas là-bas). Une recette qui existe déjà là-bas sous le même nom
                est laissée telle quelle. Rien n&apos;est retiré d&apos;ici.
              </Help>
            </h2>
          </div>
          <RecipeExport
            recettes={recettes.map((r) => ({
              id: r.id,
              name: r.name,
              folder: r.folder,
              categories: r.categories.map((c) => c.category.name),
              sous: r._count.parentLinks,
            }))}
          />
        </>
      )}
    </div>
  );
}
