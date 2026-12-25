// Connexion de Claude au panel admin (MCP) par OAuth.
//
// Le panel joue lui-même le « serveur d'autorisation » de son point d'accès /mcp, comme les
// sites des clients (src/lib/mcp/oauth.ts sur beta-instance) :
//   1. Claude lit /.well-known/oauth-protected-resource puis /.well-known/oauth-authorization-server ;
//   2. il s'inscrit : CIMD (son client_id est l'adresse de sa fiche publique) ou DCR
//      (POST /oauth/inscription : le client_id rendu contient sa fiche, signée) ;
//   3. il envoie Noë sur /oauth/autoriser : connexion habituelle du panel (Authentik, groupe
//      super-admins), puis page « Autoriser Claude à piloter le panel ? » ;
//   4. il échange le code (PKCE obligatoire) contre un jeton d'accès (1 h) et un jeton de
//      renouvellement (30 jours) sur /oauth/jeton.
//
// Rien n'est rangé pour les clients et les jetons : tout est signé (HMAC) avec une clé tirée de
// PANEL_SESSION_SECRET, distincte de celle des cookies. Pour tout couper : « Déconnecter Claude »
// (page Claude du panel) change la « génération » gardée par le moteur, ce qui invalide d'un coup
// tous les jetons déjà donnés.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const PORTEE = "panel";
export const DUREE_ACCES = 60 * 60;
export const DUREE_RENOUVELLEMENT = 30 * 24 * 60 * 60;
const DUREE_CODE = 5 * 60;
const DUREE_ACCORD = 10 * 60;
const DUREE_CLIENT = 100 * 365 * 24 * 60 * 60;
const P_ACCES = "rpa_";
const P_RENOUV = "rpr_";
const P_CLIENT = "rpc_";

const maintenant = () => Math.floor(Date.now() / 1000);

/** Clé propre à OAuth, jamais celle des cookies du panel. */
export const cleOauth = (secret) => createHmac("sha256", secret).update("recipelog-panel-mcp-oauth-v1").digest("base64url");

export function adresses(base) {
  return {
    ressource: `${base}/mcp`,
    ficheRessource: `${base}/.well-known/oauth-protected-resource/mcp`,
    autoriser: `${base}/oauth/autoriser`,
    jeton: `${base}/oauth/jeton`,
    inscription: `${base}/oauth/inscription`,
  };
}

/** RFC 9728 : fiche de la ressource protégée (le point d'accès MCP du panel). */
export function ficheRessource(base) {
  return {
    resource: adresses(base).ressource,
    authorization_servers: [base],
    scopes_supported: [PORTEE],
    bearer_methods_supported: ["header"],
    resource_name: "Panel RecipeLog",
  };
}

