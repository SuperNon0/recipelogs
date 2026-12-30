import { prisma } from "@/lib/prisma";
import { moduleActif } from "@/lib/droits";

/**
 * Le dossier « CookLog » : créé tout seul la première fois que le module est allumé, retrouvé
 * ensuite par son numéro (réglage « cooklog.dossier »), même renommé. Tant que le module est
 * allumé, il ne peut pas être supprimé (actions/settings.ts).
 */
const CLE = "cooklog.dossier";
let connu: number | null = null;

export async function dossierCooklog(): Promise<number | null> {
  if (!(await moduleActif("cooklog"))) return null;
  if (connu != null) {
    // Vérification bon marché : le dossier a pu disparaître (restauration d'une sauvegarde…).
    if (await prisma.folder.count({ where: { id: connu } })) return connu;
    connu = null;
  }
  const row = await prisma.setting.findUnique({ where: { key: CLE } });
  const id = typeof row?.value === "number" ? row.value : null;
  if (id != null && (await prisma.folder.count({ where: { id } }))) return (connu = id);
  // Pas encore de dossier : on reprend un dossier « CookLog » déjà là, sinon on le crée.
  const f =
    (await prisma.folder.findFirst({ where: { name: { equals: "CookLog", mode: "insensitive" } } })) ??
    (await prisma.folder.create({ data: { name: "CookLog", color: "#0f766e" } }).catch(() => prisma.folder.findFirst({ where: { name: "CookLog" } })));
  if (!f) return null;
  await prisma.setting.upsert({ where: { key: CLE }, update: { value: f.id }, create: { key: CLE, value: f.id } });
  return (connu = f.id);
}

/** Vrai si ce dossier est le dossier CookLog (module allumé). */
export async function estDossierCooklog(folderId: number | null | undefined): Promise<boolean> {
  if (folderId == null) return false;
  return (await dossierCooklog()) === folderId;
}
