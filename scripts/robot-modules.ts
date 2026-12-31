/**
 * Robot des modules : « pnpm robot ». Éteint chaque module à son tour, comme le ferait le panel,
 * puis vérifie sur le vrai site construit que rien ne fuit et que rien ne plante :
 *   - les pages restantes s'ouvrent, sans erreur ni lien vers le module éteint ;
 *   - ses pages renvoient vers « Mon offre », ses fichiers et ses actions sont refusés ;
 *   - ses outils Claude ne sont ni proposés ni utilisables ;
 *   - sans « Coût de revient », aucun prix ne part dans les pages de recettes ; sans « Fournisseurs »
 *     non plus, aucun prix ne part nulle part.
 * Un essai de plus met tout le site en lecture seule : les pages qui modifient, leurs actions et les
 * outils Claude qui écrivent doivent être refusés, le reste doit s'ouvrir.
 * Lancé par .github/workflows/docker-image.yml : si quelque chose cloche, l'image n'est pas publiée,
 * donc aucun client ne reçoit la mise à jour.
 *
 * À faire avant : une base jetable avec ses migrations (DATABASE_URL, sur cette machine) et
 * « pnpm build ». Pour n'essayer que certains modules : pnpm robot cahiers factures,mercuriales (ou « lecture »)
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer, { type Browser } from "puppeteer";
import { PERMISSIONS_ECRITURE } from "../src/lib/auth/permissions";
import { DOCUMENTS, MODULE_CLES, PAGE_OFFRE, besoinCoupe, moduleDeLaPage, modulesEffectifs, permissionsCoupees, type Besoin, type ModuleCle } from "../src/lib/modules";
import { loadDemoExamples } from "../src/lib/demoExamples";
import { MCP_TOOLS, outilOuvert } from "../src/lib/mcp/tools";
import { ensureBuiltinThemes } from "../src/lib/pdfThemes";
import { prisma } from "../src/lib/prisma";

const REFUS = "Cette partie de RecipeLog n'est pas activée";
const REFUS_LECTURE = "Ce RecipeLog est en lecture seule";
const CLE_MCP = "robot-modules-cle-secrete-0123456789abcdef";
const PORT = Number(process.env.ROBOT_PORT ?? 4300);
const ENSEMBLE = Number(process.env.ROBOT_ENSEMBLE ?? 4);
const patience = () => AbortSignal.timeout(30_000);

type Off = ReadonlySet<ModuleCle>;
type Page = { adresse: string; besoin: Besoin | null; permission: string };
type Garde = { nom: string; besoins: Besoin[]; permission: string };
type Action = Garde & { numero: string; page: string };

// ------------------------------------------------------------ ce qu'il faut essayer, lu dans le code

function fichiers(dir: string, nom: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) fichiers(p, nom, out);
    else if (f === nom) out.push(p);
  }
  return out;
}

/** Garde écrite dans le code : requireAccess("costs.edit", "factures"), apiDenied("read", "cahiers")… */
function lireGarde(corps: string, fonction: string): { permission: string; besoins: Besoin[] } | null {
  const m = corps.match(new RegExp(`${fonction}\\("([a-z._]+)"((?:, (?:DOCUMENTS|"[a-z-]+"))*)\\)`));
  if (!m) return null;
  const besoins = m[2].split(", ").filter(Boolean).map((b): Besoin => (b === "DOCUMENTS" ? DOCUMENTS : (b.replaceAll('"', "") as ModuleCle)));
  return { permission: m[1], besoins };
}

const modifie = (permission: string) => (PERMISSIONS_ECRITURE as readonly string[]).includes(permission);
const ferme = (g: { permission: string; besoins: Besoin[] }, off: Off) => besoinCoupe(g.besoins, off) || (permissionsCoupees(off) as string[]).includes(g.permission);

