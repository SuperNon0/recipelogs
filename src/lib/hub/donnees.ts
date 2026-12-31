import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { UPLOAD_DIR, uploadFilePath } from "@/lib/uploads";

/**
 * Version du hub, « Mes données » (Paramètres) : toute la base et tous les fichiers dans un seul fichier JSON,
 * et l'inverse. Les tables sont lues dans la base elle-même : une table ajoutée plus tard y est sans rien changer ici.
 *
 * Restent dehors : ce qui ouvre le site (clés et secrets) et les restes d'une liaison de robot en cours. À l'import,
 * ceux du site qui reçoit sont gardés.
 */

const HORS_EXPORT = new Set(["_prisma_migrations", "cooklog_pairings", "cooklog_commands"]);
const REGLAGES_SECRETS = ["auth", "authSecret", "mcpToken", "mcpOauth", "hubMcpEmails", "ia", "droits", "siteUrl", "responsablePromu"];
/** Au-delà, un fichier ne passerait pas en un seul envoi par Cloudflare (100 Mo, et le base64 pèse un tiers de plus). */
const MAX_FICHIERS = 60 * 1024 * 1024;

type Ligne = Record<string, unknown>;
export type DonneesSite = { tables: Record<string, Ligne[]>; fichiers: Record<string, string>; fichiersAbsents?: number };

export class ImportRefuse extends Error {}

type Client = Prisma.TransactionClient;
const id = (nom: string) => `"${nom.replaceAll('"', '""')}"`;

async function tables(db: Client): Promise<string[]> {
  const r = await db.$queryRaw<{ nom: string }[]>`SELECT tablename::text AS nom FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
  return r.map((x) => x.nom).filter((n) => n !== "_prisma_migrations");
}

async function fichiersDuSite(dossier = UPLOAD_DIR): Promise<string[]> {
  const noms = await readdir(dossier, { recursive: true, withFileTypes: true }).catch(() => []);
  return noms.filter((n) => n.isFile()).map((n) => relative(dossier, join(n.parentPath, n.name)).split(sep).join("/")).sort();
}

async function lireTables(db: Client): Promise<Record<string, Ligne[]>> {
  const sortie: Record<string, Ligne[]> = {};
  for (const t of await tables(db)) {
    if (HORS_EXPORT.has(t)) continue;
    const r = await db.$queryRawUnsafe<{ l: Ligne }[]>(`SELECT row_to_json(t) AS l FROM ${id(t)} t`);
    sortie[t] = r.map((x) => x.l);
  }
  sortie.settings = (sortie.settings ?? []).filter((s) => !REGLAGES_SECRETS.includes(String(s.key)));
  return sortie;
}

/** Tout le site, lu d'un seul coup (une modification pendant l'export ne le rend pas bancal). */
export async function exporterTout(): Promise<DonneesSite> {
  const donnees = await prisma.$transaction((db) => lireTables(db), { isolationLevel: "RepeatableRead", timeout: 120_000 });
  const fichiers: Record<string, string> = {};
  let place = MAX_FICHIERS;
  let absents = 0;
  for (const f of await fichiersDuSite()) {
    const p = join(UPLOAD_DIR, f);
    const { size } = await stat(p);
    if (size > place) {
      absents++;
      continue;
    }
    place -= size;
    fichiers[f] = (await readFile(p)).toString("base64");
  }
  return { tables: donnees, fichiers, ...(absents ? { fichiersAbsents: absents } : {}) };
}

/** Le contenu d'un export, vérifié avant de toucher à quoi que ce soit. */
export function verifier(d: unknown): DonneesSite {
  const x = (d ?? {}) as Partial<DonneesSite>;
  const ok =
    x.tables && typeof x.tables === "object" && Array.isArray(x.tables.recipes) && Array.isArray(x.tables.ingredients_base) &&
    Object.values(x.tables).every((l) => Array.isArray(l) && l.every((r) => r && typeof r === "object" && !Array.isArray(r))) &&
    x.fichiers && typeof x.fichiers === "object" && Object.values(x.fichiers).every((v) => typeof v === "string");
  if (!ok) throw new ImportRefuse("Ce fichier n'est pas une copie complète de RecipeLog.");
  for (const f of Object.keys(x.fichiers!)) if (!uploadFilePath(f.split("/"))) throw new ImportRefuse("Un nom de fichier de cette copie n'est pas valable.");
  return x as DonneesSite;
}

const NOMS: [string, string, string][] = [
  ["recipes", "recette", "recettes"],
  ["ingredients_base", "ingrédient", "ingrédients"],
  ["folders", "dossier", "dossiers"],
  ["cookbooks", "cahier", "cahiers"],
  ["suppliers", "fournisseur", "fournisseurs"],
  ["purchase_orders", "facture ou mercuriale", "factures et mercuriales"],
  ["shopping_lists", "liste de courses", "listes de courses"],
];
const phrase = (n: (t: string) => number) => NOMS.map(([t, un, des]) => `${n(t)} ${n(t) > 1 ? des : un}`).join(", ");

export async function apercu(d: DonneesSite): Promise<string> {
  const ici: Record<string, number> = {};
  for (const [t] of NOMS) ici[t] = Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${id(t)}`))[0].n);
  return [
    `Tout le contenu du site sera remplacé. Aujourd'hui : ${phrase((t) => ici[t])}.`,
    `Dans la copie : ${phrase((t) => d.tables[t]?.length ?? 0)}, et ${Object.keys(d.fichiers).length} fichier(s).`,
    d.fichiersAbsents ? `Attention : ${d.fichiersAbsents} fichier(s) trop lourds n'ont pas été mis dans cette copie.` : "",
    "Les photos et les PDF déjà ici restent. Une copie du contenu d'avant est gardée sur le serveur.",
  ].filter(Boolean).join(" ");
}

