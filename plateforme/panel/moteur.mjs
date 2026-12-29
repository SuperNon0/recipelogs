// Le moteur du panel : le SEUL service du panel qui pilote Docker.
// Il n'est joignable que sur le réseau Docker, par le panel, avec MOTEUR_CLE.
// Il ne fait rien lui-même : il lance recipelog-instance (le même outil qu'en
// ligne de commande) et la passerelle, puis note chaque action dans le journal.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { appendFile, chown, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { alerter, canauxAlerte, disponibilites, etatCourant, machine, pannesParJour, taille, verifier } from "./surveillance.mjs";
import { courrielRegle, envoyerCourriel } from "./courriel.mjs";
import { RefusNotif, marquer as marquerNotifs, regler as reglerNotifs, resume as resumeNotifs, vider as viderNotifs } from "./notifications.mjs";
import { RefusIA, completerPrix, iaLegale, reglerCle, reglerDefauts, resume as resumeIA } from "./ia.mjs";
import { CLES as MODULES, DEPARTS, RefusDroits, aPreparer, clientsAvecOption, clientsDe, composer, differences, ficheDe, noterEssais, oublier as oublierFiche, preparer, prixChanges, regler as reglerDroits, remettre as remettreFiche, resume as resumeDroits, suivreFormules } from "./droits.mjs";
import { PREAVIS, RefusArchive, garder as garderArchive, lireDroits, nomDe as nomArchive, noterDroits, regler as reglerArchives, resume as resumeArchives, tour as tourArchives } from "./archives.mjs";
import { RefusVente, avecFormule, avecOption, enregistrerFormules, lire as lireVente, monterFormule, regler as reglerVente, resume as resumeVente, retirerFormule, retirerOption } from "./vente.mjs";
import { demarrer as demarrerPlateforme, etat as etatPlateforme, oublierNouveautes } from "./plateforme.mjs";
import { regler as reglerNouveautes, resume as resumeNouveautes, verifier as verifierNouveautes } from "./nouveautes.mjs";
import { RefusAnnonce, action as actionAnnonce, pourStatut, resume as resumeAnnonces, tour as tourAnnonces } from "./annonces.mjs";

const CLE = process.env.MOTEUR_CLE || "";
const DONNEES = process.env.DONNEES || "/srv/recipelog";
const JOURNAL = `${DONNEES}/journal-panel.jsonl`;
const OUTIL = "/opt/recipelog/bin/recipelog-instance";
const NOM_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;
const SAUV_RE = /^[0-9]{8}-[0-9]{6}$/;
const SAUVEGARDES = `${DONNEES}/sauvegardes`;
// Heure des sauvegardes de la nuit (heure de Paris, TZ du conteneur) et jour du test (0 = dimanche).
const HEURE_SAUVEGARDE = Number(process.env.SAUVEGARDE_HEURE ?? 3);
const JOUR_TEST = Number(process.env.SAUVEGARDE_JOUR_TEST ?? 0);
const HEURE_DEMO = Number(process.env.DEMO_HEURE ?? 4); // remise à zéro des démos à HEURE_DEMO h 30
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

if (CLE.length < 32) {
  console.error("MOTEUR_CLE manquante ou trop courte.");
  process.exit(1);
}

// ------------------------------------------------------------ commandes
const sansCouleurs = (t) => t.replace(/\x1b\[[0-9;]*m/g, "");

// Rend { ok, sortie, stdout } : `sortie` mélange tout (pour le journal), `stdout` ne garde
// que la sortie standard (pour lire du JSON sans les avertissements).
// `suivi(ligne)` reçoit chaque ligne affichée, pour montrer où en est une action longue.
function lancer(cmd, args, delai = 2 * 60 * 1000, suivi = null) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { env: { ...process.env, DONNEES } });
    let sortie = "";
    let stdout = "";
    let depasse = false;
    const recu = (d, standard) => {
      sortie += d;
      if (sortie.length > 400000) sortie = sortie.slice(-200000);
      if (standard) stdout += d;
      // Chaque ligne affichée part au suivi : la console du panel en tire les étapes.
      if (suivi) for (const l of sansCouleurs(String(d)).split("\n")) if (l.trim()) suivi(l.trim().slice(0, 300));
    };
    // En texte dès l'arrivée : un « é » coupé entre deux morceaux n'est pas abîmé.
    p.stdout.setEncoding("utf8").on("data", (d) => recu(d, true));
    p.stderr.setEncoding("utf8").on("data", (d) => recu(d, false));
    const minuteur = setTimeout(() => {
      depasse = true;
      p.kill("SIGTERM");
      setTimeout(() => p.kill("SIGKILL"), 15000).unref();
    }, delai);
    p.on("close", (code) => {
      clearTimeout(minuteur);
      const texte = sansCouleurs(sortie).trim() + (depasse ? `\n⏱️ Arrêté : la commande a dépassé ${Math.round(delai / 60000)} minutes.` : "");
      ok({ ok: code === 0 && !depasse, sortie: texte.trim(), stdout: sansCouleurs(stdout).trim() });
    });
    p.on("error", (e) => {
      clearTimeout(minuteur);
      ok({ ok: false, sortie: String(e), stdout: "" });
    });
  });
}
// Lectures rapides (liste, sauvegardes…) : 2 minutes au plus.
const outil = (...args) => lancer(OUTIL, args);
// Actions qui peuvent durer (sauvegarde, restauration, mise à jour d'un gros client) : 6 heures au plus.
const outilLong = (args, suivi = null) => lancer(OUTIL, args, 6 * 3600 * 1000, suivi);
const passerelle = (...args) => lancer("docker", ["exec", "recipelog-passerelle", "node", "cli.mjs", ...args], 60 * 1000);

// Une seule action qui modifie à la fois : deux créations en même temps se
// marcheraient dessus (bases, Authentik).
// `clients` = le ou les clients touchés (« * » = tous) : pendant l'action et 3 minutes après,
// la surveillance ne les compte pas en panne (ils redémarrent exprès).
let file = Promise.resolve();
let enCours = null; // { quoi, client } de l'action qui tourne
const travail = new Map(); // client -> jusqu'à quand il est « occupé »
function unParUn(f, clients = null, quoi = "") {
  const noms = clients ? [clients].flat() : [];
  const g = async () => {
    enCours = { quoi, client: noms.join(", ") };
    for (const n of noms) travail.set(n, Infinity);
    try {
      return await f();
    } finally {
      enCours = null;
      listeCache = null;
      for (const n of noms) travail.set(n, Date.now() + 3 * 60000);
    }
  };
  const r = file.then(g, g);
  file = r.catch(() => {});
  return r;
}
const occupe = (nom) => [nom, "*"].some((k) => (travail.get(k) ?? 0) > Date.now());

// Les actions du panel ne font pas attendre le navigateur (Cloudflare coupe après 100 s) :
// elles rendent tout de suite un numéro de tâche, que le panel interroge (GET /taches/<id>).
// L'action continue et est notée dans le journal même si la page est fermée.
const taches = new Map();
const NOMS_ACTIONS = {
  "mettre-a-jour": "mise à jour",
  sauvegarder: "sauvegarde",
  restaurer: "restauration",
  "tester-sauvegarde": "test de sauvegarde",
  creer: "création",
  supprimer: "suppression",
  redemarrer: "redémarrage",
  suspendre: "mise en pause",
  reactiver: "réactivation",
  "plateforme-maj": "mise à jour de la plateforme",
  canal: "changement de version",
  "archive-restaurer": "retour d'un client supprimé",
  "archive-effacer": "effacement d'une archive",
};
function enTache(quoi, client, f) {
  // lignes : tout ce que l'outil a affiché (les 400 dernières), pour la console du panel.
  // clients : avancement client par client de « Tout mettre à jour ».
  const t = { id: randomBytes(8).toString("hex"), quoi, client, etat: "attente", etape: "", lignes: [], clients: null, resultat: null, fin: 0 };
  taches.set(t.id, t);
  const suivi = (l) => {
    t.etape = l;
    t.lignes.push(l);
    if (t.lignes.length > 400) t.lignes.splice(0, t.lignes.length - 400);
  };
  unParUn(
    () => {
      t.etat = "cours";
      return f(suivi, t);
    },
    client,
    NOMS_ACTIONS[quoi] ?? quoi,
  )
    .catch((e) => {
      console.error(e);
      return { ok: false, sortie: String(e?.message ?? e) };
    })
    .then((r) => {
      t.etat = "fini";
      t.resultat = r;
      t.fin = Date.now();
    });
  for (const [id, x] of taches) if (x.fin && x.fin < Date.now() - 3600000) taches.delete(id);
  return { tache: t.id };
}
function etatTache(id) {
  const t = taches.get(id);
  if (!t) return null;
  if (t.etat === "fini") return { etat: "fini", ...t.resultat, stdout: undefined, clients: t.clients };
  const autre = t.etat === "attente" && enCours ? `${enCours.quoi}${enCours.client ? ` (${enCours.client === "*" ? "tous les clients" : enCours.client})` : ""}` : null;
  return { etat: t.etat, etape: t.etape, attend: autre, lignes: t.lignes.slice(-300), clients: t.clients };
}