/** Un exemple pour chaque page « [id] ». Une nouvelle page de ce genre doit être ajoutée ici. */
async function exemples(): Promise<Record<string, string>> {
  const id = async (r: Promise<{ id: number } | null>) => String((await r)?.id ?? "");
  const premier = { orderBy: { id: "asc" }, select: { id: true } } as const;
  const recette = await id(prisma.recipe.findFirst(premier));
  return {
    "/recipes/[id]": recette,
    "/cookbooks/[id]": await id(prisma.cookbook.findFirst(premier)),
    "/shopping/[id]": await id(prisma.shoppingList.findFirst(premier)),
    "/factures/[id]": await id(prisma.purchaseOrder.findFirst(premier)),
    "/fournisseurs/[id]": await id(prisma.supplier.findFirst(premier)),
    "/fournisseurs/commandes/[id]": await id(prisma.supplierOrder.findFirst(premier)),
    "/settings/ingredients/[id]": await id(prisma.ingredientBase.findFirst(premier)),
    "/settings/themes/[id]": await id(prisma.pdfTheme.findFirst(premier)),
  };
}

/** /cookbooks/[id] → /cookbooks/3 */
function adresseDe(page: string, ex: Record<string, string>): string {
  const debut = Object.keys(ex)
    .filter((k) => page.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (debut && !ex[debut]) throw new Error(`Rien en base pour essayer ${page}.`);
  const adresse = debut ? page.replace(debut, debut.replace("[id]", ex[debut])) : page;
  if (adresse.includes("[") || adresse.includes("//")) throw new Error(`Pas d'exemple pour la page ${page} : ajoute-la dans exemples().`);
  return adresse;
}

function lirePages(ex: Record<string, string>): Page[] {
  return fichiers("src/app", "page.tsx")
    .map((f) => ({ f, p: `/${f.slice("src/app/".length).replace(/\/?page\.tsx$/, "")}` }))
    .filter(({ p }) => !p.startsWith("/share/") && p !== "/acces")
    .map(({ f, p }) => {
      const adresse = adresseDe(p, ex);
      const permission = lireGarde(readFileSync(f, "utf8"), "requirePage")?.permission;
      if (!permission) throw new Error(`La page ${p} n'a pas de garde requirePage("…").`);
      return { adresse: adresse.endsWith("/compare") ? `${adresse}?with=${Number(ex["/recipes/[id]"]) + 1}` : adresse, besoin: moduleDeLaPage(adresse), permission };
    });
}

function lireActions(ex: Record<string, string>): Action[] {
  // Nom de l'action → son numéro, écrit dans les fichiers envoyés au navigateur.
  const numeros = new Map<string, string>();
  const js = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? js(join(dir, f)) : f.endsWith(".js") ? [join(dir, f)] : []));
  for (const f of js(".next/static/chunks")) {
    for (const m of readFileSync(f, "utf8").matchAll(/createServerReference\)\("([0-9a-f]{40,44})",[^)]*?"(\w+)"\)/g)) numeros.set(m[2], m[1]);
  }
  // Une action s'appelle depuis une page qui la contient.
  const { node } = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as { node: Record<string, { workers: Record<string, unknown> }> };
  const pageDe = (numero: string) =>
    Object.keys(node[numero].workers)
      .map((w) => w.match(/^app(\/.*)?\/page$/))
      .filter((m) => !!m)
      .map((m) => m[1] || "/")
      .filter((p) => !p.startsWith("/share") && !p.startsWith("/acces") && !p.startsWith("/_"))[0];
  const gardes: Action[] = [];
  for (const f of readdirSync("src/app/actions")) {
    const src = readFileSync(join("src/app/actions", f), "utf8");
    const debuts = [...src.matchAll(/^export async function (\w+)/gm)];
    debuts.forEach((m, i) => {
      const g = lireGarde(src.slice(m.index, debuts[i + 1]?.index), "requireAccess");
      const numero = numeros.get(m[1]);
      const page = numero && pageDe(numero);
      if (g && page) gardes.push({ nom: m[1], numero, page: adresseDe(page, ex), ...g });
    });
  }
  if (gardes.length < 50) throw new Error(`Seulement ${gardes.length} actions trouvées dans .next : « pnpm build » d'abord ?`);
  return gardes;
}

