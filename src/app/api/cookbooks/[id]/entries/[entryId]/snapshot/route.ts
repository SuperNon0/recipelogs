import { snapshotMassInfo, type MassSnapshot } from "@/lib/snapshotMass";
import { ingMass } from "@/lib/massAdjust";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { apiDenied } from "@/lib/auth/guard";
import { requireVisibleCookbook } from "@/lib/auth/visibility";

/**
 * Renvoie les données de snapshot d'une entrée de cahier figée
 * (ingrédients + masse totale), pour alimenter le modal « Modifier la masse ».
 */
export async function GET(
  _req: Request,
  {
    params,
  }: { params: Promise<{ id: string; entryId: string }> },
) {
  const denied = await apiDenied("read", "cahiers");
  if (denied) return denied;
  const { id, entryId } = await params;
  const cookbookId = Number(id);
  await requireVisibleCookbook(cookbookId);
  const eid = Number(entryId);
  if (isNaN(cookbookId) || isNaN(eid)) {
    return new NextResponse("Bad request", { status: 400 });
  }

  const entry = await prisma.cookbookRecipe.findFirst({
    where: { id: eid, cookbookId },
    select: { linkMode: true, snapshotData: true },
  });
  if (!entry) return new NextResponse("Not found", { status: 404 });
  if (entry.linkMode !== "snapshot" || !entry.snapshotData) {
    return new NextResponse("Not snapshot", { status: 409 });
  }

  const snap = entry.snapshotData as unknown as MassSnapshot;
  return NextResponse.json({
    ingredients: (snap.ingredients ?? []).map((i) => ({ name: i.name, quantityG: ingMass(i.quantityG, i.unit ?? "g", i.pieceG) })),
    ...snapshotMassInfo(snap),
  });
}