// Le journal grossirait sans fin : chaque nuit, on garde les 12 derniers mois et JOURNAL_MAX lignes
// au plus. Les écritures passent une par une, pour qu'aucune ligne ne se perde pendant le tri.
const JOURNAL_MAX = 20000;
let ecritureJournal = Promise.resolve();
const auJournal = (f) => (ecritureJournal = ecritureJournal.then(f).catch((e) => console.error("Journal :", e.message)));
const nettoyerJournal = () =>
  auJournal(async () => {
    const lignes = (await readFile(JOURNAL, "utf8").catch(() => "")).split("\n").filter((l) => l.trim());
    const limite = new Date(Date.now() - 366 * 86400000).toISOString();
    const gardees = lignes.filter((l) => (l.match(/"date":"([^"]+)"/)?.[1] ?? "") >= limite).slice(-JOURNAL_MAX);
    if (gardees.length === lignes.length) return;
    const tmp = `${JOURNAL}.tmp`;
    await writeFile(tmp, gardees.length ? `${gardees.join("\n")}\n` : "", { mode: 0o600 });
    await rename(tmp, JOURNAL);
  });

async function noter(qui, action, client, r, details = {}) {
  const ligne = {
    date: new Date().toISOString(),
    qui,
    action,
    client,
    ok: r.ok,
    details,
    // Les 30 dernières lignes suffisent pour comprendre un échec.
    sortie: String(r.sortie ?? "").split("\n").slice(-30).join("\n"),
  };
  await auJournal(() => appendFile(JOURNAL, JSON.stringify(ligne) + "\n", { mode: 0o600 }));
}

// ------------------------------------------------------------ lecture
// La liste des clients (recipelog-instance liste --json), gardée 15 s : le panel, la page
// « en pause » et la surveillance la demandent sans cesse. Vidée après chaque action.
// frais : relire tout de suite, pour décider d'après l'état du moment.
let listeCache = null;
async function clientsBruts(frais = false) {
  if (!frais && listeCache && listeCache.jusqua > Date.now()) return listeCache.valeur;
  const r = await outil("liste", "--json");
  if (!r.ok) throw new Error(r.sortie || "liste impossible");
  const valeur = JSON.parse(r.stdout || "[]");
  listeCache = { valeur, jusqua: Date.now() + 15000 };
  return valeur;
}

// État de tous les conteneurs en un seul appel à Docker : { nom: healthy | unhealthy |
// starting | running | exited… }, une clé qui change quand le conteneur est recréé ou relancé,
// et le commit de son image (étiquette mise par GitHub Actions) : sa version exacte.
async function conteneurs() {
  const format = "{{.Name}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.Image}}|{{.State.StartedAt}}|{{index .Config.Labels \"org.opencontainers.image.revision\"}}";
  const r = await lancer("sh", ["-c", `ids=$(docker ps -aq) || exit 1; [ -z "$ids" ] || docker inspect --format '${format}' $ids`], 20000);
  const etats = {};
  const cles = {};
  const revisions = {};
  for (const l of r.stdout.split("\n")) {
    const [n, statut, sante, image, debut, revision] = l.split("|");
    if (!n || !statut) continue;
    const nom = n.replace(/^\//, "");
    etats[nom] = statut !== "running" ? statut : sante || "running";
    cles[nom] = `${image}|${debut}`;
    if (/^[0-9a-f]{40}$/.test(revision ?? "")) revisions[nom] = revision;
  }
  return { ok: r.ok || Object.keys(etats).length > 0, etats, cles, revisions };
}

// Le moteur n'est pas sur le réseau des clients : il demande la version dans le conteneur
// lui-même, une seule fois tant que le conteneur n'a pas été relancé.
const versions = new Map(); // nom -> { cle, version }
const LIRE_VERSION = `fetch("http://127.0.0.1:3000/api/health").then((r) => r.json()).then((j) => process.stdout.write(String(j.version ?? "")))`;
async function versionDe(nom, cle) {
  const v = versions.get(nom);
  if (v && cle && v.cle === cle) return v.version;
  const r = await lancer("docker", ["exec", `rl-${nom}`, "node", "-e", LIRE_VERSION], 8000);
  const version = r.ok && r.stdout ? r.stdout.slice(0, 40) : null;
  if (version && cle) versions.set(nom, { cle, version });
  return version;
}

async function parPaquets(liste, n, f) {
  for (let i = 0; i < liste.length; i += n) await Promise.all(liste.slice(i, i + n).map(f));
}

// Chaque client a sa fiche de droits (droits.mjs). La première fois, elle est faite avec les anciens
// réglages ; ensuite, avec chaque client créé en ligne de commande. Sans réponse d'Authentik on ne
// fait rien (le nombre de comptes manquerait) : on réessaie au tour suivant.
const vente = () => lireVente(DONNEES);
const formules = async () => (await vente()).offres;
async function preparerDroits() {
  const bruts = await clientsBruts();
  if (!(await aPreparer(DONNEES, bruts))) return;
  const r = await passerelle("resume");
  if (!r.ok) throw new Error(`comptes illisibles (${r.sortie})`);
  const comptes = Object.fromEntries(Object.entries(JSON.parse(r.stdout)).map(([nom, p]) => [nom, p.max]));
  const { nouveaux } = await preparer(DONNEES, bruts, comptes, await vente());
  if (nouveaux.length) console.log(`Fiches de droits faites : ${nouveaux.join(", ")}.`);
}
async function droitsPrets() {
  await preparerDroits().catch((e) => console.error("Fiches de droits :", e.message));
  return resumeDroits(DONNEES, await vente());
}

async function clients() {
  const [bruts, resume, cont, droits] = await Promise.all([clientsBruts(), passerelle("resume"), conteneurs(), droitsPrets()]);
  const tous = bruts.map((c) => ({ ...c }));
  let places = {};
  try {
    places = resume.ok ? JSON.parse(resume.stdout) : {};
  } catch {
    places = {};
  }
  await parPaquets(tous, 6, async (c) => {
    const etat = cont.etats[`rl-${c.nom}`];
    c.version = c.suspendu || (etat !== "healthy" && etat !== "running") ? null : await versionDe(c.nom, cont.cles[`rl-${c.nom}`]);
    c.places = places[c.nom] ?? null;
    // L'accès de Claude est dans sa fiche ; celui noté dans son instance ne sert qu'aux applis d'avant.
    const fiche = droits.clients[c.nom];
    if (fiche) Object.assign(c, { mcp: fiche.modules.includes("mcp"), mcpCle: fiche.limites.mcpCle === true, offre: fiche.offre ?? null, lecture: fiche.lecture ?? null });
    c.sauvegarde = await resumeSauvegardes(c.nom);
    c.occupe = occupe(c.nom);
    c.revision = cont.revisions[`rl-${c.nom}`] ?? null;
  });
  // Nouvelle version disponible pour chacun (calculé avec ce que GitHub a dit à la dernière vérification).
  try {
    const n = await resumeNouveautes({ clients: tous, vitrine: null, plateforme: null });
    for (const c of tous) c.maj = n.parClient[c.nom] ?? null;
  } catch (e) {
    console.error("Nouveautés :", e.message);
  }
  return tous;
}

// ------------------------------------------------------------ nouvelles versions (nouveautes.mjs)
async function entreeNouveautes() {
  const [bruts, cont, vi, pf, vd] = await Promise.all([
    clientsBruts().catch(() => []),
    conteneurs(),
    readFile(`${DONNEES}/vitrine/code/.commit`, "utf8").catch(() => ""),
    etatPlateforme().catch(() => null),
    stat(`${DONNEES}/vitrine/code/.version`).catch(() => null),
  ]);
  return {
    clients: bruts.map((c) => ({ ...c, revision: cont.revisions[`rl-${c.nom}`] ?? null })),
    vitrine: vi.trim() || null,
    // Date du dernier téléchargement : sert quand le commit n'est pas noté (vitrine d'avant #174).
    vitrineDate: vd ? vd.mtime.toISOString() : null,
    plateforme: pf,
  };
}
async function nouveautes() {
  const e = await entreeNouveautes();
  const r = await resumeNouveautes(e);
  return { ...r, plateforme: e.plateforme?.nouveautes ? { enRetard: e.plateforme.nouveautes.enRetard } : null };
}
let verificationEnCours = null;
function verifierMaintenant() {
  verificationEnCours ??= verifierNouveautes(entreeNouveautes, alerter).finally(() => (verificationEnCours = null));
  return verificationEnCours;
}

// Dernière sauvegarde et dernier test, lus directement sur le disque.
async function resumeSauvegardes(nom) {
  const dossier = `${SAUVEGARDES}/${nom}`;
  let ids = [];
  try {
    ids = (await readdir(dossier)).filter((x) => SAUV_RE.test(x)).sort().reverse();
  } catch {
    return { nombre: 0, derniere: null, test: null };
  }
  let derniere = null;
  let test = null;
  try {
    derniere = ids[0] ? JSON.parse(await readFile(`${dossier}/${ids[0]}/infos.json`, "utf8")) : null;
  } catch {
    derniere = null;
  }
  try {
    test = JSON.parse(await readFile(`${dossier}/dernier-test.json`, "utf8"));
  } catch {
    test = null;
  }
  return { nombre: ids.length, derniere, test };
}

// Vitrine : demandes reçues par le formulaire, bandeau, version du code.
async function vitrine() {
  const r = await outil("vitrine", "demandes", "--json");
  let donnees = { demandes: [], traitees: [] };
  try {
    donnees = JSON.parse(r.stdout);
  } catch {
    /* pas encore de vitrine */
  }
  const lire = async (f) => (await readFile(`${DONNEES}/vitrine/${f}`, "utf8").catch(() => "")).trim();
  const traitees = new Set(donnees.traitees);
  return {
    version: (await lire("code/.version")) || null,
    commit: (await lire("code/.commit")) || null,
    bandeau: await lire("reglages/bandeau.txt"),
    demandes: donnees.demandes.reverse().map((d) => ({ ...d, cle: `${d.date}|${d.email}`, traitee: traitees.has(`${d.date}|${d.email}`) })),
  };
}

async function journal(n = 100) {
  try {
    // Ligne par ligne : une ligne abîmée (coupure pendant l'écriture) ne vide pas tout le journal.
    return (await readFile(JOURNAL, "utf8"))
      .split("\n")
      .flatMap((l) => {
        try {
          return l.trim() ? [JSON.parse(l)] : [];
        } catch {
          return [];
        }
      })
      .slice(-n)
      .reverse();
  } catch {
    return [];
  }
}

// ------------------------------------------------------------ santé et usage (lot 5)
const DOMAINE = process.env.DOMAINE || "recipelog.cc";
const CANAL_DEFAUT = process.env.CANAL_DEFAUT || "instance";
// Étiquettes d'image construites par GitHub (voir recipelog-instance, CANAUX_RE).
const CANAUX = ["instance", "beta-instance", "plateforme", "beta", "stable"];
let santeCache = null;

const octets = (t) => {
  const m = String(t).trim().match(/^([\d.]+)\s*([KMGT]?i?B)$/i);
  if (!m) return null;
  const u = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 }[m[2].toUpperCase()] ?? 1;
  return Math.round(Number(m[1]) * u);
};

// Usage de l'appli d'un client, lu dans sa base (lecture seule).
async function usage(nom) {
  const db = `rl_${nom.replace(/-/g, "_")}`;
  const sql = `SELECT (SELECT count(*) FROM recipes), (SELECT count(*) FROM recipes WHERE updated_at > now() - interval '30 days'), (SELECT count(*) FROM accounts WHERE status = 'active'), (SELECT to_char(max(last_seen_at), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM accounts), (SELECT count(*) FROM purchase_orders), pg_database_size(current_database())`;
  const r = await lancer("docker", ["exec", "recipelog-postgres", "psql", "-U", "postgres", "-d", db, "-tA", "-F", "|", "-c", sql], 20000);
  if (!r.ok) return null;
  const [recettes, recettes30, comptes, derniere, factures, base] = r.sortie.split("|");
  return { recettes: Number(recettes), recettes30: Number(recettes30), comptes: Number(comptes), derniereActivite: derniere || null, factures: Number(factures), base: Number(base) };
}

async function sante() {
  if (santeCache && santeCache.jusqua > Date.now()) return santeCache.valeur;
  const tous = await clientsBruts().catch(() => []);
  const stats = await lancer("docker", ["stats", "--no-stream", "--format", "{{json .}}"], 30000);
  const parConteneur = {};
  for (const l of stats.ok ? stats.sortie.split("\n") : []) {
    try {
      const j = JSON.parse(l);
      const [mem, max] = String(j.MemUsage).split("/");
      parConteneur[j.Name] = { cpu: Number.parseFloat(j.CPUPerc) || 0, memoire: octets(mem), memoireMax: octets(max) };
    } catch {
      /* ligne illisible */
    }
  }
  const clients = {};
  await Promise.all(
    tous.map(async (c) => {
      clients[c.nom] = {
        ...(parConteneur[`rl-${c.nom}`] ?? { cpu: null, memoire: null, memoireMax: null }),
        fichiers: await taille(`${DONNEES}/instances/${c.nom}/uploads`),
        sauvegardes: await taille(`${DONNEES}/sauvegardes/${c.nom}`),
        usage: await usage(c.nom),
      };
    }),
  );
  const plateforme = Object.entries(parConteneur)
    .filter(([n]) => !n.startsWith("rl-"))
    .reduce((s, [, v]) => ({ cpu: s.cpu + v.cpu, memoire: s.memoire + (v.memoire ?? 0) }), { cpu: 0, memoire: 0 });
  const valeur = {
    date: new Date().toISOString(),
    machine: await machine(),
    plateforme,
    clients,
    services: etatCourant(),
    disponibilite: await disponibilites(30),
    alertes: await canauxAlerte(),
  };
  santeCache = { valeur, jusqua: Date.now() + 60000 };
  return valeur;
}

// Page de statut publique : par composant, minutes de panne par jour (90 jours), sans nom de client.
async function statutPublic() {
  const p = await pannesParJour(90);
  const fusion = (filtre) => {
    const jours = {};
    for (const [cible, j] of Object.entries(p)) if (filtre(cible)) for (const [d, m] of Object.entries(j)) jours[d] = Math.max(jours[d] ?? 0, Math.round(m));
    return jours;
  };
  const courant = etatCourant();
  const enPanne = (filtre) => Object.entries(courant).some(([c, v]) => filtre(c) && !v.ok);
  // Une panne de la base, de l'aiguilleur ou de l'accès depuis internet coupe aussi les sites.
  const sites = (c) => (c.startsWith("client:") && c !== "client:demo") || ["service:base", "service:aiguilleur", "service:acces"].includes(c);
  const composants = [
    ["Sites RecipeLog des clients", sites],
    ["Connexion", (c) => c === "service:connexion"],
    ["Site vitrine", (c) => c === "service:vitrine"],
    ["Démo en ligne", (c) => c === "client:demo"],
  ].map(([nom, f]) => ({ nom, ok: !enPanne(f), jours: fusion(f) }));
  return { date: new Date().toISOString(), composants };
}

// ------------------------------------------------------------ support (lot 5)
const SUPPORT = `${DONNEES}/support`;
const ID_TICKET = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/;

async function tickets() {
  const tous = [];
  let clients = [];
  try {
    clients = (await readdir(SUPPORT, { withFileTypes: true })).filter((d) => d.isDirectory() && NOM_RE.test(d.name)).map((d) => d.name);
  } catch {
    return [];
  }
  for (const c of clients) {
    for (const f of (await readdir(`${SUPPORT}/${c}`).catch(() => [])).filter((n) => n.endsWith(".json"))) {
      try {
        tous.push(JSON.parse(await readFile(`${SUPPORT}/${c}/${f}`, "utf8")));
      } catch {
        /* en cours d'écriture */
      }
    }
  }
  return tous.sort((a, b) => String(b.maj).localeCompare(String(a.maj)));
}

async function ecrireTicket(t) {
  const f = `${SUPPORT}/${t.client}/${t.id}.json`;
  const tmp = `${f}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(t, null, 1), { mode: 0o644 });
  await chown(tmp, 1000, 1000).catch(() => {});
  await rename(tmp, f);
}

async function actionTicket(qui, nom, id, act, corps) {
  exiger(NOM_RE.test(nom) && ID_TICKET.test(id), "Demande inconnue.");
  let t;
  try {
    t = JSON.parse(await readFile(`${SUPPORT}/${nom}/${id}.json`, "utf8"));
  } catch {
    throw new Refus(404, "Demande introuvable.");
  }
  const date = new Date().toISOString();
  let courriel = null;
  switch (act) {
    case "repondre": {
      const texte = typeof corps.texte === "string" ? corps.texte.replace(/\r/g, "").trim().slice(0, 5000) : "";
      exiger(texte.length > 0, "La réponse est vide.");
      t.messages.push({ de: "support", qui, texte, date });
      t.statut = corps.fermer ? "ferme" : "repondu";
      t.luClient = false;
      t.luSupport = true;
      t.maj = date;
      courriel = texte;
      break;
    }
    case "fermer":
      t.statut = "ferme";
      t.luSupport = true;
      t.maj = date;
      break;
    case "rouvrir":
      t.statut = "ouvert";
      t.maj = date;
      break;
    case "lu":
      t.luSupport = true;
      break;
    case "note": {
      const texte = typeof corps.texte === "string" ? corps.texte.trim().slice(0, 2000) : "";
      t.notes = texte;
      break;
    }
    default:
      throw new Refus(404, "Action inconnue.");
  }
  await ecrireTicket(t);
  let envoi = null;
  if (courriel && courrielRegle()) {
    envoi = await envoyerCourriel({
      a: t.email,
      sujet: "RecipeLog : réponse à ta demande",
      texte: `Bonjour,\n\n${courriel}\n\n—\nRetrouve la conversation dans RecipeLog : https://${nom}.${DOMAINE}/settings/support\n(Réglages → Signaler un problème). Pour répondre, écris-y directement.`,
    })
      .then(() => "envoye")
      .catch((e) => {
        console.error("Réponse non envoyée par email :", e.message);
        return "echec";
      });
  }
  if (act !== "lu" && act !== "note") await noter(qui, `support-${act}`, nom, { ok: true, sortie: "" }, { demande: id, ...(envoi ? { courriel: envoi } : {}) });
  return { ok: true, demande: t, email: envoi };
}

