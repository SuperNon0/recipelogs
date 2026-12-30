import { prisma } from "@/lib/prisma";

/**
 * Paramètres → Exporter mes données : les achats en tableau CSV, à ouvrir avec Excel ou Numbers.
 * Séparés par des points-virgules, virgule pour les décimales : c'est ce qu'attend un Excel français.
 */
export const TABLEAUX = {
  produits: "Produits et prix",
  factures: "Factures ligne par ligne",
} as const;
export type Tableau = keyof typeof TABLEAUX;
export const estTableau = (v: unknown): v is Tableau => typeof v === "string" && Object.hasOwn(TABLEAUX, v);

type Case = string | number | Date | { toString(): string } | null;

function ecrire(v: Case): string {
  if (v === null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10).split("-").reverse().join("/");
  if (typeof v !== "string") return String(v).replace(".", ",");
  // Un nom qui commence par « = » serait calculé par Excel : l'apostrophe le garde en texte.
  const texte = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\r\n]/.test(texte) ? `"${texte.replaceAll('"', '""')}"` : texte;
}

/** La marque du début (BOM) dit à Excel que les accents sont en UTF-8. */
export const enCsv = (lignes: Case[][]) => `\uFEFF${lignes.map((l) => l.map(ecrire).join(";")).join("\r\n")}\r\n`;

export async function tableauAchats(quoi: Tableau): Promise<string> {
  return enCsv(quoi === "produits" ? await produits() : await factures());
}

async function produits(): Promise<Case[][]> {
  const liste = await prisma.supplierProduct.findMany({
    orderBy: [{ supplier: { name: "asc" } }, { name: "asc" }],
    include: { supplier: { select: { name: true } }, base: { select: { name: true } } },
  });
  return [
    ["Fournisseur", "Produit", "Référence", "Article", "Famille", "Contenance d'un colis", "Unité", "Dernier prix par unité (€)", "Date du prix", "Ingrédient des recettes"],
    ...liste.map((p) => [p.supplier.name, p.name, p.reference, p.article, p.family, p.packSize, p.priceUnit, p.price, p.priceDate, p.base?.name ?? null]),
  ];
}

async function factures(): Promise<Case[][]> {
  const lignes = await prisma.purchaseOrderLine.findMany({
    orderBy: [{ order: { date: "desc" } }, { orderId: "desc" }, { id: "asc" }],
    include: { order: { include: { supplier: { select: { name: true } } } }, product: { select: { name: true, reference: true } } },
  });
  return [
    ["Date", "Fournisseur", "Numéro", "Origine", "Produit", "Référence", "Quantité", "Contenance d'un colis", "Unité", "Prix d'un colis (€)", "Prix par unité (€)", "Total de la ligne (€)", "Total de la facture (€)", "Note"],
    ...lignes.map(({ order: f, product, ...l }) => [
      f.date,
      f.supplier.name,
      f.number,
      f.manual ? "Prix saisi à la main" : "Facture",
      product.name,
      product.reference,
      l.quantity,
      l.packSize,
      l.priceUnit,
      l.packPrice,
      l.unitPrice,
      l.lineTotal,
      f.total,
      f.note,
    ]),
  ];
}
