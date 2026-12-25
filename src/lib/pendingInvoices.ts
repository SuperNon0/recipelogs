import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { PDFDocument } from "pdf-lib";
import { prisma } from "./prisma";
import { uploadFilePath } from "./uploads";
import { INVOICE_MAX_BYTES, INVOICE_MIME, removeInvoiceFile, saveInvoiceFile, sniffInvoiceExt } from "./invoiceFiles";
import { getQuotaIA } from "./auth/passerelle";
import { surPlateforme } from "./ia/reglages";
import { limites, modulesCoupes } from "./modules";
import { verifierPlace } from "./limites";

/**
 * Factures « à traiter » : prises en photo (ou choisies dans la galerie) avec
 * le bouton « Nouvelle facture », gardées sur le site en attendant d'être lues
 * par l'IA ou remplies par Claude (outils MCP). Une fois la facture
 * enregistrée, ses pages deviennent le fichier joint (un PDF si plusieurs
 * pages) et elle sort de la liste.
 */

/** Plafond absolu de pages par facture, quel que soit le réglage du panel. */
export const PAGES_MAX_ABSOLU = 20;
/** Mercuriale : 20 pages sauf réglage du panel (flèche de « Mercuriales »), 50 au plus. */
export const PAGES_MERCURIALE_DEFAUT = 20;
export const PAGES_MERCURIALE_MAX = 50;

export type LimitesFactures = {
  /** Nombre de factures à traiter gardées en même temps (0 = fonction coupée). */
  attente: number;
  /** Pages (photos) par facture. */
  pages: number;
  /** Pages par mercuriale (panel) ; absente = PAGES_MERCURIALE_DEFAUT. */
  mercuriale?: number;
};

function envInt(nom: string, defaut: number): number {
  const v = Number(process.env[nom]);
  return Number.isInteger(v) && v >= 0 ? v : defaut;
}

export function limitesParDefaut(): LimitesFactures {
  return {
    attente: envInt("RECIPELOG_FACTURES_ATTENTE_MAX", 30),
    pages: Math.min(PAGES_MAX_ABSOLU, Math.max(1, envInt("RECIPELOG_FACTURES_PAGES_MAX", 10))),
  };
}

/** Sur la plateforme, les limites viennent du panel (par la passerelle) ; sinon, du fichier .env. */
export async function limitesFactures(): Promise<LimitesFactures> {
  const defaut = limitesParDefaut();
  if (!surPlateforme()) return defaut;
  const [q, l] = await Promise.all([getQuotaIA(), limites()]);
  const mercuriale = l.mercurialePages ? Math.min(PAGES_MERCURIALE_MAX, l.mercurialePages) : undefined;
  if (!q.ok || !q.quota.factures) return { ...defaut, mercuriale };
  return { attente: q.quota.factures.attente, pages: Math.min(PAGES_MAX_ABSOLU, Math.max(1, q.quota.factures.pages)), mercuriale };
}

/** Ce qui attend : une facture, ou une mercuriale (liste de prix) d'un fournisseur. */
export type PendingKind = "facture" | "mercuriale";

/**
 * Les sortes de documents que l'offre comprend. Tout ce qui lit la file passe par ici (pages,
 * photos, IA, Claude) : un document d'un module coupé y reste, mais n'est plus visible.
 */
async function sortesOuvertes(): Promise<PendingKind[]> {
  const off = await modulesCoupes();
  return (["facture", "mercuriale"] as const).filter((k) => !off.has(k === "mercuriale" ? "mercuriales" : "factures"));
}

/** Un document de la file, s'il est d'une sorte comprise dans l'offre. */
async function enAttente(id: number) {
  return prisma.pendingInvoice.findFirst({ where: { id, kind: { in: await sortesOuvertes() } } });
}

export async function compterEnAttente(): Promise<number> {
  return prisma.pendingInvoice.count({ where: { kind: { in: await sortesOuvertes() } } });
}

