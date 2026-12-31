/**
 * RecipeLog, version du hub (branche « hub ») : la façade.
 *
 * La Passerelle de super-nono.cc envoie chaque requête ici (port PORT, 3000 par défaut). Ce petit serveur :
 *   1. branche le kit Node du hub (passerelle-kit.ts) : vérification de la Passerelle, interface commune
 *      (/commun/v1/), Paramètres communs, /sante, /statut, Quoi de neuf, journal des erreurs, mises à jour,
 *      manifeste et icônes ;
 *   2. lance RecipeLog (Next.js, .next/standalone/server.js) sur 127.0.0.1:NEXT_PORT, et lui passe tout le
 *      reste, avec la personne vérifiée dans des en-têtes signés (src/lib/auth/hub.ts).
 *
 * Claude (MCP), le robot CookLog et les fiches OAuth ne passent PAS par le kit : RecipeLog a son propre
 * guichet OAuth et ses propres clés (chemins publics, vérifiés dans Next.js).
 *
 * Lancer : node hub/serveur.ts (Node 22.18 ou plus). Les fichiers passerelle-*.ts viennent du hub :
 * l'agent les remplace à chaque mise à jour, ne jamais les modifier ici.
 */

import express from "express";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { creerKit, ErreurOutil } from "./passerelle-kit.ts";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = join(ICI, "..");
const PORT = Number(process.env.PORT ?? 3000);
const NEXT_PORT = Number(process.env.NEXT_PORT ?? 3001);
/** Clé tirée à chaque démarrage : seule cette façade peut parler à Next.js (RECIPELOG_FRONT_CLE). */
const CLE_FACADE = randomBytes(32).toString("base64url");

/** Chemins publics de RecipeLog (aucune personne connectée) : à ouvrir aussi dans le hub, fiche du site. */
export const CHEMINS_RECIPELOG = [
  "/api/mcp", // Claude : clé secrète ou jeton OAuth de RecipeLog
  "/api/mcp/oauth/inscription",
  "/api/mcp/oauth/jeton",
  "/api/mcp/oauth/ressource",
  "/api/mcp/oauth/serveur",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
  "/api/cooklog", // le robot CookLog : sa clé à lui
  "/share", // les recettes partagées par lien (si le partage est allumé)
];

// ------------------------------------------------------------------ Next.js, lancé et surveillé ici
let next: ChildProcess | null = null;
let arret = false;
/** Où Next.js demande l'IA du hub (serveur « interne » plus bas), connue avant de le lancer. */
let adresseInterne = "";

function lancerNext() {
  const serveur = join(RACINE, ".next", "standalone", "server.js");
  if (!existsSync(serveur)) {
    console.error(`RecipeLog n'est pas construit (${serveur} manquant) : lance hub/installer.sh.`);
    process.exit(1);
  }
  next = spawn(process.execPath, [serveur], {
    cwd: RACINE,
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(NEXT_PORT),
      HOSTNAME: "127.0.0.1",
      RECIPELOG_AUTH_MODE: "hub",
      RECIPELOG_FRONT_CLE: CLE_FACADE,
      RECIPELOG_FACADE_URL: adresseInterne,
    },
  });
  next.on("exit", (code, signal) => {
    if (arret) return;
    // Next.js s'est arrêté : on s'arrête aussi, systemd relance le tout proprement.
    console.error(`RecipeLog (Next.js) s'est arrêté (${signal ?? code}) : arrêt de la façade.`);
    process.exit(1);
  });
}

function arreter() {
  arret = true;
  next?.kill("SIGTERM");
  setTimeout(() => process.exit(0), 5000).unref();
  next?.on("exit", () => process.exit(0));
}
process.on("SIGTERM", arreter);
process.on("SIGINT", arreter);

// ------------------------------------------------------------------ passage vers Next.js
const SAUTS = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);

type Personne = { email: string; nom: string; admin: boolean } | null;

/**
 * Fiches OAuth imposées par les normes (/.well-known/…) : servies par /api/mcp/oauth/…. La réécriture se fait
 * ici, pas dans le middleware de Next.js : derrière la Passerelle (X-Forwarded-Proto: https), Next.js
 * essaierait de se rappeler lui-même en https.
 */
