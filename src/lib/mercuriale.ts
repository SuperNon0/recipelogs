/**
 * Import d'une mercuriale (liste de prix d'un fournisseur) en Excel ou CSV :
 * lecture du tableau, colonnes devinées d'après les titres, puis lignes de
 * prix à vérifier. Le PDF et les photos passent par la lecture IA. Sans base
 * de données ni fichier (utilisable côté client) ; lecture du fichier dans
 * mercurialeFichier.ts. Testé dans tests/mercuriale.test.ts.
 */
import type { PriceUnit } from "@/lib/cost";
import { nombre, type LigneLue } from "@/lib/ia/document";


// ─────────────────────────────────────────────
// Colonnes
// ─────────────────────────────────────────────

export const ROLES = ["produit", "reference", "prix", "prixColis", "contenance", "unite", "famille"] as const;
export type Role = (typeof ROLES)[number];
export type Colonnes = Partial<Record<Role, number>>;

export const NOMS_ROLES: Record<Role, string> = {
  produit: "Produit",
  reference: "Référence",
  prix: "Prix au kg / L / pièce",
  prixColis: "Prix du colis",
  contenance: "Contenance du colis",
  unite: "Unité",
  famille: "Famille",
};

const sansAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const MOTIFS: [Role, RegExp][] = [
  ["reference", /^(ref|reference|code|code article|ean|gencod|sku|art\.?)\b|\bref\b/],
  ["prixColis", /prix.*(colis|carton|uvc|lot|cond)|(colis|carton).*prix|prix.*unite de vente/],
  ["prix", /prix|tarif|p\.?\s?u\b|€|eur\b|ht\b/],
  ["contenance", /contenance|conditionnement|colisage|\bcdt\b|\bcond\b|poids|volume|\bpcb\b/],
  ["unite", /^unite|^unit|^u\b|udv|unite de prix/],
  ["famille", /famille|rayon|categorie|gamme/],
  ["produit", /designation|libelle|produit|article|description|^nom\b|denomination/],
];

/** Ligne des titres : la première qui contient un titre de produit ou de prix. */
export function ligneEntete(lignes: string[][]): number {
  for (let i = 0; i < Math.min(lignes.length, 30); i++) {
    const t = lignes[i].map(sansAccents);
    if (t.some((c) => /designation|libelle|produit|article|description/.test(c)) && t.some((c) => /prix|tarif|€/.test(c))) return i;
  }
  return 0;
}

export function devinerColonnes(entete: string[]): Colonnes {
  const res: Colonnes = {};
  const prises = new Set<number>();
  for (const [role, motif] of MOTIFS) {
    const i = entete.findIndex((c, j) => !prises.has(j) && motif.test(sansAccents(c)));
    if (i >= 0) {
      res[role] = i;
      prises.add(i);
    }
  }
  return res;
}

// ─────────────────────────────────────────────
// Lignes de prix
// ─────────────────────────────────────────────

/** Morceau « 2,5 kg » d'un conditionnement écrit sans espaces. */
const MORCEAU = /(\d+(?:[.,]\d+)?)(?:(kg|kilos?|grs?|g|cl|ml|litres?|lt|l|pieces?|pces?|pcs?|unites?|u)(?![a-wyz]))?/y;

const MESURES: Record<string, { unite: PriceUnit; facteur: number }> = {
  kg: { unite: "kg", facteur: 1 },
  g: { unite: "kg", facteur: 0.001 },
  l: { unite: "L", facteur: 1 },
  cl: { unite: "L", facteur: 0.01 },
  ml: { unite: "L", facteur: 0.001 },
};
const abrege = (u: string) => (/^kilo/.test(u) ? "kg" : /^gr/.test(u) ? "g" : /^l(t|itres?)$/.test(u) ? "l" : u);

export type Contenance = {
  valeur: number;
  unite: PriceUnit | null;
  /** Nombre de pièces dans le colis quand il est écrit (« 5 x 2 kg » → 5). */
  pieces?: number;
};

/**
 * « 25 kg » → 25 kg ; « 500 g » → 0,5 kg ; « 75 cl » → 0,75 L ; « x 50 » → 50 pièces ;
 * « 5 x 2 kg » → 10 kg (5 pièces) ; « 24 x 33 cl » → 7,92 L (24 pièces).
 */
