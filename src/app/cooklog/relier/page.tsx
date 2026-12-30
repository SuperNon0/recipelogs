import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/guard";
import { liaisonOuverte } from "@/lib/cooklog/ordres";
import { RelierRobot } from "@/components/cooklog/RelierRobot";

export const dynamic = "force-dynamic";

/** Ouverte en scannant le QR code affiché par le robot (contrat §2). */
export default async function RelierPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  await requirePage("cooklog.manage", "cooklog");
  const code = String((await searchParams).code ?? "").trim().toUpperCase().slice(0, 12);
  const l = /^[A-Z0-9]{8}$/.test(code) ? await liaisonOuverte(code) : null;
  return (
    <div className="set-page">
      <Link href="/settings/cooklog" className="crumb">
        <ChevronLeft size={14} /> CookLog
      </Link>
      <div className="page-head">
        <h1>Relier un robot</h1>
        <p className="sub">Le robot affiche ce code : RecipeLog lui donnera sa clé</p>
      </div>
      <RelierRobot
        code={code}
        liaison={l ? { nom: l.name, modele: l.model, version: l.appVersion, expire: l.expiresAt.toISOString() } : null}
      />
    </div>
  );
}
