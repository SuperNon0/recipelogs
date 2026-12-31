import { apiDenied } from "@/lib/auth/guard";
import { modulesCoupes } from "@/lib/droits";
import { loadNavCounts } from "@/lib/navCounts";
import { liensDossiers, RACCOURCIS_RECHERCHE, styleCouleursDossiers } from "@/lib/hub/barre";

export const dynamic = "force-dynamic";

/**
 * Pour la page Paramètres, dessinée par le hub (hub/serveur.ts) et non par Next.js : les dossiers du menu de gauche avec
 * leur couleur, les nombres des menus et les raccourcis de la recherche. Les pages de RecipeLog les ont déjà (layout.tsx).
 */
export async function GET() {
  const denied = await apiDenied("read");
  if (denied) return denied;
  const off = await modulesCoupes();
  if (off.has("recettes")) return Response.json({ dossiers: null, css: "", menus: {}, raccourcis: RACCOURCIS_RECHERCHE });
  const n = await loadNavCounts();
  return Response.json(
    { dossiers: liensDossiers(n), css: styleCouleursDossiers(n.folders), menus: n.menus, raccourcis: RACCOURCIS_RECHERCHE },
    { headers: { "Cache-Control": "no-store" } },
  );
}
