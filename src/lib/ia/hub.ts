import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { photosEnPdf } from "@/lib/photosPdf";
import { texteDuPdf, type PagePdf } from "@/lib/pdfTexte";
import type { Fichier, ResultatIA } from "./appel";
import { signalerErreur } from "@/lib/hub/erreurs";
import { SCHEMA_DOCUMENT, consigne, nettoyerDocument, type ContexteLecture, type DocumentLu, type TypeLecture } from "./document";

/**
 * Lecture par l'IA du hub (kit.ia) : la clé est dans le hub, qui compte la dépense ; RecipeLog n'en a aucune.
 * La demande part à la façade (hub/serveur.ts), sur une adresse que seul ce serveur connaît.
 *
 * Le hub accepte de petites demandes : 5 photos de 3,5 Mo, pas de PDF, une réponse courte. Donc :
 * - un PDF « numérique » part en texte (exact, et bien moins cher qu'une image) ;
 * - un PDF scanné ou des photos partent en images, 2 pages à la fois ;
 * - un document long est lu en plusieurs morceaux, puis réuni ; trop long, on propose Claude ;
 * - une réponse coupée (« incomplete ») : le morceau est recoupé en deux et relu.
 */

export type DemandeIA = { consigne: string; texte?: string; images?: string[]; schema?: unknown; usage?: string };
export type ReponseIA = { ok: boolean; donnees?: unknown; raison?: string; message?: string };
export type Demander = (d: DemandeIA) => Promise<ReponseIA>;

export type Morceau = { texte: string; images?: undefined } | { images: Buffer[]; texte?: undefined };

const MAX_IMAGE = 3.4 * 1024 * 1024;
const IMAGES_PAR_DEMANDE = 2;
const LIGNES_PAR_DEMANDE = 60;
const MAX_DEMANDES = 6;
/** Avec les morceaux recoupés : au-delà, on arrête de payer. */
const MAX_ESSAIS = 14;
const MAX_PAGES_IMAGES = 10;

const TROP_LONG = "Ce document est trop long pour l'IA du hub. Choisis « Garder pour Claude » : Claude le lira en entier avec le connecteur RecipeLog.";
class Refus extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const demanderFacade: Demander = async (d) => {
  const url = process.env.RECIPELOG_FACADE_URL;
  if (!url) return { ok: false, raison: "injoignable", message: "L'IA du hub n'est pas joignable." };
  const r = await fetch(`${url}/ia`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-recipelog-front": process.env.RECIPELOG_FRONT_CLE ?? "" },
    body: JSON.stringify(d),
    signal: AbortSignal.timeout(120_000),
  });
  return (await r.json()) as ReponseIA;
};

/** Texte d'un PDF coupé en morceaux d'une soixantaine de lignes, sans séparer une page quand elle tient. */
export function couperTexte(pages: PagePdf[], max = LIGNES_PAR_DEMANDE): string[] {
  const sortie: string[] = [];
  let bloc: string[] = [];
  const poser = () => {
    if (bloc.length) sortie.push(bloc.join("\n"));
    bloc = [];
  };
  for (const p of pages) {
    const lignes = p.texte.split("\n").filter((l) => l.trim());
    if (bloc.length && bloc.length + lignes.length > max) poser();
    for (let i = 0; i < lignes.length; i += max) {
      if (bloc.length + Math.min(max, lignes.length - i) > max) poser();
      bloc.push(...lignes.slice(i, i + max));
    }
  }
  poser();
  return sortie;
}

/** Les morceaux lus, réunis en un seul document : l'en-tête vient du premier qui le donne, le total du dernier. */
export function reunir(docs: DocumentLu[]): DocumentLu {
  const premier = <K extends "fournisseur" | "date" | "numero">(k: K) => docs.map((d) => d[k]).find((v) => v != null) ?? null;
  const total = docs.map((d) => d.total).filter((v) => v != null).at(-1) ?? null;
  return {
    ...docs[0],
    fournisseur: premier("fournisseur") as DocumentLu["fournisseur"],
    date: premier("date") as DocumentLu["date"],
    numero: premier("numero") as DocumentLu["numero"],
    total,
    remarque: [...new Set(docs.map((d) => d.remarque).filter(Boolean))].join(" ") || null,
    lignes: docs.flatMap((d) => d.lignes),
  };
}

