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
// options (vente.mjs) : ce qu'il paie en plus de sa formule, « Claude » ou « 2 × 50 lectures ». Leurs
// modules et leurs nombres s'ajoutent à ce qu'il a déjà ; sansOptions garde ce qu'il aurait sans elles :
//   options: [{ id: "lectures", nom: "50 lectures de plus", nb: 2 }], sansOptions: { modules, limites }
// prixConvenu : un prix à lui pour sa formule. historique : une ligne à chaque changement de ce qu'il a
// ou de ce qu'il doit (formule, options, exceptions, prix, essai, lecture seule), jamais effacée ; elle
// part dans son archive s'il est supprimé.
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
//   GET  /droits   { fiches, anciens, clients, sites, defauts } ; chaque client avec sa facture du mois
//   POST /droits   { client, formule: "essentiel" | null, modules: ["cahiers", …], limites: { recettes: 200 },
//                    options: [{ id: "claude", nb: 1 }], prixConvenu: 25 | null }   modules et limites : sans les options
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const NOM_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;

export const FICHES = JSON.parse(await readFile(new URL("./fiches.json", import.meta.url), "utf8"));
/** Tous les modules, dans l'ordre du panel. */
export const CLES = FICHES.modules.map((m) => m.cle);
const LIMITES = new Map([...FICHES.site, ...FICHES.modules.flatMap((m) => m.limites ?? [])].map((l) => [l.cle, l]));
/** Le module de chaque limite (celles du site n'en ont pas). */
const MODULE_DE = new Map(FICHES.modules.flatMap((m) => (m.limites ?? []).map((l) => [l.cle, m.cle])));
/** Rien à vendre : ni formules, ni options. @type {{ offres: any[], options?: any[] }} */
const RIEN = { offres: [], options: [] };
/** Qui change une fiche, et l'historique d'un client qui revient d'une archive. @type {{ qui?: string | null, historique?: any[] | null }} */
const SANS_SUIVI = {};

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

// ------------------------------------------------------------ options (vente.mjs)
const MAX_NB = 99;
/** Les options d'un client, dans l'ordre du panel : [{ id, nom, nb }]. Une option qui n'existe plus est oubliée. */
export function nettoyerOptions(voulues, catalogue = []) {
  const nb = new Map((Array.isArray(voulues) ? voulues : []).map((o) => [o?.id, o?.nb]));
  // Un module ne s'ajoute qu'une fois ; des lectures ou des comptes, autant qu'on veut.
  return (catalogue ?? []).filter((o) => nb.has(o.id)).map((o) => ({ id: o.id, nom: o.nom, nb: Object.keys(o.ajoute).length ? Math.min(MAX_NB, Math.max(1, Math.trunc(nb.get(o.id)) || 1)) : 1 }));
}
const nomOption = (o) => (o.nb > 1 ? `${o.nb} × ${o.nom}` : o.nom);

/** Ce que le client a sans ses options : ce que règle l'onglet Modules. */
const sansSesOptions = (c) => c.sansOptions ?? { modules: c.modules, limites: c.limites };

/**
 * { modules, limites } avec ce que donnent ses options. Les nombres s'ajoutent à ceux qu'il a : 30 lectures
 * et « 50 de plus » font 80. Sans le module, on part de rien (d'un compte pour les comptes) ; ce qui est
 * illimité le reste.
 */
export function avecOptions(propre, options, catalogue, defauts) {
  const siennes = options.map((o) => [catalogue.find((x) => x.id === o.id), o.nb]).filter(([o]) => o);
  const enPlus = {};
  for (const [o, nb] of siennes) for (const [cle, n] of Object.entries(o.ajoute)) enPlus[cle] = (enPlus[cle] ?? 0) + n * nb;
  const limites = { ...propre.limites };
  for (const [cle, n] of Object.entries(enPlus)) {
    const l = LIMITES.get(cle);
    if (!l || l.type === "case") continue;
    const module = MODULE_DE.get(cle);
    const base = module && !propre.modules.includes(module) ? (cle === "comptes" ? (limites.comptes ?? 1) : 0) : (limites[cle] ?? (l.defaut ? defauts[cle] : undefined));
    if (base !== undefined) limites[cle] = Math.min(l.max, base + n);
  }
  return { modules: nettoyerModules([...propre.modules, ...siennes.flatMap(([o]) => o.modules)]), limites: nettoyerLimites(limites) };
}

