import { PDFDocument } from "pdf-lib";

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