// ------------------------------------------------------------ maintenance et messages (lot 6)
async function contexteAnnonces(qui) {
  const noms = (await clientsBruts().catch(() => [])).map((c) => c.nom);
  const equipe = async (nom) => {
    const r = await passerelle("equipe", nom);
    return r.ok ? (JSON.parse(r.stdout).membres ?? []) : null;
  };
  return { qui, clients: noms, equipe, noter, alerter };
}

// ------------------------------------------------------------ Claude sur le panel (MCP)
// generation : changée par « Déconnecter Claude », elle invalide tous les jetons déjà donnés.
const FICHIER_MCP = `${DONNEES}/panel-mcp.json`;
async function lireMcpPanel() {
  try {
    const m = JSON.parse(await readFile(FICHIER_MCP, "utf8"));
    return { generation: Number.isInteger(m.generation) ? m.generation : 1, connexions: Array.isArray(m.connexions) ? m.connexions.slice(0, 10) : [] };
  } catch {
    return { generation: 1, connexions: [] };
  }
}
let ecritureMcp = Promise.resolve();
function changerMcpPanel(f) {
  const r = ecritureMcp.then(async () => {
    const m = await lireMcpPanel();
    f(m);
    await writeFile(`${FICHIER_MCP}.tmp`, JSON.stringify(m), { mode: 0o600 });
    await rename(`${FICHIER_MCP}.tmp`, FICHIER_MCP);
    return m;
  });
  ecritureMcp = r.catch(() => {});
  return r;
}