const WELL_KNOWN: [string, string][] = [
  ["/.well-known/oauth-protected-resource", "/api/mcp/oauth/ressource"],
  ["/.well-known/oauth-authorization-server", "/api/mcp/oauth/serveur"],
];
function cheminPourNext(url: string): string {
  for (const [prefixe, cible] of WELL_KNOWN) {
    if (url === prefixe || url.startsWith(`${prefixe}/`) || url.startsWith(`${prefixe}?`)) {
      const q = url.indexOf("?");
      return cible + (q >= 0 ? url.slice(q) : "");
    }
  }
  return url;
}

function versNext(req: express.Request, res: express.Response, personne: Personne) {
  const entetes: http.OutgoingHttpHeaders = {};
  for (const [nom, valeur] of Object.entries(req.headers)) {
    const n = nom.toLowerCase();
    // Rien de ce qui commence par x-recipelog- ne vient de dehors : c'est la façade qui le pose.
    if (SAUTS.has(n) || n.startsWith("x-recipelog-")) continue;
    entetes[n] = valeur;
  }
  entetes["x-recipelog-front"] = CLE_FACADE;
  if (personne) {
    entetes["x-recipelog-email"] = personne.email;
    entetes["x-recipelog-nom"] = encodeURIComponent(personne.nom);
    entetes["x-recipelog-admin"] = personne.admin ? "1" : "0";
  }
  if (!entetes["x-forwarded-host"] && req.headers.host) entetes["x-forwarded-host"] = req.headers.host;
  if (!entetes["x-forwarded-proto"]) entetes["x-forwarded-proto"] = "https";

  const envoi = http.request(
    { host: "127.0.0.1", port: NEXT_PORT, method: req.method, path: cheminPourNext(req.originalUrl), headers: entetes },
    (reponse) => {
      const retour: http.OutgoingHttpHeaders = {};
      for (const [nom, valeur] of Object.entries(reponse.headers)) if (!SAUTS.has(nom)) retour[nom] = valeur;
      res.writeHead(reponse.statusCode ?? 502, retour);
      reponse.pipe(res);
    },
  );
  envoi.on("error", () => {
    if (res.headersSent) return res.destroy();
    res.status(503).set({ "Retry-After": "10", "Cache-Control": "no-store" }).type("text/plain")
      .send("RecipeLog démarre, réessaie dans quelques secondes.");
  });
  req.on("aborted", () => envoi.destroy());
  req.pipe(envoi);
}

/** Next.js répond-il, base de données comprise ? */
function nextEnForme(): Promise<boolean> {
  return new Promise((ok) => {
    const r = http.get(
      { host: "127.0.0.1", port: NEXT_PORT, path: "/api/health?db=1", headers: { "x-recipelog-front": CLE_FACADE }, timeout: 8000 },
      (rep) => { rep.resume(); ok(rep.statusCode === 200); },
    );
    r.on("timeout", () => r.destroy());
    r.on("error", () => ok(false));
  });
}

// ------------------------------------------------------------------ l'application
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", "loopback, uniquelocal");

// Le commit construit qui tourne en ce moment (écrit par hub/installer.sh), lu une fois au démarrage.
const COMMIT = (() => { try { return readFileSync(join(RACINE, ".next", "BUILD_COMMIT"), "utf8").trim(); } catch { return ""; } })();

// Avant le kit : la santé (l'agent la lit après chaque mise à jour, Next.js et la base compris).
app.get("/sante", async (_req, res) => {
  const ok = await nextEnForme();
  if (COMMIT) res.set("X-RecipeLog-Commit", COMMIT);
  res.status(ok ? 200 : 503).type("text/plain").set("Cache-Control", "no-store").send(ok ? "ok" : "RecipeLog ne répond pas");
});

// Avant le kit : les chemins publics de RecipeLog vont droit à Next.js, qui vérifie lui-même clé ou jeton.
const public_ = (chemin: string) =>
  CHEMINS_RECIPELOG.some((p) => chemin === p || chemin.startsWith(`${p}/`)) && chemin !== "/api/mcp/oauth/autoriser";
app.use((req, res, nextFn) => (public_(req.path) ? versNext(req, res, null) : nextFn()));

// Avant le kit (son guichet MCP, coupé ici, répondrait 404) : la page « Autoriser Claude ? » de RecipeLog.
// Elle n'est pas publique : la Passerelle connecte la personne avant, et la façade vérifie sa clé.
app.all("/api/mcp/oauth/autoriser", (req, res) => {
  const u = kit.utilisateur(req);
  if (!u) return res.status(401).type("text/plain").send("Passe par la Passerelle pour ouvrir RecipeLog.");
  versNext(req, res, { email: u.email, nom: u.nom, admin: kit.estAdmin(req) });
});

