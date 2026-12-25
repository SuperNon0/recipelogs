/**
 * Modules en option (plateforme) : le panel admin choisit les parties de RecipeLog de chaque
 * client (plateforme/panel/droits.mjs). Un module éteint disparaît des menus, ses pages, ses
 * actions, ses fichiers et ses outils Claude (MCP) sont fermés. Ses données ne sont jamais effacées.
 *
 * Tout vient des fiches (src/lib/fiches.ts). Ce fichier n'a pas accès à la base : il sert aussi
 * dans le navigateur. Ce que ce site a le droit d'utiliser est lu par src/lib/droits.ts.
 */
import { FICHES, LIMITES_SITE, type Fiche, type FicheLimite } from "@/lib/fiches";
import type { Permission } from "@/lib/auth/permissions";

export type ModuleCle = (typeof FICHES)[number]["cle"];
const fiches: readonly (Fiche & { cle: ModuleCle })[] = FICHES;

export const MODULE_CLES: readonly ModuleCle[] = fiches.map((f) => f.cle);
const estCle = (v: unknown): v is ModuleCle => (MODULE_CLES as readonly unknown[]).includes(v);

/** Tout ce qu'on sait d'un module (nom, phrase, groupe…). */
export const ficheDe = (m: ModuleCle): Fiche => fiches.find((f) => f.cle === m)!;
export const estModule = estCle;

/** Modules éteints, ceux dont il manque un besoin compris (Fournisseurs éteint éteint Factures…). */
export function modulesEffectifs(eteints: Iterable<string>): Set<ModuleCle> {
  const off = new Set<ModuleCle>();
  for (const c of eteints) if (estCle(c)) off.add(c);
  for (let avant = -1; avant !== off.size; ) {
    avant = off.size;
    for (const f of fiches) {
      if (f.besoins?.some((b) => off.has(b as ModuleCle)) || (f.unSuffit?.length && f.unSuffit.every((b) => off.has(b as ModuleCle)))) off.add(f.cle);
    }
  }
  return off;
}

/**
 * Modules éteints d'après la liste de ceux qui sont compris : un module qui n'y est pas est éteint.
 * connus : les modules que la plateforme connaît. Le site peut avoir un module plus récent qu'elle ;
 * s'il a été détaché d'un autre (fiche « avant »), il suit cet autre en attendant.
 */
export function modulesHorsOffre(compris: Iterable<string>, connus?: Iterable<string>): Set<ModuleCle> {
  const on = new Set(compris);
  const vus = connus ? new Set(connus) : null;
  const inclus = (f: Fiche): boolean => {
    if (on.has(f.cle)) return true;
    if (!f.avant || !vus || vus.has(f.cle)) return false;
    const origine = fiches.find((x) => x.cle === f.avant);
    return f.avant === "*" || on.has(f.avant) || (!!origine && inclus(origine));
  };
  return modulesEffectifs(fiches.filter((f) => !inclus(f)).map((f) => f.cle));
}

// ------------------------------------------------------------ gardes

/**
 * Module demandé par une action, une page ou une adresse de fichier (guard.ts).
 * Une liste veut dire « l'un d'eux suffit » : la file « À traiter » sert aux factures
 * et aux mercuriales.
 */
export type Besoin = ModuleCle | readonly ModuleCle[];

export function besoinCoupe(besoins: readonly Besoin[], off: ReadonlySet<ModuleCle>): boolean {
  return besoins.some((b) => (typeof b === "string" ? off.has(b) : b.every((m) => off.has(m))));
}

/** Le module éteint qui ferme ces besoins (null : rien n'est fermé). C'est lui que la page « Mon offre » explique. */
export function moduleEteint(besoins: readonly Besoin[], off: ReadonlySet<ModuleCle>): ModuleCle | null {
  const b = besoins.find((x) => besoinCoupe([x], off));
  return !b ? null : typeof b === "string" ? b : b[0];
}