/** Pages d'un PDF en photos JPEG (pdftoppm, paquet poppler-utils), assez grandes pour lire les petits caractères. */
export async function pagesEnImages(pdf: Buffer): Promise<Buffer[]> {
  const dossier = await mkdtemp(join(tmpdir(), "rl-ia-"));
  try {
    await writeFile(join(dossier, "doc.pdf"), pdf, { mode: 0o600 });
    // Une page de plus que la limite : on sait ainsi que le document est trop long.
    await promisify(execFile)("pdftoppm", ["-jpeg", "-jpegopt", "quality=82", "-scale-to", "2200", "-l", String(MAX_PAGES_IMAGES + 1), join(dossier, "doc.pdf"), join(dossier, "p")], { timeout: 90_000 });
    const noms = (await readdir(dossier)).filter((n) => n.endsWith(".jpg")).sort();
    return await Promise.all(noms.map((n) => readFile(join(dossier, n))));
  } catch (e) {
    console.error("IA : pages du PDF illisibles :", e instanceof Error ? e.message : e);
    await signalerErreur(e, "IA : pages du PDF illisibles");
    throw new Refus("format", "Ce PDF n'a pas pu être ouvert. Envoie plutôt une photo de chaque page.");
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
}

export async function decouper(f: Fichier): Promise<Morceau[]> {
  let images: Buffer[];
  if (f.mime === "application/pdf") {
    const lu = await texteDuPdf(f.data).catch(() => null);
    // Toutes les pages ont du vrai texte : pas besoin d'images.
    if (lu && lu.pages > 0 && lu.lues.length === lu.pages && lu.lues.every((p) => p.texte.length > 80)) {
      const textes = couperTexte(lu.lues);
      if (textes.length > MAX_DEMANDES) throw new Refus("trop_long", TROP_LONG);
      return textes.map((texte) => ({ texte }));
    }
    images = await pagesEnImages(f.data);
  } else if (f.data.length <= MAX_IMAGE) {
    images = [f.data];
  } else if (f.mime === "image/jpeg" || f.mime === "image/png") {
    images = await pagesEnImages(await photosEnPdf([{ bytes: f.data, type: f.mime }]));
  } else {
    throw new Refus("format", "Cette photo est trop lourde pour l'IA (3,5 Mo au plus). Envoie-la en JPG.");
  }
  if (images.length > MAX_PAGES_IMAGES) throw new Refus("trop_long", TROP_LONG);
  if (!images.length || images.some((i) => i.length > MAX_IMAGE)) throw new Refus("format", "Ce document est trop lourd pour l'IA. Envoie des photos plus légères.");
  const sortie: Morceau[] = [];
  for (let i = 0; i < images.length; i += IMAGES_PAR_DEMANDE) sortie.push({ images: images.slice(i, i + IMAGES_PAR_DEMANDE) });
  return sortie;
}

/** Un morceau en deux (l'ordre est gardé), ou null s'il ne se coupe plus : une seule photo, ou trop peu de lignes. */
export function couperEnDeux(m: Morceau): [Morceau, Morceau] | null {
  if (m.images) {
    if (m.images.length < 2) return null;
    const moitie = Math.ceil(m.images.length / 2);
    return [{ images: m.images.slice(0, moitie) }, { images: m.images.slice(moitie) }];
  }
  const lignes = m.texte.split("\n");
  if (lignes.length < 8) return null;
  const moitie = Math.ceil(lignes.length / 2);
  return [{ texte: lignes.slice(0, moitie).join("\n") }, { texte: lignes.slice(moitie).join("\n") }];
}

const CODES: Record<string, string> = { incomplete: "trop_long", plafond: "quota_ia" };

export async function lireAvecHub(f: Fichier, type: TypeLecture, ctx: ContexteLecture, demander: Demander = demanderFacade): Promise<ResultatIA> {
  try {
    const reste = await decouper(f);
    let essais = 0;
    const base = consigne(type, ctx);
    const docs: DocumentLu[] = [];
    // L'un après l'autre : le hub limite les demandes en même temps, et on s'arrête de payer à la première erreur.
    while (reste.length) {
      const m = reste.shift()!;
      const total = docs.length + 1 + reste.length;
      const partie = total > 1 ? `\nLe document est coupé en ${total} parties, voici la partie ${docs.length + 1} : recopie seulement les lignes de cette partie. Laisse à null ce qui n'y est pas écrit.` : "";
      const r = await demander({
        consigne: base + partie,
        texte: m.texte,
        images: m.images?.map((b) => b.toString("base64")),
        schema: SCHEMA_DOCUMENT,
        usage: type === "facture" ? "lire une facture" : "lire une mercuriale",
      });
      essais++;
      if (!r.ok) {
        const deux = r.raison === "incomplete" && essais + reste.length + 2 <= MAX_ESSAIS ? couperEnDeux(m) : null;
        if (deux) {
          reste.unshift(...deux);
          continue;
        }
        const code = CODES[r.raison ?? ""] ?? r.raison ?? "ia_erreur";
        return { ok: false, code, message: code === "trop_long" ? TROP_LONG : `${r.message || "L'IA du hub n'a pas répondu."} Rien n'est perdu : tu peux aussi le garder pour Claude, ou le saisir à la main.` };
      }
      docs.push(nettoyerDocument(r.donnees));
    }
    return { ok: true, document: reunir(docs), modele: "IA du hub", secours: false };
  } catch (e) {
    if (e instanceof Refus) return { ok: false, code: e.code, message: e.message };
    console.error("IA du hub :", e instanceof Error ? e.message : e);
    await signalerErreur(e, "IA du hub");
    return { ok: false, code: "injoignable", message: "L'IA du hub ne répond pas pour l'instant. Réessaie dans quelques minutes, ou garde le document pour Claude." };
  }
}