/** La fin d'une fiche : ses options, ce qu'il a sans elles, et le résultat. */
const appliquer = (propre, options, vente, defauts) => ({
  ...(options.length ? { options, sansOptions: propre } : {}),
  ...(options.length ? avecOptions(propre, options, vente.options ?? [], defauts) : propre),
});

// ------------------------------------------------------------ ce qu'il doit, et depuis quand
/** Ce que le client doit par mois : { total, manque: ["Complet"] (sans prix), etat: "client" | "essai" | "lecture" }. */
export function facture(c, vente = RIEN) {
  const formule = c.formule ? vente.offres?.find((x) => x.id === c.formule) : null;
  const lignes = [
    [c.offre ?? "À la carte", c.prixConvenu ?? formule?.prix ?? null, 1],
    ...(c.options ?? []).map((o) => [o.nom, vente.options?.find((x) => x.id === o.id)?.prix ?? null, o.nb]),
  ];
  return {
    total: Math.round(lignes.reduce((s, [, prix, nb]) => s + (prix ?? 0) * nb, 0) * 100) / 100,
    manque: lignes.filter(([, prix]) => prix == null).map(([nom]) => nom),
    etat: c.lecture ? "lecture" : c.essaiFin ? "essai" : "client",
  };
}

/** Les clients qui paient et dont le montant du mois changerait d'une liste de prix à l'autre. */
export async function prixChanges(donnees, avant, apres) {
  return Object.entries((await lire(donnees))?.clients ?? {})
    .map(([client, c]) => ({ client, etat: facture(c, avant).etat, avant: facture(c, avant).total, apres: facture(c, apres).total }))
    .filter((x) => x.etat === "client" && x.avant !== x.apres)
    .map(({ client, avant: a, apres: b }) => ({ client, avant: a, apres: b }));
}

/** Ses exceptions en clair : « plus Commandes, sans Cahiers, Comptes au plus : 5 ». */
function texteExceptions({ plus = [], moins = [], ajustes = {} }) {
  const noms = (l) => l.map((k) => FICHES.modules.find((m) => m.cle === k)?.nom ?? k).join(", ");
  return [plus.length ? `plus ${noms(plus)}` : "", moins.length ? `sans ${noms(moins)}` : "", ...Object.entries(ajustes).map(([k, v]) => texteLimite(k, v ?? undefined))].filter(Boolean).join(", ");
}

/** Ajoute une ligne à l'historique de chaque client dont ce qu'il a, ou ce qu'il doit, vient de changer. */
function historiser(d, vente, qui) {
  for (const c of Object.values(d.clients)) {
    const { total, manque, etat } = facture(c, vente);
    const ligne = { etat, offre: c.offre ?? null, options: (c.options ?? []).map(nomOption), exceptions: texteExceptions(c), mois: total, manque };
    const derniere = c.historique?.at(-1);
    if (derniere && Object.keys(ligne).every((k) => JSON.stringify(derniere[k]) === JSON.stringify(ligne[k]))) continue;
    // La première ligne date de sa fiche, pas du jour où l'historique a commencé.
    c.historique = [...(c.historique ?? []), { depuis: (!derniere && c.depuis) || new Date().toISOString(), qui: qui || null, ...ligne }];
  }
}

/**
 * Enregistre toute la fiche d'un client. vente : { offres, options } de vente.mjs. Sans « options » ni
 * « prixConvenu » dans la demande, ils ne changent pas (le prix convenu ne suit pas une autre formule).
 * Rend { avant, apres } pour le journal.
 */
