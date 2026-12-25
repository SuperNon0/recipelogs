import { prisma } from "@/lib/prisma";
import { fullVersion } from "@/lib/version";
import { getQuotaIA } from "@/lib/auth/passerelle";
import { FICHES } from "@/lib/fiches";
import { MODULE_CLES, lireLimites, modulesEffectifs, modulesHorsOffre, type Limites, type ModuleCle } from "@/lib/modules";

/**
 * La fiche de droits de ce site : ses modules et ses limites, réglés dans le panel admin et
 * donnés par la passerelle (GET /v1/modules). En la demandant, le site annonce les modules que
 * sa version connaît : le panel grise les autres.
 *
 * Gardée une minute en mémoire, et la dernière reçue reste dans la base (table settings, clé
 * « droits ») : si la plateforme ne répond plus, même après un redémarrage, le site continue
 * avec les mêmes modules. La fiche dit aussi le nom de la formule, la fin de l'essai et si le
 * site est en lecture seule. Hors de la plateforme (site perso, démo) : tout est allumé.
 */
type Fiche = { compris?: string[]; connus?: string[]; coupes?: string[]; limites: Limites } & Partial<Formule>;
type Formule = {
  /** Nom de la formule, réglé dans le panel. */
  offre: string | null;
  /** Options payées en plus de la formule : « Claude », « 2 × 50 lectures IA de plus ». */
  options: { nom: string; nb: number }[];
  /** Dernier jour de l'essai (AAAA-MM-JJ). */
  essaiFin: string | null;
  /** Site en lecture seule : essai fini, ou réglé à la main dans le panel. */
  lecture: "essai" | "manuel" | null;
  /** Pack de départ choisi à la création (src/lib/depart.ts). */
  depart: "rangement" | "exemples" | null;
};
export type Droits = { off: ReadonlySet<ModuleCle>; limites: Limites; cleMcp: boolean } & Formule;

const CLE = "droits";
const UNE_MINUTE = 60_000;
/** Ce que cette version sait faire, annoncé à la plateforme : sans « lecture », un essai fini est mis en pause. */
const SAIT = "lecture";
const SANS_FORMULE: Formule = { offre: null, options: [], essaiFin: null, lecture: null, depart: null };

/** Hors de la plateforme (ou première demande sans réponse) : tout est allumé, sauf Claude s'il est coupé dans le .env. */
const tout = (): Droits => ({ off: new Set<ModuleCle>(process.env.RECIPELOG_MCP === "0" ? ["mcp"] : []), limites: {}, cleMcp: process.env.RECIPELOG_MCP_CLE !== "0", ...SANS_FORMULE });
let cache: { droits: Droits; jusqua: number } | null = null;
let enCours: Promise<Droits> | null = null;

const passerelle = () => {
  const url = process.env.RECIPELOG_PASSERELLE_URL?.trim().replace(/\/+$/, "");
  const cle = process.env.RECIPELOG_PASSERELLE_CLE?.trim();
  return url && cle ? { url, cle } : null;
};

const textes = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);

/** Ce que dit une fiche (réponse de la passerelle, ou celle gardée dans la base). null = illisible. */
export function lireFiche(v: unknown): Fiche | null {
  if (!v || typeof v !== "object") return null;
  const j = v as Record<string, unknown>;
  const compris = textes(j.compris);
  const coupes = textes(j.coupes);
  if (!compris && !coupes) return null;
  return { ...(compris ? { compris, connus: textes(j.connus) ?? [...MODULE_CLES] } : { coupes }), limites: lireLimites(j.limites), ...lireFormule(j) };
}

function lireFormule(j: Record<string, unknown>): Formule {
  const parmi = <T extends string>(v: unknown, ...liste: T[]) => liste.find((x) => x === v) ?? null;
  return {
    offre: typeof j.offre === "string" && j.offre.trim() ? j.offre.trim() : null,
    options: (Array.isArray(j.options) ? j.options : [])
      .filter((o): o is { nom: string; nb?: unknown } => typeof o?.nom === "string" && !!o.nom.trim())
      .map((o) => ({ nom: o.nom.trim(), nb: Number.isInteger(o.nb) && (o.nb as number) > 0 ? (o.nb as number) : 1 })),
    essaiFin: typeof j.essaiFin === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.essaiFin) ? j.essaiFin : null,
    lecture: parmi(j.lecture, "essai", "manuel"),
    depart: parmi(j.depart, "rangement", "exemples"),
  };
}