/** La page qui explique au client qu'une partie n'est pas dans son offre, au lieu de le renvoyer sans rien dire. */
export const PAGE_OFFRE = "/settings/offre";
export const pageExplication = (m: ModuleCle) => `${PAGE_OFFRE}?module=${m}`;

/** La lecture d'un document sert aux factures et aux mercuriales : l'un des deux modules suffit. */
export const DOCUMENTS: Besoin = ["factures", "mercuriales"];

/** Un seul module : sa clé ; plusieurs : la liste (l'un d'eux suffit). */
const versBesoin = (cles: ModuleCle[]): Besoin => (cles.length === 1 ? cles[0] : cles);

function ranger(liste: (f: Fiche) => readonly string[] | undefined): Map<string, Besoin> {
  const par = new Map<string, ModuleCle[]>();
  for (const f of fiches) for (const x of liste(f) ?? []) par.set(x, [...(par.get(x) ?? []), f.cle]);
  return new Map([...par].map(([x, cles]) => [x, versBesoin(cles)]));
}

const PERMISSIONS = ranger((f) => f.permissions);

/** Le ou les modules sans lesquels une permission n'a plus de sens. */
export const besoinsDeLaPermission = (p: string): Besoin[] => (PERMISSIONS.has(p) ? [PERMISSIONS.get(p)!] : []);

/** Permissions retirées à tout le monde quand un module est éteint (boutons marqués data-needs, can()). */
export function permissionsCoupees(off: ReadonlySet<ModuleCle>): Permission[] {
  const retirees = new Set<Permission>();
  for (const [p, besoin] of PERMISSIONS) if (besoinCoupe([besoin], off)) retirees.add(p as Permission);
  return [...retirees];
}

export function permissionsSansModules(perms: Permission[], off: ReadonlySet<ModuleCle>): Permission[] {
  const retirees = permissionsCoupees(off);
  return retirees.length ? perms.filter((p) => !retirees.includes(p)) : perms;
}

/** Pages et adresses de fichiers, de la plus précise à la plus large. */
const ROUTES = [...ranger((f) => f.pages)]
  .map(([page, besoin]) => ({ morceaux: page.split("/").slice(1), besoin }))
  .sort((a, b) => b.morceaux.length - a.morceaux.length);

/** Le module d'une adresse (null = toujours là). /fournisseurs/12/commande = commandes. */
export function moduleDeLaPage(path: string): Besoin | null {
  const p = path.split(/[?#]/)[0].split("/").slice(1);
  return ROUTES.find((r) => r.morceaux.every((m, i) => (m === "*" ? !!p[i] : m === p[i])))?.besoin ?? null;
}

/** Outils Claude (MCP) de chaque module ; les autres outils restent toujours proposés. */
const OUTILS = ranger((f) => f.outils);

export function moduleDeLOutil(nom: string): Besoin | null {
  return OUTILS.get(nom) ?? null;
}

// ------------------------------------------------------------ limites

type LimiteFiche = Extract<(typeof FICHES)[number], { limites: readonly unknown[] }>["limites"][number] | (typeof LIMITES_SITE)[number];
type CleNombre = Extract<LimiteFiche, { type: "nombre" }>["cle"];
type CleCase = Extract<LimiteFiche, { type: "case" }>["cle"];

/** Limites réglées dans le panel. Absente = pas de limite (ou la valeur de départ). */
export type Limites = Partial<Record<CleNombre, number> & Record<CleCase, boolean>>;

const LIMITES: readonly FicheLimite[] = [...LIMITES_SITE, ...fiches.flatMap((f) => f.limites ?? [])];

export function lireLimites(v: unknown): Limites {
  if (!v || typeof v !== "object") return {};
  const o = v as Record<string, unknown>;
  const garder = LIMITES.filter((l) => (l.type === "case" ? o[l.cle] === true : typeof o[l.cle] === "number" && Number.isInteger(o[l.cle]) && (o[l.cle] as number) > 0));
  return Object.fromEntries(garder.map((l) => [l.cle, o[l.cle]])) as Limites;
}