export async function regler(donnees, corps, vente = RIEN, { qui = null, historique = null } = SANS_SUIVI) {
  const client = corps?.client;
  if (!(typeof client === "string" && NOM_RE.test(client))) throw new RefusDroits("Client inconnu.");
  const f = corps.formule == null ? null : (vente.offres ?? []).find((x) => x.id === corps.formule);
  if (f === undefined) throw new RefusDroits("Cette formule n'existe plus : recharge la page.");
  const propre = controler(corps);
  if (corps.options !== undefined && !(Array.isArray(corps.options) && corps.options.every((o) => vente.options?.some((x) => x.id === o?.id)))) throw new RefusDroits("Une de ces options n'existe plus : recharge la page.");
  const convenu = corps.prixConvenu;
  if (convenu != null && !(typeof convenu === "number" && convenu >= 0 && convenu <= 100_000)) throw new RefusDroits("Prix convenu : un nombre d'euros, ou rien.");
  const defauts = await lireDefauts(donnees);
  return changer(donnees, (d) => {
    const avant = d.clients[client] ?? null;
    const id = f?.id ?? null;
    const prix = convenu === undefined ? (avant?.formule === id ? avant?.prixConvenu : null) : convenu;
    d.clients[client] = {
      ...(avant?.essaiFin ? { essaiFin: avant.essaiFin } : {}),
      ...(avant?.lecture ? { lecture: avant.lecture } : {}),
      ...(DEPARTS.includes(corps.depart) ? { depart: corps.depart } : avant?.depart ? { depart: avant.depart } : {}),
      formule: id,
      offre: f?.nom ?? null,
      ...(prix == null ? {} : { prixConvenu: Math.round(prix * 100) / 100 }),
      ...ecarts(f, propre),
      ...appliquer(propre, nettoyerOptions(corps.options ?? avant?.options, vente.options), vente, defauts),
      depuis: new Date().toISOString(),
      historique: avant?.historique ?? historique ?? [],
    };
    historiser(d, vente, qui);
    return { avant, apres: d.clients[client] };
  });
}

/** Pack de départ d'un client neuf : rien, des dossiers et catégories, ou avec quelques recettes d'exemple. */
export const DEPARTS = ["vide", "rangement", "exemples"];

/**
 * Une formule, une option ou un nombre par défaut a changé : les clients suivent, leurs exceptions ne
 * bougent pas. Rend ceux dont ce qu'ils ont change, { client, formule, differences } ; un prix qui change
 * s'écrit seulement dans leur historique. apercu : ne rien enregistrer.
 */
export async function suivreFormules(donnees, vente, { apercu = false, qui = null } = /** @type {{ apercu?: boolean, qui?: string | null }} */ ({})) {
  const touches = [];
  const defauts = await lireDefauts(donnees);
  const f = (d) => {
    for (const [client, c] of Object.entries(d.clients)) {
      const formule = c.formule && vente.offres.find((x) => x.id === c.formule);
      const { options, sansOptions: _, ...reste } = c;
      const propre = formule ? composer(formule, c) : sansSesOptions(c);
      const apres = { ...reste, offre: formule ? formule.nom : c.offre, ...appliquer(propre, nettoyerOptions(options, vente.options), vente, defauts) };
      const diff = differences(c, apres);
      if (!Object.keys(diff).length) continue;
      touches.push({ client, formule: formule?.nom ?? null, differences: diff });
      d.clients[client] = { ...apres, depuis: new Date().toISOString() };
    }
  };
  if (apercu) f((await lire(donnees)) ?? { clients: {} });
  else
    await changer(donnees, (d) => {
      f(d);
      historiser(d, vente, qui);
    });
  return touches;
}

const clientsOu = async (donnees, f) => Object.entries((await lire(donnees))?.clients ?? {}).filter(([, c]) => f(c)).map(([nom]) => nom);
/** Les clients qui suivent cette formule. */
export const clientsDe = (donnees, id) => clientsOu(donnees, (c) => c.formule === id);
/** Les clients qui ont cette option. */
export const clientsAvecOption = (donnees, id) => clientsOu(donnees, (c) => c.options?.some((o) => o.id === id));

// ------------------------------------------------------------ essai et lecture seule
/**
 * Note la fin d'essai et la lecture seule de chaque client : etats = { maison: { essaiFin, lecture: "essai" | "manuel" | null } }.
 * lecture absente = ne pas y toucher. Rend les noms de ceux qui viennent de passer en lecture seule.
 */
export async function noterEssais(donnees, etats, vente = RIEN, qui = null) {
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
    historiser(d, vente, qui);
    return entres;
  });
}

/** Ce qui a changé entre deux fiches, en clair, pour le journal. */
export function differences(avant, apres) {
  const nom = (k) => FICHES.modules.find((m) => m.cle === k)?.nom ?? k;
  const [a, b] = [avant?.modules ?? [], apres.modules];
  const limites = [...new Set([...Object.keys(avant?.limites ?? {}), ...Object.keys(apres.limites)])]
    .filter((k) => avant?.limites?.[k] !== apres.limites[k])
    .map((k) => texteLimite(k, apres.limites[k]));
  const options = (c) => (c?.options ?? []).map(nomOption).join(", ");
  return {
    ...(b.some((k) => !a.includes(k)) ? { ajoutes: b.filter((k) => !a.includes(k)).map(nom).join(", ") } : {}),
    ...(a.some((k) => !b.includes(k)) ? { retires: a.filter((k) => !b.includes(k)).map(nom).join(", ") } : {}),
    ...(limites.length ? { limites: limites.join(", ") } : {}),
    ...((avant?.offre ?? null) !== apres.offre ? { offre: apres.offre ?? "à la carte" } : {}),
    ...(options(avant) !== options(apres) ? { options: options(apres) || "aucune" } : {}),
    ...((avant?.prixConvenu ?? null) !== (apres.prixConvenu ?? null) ? { prix: apres.prixConvenu == null ? "celui de sa formule" : `${apres.prixConvenu} €` } : {}),
  };
}