// ------------------------------------------------------------ routes
class Refus extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}
const exiger = (cond, message) => {
  if (!cond) throw new Refus(400, message);
};
const entier = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

async function action(qui, nom, act, corps) {
  exiger(NOM_RE.test(nom), "Nom de client invalide.");
  let details = {};
  let formule = null;
  let args; // action de recipelog-instance : passe par la file d'attente, rend un numéro de tâche
  switch (act) {
    case "mettre-a-jour":
    case "redemarrer":
    case "suspendre":
    case "demo-figer":
    case "demo-remettre":
    case "tester-sauvegarde":
      args = [act, nom];
      break;
    case "reactiver":
      args = ["reactiver", nom];
      // Essai terminé : on le prolonge de N jours, ou (sans `essai`) le client devient un client normal.
      if (corps.essai !== undefined && corps.essai !== null && corps.essai !== 0) {
        exiger(entier(corps.essai, 1, 3650), "Durée d'essai invalide.");
        details = { essai: corps.essai };
        args.push("--essai", String(corps.essai));
      }
      break;
    case "canal":
      exiger(CANAUX.includes(corps.canal), "Canal inconnu.");
      details = { canal: corps.canal };
      args = ["canal", nom, corps.canal];
      break;
    case "essai":
      exiger(entier(corps.jours, 0, 3650), "Durée d'essai invalide.");
      details = { jours: corps.jours };
      args = ["essai", nom, String(corps.jours)];
      break;
    // Client qui ne paie plus : il garde son site et ses données, sans rien pouvoir modifier.
    case "lecture": {
      exiger(typeof corps.oui === "boolean", "Lecture seule : oui ou non.");
      const c = (await clientsBruts()).find((x) => x.nom === nom);
      exiger(c, "Client inconnu.");
      const { clients: fiches, sites } = await droitsPrets();
      exiger(!corps.oui || sites[nom]?.sait.includes("lecture"), "Son RecipeLog est trop ancien pour la lecture seule : mets-le à jour d'abord, ou mets-le en pause.");
      exiger(corps.oui || fiches[nom]?.lecture?.raison !== "essai", "Son essai est fini : prolonge-le ou passe-le en client normal.");
      await noterEssais(DONNEES, { [nom]: { essaiFin: c.essaiFin, lecture: corps.oui ? "manuel" : null } }, await vente(), qui);
      const r = { ok: true, sortie: corps.oui ? `${nom} est en lecture seule : il peut consulter et exporter.` : `${nom} peut de nouveau tout modifier.` };
      await noter(qui, corps.oui ? "lecture-seule" : "lecture-fin", nom, r);
      return r;
    }
    case "inviter":
    case "renvoyer":
    case "retirer": {
      exiger(EMAIL_RE.test(corps.email ?? ""), "Adresse email invalide.");
      const email = corps.email.trim().toLowerCase();
      details = { email };
      const r = await passerelle(act, nom, email);
      await noter(qui, act, nom, r, details);
      return r;
    }
    case "sauvegarder":
      args = ["sauvegarder", nom, "--etiquette", "manuelle"];
      break;
    case "restaurer":
      exiger(SAUV_RE.test(corps.sauvegarde ?? ""), "Sauvegarde inconnue.");
      exiger(corps.confirmation === nom, "Tape le nom du client pour confirmer.");
      details = { sauvegarde: corps.sauvegarde };
      args = ["restaurer", nom, corps.sauvegarde, "--oui"];
      break;
    case "supprimer":
      exiger(corps.confirmation === nom, "Tape le nom du client pour confirmer.");
      args = ["supprimer", nom, "--oui"];
      break;
    default:
      throw new Refus(404, "Action inconnue.");
  }
  if (corps.formule && (act === "essai" || act === "reactiver")) {
    formule = (await formules()).find((x) => x.id === corps.formule);
    exiger(formule, "Cette formule n'existe plus : recharge la page.");
    details = { ...details, formule: formule.nom };
  }
  return enTache(act, nom, async (suivi) => {
    const r = await outilLong(args, suivi);
    // Client supprimé : ses droits partent dans son archive, et un nouveau client du même nom
    // n'en hérite pas.
    if (act === "supprimer" && r.ok) {
      await oublierFiche(DONNEES, nom)
        .then((fiche) => noterDroits(DONNEES, nom, { fiche }))
        .catch((e) => console.error("Droits de l'archive :", e.message));
    }
    // Suite d'un essai : la formule qu'il a choisie (sans les exceptions de l'essai), et fin de la lecture seule.
    if (r.ok && formule) await reglerDroits(DONNEES, { client: nom, formule: formule.id, ...composer(formule, {}) }, await vente(), { qui });
    if (r.ok && (act === "essai" || act === "reactiver")) await suivreEssais([nom], qui);
    await noter(qui, act, nom, r, details);
    return r;
  });
}

// ------------------------------------------------------------ clients supprimés (archives.mjs)
async function actionArchive(qui, id, act, corps) {
  const nom = await nomArchive(DONNEES, id);
  if (act === "garder") {
    const jusque = await garderArchive(DONNEES, id);
    await noter(qui, "archive-garder", nom, { ok: true, sortie: "" }, { jusque });
    return { ok: true, ...(await resumeArchives(DONNEES)) };
  }
  exiger(corps.confirmation === nom, "Tape le nom du client pour confirmer.");
  if (act === "effacer") {
    return enTache("archive-effacer", null, async (suivi) => {
      const r = await outilLong(["effacer-archive", id, "--oui"], suivi);
      await noter(qui, "archive-effacer", nom, r, { archive: id });
      return r;
    });
  }
  exiger(act === "restaurer", "Action inconnue.");
  exiger(!(await clientsBruts()).some((c) => c.nom === nom), `Un client « ${nom} » existe déjà : supprime-le d'abord.`);
  return enTache("archive-restaurer", nom, async (suivi) => {
    // Ses droits d'abord : son site les lit dès qu'il démarre.
    let droits = await lireDroits(DONNEES, id);
    if (!droits.fiche) {
      // Archive d'avant les fiches de droits : l'accès de Claude n'est noté que dans son instance.
      const conf = (await lancer("tar", ["-xzOf", `${DONNEES}/archives/${id}/fichiers.tar.gz`, "./instance.conf"], 10 * 60 * 1000)).stdout;
      droits = { ...droits, mcp: !/^MCP=non$/m.test(conf), mcpCle: !/^MCP_CLE=non$/m.test(conf) };
    }
    await remettreFiche(DONNEES, nom, droits, await vente(), qui);
    const max = (await ficheDe(DONNEES, nom))?.limites.comptes ?? 0;
    const args = ["restaurer-archive", id, "--oui", "--max", String(max)];
    if (corps.inviter === true) args.push("--inviter");
    const r = await outilLong(args, suivi);
    if (!r.ok) await oublierDroits(nom);
    else await suivreEssais([nom], qui);
    await noter(qui, "archive-restaurer", nom, r, { archive: id, invitations: corps.inviter === true });
    return r;
  });
}
const oublierDroits = (nom) => oublierFiche(DONNEES, nom).catch((e) => console.error("Fiche de droits :", e.message));

async function creer(qui, c) {
  exiger(NOM_RE.test(c.nom ?? ""), "Nom invalide : 2 à 32 caractères, minuscules, chiffres et tirets.");
  exiger(!c.responsable || EMAIL_RE.test(c.responsable), "Adresse du responsable invalide.");
  exiger(entier(c.essai ?? 0, 0, 3650), "Durée d'essai invalide.");
  exiger(c.comptes == null || entier(c.comptes, 1, 10000), "Nombre de comptes invalide.");
  const depart = c.depart ?? "vide";
  exiger(DEPARTS.includes(depart), "Pack de départ inconnu.");
  const canal = c.canal ?? CANAL_DEFAUT;
  exiger(CANAUX.includes(canal), "Canal inconnu.");
  // Sa formule, avec un autre nombre de comptes si demandé. Sans formule : tout, à la carte.
  const formule = c.formule == null ? null : (await formules()).find((x) => x.id === c.formule);
  exiger(formule !== undefined, "Cette formule n'existe plus : recharge la page.");
  const droits = composer(formule ?? { modules: MODULES, limites: {} }, c.comptes == null ? {} : { ajustes: { comptes: c.comptes } });
  const claude = droits.modules.includes("mcp");

  const args = ["creer", c.nom, "--canal", canal, "--max", String(droits.limites.comptes ?? 0)];
  if (c.responsable) args.push("--responsable", c.responsable.trim().toLowerCase());
  if (c.essai) args.push("--essai", String(c.essai));
  if (!claude) args.push("--sans-mcp");
  if (claude && droits.limites.mcpCle) args.push("--mcp-cle");
  return enTache("creer", c.nom, async (suivi) => {
    await preparerDroits();
    const nouveau = !(await clientsBruts()).some((x) => x.nom === c.nom);
    // Sa fiche d'abord : son site la lit dès qu'il démarre. Celle d'un ancien client du même nom,
    // supprimé en ligne de commande, est oubliée.
    if (nouveau) {
      await oublierDroits(c.nom);
      await reglerDroits(DONNEES, { client: c.nom, formule: formule?.id ?? null, ...droits, depart }, await vente(), { qui });
    }
    const r = await outilLong(args, suivi);
    if (!r.ok && nouveau && !(await clientsBruts()).some((x) => x.nom === c.nom)) await oublierDroits(c.nom);
    if (r.ok) await suivreEssais([c.nom], qui);
    await noter(qui, "creer", c.nom, r, { formule: formule?.nom ?? "à la carte", responsable: c.responsable || null, comptes: droits.limites.comptes ?? null, essai: c.essai || null, canal, depart });
    return r;
  });
}