// Mes données, import : une copie complète (photos comprises) dépasse les 2 Mo que lit le kit. Lue ici, et seulement
// pour le hub ou l'administrateur déjà vérifiés ; le kit refait ensuite tous ses contrôles.
const grosJson = express.json({ limit: "100mb" });
app.post("/api/commun/donnees/import", (req, res, nextFn) => (kit.hub(req) || (kit.utilisateur(req) && kit.estAdmin(req)) ? grosJson(req, res, nextFn) : nextFn()));

const kit = creerKit(app, {
  id: "recipelog",
  nom: "RecipeLog",
  identite: "seul",
  racine: RACINE,
  donnees: join(RACINE, "data", "kit"),
  nouveautes: "nouveautes.json",
  icones: join(RACINE, "hub", "icones"),
  // RecipeLog garde son propre connecteur Claude (une centaine d'outils, guichet OAuth à lui).
  modules: { mcp: false },
  publics: CHEMINS_RECIPELOG,
});

// ------------------------------------------------------------------ Mes données : toute la base et tous les fichiers
async function donneesNext(corps?: unknown): Promise<any> {
  const r = await fetch(`http://127.0.0.1:${NEXT_PORT}/api/hub/donnees`, {
    method: corps === undefined ? "GET" : "POST",
    headers: { "x-recipelog-front": CLE_FACADE, "x-recipelog-interne": "1", "Content-Type": "application/json" },
    body: corps === undefined ? undefined : JSON.stringify(corps),
    signal: AbortSignal.timeout(6 * 60_000),
  });
  const d: any = await r.json();
  if (r.status === 422) throw new ErreurOutil(d.refus);
  if (!r.ok) throw new Error(`Mes données : RecipeLog a répondu ${r.status}.`);
  return d;
}
kit.donnees(() => donneesNext(), async (donnees, confirmer) => (await donneesNext({ donnees, confirmer })).texte);

// ------------------------------------------------------------------ l'IA du hub et le journal des erreurs, pour Next.js
// Un serveur à part, sur cette machine seulement et sur un port tiré au hasard : aucune adresse du site n'y mène.
const cleAttendue = Buffer.from(CLE_FACADE);
const interne = express();
interne.disable("x-powered-by");
interne.use((req, res, nextFn) => {
  const recue = Buffer.from(String(req.headers["x-recipelog-front"] ?? ""));
  if (recue.length !== cleAttendue.length || !timingSafeEqual(recue, cleAttendue)) return res.status(404).end();
  nextFn();
});
// Une panne qui se répète ne doit pas remplir le journal : 60 lignes par minute au plus.
let minute = 0, notees = 0;
interne.post("/erreur", express.json({ limit: "100kb" }), (req, res) => {
  const ici = Math.floor(Date.now() / 60_000);
  if (ici !== minute) { minute = ici; notees = 0; }
  const { message, detail, chemin } = req.body ?? {};
  if (message && notees++ < 60) kit.noterErreur(String(message), String(detail ?? ""), String(chemin ?? ""));
  res.json({ ok: true });
});
interne.post("/ia", express.json({ limit: "30mb" }), async (req, res) => {
  const { consigne, texte, images, schema, usage } = req.body ?? {};
  try {
    const r = await kit.ia(String(consigne ?? ""), { texte, schema, usage, images: (images ?? []).map((i: string) => Buffer.from(i, "base64")) });
    res.json({ ok: r.ok, donnees: r.donnees, raison: r.raison, message: r.message });
  } catch (e) {
    console.error("IA du hub :", e instanceof Error ? e.message : e);
    res.json({ ok: false, raison: "erreur", message: "L'IA du hub n'a pas répondu." });
  }
});

