// La fiche de droits de chaque client : ses modules et ses limites, dans un seul fichier et
// enregistrés d'un seul coup (tout passe, ou rien ne passe).
//
// ia/droits.json (dossier partagé avec la passerelle, qui le donne au site du client par
// GET /v1/modules) :
//   { v: 1, connus: ["cahiers", "factures", …],
//     clients: { maison: { formule: "essentiel", offre: "Essentiel",
//                          plus: ["cahiers"], moins: [], ajustes: { comptes: 5, lectures: null },
//                          modules: ["cahiers", "factures", "ia"],
//                          limites: { recettes: 200, comptes: 5, mcpCle: true },
//                          essaiFin: "2027-01-24", lecture: { raison: "essai", depuis: "…" },
//                          depart: "exemples", depuis: "2026-12-25T…" } } }
//
// Un client suit une formule (vente.mjs), avec ses exceptions : ce qu'il a en plus, en moins, et ses
// limites à lui (null = pas de limite, alors que la formule en a une). modules et limites sont le
// résultat, recalculé quand la formule change : la passerelle et le site ne lisent que lui. Sans
// formule (null), c'est un client « à la carte ».
//
// lecture : essai fini ou client qui ne paie plus. Il lit et exporte, il ne modifie plus rien.
//
// On note ce qui est COMPRIS : un module ajouté plus tard reste donc éteint chez tout le monde
// tant qu'il n'est dans aucune formule, et le panel prévient qu'il attend d'être rangé. Exception :
// un module qui était déjà là, mais dans un autre (« avant » dans sa fiche), est donné à ceux qui
// avaient l'autre. Rien n'est jamais effacé chez le client : un module rallumé revient comme avant.
//
// La liste des modules (nom, aide, limites, de quoi il a besoin) vient de l'appli : fiches.json
// est fabriqué par « pnpm fiches » sur la branche beta-instance, puis copié ici.
//
// Limites : absente = pas de limite. Celles marquées « defaut » dans leur fiche (lectures, documents
// en attente, pages) suivent le nombre par défaut du panel quand elles sont absentes, et 0 = aucune.
//
// Le moteur sert ces routes :
//   GET  /droits   { fiches, anciens, clients, sites, defauts }
//   POST /droits   { client, formule: "essentiel" | null, modules: ["cahiers", …], limites: { recettes: 200 } }
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const NOM_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;

export const FICHES = JSON.parse(await readFile(new URL("./fiches.json", import.meta.url), "utf8"));
/** Tous les modules, dans l'ordre du panel. */
export const CLES = FICHES.modules.map((m) => m.cle);
const LIMITES = new Map([...FICHES.site, ...FICHES.modules.flatMap((m) => m.limites ?? [])].map((l) => [l.cle, l]));

export class RefusDroits extends Error {}

const objet = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const dossier = (donnees) => `${donnees}/ia`;

async function lireJson(f, defaut) {
  try {
    return JSON.parse(await readFile(f, "utf8"));
  } catch {
    return defaut;
  }
}

async function lire(donnees) {
  const j = await lireJson(`${dossier(donnees)}/droits.json`, null);
  return j && Array.isArray(j.connus) ? { v: 1, connus: j.connus, clients: objet(j.clients) } : null;
}

