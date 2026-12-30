import { ChevronLeft } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { CategoryManager } from "@/components/CategoryManager";
import { requirePage } from "@/lib/auth/guard";
import { visibleRecipeWhere } from "@/lib/auth/visibility";

export const dynamic = "force-dynamic";

export default async function CategoriesSettingsPage() {
  await requirePage("organize.edit");
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { recipes: { where: { recipe: await visibleRecipeWhere() } } } } },
  });

  return (
    <div className="set-page">
      <a href="/parametres" className="crumb">
        <ChevronLeft size={14} /> Paramètres
      </a>
      <CategoryManager
        categories={categories.map((c) => ({ id: c.id, name: c.name, color: c.color, count: c._count.recipes }))}
      />
    </div>
  );
}