// La barre est dessinée par le hub : RecipeLog donne seulement ses pages, dans l'ordre (charte 24). « page » : le menu
// allumé, posé par src/components/hub/Commun.tsx. Les dossiers de recettes s'ajoutent en dessous, depuis la page.
// Même ordre et mêmes noms que le menu de l'ancien RecipeLog (beta-instance) ; les 4 onglets du téléphone aussi.
kit.menu({ nom: "Accueil", adresse: "/", icone: "home", onglet: true });
kit.menu({ nom: "Recettes", adresse: "/recipes", icone: "bookmark", onglet: true });
kit.menu({ nom: "Favoris", adresse: "/favorites", icone: "star" });
kit.menu({ nom: "Historique", adresse: "/history", icone: "clock" });
kit.menu({ nom: "Cahiers", adresse: "/cookbooks", icone: "layers", onglet: true });
kit.menu({ nom: "Courses", adresse: "/shopping", icone: "listplus", onglet: true });
kit.menu({ nom: "Production", adresse: "/production", icone: "checks" });
kit.menu({ nom: "Ingrédients", adresse: "/settings/ingredients", icone: "grid", page: "ingredients" });
kit.menu({ nom: "Prix fournisseurs", adresse: "/fournisseurs", icone: "chart" });
kit.menu({ nom: "Factures", adresse: "/factures", icone: "ticket" });
kit.menu({ nom: "Commandes", adresse: "/fournisseurs/commandes", icone: "mail", page: "commandes" });
kit.menu({ nom: "Thèmes PDF", adresse: "/settings/themes", icone: "palette", page: "themes" });

// ------------------------------------------------------------------ Paramètres (charte 3)
// Une seule page, dessinée par le hub. Les écrans riches de RecipeLog (dossiers, thèmes PDF, robot…) restent ses pages,
// ouvertes depuis ces sections. Apparence, version, mise à jour, données et journal viennent du kit.
type Ligne = { nom: string; sous: string; adresse: string; icone: string };
const SECTIONS: { id: string; titre: string; icone: string; sous: string; intro: string; lignes: Ligne[] }[] = [
  {
    id: "recettes", titre: "Recettes", icone: "bookmark", sous: "Dossiers, ingrédients, PDF",
    intro: "Ce qui sert à ranger tes recettes, à calculer leur coût et à les imprimer.",
    lignes: [
      { nom: "Dossiers", sous: "Une recette dans un dossier au plus", adresse: "/settings/folders", icone: "layers" },
      { nom: "Catégories", sous: "Des étiquettes libres", adresse: "/settings/categories", icone: "list" },
      { nom: "Ingrédients", sous: "Allergènes, poids, doublons", adresse: "/settings/ingredients", icone: "grid" },
      { nom: "Prix des ingrédients", sous: "Pour le coût de revient", adresse: "/settings/ingredients/prix", icone: "chart" },
      { nom: "Thèmes PDF", sous: "Couleurs, polices et mise en page", adresse: "/settings/themes", icone: "palette" },
    ],
  },
  {
    id: "achats", titre: "Achats et ventes", icone: "ticket", sous: "Fournisseurs, factures, marges",
    intro: "Tes fournisseurs, la lecture des factures et la marge des produits que tu vends.",
    lignes: [
      { nom: "Mes fournisseurs", sous: "Créer, renommer, corriger leurs produits", adresse: "/fournisseurs/liste", icone: "users" },
      { nom: "Lecture des factures", sous: "Par l'IA du hub ou par Claude", adresse: "/settings/ia", icone: "sparkle" },
      { nom: "Produits vendus", sous: "La marge de chaque produit", adresse: "/produits-vendus", icone: "chart" },
    ],
  },
  {
    id: "cooklog", titre: "Robot CookLog", icone: "wrench", sous: "Relier le Monsieur Cuisine",
    intro: "Relier le robot en scannant son QR code, choisir ce qu'il a le droit de faire, tes raccourcis.",
    lignes: [{ nom: "Robot et raccourcis", sous: "Droits, télécommande, raccourcis", adresse: "/settings/cooklog", icone: "gear" }],
  },
  {
    id: "claude-recettes", titre: "Claude", icone: "chat", sous: "Brancher Claude sur RecipeLog",
    intro: "Claude peut lire et gérer tes recettes, tes fournisseurs et tes factures, avec ton accord.",
    lignes: [
      { nom: "Accès de Claude", sous: "L'adresse à lui donner, ses outils", adresse: "/settings/mcp", icone: "chat" },
      { nom: "Recettes depuis une vidéo", sous: "TikTok, Instagram ou un lien", adresse: "/settings/import-video", icone: "film" },
    ],
  },
  {
    id: "fichiers", titre: "Importer et exporter des recettes", icone: "upload", sous: "JSON, Recipe Keeper, tableaux",
    intro: "Pour échanger des recettes. La copie complète du site est dans « Mes données ».",
    lignes: [
      { nom: "Exporter", sous: "Des recettes dans un fichier, tes achats en tableau", adresse: "/settings/export", icone: "download" },
      { nom: "Import JSON", sous: "Un fichier JSON, ou un livre converti par une IA", adresse: "/settings/import-json", icone: "upload" },
      { nom: "Import Recipe Keeper", sous: "Sauvegarde ZIP, HTML ou CSV", adresse: "/settings/import-recipekeeper", icone: "upload" },
    ],
  },
];
for (const { lignes: _lignes, ...s } of SECTIONS) kit.section({ ...s, libre: true, admin: true });

