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
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { creerKit } from "./passerelle-kit.ts";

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

// Avant le kit : la santé (l'agent la lit après chaque mise à jour, Next.js et la base compris).
app.get("/sante", async (_req, res) => {
  const ok = await nextEnForme();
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

// La barre est dessinée par le hub : RecipeLog donne seulement ses pages, dans l'ordre (charte 24).
kit.menu({ nom: "Accueil", adresse: "/", icone: "home", onglet: true });
kit.menu({ nom: "Recettes", adresse: "/recipes", icone: "lib", onglet: true });
kit.menu({ nom: "Cahiers", adresse: "/cookbooks", icone: "layers", onglet: true });
kit.menu({ nom: "Courses", adresse: "/shopping", icone: "listplus", onglet: true });
kit.menu({ nom: "Production", adresse: "/production", icone: "list" });
kit.menu({ nom: "Favoris", adresse: "/favorites", icone: "star" });
kit.menu({ nom: "Historique", adresse: "/history", icone: "clock" });
kit.menu({ nom: "Fournisseurs", adresse: "/fournisseurs", icone: "chart", groupe: "Achats" });
kit.menu({ nom: "Commandes", adresse: "/fournisseurs/commandes", icone: "mail", groupe: "Achats" });
kit.menu({ nom: "Factures", adresse: "/factures", icone: "ticket", groupe: "Achats" });
kit.menu({ nom: "Ingrédients", adresse: "/settings/ingredients", icone: "grid", groupe: "Ranger" });
kit.menu({ nom: "Thèmes PDF", adresse: "/settings/themes", icone: "palette", groupe: "Ranger" });
kit.menu({ nom: "Réglages de RecipeLog", adresse: "/settings", icone: "gear", groupe: "Ranger" });

// Paramètres communs (charte 3) : dessinés par l'interface commune du hub.
app.get("/parametres", (_req, res) => {
  res.type("html").set("Cache-Control", "no-store").send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Paramètres · RecipeLog</title>
  <link rel="stylesheet" href="/commun/v1/commun.css">
  <script src="/commun/v1/commun.js"></script>
</head>
<body data-page="parametres">
<div class="app">
  <div class="main">
    <main class="pages">
      <section class="page on">
        <div class="page-h"><h1 class="page-t">Paramètres</h1></div>
        <section class="carte">
          <h2 class="sec-t">RecipeLog <button type="button" class="q" data-t="Réglages de RecipeLog" data-d="Dossiers, catégories, ingrédients, thèmes PDF, Claude, CookLog et le reste : tout ce qui est propre à RecipeLog est dans ses réglages." aria-label="Aide">?</button></h2>
          <p><a class="btn pri sm" href="/settings">Ouvrir les réglages de RecipeLog</a></p>
        </section>
        <div data-commun-parametres></div>
      </section>
    </main>
  </div>
</div>
</body>
</html>`);
});

// Tout le reste : RecipeLog (Next.js), avec la personne vérifiée par le kit.
app.use((req, res) => {
  const u = kit.utilisateur(req);
  versNext(req, res, u ? { email: u.email, nom: u.nom, admin: kit.estAdmin(req) } : null);
});

kit.terminer();

lancerNext();
const serveur = app.listen(PORT, () => console.log(`RecipeLog (hub) écoute sur le port ${PORT}, Next.js sur 127.0.0.1:${NEXT_PORT}.`));
// Les grosses mercuriales prennent du temps à envoyer : pas de coupure à 5 min.
serveur.requestTimeout = 15 * 60 * 1000;
serveur.headersTimeout = 70 * 1000;