/**
 * Une mercuriale fait souvent plus de pages qu'une facture (13 pages
 * ou plus) : elle peut toujours en avoir jusqu'au plafond absolu.
 */
export function pagesMax(kind: PendingKind, limites: LimitesFactures): number {
  return kind === "mercuriale" ? (limites.mercuriale ?? PAGES_MERCURIALE_DEFAUT) : limites.pages;
}

export type PendingInvoiceItem = {
  id: number;
  kind: PendingKind;
  /** Mercuriale : son fournisseur (null s'il a été supprimé). */
  supplierId: number | null;
  supplierName: string | null;
  pages: number;
  pdf: boolean;
  note: string | null;
  addedBy: string | null;
  lastError: string | null;
  createdAt: string;
};

type Ligne = { id: number; kind: string; supplierId: number | null; files: string[]; note: string | null; addedBy: string | null; lastError: string | null; createdAt: Date };

const versItem = (p: Ligne, noms: Map<number, string> = new Map()): PendingInvoiceItem => ({
  id: p.id,
  kind: p.kind === "mercuriale" ? "mercuriale" : "facture",
  supplierId: p.supplierId != null && noms.has(p.supplierId) ? p.supplierId : null,
  supplierName: p.supplierId != null ? (noms.get(p.supplierId) ?? null) : null,
  pages: p.files.length,
  pdf: p.files.length === 1 && extname(p.files[0]).toLowerCase() === ".pdf",
  note: p.note,
  addedBy: p.addedBy,
  lastError: p.lastError,
  createdAt: p.createdAt.toISOString(),
});

async function nomsFournisseurs(rows: Ligne[]): Promise<Map<number, string>> {
  const ids = [...new Set(rows.map((r) => r.supplierId).filter((x): x is number => x != null))];
  if (!ids.length) return new Map();
  const s = await prisma.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(s.map((x) => [x.id, x.name]));
}

/** Tout ce qui attend, ou seulement les factures, ou les mercuriales (d'un fournisseur). */
export async function listPendingInvoices(filtre: { kind?: PendingKind; supplierId?: number } = {}): Promise<PendingInvoiceItem[]> {
  const sortes = (await sortesOuvertes()).filter((k) => !filtre.kind || k === filtre.kind);
  const rows = await prisma.pendingInvoice.findMany({
    where: { kind: { in: sortes }, ...(filtre.supplierId ? { supplierId: filtre.supplierId } : {}) },
    orderBy: { createdAt: "asc" },
  });
  const noms = await nomsFournisseurs(rows);
  return rows.map((r) => versItem(r, noms));
}

export async function getPendingInvoice(id: number): Promise<PendingInvoiceItem | null> {
  const p = await enAttente(id);
  return p ? versItem(p, await nomsFournisseurs([p])) : null;
}

/** Vérifie les pages envoyées et rend leur extension (erreur en français sinon). */
export function verifierPages(pages: Buffer[], limites: LimitesFactures, kind: PendingKind = "facture"): string[] {
  const quoi = kind === "mercuriale" ? "mercuriale" : "facture";
  const max = pagesMax(kind, limites);
  if (pages.length === 0) throw new Error(`Ajoute au moins une photo de la ${quoi}.`);
  if (pages.length > max) throw new Error(`${max} page${max > 1 ? "s" : ""} au plus par ${quoi}.`);
  const exts = pages.map((b, i) => {
    if (b.length === 0) throw new Error(`La page ${i + 1} est vide.`);
    if (b.length > INVOICE_MAX_BYTES) throw new Error(`La page ${i + 1} est trop lourde (${Math.round(INVOICE_MAX_BYTES / 1024 / 1024)} Mo au plus).`);
    const ext = sniffInvoiceExt(b);
    if (!ext) throw new Error(`La page ${i + 1} n'est ni une photo (JPG, PNG, WebP) ni un PDF.`);
    return ext;
  });
  if (exts.length > 1 && exts.includes(".pdf")) throw new Error("Un PDF s'envoie seul : il contient déjà toutes ses pages.");
  if (exts.length > 1 && exts.includes(".webp")) throw new Error("Les photos WebP s'envoient une par une. Reprends la photo ou choisis un JPG.");
  return exts;
}