export function lireContenance(v: string): Contenance | null {
  const t = sansAccents(v).replace(/\s+/g, "").replace(/[×*]/g, "x");
  const avantX = t.startsWith("x");
  let i = avantX ? 1 : 0;
  const parts: { n: number; u: string | null }[] = [];
  for (;;) {
    MORCEAU.lastIndex = i;
    const m = MORCEAU.exec(t);
    if (!m) break;
    const n = nombre(m[1]);
    if (n == null || n <= 0) return null;
    parts.push({ n, u: m[2] ? abrege(m[2]) : null });
    i = MORCEAU.lastIndex;
    // « 5x2kg » : on continue après le « x », sauf « 50 x » tout seul.
    if (t[i] === "x" && /\d/.test(t[i + 1] ?? "")) i++;
    else break;
  }
  // « 40 x 60 cm » : des dimensions, pas une contenance.
  if (!parts.length || /^[cm]m/.test(t.slice(i))) return null;
  const arrondi = (x: number) => Math.round(x * 10_000) / 10_000;
  const mesures = parts.filter((p) => p.u && MESURES[p.u]);
  if (mesures.length > 1) return null;
  const autres = parts.filter((p) => !mesures.includes(p)).reduce((x, p) => x * p.n, 1);
  if (mesures.length === 1) {
    const { unite, facteur } = MESURES[mesures[0].u!];
    return { valeur: arrondi(autres * mesures[0].n * facteur), unite, ...(parts.length > 1 ? { pieces: arrondi(autres) } : {}) };
  }
  const enPieces = avantX || t[i] === "x" || parts.length > 1 || parts.some((p) => p.u);
  return { valeur: arrondi(autres), unite: enPieces ? "pièce" : null };
}

function uniteTexte(v: string): PriceUnit | null {
  const t = sansAccents(v).replace(/[^a-z]/g, "");
  if (!t) return null;
  if (t === "kg" || t === "kilo" || t === "k") return "kg";
  if (t === "l" || t === "litre" || t === "lt") return "L";
  if (/^(p|pc|pce|piece|u|un|unite|colis|ct|carton|bt|boite|botte|barq|bq|sac|pot|plateau|sachet|lot|douz)/.test(t)) return "pièce";
  return null;
}

export function lignesDepuisTableau(lignes: string[][], entete: number, col: Colonnes, uniteParDefaut: PriceUnit = "kg"): LigneLue[] {
  if (col.produit == null || (col.prix == null && col.prixColis == null)) return [];
  const cell = (l: string[], r: Role) => (col[r] != null ? (l[col[r]!] ?? "") : "");
  const res: LigneLue[] = [];
  for (const l of lignes.slice(entete + 1)) {
    const produit = cell(l, "produit");
    const prix = nombre(cell(l, "prix"));
    const prixColis = nombre(cell(l, "prixColis"));
    if (!produit || (prix == null && prixColis == null)) continue;
    const cont = cell(l, "contenance") ? lireContenance(cell(l, "contenance")) : null;
    const unite = uniteTexte(cell(l, "unite")) ?? cont?.unite ?? uniteParDefaut;
    // Prix à la pièce mais colis écrit en kilos ou en litres (« 5 x 2 kg », « 25 kg ») : le
    // colis se compte alors en pièces, et la ligne est à regarder.
    const melange = unite === "pièce" && cont != null && (cont.unite === "kg" || cont.unite === "L");
    res.push({
      produit: produit.slice(0, 200),
      reference: cell(l, "reference").slice(0, 100) || null,
      article: null,
      famille: cell(l, "famille").slice(0, 100) || null,
      quantite: null,
      contenance: melange ? (cont.pieces ?? null) : (cont?.valeur ?? null),
      unite,
      prixUnitaire: prix,
      prixColis,
      montant: null,
      aVerifier: melange ? `Prix à la pièce, mais colis écrit « ${cell(l, "contenance").slice(0, 40)} » : vérifie l'unité et la contenance` : null,
    });
  }
  return res;
}