function lireFichiers(ex: Record<string, string>): (Garde & { methode: string })[] {
  return fichiers("src/app", "route.ts").flatMap((f) => {
    const src = readFileSync(f, "utf8");
    const methode = src.match(/export async function (GET|POST)/)?.[1] ?? "GET";
    const g = lireGarde(src, "apiDenied");
    if (!g) return [];
    const adresse = `/${f.slice("src/app/".length).replace(/\/route\.ts$/, "")}`.replace(/\[\.*\w+\]/g, ex["/recipes/[id]"]);
    return [{ nom: adresse, methode, ...g }];
  });
}

// ------------------------------------------------------------ fausse plateforme et sites à essayer

/** Répond comme la passerelle. La clé du site dit quels modules il n'a pas, et s'il est en lecture seule. */
function fausseplateforme(port: number) {
  return createServer((req, res) => {
    const off = (req.headers.authorization ?? "").replace("Bearer site:", "").split(",");
    const compris = MODULE_CLES.filter((m) => !off.includes(m));
    const suite = off.includes("lecture") ? { offre: "Essai", essaiFin: "2026-01-12", lecture: "essai" } : { offre: "Robot", essaiFin: null, lecture: null };
    const reponses: Record<string, unknown> = {
      "/v1/modules": { compris, connus: MODULE_CLES, coupes: off, limites: { mcpCle: true }, ...suite },
      "/v1/annonces": { maintenance: null, bandeaux: [] },
      "/v1/ia/quota": { disponible: true, limite: 30, utilise: 0, mois: "2026-01", factures: { attente: 30, pages: 10 }, fournisseur: "anthropic", modele: "robot" },
    };
    const r = reponses[req.url ?? ""];
    res.writeHead(r ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(r ?? {}));
  }).listen(port, "127.0.0.1");
}

