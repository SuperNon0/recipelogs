import { requirePage } from "@/lib/auth/guard";
import { redirect } from "next/navigation";

/** Les réglages sont dans la page Paramètres commune (hub/serveur.ts). Garde les anciens liens et favoris. */
export default async function SettingsPage() {
  await requirePage("read");
  redirect("/parametres");
}