/** Garde les pages sur le site. Refuse si la liste « À traiter » est pleine. */
export async function createPendingInvoice(input: {
  pages: Buffer[];
  note?: string | null;
  addedBy?: string | null;
  kind?: PendingKind;
  supplierId?: number | null;
}): Promise<PendingInvoiceItem> {
  const kind: PendingKind = input.kind === "mercuriale" ? "mercuriale" : "facture";
  if (!(await sortesOuvertes()).includes(kind)) throw new Error(`Les ${kind}s ne sont pas activées sur ton site.`);
  const limites = await limitesFactures();
  if (limites.attente === 0) throw new Error("Les documents à traiter ne sont pas ouverts sur ton offre. Demande-les à RecipeLog.");
  let supplierId: number | null = null;
  if (kind === "mercuriale") {
    const s = input.supplierId ? await prisma.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true } }) : null;
    if (!s) throw new Error("Fournisseur introuvable.");
    supplierId = s.id;
  }
  const exts = verifierPages(input.pages, limites, kind);
  // Factures et mercuriales partagent la même place « À traiter ».
  const deja = await compterEnAttente();
  if (deja >= limites.attente) {
    throw new Error(
      `Tu as déjà ${deja} document${deja > 1 ? "s" : ""} à traiter (factures et mercuriales, ${limites.attente} au plus). Analyse ou supprime ceux qui attendent, puis réessaie.`,
    );
  }
  await verifierPlace(input.pages.reduce((t, b) => t + b.length, 0));
  const p = await prisma.pendingInvoice.create({
    data: { files: [], kind, supplierId, note: input.note?.trim().slice(0, 500) || null, addedBy: input.addedBy?.slice(0, 200) || null },
  });
  const files: string[] = [];
  try {
    const cle = randomBytes(4).toString("hex");
    for (let i = 0; i < input.pages.length; i++) {
      const rel = `factures/a-traiter/${p.id}-${cle}-${i + 1}${exts[i]}`;
      const abs = uploadFilePath(rel.split("/"));
      if (!abs) throw new Error("Chemin de fichier invalide.");
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, input.pages[i]);
      files.push(rel);
    }
    const fait = await prisma.pendingInvoice.update({ where: { id: p.id }, data: { files } });
    return versItem(fait, await nomsFournisseurs([fait]));
  } catch (e) {
    for (const f of files) await removeInvoiceFile(f);
    await prisma.pendingInvoice.delete({ where: { id: p.id } }).catch(() => {});
    throw e;
  }
}

export async function readPendingPage(id: number, page: number): Promise<{ bytes: Buffer; type: string } | null> {
  const p = await enAttente(id);
  const rel = p?.files[page - 1];
  if (!rel) return null;
  const abs = uploadFilePath(rel.split("/"));
  const type = INVOICE_MIME[extname(rel).toLowerCase()];
  if (!abs || !type) return null;
  try {
    return { bytes: await readFile(abs), type };
  } catch {
    return null;
  }
}

async function lirePages(id: number): Promise<{ bytes: Buffer; type: string }[]> {
  const p = await enAttente(id);
  if (!p) throw new Error("Cette facture à traiter n'existe plus.");
  const pages: { bytes: Buffer; type: string }[] = [];
  for (let i = 1; i <= p.files.length; i++) {
    const f = await readPendingPage(id, i);
    if (!f) throw new Error(`La page ${i} de cette facture est introuvable sur le site.`);
    pages.push(f);
  }
  if (!pages.length) throw new Error("Cette facture n'a aucune page.");
  return pages;
}

// Côté le plus long d'une page du PDF, en points (842 = hauteur d'un A4).
const COTE_PAGE = 842;

