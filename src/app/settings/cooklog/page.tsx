import Link from "next/link";
import { headers } from "next/headers";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/guard";
import { robotsCooklog } from "@/app/actions/cooklog";
import { raccourcisPerso } from "@/lib/cooklog/raccourcis";
import { ReglagesCooklog } from "@/components/cooklog/ReglagesCooklog";
import { dossierCooklog } from "@/lib/cooklog/dossier";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function CooklogSettingsPage() {
  await requirePage("cooklog.manage", "cooklog");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  const dossier = await dossierCooklog();
  const [robots, raccourcis, nbRecettes] = await Promise.all([
    robotsCooklog(),
    raccourcisPerso(),
    dossier ? prisma.recipe.count({ where: { folderId: dossier } }) : 0,
  ]);
  return (
    <div className="set-page">
      <Link href="/settings" className="crumb">
        <ChevronLeft size={14} /> Réglages
      </Link>
      <div className="page-head">
        <h1>CookLog</h1>
        <p className="sub">Le robot Monsieur Cuisine relié à RecipeLog</p>
      </div>
      <ReglagesCooklog adresse={`${proto}://${host}`} robots={robots} raccourcis={raccourcis} dossier={dossier} nbRecettes={nbRecettes} />
    </div>
  );
}
