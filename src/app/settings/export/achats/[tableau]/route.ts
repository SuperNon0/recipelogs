import { apiDenied } from "@/lib/auth/guard";
import { getViewer, roleCan } from "@/lib/auth/viewer";
import { estTableau, tableauAchats } from "@/lib/achatsExport";

/**
 * Les achats en tableau. Aucun module ici, exprès (comme l'export des recettes) : quelle que soit
 * sa formule, et même en lecture seule, le client peut toujours sortir ce qu'il a saisi.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ tableau: string }> }) {
  const denied = await apiDenied("read");
  if (denied) return denied;
  if (!roleCan(await getViewer(), "costs.view")) return Response.json({ error: "Ton rôle n'a pas la permission « Voir les prix et les coûts »." }, { status: 403 });
  const { tableau } = await params;
  if (!estTableau(tableau)) return new Response("Introuvable", { status: 404 });
  return new Response(await tableauAchats(tableau), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${tableau}-recipelog-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