/** RFC 8414 : fiche du serveur d'autorisation. */
export function ficheServeur(base) {
  const a = adresses(base);
  return {
    issuer: base,
    authorization_endpoint: a.autoriser,
    token_endpoint: a.jeton,
    registration_endpoint: a.inscription,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: [PORTEE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** En-tête WWW-Authenticate d'une réponse 401 de /mcp. */
export function enteteRefus(base, invalide) {
  const morceaux = [`resource_metadata="${adresses(base).ficheRessource}"`, `scope="${PORTEE}"`];
  if (invalide) morceaux.unshift(`error="invalid_token"`);
  return `Bearer ${morceaux.join(", ")}`;
}

// ------------------------------------------------------------ valeurs signées
export function signer(obj, cle) {
  const corps = Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${corps}.${createHmac("sha256", cle).update(corps).digest("base64url")}`;
}
export function relire(valeur, cle, type) {
  if (typeof valeur !== "string" || valeur.length > 6000) return null;
  const [corps, sig, ...reste] = valeur.split(".");
  if (!corps || !sig || reste.length) return null;
  if (!egal(sig, createHmac("sha256", cle).update(corps).digest("base64url"))) return null;
  try {
    const o = JSON.parse(Buffer.from(corps, "base64url").toString("utf8"));
    if (!o || o.t !== type || typeof o.exp !== "number" || o.exp < maintenant()) return null;
    return o;
  } catch {
    return null;
  }
}
const scelle = (prefixe, obj, cle) => prefixe + signer(obj, cle);
const descelle = (brut, prefixe, type, cle) => (typeof brut === "string" && brut.startsWith(prefixe) ? relire(brut.slice(prefixe.length), cle, type) : null);
function egal(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
const erreur = (error, error_description) => ({ error, error_description });

// ------------------------------------------------------------ applications (clients OAuth)
const surLaMachine = (h) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";

/** Adresse de retour acceptable : https, ou http sur la machine même (Claude Code, appli de bureau). */
export function retourValable(brut) {
  if (typeof brut !== "string" || brut.length > 2000) return false;
  let u;
  try {
    u = new URL(brut);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && surLaMachine(u.hostname));
}

/** Adresse exactement déclarée ; sur la machine même, le port peut changer (RFC 8252). */
export function retourPermis(client, donne) {
  if (client.retours.includes(donne)) return true;
  let g;
  try {
    g = new URL(donne);
  } catch {
    return false;
  }
  if (g.protocol !== "http:" || !surLaMachine(g.hostname)) return false;
  return client.retours.some((r) => {
    try {
      const u = new URL(r);
      return u.protocol === "http:" && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
    } catch {
      return false;
    }
  });
}

const nomPropre = (brut, defaut) => {
  const s = typeof brut === "string" ? brut.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  return (s || defaut).slice(0, 80);
};
export const secretClient = (clientId, cle) => createHmac("sha256", cle).update(`secret:${clientId}`).digest("base64url");

/** RFC 7591 : inscription automatique (DCR). Le client_id contient sa fiche, signée. */
export function inscrire(corps, cle) {
  if (!corps || typeof corps !== "object") return { ok: false, erreur: erreur("invalid_client_metadata", "Fiche de l'application illisible.") };
  const retours = Array.isArray(corps.redirect_uris) ? corps.redirect_uris : [];
  if (!retours.length || retours.length > 10 || !retours.every(retourValable)) {
    return { ok: false, erreur: erreur("invalid_redirect_uri", "Adresses de retour manquantes ou refusées (https, ou http sur la machine même).") };
  }
  const types = Array.isArray(corps.grant_types) ? corps.grant_types : ["authorization_code"];
  if (!types.every((g) => g === "authorization_code" || g === "refresh_token")) {
    return { ok: false, erreur: erreur("invalid_client_metadata", "Seuls authorization_code et refresh_token sont pris en charge.") };
  }
  const methode = typeof corps.token_endpoint_auth_method === "string" ? corps.token_endpoint_auth_method : "client_secret_basic";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(methode)) {
    return { ok: false, erreur: erreur("invalid_client_metadata", "Méthode d'authentification non prise en charge.") };
  }
  const nom = nomPropre(corps.client_name, new URL(retours[0]).host);
  const date = maintenant();
  const clientId = scelle(P_CLIENT, { t: "client", n: nom, r: retours, m: methode, iat: date, exp: date + DUREE_CLIENT }, cle);
  const reponse = {
    client_id: clientId,
    client_id_issued_at: date,
    client_name: nom,
    redirect_uris: retours,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: methode,
    scope: PORTEE,
  };
  if (methode !== "none") Object.assign(reponse, { client_secret: secretClient(clientId, cle), client_secret_expires_at: 0 });
  return { ok: true, reponse };
}

export function estAdresseFiche(id) {
  if (typeof id !== "string" || !id.startsWith("https://") || id.length > 2000) return false;
  try {
    const u = new URL(id);
    return u.pathname !== "/" && !u.hash && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Adresse IP privée, locale ou réservée : jamais appelée par le panel. */
export function adressePrivee(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s.startsWith("::ffff:")) return adressePrivee(s.slice(7));
    return s === "::" || s === "::1" || /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

/** Lit la fiche publique d'une application (CIMD), sans jamais toucher le réseau interne. */
export async function lireFicheClient(adresse) {
  const u = new URL(adresse);
  if (u.protocol !== "https:" || (u.port && u.port !== "443")) throw new Error("adresse https attendue");
  const hote = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hote) || hote === "localhost" || /\.(local|internal|lan|home|localhost)$/i.test(hote) || !hote.includes(".")) throw new Error("adresse refusée");
  const ips = await lookup(hote, { all: true });
  if (!ips.length || ips.some((a) => adressePrivee(a.address))) throw new Error("adresse refusée");
  const r = await fetch(adresse, { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const texte = await r.text();
  if (texte.length > 20000) throw new Error("fiche trop grande");
  return JSON.parse(texte);
}

const fichesLues = new Map();

/** Retrouve une application : fiche signée (DCR) ou fiche publique lue à son adresse (CIMD). */
export async function trouverClient(clientId, cle, lire = lireFicheClient) {
  if (typeof clientId !== "string" || !clientId) return { ok: false, erreur: erreur("invalid_client", "client_id manquant.") };
  if (clientId.startsWith(P_CLIENT)) {
    const v = descelle(clientId, P_CLIENT, "client", cle);
    if (!v || !Array.isArray(v.r) || typeof v.n !== "string") return { ok: false, erreur: erreur("invalid_client", "Application inconnue : reconnecte-la depuis Claude.") };
    return { ok: true, client: { clientId, nom: v.n, retours: v.r.filter((x) => typeof x === "string"), methode: v.m, fiche: null } };
  }
  if (!estAdresseFiche(clientId)) return { ok: false, erreur: erreur("invalid_client", "client_id non reconnu.") };
  const garde = fichesLues.get(clientId);
  if (garde && Date.now() - garde.date < 10 * 60 * 1000) return { ok: true, client: garde.client };
  let d;
  try {
    d = (await lire(clientId)) ?? {};
  } catch (e) {
    return { ok: false, erreur: erreur("invalid_client", `Fiche de l'application illisible (${e.message}).`) };
  }
  if (d.client_id !== clientId) return { ok: false, erreur: erreur("invalid_client", "La fiche de l'application ne porte pas son propre client_id.") };
  const retours = Array.isArray(d.redirect_uris) ? d.redirect_uris.filter(retourValable) : [];
  if (!retours.length) return { ok: false, erreur: erreur("invalid_client", "La fiche de l'application n'a aucune adresse de retour valable.") };
  if ((d.token_endpoint_auth_method ?? "none") !== "none") return { ok: false, erreur: erreur("invalid_client", "Seules les applications sans secret peuvent utiliser leur fiche publique.") };
  const client = { clientId, nom: nomPropre(d.client_name, new URL(clientId).host), retours: retours.slice(0, 20), methode: "none", fiche: clientId };
  fichesLues.set(clientId, { date: Date.now(), client });
  if (fichesLues.size > 50) fichesLues.delete(fichesLues.keys().next().value);
  return { ok: true, client };
}

export const clientAuthentifie = (client, donne, cle) => client.methode === "none" || (!!donne && egal(donne, secretClient(client.clientId, cle)));

/** Ressource demandée : seulement /mcp de ce panel (ou rien). */
export function ressourceOk(brut, base) {
  if (!brut) return true;
  const r = brut.replace(/\/+$/, "");
  return r === adresses(base).ressource || r === base;
}

// ------------------------------------------------------------ accord, code, jetons
/** Billet signé glissé dans la page d'accord, relu quand Noë clique. */
export const signerAccord = (demande, email, nomClient, cle) => signer({ t: "accord", ...demande, email, nomClient, n: randomBytes(8).toString("base64url"), exp: maintenant() + DUREE_ACCORD }, cle);
export function lireAccord(brut, cle) {
  const v = relire(brut, cle, "accord");
  if (!v || typeof v.clientId !== "string" || typeof v.retour !== "string" || typeof v.defi !== "string" || typeof v.email !== "string") return null;
  return v;
}

export const creerCode = (demande, email, generation, cle) =>
  signer({ t: "code", c: demande.clientId, r: demande.retour, ch: demande.defi, e: email, g: generation, j: randomBytes(12).toString("base64url"), exp: maintenant() + DUREE_CODE }, cle);

// Codes déjà échangés : un code ne sert qu'une fois (un seul processus de panel : la mémoire suffit).
const codesUtilises = new Map();
function marquer(j, exp) {
  const t = maintenant();
  for (const [k, e] of codesUtilises) if (e < t) codesUtilises.delete(k);
  if (codesUtilises.has(j)) return false;
  codesUtilises.set(j, exp);
  return true;
}

export function pkceOk(verifieur, defi) {
  if (typeof verifieur !== "string" || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifieur)) return false;
  return egal(createHash("sha256").update(verifieur).digest("base64url"), defi);
}

export function echangerCode(brut, { clientId, retour, verifieur }, cle) {
  const v = relire(brut, cle, "code");
  if (!v || typeof v.j !== "string") return { ok: false, erreur: erreur("invalid_grant", "Code de connexion inconnu ou expiré.") };
  if (v.c !== clientId) return { ok: false, erreur: erreur("invalid_grant", "Ce code appartient à une autre application.") };
  if (retour !== null && v.r !== retour) return { ok: false, erreur: erreur("invalid_grant", "Adresse de retour différente.") };
  if (!pkceOk(verifieur, v.ch)) return { ok: false, erreur: erreur("invalid_grant", "Vérification PKCE refusée.") };
  if (!marquer(v.j, v.exp)) return { ok: false, erreur: erreur("invalid_grant", "Code déjà utilisé.") };
  return { ok: true, accord: { email: v.e, clientId, generation: v.g } };
}

const empreinte = (clientId) => createHash("sha256").update(clientId).digest("base64url").slice(0, 16);

export function creerJetons(accord, cle) {
  const t = maintenant();
  return {
    access_token: scelle(P_ACCES, { t: "acces", e: accord.email, c: empreinte(accord.clientId), g: accord.generation, exp: t + DUREE_ACCES }, cle),
    token_type: "Bearer",
    expires_in: DUREE_ACCES,
    refresh_token: scelle(P_RENOUV, { t: "renouv", e: accord.email, c: accord.clientId, g: accord.generation, j: randomBytes(9).toString("base64url"), exp: t + DUREE_RENOUVELLEMENT }, cle),
    scope: PORTEE,
  };
}

export function lireRenouvellement(brut, clientId, cle) {
  const v = descelle(brut, P_RENOUV, "renouv", cle);
  if (!v) return { ok: false, erreur: erreur("invalid_grant", "Jeton de renouvellement inconnu ou expiré : reconnecte Claude.") };
  if (v.c !== clientId) return { ok: false, erreur: erreur("invalid_grant", "Ce jeton appartient à une autre application.") };
  return { ok: true, accord: { email: v.e, clientId, generation: v.g } };
}

/** Jeton d'accès reçu par /mcp : signé, pas expiré. La génération est vérifiée par l'appelant. */
export function lireAcces(brut, cle) {
  const v = descelle(brut, P_ACCES, "acces", cle);
  return v && typeof v.e === "string" && typeof v.g === "number" ? { email: v.e, generation: v.g } : null;
}
