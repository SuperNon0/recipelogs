// La fiche de droits de chaque client, réglée dans le panel (panel/droits.mjs) :
// ia/droits.json = { v: 1, connus: ["cahiers", …], clients: { maison: {
//   modules: ["cahiers", "factures", "ia"],      ce qui est compris (le reste est éteint)
//   limites: { recettes: 200, comptes: 5, lectures: 50, mcpCle: true },
//   formule, plus, moins, ajustes,               sa formule et ses exceptions (tenues à jour par le panel)
//   options, sansOptions,                        ses options payées en plus, et ce qu'il aurait sans elles
//   offre, essaiFin, lecture, depart, depuis } } }.
//
// GET /v1/modules → { compris, connus, limites, coupes, offre, options, essaiFin, lecture, depart }
//   compris : les modules de sa formule ; connus : ceux dont le panel sait parler ;
//   limites : absente = pas de limite ; coupes : pour les applis d'avant, qui ne lisent que ce qui est coupé ;
//   offre : le nom de sa formule ; options : [{ nom, nb }], en plus de sa formule ; essaiFin : dernier jour de l'essai ; lecture : « essai » (fini) ou
//   « manuel », le site consulte et exporte sans rien modifier ; depart : pack de départ d'un site vide.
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

/** Le reste de la fiche que lit le site. */
const suite = (f) => ({
  offre: typeof f.offre === "string" ? f.offre.slice(0, 40) : null,
  options: (Array.isArray(f.options) ? f.options : []).filter((o) => typeof o?.nom === "string").map((o) => ({ nom: o.nom.slice(0, 40), nb: Number.isInteger(o.nb) && o.nb > 0 ? o.nb : 1 })),
  essaiFin: /^\d{4}-\d\d-\d\d$/.test(f.essaiFin) ? f.essaiFin : null,
  lecture: ["essai", "manuel"].includes(f.lecture?.raison) ? f.lecture.raison : null,
  depart: ["rangement", "exemples"].includes(f.depart) ? f.depart : null,
});

/** Sa fiche : { modules, connus, limites, propre, offre, options, essaiFin, lecture, depart }. null = pas encore de fiches (anciens fichiers). */
export async function ficheDe(client) {
  const j = await lire(FICHIER);
  if (!j || !Array.isArray(j.connus)) return null;
  const connus = cles(j.connus);
  const f = Object.hasOwn(objet(j.clients), client) ? j.clients[client] : null;
  // Client créé en ligne de commande, pas encore vu par le panel : tout est allumé.
  if (!f) return { modules: connus, connus, limites: {}, propre: false, ...suite({}) };
  return { modules: cles(f.modules), connus, limites: lireLimites(f.limites, true), propre: true, ...suite(f) };
}

export async function modulesPour(client) {
  const f = await ficheDe(client);
  if (f) {
    const { modules, propre: _, ...reste } = f;
    return { compris: modules, ...reste, coupes: f.connus.filter((k) => !modules.includes(k)) };
  }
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
 * modules : { mcp: true } ; limites : { comptes: 5 } (null ou 0 = plus de limite). Chaque changement est
 * une exception à sa formule : elle reste quand la formule change (panel/droits.mjs). Avec des options,
 * les nombres demandés sont ceux qu'il aura au total : l'exception est ce qu'il reste sans elles.
 */
export async function changerFiche(client, { modules = {}, limites = {} }) {
  const j = await lire(FICHIER);
  const f = objet(j?.clients)[client];
  if (!f) return false;
  const [apres, plus, moins] = [f.modules, f.plus, f.moins].map((l) => new Set(cles(l)));
  for (const [k, oui] of Object.entries(modules)) {
    if (apres.has(k) === oui) continue;
    apres[oui ? "add" : "delete"](k);
    if (!f.formule) continue;
    // Déjà une exception dans l'autre sens : le client revient à sa formule.
    if (!(oui ? moins : plus).delete(k)) (oui ? plus : moins).add(k);
  }
  Object.assign(f, { modules: [...apres], plus: [...plus], moins: [...moins] });
  const seul = f.sansOptions ? { modules: new Set(cles(f.sansOptions.modules)), limites: { ...objet(f.sansOptions.limites) } } : null;
  if (seul) for (const [k, oui] of Object.entries(modules)) seul.modules[oui ? "add" : "delete"](k);
  f.limites = { ...objet(f.limites) };
  f.ajustes = { ...objet(f.ajustes) };
  for (const [k, v] of Object.entries(limites)) {
    let propre = v || null;
    if (seul) {
      const enPlus = Number.isInteger(v) && Number.isInteger(f.limites[k]) && Number.isInteger(seul.limites[k]) ? f.limites[k] - seul.limites[k] : 0;
      if (propre) propre = seul.limites[k] = Math.max(1, v - enPlus);
      else delete seul.limites[k];
    }
    if (v) f.limites[k] = v;
    else delete f.limites[k];
    if (f.formule) f.ajustes[k] = propre;
  }
  if (seul) f.sansOptions = { modules: [...seul.modules], limites: seul.limites };
  await ecrire(FICHIER, j);
  return true;
}

// Ce que chaque site a annoncé en demandant sa fiche : les modules que sa version connaît (le panel
// grise les autres) et ce qu'elle sait faire, « lecture » pour la lecture seule. Gardé dans
// ia/sites/<client>.json, écrit seulement quand ça change.
const annonces = new Map();
export async function noterAnnonce(client, entetes) {
  const modules = cles(String(entetes["x-recipelog-modules"] ?? "").split(",").slice(0, 200));
  if (!modules.length) return;
  const version = String(entetes["x-recipelog-version"] ?? "").replace(/[^\w .-]/g, "").slice(0, 40);
  const sait = cles(String(entetes["x-recipelog-sait"] ?? "").split(",").slice(0, 20));
  const texte = `${version}|${modules.join(",")}|${sait.join(",")}`;
  if (annonces.get(client) === texte) return;
  await ecrire(`${RACINE}/sites/${client}.json`, { version, modules, sait, vu: new Date().toISOString() });
  annonces.set(client, texte);
}
