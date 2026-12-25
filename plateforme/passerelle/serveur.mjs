// Passerelle de la plateforme RecipeLog : l'API que chaque client (instance)
// appelle pour gérer son équipe, sans jamais voir la clé d'Authentik.
// Contrat : ../connexion.md. Joignable seulement sur le réseau Docker.
import { createServer } from "node:http";
import { ErreurPasserelle, clientParCle, equipe, inviter, retirer, renvoyer } from "./authentik.mjs";
import { annoncesPour } from "./annonces.mjs";
import { ajouterMessage, creerDemande, listerDemandes, marquerLu } from "./support.mjs";
import { noterEtat, quota, relayer, relayerAutre } from "./ia.mjs";
import { modulesPour, noterAnnonce } from "./modules.mjs";

const PORT = Number(process.env.PORT || 8000);

function repondre(res, statut, corps) {
  res.writeHead(statut, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(corps === undefined ? "" : JSON.stringify(corps));
}

async function lireJson(req) {
  let taille = 0;
  const morceaux = [];
  for await (const m of req) {
    taille += m.length;
    if (taille > 48 * 1024) throw new ErreurPasserelle(413, "trop_gros", "Requête trop grosse.");
    morceaux.push(m);
  }
  if (!morceaux.length) return {};
  try {
    return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
  } catch {
    throw new ErreurPasserelle(400, "json_invalide", "Requête illisible.");
  }
}

async function traiter(req, res) {
  const url = new URL(req.url, "http://passerelle");
  const chemin = url.pathname.replace(/\/+$/, "") || "/";
  if (chemin === "/sante") return repondre(res, 200, { ok: true });

  const cle = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const nom = await clientParCle(cle);
  if (!nom) return repondre(res, 401, { error: "cle_invalide", message: "Clé de la passerelle refusée." });

  if (chemin === "/v1/equipe" && req.method === "GET") return repondre(res, 200, await equipe(nom));
  if (chemin === "/v1/equipe" && req.method === "POST") {
    // Module « Utilisateurs » coupé dans le panel : le responsable ne peut inviter personne.
    const droits = await modulesPour(nom);
    if (droits.coupes.includes("utilisateurs")) return repondre(res, 403, { error: "module", message: "Les utilisateurs ne sont pas compris dans ta formule RecipeLog." });
    if (droits.lecture) return repondre(res, 403, { error: "lecture_seule", message: "Ton RecipeLog est en lecture seule : tu ne peux pas inviter pour l'instant." });
    const { email, nom: nomAffiche } = await lireJson(req);
    return repondre(res, 201, await inviter(nom, email, nomAffiche));
  }
  // Maintenance et bandeaux (lot 6) : lus par l'appli toutes les 30 secondes.
  if (chemin === "/v1/annonces" && req.method === "GET") return repondre(res, 200, await annoncesPour(nom));
  // Fiche de droits du client (modules et limites). En la demandant, son site annonce ce que sa version connaît.
  if (chemin === "/v1/modules" && req.method === "GET") {
    await noterAnnonce(nom, req.headers).catch((e) => console.error(`Annonce de ${nom} pas gardée : ${e.message}`));
    return repondre(res, 200, await modulesPour(nom));
  }
  // Lecture des factures par IA (lot 7) : quota du mois, et relais vers Claude avec la clé de la plateforme.
  if (chemin === "/v1/ia/quota" && req.method === "GET") return repondre(res, 200, await quota(nom));
  if (chemin === "/v1/ia/anthropic/v1/messages" && req.method === "POST") return relayer(nom, req, res, url.search);
  if (chemin === "/v1/ia/openai/v1/responses" && req.method === "POST") return relayerAutre(nom, req, res, "openai");
  // Gemini : en un bloc (generateContent) ou en continu (streamGenerateContent?alt=sse, longues mercuriales).
  const g = chemin.match(/^\/v1\/ia\/gemini\/v1beta\/models\/([A-Za-z0-9._-]{1,100}):(generateContent|streamGenerateContent)$/);
  if (g && req.method === "POST") return relayerAutre(nom, req, res, "gemini", g[1], g[2] === "streamGenerateContent");
  // Support : « Signaler un problème » depuis l'appli (le client est celui de la clé).
  if (chemin === "/v1/support" && req.method === "POST") return repondre(res, 201, { demande: await creerDemande(nom, await lireJson(req)) });
  if (chemin === "/v1/support" && req.method === "GET") return repondre(res, 200, { demandes: await listerDemandes(nom, url.searchParams.get("email") ?? "") });
  const s = chemin.match(/^\/v1\/support\/([0-9a-f-]+)\/(messages|lu)$/);
  if (s && req.method === "POST") {
    const corps = await lireJson(req);
    if (s[2] === "messages") return repondre(res, 200, { demande: await ajouterMessage(nom, s[1], corps) });
    return repondre(res, 200, { demande: await marquerLu(nom, s[1], corps.email) });
  }
  const m = chemin.match(/^\/v1\/equipe\/([^/]+)(\/invitation)?$/);
  if (m) {
    const email = decodeURIComponent(m[1]);
    if (!m[2] && req.method === "DELETE") {
      await retirer(nom, email);
      return repondre(res, 204);
    }
    if (m[2] && req.method === "POST") return repondre(res, 200, await renvoyer(nom, email));
  }
  return repondre(res, 404, { error: "introuvable", message: "Adresse inconnue de la passerelle." });
}

createServer((req, res) => {
  const debut = Date.now();
  traiter(req, res)
    .catch((e) => {
      if (e instanceof ErreurPasserelle) {
        if (e.statut >= 500) console.error(e.message);
        const { detail, ...extra } = e.extra ?? {};
        return repondre(res, e.statut >= 400 && e.statut < 600 ? e.statut : 500, { error: e.code, message: e.message, ...extra });
      }
      console.error(e);
      repondre(res, 500, { error: "erreur", message: "Erreur interne de la passerelle." });
    })
    .finally(() => {
      if (req.url !== "/sante") console.log(`${req.method} ${req.url?.replace(/\/v1\/equipe\/[^/]+/, "/v1/equipe/…")} ${res.statusCode} ${Date.now() - debut}ms`);
    });
}).listen(PORT, () => {
  console.log(`Passerelle RecipeLog sur le port ${PORT}.`);
  void noterEtat();
});
