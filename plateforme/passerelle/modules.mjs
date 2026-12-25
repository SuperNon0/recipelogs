// La fiche de droits de chaque client, réglée dans le panel (panel/droits.mjs) :
// ia/droits.json = { v: 1, connus: ["cahiers", …], clients: { maison: {
//   modules: ["cahiers", "factures", "ia"],      ce qui est compris (le reste est éteint)
//   limites: { recettes: 200, comptes: 5, lectures: 50, mcpCle: true }, offre, depuis } } }.
//
// GET /v1/modules → { compris, connus, limites, coupes }
//   compris : les modules de sa formule ; connus : ceux dont le panel sait parler ;
//   limites : absente = pas de limite ; coupes : pour les applis d'avant, qui ne lisent que ce qui est coupé.
// L'appli éteint elle-même ce qui a besoin d'un module éteint.
//
// Avant ces fiches, tout était réparti dans modules.json et reglages.json : ils ne sont lus que
// tant que droits.json n'existe pas (le moteur du panel l'écrit à son premier démarrage).
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const RACINE = process.env.IA_DIR || "/ia";
const FICHIER = `${RACINE}/droits.json`;
const CLE_RE = /^[a-z0-9-]{1,40}$/;
const LIMITE_RE = /^[a-zA-Z]{1,40}$/;

const objet = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const cles = (v) => (Array.isArray(v) ? v.filter((k) => typeof k === "string" && CLE_RE.test(k)) : []);

async function lire(fichier) {
  try {
    return JSON.parse(await readFile(fichier, "utf8"));
  } catch {
    return null;
  }
}

async function ecrire(fichier, valeur) {
  await mkdir(fichier.slice(0, fichier.lastIndexOf("/")), { recursive: true });
  const tmp = `${fichier}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(valeur, null, 1), { mode: 0o644 });
  await rename(tmp, fichier);
}

/** 0 compte : « lectures » à 0 = aucune lecture. */
function lireLimites(l, zero) {
  const limites = {};
  for (const [k, v] of Object.entries(objet(l))) {
    if (LIMITE_RE.test(k) && (v === true || (Number.isInteger(v) && (zero ? v >= 0 : v > 0)))) limites[k] = v;
  }
  return limites;
}

/** Sa fiche : { modules, connus, limites, propre }. null = pas encore de fiches (anciens fichiers). */
export async function ficheDe(client) {
  const j = await lire(FICHIER);
  if (!j || !Array.isArray(j.connus)) return null;
  const connus = cles(j.connus);
  const f = Object.hasOwn(objet(j.clients), client) ? j.clients[client] : null;
  // Client créé en ligne de commande, pas encore vu par le panel : tout est allumé.
  return f ? { modules: cles(f.modules), connus, limites: lireLimites(f.limites, true), propre: true } : { modules: connus, connus, limites: {}, propre: false };
}

export async function modulesPour(client) {
  const f = await ficheDe(client);
  if (f) return { compris: f.modules, connus: f.connus, limites: f.limites, coupes: f.connus.filter((k) => !f.modules.includes(k)) };
  const j = await lire(`${RACINE}/modules.json`);
  const m = objet(j?.clients?.[client]);
  return { coupes: Object.keys(m).filter((k) => m[k] === false && CLE_RE.test(k)), limites: lireLimites(j?.limites?.[client], false) };
}

/** Nombre de comptes au plus : { max } (null = pas de plafond), ou null quand il n'a pas encore sa fiche. */
export async function comptesPour(client) {
  const f = await ficheDe(client);
  return f?.propre ? { max: f.limites.comptes || null } : null;
}

/**
 * Changements faits en ligne de commande (recipelog-instance quota / options) : la fiche suit.
 * modules : { mcp: true } ; limites : { comptes: 5 } (null ou 0 = plus de limite).
 */
export async function changerFiche(client, { modules = {}, limites = {} }) {
  const j = await lire(FICHIER);
  const f = objet(j?.clients)[client];
  if (!f) return false;
  const apres = new Set(cles(f.modules));
  for (const [k, oui] of Object.entries(modules)) {
    if (oui) apres.add(k);
    else apres.delete(k);
  }
  f.modules = [...apres];
  f.limites = { ...objet(f.limites) };
  for (const [k, v] of Object.entries(limites)) {
    if (v) f.limites[k] = v;
    else delete f.limites[k];
  }
  await ecrire(FICHIER, j);
  return true;
}

// Ce que chaque site a annoncé en demandant sa fiche : les modules que sa version connaît.
// Le panel grise les autres (ia/sites/<client>.json, écrit seulement quand ça change).
const annonces = new Map();
export async function noterAnnonce(client, entetes) {
  const modules = cles(String(entetes["x-recipelog-modules"] ?? "").split(",").slice(0, 200));
  if (!modules.length) return;
  const version = String(entetes["x-recipelog-version"] ?? "").replace(/[^\w .-]/g, "").slice(0, 40);
  const texte = `${version}|${modules.join(",")}`;
  if (annonces.get(client) === texte) return;
  await ecrire(`${RACINE}/sites/${client}.json`, { version, modules, vu: new Date().toISOString() });
  annonces.set(client, texte);
}
