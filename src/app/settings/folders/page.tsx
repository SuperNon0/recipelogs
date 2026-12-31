import { ChevronLeft } from "lucide-react";
import { listAllFolders } from "@/lib/recipes";
import { FolderManager } from "@/components/FolderManager";
import { requirePage } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export default async function FoldersSettingsPage({ searchParams }: { searchParams: Promise<{ nouveau?: string }> }) {
  await requirePage("organize.edit");
  const folders = await listAllFolders();
  // Le « + » des dossiers, dans le menu de gauche, ouvre tout de suite la fenêtre.
  const nouveau = (await searchParams).nouveau === "1";

  return (
    <div className="set-page">
      <a href="/parametres" className="crumb">
        <ChevronLeft size={14} /> Paramètres
      </a>
      <FolderManager folders={folders} nouveau={nouveau} />
    </div>
  );
}