/**
 * Ancienne plateforme : elle ne note que ce qui est coupé, et ne connaît pas les modules « ia »
 * et « mcp » (réglage « Analyse des documents », et RECIPELOG_MCP=0 dans l'instance).
 */
async function anciensReglages(coupes: string[]): Promise<string[]> {
  const imports = ["import-json", "import-video", "import-recipekeeper"].every((c) => coupes.includes(c)) ? ["imports"] : [];
  const q = await getQuotaIA();
  const analyse = q.ok ? q.quota.analyse : null;
  const mcp = process.env.RECIPELOG_MCP === "0" || analyse === "ia" || analyse === "aucun" ? ["mcp"] : [];
  const ia = analyse === "mcp" || analyse === "aucun" ? ["ia"] : [];
  // Un module détaché d'un autre depuis (« Coût de revient » était dans « Fournisseurs ») le suit.
  const detaches = (FICHES as readonly { cle: string; avant?: string }[]).filter((f) => f.avant && coupes.includes(f.avant)).map((f) => f.cle);
  return [...coupes, ...imports, ...mcp, ...ia, ...detaches];
}

async function versDroits(f: Fiche): Promise<Droits> {
  const formule: Formule = { offre: f.offre ?? null, options: f.options ?? [], essaiFin: f.essaiFin ?? null, lecture: f.lecture ?? null, depart: f.depart ?? null };
  if (f.compris) return { off: modulesHorsOffre(f.compris, f.connus), limites: f.limites, cleMcp: f.limites.mcpCle === true, ...formule };
  return { off: modulesEffectifs(await anciensReglages(f.coupes ?? [])), limites: f.limites, cleMcp: process.env.RECIPELOG_MCP_CLE !== "0", ...formule };
}

let derniere = "";
async function garder(f: Fiche): Promise<void> {
  const texte = JSON.stringify(f);
  if (texte === derniere) return;
  await prisma.setting.upsert({ where: { key: CLE }, update: { value: f }, create: { key: CLE, value: f } });
  derniere = texte;
}

async function gardee(): Promise<Fiche | null> {
  const row = await prisma.setting.findUnique({ where: { key: CLE } }).catch(() => null);
  return lireFiche(row?.value);
}

async function demander(url: string, cle: string): Promise<{ droits: Droits; duree: number }> {
  try {
    const r = await fetch(`${url}/v1/modules`, {
      headers: {
        Authorization: `Bearer ${cle}`,
        Accept: "application/json",
        "x-recipelog-modules": MODULE_CLES.join(","),
        "x-recipelog-version": fullVersion(),
        "x-recipelog-sait": SAIT,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    // Très ancienne passerelle (404) : pas de modules, tout est allumé.
    const f = r.status === 404 ? { coupes: [], limites: {} } : r.ok ? lireFiche(await r.json()) : null;
    if (!f) throw new Error(`réponse ${r.status}`);
    const droits = await versDroits(f);
    await garder(f).catch((e) => console.error("Fiche de droits pas gardée :", e instanceof Error ? e.message : e));
    return { droits, duree: UNE_MINUTE };
  } catch {
    // La plateforme ne répond pas : la dernière fiche connue, sinon tout reste allumé.
    const f = cache ? null : await gardee();
    return { droits: cache?.droits ?? (f ? await versDroits(f) : tout()), duree: UNE_MINUTE / 4 };
  }
}

export async function droits(): Promise<Droits> {
  const p = passerelle();
  if (!p) return tout();
  if (cache && Date.now() < cache.jusqua) return cache.droits;
  // Une page fait beaucoup de questions à la fois : une seule demande part.
  enCours ??= demander(p.url, p.cle)
    .then(({ droits, duree }) => {
      cache = { droits, jusqua: Date.now() + duree };
      return droits;
    })
    .finally(() => {
      enCours = null;
    });
  return enCours;
}

export async function modulesCoupes(): Promise<ReadonlySet<ModuleCle>> {
  return (await droits()).off;
}

export async function limites(): Promise<Limites> {
  return (await droits()).limites;
}

/** Site en lecture seule (essai fini, ou réglé dans le panel) : tout se lit et s'exporte, rien ne se modifie. */
export async function lectureSeule(): Promise<boolean> {
  return (await droits()).lecture !== null;
}

export async function moduleActif(m: ModuleCle): Promise<boolean> {
  return !(await modulesCoupes()).has(m);
}