/** « Comptes au plus : 5 ». */
function texteLimite(k, v) {
  const l = LIMITES.get(k);
  return `${l?.nom ?? k} : ${v === undefined ? (l?.type === "case" ? "non" : l?.defaut ? "par défaut" : "sans limite") : v === true ? "oui" : v}`;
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

/** Reste-t-il une fiche à faire, un nouveau module à ranger ou un historique à commencer ? */
export async function aPreparer(donnees, clients) {
  const d = await lire(donnees);
  return !d || sansFicheDans(d, clients).length > 0 || CLES.some((k) => !d.connus.includes(k)) || Object.values(d.clients).some((c) => c.formule === undefined || !c.historique);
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
  const e = ecarts(f, sansSesOptions(c));
  return { ...c, plus: [...(c.plus ?? []), ...e.plus.filter((k) => neufs.includes(k))], moins: [...(c.moins ?? []), ...e.moins.filter((k) => neufs.includes(k))] };
}

/**
 * Au démarrage du moteur, puis à chaque lecture (si aPreparer) : chaque client a sa fiche, et les
 * nouveaux modules sont rangés. clients : la liste de recipelog-instance ({ nom, mcp, mcpCle }) ;
 * comptes : { nom: max } ; vente : { offres, options } de vente.mjs. La première fois, les fiches sont
 * faites avec les anciens réglages, qui restent sur le disque ; ensuite, ils ne sont plus jamais lus.
 */
export async function preparer(donnees, clients, comptes = {}, vente = RIEN) {
  const formules = vente.offres;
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
      const f = { ...c, modules: suivre(c.modules, d.connus), ...(c.sansOptions ? { sansOptions: { ...c.sansOptions, modules: suivre(c.sansOptions.modules, d.connus) } } : {}) };
      d.clients[nom] = f.formule === undefined ? rattacher(f, formules) : ranger(f, d.connus, formules);
    }
    d.connus = [...new Set([...CLES, ...d.connus])];
    historiser(d, vente, null);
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

/** Les nombres par défaut du panel, pour les clients dont la fiche n'en donne pas (page Factures par IA). */
async function lireDefauts(donnees) {
  const r = await lireJson(`${dossier(donnees)}/reglages.json`, {});
  return { lectures: r.defaut ?? 30, facturesAttente: r.factures?.defaut?.attente ?? 30, facturesPages: r.factures?.defaut?.pages ?? 10 };
}

export async function resume(donnees, vente = RIEN) {
  const [d, defauts, sites] = await Promise.all([lire(donnees), lireDefauts(donnees), lireSites(donnees)]);
  return {
    fiches: FICHES,
    // Ce que connaît un site pas encore mis à jour, qui n'annonce pas ses modules.
    anciens: ANCIENS,
    clients: Object.fromEntries(Object.entries(d?.clients ?? {}).map(([nom, c]) => [nom, { ...c, facture: facture(c, vente) }])),
    sites,
    defauts,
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
export async function remettre(donnees, client, droits, vente = RIEN, qui = null) {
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
  // Sa formule ou ses options ont pu disparaître ou changer depuis : il garde ce qu'il avait, le reste devient des exceptions.
  const formule = vente.offres.find((x) => x.id === f.formule) ?? vente.offres.find((x) => f.offre && x.nom === f.offre) ?? null;
  const siennes = nettoyerOptions(f.options, vente.options);
  const options = siennes.length === (f.options?.length ?? 0) ? siennes : [];
  const { modules, limites } = options.length ? sansSesOptions(f) : f;
  await regler(
    donnees,
    { client, formule: formule?.id ?? null, modules: suivre(nettoyerModules(modules), f.connus ?? ANCIENS), limites: nettoyerLimites(limites), options, prixConvenu: formule && formule.id === f.formule ? (f.prixConvenu ?? null) : null },
    vente,
    { qui, historique: Array.isArray(f.historique) ? f.historique : null },
  );
}