// ------------------------------------------------------------ formules (vente.mjs)
/** Refus de vente.mjs ou de droits.mjs → erreur 400 avec son message. */
async function ouRefus(f) {
  try {
    return await f();
  } catch (e) {
    if (e instanceof RefusVente || e instanceof RefusDroits) throw new Refus(400, e.message);
    throw e;
  }
}

/** Les clients d'une formule la suivent : on montre d'abord qui gagne ou perd quoi (« apercu »), puis on enregistre. */
async function actionFormule(qui, act, corps) {
  await preparerDroits();
  if (act === "monter") return monterFormule(DONNEES, corps.id);
  if (act === "retirer") {
    const suivie = await clientsDe(DONNEES, corps.id);
    exiger(!suivie.length, `Encore suivie par ${suivie.join(", ")} : change d'abord leur formule (onglet Modules).`);
    const nom = (await formules()).find((x) => x.id === corps.id)?.nom;
    const v = await retirerFormule(DONNEES, corps.id);
    await noter(qui, "formule-retiree", nom, { ok: true, sortie: "" });
    return v;
  }
  if (act !== "enregistrer" && act !== "apercu") throw new Refus(404, "Action inconnue.");
  const voulu = await avecFormule(DONNEES, corps);
  if (act === "apercu") return apercuVente(voulu);
  const v = await enregistrerFormules(DONNEES, voulu);
  const touches = await suivreFormules(DONNEES, v, { qui });
  await noter(qui, "formule", corps.nom, { ok: true, sortie: "" }, { clients: touches.map((t) => t.client).join(", ") || null });
  await noterTouches(qui, touches);
  return { ...v, touches };
}
/** Avant d'enregistrer : qui gagne ou perd quoi, et qui paiera un autre prix. */
const apercuVente = async (voulu) => ({ touches: await suivreFormules(DONNEES, voulu, { apercu: true }), prix: await prixChanges(DONNEES, await vente(), voulu) });
async function noterTouches(qui, touches) {
  for (const t of touches) await noter(qui, "droits", t.client, { ok: true, sortie: "" }, { suit: t.formule, ...t.differences });
}

/** Une option vendue en plus d'une formule : comme une formule, ses clients la suivent. */
async function actionOption(qui, act, corps) {
  await preparerDroits();
  if (act === "retirer") {
    const prise = await clientsAvecOption(DONNEES, corps.id);
    exiger(!prise.length, `Encore prise par ${prise.join(", ")} : retire-la d'abord chez eux (onglet Modules).`);
    const nom = (await vente()).options.find((x) => x.id === corps.id)?.nom;
    const v = await retirerOption(DONNEES, corps.id);
    await noter(qui, "option-retiree", nom, { ok: true, sortie: "" });
    return v;
  }
  if (act !== "enregistrer" && act !== "apercu") throw new Refus(404, "Action inconnue.");
  const voulu = await avecOption(DONNEES, corps);
  if (act === "apercu") return apercuVente(voulu);
  const v = await enregistrerFormules(DONNEES, voulu);
  const touches = await suivreFormules(DONNEES, v, { qui });
  await noter(qui, "option", corps.nom, { ok: true, sortie: "" }, { clients: touches.map((t) => t.client).join(", ") || null });
  await noterTouches(qui, touches);
  return { ...v, touches };
}

// « Tout mettre à jour » : client après client. Au premier qui rate (il est remis tout seul
// sur sa version d'avant), on s'arrête : les suivants gardent leur version.
function toutMettreAJour(qui) {
  return enTache("mettre-a-jour", "*", async (suivi, t) => {
    const noms = (await clientsBruts()).map((c) => c.nom);
    // Une ligne par client dans la console : attente, en cours, fait, déjà à jour, échec.
    t.clients = noms.map((nom) => ({ nom, etat: "attente" }));
    let sortie = "";
    let ok = true;
    for (const [i, nom] of noms.entries()) {
      t.clients[i].etat = "cours";
      // Repère pour la console : les étapes du client en cours se lisent après cette ligne.
      suivi(`### ${nom}`);
      const r = await outilLong(["mettre-a-jour", nom, "--lot"], suivi);
      t.clients[i].etat = !r.ok ? "echec" : /déjà à jour|est en pause|garde la sienne/.test(r.sortie) ? "inchange" : "fait";
      sortie += `${r.sortie}\n`;
      if (!r.ok) {
        ok = false;
        const reste = noms.slice(i + 1);
        sortie += `Arrêt après l'échec de ${nom}.${reste.length ? ` Pas mis à jour : ${reste.join(", ")}.` : ""}\n`;
        break;
      }
    }
    await outilLong(["menage"]);
    const r = { ok, sortie: sortie.trim() };
    await noter(qui, "mettre-a-jour", "tous", r);
    return r;
  });
}

async function lireCorps(req) {
  const morceaux = [];
  let taille = 0;
  for await (const m of req) {
    taille += m.length;
    if (taille > 64 * 1024) throw new Refus(413, "Trop gros.");
    morceaux.push(m);
  }
  if (!morceaux.length) return {};
  try {
    return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
  } catch {
    throw new Refus(400, "JSON invalide.");
  }
}

function cleOk(req) {
  const donnee = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(donnee);
  const b = Buffer.from(CLE);
  return a.length === b.length && timingSafeEqual(a, b);
}

const repondre = (res, statut, corps) => {
  res.writeHead(statut, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(corps));
};

