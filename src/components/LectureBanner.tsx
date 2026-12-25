import Link from "next/link";
import { Lock } from "lucide-react";
import type { Droits } from "@/lib/droits";
import { PAGE_OFFRE } from "@/lib/modules";

/** Site en lecture seule (essai fini, ou réglé dans le panel) : dit pourquoi les boutons ont disparu. */
export function LectureBanner({ lecture }: { lecture: NonNullable<Droits["lecture"]> }) {
  return (
    <div className="demo-banner lecture-banner" role="status">
      <Lock size={16} />
      <span>
        <b>{lecture === "essai" ? "L'essai est terminé" : "Lecture seule"}</b> : tout se lit et s&apos;exporte, plus rien ne se modifie.{" "}
        <Link href={PAGE_OFFRE} className="pf-underline">
          Mon offre
        </Link>
      </span>
    </div>
  );
}