app.get("/parametres", (req, res) => {
  // Sections réservées aux admins par le kit (son défaut) : les autres ne reçoivent pas leurs adresses non plus.
  const lignes = kit.estAdmin(req) ? Object.fromEntries(SECTIONS.map((s) => [s.id, s.lignes])) : {};
  res.type("html").set("Cache-Control", "no-store").send(`<!doctype html>
<html lang="fr" data-accent-defaut="lavande">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Paramètres · RecipeLog</title>
  <link rel="stylesheet" href="/commun/v1/commun.css">
  <script src="/commun/v1/commun.js"></script>
  <script>
    const LIGNES = ${JSON.stringify(lignes)};
    for (const [id, lignes] of Object.entries(LIGNES)) window.Commun && Commun.section(id, (el) => {
      el.innerHTML = '<div class="liste-r">' + lignes.map((l) => '<a class="li" href="' + l.adresse + '"><span class="li-ic"><svg class="i" aria-hidden="true"><use href="/commun/v1/icones.svg#i-' + l.icone + '"/></svg></span><span class="tx">' + l.nom + '<small>' + l.sous + '</small></span><svg class="i s18 muted" aria-hidden="true"><use href="/commun/v1/icones.svg#i-chev"/></svg></a>').join("") + "</div>";
    });
  </script>
  <script>
    // Comme sur les pages de RecipeLog (src/components/hub/Commun.tsx) : les dossiers et leurs couleurs dans le menu de
    // gauche, les nombres des menus, la recherche de RecipeLog (Ctrl K). Lu dans /api/hub/barre.
    fetch("/api/hub/barre", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d || !window.Commun) return;
      const R = window.Encre && Encre.recherche;
      if (R) {
        R.placeholder = "Une recette, un ingrédient, un fournisseur…";
        R.raccourcis = d.raccourcis;
        R.chercher = (texte, { signal }) => fetch("/api/search?format=hub&q=" + encodeURIComponent(texte), { signal }).then((r) => (r.ok ? r.json() : []));
      }
      if (matchMedia("(min-width: 1000px)").matches) for (const [page, n] of Object.entries(d.menus || {})) Commun.pastille(page, n);
      if (d.dossiers) {
        const style = document.createElement("style");
        style.textContent = d.css;
        document.head.append(style);
        Commun.groupe("Dossiers", d.dossiers, { bouton: { attribut: "data-nouveau-dossier", titre: "Nouveau dossier" }, vide: "Aucun dossier" });
      } else Commun.pastille("recherche", 0);
    }).catch(() => {});
    document.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest("[data-nouveau-dossier]")) location.assign("/settings/folders?nouveau=1");
    });
  </script>
</head>
<body data-page="parametres">
<div class="app"><div class="main"><main class="pages"><section class="page on">
  <div class="page-h"><h1 class="page-t">Paramètres</h1></div>
  <div data-commun-parametres></div>
</section></main></div></div>
</body>
</html>`);
});

// Tout le reste : RecipeLog (Next.js), avec la personne vérifiée par le kit.
app.use((req, res) => {
  const u = kit.utilisateur(req);
  versNext(req, res, u ? { email: u.email, nom: u.nom, admin: kit.estAdmin(req) } : null);
});

kit.terminer();

const serveurInterne = interne.listen(0, "127.0.0.1", () => {
  adresseInterne = `http://127.0.0.1:${(serveurInterne.address() as { port: number }).port}`;
  lancerNext();
});
const serveur = app.listen(PORT, () => console.log(`RecipeLog (hub) écoute sur le port ${PORT}, Next.js sur 127.0.0.1:${NEXT_PORT}.`));
// Les grosses mercuriales prennent du temps à envoyer : pas de coupure à 5 min.
serveur.requestTimeout = 15 * 60 * 1000;
serveur.headersTimeout = 70 * 1000;