createServer(async (req, res) => {
  let url;
  let morceaux;
  try {
    // Dans le « try » : une adresse mal écrite (%zz) rend une erreur 400 au lieu d'arrêter le moteur.
    try {
      url = new URL(req.url, "http://moteur");
      morceaux = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return repondre(res, 400, { error: "refus", message: "Adresse invalide." });
    }
    if (url.pathname === "/sante") return repondre(res, 200, { ok: true });
    if (!cleOk(req)) return repondre(res, 401, { error: "cle_invalide" });
    const qui = String(req.headers["x-qui"] ?? "inconnu").slice(0, 254);

    // Rend 202 + un numéro de tâche pour les actions passées par la file d'attente.
    const rendre = (r) => (r.tache ? repondre(res, 202, r) : repondre(res, r.ok ? 200 : 500, { ok: r.ok, sortie: r.sortie }));

    if (req.method === "GET" && url.pathname === "/clients") return repondre(res, 200, { clients: await clients(), canal: CANAL_DEFAUT });
    if (req.method === "GET" && morceaux[0] === "taches" && morceaux.length === 2) {
      const t = etatTache(morceaux[1]);
      return t ? repondre(res, 200, t) : repondre(res, 404, { error: "refus", message: "Action introuvable : le moteur a redémarré. Regarde le journal pour savoir si elle a abouti." });
    }
    // Pour la page « en pause / redémarre / adresse inconnue » : rien d'autre que l'état.
    if (req.method === "GET" && morceaux[0] === "etat" && morceaux.length === 2) {
      const c = NOM_RE.test(morceaux[1]) ? (await clientsBruts()).find((x) => x.nom === morceaux[1]) : null;
      return repondre(res, 200, { etat: !c ? "inconnu" : c.suspendu ? "pause" : "demarre" });
    }
    if (req.method === "GET" && url.pathname === "/journal") return repondre(res, 200, { journal: await journal() });
    if (req.method === "GET" && morceaux[0] === "clients" && morceaux[2] === "equipe" && morceaux.length === 3) {
      exiger(NOM_RE.test(morceaux[1]), "Nom de client invalide.");
      const r = await passerelle("equipe", morceaux[1]);
      if (!r.ok) return repondre(res, 502, { error: "passerelle", message: r.sortie });
      return repondre(res, 200, JSON.parse(r.stdout));
    }
    if (req.method === "GET" && morceaux[0] === "clients" && morceaux[2] === "sauvegardes" && morceaux.length === 3) {
      exiger(NOM_RE.test(morceaux[1]), "Nom de client invalide.");
      const r = await outil("sauvegardes", morceaux[1], "--json");
      if (!r.ok) return repondre(res, 500, { error: "sauvegardes", message: r.sortie });
      return repondre(res, 200, JSON.parse(r.stdout));
    }
    // Téléchargement : archive .tar.gz envoyée au fil de l'eau (base + fichiers, sans mots de passe).
    if (req.method === "GET" && morceaux[0] === "clients" && morceaux[2] === "sauvegardes" && morceaux[4] === "export" && morceaux.length === 5) {
      const [, nom, , id] = morceaux;
      exiger(NOM_RE.test(nom) && SAUV_RE.test(id), "Sauvegarde inconnue.");
      try {
        await readFile(`${SAUVEGARDES}/${nom}/${id}/infos.json`);
      } catch {
        return repondre(res, 404, { error: "introuvable" });
      }
      await noter(qui, "telecharger", nom, { ok: true, sortie: "" }, { sauvegarde: id });
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="recipelog-${nom}-${id}.tar.gz"`,
      });
      const p = spawn(OUTIL, ["exporter", nom, id], { env: { ...process.env, DONNEES } });
      p.stdout.pipe(res);
      p.stderr.on("data", (d) => console.error("export :", String(d).trim()));
      p.on("error", (e) => {
        console.error("export :", e.message);
        res.destroy();
      });
      // Une archive coupée en route ne doit pas passer pour complète : on casse la connexion.
      p.on("close", (code) => {
        if (code !== 0) res.destroy();
      });
      res.on("close", () => p.kill("SIGTERM"));
      return;
    }
    if (req.method === "GET" && url.pathname === "/vitrine") return repondre(res, 200, await vitrine());
    if (req.method === "GET" && url.pathname === "/mesures") return repondre(res, 200, await sante());
    if (req.method === "GET" && url.pathname === "/statut") return repondre(res, 200, { ...(await statutPublic()), maintenances: await pourStatut() });
    if (req.method === "GET" && url.pathname === "/annonces") return repondre(res, 200, await resumeAnnonces());
    if (req.method === "POST" && morceaux[0] === "annonces" && morceaux.length >= 2 && morceaux.length <= 3) {
      try {
        const corps = await lireCorps(req);
        return repondre(res, 200, await actionAnnonce(morceaux[1], morceaux[2] ?? null, corps, await contexteAnnonces(qui)));
      } catch (e) {
        if (e instanceof RefusAnnonce) throw new Refus(e.statut, e.message);
        throw e;
      }
    }
    // Fiche de droits de chaque client : ses modules et ses limites, d'un seul coup (droits.mjs).
    if (req.method === "GET" && url.pathname === "/droits") return repondre(res, 200, await droitsPrets());
    if (req.method === "POST" && url.pathname === "/droits") {
      const corps = await lireCorps(req);
      exiger((await clientsBruts()).some((c) => c.nom === corps.client), "Client inconnu.");
      await preparerDroits();
      const r = await ouRefus(async () => reglerDroits(DONNEES, corps, await vente(), { qui }));
      await noter(qui, "droits", corps.client, { ok: true, sortie: "" }, differences(r.avant, r.apres));
      return repondre(res, 200, await resumeDroits(DONNEES, await vente()));
    }
    // Clients supprimés : archives, durée de garde, retour ou effacement (archives.mjs).
    if (morceaux[0] === "archives") {
      try {
        if (req.method === "GET" && morceaux.length === 1) return repondre(res, 200, await resumeArchives(DONNEES));
        if (req.method === "POST" && url.pathname === "/archives/reglages") {
          const jours = await reglerArchives(DONNEES, await lireCorps(req));
          await noter(qui, "archives-reglages", "plateforme", { ok: true, sortie: "" }, { jours });
          return repondre(res, 200, await resumeArchives(DONNEES));
        }
        if (req.method === "POST" && morceaux.length === 3) {
          const r = await actionArchive(qui, morceaux[1], morceaux[2], await lireCorps(req));
          return r.archives ? repondre(res, 200, r) : rendre(r);
        }
      } catch (e) {
        if (e instanceof RefusArchive) throw new Refus(400, e.message);
        throw e;
      }
    }
    // Lecture des factures par IA (lot 7) : clé, nombres par défaut et lectures du mois.
    if (req.method === "GET" && url.pathname === "/ia") return repondre(res, 200, await resumeIA(DONNEES));
    if (req.method === "POST" && url.pathname === "/ia/defauts") {
      const corps = await lireCorps(req);
      try {
        await reglerDefauts(DONNEES, corps);
      } catch (e) {
        if (e instanceof RefusIA) throw new Refus(400, e.message);
        throw e;
      }
      await noter(qui, "ia-defauts", "tous", { ok: true, sortie: "" }, { lectures: corps.lectures, attente: corps.attente, pages: corps.pages });
      // Des lectures achetées en plus s'ajoutent au nombre par défaut : elles suivent.
      const v = await vente();
      await noterTouches(qui, await suivreFormules(DONNEES, v, { qui }));
      return repondre(res, 200, await resumeDroits(DONNEES, v));
    }
    if (req.method === "POST" && url.pathname === "/ia/cle") {
      const corps = await lireCorps(req);
      let r;
      try {
        r = await reglerCle(DONNEES, corps);
      } catch (e) {
        if (e instanceof RefusIA) throw new Refus(400, e.message);
        throw e;
      }
      // Jamais la clé dans le journal : seulement ses 4 derniers caractères.
      const retiree = corps?.cle === null;
      const tapee = typeof corps?.cle === "string" ? corps.cle.trim() : "";
      await noter(qui, retiree ? "ia-cle-retiree" : "ia-cle", "plateforme", { ok: true, sortie: r.avertissement ?? "" }, retiree ? {} : { ia: `${corps?.fournisseur ?? "anthropic"} ${corps?.modele ?? ""}`.trim(), ...(tapee ? { fin: tapee.slice(-4) } : {}) });
      return repondre(res, 200, { ...(await resumeIA(DONNEES)), avertissement: r.avertissement });
    }
    // Vente (lot 8) : identité de l'éditeur, pages publiques, et les formules que suivent les clients.
    if (req.method === "GET" && url.pathname === "/vente") return repondre(res, 200, { ...(await resumeVente(DONNEES)), ia: await iaLegale(DONNEES) });
    if (req.method === "POST" && url.pathname === "/vente") {
      const corps = await lireCorps(req);
      const v = await ouRefus(() => reglerVente(DONNEES, corps));
      await noter(qui, "vente", "vitrine", { ok: true, sortie: "" }, { publie: v.publie });
      return repondre(res, 200, v);
    }
    if (req.method === "POST" && morceaux[0] === "formules" && morceaux.length <= 2) {
      const corps = await lireCorps(req);
      return repondre(res, 200, await ouRefus(() => actionFormule(qui, morceaux[1] ?? "enregistrer", corps)));
    }
    if (req.method === "POST" && morceaux[0] === "options" && morceaux.length <= 2) {
      const corps = await lireCorps(req);
      return repondre(res, 200, await ouRefus(() => actionOption(qui, morceaux[1] ?? "enregistrer", corps)));
    }
    if (req.method === "GET" && url.pathname === "/support") return repondre(res, 200, { demandes: await tickets() });
    if (req.method === "POST" && morceaux[0] === "support" && morceaux.length === 4) {
      return repondre(res, 200, await actionTicket(qui, morceaux[1], morceaux[2], morceaux[3], await lireCorps(req)));
    }
    if (req.method === "POST" && (url.pathname === "/alertes/essai" || url.pathname === "/notifications/essai")) {
      const r = await alerter("test", "🔔 Essai de notification", `Envoyé depuis le panel par ${qui}. Les notifications marchent.`, { champs: { qui } });
      const discord = r.canaux.discord === null ? "pas réglé (mets l'adresse de BotPanel dans les réglages des notifications)" : r.canaux.discord === true ? "envoyé ✅" : `échec ❌ (${r.canaux.discord})`;
      const lignes = [`Discord (BotPanel) : ${discord}`, `Panel : ${r.canaux.panel === true ? "ajoutée ✅" : "pas gardée"}`];
      const ok = r.canaux.discord === true;
      await noter(qui, "notification-essai", "-", { ok, sortie: lignes.join("\n") });
      return repondre(res, 200, { ok, canaux: r.canaux, sortie: lignes.join("\n") });
    }
    if (req.method === "GET" && url.pathname === "/notifications") return repondre(res, 200, await resumeNotifs());
    if (req.method === "POST" && url.pathname === "/notifications/reglages") {
      let r;
      try {
        r = await reglerNotifs(await lireCorps(req));
      } catch (e) {
        if (e instanceof RefusNotif) throw new Refus(400, e.message);
        throw e;
      }
      await noter(qui, "notifications-reglages", "plateforme", { ok: true, sortie: "" }, { botpanel: Boolean(r.botpanel), coupes: Object.entries(r.types).filter(([, t]) => !t.discord).map(([k]) => k) });
      return repondre(res, 200, { ok: true, reglages: r });
    }
    if (req.method === "POST" && url.pathname === "/notifications/lu") {
      try {
        return repondre(res, 200, await marquerNotifs(await lireCorps(req)));
      } catch (e) {
        if (e instanceof RefusNotif) throw new Refus(400, e.message);
        throw e;
      }
    }
    if (req.method === "POST" && url.pathname === "/notifications/vider") {
      await noter(qui, "notifications-vider", "plateforme", { ok: true, sortie: "" });
      return repondre(res, 200, await viderNotifs());
    }
    if (req.method === "GET" && morceaux[0] === "clients" && morceaux[2] === "journaux" && morceaux.length === 3) {
      exiger(NOM_RE.test(morceaux[1]), "Nom de client invalide.");
      const r = await lancer("docker", ["logs", "--tail", "300", "--timestamps", `rl-${morceaux[1]}`], 15000);
      return repondre(res, 200, { ok: r.ok, lignes: r.sortie });
    }
    if (req.method === "POST" && url.pathname === "/vitrine/maj") {
      return rendre(
        enTache("mise à jour de la vitrine", null, async (suivi) => {
          const r = await outilLong(["vitrine", "maj"], suivi);
          await noter(qui, "vitrine-maj", "vitrine", r);
          return r;
        }),
      );
    }
    if (req.method === "POST" && url.pathname === "/vitrine/bandeau") {
      const c = await lireCorps(req);
      exiger(typeof c.texte === "string" && c.texte.length <= 300 && !/[\r\n]/.test(c.texte), "Bandeau : une ligne, 300 caractères au plus.");
      return rendre(
        enTache("bandeau de la vitrine", null, async () => {
          const r = await outilLong(["vitrine", "bandeau", c.texte.trim()]);
          await noter(qui, "vitrine-bandeau", "vitrine", r, { texte: c.texte.trim() || null });
          return r;
        }),
      );
    }
    if (req.method === "POST" && url.pathname === "/vitrine/traitee") {
      const c = await lireCorps(req);
      exiger(typeof c.cle === "string" && c.cle.length < 300, "Demande inconnue.");
      return rendre(enTache("demande de la vitrine", null, () => outilLong(["vitrine", "traitee", c.cle])));
    }
    if (req.method === "POST" && url.pathname === "/clients") return rendre(await creer(qui, await lireCorps(req)));
    if (req.method === "POST" && url.pathname === "/tous/mettre-a-jour") return rendre(toutMettreAJour(qui));
    // Mise à jour de la plateforme elle-même (plateforme.mjs) : lancée sur la machine, hors de Docker.
    if (req.method === "GET" && url.pathname === "/plateforme") return repondre(res, 200, await etatPlateforme());
    // Nouvelles versions disponibles (clients par canal, vitrine) : réservé au panel.
    if (req.method === "GET" && url.pathname === "/nouveautes") return repondre(res, 200, await nouveautes());
    if (req.method === "POST" && url.pathname === "/nouveautes/verifier") {
      oublierNouveautes();
      const r = await verifierMaintenant();
      return repondre(res, 200, { ok: true, erreur: r.erreur, prevenu: r.prevenu });
    }
    if (req.method === "POST" && url.pathname === "/nouveautes/reglages") {
      const corps = await lireCorps(req);
      exiger(typeof corps?.alerte === "boolean", "Réglage inconnu.");
      const r = await reglerNouveautes(corps);
      await noter(qui, "nouveautes-alerte", "plateforme", { ok: true, sortie: "" }, { alerte: r.alerte });
      return repondre(res, 200, { ok: true, ...r });
    }
    if (req.method === "POST" && url.pathname === "/plateforme/maj") {
      const r = await demarrerPlateforme(lancer);
      await noter(qui, "plateforme-maj", "plateforme", r);
      return repondre(res, r.ok ? 200 : 500, { ok: r.ok, sortie: r.sortie });
    }
    if (req.method === "POST" && morceaux[0] === "clients" && morceaux.length === 3) {
      return rendre(await action(qui, morceaux[1], morceaux[2], await lireCorps(req)));
    }
    // Claude branché sur le panel (MCP) : génération des jetons et dernières connexions.
    if (req.method === "GET" && url.pathname === "/mcp-panel") return repondre(res, 200, await lireMcpPanel());
    if (req.method === "POST" && url.pathname === "/mcp-panel/connexion") {
      const c = await lireCorps(req);
      exiger(typeof c.nom === "string" && typeof c.email === "string", "Connexion illisible.");
      const e = await changerMcpPanel((m) => {
        const nom = c.nom.slice(0, 80);
        const email = c.email.slice(0, 254).toLowerCase();
        m.connexions = [{ nom, email, date: new Date().toISOString() }, ...m.connexions.filter((x) => !(x.nom === nom && x.email === email))].slice(0, 10);
      });
      await noter(qui, "claude-connecte", "panel", { ok: true, sortie: "" }, { application: c.nom.slice(0, 80) });
      return repondre(res, 200, e);
    }
    if (req.method === "POST" && url.pathname === "/mcp-panel/deconnecter") {
      const e = await changerMcpPanel((m) => {
        m.generation += 1;
        m.connexions = [];
      });
      await noter(qui, "claude-deconnecte", "panel", { ok: true, sortie: "Tous les accès de Claude au panel sont coupés." });
      return repondre(res, 200, e);
    }
    return repondre(res, 404, { error: "introuvable" });
  } catch (e) {
    const statut = e instanceof Refus ? e.statut : 500;
    if (statut === 500) console.error(e);
    return repondre(res, statut, { error: "refus", message: e.message });
  }
}).listen(8000, () => console.log("Moteur du panel sur le port 8000."));

// Fin d'essai en douceur : le site passe en lecture seule (consulter et exporter). Un site trop
// ancien pour ça est mis en pause, comme avant. La fiche garde aussi la date de fin, que le site affiche.
async function suivreEssais(noms = null, qui = null) {
  const { clients: fiches, sites } = await resumeDroits(DONNEES);
  const etats = {};
  const aPauser = [];
  for (const c of await clientsBruts(true)) {
    if (noms && !noms.includes(c.nom)) continue;
    const raison = fiches[c.nom]?.lecture?.raison;
    const e = (etats[c.nom] = { essaiFin: c.essaiFin });
    if (!c.essaiFini) {
      if (raison === "essai") e.lecture = null;
    } else if (!c.suspendu && !c.demo && !raison) {
      if (sites[c.nom]?.sait.includes("lecture")) e.lecture = "essai";
      else aPauser.push(c);
    }
  }
  return { finis: await noterEssais(DONNEES, etats, await vente(), qui), aPauser };
}

// Toutes les heures : les essais terminés.
async function essais() {
  await preparerDroits();
  const { finis, aPauser } = await suivreEssais();
  const fins = Object.fromEntries((await clientsBruts()).map((c) => [c.nom, c.essaiFin ?? ""]));
  const jour = (nom) => fins[nom].split("-").reverse().join("/");
  if (finis.length) {
    await noter("automatique", "fin-essai", finis.join(", "), { ok: true, sortie: "Lecture seule : il peut consulter et exporter." });
    void alerter("essai", `⏳ Fin d'essai : ${finis.join(", ")}`, "Site en lecture seule : on peut encore consulter et exporter. Choisis sa formule dans le panel s'il s'abonne.", {
      champs: { clients: finis.join(", "), fin: finis.map(jour).join(", ") },
    });
  }
  const pauses = [];
  for (const c of aPauser) {
    const r = await unParUn(() => outilLong(["suspendre", c.nom]), c.nom, "fin d'un essai");
    await noter("automatique", "fin-essai", c.nom, r);
    if (r.ok) pauses.push(c.nom);
  }
  if (pauses.length)
    void alerter("essai", `⏳ Fin d'essai : ${pauses.join(", ")}`, "Site mis en pause (sa version ne connaît pas la lecture seule). Réactive-le dans le panel s'il s'abonne.", {
      champs: { clients: pauses.join(", "), fin: pauses.map(jour).join(", ") },
    });
}
setTimeout(() => essais().catch((e) => console.error("Essais :", e.message)), 60 * 1000);
setInterval(() => essais().catch((e) => console.error("Essais :", e.message)), 60 * 60 * 1000);