async function demarrer(off: Off, lecture: boolean, port: number): Promise<{ p: ChildProcess; journal: () => string }> {
  let texte = "";
  const base = new URL(process.env.DATABASE_URL!);
  base.searchParams.set("connection_limit", "3");
  const p = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, DATABASE_URL: String(base), RECIPELOG_PASSERELLE_URL: `http://127.0.0.1:${PORT - 1}`, RECIPELOG_PASSERELLE_CLE: `site:${[...off, ...(lecture ? ["lecture"] : [])].join(",")}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const flux of [p.stdout, p.stderr]) flux!.on("data", (d) => (texte += String(d)));
  for (let i = 0; i < 120; i++) {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null);
    if (r?.ok) return { p, journal: () => texte };
    await new Promise((ok) => setTimeout(ok, 250));
  }
  p.kill();
  throw new Error(`Le site ne démarre pas :\n${texte.slice(-2000)}`);
}

// ------------------------------------------------------------ les essais

async function essayer(nom: string, off: Off, lecture: boolean, port: number, b: Browser, quoi: { pages: Page[]; actions: Action[]; routes: ReturnType<typeof lireFichiers> }): Promise<string[]> {
  const depart = Date.now();
  const ennuis: string[] = [];
  const site = `http://127.0.0.1:${port}`;
  const { p, journal } = await demarrer(off, lecture, port);
  // Les pages d'achats gardent leurs prix sans le coût de revient, et l'accueil montre les dernières factures.
  const achats = modulesEffectifs(["fournisseurs"]);
  const aucunPrix = (permissionsCoupees(off) as string[]).includes("costs.view");
  const sansPrix = (ici: string) => {
    const besoin = moduleDeLaPage(ici);
    return aucunPrix || (off.has("cout") && ici !== "/" && !(besoin && besoinCoupe([besoin], achats)));
  };
  try {
    // Un navigateur neuf à chaque essai : l'appli garde l'accueil en mémoire sur l'appareil.
    const contexte = await b.createBrowserContext();
    const onglet = await contexte.newPage();
    // Sans le service worker, qui peut avaler une réponse : le navigateur l'attendrait sans fin.
    await onglet.setBypassServiceWorker(true);
    await onglet.setViewport({ width: 1280, height: 900 });
    let erreurs: string[] = [];
    onglet.on("pageerror", (e) => erreurs.push((e as Error).message.slice(0, 200)));
    for (const { adresse, besoin, permission } of quoi.pages) {
      // Sur une machine très chargée, React rate parfois sa reprise de la page (erreur 418) et la redessine
      // sans que rien ne se voie. Une vraie différence entre le serveur et le navigateur, elle, revient à chaque fois.
      let r: Awaited<ReturnType<typeof onglet.goto>> = null;
      for (let fois = 0; fois < 3; fois++) {
        erreurs = [];
        r = await onglet.goto(site + adresse, { waitUntil: "load", timeout: 30_000 });
        await new Promise((ok) => setTimeout(ok, 150));
        if (!erreurs.length || !erreurs.every((e) => e.includes("#418"))) break;
      }
      const ici = new URL(onglet.url()).pathname;
      const statut = r?.status() ?? 0;
      const coupee = (!!besoin && besoinCoupe([besoin], off)) || (lecture && modifie(permission));
      // Version du hub : les réglages sont la page commune /parametres, servie par la façade (hub/serveur.ts) et
      // absente ici, où Next.js tourne seul. On vérifie seulement que l'ancienne adresse y mène.
      if (adresse === "/settings") {
        if (ici !== "/parametres") ennuis.push(`${adresse} mène à ${ici} au lieu de /parametres`);
        continue;
      }
      if (statut >= 400) ennuis.push(`${adresse} répond ${statut}`);
      if (erreurs.length) ennuis.push(`${adresse} plante : ${erreurs[0]}`);
      if (coupee && ici === adresse.split("?")[0]) ennuis.push(`${adresse} s'ouvre encore`);
      else if (coupee && ici !== PAGE_OFFRE) ennuis.push(`${adresse} renvoie vers ${ici} au lieu d'expliquer dans « Mon offre »`);
      if (!coupee && ici !== adresse.split("?")[0]) ennuis.push(`${adresse} renvoie vers ${ici} alors que son module est allumé`);
      const { liens, texte } = await onglet.evaluate(() => ({
        liens: [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((a) => a.origin === location.origin).map((a) => a.pathname),
        texte: (document.querySelector("main") ?? document.body).innerText,
      }));
      for (const l of new Set(liens)) {
        const m = moduleDeLaPage(l);
        if (m && besoinCoupe([m], off)) ennuis.push(`${adresse} garde un lien vers ${l}`);
      }
      if (sansPrix(ici)) {
        const html = (await r?.text().catch(() => "")) ?? "";
        const prix = html.match(/\\"(?:price|salePrice|unitPrice|pricePerUnit|totalCost)\\":\s*"?\d[^,}]*/)?.[0] ?? texte.match(/\d[\d\s\u202f\u00a0]*(?:,\d+)?[\s\u202f\u00a0]?€/)?.[0];
        if (prix) ennuis.push(`${adresse} laisse voir un prix : ${prix}`);
      }
    }
    await contexte.close();

    for (const a of quoi.actions.filter((x) => ferme(x, off) || (lecture && modifie(x.permission)))) {
      const refus = ferme(a, off) ? REFUS : REFUS_LECTURE;
      const avant = journal().split(refus).length;
      const r = await fetch(site + a.page, { method: "POST", headers: { "Next-Action": a.numero, "Content-Type": "text/plain;charset=UTF-8", Origin: site }, body: "[]", signal: patience() });
      const reponse = await r.text();
      await new Promise((ok) => setTimeout(ok, 20));
      if (!reponse.includes(refus) && journal().split(refus).length === avant) ennuis.push(`l'action ${a.nom} n'est pas refusée (réponse ${r.status})`);
    }

    for (const x of quoi.routes.filter((f) => ferme(f, off))) {
      const r = await fetch(site + x.nom, { method: x.methode, signal: patience(), ...(x.methode === "POST" ? { body: "{}", headers: { "Content-Type": "application/json" } } : {}) });
      if (r.status !== 404 || !(await r.text()).includes(REFUS)) ennuis.push(`le fichier ${x.nom} n'est pas refusé (réponse ${r.status})`);
    }

    const mcp = async (method: string, params: object = {}) => {
      const r = await fetch(`${site}/api/mcp`, { method: "POST", signal: patience(), headers: { Authorization: `Bearer ${CLE_MCP}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      return { statut: r.status, json: r.ok ? ((await r.json()) as { result?: { tools?: { name: string }[]; isError?: boolean }; error?: unknown }) : null };
    };
    const liste = await mcp("tools/list");
    if (off.has("mcp")) {
      if (liste.statut !== 404) ennuis.push(`Claude peut encore se connecter (réponse ${liste.statut})`);
    } else {
      const outils = new Set(liste.json?.result?.tools?.map((t) => t.name));
      if (!outils.size) ennuis.push(`Claude ne reçoit aucun outil (réponse ${liste.statut})`);
      for (const t of MCP_TOOLS) {
        const outil = t.name;
        const coupe = !outilOuvert(t, off, lecture);
        if (coupe === outils.has(outil)) ennuis.push(`l'outil Claude ${outil} est ${coupe ? "encore proposé" : "absent"}`);
        if (coupe) {
          const r = await mcp("tools/call", { name: outil, arguments: {} });
          if (!r.json?.error && !r.json?.result?.isError) ennuis.push(`l'outil Claude ${outil} marche encore`);
        }
      }
    }
  } finally {
    // Le port sert au prochain essai : on attend que ce site soit vraiment arrêté.
    if (p.exitCode === null && p.signalCode === null) {
      const fini = new Promise((ok) => p.once("exit", ok));
      p.kill("SIGKILL");
      await fini;
    }
  }
  console.log(`${ennuis.length ? "✗" : "✓"} ${nom} (${Math.round((Date.now() - depart) / 1000)} s)${ennuis.length ? ` : ${ennuis.length} problème(s)` : ""}`);
  for (const e of ennuis) console.log(`    ${e}`);
  return ennuis;
}

async function main() {
  const hote = new URL(process.env.DATABASE_URL ?? "postgresql://absente").hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hote)) throw new Error("Le robot écrit des exemples dans la base : donne-lui une base jetable sur cette machine (DATABASE_URL).");
  if (!(await prisma.recipe.count())) await loadDemoExamples({ replace: false });
  await ensureBuiltinThemes();
  await prisma.setting.upsert({ where: { key: "mcpToken" }, update: { value: CLE_MCP }, create: { key: "mcpToken", value: CLE_MCP } });
  if (!(await prisma.supplierOrder.count())) {
    const s = await prisma.supplier.findFirstOrThrow({ orderBy: { id: "asc" } });
    await prisma.supplierOrder.create({ data: { supplierId: s.id, date: new Date(), lines: { create: [{ label: "Farine", quantity: 2, unit: "sac" }] } } });
  }
  const ex = await exemples();
  const quoi = { pages: lirePages(ex), actions: lireActions(ex), routes: lireFichiers(ex) };
  console.log(`${quoi.pages.length} pages, ${quoi.actions.length} actions, ${quoi.routes.length} fichiers, ${MODULE_CLES.length} modules.\n`);

  const demandes = process.argv.slice(2).map((a) => a.split(","));
  const essais: string[][] = demandes.length ? demandes : [[], ["lecture"], ...MODULE_CLES.map((m) => [m]), [...MODULE_CLES]];
  const plateforme = fausseplateforme(PORT - 1);
  // Rien d'extérieur au site : le robot ne dépend pas d'Internet.
  const b = await puppeteer.launch({ args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
  const ennuis: string[] = [];
  let suivant = 0;
  await Promise.all(
    Array.from({ length: Math.min(ENSEMBLE, essais.length) }, async (_, i) => {
      while (suivant < essais.length) {
        const m = essais[suivant++];
        const lecture = m.includes("lecture");
        const nom = lecture ? "en lecture seule" : !m.length ? "tout allumé" : m.length === MODULE_CLES.length ? "tout éteint" : `sans ${m.join(", ")}`;
        ennuis.push(...(await essayer(nom, modulesEffectifs(m), lecture, PORT + i, b, quoi)).map((e) => `${nom} : ${e}`));
      }
    }),
  );
  await b.close();
  plateforme.close();
  await prisma.$disconnect();
  console.log(ennuis.length ? `\n${ennuis.length} problème(s) : la mise à jour est bloquée.` : "\nRien ne fuit, rien ne plante.");
  process.exitCode = ennuis.length ? 1 : 0;
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