async function ecrire(donnees, r) {
  await mkdir(dossier(donnees), { recursive: true });
  const f = `${dossier(donnees)}/droits.json`;
  const tmp = `${f}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(r, null, 1), { mode: 0o644 });
  await rename(tmp, f);
}

// Deux changements en même temps se marcheraient dessus : chacun attend son tour.
let file = Promise.resolve();
function changer(donnees, f) {
  const r = file.then(async () => {
    const d = (await lire(donnees)) ?? { v: 1, connus: [...ANCIENS], clients: {} };
    const rendu = await f(d);
    await ecrire(donnees, d);
    return rendu;
  });
  file = r.catch(() => {});
  return r;
}

const valeurOk = (l, v) => (l.type === "case" ? v === true : Number.isInteger(v) && v <= l.max && (l.defaut ? v >= 0 : v > 0));

/** Modules connus, dans l'ordre et sans doublon. */
export const nettoyerModules = (m) => CLES.filter((k) => Array.isArray(m) && m.includes(k));

/** Limites propres (ce qui est inconnu, vide ou faux est retiré). */
export function nettoyerLimites(l) {
  return Object.fromEntries(Object.entries(objet(l)).filter(([k, v]) => LIMITES.has(k) && valeurOk(LIMITES.get(k), v)));
}

/** Contrôle ce que le panel envoie : une valeur impossible est refusée, avec son nom. */
export function controler(corps) {
  if (!Array.isArray(corps?.modules)) throw new RefusDroits("Modules manquants.");
  const inconnu = corps.modules.find((k) => !CLES.includes(k));
  if (inconnu !== undefined) throw new RefusDroits(`Module inconnu : ${String(inconnu).slice(0, 40)}.`);
  const limites = {};
  for (const [k, v] of Object.entries(objet(corps.limites))) {
    const l = LIMITES.get(k);
    if (!l) throw new RefusDroits(`Limite inconnue : ${k}.`);
    if (v === null || v === false || (v === 0 && !l.defaut)) continue;
    if (!valeurOk(l, v)) throw new RefusDroits(l.type === "case" ? `${l.nom} : oui ou non.` : `${l.nom} : un nombre entier de 0 à ${l.max.toLocaleString("fr-FR")}.`);
    limites[k] = v;
  }
  return { modules: nettoyerModules(corps.modules), limites };
}

// ------------------------------------------------------------ formule et exceptions
/** Ce qu'un client a de différent de sa formule. Sans formule : aucune exception, tout est à lui. */
export function ecarts(formule, { modules, limites }) {
  if (!formule) return { plus: [], moins: [], ajustes: {} };
  const cles = [...new Set([...Object.keys(limites), ...Object.keys(formule.limites)])];
  return {
    plus: modules.filter((k) => !formule.modules.includes(k)),
    moins: formule.modules.filter((k) => !modules.includes(k)),
    ajustes: Object.fromEntries(cles.filter((k) => limites[k] !== formule.limites[k]).map((k) => [k, limites[k] ?? null])),
  };
}

/** La formule avec les exceptions d'un client : { modules, limites }. */
export function composer(formule, { plus = [], moins = [], ajustes = {} }) {
  const modules = nettoyerModules([...formule.modules, ...plus]).filter((k) => !moins.includes(k));
  return { modules, limites: nettoyerLimites({ ...formule.limites, ...ajustes }) };
}

/** Enregistre toute la fiche d'un client. formules : celles de vente.mjs. Rend { avant, apres } pour le journal. */
export async function regler(donnees, corps, formules = []) {
  const client = corps?.client;
  if (!(typeof client === "string" && NOM_RE.test(client))) throw new RefusDroits("Client inconnu.");
  const f = corps.formule == null ? null : formules.find((x) => x.id === corps.formule);
  if (f === undefined) throw new RefusDroits("Cette formule n'existe plus : recharge la page.");
  const propre = controler(corps);
  return changer(donnees, (d) => {
    const avant = d.clients[client] ?? null;
    d.clients[client] = {
      ...(avant?.essaiFin ? { essaiFin: avant.essaiFin } : {}),
      ...(avant?.lecture ? { lecture: avant.lecture } : {}),
      ...(DEPARTS.includes(corps.depart) ? { depart: corps.depart } : avant?.depart ? { depart: avant.depart } : {}),
      formule: f?.id ?? null,
      offre: f?.nom ?? null,
      ...ecarts(f, propre),
      ...propre,
      depuis: new Date().toISOString(),
    };
    return { avant, apres: d.clients[client] };
  });
}

/** Pack de départ d'un client neuf : rien, des dossiers et catégories, ou avec quelques recettes d'exemple. */
export const DEPARTS = ["vide", "rangement", "exemples"];

/**
 * Une formule a changé : ses clients suivent, leurs exceptions ne bougent pas. Rend ceux que ça touche,
 * { client, formule, differences }. apercu : ne rien enregistrer.
 */
export async function suivreFormules(donnees, formules, { apercu = false } = {}) {
  const touches = [];
  const f = (d) => {
    for (const [client, c] of Object.entries(d.clients)) {
      const formule = c.formule && formules.find((x) => x.id === c.formule);
      if (!formule) continue;
      const apres = { ...c, ...composer(formule, c), offre: formule.nom };
      const diff = differences(c, apres);
      if (!Object.keys(diff).length) continue;
      touches.push({ client, formule: formule.nom, differences: diff });
      d.clients[client] = { ...apres, depuis: new Date().toISOString() };
    }
  };
  if (apercu) f((await lire(donnees)) ?? { clients: {} });
  else await changer(donnees, f);
  return touches;
}

/** Les clients qui suivent cette formule. */
export const clientsDe = async (donnees, id) => Object.entries((await lire(donnees))?.clients ?? {}).filter(([, c]) => c.formule === id).map(([nom]) => nom);

// ------------------------------------------------------------ essai et lecture seule
/**
 * Note la fin d'essai et la lecture seule de chaque client : etats = { maison: { essaiFin, lecture: "essai" | "manuel" | null } }.
 * lecture absente = ne pas y toucher. Rend les noms de ceux qui viennent de passer en lecture seule.
 */
export async function noterEssais(donnees, etats) {
  const voulu = (c, e) => ({
    essaiFin: e.essaiFin || undefined,
    lecture: e.lecture === undefined ? c.lecture : !e.lecture ? undefined : c.lecture?.raison === e.lecture ? c.lecture : { raison: e.lecture, depuis: new Date().toISOString() },
  });
  const bouge = (c, v) => c.essaiFin !== v.essaiFin || c.lecture?.raison !== v.lecture?.raison;
  const actuel = await lire(donnees);
  if (!Object.entries(etats).some(([nom, e]) => actuel?.clients[nom] && bouge(actuel.clients[nom], voulu(actuel.clients[nom], e)))) return [];
  return changer(donnees, (d) => {
    const entres = [];
    for (const [nom, e] of Object.entries(etats)) {
      const c = d.clients[nom];
      if (!c) continue;
      const v = voulu(c, e);
      if (v.lecture && !c.lecture) entres.push(nom);
      // undefined : la clé disparaît du fichier.
      Object.assign(c, v);
    }
    return entres;
  });
}

/** Ce qui a changé entre deux fiches, en clair, pour le journal. */
export function differences(avant, apres) {
  const nom = (k) => FICHES.modules.find((m) => m.cle === k)?.nom ?? k;
  const [a, b] = [avant?.modules ?? [], apres.modules];
  const limites = [...new Set([...Object.keys(avant?.limites ?? {}), ...Object.keys(apres.limites)])]
    .filter((k) => avant?.limites?.[k] !== apres.limites[k])
    .map((k) => {
      const l = LIMITES.get(k);
      const v = apres.limites[k];
      return `${l?.nom ?? k} : ${v === undefined ? (l?.type === "case" ? "non" : l?.defaut ? "par défaut" : "sans limite") : v === true ? "oui" : v}`;
    });
  return {
    ...(b.some((k) => !a.includes(k)) ? { ajoutes: b.filter((k) => !a.includes(k)).map(nom).join(", ") } : {}),
    ...(a.some((k) => !b.includes(k)) ? { retires: a.filter((k) => !b.includes(k)).map(nom).join(", ") } : {}),
    ...(limites.length ? { limites: limites.join(", ") } : {}),
    ...((avant?.offre ?? null) !== apres.offre ? { offre: apres.offre ?? "à la carte" } : {}),
  };
}

// ------------------------------------------------------------ reprise des réglages d'avant
/** Les modules d'avant les fiches de droits (« imports » regroupe les trois anciens imports). */
export const ANCIENS = ["utilisateurs", "roles", "cahiers", "themes", "courses", "production", "fournisseurs", "factures", "mercuriales", "commandes", "ventes", "imports", "ia", "mcp"];
const ANCIENS_IMPORTS = ["import-recipekeeper", "import-json", "import-video"];

/** Modules d'avant, sans ceux qui étaient coupés. analyse : « les-deux », « ia », « mcp » ou « aucun ». */
export function anciensModules(coupes, analyse = "les-deux", mcp = true) {
  const off = new Set(coupes);
  if (ANCIENS_IMPORTS.every((k) => off.has(k))) off.add("imports");
  if (analyse === "mcp" || analyse === "aucun") off.add("ia");
  if (analyse === "ia" || analyse === "aucun" || !mcp) off.add("mcp");
  return ANCIENS.filter((k) => !off.has(k));
}

/**
 * La fiche d'un client d'après ses anciens réglages, qui étaient à trois endroits : modules.json
 * (coupes, limites, offre), reglages.json (lectures, documents, analyse) et son instance (Claude, comptes).
 */
function ficheAncienne({ coupes = {}, limites = {}, offre = null, quota, factures = {}, analyse, mcp = true, mcpCle = true, comptes = null }) {
  return {
    modules: anciensModules(Object.keys(objet(coupes)).filter((k) => coupes[k] === false), analyse, mcp),
    limites: nettoyerLimites({ ...objet(limites), comptes, lectures: quota, facturesAttente: factures?.attente, facturesPages: factures?.pages, mcpCle }),
    offre: typeof offre === "string" && offre ? offre.slice(0, 40) : null,
    depuis: new Date().toISOString(),
  };
}

/**
 * Les modules d'une fiche faite quand le panel ne connaissait que « connus » : elle reçoit les morceaux
 * détachés depuis d'un module qu'elle avait (« avant »), même détachés en plusieurs fois. Un vrai
 * nouveau module, lui, reste éteint.
 */
export function suivre(modules, connus, fiches = FICHES.modules) {
  const m = new Set(modules);
  for (let taille = -1; taille !== m.size; ) {
    taille = m.size;
    for (const f of fiches) if (f.avant && !connus.includes(f.cle) && (f.avant === "*" || m.has(f.avant))) m.add(f.cle);
  }
  return fiches.map((f) => f.cle).filter((k) => m.has(k));
}

const sansFicheDans = (d, clients) => clients.filter((c) => NOM_RE.test(c.nom) && !(d && Object.hasOwn(d.clients, c.nom)));

/** Reste-t-il une fiche à faire, ou un nouveau module à ranger ? */
export async function aPreparer(donnees, clients) {
  const d = await lire(donnees);
  return !d || sansFicheDans(d, clients).length > 0 || CLES.some((k) => !d.connus.includes(k)) || Object.values(d.clients).some((c) => c.formule === undefined);
}

/**
 * Une fiche d'avant les formules : la formule du même nom que son offre, sinon « Complet ». Ce qu'il a
 * ne change pas : le reste devient des exceptions.
 */
function rattacher(c, formules) {
  const f = formules.find((x) => c.offre && x.nom === c.offre) ?? formules.find((x) => x.id === "complet") ?? null;
  return { ...c, formule: f?.id ?? null, offre: f?.nom ?? null, ...ecarts(f, c) };
}

/** Un module détaché d'un autre depuis « connus » : le client et sa formule l'ont reçu chacun de leur côté. */
function ranger(c, connus, formules) {
  const f = formules.find((x) => x.id === c.formule);
  const neufs = CLES.filter((k) => !connus.includes(k));
  if (!f || !neufs.length) return c;
  const e = ecarts(f, c);
  return { ...c, plus: [...(c.plus ?? []), ...e.plus.filter((k) => neufs.includes(k))], moins: [...(c.moins ?? []), ...e.moins.filter((k) => neufs.includes(k))] };
}

/**
 * Au démarrage du moteur, puis à chaque lecture (si aPreparer) : chaque client a sa fiche, et les
 * nouveaux modules sont rangés. clients : la liste de recipelog-instance ({ nom, mcp, mcpCle }) ;
 * comptes : { nom: max } ; formules : celles de vente.mjs. La première fois, les fiches sont faites avec les anciens réglages, qui
 * restent sur le disque ; ensuite, ils ne sont plus jamais lus.
 */
export async function preparer(donnees, clients, comptes = {}, formules = []) {
  const d0 = await lire(donnees);
  const [m, r] = d0 ? [{}, {}] : await Promise.all([lireJson(`${dossier(donnees)}/modules.json`, {}), lireJson(`${dossier(donnees)}/reglages.json`, {})]);
  return changer(donnees, (d) => {
    const nouveaux = [];
    for (const c of sansFicheDans(d, clients)) {
      const f = ficheAncienne({
        coupes: m.clients?.[c.nom],
        limites: m.limites?.[c.nom],
        offre: m.offres?.[c.nom],
        quota: r.clients?.[c.nom],
        factures: r.factures?.clients?.[c.nom],
        analyse: r.analyse?.clients?.[c.nom] ?? r.analyse?.defaut,
        mcp: c.mcp !== false,
        mcpCle: c.mcpCle !== false,
        comptes: comptes[c.nom] ?? null,
      });
      d.clients[c.nom] = { ...f, modules: suivre(f.modules, ANCIENS) };
      nouveaux.push(c.nom);
    }
    for (const [nom, c] of Object.entries(d.clients)) {
      const f = { ...c, modules: suivre(c.modules, d.connus) };
      d.clients[nom] = f.formule === undefined ? rattacher(f, formules) : ranger(f, d.connus, formules);
    }
    d.connus = [...new Set([...CLES, ...d.connus])];
    return { nouveaux };
  });
}

// ------------------------------------------------------------ lecture
/** Ce que chaque site a annoncé à la passerelle : sa version, et les modules qu'elle connaît. */
async function lireSites(donnees) {
  const d = `${dossier(donnees)}/sites`;
  const sites = {};
  for (const f of await readdir(d).catch(() => [])) {
    const nom = f.slice(0, -5);
    if (!f.endsWith(".json") || !NOM_RE.test(nom)) continue;
    const s = await lireJson(`${d}/${f}`, null);
    if (Array.isArray(s?.modules)) sites[nom] = { version: typeof s.version === "string" ? s.version : "", modules: s.modules.filter((k) => typeof k === "string"), sait: Array.isArray(s.sait) ? s.sait : [], vu: s.vu ?? null };
  }
  return sites;
}

export async function resume(donnees) {
  const [d, r, sites] = await Promise.all([lire(donnees), lireJson(`${dossier(donnees)}/reglages.json`, {}), lireSites(donnees)]);
  return {
    fiches: FICHES,
    // Ce que connaît un site pas encore mis à jour, qui n'annonce pas ses modules.
    anciens: ANCIENS,
    clients: d?.clients ?? {},
    sites,
    defauts: { lectures: r.defaut ?? 30, facturesAttente: r.factures?.defaut?.attente ?? 30, facturesPages: r.factures?.defaut?.pages ?? 10 },
  };
}

/** La fiche d'un client, ou null. */
export const ficheDe = async (donnees, client) => (await lire(donnees))?.clients[client] ?? null;

// ------------------------------------------------------------ clients supprimés
/** Client supprimé : on oublie sa fiche et on la rend pour son archive, avec les modules connus ce jour-là. */
export async function oublier(donnees, client) {
  if (!(await ficheDe(donnees, client))) return null;
  return changer(donnees, (d) => {
    const f = d.clients[client];
    delete d.clients[client];
    return { ...f, connus: d.connus };
  });
}

/**
 * Client revenu d'une archive : il retrouve sa fiche. droits : le contenu de droits.json de l'archive,
 * { fiche } ou, pour une archive d'avant les fiches, { max, modules, ia } et mcp / mcpCle (instance.conf).
 */
export async function remettre(donnees, client, droits, formules = []) {
  const f = droits?.fiche ?? ficheAncienne({
    coupes: droits?.modules?.clients,
    limites: droits?.modules?.limites,
    offre: droits?.modules?.offres,
    quota: droits?.ia?.quota,
    factures: droits?.ia?.factures,
    analyse: droits?.ia?.analyse,
    mcp: droits?.mcp !== false,
    mcpCle: droits?.mcpCle !== false,
    comptes: droits?.max || null,
  });
  // Sa formule a pu disparaître ou changer depuis : il garde ce qu'il avait, le reste devient des exceptions.
  const formule = formules.find((x) => x.id === f.formule) ?? formules.find((x) => f.offre && x.nom === f.offre) ?? null;
  await regler(donnees, { client, formule: formule?.id ?? null, modules: suivre(nettoyerModules(f.modules), f.connus ?? ANCIENS), limites: nettoyerLimites(f.limites) }, formules);
}