// Toutes les heures (MAJ_VERIFICATION_MINUTES) : y a-t-il une nouvelle version pour les clients,
// la plateforme ou la vitrine ? On prévient Noë une fois par version. Rien n'est installé.
const MINUTES_MAJ = Math.max(15, Number(process.env.MAJ_VERIFICATION_MINUTES ?? 60) || 60);
const tourNouveautes = () =>
  verifierMaintenant()
    .then((r) => r.erreur && console.error("Nouveautés :", r.erreur))
    .catch((e) => console.error("Nouveautés :", e.message));
setTimeout(tourNouveautes, 3 * 60 * 1000);
setInterval(tourNouveautes, MINUTES_MAJ * 60 * 1000);

// Chaque nuit à HEURE_SAUVEGARDE : sauvegarde de chaque client, puis de la plateforme
// (comptes et réglages). Une fois par semaine (JOUR_TEST), une heure après : test de restauration.
// Le planning est gardé sur le disque pour ne pas refaire (ou rater) une sauvegarde quand
// le moteur redémarre. Une nuit n'est marquée « faite » que si TOUT a réussi : sinon, nouvel
// essai une heure plus tard (3 essais au plus), et une alerte part.
const PLANNING = `${SAUVEGARDES}/planning.json`;
const PLATEFORME = "_plateforme";
const jourDe = (d) => d.toLocaleDateString("sv-SE"); // AAAA-MM-JJ, heure locale
async function ecrirePlanning(fait) {
  const tmp = `${PLANNING}.tmp`;
  await writeFile(tmp, JSON.stringify(fait), { mode: 0o600 })
    .then(() => rename(tmp, PLANNING))
    .catch((e) => console.error("Planning :", e.message));
}
const fin = (r) => r.sortie.split("\n").slice(-3).join(" / ").slice(0, 400);

