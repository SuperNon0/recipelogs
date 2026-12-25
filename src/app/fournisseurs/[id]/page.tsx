import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/guard";
import { prisma } from "@/lib/prisma";
import { loadSupplier } from "@/lib/purchaseOrders";
import { SupplierDetail } from "@/components/suppliers/SupplierDetail";
import { listPendingInvoices } from "@/lib/pendingInvoices";
import { viewerCan } from "@/lib/auth/viewer";
import { modesAnalyse } from "@/lib/ia/analyse";
import { moduleActif } from "@/lib/droits";

export const dynamic = "force-dynamic";

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requirePage("costs.view");
  const { id } = await params;
  const peutModifier = viewerCan(viewer, "costs.edit");
  const [supplier, bases, aTraiter, modes, factures] = await Promise.all([
    loadSupplier(Number(id) || 0),
    moduleActif("cout").then((oui) => (oui ? prisma.ingredientBase.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : null)),
    peutModifier ? listPendingInvoices({ kind: "mercuriale", supplierId: Number(id) || -1 }) : Promise.resolve([]),
    modesAnalyse(),
    moduleActif("factures"),
  ]);
  if (!supplier) notFound();
  return (
    <div className="set-page">
      <Link href="/fournisseurs" className="crumb">
        <ChevronLeft size={14} /> Comparer les prix
      </Link>
      <SupplierDetail
        supplier={factures ? supplier : { ...supplier, orders: [] }}
        bases={bases}
        aTraiter={aTraiter}
        modes={modes}
      />
    </div>
  );
}