/** Assemble des photos JPG / PNG en un PDF (une photo par page, à sa taille). */
export async function photosEnPdf(pages: { bytes: Buffer; type: string }[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Facture");
  pdf.setProducer("RecipeLog");
  for (const p of pages) {
    // Copie : un petit Buffer de Node partage sa mémoire avec d'autres (pdf-lib lirait au mauvais endroit).
    const octets = new Uint8Array(p.bytes);
    const img = p.type === "image/png" ? await pdf.embedPng(octets) : await pdf.embedJpg(octets);
    const echelle = COTE_PAGE / Math.max(img.width, img.height);
    const w = img.width * echelle;
    const h = img.height * echelle;
    pdf.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return Buffer.from(await pdf.save());
}

/** Le document à lire ou à joindre : la page seule, ou un PDF qui réunit toutes les photos. */
export async function pendingDocument(id: number): Promise<{ data: Buffer; mime: string; nom: string; kind: PendingKind; supplierId: number | null }> {
  const pages = await lirePages(id);
  const p = await prisma.pendingInvoice.findUnique({ where: { id }, select: { kind: true, supplierId: true } });
  const kind: PendingKind = p?.kind === "mercuriale" ? "mercuriale" : "facture";
  const supplierId = p?.supplierId ?? null;
  if (pages.length === 1) {
    const ext = Object.entries(INVOICE_MIME).find(([, m]) => m === pages[0].type)?.[0] ?? ".jpg";
    return { data: pages[0].bytes, mime: pages[0].type, nom: `${kind}-${id}${ext}`, kind, supplierId };
  }
  return { data: await photosEnPdf(pages), mime: "application/pdf", nom: `${kind}-${id}.pdf`, kind, supplierId };
}

export async function setPendingError(id: number, message: string | null) {
  await prisma.pendingInvoice.update({ where: { id }, data: { lastError: message?.slice(0, 500) ?? null } }).catch(() => {});
}

export async function deletePendingInvoice(id: number): Promise<boolean> {
  const p = await enAttente(id);
  if (!p) return false;
  await prisma.pendingInvoice.delete({ where: { id } });
  for (const f of p.files) await removeInvoiceFile(f);
  return true;
}

/**
 * La facture vient d'être enregistrée : ses pages deviennent son fichier joint
 * (sans limite de poids : ce sont des pages déjà acceptées) et elle quitte la
 * liste « À traiter ». Rend false si le fichier n'a pas pu être joint (la
 * facture à traiter est alors gardée, pour ne rien perdre).
 */
export async function finishPendingInvoice(id: number, orderId: number): Promise<boolean> {
  try {
    const doc = await pendingDocument(id);
    const [order, attente] = await Promise.all([
      prisma.purchaseOrder.findUnique({ where: { id: orderId }, select: { filePath: true, note: true } }),
      prisma.pendingInvoice.findUnique({ where: { id }, select: { note: true } }),
    ]);
    if (!order) return false;
    // La remarque tapée en prenant la photo est reprise si la facture n'en a pas.
    if (!order.note && attente?.note) await prisma.purchaseOrder.update({ where: { id: orderId }, data: { note: attente.note } });
    const ext = doc.mime === "application/pdf" ? ".pdf" : (Object.entries(INVOICE_MIME).find(([, m]) => m === doc.mime)?.[0] ?? ".jpg");
    const rel = await saveInvoiceFile(orderId, doc.data, ext === ".jpeg" ? ".jpg" : ext);
    await prisma.purchaseOrder.update({ where: { id: orderId }, data: { filePath: rel } });
    if (order.filePath && order.filePath !== rel) await removeInvoiceFile(order.filePath);
    await deletePendingInvoice(id);
    return true;
  } catch (e) {
    console.error(`Factures à traiter : pages de ${id} non jointes à la facture ${orderId} :`, e instanceof Error ? e.message : e);
    return false;
  }
}