async function tourPlanning() {
  await mkdir(SAUVEGARDES, { recursive: true, mode: 0o700 }).catch(() => {});
  let fait = {};
  try {
    fait = JSON.parse(await readFile(PLANNING, "utf8"));
  } catch {
    fait = {};
  }
  const maintenant = new Date();
  const aujourdhui = jourDe(maintenant);
  const heure = maintenant.getHours();

  // --- sauvegardes de la nuit
  const s = fait.essais?.jour === aujourdhui ? fait.essais : { jour: aujourdhui, n: 0, dernier: 0, rates: null };
  if (heure >= HEURE_SAUVEGARDE && fait.sauvegarde !== aujourdhui && s.n < 3 && Date.now() - s.dernier > 55 * 60000) {
    s.n += 1;
    s.dernier = Date.now();
    fait.essais = s;
    await ecrirePlanning(fait);
    const noms = (await clientsBruts()).filter((c) => !c.demo).map((c) => c.nom); // la démo a sa référence (demo-figer)
    // Au 2e et 3e essai : seulement ce qui a raté.
    const cibles = s.rates ? s.rates.filter((n) => n === PLATEFORME || noms.includes(n)) : [...noms, PLATEFORME];
    const rates = [];
    const lignes = [];
    for (const nom of cibles) {
      const args = nom === PLATEFORME ? ["sauvegarder-plateforme"] : ["sauvegarder", nom, "--etiquette", "auto"];
      const r = await unParUn(() => outilLong(args), null, "sauvegardes de la nuit");
      if (r.ok) lignes.push(`✅ ${nom === PLATEFORME ? "plateforme (comptes et réglages)" : nom}`);
      else {
        rates.push(nom);
        lignes.push(`❌ ${nom === PLATEFORME ? "plateforme (comptes et réglages)" : nom} : ${fin(r)}`);
      }
    }
    s.rates = rates;
    if (!rates.length) fait.sauvegarde = aujourdhui;
    await ecrirePlanning(fait);
    await noter("automatique", "sauvegardes-nuit", "tous", { ok: !rates.length, sortie: lignes.join("\n") }, { essai: s.n });
    if (rates.length) {
      const suite = s.n < 3 ? "Nouvel essai dans une heure." : "3 essais ratés cette nuit : regarde le journal du panel (souvent : disque plein).";
      const qui = rates.map((n) => (n === PLATEFORME ? "plateforme" : n)).join(", ");
      void alerter("sauvegarde", "💾 Sauvegarde de la nuit ratée", `${qui}. ${suite}`, { champs: { quoi: "Sauvegarde de la nuit ratée", clients: qui, essai: `${s.n} sur 3` } });
    }
  }

  // --- contrôle du matin : chaque client a-t-il une sauvegarde de moins de 36 heures ?
  if (heure >= HEURE_SAUVEGARDE + 4 && fait.controle !== aujourdhui) {
    fait.controle = aujourdhui;
    await ecrirePlanning(fait);
    const vieux = [];
    for (const c of (await clientsBruts()).filter((x) => !x.demo)) {
      const d = (await resumeSauvegardes(c.nom)).derniere?.date;
      if (!d || Date.now() - Date.parse(d) > 36 * 3600000) vieux.push(c.nom);
    }
    if (vieux.length) {
      await noter("automatique", "sauvegardes-controle", "tous", { ok: false, sortie: `Pas de sauvegarde depuis plus de 36 heures : ${vieux.join(", ")}.` });
      void alerter("sauvegarde", "💾 Pas de sauvegarde depuis 36 h", `${vieux.join(", ")}. Regarde le journal du panel.`, { champs: { quoi: "Pas de sauvegarde depuis 36 h", clients: vieux.join(", "), essai: "—" } });
    }
  }

  // --- démos : retour à leur état de référence chaque nuit (4 h 30 par défaut).
  const minutes = heure * 60 + maintenant.getMinutes();
  // Premier démarrage du moteur : pas de remise à zéro surprise en pleine journée.
  if (fait.demo === undefined) {
    fait.demo = aujourdhui;
    await ecrirePlanning(fait);
  }
  if (minutes >= HEURE_DEMO * 60 + 30 && fait.demo !== aujourdhui) {
    fait.demo = aujourdhui;
    await ecrirePlanning(fait);
    const demos = (await clientsBruts()).filter((c) => c.demo).map((c) => c.nom);
    const r = await unParUn(() => outilLong(["demo-remettre", "--toutes"]), demos, "remise à zéro des démos");
    if (r.sortie) await noter("automatique", "demo-remettre", "démos", r);
    if (!r.ok) void alerter("demo", "🎭 Démo pas remise à zéro", fin(r), { champs: { erreur: String(fin(r)).slice(0, 300) } });
  }

  // --- ménage de la nuit : vieilles images, journal, archives des clients supprimés.
  if (heure >= HEURE_SAUVEGARDE + 1 && fait.menage !== aujourdhui) {
    fait.menage = aujourdhui;
    await ecrirePlanning(fait);
    await unParUn(() => outilLong(["menage"]), null, "ménage de la nuit");
    await nettoyerJournal();
    await tourArchives(DONNEES, {
      prevenir: (a) => {
        const jour = new Date(a.effaceLe).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
        return alerter("archive", `🗄️ Archive de ${a.nom} bientôt effacée`, `Ce client a été supprimé le ${new Date(a.supprimeLe).toLocaleDateString("fr-FR")}. Son archive s'efface le ${jour}. Dans le panel (Clients → Clients supprimés), tu peux le faire revenir ou la garder plus longtemps.`, {
          champs: { client: a.nom, efface: jour, jours: PREAVIS },
        });
      },
      effacer: async (a) => {
        const r = await unParUn(() => outilLong(["effacer-archive", a.id, "--oui"]), null, "effacement d'une archive");
        await noter("automatique", "archive-effacer", a.nom, r, { archive: a.id });
        return r;
      },
    });
  }

  // --- test de restauration de la semaine
  if (maintenant.getDay() === JOUR_TEST && heure >= HEURE_SAUVEGARDE + 1 && fait.test !== aujourdhui) {
    fait.test = aujourdhui;
    await ecrirePlanning(fait);
    const noms = (await clientsBruts()).filter((c) => !c.demo).map((c) => c.nom);
    const rates = [];
    const lignes = [];
    for (const nom of [...noms, PLATEFORME]) {
      const r = await unParUn(() => outilLong(["tester-sauvegarde", nom]), null, "test des sauvegardes");
      const affiche = nom === PLATEFORME ? "plateforme (comptes et réglages)" : nom;
      if (r.ok) lignes.push(`✅ ${affiche}`);
      else {
        rates.push(affiche);
        lignes.push(`❌ ${affiche} : ${fin(r)}`);
      }
    }
    await noter("automatique", "test-sauvegardes", "tous", { ok: !rates.length, sortie: lignes.join("\n") });
    if (rates.length) void alerter("sauvegarde", "💾 Test de restauration raté", `${rates.join(", ")} : ces sauvegardes ne se restaurent pas. Regarde le journal du panel.`, { champs: { quoi: "Test de restauration raté", clients: rates.join(", "), essai: "—" } });
  }
}
// Un seul tour à la fois : des sauvegardes longues (plus de 5 minutes) ne se chevauchent pas.
let planningEnCours = false;
async function planning() {
  if (planningEnCours) return;
  planningEnCours = true;
  try {
    await tourPlanning();
  } catch (e) {
    console.error("Planning :", e.message);
  } finally {
    planningEnCours = false;
  }
}
setTimeout(planning, 2 * 60 * 1000);
setInterval(planning, 5 * 60 * 1000);

// Chaque minute : chaque site et service est-il en forme ? Nouvelles demandes de support ?
const ticketsVus = new Set();
let ticketsInitialises = false;
const demandesVues = new Set();
let demandesInitialisees = false;
let vitrineVueA = 0;
let surveillanceEnCours = false;
async function surveiller() {
  if (surveillanceEnCours) return;
  surveillanceEnCours = true;
  await preparerDroits().catch((e) => console.error("Fiches de droits :", e.message));
  try {
    const [liste, cont] = await Promise.all([clientsBruts(), conteneurs()]);
    // Docker ne répond pas : on ne déclare pas tout le monde en panne sur un état illisible.
    if (cont.ok) await verifier(liste, cont.etats, noter, occupe);
    else console.error("Surveillance : Docker ne répond pas.");
  } catch (e) {
    console.error("Surveillance :", e.message);
  }
  try {
    await tourAnnonces(await contexteAnnonces("automatique"));
  } catch (e) {
    console.error("Maintenance :", e.message);
  }
  try {
    const nouveaux = (await tickets()).filter((t) => !t.luSupport && !ticketsVus.has(`${t.id}:${t.messages.length}`));
    for (const t of nouveaux) {
      ticketsVus.add(`${t.id}:${t.messages.length}`);
      if (!ticketsInitialises) continue; // au démarrage : pas de rafale pour les anciennes
      const dernier = t.messages.at(-1);
      const nature = t.messages.length > 1 ? "Nouveau message" : "Nouvelle demande";
      const extrait = String(dernier?.texte ?? "").replace(/\s+/g, " ").trim();
      void alerter("support", `📩 ${nature} de ${t.client}`, `${t.email} : ${extrait.slice(0, 300)}`, {
        champs: { nature, client: t.client, email: t.email, extrait: extrait.length > 280 ? `${extrait.slice(0, 280)}…` : extrait },
      });
    }
    ticketsInitialises = true;
  } catch (e) {
    console.error("Support :", e.message);
  }
  // Toutes les 5 minutes : nouvelles demandes reçues par le formulaire de la vitrine.
  if (Date.now() - vitrineVueA >= 5 * 60 * 1000) {
    vitrineVueA = Date.now();
    try {
      const v = await vitrine();
      for (const d of v.demandes.filter((x) => !x.traitee && !demandesVues.has(x.cle))) {
        demandesVues.add(d.cle);
        if (!demandesInitialisees) continue; // au démarrage : pas de rafale pour les anciennes
        const qui = [d.nom, d.etab, d.email].filter(Boolean).join(" · ");
        const nature = d.type === "question" ? "Question" : "Demande d'essai";
        const extrait = String(d.msg ?? "").replace(/\s+/g, " ").trim();
        void alerter("vitrine", `🌐 ${nature} sur la vitrine`, `${qui}${extrait ? ` : ${extrait.slice(0, 300)}` : ""}`, {
          champs: { nature, nom: d.nom, etab: d.etab, email: d.email, extrait: extrait.length > 280 ? `${extrait.slice(0, 280)}…` : extrait },
        });
      }
      demandesInitialisees = true;
    } catch (e) {
      console.error("Vitrine :", e.message);
    }
  }
  surveillanceEnCours = false;
}
// Une erreur oubliée quelque part ne doit jamais arrêter le moteur (donc les sauvegardes de la nuit).
process.on("unhandledRejection", (e) => console.error("Erreur non rattrapée :", e));
await mkdir(SUPPORT, { recursive: true }).catch(() => {});
await mkdir(`${DONNEES}/annonces`, { recursive: true }).catch(() => {});
await mkdir(`${DONNEES}/ia/usage`, { recursive: true }).then(() => chown(`${DONNEES}/ia/usage`, 1000, 1000)).catch(() => {});
await chown(`${DONNEES}/ia`, 1000, 1000).catch(() => {});
await chown(SUPPORT, 1000, 1000).catch(() => {});
completerPrix(DONNEES)
  .then((fait) => fait && console.log("IA : changement de prix prévu ajouté."))
  .catch((e) => console.error("Prix de l'IA :", e.message));
setTimeout(surveiller, 30 * 1000);
setInterval(surveiller, 60 * 1000);