async function remplacerTables(db: Client, donnees: Record<string, Ligne[]>) {
  const ici = await tables(db);
  const inconnues = Object.keys(donnees).filter((t) => donnees[t].length && !ici.includes(t));
  if (inconnues.length) throw new ImportRefuse("Cette copie vient d'une version plus récente de RecipeLog : mets d'abord ce site à jour.");

  const secrets = await db.$queryRaw<{ l: Ligne }[]>`SELECT row_to_json(s) AS l FROM settings s WHERE key IN (${Prisma.join(REGLAGES_SECRETS)})`;
  // Des tables se citent l'une l'autre : les liens sont retirés, puis remis (et donc vérifiés) avant de valider.
  const liens = await db.$queryRaw<{ t: string; nom: string; def: string }[]>`
    SELECT c.conrelid::regclass::text AS t, c.conname::text AS nom, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`;
  for (const l of liens) await db.$executeRawUnsafe(`ALTER TABLE ${l.t} DROP CONSTRAINT ${id(l.nom)}`);
  await db.$executeRawUnsafe(`TRUNCATE ${ici.map(id).join(", ")} RESTART IDENTITY`);

  const aEcrire = { ...donnees, settings: [...(donnees.settings ?? []).filter((s) => !REGLAGES_SECRETS.includes(String(s.key))), ...secrets.map((s) => s.l)] };
  for (const [t, lignes] of Object.entries(aEcrire)) {
    if (!lignes.length || !ici.includes(t)) continue;
    const colonnes = (await db.$queryRaw<{ nom: string }[]>`
      SELECT column_name::text AS nom FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ${t} AND is_generated = 'NEVER'`).map((c) => c.nom);
    // Une colonne absente de la copie (copie plus ancienne) garde sa valeur par défaut.
    const communes = colonnes.filter((c) => c in lignes[0]).map(id).join(", ");
    for (let i = 0; i < lignes.length; i += 500) {
      await db.$executeRawUnsafe(
        `INSERT INTO ${id(t)} (${communes}) SELECT ${communes} FROM json_populate_recordset(NULL::${id(t)}, $1::json)`,
        JSON.stringify(lignes.slice(i, i + 500)),
      );
    }
    const n = Number((await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${id(t)}`))[0].n);
    if (n !== lignes.length) throw new Error(`Table ${t} : ${n} lignes écrites sur ${lignes.length}.`);
  }
  for (const l of liens) await db.$executeRawUnsafe(`ALTER TABLE ${l.t} ADD CONSTRAINT ${id(l.nom)} ${l.def}`);
  // Les prochains numéros suivent les lignes importées.
  const suites = await db.$queryRaw<{ t: string; c: string; s: string }[]>`
    SELECT c.table_name::text AS t, c.column_name::text AS c, pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) AS s
    FROM information_schema.columns c WHERE c.table_schema = 'public' AND pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) IS NOT NULL`;
  for (const { t, c, s } of suites) await db.$queryRawUnsafe(`SELECT setval('${s}', coalesce((SELECT max(${id(c)}) FROM ${id(t)}), 0) + 1, false)::text`);
}

/** Remplace tout. Les fichiers d'abord (on n'en enlève aucun), puis la base d'un seul coup : si elle échoue, rien n'a changé. */
export async function importerTout(d: DonneesSite, dossierCopie: string): Promise<string> {
  await mkdir(dossierCopie, { recursive: true });
  const avant = join(dossierCopie, "avant-import.json");
  const actuel = await prisma.$transaction((db) => lireTables(db), { isolationLevel: "RepeatableRead", timeout: 120_000 });
  await writeFile(`${avant}.tmp`, JSON.stringify({ date: new Date().toISOString(), donnees: { tables: actuel, fichiers: {} } }), { mode: 0o600 });
  await rename(`${avant}.tmp`, avant);

  for (const [nom, base64] of Object.entries(d.fichiers)) {
    const p = uploadFilePath(nom.split("/"));
    if (!p) throw new ImportRefuse("Un nom de fichier de cette copie n'est pas valable.");
    await mkdir(dirname(p), { recursive: true });
    await writeFile(`${p}.tmp`, Buffer.from(base64, "base64"));
    await rename(`${p}.tmp`, p);
  }
  await prisma.$transaction((db) => remplacerTables(db, d.tables), { timeout: 300_000, maxWait: 20_000 });
  return `Import fait : ${phrase((t) => d.tables[t]?.length ?? 0)}, et ${Object.keys(d.fichiers).length} fichier(s).`;
}
