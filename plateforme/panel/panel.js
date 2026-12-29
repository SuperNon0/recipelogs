// Panel admin RecipeLog : tout se passe dans cette page, qui parle à /api/… .
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const DOMAINE = document.body.dataset.domaine;
const e = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dateFr = (iso) => (iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const heureFr = (iso) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

let CLIENTS = [];
let VITRINE = null;
let SANTE = null;
let SUPPORT = [];
let ANNONCES = null;
let IA = null;
let DROITS = null; // fiches des modules, droits et version de chaque client, nombres par défaut (droits.mjs)
let VENTE = null;
let PLATEFORME = null; // version installée, nouveautés sur GitHub, dernière mise à jour (plateforme.mjs)
let NOTIFS = null; // notifications pour toi : liste, non lues, réglages (notifications.mjs)
let MAJ = null; // nouvelles versions pour les clients (par canal) et la vitrine (nouveautes.mjs)
let CANAL = "instance"; // version donnée par défaut aux nouveaux clients (dit par le moteur)
// Versions de l'appli (canaux) proposées dans le panel. « plateforme » : l'ancien canal,
// montré seulement pour les clients qui y sont encore.
const NOMS_CANAUX = { instance: "Standard", "beta-instance": "Bêta", plateforme: "Ancienne (plateforme)", beta: "Bêta des sites LXC", stable: "Stable des sites LXC" };
const nomCanal = (k) => NOMS_CANAUX[k] ?? k ?? "—";
const AIDE_CANAL = "Réglé ici seulement : le client ne voit pas ce choix et ne peut pas le changer. <b>Standard</b> (branche instance) : la version de tous tes clients. <b>Bêta</b> (branche beta-instance) : la version en cours de développement, à mettre sur ta propre instance pour l'essayer. Quand la bêta te plaît, elle passe en Standard, puis tu mets à jour chaque client avec son bouton.";

// ------------------------------------------------------------ API
async function appel(methode, chemin, corps) {
  const r = await fetch(`/api${chemin}`, {
    method: methode,
    headers: { "Content-Type": "application/json", "X-Panel": "1" },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  let j = {};
  try {
    j = await r.json();
  } catch {
    j = {};
  }
  if (r.status === 401) {
    location.reload();
    throw new Error("Session expirée.");
  }
  return { ok: r.ok && j.ok !== false, statut: r.status, ...j };
}
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Où en est l'action longue affichée dans la fenêtre (rempli par executer).
let suivi = null;
// Les actions qui modifient un client ne font pas attendre la page : le moteur rend un
// numéro de tâche, et on lui redemande où elle en est jusqu'à la fin. L'action continue
// même si la page est fermée (le résultat est alors dans le journal).
async function api(methode, chemin, corps) {
  const r = await appel(methode, chemin, corps);
  if (r.statut !== 202 || !r.tache) return r;
  let rates = 0;
  for (let i = 0; ; i += 1) {
    await pause(i < 3 ? 600 : i < 10 ? 1500 : 3000);
    let t;
    try {
      t = await appel("GET", `/taches/${r.tache}`);
    } catch (err) {
      // Coupure de réseau passagère : on réessaie quelques fois avant d'abandonner.
      rates += 1;
      if (rates > 10) return { ok: false, sortie: "Le panel ne répond plus. L'action continue peut-être : regarde le journal dans quelques minutes." };
      continue;
    }
    if (t.statut === 404) return { ok: false, sortie: t.message || "Action introuvable : regarde le journal." };
    if (t.statut >= 500 && !t.etat) {
      rates += 1;
      if (rates > 10) return { ok: false, sortie: "Le moteur ne répond plus. L'action continue peut-être : regarde le journal dans quelques minutes." };
      continue;
    }
    rates = 0;
    if (t.etat === "fini") return { ...t, ok: t.ok === true, statut: t.ok ? 200 : 500 };
    if (suivi) suivi(t);
  }
}

// ------------------------------------------------------------ aide « ? »
// Chaque « ? » ouvre une petite fenêtre avec son texte (le texte reste caché dans la page,
// à côté du bouton). Elle passe par-dessus une fenêtre déjà ouverte et ne se ferme que par sa croix.
const voileAide = $("#voile-aide");
function titreAide(b) {
  const src = b.closest("label, h1, h2, h3, h4, .tete-page, .aide-ligne, .tete-boite");
  const t = (src?.textContent ?? "").replace(/\?/g, "").replace(/\s+/g, " ").trim();
  if (t && t.length <= 60) return t;
  const lbl = (b.getAttribute("aria-label") || "").replace(/^Aide( sur| :)?\s*/i, "").trim();
  return lbl ? lbl.charAt(0).toUpperCase() + lbl.slice(1) : "Aide";
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-aide]");
  if (!b) return;
  ev.preventDefault();
  const t = document.getElementById(b.dataset.aide);
  if (!t) return;
  $("#aide-titre").textContent = titreAide(b);
  $("#aide-corps").innerHTML = t.innerHTML;
  voileAide.classList.add("ouvert");
  document.body.style.overflow = "hidden";
  $("#aide-croix").focus();
});
$("#aide-croix").addEventListener("click", () => {
  voileAide.classList.remove("ouvert");
  if (!voile.classList.contains("ouvert")) document.body.style.overflow = "";
});
const aide = (id, texte) => `<button class="aide" type="button" data-aide="${id}" aria-label="Aide">?</button></label><p class="texte-aide" id="${id}">${texte}</p>`;

// ------------------------------------------------------------ fenêtre (croix seulement)
const voile = $("#voile");
let apresFermeture = null;
function ouvrir(titre, html, fermeture = null) {
  $("#fenetre-titre").textContent = titre;
  $("#fenetre-corps").innerHTML = html;
  $("#fenetre-corps").onclick = null;
  apresFermeture = fermeture;
  voile.classList.add("ouvert");
  document.body.classList.add("couche-ouverte");
  document.body.style.overflow = "hidden";
}
$("#croix").addEventListener("click", () => {
  voile.classList.remove("ouvert");
  document.body.classList.remove("couche-ouverte");
  document.body.style.overflow = "";
  const f = apresFermeture;
  apresFermeture = null;
  if (f) f();
});

// Action longue : attente, puis ce que l'outil a répondu.
async function executer(titre, requete) {
  ouvrir(titre, `<p class="attente"><span class="rond"></span>En cours… (une création ou une mise à jour prend 1 à 3 minutes)</p><p class="sub" id="ex-etape"></p>
    <p class="texte-aide visible discret">Tu peux laisser cette fenêtre ouverte. Si tu fermes la page, l'action continue quand même : son résultat sera dans le journal, en bas du panel.</p>`);
  $("#croix").disabled = true;
  suivi = (t) => {
    const z = $("#ex-etape");
    if (z) z.textContent = t.etat === "attente" ? texteAttente(t) : t.etape || "";
  };
  let r;
  try {
    r = await requete();
  } catch (err) {
    r = { ok: false, sortie: String(err.message ?? err) };
  }
  suivi = null;
  $("#croix").disabled = false;
  const texte = r.sortie || r.message || (r.ok ? "Fait." : "Échec.");
  $("#fenetre-corps").innerHTML = `<p class="etiquette ${r.ok ? "ok" : "ko"}">${r.ok ? "Réussi" : "Échec"}</p><pre class="sortie">${e(texte)}</pre>`;
  apresFermeture = charger;
  return r;
}

const texteAttente = (t) => `En attente : une autre action est en cours${t.attend ? ` (${t.attend})` : ""}. La tienne démarre juste après.`;

// ------------------------------------------------------------ console des actions longues
// Même console que la mise à jour de la plateforme, pour les mises à jour des clients, le
// changement de version, la création d'un client et la mise à jour de la vitrine : les
// grandes étapes (lues dans ce qu'affiche recipelog-instance), une barre, les alertes, et le
// texte brut replié sous « Voir le détail ». La fenêtre peut être fermée : l'action continue.
const CONSOLES = {
  maj: {
    duree: "1 à 3 minutes",
    etapes: [
      ["Téléchargement de la nouvelle version", /téléchargement de /i],
      ["Sauvegarde avant la mise à jour", /sauvegarde avant la mise à jour/i],
      ["Redémarrage avec la nouvelle version", /redémarrage avec la nouvelle version/i],
      ["Vérification que son site répond", /vérification du démarrage/i],
    ],
    aide: "<b>Téléchargement</b> : le serveur récupère la dernière version de son canal (Standard ou Bêta). <b>Sauvegarde</b> : sa base, ses photos et ses factures sont copiées avant de toucher à quoi que ce soit. <b>Redémarrage</b> : son site repart avec la nouvelle version (coupé environ une minute). <b>Vérification</b> : on attend que son site réponde. S'il ne répond pas, il est remis tout seul sur sa version et sa base d'avant.",
  },
  creer: {
    duree: "1 à 3 minutes",
    etapes: [
      ["Téléchargement de RecipeLog", /^Téléchargement de /],
      ["Base de données", /dans PostgreSQL/],
      ["Dossier, réglages et connexion", /^Dossier |dans Authentik/],
      ["Démarrage de son site", /^Démarrage de /],
    ],
    aide: "<b>Téléchargement</b> : la version de son canal. <b>Base de données</b> : une base vide, rien qu'à lui. <b>Dossier, réglages et connexion</b> : ses fichiers et son accès à l'écran de connexion. <b>Démarrage</b> : son site s'allume ; le responsable reçoit son invitation à la fin. Si quelque chose rate en route, tout ce qui avait été créé est retiré : tu peux relancer avec le même nom.",
  },
  vitrine: {
    duree: "quelques secondes",
    etapes: [
      ["Téléchargement de la vitrine", /Téléchargement de la vitrine/],
      ["Mise en ligne", /Mise en ligne de la nouvelle vitrine/],
    ],
    aide: "<b>Téléchargement</b> : la dernière version de la branche site-vitrine sur GitHub. <b>Mise en ligne</b> : elle remplace l'ancienne ; tes réglages (bandeau, adresse de la démo) sont gardés.",
  },
};

// Lit les lignes de l'outil : étape atteinte, dernière phrase utile, alertes, retour arrière.
function lireLignes(lignes, def) {
  let etape = -1;
  let detail = "";
  let retour = false;
  const alertes = [];
  for (const brute of lignes) {
    const l = String(brute).trim().replace(/^==>\s*/, "");
    if (!l) continue;
    def.etapes.forEach(([, re], i) => {
      if (re.test(l) && i > etape) etape = i;
    });
    if (/retour à la version précédente|retour à l'état d'avant/i.test(l)) retour = true;
    if (/^(❌|⚠️|↩️)/.test(l)) alertes.push(l.replace(/^(❌|⚠️|↩️)\s*/, ""));
    else if (!/^###\s/.test(l) && l.length < 200) detail = l.replace(/…$/, "").replace(/^✅\s*/, "");
  }
  return { etape: Math.max(0, etape), detail, retour, alertes: alertes.slice(-8) };
}

function htmlConsoleTache(def, tous) {
  return `<div class="console-pf" id="ct">
    <div class="pf-tete" id="pf-tete"></div>
    <div class="pf-barre" aria-hidden="true"><span id="pf-barre"></span></div>
    ${tous ? `<div class="pf-etapes-t"><span class="lbl-mono">Clients</span></div><ol class="pf-etapes" id="ct-clients"></ol>` : ""}
    <div class="pf-etapes-t"><span class="lbl-mono" id="ct-etapes-t">Étapes</span><button class="aide" type="button" data-aide="aide-ct-etapes" aria-label="Aide sur les étapes">?</button></div>
    <p class="texte-aide" id="aide-ct-etapes">${def.aide}</p>
    <ol class="pf-etapes" id="pf-etapes"></ol>
    <div id="pf-alertes"></div>
    <details class="pf-detail" id="pf-detail"><summary>${ic("chevd", "s16")}<span>Voir le détail</span><small>journal technique</small></summary><pre class="pf-log" id="pf-log">Rien pour l'instant.</pre></details>
  </div>`;
}

const pastille = (etat) => (etat === "fait" ? ic("check", "s16") : etat === "echec" ? ic("x", "s16") : etat === "encours" ? `<span class="rond"></span>` : `<span class="pf-point"></span>`);

// v : { statut: attente | cours | ok | ko, t (tâche du moteur ou résultat final), lignes }
function dessinerTache(v, def, textes) {
  if (!$("#ct")) return;
  const t = v.t ?? {};
  const toutes = v.lignes ?? [];
  // « Tout mettre à jour » : les étapes sont celles du client en cours (après son repère « ### nom »).
  const repere = toutes.findLastIndex((l) => /^###\s/.test(l));
  const enCours = repere >= 0 ? toutes[repere].slice(4) : null;
  const lu = lireLignes(repere >= 0 ? toutes.slice(repere + 1) : toutes, def);
  const tousLu = lireLignes(toutes, def);
  const n = def.etapes.length;
  const etape = v.statut === "ok" ? n : lu.etape;
  const ko = v.statut === "ko";
  const fini = v.statut === "ok" || ko;
  const clients = t.clients ?? null;
  const rang = clients ? clients.findIndex((c) => c.etat === "cours") : -1;

  const [classe, icone, titre, texte] = {
    attente: ["encours", "", textes.attente, texteAttente(t)],
    cours: ["encours", "", clients && enCours ? `${textes.cours} : ${enCours}${rang >= 0 ? ` (${rang + 1} sur ${clients.length})` : ""}` : textes.cours, `Compte ${def.duree}${clients ? " par client" : ""}. Tu peux fermer cette fenêtre : l'action continue, son résultat sera dans le journal.`],
    ok: ["ok", "check", textes.ok, tousLu.retour ? "Attention : un retour arrière a eu lieu en route, regarde les alertes." : ""],
    ko: ["ko", "x", textes.ko, tousLu.retour ? "Il a été remis tout seul sur sa version et sa base d'avant." : "Regarde ce qui a bloqué, et le détail plus bas."],
  }[v.statut];
  $("#pf-tete").className = `pf-tete ${classe}`;
  $("#pf-tete").innerHTML = `<span class="pf-icone">${icone ? ic(icone, "s22") : `<span class="rond"></span>`}</span><div><b>${e(titre)}</b>${texte ? `<p>${e(texte)}</p>` : ""}</div>`;

  let pourcent;
  if (v.statut === "ok") pourcent = 100;
  else if (clients?.length) {
    const faits = clients.filter((c) => c.etat !== "attente" && c.etat !== "cours").length;
    pourcent = Math.round(((faits + (rang >= 0 ? (etape + 0.5) / n : 0)) / clients.length) * 100);
  } else pourcent = v.statut === "attente" ? 4 : Math.round(((etape + 0.5) / n) * 100);
  $("#pf-barre").style.width = `${Math.min(ko ? 100 : 97, pourcent)}%`;
  $("#pf-barre").parentElement.className = `pf-barre ${classe}`;

  if (clients && $("#ct-clients")) {
    const NOMS = { attente: "pas encore commencé", cours: "en cours", fait: "mis à jour", inchange: "rien à faire (déjà à jour ou en pause)", echec: "échec : remis sur sa version d'avant" };
    $("#ct-clients").innerHTML = clients
      .map((c) => {
        const etat = c.etat === "fait" || c.etat === "inchange" ? "fait" : c.etat === "echec" ? "echec" : c.etat === "cours" ? (ko ? "echec" : "encours") : "afaire";
        const sauf = ko && c.etat === "attente" ? "pas mis à jour (arrêt après l'échec)" : NOMS[c.etat];
        return `<li class="${etat}"><span class="pf-pastille">${pastille(etat)}</span><span class="pf-nom">${e(c.nom)}<small>${e(sauf)}</small></span></li>`;
      })
      .join("");
    $("#ct-etapes-t").textContent = enCours && !fini ? `Étapes pour ${enCours}` : "Étapes du dernier client";
  }

  $("#pf-etapes").innerHTML = def.etapes
    .map(([nom], i) => {
      const etat = i < etape ? "fait" : i > etape ? "afaire" : ko ? "echec" : v.statut === "attente" ? "afaire" : "encours";
      const detail = etat === "encours" || etat === "echec" ? lu.detail : "";
      return `<li class="${etat}"><span class="pf-pastille">${pastille(etat)}</span><span class="pf-nom">${e(nom)}${detail ? `<small>${e(detail)}</small>` : ""}</span></li>`;
    })
    .join("");

  const alertes = tousLu.alertes;
  $("#pf-alertes").innerHTML = alertes.length
    ? `<div class="pf-alertes ${ko ? "ko" : ""}"><b>${ic("alert", "s16")}${ko ? "Ce qui a bloqué" : "À regarder"}</b><ul>${alertes.map((a) => `<li>${e(a)}</li>`).join("")}</ul></div>`
    : "";

  const log = $("#pf-log");
  if (toutes.length) {
    const enBas = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
    log.textContent = toutes.filter((l) => !/^###\s/.test(l)).join("\n");
    if (enBas) log.scrollTop = log.scrollHeight;
  }
  if (fini) $("#fenetre-corps").scrollTop = 0;
}

// Lance une action longue et la suit dans la console. type : maj | creer | vitrine.
let jetonConsole = 0;
async function executerConsole(titre, type, textes, requete, tous = false) {
  const def = CONSOLES[type];
  const jeton = (jetonConsole += 1);
  ouvrir(titre, htmlConsoleTache(def, tous), () => {
    jetonConsole += 1;
    charger();
  });
  let lignes = [];
  let derniere = {};
  dessinerTache({ statut: "attente", t: {}, lignes }, def, textes);
  suivi = (t) => {
    if (jeton !== jetonConsole) return;
    derniere = t;
    lignes = t.lignes ?? lignes;
    dessinerTache({ statut: t.etat === "attente" ? "attente" : "cours", t, lignes }, def, textes);
  };
  let r;
  try {
    r = await requete();
  } catch (err) {
    r = { ok: false, sortie: String(err.message ?? err) };
  }
  if (jeton !== jetonConsole) return r;
  suivi = null;
  const finales = String(r.sortie || r.message || "").split("\n").filter((l) => l.trim());
  dessinerTache({ statut: r.ok ? "ok" : "ko", t: { ...derniere, clients: r.clients ?? derniere.clients }, lignes: finales.length ? finales : lignes }, def, textes);
  apresFermeture = charger;
  return r;
}

// ------------------------------------------------------------ affichage
function etat(c) {
  if (c.suspendu) return `<span class="etiquette pause">En pause</span>`;
  if (c.lecture && !enPanne(c)) return `<span class="etiquette pause" title="Il consulte et exporte, sans rien modifier">Lecture seule</span>`;
  if (c.occupe && c.etat !== "healthy") return `<span class="etiquette prog" title="Une action est en cours ou vient de finir sur ce client">Redémarre</span>`;
  const s = SANTE?.services?.[`client:${c.nom}`];
  if (s && !s.ok) return `<span class="etiquette ko" title="Ne répond plus depuis le ${e(heureFr(s.depuis))}">En panne</span>`;
  if (c.etat === "healthy") return `<span class="etiquette ok">En ligne</span>`;
  if (c.etat === "starting") return `<span class="etiquette prog">Démarre</span>`;
  return `<span class="etiquette ko">${e(c.etat === "unhealthy" ? "En panne" : "Arrêté")}</span>`;
}
// Jours entre aujourd'hui et la fin de l'essai (le jour de fin compte encore).
const joursRestants = (fin) => Math.round((Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86400000);
function places(c) {
  if (c.connexion !== "authentik") return "Cloudflare";
  if (!c.places) return "—";
  return `${c.places.membres} / ${c.places.max ?? "∞"}`;
}
function formule(c) {
  const f = DROITS?.clients[c.nom];
  const nom = f ? e(f.offre ?? "À la carte") : "—";
  if (!c.essaiFin) return nom;
  const j = joursRestants(c.essaiFin);
  return `${nom} ${j >= 0 ? `<span class="etiquette acc">essai : ${j} j</span>` : `<span class="etiquette pause">essai fini</span>`}`;
}

// Dernière sauvegarde : plus de 36 h, ou test raté = à regarder.
const taille = (o) =>
  o >= 1073741824
    ? `${(o / 1073741824).toFixed(1).replace(".", ",")} Go`
    : o >= 1048576
      ? `${(o / 1048576).toFixed(1).replace(".", ",")} Mo`
      : `${o > 0 ? Math.max(1, Math.round(o / 1024)) : 0} Ko`;
const dateSauv = (id) => new Date(`${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`);
function sauvegarde(c) {
  const s = c.sauvegarde;
  if (!s?.derniere) return `<span class="etiquette pause">Aucune</span>`;
  const quand = dateSauv(s.derniere.id);
  const vieille = Date.now() - quand.getTime() > 36 * 3600 * 1000;
  const testKo = s.test && !s.test.ok;
  const texte = quand.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (testKo) return `<span class="etiquette ko" title="Le dernier test de restauration a échoué">Test raté</span>`;
  return vieille ? `<span class="etiquette pause" title="Plus de 36 heures">${e(texte)}</span>` : e(texte);
}

const ic = (nom, cl = "s18") => `<svg class="ic ${cl}" aria-hidden="true"><use href="/icones.svg#i-${nom}"/></svg>`;
// Bouton « ? » et son texte (le texte se place juste après, hors d'un <label>).
const aideB = (id, texte) => [`<button class="aide" type="button" data-aide="${id}" aria-label="Aide">?</button>`, `<p class="texte-aide" id="${id}">${texte}</p>`];

// ------------------------------------------------------------ liste des clients
// Sauvegarde à regarder : aucune, plus de 36 h, ou test de restauration raté.
function sauvegardeKo(c) {
  const s = c.sauvegarde;
  if (c.demo) return null;
  if (!s?.derniere) return "aucune";
  if (s.test && !s.test.ok) return "test";
  if (Date.now() - dateSauv(s.derniere.id).getTime() > 36 * 3600 * 1000) return "vieille";
  return null;
}
function enPanne(c) {
  if (c.suspendu || c.occupe) return false;
  const s = SANTE?.services?.[`client:${c.nom}`];
  return (s && !s.ok) || (c.etat !== "healthy" && c.etat !== "starting");
}
// Nombre de changements que le client n'a pas encore (0 = à jour, null = on ne sait pas).
// Un client en pause prendra la nouvelle version à sa réactivation : pas compté.
const majDispo = (c) => (c.suspendu ? 0 : c.maj?.enRetard ?? null);
const etiquetteMaj = (c) => (majDispo(c) > 0 ? ` <span class="etiquette acc" title="${e(`${c.maj.enRetard} changement${c.maj.enRetard > 1 ? "s" : ""} pas encore installé${c.maj.enRetard > 1 ? "s" : ""}`)}">nouvelle version</span>` : "");
const aRegarder = (c) => enPanne(c) || Boolean(sauvegardeKo(c)) || c.versionBloquee || (c.essaiFin && !c.suspendu && joursRestants(c.essaiFin) <= 7);

const FILTRES = [
  ["tous", "Tous", () => true],
  ["essai", "En essai", (c) => Boolean(c.essaiFin) && !c.suspendu],
  ["pause", "En pause", (c) => c.suspendu],
  ["lecture", "Lecture seule", (c) => Boolean(c.lecture) && !c.suspendu],
  ["regarder", "À regarder", aRegarder],
  ["maj", "À mettre à jour", (c) => majDispo(c) > 0],
];
let filtreClients = "tous";
$("#filtres").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-filtre]");
  if (!b) return;
  filtreClients = b.dataset.filtre;
  afficher();
});

function afficher() {
  const n = CLIENTS.length;
  const enLigne = CLIENTS.filter((c) => !c.suspendu && c.etat === "healthy").length;
  const pause = CLIENTS.filter((c) => c.suspendu).length;
  const essais = CLIENTS.filter((c) => c.essaiFin && !c.suspendu).length;
  const comptes = CLIENTS.reduce((s, c) => s + (c.places?.membres ?? 0), 0);
  $("#chiffres").innerHTML = [
    [n, n > 1 ? "clients" : "client", `${comptes} compte${comptes > 1 ? "s" : ""} au total`, "#clients"],
    [enLigne, "en ligne", n - enLigne - pause > 0 ? `${n - enLigne - pause} hors ligne` : "tous ceux qui doivent l'être", "#clients"],
    [essais, "en essai", `${pause} en pause`, "#clients"],
    [SANTE?.machine?.disque ? `${Math.round(SANTE.machine.disque.pourcent)} %` : "—", "disque utilisé", SANTE?.machine?.disque ? `${taille(SANTE.machine.disque.libre)} libres` : "mesure indisponible", "#sante"],
  ]
    .map(([v, l, s, h]) => `<a class="chiffre" href="${h}"><b>${e(v)}</b><span>${e(l)}</span><small>${e(s)}</small></a>`)
    .join("");

  $("#filtres").innerHTML = FILTRES.map(([k, t, f]) => {
    const nb = CLIENTS.filter(f).length;
    return `<button class="puce${filtreClients === k ? " on" : ""}" type="button" data-filtre="${k}" aria-pressed="${filtreClients === k}">${e(t)} <span class="canal">${nb}</span></button>`;
  }).join("");

  const filtre = $("#recherche").value.trim().toLowerCase();
  const test = FILTRES.find(([k]) => k === filtreClients)[2];
  const liste = CLIENTS.filter((c) => (!filtre || c.nom.includes(filtre)) && test(c));
  if (!liste.length) {
    $("#clients").innerHTML = `<div class="vide">${n ? "Aucun client ne correspond." : "Pas encore de client. Crée le premier avec « Nouveau client »."}</div>`;
    return;
  }
  $("#clients").innerHTML =
    `<div class="lc tete"><span>Client</span><span>État</span><span>Places</span><span>Version</span><span>Formule</span><span>Sauvegarde</span><span></span></div>` +
    liste
      .map(
        (c) => `<div class="lc" data-fiche="${e(c.nom)}">
      <div class="nom"><a href="#client/${e(c.nom)}">${e(c.nom)}</a><small>${e(c.adresse.replace("https://", ""))}</small></div>
      <div class="etat">${etat(c)}</div>
      <div class="cell"><span class="lbl">Places</span>${places(c)}</div>
      <div class="cell"><span class="lbl">Version</span>${e(c.version ?? "—")} <small class="canal">${e(nomCanal(c.canal))}</small>${c.versionBloquee ? ` <span class="etiquette pause">version gardée</span>` : etiquetteMaj(c)}</div>
      <div class="cell"><span class="lbl">Formule</span>${formule(c)}${c.demo ? ` <span class="etiquette prog">démo</span>` : ""}</div>
      <div class="cell"><span class="lbl">Sauvegarde</span>${sauvegarde(c)}</div>
      <div class="fin"><a class="btn petit" href="${e(c.adresse)}" target="_blank" rel="noopener">Ouvrir ${ic("external", "s16")}</a></div>
    </div>`,
      )
      .join("");
}
// Toute la ligne ouvre la fiche (sauf le bouton « Ouvrir », qui ouvre son site).
$("#clients").addEventListener("click", (ev) => {
  const l = ev.target.closest("[data-fiche]");
  if (!l || ev.target.closest("a")) return;
  location.hash = `#client/${l.dataset.fiche}`;
});

// ------------------------------------------------------------ à faire (accueil)
const depuis = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `depuis ${m} min` : m < 1440 ? `depuis ${Math.round(m / 60)} h` : `depuis ${Math.round(m / 1440)} j`;
};
// Une ligne : niveau (ko, pause, acc), icône, titre, détail, client concerné, bouton.
function calculerAFaire() {
  const l = [];
  for (const t of SUPPORT ?? []) {
    if (t.statut !== "ouvert") continue;
    const dernier = t.messages.at(-1);
    l.push({ niveau: "ko", icone: "chat", client: t.client, titre: `${t.client} attend une réponse`, texte: `${depuis(t.maj)} · « ${dernier.texte.length > 90 ? `${dernier.texte.slice(0, 90)}…` : dernier.texte} »`, bouton: ["Répondre", () => fenetreTicket(t.client, t.id)], principal: true });
  }
  for (const c of CLIENTS) {
    if (enPanne(c)) l.push({ niveau: "ko", icone: "alert", client: c.nom, titre: `${c.nom} ne répond plus`, texte: "Son site est en panne. Regarde ses journaux.", bouton: ["Voir les journaux", `#client/${c.nom}/journaux`] });
    const sv = sauvegardeKo(c);
    if (sv === "test") l.push({ niveau: "ko", icone: "download", client: c.nom, titre: `Le test de sauvegarde de ${c.nom} a raté`, texte: c.sauvegarde.test.raison || "La dernière sauvegarde ne se relit pas.", bouton: ["Voir les sauvegardes", `#client/${c.nom}/sauvegardes`] });
    if (sv === "aucune" && !c.suspendu) l.push({ niveau: "pause", icone: "download", client: c.nom, titre: `${c.nom} n'a encore aucune sauvegarde`, texte: `Client créé le ${dateFr(c.creeLe)}. La sauvegarde de la nuit se fait vers 3 h.`, bouton: ["Sauvegarder", () => action(c, "sauvegarder")] });
    if (sv === "vieille" && !c.suspendu) l.push({ niveau: "pause", icone: "download", client: c.nom, titre: `Dernière sauvegarde de ${c.nom} trop vieille`, texte: `Plus de 36 heures : la sauvegarde de la nuit n'a pas marché.`, bouton: ["Voir les sauvegardes", `#client/${c.nom}/sauvegardes`] });
    if (c.versionBloquee) l.push({ niveau: "pause", icone: "refresh", client: c.nom, titre: `La mise à jour de ${c.nom} a échoué`, texte: "Il a été remis sur sa version d'avant et la garde. « Mettre à jour » réessaie.", bouton: ["Voir le client", `#client/${c.nom}`] });
    // Conditions de vente : les données d'un essai sont gardées 30 jours après sa fin.
    const fini = c.essaiFin && c.essaiFini && (c.suspendu || c.lecture);
    if (fini && joursRestants(c.essaiFin) < -30) l.push({ niveau: "pause", icone: "hourglass", client: c.nom, titre: `Essai de ${c.nom} fini depuis plus de 30 jours`, texte: "Tes conditions promettent de garder ses données 30 jours. Passe-le en client, ou supprime-le (ses données partent en archive).", bouton: ["Voir le client", `#client/${c.nom}`] });
    else if (fini) l.push({ niveau: "pause", icone: "hourglass", client: c.nom, titre: `Essai fini : ${c.nom} est ${c.suspendu ? "en pause" : "en lecture seule"}`, texte: `Depuis le ${dateFr(c.essaiFin)}. Passe-le en client avec sa formule, ou prolonge l'essai.`, bouton: ["Choisir la suite", () => fenetreEssai(c)] });
    else if (c.essaiFin && !c.suspendu) {
      const j = joursRestants(c.essaiFin);
      if (j <= 7) l.push({ niveau: "acc", icone: "hourglass", client: c.nom, titre: j <= 0 ? `L'essai de ${c.nom} finit aujourd'hui` : `Fin d'essai dans ${j} jour${j > 1 ? "s" : ""} : ${c.nom}`, texte: `${c.places?.membres ?? 0} compte${(c.places?.membres ?? 0) > 1 ? "s" : ""} utilisé${(c.places?.membres ?? 0) > 1 ? "s" : ""}. À la fin, son site ${saitLecture(c) ? "passe en lecture seule" : "se met en pause"} tout seul.`, bouton: ["Voir le client", `#client/${c.nom}`] });
    }
  }
  for (const a of ARCHIVES?.archives ?? []) {
    const j = joursAvant(a.effaceLe);
    if (j <= ARCHIVES.preavis) l.push({ niveau: "pause", icone: "trash", titre: `L'archive de ${a.nom} s'efface dans ${j} jour${j > 1 ? "s" : ""}`, texte: `Client supprimé le ${dateFr(a.supprimeLe)}. Tu peux encore le faire revenir ou la garder plus longtemps.`, bouton: ["Voir", "#supprimes"] });
  }
  const demandes = (VITRINE?.demandes ?? []).filter((d) => !d.traitee);
  if (demandes.length) l.push({ niveau: "acc", icone: "mail", titre: `${demandes.length} demande${demandes.length > 1 ? "s" : ""} reçue${demandes.length > 1 ? "s" : ""} sur la vitrine`, texte: demandes.slice(0, 3).map((d) => d.etab || d.nom).join(", "), bouton: ["Voir", "#vitrine"] });
  for (const m of ANNONCES?.maintenances ?? []) if (m.etat === "en-cours") l.push({ niveau: "pause", icone: "wrench", titre: "Maintenance en cours", texte: `${nomsCibles(m.cibles)} · ${m.fin ? `jusqu'au ${quandFr(m.fin)}` : "jusqu'à ce que tu cliques « Terminer »"}`, bouton: ["Voir", "#maintenance"] });
  if (SANTE) {
    const d = SANTE.machine.disque;
    if (d && d.pourcent >= 85) l.push({ niveau: d.pourcent >= 90 ? "ko" : "pause", icone: "alert", titre: `Disque rempli à ${Math.round(d.pourcent)} %`, texte: `Il reste ${taille(d.libre)}. Les sauvegardes de la nuit prennent de la place.`, bouton: ["Voir la santé", "#sante"] });
    for (const [id, nom] of [["service:connexion", "La connexion"], ["service:passerelle", "La passerelle"], ["service:vitrine", "La vitrine"]]) {
      const s = SANTE.services[id];
      if (s && !s.ok) l.push({ niveau: "ko", icone: "alert", titre: `${nom} ne répond plus`, texte: `Depuis le ${heureFr(s.depuis)}.`, bouton: ["Voir la santé", "#sante"] });
    }
  }
  if (IA && DROITS) {
    for (const c of CLIENTS) {
      const lim = lecturesDe(c.nom);
      const u = IA.usage[c.nom]?.mois?.lectures ?? 0;
      if (lim > 0 && u >= lim) l.push({ niveau: "acc", icone: "sparkle", client: c.nom, titre: `${c.nom} a utilisé toutes ses lectures IA du mois`, texte: `${u} sur ${lim}. Elles reviennent le 1er du mois.`, bouton: ["Régler", `#client/${c.nom}/modules`] });
    }
  }
  for (const m of modulesARanger()) l.push({ niveau: "acc", icone: "alert", titre: `Un module attend d'être rangé : ${m.nom}`, texte: "Il est éteint chez tout le monde tant qu'il n'est ni dans une formule, ni chez un client.", bouton: ["Voir les formules", "#formules"] });
  for (const [canal, k] of Object.entries(MAJ?.canaux ?? {})) {
    const n = k.aMettreAJour.length;
    if (n) l.push({ niveau: "acc", icone: "refresh", titre: `Nouvelle version ${nomCanal(canal)} : ${n} client${n > 1 ? "s" : ""} à mettre à jour`, texte: `${k.aMettreAJour.slice(0, 4).join(", ")}${n > 4 ? "…" : ""} · ${k.changements[0]?.titre ?? ""}`, bouton: ["Voir", () => fenetreMajCanal(canal)] });
  }
  if (MAJ?.vitrine?.enRetard > 0) l.push({ niveau: "acc", icone: "refresh", titre: "Nouvelle version de la vitrine", texte: `${MAJ.vitrine.enRetard} changement${MAJ.vitrine.enRetard > 1 ? "s" : ""} : ${MAJ.vitrine.changements[0]?.titre ?? ""}`, bouton: ["Voir", fenetreMajVitrine] });
  if (PLATEFORME) {
    const m = PLATEFORME.maj;
    const n = PLATEFORME.nouveautes?.enRetard ?? 0;
    if (m?.etat === "en-cours") l.push({ niveau: "pause", icone: "refresh", titre: "Mise à jour de la plateforme en cours", texte: `Lancée ${depuis(m.debut)}. Le panel peut se couper quelques minutes.`, bouton: ["Suivre", suivrePlateforme] });
    else if (m?.etat === "fini" && !m.ok && Date.now() - Date.parse(m.fin ?? m.debut) < 3 * 86400000) l.push({ niveau: "ko", icone: "alert", titre: "La mise à jour de la plateforme a échoué", texte: m.interrompue ? "Elle ne s'est jamais terminée (machine redémarrée ?). Relance-la." : `Le ${heureFr(m.fin)}. Le journal dit pourquoi.`, bouton: ["Voir", fenetreMajPlateforme] });
    else if (n > 0) l.push({ niveau: "acc", icone: "refresh", titre: `Mise à jour de la plateforme disponible`, texte: `${n} changement${n > 1 ? "s" : ""} : ${PLATEFORME.nouveautes.changements[0]?.titre ?? ""}`, bouton: ["Voir", fenetreMajPlateforme] });
  }
  const rang = { ko: 0, pause: 1, acc: 2 };
  return l.sort((a, b) => rang[a.niveau] - rang[b.niveau]);
}

function ligneAFaire(x, i) {
  const [texte, cible] = x.bouton;
  const bouton = typeof cible === "string" ? `<a class="btn petit${x.principal ? " principal" : ""}" href="${e(cible)}">${e(texte)}</a>` : `<button class="btn petit${x.principal ? " principal" : ""}" type="button" data-afaire="${i}">${e(texte)}</button>`;
  return `<div class="af ${x.niveau}"><span class="pastille">${ic(x.icone)}</span><div class="t"><b>${e(x.titre)}</b><span>${e(x.texte)}</span></div>${bouton}</div>`;
}
let AFAIRE = [];
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-afaire]");
  if (b) AFAIRE[Number(b.dataset.afaire)]?.bouton[1]();
});

const evts = (lignes) =>
  lignes.length
    ? lignes.map(([l, i]) => `<div class="evt"><time>${heureFr(l.date)}</time><span>${e(NOMS_ACTIONS[l.action] ?? l.action)} <b>${e(l.client)}</b>${l.ok ? "" : ` <span class="etiquette ko">échec</span>`}<small class="canal"> · ${e(l.qui)}</small></span><button type="button" data-journal="${i}">Détails</button></div>`).join("")
    : `<p class="sub">Rien pour l'instant.</p>`;

function afficherAccueil() {
  AFAIRE = calculerAFaire();
  $("#afaire").innerHTML = AFAIRE.length
    ? AFAIRE.map(ligneAFaire).join("")
    : `<div class="tout-va-bien">${ic("check", "s22")}Rien à faire : tout va bien.</div>`;
  $("#accueil-journal").innerHTML = evts(JOURNAL.slice(0, 7).map((l, i) => [l, i]));
  afficherPlateforme();
  if (!SANTE) {
    $("#accueil-machine").innerHTML = `<p class="sub">Mesures indisponibles (le moteur ne répond pas).</p>`;
    return;
  }
  const m = SANTE.machine;
  const memUtil = m.memoire.total - m.memoire.libre;
  const mesure = (nom, part, texte) => `<div class="mesure"><div><span>${nom}</span><span>${texte}</span></div>${jauge(part, "").replace("<small></small>", "")}</div>`;
  $("#accueil-machine").innerHTML =
    mesure("Processeur", (m.charge[0] / m.coeurs) * 100, `${e(Math.round((m.charge[0] / m.coeurs) * 100))} %`) +
    mesure("Mémoire", (memUtil / m.memoire.total) * 100, `${e(taille(memUtil))} / ${e(taille(m.memoire.total))}`) +
    (m.disque ? mesure("Disque", m.disque.pourcent, `${e(taille(m.disque.libre))} libres`) : "") +
    `<a href="#sante">Détail par client</a>`;
}

// ------------------------------------------------------------ mise à jour de la plateforme
// Le panel, la connexion, la passerelle et les outils (pas les sites des clients) : install.sh
// relancé sur la machine. Le panel et le moteur redémarrent pendant ce temps.
function afficherPlateforme() {
  const z = $("#accueil-plateforme");
  if (!PLATEFORME) {
    z.innerHTML = `<p class="sub">État indisponible (le moteur ne répond pas).</p>`;
    return;
  }
  const { version: v, maj: m, nouveautes: n } = PLATEFORME;
  let quoi;
  if (m?.etat === "en-cours") quoi = `<span class="etiquette prog">Mise à jour en cours</span>`;
  else if (n && n.enRetard > 0) quoi = `<span class="etiquette acc">${n.enRetard} nouveauté${n.enRetard > 1 ? "s" : ""}</span>`;
  else if (n && !n.ancien) quoi = `<span class="etiquette ok">À jour</span>`;
  else quoi = `<span class="etiquette pause">Inconnu</span>`;
  const echec = m?.etat === "fini" && !m.ok ? `<p class="discret">La dernière mise à jour de la plateforme a échoué${m.fin ? ` (${e(heureFr(m.fin))})` : ""}.</p>` : "";
  const [bAide, tAide] = aideB(
    "pf-a",
    "Met à jour le panel, la connexion (Authentik), la passerelle, le service PDF et les outils, depuis GitHub. Le panel se coupe 5 à 10 minutes pendant ce temps, puis revient tout seul. Les sites des clients restent en ligne et ne changent pas de version : pour eux, ce sont les lignes Standard et Bêta juste en dessous.",
  );
  const lignes = [
    `<div class="maj-ligne"><div><b>Plateforme</b><small>${v ? `${v.numero ? `<b class="num">${e(v.numero)}</b> · ` : ""}${e(v.court)} · ${e(dateFr(v.date))}` : "version inconnue (visible après la prochaine mise à jour)"}</small></div>${quoi}<button class="btn petit${n?.enRetard > 0 ? " principal" : ""}" type="button" id="pf-voir">${m?.etat === "en-cours" ? "Suivre" : "Voir"}</button>${bAide}</div>${tAide}${echec}`,
  ];
  // Clients, canal par canal (Standard, Bêta…), puis la vitrine.
  const canaux = Object.entries(MAJ?.canaux ?? {}).sort(([a], [b]) => (a === "instance" ? -1 : b === "instance" ? 1 : a.localeCompare(b)));
  for (const [canal, k] of canaux) {
    const actifs = k.clients.filter((c) => !c.suspendu);
    const nb = k.aMettreAJour.length;
    const inconnus = actifs.filter((c) => c.enRetard === null).length;
    const etiquette = !k.disponible
      ? `<span class="etiquette pause">Inconnu</span>`
      : nb
        ? `<span class="etiquette acc">${nb} à mettre à jour</span>`
        : inconnus === actifs.length && actifs.length
          ? `<span class="etiquette pause">Inconnu</span>`
          : `<span class="etiquette ok">À jour</span>`;
    const detail = k.disponible ? `dernière version du ${e(dateFr(k.disponible.date))} · ${actifs.length} client${actifs.length > 1 ? "s" : ""}` : "pas encore vérifié";
    lignes.push(`<div class="maj-ligne"><div><b>Clients ${e(nomCanal(canal))}</b><small>${detail}</small></div>${etiquette}<button class="btn petit${nb ? " principal" : ""}" type="button" data-maj-canal="${e(canal)}">Voir</button></div>`);
  }
  const vi = MAJ?.vitrine;
  if (vi) {
    const et = vi.enRetard > 0 ? `<span class="etiquette acc">${vi.enRetard} nouveauté${vi.enRetard > 1 ? "s" : ""}</span>` : vi.enRetard === 0 ? `<span class="etiquette ok">À jour</span>` : `<span class="etiquette pause">Inconnu</span>`;
    const detail = vi.installe ? `installée : ${vi.numero ? `<b class="num">${e(vi.numero)}</b> · ` : ""}${e(vi.installe.slice(0, 7))}` : vi.installeLe ? `téléchargée le ${e(dateFr(vi.installeLe))}` : "version installée inconnue : mets-la à jour une fois";
    lignes.push(`<div class="maj-ligne"><div><b>Site vitrine</b><small>${detail}</small></div>${et}<button class="btn petit${vi.enRetard > 0 ? " principal" : ""}" type="button" id="maj-vitrine">Voir</button></div>`);
  }
  const [vAide, vTexte] = aideB(
    "maj-a",
    `Toutes les heures, le panel demande à GitHub s'il y a une nouvelle version : pour les clients (<b>Standard</b> = branche instance, <b>Bêta</b> = branche beta-instance, seulement une fois son image Docker prête), pour la plateforme (branche plateforme) et pour la vitrine (branche site-vitrine). <b>Rien n'est jamais installé tout seul</b> : c'est toi qui cliques. Tes clients ne voient rien de tout ça. « Inconnu » : GitHub n'a pas répondu (le panel réessaie tout seul, puis à la prochaine vérification), ou la version installée n'est pas lisible (une mise à jour la rend lisible). Tu peux quand même mettre à jour : la mise à jour prend toujours la dernière version.`,
  );
  const [aAide, aTexte] = aideB(
    "maj-a-alerte",
    "Quand une nouvelle version sort, une notification part une seule fois sur ton Discord (par BotPanel) et sous la cloche du panel. Pour la couper : Notifications → Réglages → « Nouvelle version ».",
  );
  const quand = !MAJ?.date ? "Pas encore vérifié" : Date.now() - Date.parse(MAJ.date) < 60000 ? "Vérifié à l'instant" : `Vérifié ${depuis(MAJ.date).replace("depuis", "il y a")}`;
  z.innerHTML =
    `<div class="maj-lignes">${lignes.join("")}</div>` +
    (MAJ?.erreur ? `<p class="discret">${e(MAJ.erreur)}</p>` : "") +
    `<div class="pf-bas"><span class="discret">${e(quand)}</span><button class="btn petit" type="button" id="maj-verifier">Vérifier maintenant</button>${vAide}</div>${vTexte}` +
    `<div class="pf-bas"><button class="lien" type="button" id="maj-histo">Version et nouveautés</button></div>` +
    `<div class="pf-bas"><a href="#notifications">Être prévenu sur Discord</a>${aAide}</div>${aTexte}`;
  $("#pf-voir").onclick = () => (m?.etat === "en-cours" ? suivrePlateforme() : fenetreMajPlateforme());
  z.querySelectorAll("[data-maj-canal]").forEach((b) => (b.onclick = () => fenetreMajCanal(b.dataset.majCanal)));
  const bv = $("#maj-vitrine");
  if (bv) bv.onclick = fenetreMajVitrine;
  $("#maj-histo").onclick = fenetreVersions;
  $("#maj-verifier").onclick = async () => {
    const b = $("#maj-verifier");
    b.disabled = true;
    b.textContent = "Vérification…";
    const r = await appel("POST", "/nouveautes/verifier").catch(() => ({ ok: false }));
    await charger();
    if (!r.ok) alerteDiscrete("La vérification n'a pas pu se faire. Réessaie dans un moment.");
  };
}

// Petit message sous la carte des mises à jour (pas de fenêtre qui s'ouvre toute seule).
function alerteDiscrete(texte) {
  const z = $("#accueil-plateforme");
  if (z) z.insertAdjacentHTML("beforeend", `<p class="erreur">${e(texte)}</p>`);
}

const listeChangements = (n, total) =>
  n.length
    ? `<p class="sub">Ce qui a changé${total > n.length ? ` (les ${n.length} derniers sur ${total})` : ""} :</p><ul class="pf-liste">${n.map((c) => `<li><span>${e(c.titre)}</span>${c.date ? `<time>${e(dateFr(c.date))}</time>` : ""}</li>`).join("")}</ul>`
    : "";

// Nouvelle version d'un canal (Standard, Bêta…) : ce qui a changé, et les clients à mettre à jour.
function fenetreMajCanal(canal) {
  const k = MAJ?.canaux?.[canal];
  if (!k) return;
  const parNom = Object.fromEntries(CLIENTS.map((c) => [c.nom, c]));
  const lignes = k.clients
    .map((x) => {
      const c = parNom[x.nom];
      const et = x.suspendu ? `<span class="etiquette pause">en pause</span>` : x.enRetard > 0 ? `<span class="etiquette acc">${x.enRetard} changement${x.enRetard > 1 ? "s" : ""} en retard</span>` : x.enRetard === 0 ? `<span class="etiquette ok">à jour</span>` : `<span class="etiquette pause">inconnu</span>`;
      const bouton = c && !x.suspendu && x.enRetard !== 0 ? `<button class="btn petit${x.enRetard > 0 ? " principal" : ""}" type="button" data-maj-client="${e(x.nom)}">Mettre à jour</button>` : "";
      return `<div class="maj-ligne"><div><b>${e(x.nom)}</b><small>${e(c?.version ?? "—")}${x.installe ? ` · ${e(x.installe.slice(0, 7))}` : ""}</small></div>${et}${bouton}</div>`;
    })
    .join("");
  const n = k.aMettreAJour.length;
  ouvrir(
    `Clients ${nomCanal(canal)}`,
    `<p class="sub">${k.disponible ? `Dernière version prête : <span class="mono">${e(k.disponible.commit.slice(0, 7))}</span> du ${e(dateFr(k.disponible.date))}.` : "GitHub n'a pas encore été interrogé pour ce canal."}</p>
    ${listeChangements(k.changements, k.enRetard)}
    <div class="maj-lignes">${lignes || `<p class="sub">Aucun client sur ce canal.</p>`}</div>
    <p class="texte-aide visible">Chaque mise à jour fait une sauvegarde, puis redémarre le site du client (coupé environ une minute). Si la nouvelle version ne démarre pas, il revient tout seul sur sa version d'avant. Les clients en pause prendront la nouvelle version à leur réactivation.</p>
    ${n > 1 ? `<div class="pied"><button class="btn" id="maj-tous" type="button">Mettre à jour tous les clients (tous canaux)</button></div>` : ""}`,
  );
  $("#fenetre-corps").onclick = (ev) => {
    const b = ev.target.closest("[data-maj-client]");
    const c = b && parNom[b.dataset.majClient];
    if (c) majClient(c);
  };
  const t = $("#maj-tous");
  if (t) t.onclick = majTous;
}

// « Version et nouveautés » : numéro installé et ce que les dernières mises à jour ont apporté
// (une ligne par PR fusionnée), pour la plateforme et pour la vitrine.
// Version de l'appli installée chez chaque client, rangée par canal (Standard, Bêta).
function blocClients() {
  if (!CLIENTS.length) return "";
  const parCanal = {};
  for (const c of CLIENTS) (parCanal[c.canal] ??= []).push(c);
  return Object.entries(parCanal)
    .map(
      ([canal, liste]) => `<h3 class="titre-histo">Clients ${e(nomCanal(canal))}</h3>
    <ul class="pf-liste">${liste
      .sort((a, b) => a.nom.localeCompare(b.nom))
      .map((c) => `<li><span><b>${e(c.nom)}</b>${majDispo(c) > 0 ? ` <span class="etiquette acc">nouvelle version</span>` : ""}</span><time>${e(c.suspendu ? "en pause" : c.version ?? "version inconnue")}</time></li>`)
      .join("")}</ul>`,
    )
    .join("");
}

function fenetreVersions() {
  const bloc = (nom, numeroV, court, date, prs, vide) => `<h3 class="titre-histo">${e(nom)} ${numeroV ? `<span class="etiquette prog">${e(numeroV)}</span>` : ""}</h3>
    <p class="sub">${court ? `Installée : ${e(court)}${date ? ` le ${e(dateFr(date))}` : ""}.` : vide}</p>
    ${prs?.length ? `<ul class="pf-liste">${prs.map((x) => `<li><span><b class="num">#${e(x.numero)}</b> ${e(x.titre)}</span>${x.date ? `<time>${e(dateFr(x.date))}</time>` : ""}</li>`).join("")}</ul>` : ""}`;
  const v = PLATEFORME?.version;
  const vi = MAJ?.vitrine;
  const [hAide, hTexte] = aideB(
    "histo-a",
    "Le numéro suit la même règle que l'appli : le dernier nombre est celui de la dernière modification (PR) installée. <b>P1.0.180</b> = plateforme avec tout jusqu'à la PR 180. Dessous, les dernières modifications déjà installées, la plus récente en haut, puis la version de l'appli chez chaque client (V2.27.204 = appli V2.27 avec tout jusqu'à la PR 204). Ce qui n'est pas encore installé est dans « Voir » sur chaque ligne de la carte « Mises à jour ».",
  );
  ouvrir(
    "Version et nouveautés",
    `<div class="aide-ligne"><span class="sub">Ce que tu as installé</span>${hAide}</div>${hTexte}` +
      bloc("Plateforme (panel, connexion, outils)", v?.numero, v?.court, v?.date, v?.historique, "Version inconnue : elle s'affichera après la prochaine mise à jour de la plateforme.") +
      bloc("Site vitrine", vi?.numero, vi?.installe?.slice(0, 7), null, vi?.historique, "Version inconnue : mets la vitrine à jour une fois pour la voir ici.") +
      blocClients(),
  );
}

function fenetreMajVitrine() {
  const vi = MAJ?.vitrine;
  if (!vi) return;
  const texte =
    vi.enRetard > 0
      ? listeChangements(vi.changements, vi.enRetard)
      : vi.enRetard === 0
        ? `<p class="sub">La vitrine est déjà à jour.</p>`
        : `<p class="sub">${vi.installe ? "GitHub n'a pas répondu : impossible de dire ce qui a changé." : "La version installée est inconnue (vitrine téléchargée avant cette vérification). Une mise à jour la rend lisible."}</p>`;
  ouvrir(
    "Mettre à jour la vitrine ?",
    `${texte}<p class="texte-aide visible">Télécharge la dernière version de la branche site-vitrine et la met en ligne en quelques secondes. Tes réglages (bandeau, adresse de la démo) sont gardés.</p>
    <div class="pied"><button class="btn principal" id="ok-maj-vitrine" type="button">Mettre à jour la vitrine</button></div>`,
  );
  $("#ok-maj-vitrine").onclick = majVitrine;
}

function fenetreMajPlateforme() {
  const p = PLATEFORME ?? {};
  const n = p.nouveautes;
  const liste = n?.changements?.length
    ? `<p class="sub">Ce qui a changé depuis ta version${n.enRetard > n.changements.length ? ` (les ${n.changements.length} derniers sur ${n.enRetard})` : ""} :</p><ul class="pf-liste">${n.changements.map((c) => `<li><span>${e(c.titre)}</span>${c.date ? `<time>${e(dateFr(c.date))}</time>` : ""}</li>`).join("")}</ul>`
    : n
      ? `<p class="sub">Aucune nouveauté sur GitHub : ta plateforme est déjà à jour. Tu peux quand même relancer l'installation (pour réparer, par exemple).</p>`
      : `<p class="sub">Impossible de demander à GitHub ce qui a changé. La mise à jour prendra quand même la dernière version.</p>`;
  const derniere = p.maj?.etat === "fini"
    ? `<p class="discret">Dernière mise à jour : ${p.maj.ok ? "réussie" : "échouée"}${p.maj.fin ? ` le ${e(heureFr(p.maj.fin))}` : ""}.</p>${p.journal ? `<details class="pf-detail"><summary>${ic("chevd", "s16")}<span>Voir son journal</span><small>journal technique</small></summary><pre class="pf-log">${e(p.journal)}</pre></details>` : ""}`
    : "";
  ouvrir(
    "Mettre à jour la plateforme ?",
    `${liste}
    <p class="texte-aide visible">Le panel, la connexion et les outils redémarrent : le panel est coupé <b>5 à 10 minutes</b>, et l'écran de connexion des clients aussi pendant une ou deux minutes. Les sites des clients restent en ligne et gardent leur version (pour eux : Clients → Tout mettre à jour). La mise à jour continue même si tu fermes cette page.</p>
    ${derniere}
    <div class="pied"><button class="btn principal" id="ok-pf" type="button">Mettre à jour la plateforme</button></div>`,
  );
  $("#ok-pf").onclick = async () => {
    const avant = PLATEFORME?.maj?.debut ?? null;
    $("#ok-pf").disabled = true;
    const r = await appel("POST", "/plateforme/maj").catch((err) => ({ ok: false, sortie: String(err.message ?? err) }));
    if (!r.ok) {
      $("#fenetre-corps").innerHTML = `<div class="console-pf"><div class="pf-tete ko"><span class="pf-icone">${ic("x", "s22")}</span><div><b>La mise à jour n'a pas pu démarrer</b><p>Rien n'a été changé.</p></div></div><pre class="pf-log">${e(r.sortie || r.message || "Le moteur n'a pas pu lancer la mise à jour.")}</pre></div>`;
      return;
    }
    suivrePlateforme(avant);
  };
}

// Console de la mise à jour : les grandes étapes (lues par le moteur dans tout le journal),
// une barre d'avancement, les alertes, et le journal brut replié sous « Voir le détail ».
const ETAPES_PF = [
  { id: "telechargement", nom: "Téléchargement de la nouvelle version" },
  { id: "preparation", nom: "Préparation des réglages" },
  { id: "construction", nom: "Construction du panel et des outils" },
  { id: "redemarrage", nom: "Redémarrage des services" },
  { id: "connexion", nom: "Vérification de la connexion" },
];
const dureeFr = (a, b) => {
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${String(s % 60).padStart(2, "0")} s` : ""}`;
};

function htmlConsolePf() {
  return `<div class="console-pf">
    <div class="pf-tete" id="pf-tete"></div>
    <div class="pf-barre" aria-hidden="true"><span id="pf-barre"></span></div>
    <div class="pf-etapes-t"><span class="lbl-mono">Étapes</span><button class="aide" type="button" data-aide="aide-pf-etapes" aria-label="Aide sur les étapes de la mise à jour">?</button></div>
    <p class="texte-aide" id="aide-pf-etapes"><b>Téléchargement</b> : le serveur récupère la nouvelle version sur GitHub. <b>Préparation</b> : il garde tes réglages et prépare la base. <b>Construction</b> : il fabrique le nouveau panel et les outils (le plus long, 3 à 6 minutes). <b>Redémarrage</b> : les services repartent avec la nouvelle version ; le panel est coupé un moment, c'est normal. <b>Connexion</b> : il vérifie que l'écran de connexion répond. Les sites des clients restent en ligne tout du long.</p>
    <ol class="pf-etapes" id="pf-etapes"></ol>
    <div id="pf-alertes"></div>
    <div id="pf-fin"></div>
    <details class="pf-detail" id="pf-detail"><summary>${ic("chevd", "s16")}<span>Voir le détail</span><small>journal technique</small></summary><pre class="pf-log" id="pf-log">Rien pour l'instant.</pre></details>
  </div>`;
}

// v : { statut: lancement | attente | en-cours | coupe | ok | ko, p (réponse du moteur), coupe }
function dessinerPf(v) {
  const p = v.p ?? {};
  const m = p.maj ?? {};
  const av = p.avancement ?? {};
  const etapes = av.etapes?.length ? av.etapes : ETAPES_PF;
  const corps = $("#fenetre-corps");
  const enBas = corps.scrollTop + corps.clientHeight >= corps.scrollHeight - 40;
  let etape = v.statut === "ok" ? etapes.length : av.etape ?? 0;
  if (v.statut === "coupe") etape = Math.max(etape, 3);
  if (v.statut === "lancement" || v.statut === "attente") etape = 0;

  const tete = {
    lancement: ["encours", "", "Lancement de la mise à jour…", "Le serveur prépare la mise à jour."],
    attente: ["encours", "", "La mise à jour n'a pas encore démarré", "Si rien ne bouge d'ici une minute, regarde le journal du panel."],
    "en-cours": ["encours", "", "Mise à jour en cours", `${m.debut ? `Commencée ${depuis(m.debut).replace("depuis", "il y a")}. ` : ""}Compte 5 à 10 minutes. Tu peux fermer cette fenêtre : la mise à jour continue.`],
    coupe: ["encours", "", "Le panel redémarre…", "C'est normal : il revient dans un instant et cette fenêtre reprend toute seule."],
    ok: ["ok", "check", "La plateforme est à jour", `${p.version ? `Version ${e(p.version.numero ?? p.version.court)}. ` : ""}${m.debut && m.fin ? `Terminée en ${dureeFr(m.debut, m.fin)}.` : ""}`],
    ko: ["ko", "x", "La mise à jour a échoué", m.interrompue ? "Elle ne s'est jamais terminée (machine redémarrée en route ?). Tu peux la relancer." : `L'installation s'est arrêtée${m.code != null ? ` (code ${e(m.code)})` : ""}. Les sites des clients ne sont pas touchés.`],
  }[v.statut];
  $("#pf-tete").className = `pf-tete ${tete[0]}`;
  $("#pf-tete").innerHTML = `<span class="pf-icone">${tete[1] ? ic(tete[1], "s22") : `<span class="rond"></span>`}</span><div><b>${tete[2]}</b><p>${tete[3]}</p></div>`;

  const pourcent = v.statut === "ok" ? 100 : Math.min(97, Math.round(((etape + (v.statut === "lancement" || v.statut === "attente" ? 0.15 : 0.5)) / etapes.length) * 100));
  $("#pf-barre").style.width = `${pourcent}%`;
  $("#pf-barre").parentElement.className = `pf-barre ${tete[0]}`;

  $("#pf-etapes").innerHTML = etapes
    .map((x, i) => {
      const etat = i < etape ? "fait" : i > etape ? "afaire" : v.statut === "ko" ? "echec" : "encours";
      const icone = etat === "fait" ? ic("check", "s16") : etat === "echec" ? ic("x", "s16") : etat === "encours" ? `<span class="rond"></span>` : `<span class="pf-point"></span>`;
      const detail = etat === "encours" || etat === "echec" ? (v.statut === "coupe" ? "Le panel lui-même redémarre" : av.detail) : "";
      return `<li class="${etat}"><span class="pf-pastille">${icone}</span><span class="pf-nom">${e(x.nom)}${detail ? `<small>${e(detail)}</small>` : ""}</span></li>`;
    })
    .join("");

  const alertes = av.alertes ?? [];
  $("#pf-alertes").innerHTML = alertes.length
    ? `<div class="pf-alertes ${v.statut === "ko" ? "ko" : ""}"><b>${ic("alert", "s16")}${v.statut === "ko" ? "Ce qui a bloqué" : "À regarder"}</b><ul>${alertes.map((a) => `<li>${e(a)}</li>`).join("")}</ul></div>`
    : "";

  const fin = $("#pf-fin");
  if (v.statut === "ok" && !$("#pf-recharger")) {
    fin.innerHTML = `<div class="pied pied-gauche"><button class="btn principal" type="button" id="pf-recharger">${ic("refresh", "s16")}Recharger la page</button><span class="discret">pour avoir le nouveau panel</span></div>`;
    $("#pf-recharger").onclick = () => location.reload();
  }
  if (v.statut === "ko" && !$("#pf-relancer")) {
    fin.innerHTML = `<div class="pied pied-gauche"><button class="btn" type="button" id="pf-relancer">${ic("rotate", "s16")}Relancer la mise à jour</button></div>`;
    $("#pf-relancer").onclick = () => fenetreMajPlateforme();
  }

  const log = $("#pf-log");
  if (p.journal) {
    const logEnBas = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
    log.textContent = p.journal;
    if (logEnBas) log.scrollTop = log.scrollHeight;
  }
  // Fin : on remonte en haut pour voir le résultat ; sinon on suit le journal s'il est ouvert.
  if (v.statut === "ok" || v.statut === "ko") corps.scrollTop = 0;
  else if ($("#pf-detail").open && enBas) corps.scrollTop = corps.scrollHeight;
}

// Suit la mise à jour : le panel et le moteur redémarrent en route, donc on tolère que
// les appels échouent un moment. avant = date de début de la mise à jour précédente.
let suiviPf = 0;
async function suivrePlateforme(avant) {
  const jeton = (suiviPf += 1);
  if (avant === undefined) avant = PLATEFORME?.maj?.etat === "en-cours" ? null : PLATEFORME?.maj?.debut ?? null;
  ouvrir("Mise à jour de la plateforme", htmlConsolePf(), () => {
    suiviPf += 1;
    charger();
  });
  let dernier = PLATEFORME ?? {};
  dessinerPf({ statut: "lancement", p: {} });
  const debut = Date.now();
  while (jeton === suiviPf) {
    await pause(4000);
    if (jeton !== suiviPf) return;
    let p = null;
    try {
      const r = await fetch("/api/plateforme", { headers: { "X-Panel": "1" } });
      if (r.ok) p = await r.json();
    } catch {
      p = null;
    }
    if (!$("#pf-etapes")) return;
    if (!p) {
      dessinerPf({ statut: "coupe", p: dernier });
      continue;
    }
    PLATEFORME = p;
    dernier = p;
    const m = p.maj;
    const nouvelle = m && m.debut !== avant;
    if (nouvelle && m.etat === "fini") {
      dessinerPf({ statut: m.ok ? "ok" : "ko", p });
      return;
    }
    if (!nouvelle) {
      dessinerPf({ statut: Date.now() - debut > 60000 ? "attente" : "lancement", p: { ...p, avancement: null } });
      continue;
    }
    dessinerPf({ statut: "en-cours", p });
  }
}

// Pastilles du menu : à faire (urgent), support à répondre, demandes de la vitrine.
function afficherBadges() {
  const urgent = AFAIRE.filter((x) => x.niveau !== "acc").length;
  const support = (SUPPORT ?? []).filter((t) => t.statut === "ouvert").length;
  const vitrine = (VITRINE?.demandes ?? []).filter((d) => !d.traitee).length;
  const clients = CLIENTS.filter((c) => majDispo(c) > 0).length;
  const notifs = NOTIFS?.nonLues ?? 0;
  const valeurs = { accueil: urgent, afaire: AFAIRE.length, support, vitrine, plus: vitrine, clients, notifs };
  document.querySelectorAll("[data-badge]").forEach((b) => {
    const v = valeurs[b.dataset.badge] ?? 0;
    b.textContent = v ? String(v) : "";
    b.dataset.v = String(v);
  });
}

// ------------------------------------------------------------ fiche d'un client (#client/<nom>/<onglet>)
let jetonVue = 0;
// Chaque nouvel affichage d'un onglet reçoit un numéro : une réponse arrivée trop tard
// (ou les journaux qui se rafraîchissent) ne remplit pas un onglet qu'on a quitté.
const vue = () => ++jetonVue;
const ONGLETS = [
  ["resume", "Résumé"],
  ["equipe", "Équipe"],
  ["sauvegardes", "Sauvegardes"],
  ["journaux", "Journaux"],
  ["modules", "Modules"],
  ["demo", "Démo"],
];

function ficheClient(nom, onglet, auto) {
  const z = $("#fiche");
  const c = CLIENTS.find((x) => x.nom === nom);
  if (!c) {
    vue();
    z.innerHTML = `<p class="fil-ariane"><a href="#clients">Clients</a> › ${e(nom)}</p><div class="vide">${CHARGE ? `Le client « ${e(nom)} » n'existe pas (ou plus).` : "Chargement…"} <a href="#clients">Retour aux clients</a></div>`;
    return;
  }
  const onglets = ONGLETS.filter(([k]) => (k !== "equipe" || c.connexion === "authentik") && (k !== "demo" || c.demo));
  if (!onglets.some(([k]) => k === onglet)) onglet = "resume";
  const tete = `<p class="fil-ariane"><a href="#clients">Clients</a> › ${e(c.nom)}</p>
    <div class="tete-page"><h1>${e(c.nom)}</h1>${etat(c)}
      <div class="droite"><a class="btn" href="${e(c.adresse)}" target="_blank" rel="noopener">Ouvrir son site ${ic("external", "s16")}</a>
      ${c.suspendu ? `<button class="btn principal" type="button" data-fiche-act="reactiver">Réactiver</button>` : `<button class="btn" type="button" data-fiche-act="mettre-a-jour">${ic("refresh", "s16")}Mettre à jour</button>`}
      <button class="aide" type="button" data-aide="f-a-maj" aria-label="Aide">?</button></div></div>
    <p class="texte-aide" id="f-a-maj"><b>Mettre à jour</b> : sauvegarde, puis dernière version ; si elle ne démarre pas, retour tout seul à la version et à la base d'avant. Son site est coupé environ une minute. <b>Réactiver</b> remet en ligne un client en pause.</p>
    <nav class="onglets" aria-label="Onglets du client">${onglets.map(([k, t]) => `<a href="#client/${e(c.nom)}/${k}" class="${k === onglet ? "on" : ""}"${k === onglet ? ' aria-current="page"' : ""}>${e(t)}${k === "equipe" && c.places ? ` <span class="n">${c.places.membres}</span>` : ""}</a>`).join("")}</nav>
    <div id="fiche-corps"></div>`;
  // Rafraîchissement automatique : on ne redessine pas un onglet en cours d'utilisation
  // (saisie, liste chargée, journaux qui défilent) ; seul le résumé suit les nouvelles données.
  const corps = $("#fiche-corps");
  const memeOnglet = z.dataset.vue === `${nom}/${onglet}` && corps;
  const saisie = document.activeElement && z.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (auto && memeOnglet && (onglet !== "resume" || saisie)) return;
  z.dataset.vue = `${nom}/${onglet}`;
  z.innerHTML = tete;
  const zc = $("#fiche-corps");
  if (onglet === "resume") ongletResume(c, zc);
  if (onglet === "equipe") ongletEquipe(c, zc);
  if (onglet === "sauvegardes") ongletSauvegardes(c, zc);
  if (onglet === "journaux") ongletJournaux(c, zc);
  if (onglet === "modules") ongletModules(c, zc);
  if (onglet === "demo") ongletDemo(c, zc);
}
$("#fiche").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-fiche-act]");
  if (!b) return;
  const c = CLIENTS.find((x) => x.nom === location.hash.split("/")[1]);
  if (c) action(c, b.dataset.ficheAct, b.dataset.canal);
});

function ongletResume(c, z) {
  vue();
  const s = c.sauvegarde?.derniere;
  const sv = sauvegardeKo(c);
  const u = IA?.usage?.[c.nom]?.mois?.lectures ?? 0;
  const lim = IA && DROITS ? lecturesDe(c.nom) : null;
  const plein = c.places?.max && c.places.membres >= c.places.max;
  const tuiles = [
    ["Places", places(c), c.connexion !== "authentik" ? "connexion par Cloudflare" : plein ? "complet" : c.places?.max ? `${c.places.max - c.places.membres} de libre${c.places.max - c.places.membres > 1 ? "s" : ""}` : "pas de limite"],
    ["Version", `${e(c.version ?? "—")} <span class="canal">${e(nomCanal(c.canal))}</span>`, c.versionBloquee ? "dernière mise à jour ratée" : majDispo(c) > 0 ? `nouvelle version : ${c.maj.enRetard} changement${c.maj.enRetard > 1 ? "s" : ""}` : majDispo(c) === 0 && !c.suspendu ? "à jour" : "version installée"],
    ["Sauvegarde", s ? e(dateSauv(s.id).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })) : "aucune", sv === "test" ? "test de restauration raté" : c.sauvegarde?.test ? `testée le ${dateFr(c.sauvegarde.test.date)}` : "pas encore testée"],
    ["Formule", formule(c), [enPlusDe(c.nom), exceptionsDe(c.nom), c.essaiFin ? `essai jusqu'au ${dateFr(c.essaiFin)}` : montantDe(c) || `client depuis le ${dateFr(c.creeLe)}`].filter(Boolean).join(" · ")],
    ["Lectures IA", lim === null ? "—" : lim === 0 ? "coupées" : `${u} / ${lim}`, "ce mois-ci"],
    ["Claude", c.mcp ? "compris" : "pas compris", c.mcp ? (c.mcpCle === false ? "connexion par compte seulement" : "compte ou clé secrète") : "réglable dans Modules"],
    ["Disponibilité", SANTE ? pct(SANTE.disponibilite?.[`client:${c.nom}`] ?? 100) : "—", "sur 30 jours"],
    ["Comptes actifs", SANTE?.clients?.[c.nom]?.usage ? e(SANTE.clients[c.nom].usage.comptes) : "—", SANTE?.clients?.[c.nom]?.usage ? `dernière visite ${depuisFr(SANTE.clients[c.nom].usage.derniereActivite)}` : ""],
  ];
  // Les demandes de support ont leur propre liste juste en dessous.
  const aFaire = AFAIRE.map((x, i) => [x, i]).filter(([x]) => x.client === c.nom && x.icone !== "chat");
  const tickets = (SUPPORT ?? []).filter((t) => t.client === c.nom && t.statut !== "ferme");
  const journal = JOURNAL.map((l, i) => [l, i]).filter(([l]) => l.client === c.nom).slice(0, 8);
  const [cnAide, cnTexte] = aideB("f-a-canal", AIDE_CANAL);
  const [zsAide, zsTexte] = aideB("f-a-zs", "Rien ne part sans confirmation. <b>Lecture seule</b> : il ouvre son site, lit et exporte ses données, mais ne modifie plus rien ; pour un client qui ne paie plus. Un essai qui finit y passe tout seul. <b>Pause</b> : son site affiche « en pause », rien n'est effacé, « Réactiver » le remet en ligne. <b>Supprimer</b> : son site s'arrête et ses données partent dans une archive, visible dans Clients → Clients supprimés, où tu peux le faire revenir ; il faut taper son nom pour confirmer.");
  z.innerHTML = `<div class="kv">${tuiles.map(([l, v, s]) => `<div><span class="lbl-mono">${e(l)}</span><b>${v}</b><small>${e(s)}</small></div>`).join("")}</div>
    ${aFaire.length ? `<h2>À regarder</h2><div class="afaire">${aFaire.map(([x, i]) => ligneAFaire(x, i)).join("")}</div>` : ""}
    ${tickets.length ? `<h2>Demandes de support</h2><div class="demandes">${tickets.map((t) => `<article class="demande"><div><span class="etiquette ${(STATUTS[t.statut] ?? [, "acc"])[1]}">${e((STATUTS[t.statut] ?? [t.statut])[0])}</span> ${e(t.email)}<small>${e(heureFr(t.maj))}</small><p>${e(t.messages.at(-1).texte.slice(0, 200))}</p></div><div class="actions"><button class="btn petit principal" type="button" data-ticket-ouvrir="${e(t.id)}">Ouvrir</button></div></article>`).join("")}</div>` : ""}
    <h2>Dernières actions</h2><div class="boite"><div class="evts">${evts(journal)}</div></div>
    <h2>Essai</h2>${blocEssai(c)}
    <h2>Version de l'appli ${cnAide}</h2>${cnTexte}
    <div class="ligne-zs"><div><b>${e(nomCanal(c.canal))}</b><small>${c.canal === "beta-instance" ? "Reçoit la bêta : les nouveautés pas encore données aux autres clients." : c.canal === "instance" ? "La version de tous les clients." : "Ancienne version : passe-le en standard ou en bêta."}</small></div>
      <div class="actions">${c.canal !== "beta-instance" ? `<button class="btn" type="button" data-fiche-act="canal" data-canal="beta-instance">Passer en bêta</button>` : ""}${c.canal !== "instance" ? `<button class="btn" type="button" data-fiche-act="canal" data-canal="instance">${c.canal === "beta-instance" ? "Repasser en standard" : "Passer en standard"}</button>` : ""}</div></div>
    <section class="zone-sensible"><h2 class="sec-t">Zone sensible ${zsAide}</h2>${zsTexte}
      ${c.demo || c.lecture?.raison === "essai" ? "" : `<div class="ligne-zs"><div><b>${c.lecture ? "Rendre la modification" : "Passer en lecture seule"}</b><small>${c.lecture ? `En lecture seule depuis le ${e(dateFr(c.lecture.depuis))}.` : saitLecture(c) ? "Il consulte et exporte, sans rien modifier." : "Sa version ne le permet pas encore : mets-le à jour d'abord."}</small></div>
        <button class="btn" type="button" data-fiche-act="lecture"${c.lecture || saitLecture(c) ? "" : " disabled"}>${c.lecture ? "Rendre la modification" : "Lecture seule"}</button></div>`}
      <div class="ligne-zs"><div><b>${c.suspendu ? "Réactiver" : "Mettre en pause"}</b><small>${c.suspendu ? "Remet son site en ligne en une minute." : "Son site affiche « en pause ». Rien n'est effacé."}</small></div>
        <button class="btn" type="button" data-fiche-act="${c.suspendu ? "reactiver" : "suspendre"}">${c.suspendu ? "Réactiver" : "Mettre en pause"}</button></div>
      <div class="ligne-zs"><div><b>Supprimer ce client</b><small>Arrête son site, archive ses données et retire ses accès.</small></div>
        <button class="btn danger" type="button" data-fiche-act="supprimer">${ic("trash", "s16")}Supprimer…</button></div>
    </section>`;
  z.querySelectorAll("[data-ticket-ouvrir]").forEach((b) => b.addEventListener("click", () => fenetreTicket(c.nom, b.dataset.ticketOuvrir)));
  brancherEssai(c);
}

// ------------------------------------------------------------ navigation (adresse après #)
const TITRES = { accueil: "Accueil", clients: "Clients", client: "Client", supprimes: "Clients supprimés", support: "Support", notifications: "Notifications", maintenance: "Maintenance et messages", formules: "Formules", vitrine: "Site vitrine", vente: "Tarifs et textes légaux", ia: "Factures par IA", claude: "Claude", sante: "Santé de la machine", journal: "Journal" };
let CHARGE = false;
let pageAvant = "";
function rendre(auto = false) {
  const [p0, nom, onglet] = decodeURIComponent(location.hash.slice(1)).split("/");
  const page = Object.hasOwn(TITRES, p0) ? p0 : "accueil";
  document.querySelectorAll(".page").forEach((s) => s.classList.toggle("on", s.dataset.page === page));
  const actif = page === "client" || page === "supprimes" ? "clients" : page;
  document.querySelectorAll("[data-nav]").forEach((a) => {
    const on = a.dataset.nav === actif || (a.dataset.nav === "plus" && !["accueil", "clients", "support"].includes(actif));
    a.classList.toggle("on", on);
    if (a.tagName === "A") a.toggleAttribute("aria-current", on);
  });
  document.title = `${page === "client" && nom ? nom : TITRES[page]} · Panel RecipeLog`;
  if (CHARGE) {
    afficherAccueil();
    afficherBadges();
  }
  if (page === "client") ficheClient(nom ?? "", onglet ?? "resume", auto);
  const cle = `${page}/${nom ?? ""}/${onglet ?? ""}`;
  if (cle !== pageAvant && !auto) window.scrollTo(0, 0);
  pageAvant = cle;
}
window.addEventListener("hashchange", () => rendre());

// ------------------------------------------------------------ « Plus » (téléphone) et apparence
$("#bouton-plus").addEventListener("click", () => {
  const n = (VITRINE?.demandes ?? []).filter((d) => !d.traitee).length;
  ouvrir(
    "Plus",
    `<div class="plus-tuiles">
      <a href="#notifications">${ic("bell", "s22")}Notifications${NOTIFS?.nonLues ? `<span class="n">${NOTIFS.nonLues}</span>` : ""}</a>
      <a href="#maintenance">${ic("wrench", "s22")}Maintenance et messages</a>
      <a href="#formules">${ic("layers", "s22")}Formules</a>
      <a href="#vitrine">${ic("compass", "s22")}Site vitrine${n ? `<span class="n">${n}</span>` : ""}</a>
      <a href="#vente">${ic("ticket", "s22")}Tarifs et textes légaux</a>
      <a href="#ia">${ic("sparkle", "s22")}Factures par IA</a>
      <a href="#claude">${ic("plug", "s22")}Claude</a>
      <a href="#sante">${ic("signal", "s22")}Santé de la machine</a>
      <a href="#journal">${ic("list", "s22")}Journal</a>
      <a href="https://status.${e(DOMAINE)}" target="_blank" rel="noopener">${ic("external", "s22")}Page de statut</a>
      <button type="button" data-apparence>${ic("palette", "s22")}Apparence</button>
      <a href="/auth/deconnexion">${ic("logout", "s22")}Se déconnecter</a>
    </div>`,
  );
  // Choisir une page ferme la feuille (c'est la seule exception à « la croix seulement » : on part ailleurs).
  $("#fenetre-corps").querySelectorAll("a[href^='#']").forEach((a) => a.addEventListener("click", () => $("#croix").click()));
});

const ACCENTS = [["lavande", "Lavande"], ["or", "Or"], ["ambre", "Ambre"], ["corail", "Corail"], ["menthe", "Menthe"]];
function lirePrefs() {
  try {
    return JSON.parse(localStorage.getItem("encre-apparence") || "{}");
  } catch {
    return {};
  }
}
function appliquerPrefs(p) {
  const h = document.documentElement;
  if (p.accent) h.dataset.accent = p.accent;
  else delete h.dataset.accent;
  if (p.theme === "sombre") h.dataset.theme = "dark";
  else if (p.theme === "clair") h.dataset.theme = "light";
  else delete h.dataset.theme;
  try {
    localStorage.setItem("encre-apparence", JSON.stringify(p));
  } catch {
    /* navigation privée : le choix vaut pour cette visite */
  }
}
function fenetreApparence() {
  const dessiner = () => {
    const q = lirePrefs();
    $("#fenetre-corps").innerHTML = `<p class="sub">Gardé sur cet appareil seulement.</p>
      <div class="champ"><label>Thème</label><div class="seg" role="group" aria-label="Thème">${[["auto", "Automatique"], ["clair", "Clair"], ["sombre", "Sombre"]].map(([k, t]) => `<button type="button" data-theme-choix="${k}" class="${(q.theme ?? "auto") === k ? "on" : ""}" aria-pressed="${(q.theme ?? "auto") === k}">${t}</button>`).join("")}</div></div>
      <div class="champ"><label>Couleur d'accent</label><div class="pastilles">${ACCENTS.map(([k, t]) => `<button type="button" class="past${(q.accent ?? "lavande") === k ? " on" : ""}" data-v="${k}" aria-pressed="${(q.accent ?? "lavande") === k}"><i></i>${t}</button>`).join("")}</div></div>`;
  };
  ouvrir("Apparence", "");
  dessiner();
  $("#fenetre-corps").onclick = (ev) => {
    const t = ev.target.closest("[data-theme-choix]");
    const a = ev.target.closest(".past");
    if (!t && !a) return;
    const q = { ...lirePrefs() };
    if (t) q.theme = t.dataset.themeChoix === "auto" ? undefined : t.dataset.themeChoix;
    if (a) q.accent = a.dataset.v === "lavande" ? undefined : a.dataset.v;
    appliquerPrefs(q);
    dessiner();
  };
}
document.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-apparence]")) fenetreApparence();
});

const NOMS_ACTIONS = {
  "claude-connecte": "a connecté Claude au",
  "claude-deconnecte": "a déconnecté Claude du",
  "plateforme-maj": "a lancé la mise à jour de la",
  "nouveautes-alerte": "a changé les messages « nouvelle version » de la",
  creer: "a créé",
  "mettre-a-jour": "a mis à jour",
  canal: "a changé la version de",
  redemarrer: "a redémarré",
  suspendre: "a mis en pause",
  reactiver: "a réactivé",
  quota: "a changé les places de",
  options: "a changé les options de",
  essai: "a changé l'essai de",
  inviter: "a invité dans",
  renvoyer: "a renvoyé l'invitation dans",
  retirer: "a retiré de l'équipe de",
  supprimer: "a supprimé",
  "archive-restaurer": "a fait revenir",
  "archive-effacer": "a effacé l'archive de",
  "archive-garder": "a gardé plus longtemps l'archive de",
  "archives-reglages": "a changé la durée des archives de la",
  "fin-essai": "a vu la fin de l'essai de",
  "lecture-seule": "a passé en lecture seule",
  "lecture-fin": "a rendu la modification à",
  formule: "a changé la formule",
  "formule-retiree": "a retiré la formule",
  option: "a changé l'option",
  "option-retiree": "a retiré l'option",
  sauvegarder: "a sauvegardé",
  restaurer: "a restauré",
  "tester-sauvegarde": "a testé la sauvegarde de",
  telecharger: "a téléchargé une sauvegarde de",
  "sauvegardes-nuit": "a sauvegardé (nuit)",
  "sauvegardes-controle": "a vérifié les sauvegardes :",
  "alerte-essai": "a essayé les alertes",
  annulation: "a prévenu de l'annulation :",
  "test-sauvegardes": "a testé les sauvegardes (semaine)",
  "demo-figer": "a figé la démo",
  "demo-remettre": "a remis à zéro",
  "vitrine-maj": "a mis à jour la",
  "vitrine-bandeau": "a changé le bandeau de la",
  panne: "a vu une panne :",
  retour: "a vu le retour de",
  "support-repondre": "a répondu à une demande de",
  "support-fermer": "a fermé une demande de",
  "support-rouvrir": "a rouvert une demande de",
  "maintenance-prevue": "a programmé une maintenance :",
  "maintenance-finie": "a terminé la maintenance :",
  "maintenance-annulee": "a annulé la maintenance :",
  droits: "a changé la fiche de droits de",
  "ia-defauts": "a changé les nombres par défaut (factures et IA) pour",
  // Actions d'avant les fiches de droits, encore dans le journal.
  "ia-quota": "a changé les lectures par IA de",
  "ia-factures": "a changé les factures en photo de",
  modules: "a changé les modules de",
  "ia-cle": "a changé l'IA de la",
  "ia-cle-retiree": "a retiré la clé d'IA de la",
  vente: "a changé les tarifs et textes légaux de la",
  preavis: "a envoyé le préavis de maintenance :",
  bandeau: "a mis un bandeau :",
  message: "a écrit à",
};
let JOURNAL = [];
const resumeDroitsJournal = (d) => {
  const t = [d.suit ? `suit ${d.suit}` : "", d.offre ? `formule : ${d.offre}` : "", d.ajoutes ? `+ ${d.ajoutes}` : "", d.retires ? `− ${d.retires}` : "", d.limites ?? "", d.options ? `options : ${d.options}` : "", d.prix ? `prix : ${d.prix}` : ""].filter(Boolean).join(" ; ");
  return t ? ` (${e(t)})` : "";
};
function afficherJournal() {
  if (!JOURNAL.length) {
    $("#journal").innerHTML = `<div class="ligne"><span>Aucune action pour l'instant.</span></div>`;
    return;
  }
  $("#journal").innerHTML = JOURNAL.slice(0, 40)
    .map((l, i) => {
      const d = l.details ?? {};
      const plus = l.action === "droits" ? resumeDroitsJournal(d) : d.ia !== undefined ? ` (${e(d.ia)}${d.fin ? `, clé …${e(d.fin)}` : ""})` : d.fin !== undefined ? ` (…${e(d.fin)})` : d.texte !== undefined ? ` (${d.texte ? `« ${e(d.texte)} »` : "retiré"})` : d.sauvegarde ? ` (${e(dateSauv(d.sauvegarde).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))})` : d.email ? ` (${e(d.email)})` : d.max !== undefined ? ` (${d.max || "pas de plafond"})` : d.jours !== undefined ? ` (${d.jours ? `${d.jours} j` : "fin"}${d.formule ? `, formule ${e(d.formule)}` : ""})` : d.formule ? ` (formule ${e(d.formule)})` : d.mcp !== undefined || d.mcpCle !== undefined ? ` (${[d.mcp !== undefined ? `MCP ${d.mcp ? "permis" : "coupé"}` : "", d.mcpCle !== undefined ? `clé secrète ${d.mcpCle ? "permise" : "coupée"}` : ""].filter(Boolean).join(", ")})` : "";
      return `<div class="ligne"><time>${heureFr(l.date)}</time><span class="qui">${e(l.qui)}</span>
        <span>${e(NOMS_ACTIONS[l.action] ?? l.action)} <b>${e(l.client)}</b>${plus} ${l.ok ? "" : `<span class="etiquette ko">échec</span>`}</span>
        <button type="button" data-journal="${i}">Détails</button></div>`;
    })
    .join("");
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-journal]");
  if (!b) return;
  const l = JOURNAL[Number(b.dataset.journal)];
  ouvrir(`Détails : ${l.client}`, `<p class="sub">${e(heureFr(l.date))} · ${e(l.qui)}</p><pre class="sortie">${e(l.sortie || "(rien à afficher)")}</pre>`);
});

// ------------------------------------------------------------ Claude (MCP)
async function afficherClaude() {
  const zone = $("#claude");
  const r = await api("GET", "/mcp-panel").catch(() => ({}));
  const adresse = `${location.origin}/mcp`;
  const connexions = Array.isArray(r.connexions) ? r.connexions : null;
  zone.innerHTML = `<div class="boite">
      <div class="tete-boite"><h3>Brancher Claude</h3></div>
      <ol class="etapes-claude">
        <li>Sur claude.ai : <b>Paramètres → Connecteurs → Ajouter un connecteur personnalisé</b>.</li>
        <li>Nom : <b>Panel RecipeLog</b>. Adresse : <code id="claude-adresse">${e(adresse)}</code> <button class="btn" type="button" id="claude-copier">${ic("copy", "s18")}Copier</button></li>
        <li>Laisse « Client ID » et « Secret » vides, puis <b>Se connecter</b> : tu passes par ta connexion habituelle du panel, puis tu cliques <b>Autoriser</b>.</li>
      </ol>
      <p class="sub">Si tu as fermé le panel avec Cloudflare Access, ouvre d'abord ces adresses à Claude : voir A-FAIRE.md, étape « Claude sur le panel ».</p>
    </div>
    <div class="boite">
      <div class="tete-boite"><h3>Connexions</h3></div>
      ${
        connexions === null
          ? `<p class="erreur">${e(r.message ?? "Le moteur ne répond pas.")}</p>`
          : connexions.length
            ? `<div class="evts">${connexions.map((c) => `<div class="evt"><time>${heureFr(c.date)}</time><span>${e(c.nom)} · <!--email_off-->${e(c.email)}<!--/email_off--></span><span></span></div>`).join("")}</div>`
            : `<p class="sub">Claude n'est pas encore connecté.</p>`
      }
      <p class="sub">Un jeton d'accès dure une heure, Claude le renouvelle seul pendant 30 jours ; ensuite il te redemande de te connecter.</p>
      <div><button class="btn" type="button" id="claude-couper">${ic("logout", "s18")}Déconnecter Claude</button></div>
    </div>`;
  $("#claude-copier").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(adresse);
      $("#claude-copier").lastChild.textContent = "Copié";
    } catch {
      getSelection().selectAllChildren($("#claude-adresse"));
    }
  });
  $("#claude-couper").addEventListener("click", () => {
    ouvrir(
      "Déconnecter Claude ?",
      `<p class="sub">Tous les accès déjà donnés à Claude sur ce panel cessent tout de suite (claude.ai, appli, Claude Code). Pour le rebrancher, il suffira de refaire « Se connecter » dans ses connecteurs.</p>
      <div class="pied"><button class="btn principal" id="ok-claude-couper" type="button">Déconnecter</button></div>`,
    );
    $("#ok-claude-couper").addEventListener("click", () =>
      executer("Déconnexion de Claude", async () => {
        const x = await api("POST", "/mcp-panel/deconnecter");
        afficherClaude();
        return x.generation ? { ok: true, sortie: "Claude est déconnecté du panel." } : { ok: false, sortie: x.message ?? "Échec." };
      }),
    );
  });
}

async function charger(options = {}) {
  const [c, j, v, sa, su, an, ia, ve, pf, nv, nt, ar, dr] = await Promise.all([api("GET", "/clients"), api("GET", "/journal"), api("GET", "/vitrine"), api("GET", "/mesures"), api("GET", "/support"), api("GET", "/annonces"), api("GET", "/ia"), api("GET", "/vente"), api("GET", "/plateforme"), api("GET", "/nouveautes"), api("GET", "/notifications"), api("GET", "/archives"), api("GET", "/droits")]);
  ARCHIVES = ar.archives ? ar : null;
  afficherSupprimes();
  IA = ia.usage ? ia : null;
  DROITS = dr.fiches ? dr : null;
  VENTE = ve.offres ? ve : null;
  PLATEFORME = "maj" in pf ? pf : null;
  MAJ = nv.canaux ? nv : null;
  NOTIFS = nt.liste ? nt : null;
  afficherNotifications();
  VITRINE = v.demandes ? v : null;
  afficherVitrine();
  SANTE = sa.machine ? sa : null;
  SUPPORT = su.demandes ?? null;
  afficherSupport();
  ANNONCES = an.maintenances ? an : null;
  if (c.canal) CANAL = c.canal;
  if (c.clients) CLIENTS = c.clients.sort((a, b) => a.nom.localeCompare(b.nom));
  else $("#clients").innerHTML = `<div class="vide">Liste indisponible : ${e(c.message ?? "le moteur ne répond pas")}</div>`;
  JOURNAL = j.journal ?? [];
  if (c.clients) afficher();
  afficherAnnonces();
  afficherIA();
  afficherFormules();
  afficherVente();
  afficherSante();
  afficherJournal();
  afficherClaude();
  CHARGE = true;
  rendre(Boolean(options.auto));
}
$("#recherche").addEventListener("input", afficher);

// ------------------------------------------------------------ nouveau client
$("#nouveau").addEventListener("click", () => fenetreNouveau());
const DEPARTS = [
  ["vide", "Rien : un site vide"],
  ["rangement", "Des dossiers et des catégories de pâtisserie"],
  ["exemples", "Pareil, avec quelques recettes d'exemple"],
];
// pre : valeurs proposées (demande reçue par la vitrine) ; apres : appelé si la création réussit.
function fenetreNouveau(pre = {}, apres = null) {
  if (!VENTE || !DROITS) return ouvrir("Nouveau client", `<p class="erreur">Les formules sont illisibles (le moteur ne répond pas). Réessaie dans une minute.</p>`);
  ouvrir(
    "Nouveau client",
    `<p class="sub">Crée son RecipeLog, sa base, son accès dans Authentik, puis envoie l'invitation au responsable.</p>
    <form id="f-nouveau" novalidate>
      <div class="champ"><label for="n-nom">Nom ${aide("a-nom", `Devient l'adresse du site : <b>nom.${e(DOMAINE)}</b>. Minuscules, chiffres et tirets, 2 à 32 caractères. Ne peut plus être changé ensuite.`)}
        <div class="suffixe"><input id="n-nom" type="text" required pattern="[a-z0-9][a-z0-9-]{0,30}[a-z0-9]" autocapitalize="none" spellcheck="false" placeholder="patisserie-martin" value="${e(pre.nom ?? "")}"><span>.${e(DOMAINE)}</span></div></div>
      <div class="champ"><label for="n-resp">Email du responsable ${aide("a-resp", "Il reçoit l'email « Choisis ton mot de passe » et devient administrateur de son RecipeLog à sa première connexion. Il invite ensuite lui-même son équipe. Laisser vide : tu inviteras plus tard (bouton Équipe).")}
        <input id="n-resp" type="email" autocapitalize="none" placeholder="chef@patisserie.fr" value="${e(pre.responsable ?? "")}"></div>
      <div class="champ"><label for="n-essai">Essai gratuit ${aide("a-essai", "Nombre de jours d'essai. À la fin, son site passe tout seul en lecture seule : il consulte et exporte, sans rien modifier, jusqu'à ce que tu lui donnes une formule. 0 = pas d'essai.")}
        <div class="suffixe"><input id="n-essai" type="number" min="0" max="3650" value="${e(pre.essai ?? 0)}"><span>jours</span></div></div>
      <div class="champ"><label for="n-formule">Formule ${aide("a-formule", "Ce que son RecipeLog comprend : modules, comptes, lectures par IA, Claude. Tu composes les formules dans la page <b>Formules</b>. Pour un essai, c'est la formule marquée « pour les essais » qui est proposée. Après la création, tu peux lui ajouter ou lui retirer un module dans sa fiche, onglet Modules.")}
        <select id="n-formule">${optionsFormules()}</select><p class="sub sous-champ" id="n-comprend"></p></div>
      <div class="champ"><label for="n-comptes">Nombre de comptes ${aide("a-max", "Combien de personnes de son équipe peuvent se connecter (le responsable compte). Laisse vide pour prendre le nombre de sa formule. Toi, tu ne comptes jamais.")}
        <input id="n-comptes" type="number" min="1" max="10000"></div>
      <div class="champ" id="n-depart-champ"><label for="n-depart">Pack de départ ${aide("a-depart", "Ce que contient son RecipeLog à la première ouverture. Les dossiers et catégories de pâtisserie se renomment et se suppriment. Les recettes d'exemple sont marquées « exemple », et un bouton sur son accueil les efface d'un coup.")}
        <select id="n-depart">${DEPARTS.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div>
      <div class="champ"><label for="n-canal">Version ${aide("a-canal", AIDE_CANAL)}
        <select id="n-canal">${["instance", "beta-instance"].map((v) => `<option value="${v}"${v === CANAL ? " selected" : ""}>${nomCanal(v)}${v === CANAL ? " (conseillé)" : ""}</option>`).join("")}</select></div>
      <p class="erreur" id="n-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Créer le client</button></div>
    </form>`,
  );
  // La formule et le pack suivent l'essai, tant qu'on n'a pas choisi soi-même.
  const choisi = { formule: false, depart: false };
  const essai = () => Number($("#n-essai").value || 0);
  const proposer = () => {
    if (!choisi.formule) $("#n-formule").value = (essai() && VENTE.essaiFormule) || (VENTE.offres.find((o) => o.visible) ?? VENTE.offres[0])?.id || "";
    if (!choisi.depart) $("#n-depart").value = essai() ? "exemples" : "rangement";
    const o = formuleDe($("#n-formule").value) ?? { modules: DROITS.fiches.modules.map((m) => m.cle), limites: {} };
    $("#n-comprend").textContent = `Comprend : ${comprend(o)}.`;
    $("#n-comptes").placeholder = o.limites.comptes ? `${o.limites.comptes}, comme sa formule` : "illimité, comme sa formule";
    $("#n-depart-champ").hidden = !o.modules.includes("recettes");
  };
  $("#n-essai").addEventListener("input", proposer);
  for (const k of ["formule", "depart"])
    $(`#n-${k}`).addEventListener("change", () => {
      choisi[k] = true;
      proposer();
    });
  proposer();
  $("#f-nouveau").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const corps = {
      nom: $("#n-nom").value.trim().toLowerCase(),
      responsable: $("#n-resp").value.trim(),
      essai: essai(),
      formule: $("#n-formule").value || null,
      comptes: $("#n-comptes").value.trim() === "" ? null : Number($("#n-comptes").value),
      depart: $("#n-depart-champ").hidden ? "vide" : $("#n-depart").value,
      canal: $("#n-canal").value,
    };
    if (!/^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/.test(corps.nom)) return ($("#n-erreur").textContent = "Nom : 2 à 32 caractères, minuscules, chiffres et tirets.");
    if (CLIENTS.some((c) => c.nom === corps.nom)) return ($("#n-erreur").textContent = "Ce client existe déjà.");
    if (corps.responsable && !/^\S+@\S+\.\S+$/.test(corps.responsable)) return ($("#n-erreur").textContent = "Adresse du responsable invalide.");
    if (corps.comptes !== null && !(Number.isInteger(corps.comptes) && corps.comptes > 0)) return ($("#n-erreur").textContent = "Nombre de comptes : 1 ou plus, ou vide pour suivre sa formule.");
    const r = await executerConsole(`Création de ${corps.nom}`, "creer", { attente: "La création n'a pas encore démarré", cours: `Création de ${corps.nom}`, ok: `${corps.nom} est prêt`, ko: `La création de ${corps.nom} a échoué` }, () => api("POST", "/clients", corps));
    if (r.ok && apres) await apres();
  });
}

$("#tout-maj").addEventListener("click", () => {
  ouvrir(
    "Mettre à jour tous les clients ?",
    `<p class="sub">Chaque client est mis à jour l'un après l'autre : sauvegarde, nouvelle version, redémarrage (son site est coupé environ une minute). Compte 2 à 3 minutes par client.</p>
    <p class="texte-aide visible">Si la nouvelle version ne démarre pas chez un client, il est remis tout seul sur sa version et sa base d'avant, et la mise à jour s'arrête là : les clients suivants gardent leur version. Les clients en pause prendront la nouvelle version à leur réactivation.</p>
    <div class="pied"><button class="btn principal" id="ok-tout-maj" type="button">Tout mettre à jour</button></div>`,
  );
  $("#ok-tout-maj").addEventListener("click", majTous);
});

// ------------------------------------------------------------ actions d'un client
// Elles partent de sa fiche (#client/<nom>) ou de l'accueil.
function action(c, act, canal) {
  if (act === "mettre-a-jour") fenetreMajClient(c);
  if (act === "reactiver") {
    if (c.essaiFini) fenetreEssai(c);
    else executer(`Réactivation de ${c.nom}`, () => api("POST", `/clients/${c.nom}/reactiver`));
  }
  if (act === "suspendre") fenetrePause(c);
  if (act === "lecture") fenetreLecture(c);
  if (act === "supprimer") fenetreSuppression(c);
  if (act === "canal") fenetreCanal(c, canal);
  if (act === "sauvegarder") executer(`Sauvegarde de ${c.nom}`, () => api("POST", `/clients/${c.nom}/sauvegarder`));
}

// Changer la version (canal) d'un client : sauvegarde, nouvelle version, retour arrière si ça rate.
function fenetreCanal(c, canal) {
  if (!NOMS_CANAUX[canal]) return;
  ouvrir(
    canal === "beta-instance" ? `Passer ${c.nom} en bêta ?` : `Passer ${c.nom} en standard ?`,
    `<p class="sub">${canal === "beta-instance" ? `${e(c.nom)} recevra la bêta : les nouveautés en cours, avant les autres clients.` : `${e(c.nom)} reprend la version standard, celle de tous les clients.`}</p>
    <p class="texte-aide visible">Son site est sauvegardé, puis redémarre sur cette version (environ une minute). Si elle ne démarre pas, il revient tout seul sur sa version d'avant.</p>
    <div class="pied"><button class="btn principal" id="ok-canal" type="button">${canal === "beta-instance" ? "Passer en bêta" : "Passer en standard"}</button></div>`,
  );
  $("#ok-canal").addEventListener("click", () =>
    executerConsole(`${c.nom} passe en ${nomCanal(canal).toLowerCase()}`, "maj", { attente: "Le changement n'a pas encore démarré", cours: `${c.nom} passe en ${nomCanal(canal).toLowerCase()}`, ok: `${c.nom} est en ${nomCanal(canal).toLowerCase()}`, ko: `${c.nom} n'a pas pu changer de version` }, () => api("POST", `/clients/${c.nom}/canal`, { canal })),
  );
}

// Les mises à jour suivies dans la console.
const majClient = (c) =>
  executerConsole(`Mise à jour de ${c.nom}`, "maj", { attente: "La mise à jour n'a pas encore démarré", cours: `Mise à jour de ${c.nom}`, ok: `${c.nom} est à jour`, ko: `La mise à jour de ${c.nom} a échoué` }, () => api("POST", `/clients/${c.nom}/mettre-a-jour`));
const majTous = () =>
  executerConsole("Mise à jour de tous les clients", "maj", { attente: "La mise à jour n'a pas encore démarré", cours: "Mise à jour", ok: "Tous les clients sont à jour", ko: "La mise à jour s'est arrêtée" }, () => api("POST", "/tous/mettre-a-jour"), true);
const majVitrine = () =>
  executerConsole("Mise à jour de la vitrine", "vitrine", { attente: "La mise à jour n'a pas encore démarré", cours: "Mise à jour de la vitrine", ok: "La vitrine est à jour", ko: "La mise à jour de la vitrine a échoué" }, () => api("POST", "/vitrine/maj"));

// « Mettre à jour » sur la fiche d'un client : ce qui va changer, puis confirmation
// (comme pour la plateforme et la vitrine).
function fenetreMajClient(c) {
  const k = MAJ?.canaux?.[c.canal];
  const x = k?.clients?.find((y) => y.nom === c.nom);
  const texte =
    x?.enRetard > 0
      ? listeChangements(x.changements ?? [], x.enRetard)
      : x?.enRetard === 0
        ? `<p class="sub">${e(c.nom)} a déjà la dernière version de son canal (${e(nomCanal(c.canal))}). Tu peux quand même relancer (pour le réparer, par exemple).</p>`
        : `<p class="sub">Impossible de dire ce qui a changé (GitHub pas encore interrogé, ou version installée inconnue). La mise à jour prendra quand même la dernière version ${e(nomCanal(c.canal).toLowerCase())}.</p>`;
  ouvrir(
    `Mettre à jour ${c.nom} ?`,
    `<p class="sub">Version installée : <b>${e(c.version ?? "inconnue")}</b> · canal ${e(nomCanal(c.canal))}</p>
    ${texte}
    <p class="texte-aide visible">Son site est sauvegardé, puis redémarre avec la nouvelle version (coupé environ une minute). Si elle ne démarre pas, il revient tout seul sur sa version et sa base d'avant.</p>
    <div class="pied"><button class="btn principal" id="ok-maj-client" type="button">Mettre à jour ${e(c.nom)}</button></div>`,
  );
  $("#ok-maj-client").onclick = () => majClient(c);
}

const ETIQUETTES = { auto: "Nuit", manuelle: "À la main", "avant-restauration": "Avant restauration", retour: "Retour du client" };
async function ongletSauvegardes(c, z) {
  const moi = vue();
  z.innerHTML = `<p class="attente"><span class="rond"></span>Chargement…</p>`;
  const r = await api("GET", `/clients/${c.nom}/sauvegardes`);
  if (moi !== jetonVue) return;
  if (!r.sauvegardes) {
    z.innerHTML = `<p class="erreur">${e(r.message ?? "Sauvegardes indisponibles.")}</p>`;
    return;
  }
  const t = r.test;
  const test = t
    ? `<p class="${t.ok ? "sub" : "erreur"}">Dernier test de restauration, le ${e(heureFr(t.date))} : ${t.ok ? `<span class="etiquette ok">réussi</span> (${e(t.recettes)} recettes relues)` : `<span class="etiquette ko">raté</span> : ${e(t.raison)}`}</p>`
    : `<p class="sub">Pas encore de test de restauration (il se fait tout seul chaque dimanche matin).</p>`;
  const lignes = r.sauvegardes.length
    ? r.sauvegardes
        .map(
          (s) => `<div class="membre" data-id="${e(s.id)}"><div><b>${e(heureFr(dateSauv(s.id).toISOString()))}</b><small>${e(ETIQUETTES[s.etiquette] ?? s.etiquette)} · base ${e(taille(s.base))} · fichiers ${e(taille(s.fichiers))}${s.version ? ` · ${e(s.version)}` : ""}</small></div>
          <a class="btn petit" href="/telecharger/${e(c.nom)}/${e(s.id)}" download>Télécharger</a><button class="btn petit danger" type="button" data-s="restaurer">Restaurer</button></div>`,
        )
        .join("")
    : `<p class="sub">Aucune sauvegarde pour l'instant. La première se fera cette nuit, ou maintenant avec le bouton ci-dessous.</p>`;
  z.innerHTML = `<p class="sub">Chaque nuit vers 3 h, la base, les photos et les factures de ${e(c.nom)} sont sauvegardées sur la machine. On garde les 7 derniers jours, puis une par semaine pendant 4 semaines et une par mois pendant 6 mois. ${aide("sv-a", "Ces sauvegardes sont sur le disque de la VM. La copie hors de la machine, c'est ta sauvegarde Proxmox Backup Server vers OVH : elle emporte toute la VM, sauvegardes comprises.")}</p>
    ${test}
    <div class="barre serree"><button class="btn principal" type="button" id="sv-maintenant">Sauvegarder maintenant</button><button class="btn" type="button" id="sv-tester">Tester la dernière</button>
    <button class="aide" type="button" data-aide="sv-a2" aria-label="Aide">?</button></div>
    <p class="texte-aide" id="sv-a2"><b>Tester</b> recharge la dernière sauvegarde dans une base à part, compte ses recettes et vérifie les fichiers, sans toucher au site du client. <b>Télécharger</b> donne une archive avec la base et les fichiers, sans aucun mot de passe : à garder ou à remettre au client.</p>
    <div class="membres">${lignes}</div>`;
  $("#sv-maintenant").addEventListener("click", () => executer(`Sauvegarde de ${c.nom}`, () => api("POST", `/clients/${c.nom}/sauvegarder`)));
  $("#sv-tester").addEventListener("click", () => executer(`Test de la sauvegarde de ${c.nom}`, () => api("POST", `/clients/${c.nom}/tester-sauvegarde`)));
  z.querySelectorAll("[data-s=restaurer]").forEach((b) =>
    b.addEventListener("click", () => fenetreRestaurer(c, b.closest("[data-id]").dataset.id)),
  );
}

function fenetreRestaurer(c, id) {
  const quand = heureFr(dateSauv(id).toISOString());
  ouvrir(
    `Restaurer ${c.nom} ?`,
    `<p class="sub">Les recettes, comptes, photos et factures de ${e(c.nom)} reviennent à leur état du <b>${e(quand)}</b>. Tout ce qui a été fait depuis disparaît du site. Le site est coupé environ une minute.</p>
    <p class="texte-aide visible">Juste avant, l'état actuel est sauvegardé (étiquette « Avant restauration ») : tu peux revenir en arrière avec cette sauvegarde-là.</p>
    <div class="champ"><label for="rs-nom">Tape <b>${e(c.nom)}</b> pour confirmer</label><input id="rs-nom" type="text" autocapitalize="none" spellcheck="false"></div>
    <p class="erreur" id="rs-erreur"></p>
    <div class="pied"><button class="btn danger" id="ok-restaurer" type="button">Restaurer</button></div>`,
  );
  $("#ok-restaurer").addEventListener("click", () => {
    if ($("#rs-nom").value.trim() !== c.nom) return ($("#rs-erreur").textContent = "Le nom ne correspond pas.");
    executer(`Restauration de ${c.nom}`, () => api("POST", `/clients/${c.nom}/restaurer`, { sauvegarde: id, confirmation: c.nom }));
  });
}

// L'essai d'un client : le démarrer, le prolonger, ou en faire un vrai client avec sa formule.
function fenetreEssai(c) {
  const fini = c.essaiFin && c.essaiFini;
  const actuelle = DROITS?.clients[c.nom]?.formule;
  const suite = actuelle && actuelle !== VENTE?.essaiFormule ? actuelle : (VENTE?.offres.find((o) => o.visible)?.id ?? "");
  ouvrir(
    `Essai de ${c.nom}`,
    `<p class="sub">${fini ? `Son essai est terminé depuis le ${e(dateFr(c.essaiFin))} : son site est ${c.suspendu ? "en pause" : "en lecture seule"}. Choisis la suite.` : c.essaiFin ? `En essai jusqu'au ${e(dateFr(c.essaiFin))}.` : "Ce client n'est pas en essai."}</p>
    ${c.essaiFin ? `<div class="champ"><label for="es-formule">En faire un client, avec sa formule ${aide("es-a2", "Ce n'est plus un essai : il reçoit exactement ce que comprend cette formule, et peut de nouveau tout modifier. Pour lui ajouter ou retirer un module, passe ensuite par l'onglet Modules.")}
      <select id="es-formule">${optionsFormules(suite, false)}</select></div>
    <div class="pied pied-gauche"><button class="btn principal" id="es-client" type="button">En faire un client</button></div>` : ""}
    <div class="champ"><label for="es-jours">${c.essaiFin ? "Ou changer la durée de l'essai" : "Le mettre en essai"} ${aide("es-a", "L'essai dure ce nombre de jours à partir d'aujourd'hui. À la fin, son site passe tout seul en lecture seule.")}
      <div class="suffixe"><input id="es-jours" type="number" min="1" max="3650" value="${c.essaiFin && !fini ? Math.max(joursRestants(c.essaiFin), 1) : 14}"><span>jours</span></div></div>
    <div class="pied pied-gauche"><button class="btn" id="es-prolonger" type="button">${!c.essaiFin ? "Démarrer l'essai" : fini ? "Prolonger l'essai" : "Changer la durée"}</button></div>
    <p class="erreur" id="es-erreur"></p>`,
  );
  // Un client en pause se rouvre en même temps (son site redémarre).
  const envoyer = (jours, corps) => executer(`Essai de ${c.nom}`, () => (c.suspendu ? api("POST", `/clients/${c.nom}/reactiver`, { essai: jours, ...corps }) : api("POST", `/clients/${c.nom}/essai`, { jours, ...corps })));
  $("#es-prolonger").addEventListener("click", () => {
    const jours = Number($("#es-jours").value);
    if (!Number.isInteger(jours) || jours < 1 || jours > 3650) return ($("#es-erreur").textContent = "Nombre de jours invalide.");
    envoyer(jours, {});
  });
  $("#es-client")?.addEventListener("click", () => envoyer(0, { formule: $("#es-formule").value || null }));
}

/** Son site sait-il se mettre en lecture seule ? (il l'annonce avec sa version) */
const saitLecture = (c) => Boolean(DROITS?.sites[c.nom]?.sait?.includes("lecture"));
function fenetreLecture(c) {
  const rendre = Boolean(c.lecture);
  ouvrir(
    rendre ? `Rendre la modification à ${c.nom} ?` : `Passer ${c.nom} en lecture seule ?`,
    `<p class="sub">${rendre ? "Il retrouve tout de suite tout ce que comprend sa formule." : "Son site reste ouvert : il consulte ses recettes et ses achats et peut tout exporter, mais ne crée et ne modifie plus rien. Un bandeau le lui explique. Rien n'est effacé."}</p>
    <div class="pied"><button class="btn principal" id="ok-lecture" type="button">${rendre ? "Rendre la modification" : "Passer en lecture seule"}</button></div>`,
  );
  $("#ok-lecture").addEventListener("click", () => executer(`Lecture seule de ${c.nom}`, () => api("POST", `/clients/${c.nom}/lecture`, { oui: !rendre })));
}

function fenetrePause(c) {
  ouvrir(
    `Mettre ${c.nom} en pause ?`,
    `<p class="sub">Son site affiche « Ce RecipeLog est en pause ». Rien n'est effacé : recettes, comptes et fichiers restent là, et « Réactiver » le remet en ligne en une minute.</p>
    <div class="pied"><button class="btn principal" id="ok-pause" type="button">Mettre en pause</button></div>`,
  );
  $("#ok-pause").addEventListener("click", () => executer(`Pause de ${c.nom}`, () => api("POST", `/clients/${c.nom}/suspendre`)));
}

function fenetreSuppression(c) {
  ouvrir(
    `Supprimer ${c.nom} ?`,
    `<p class="sub">Le site s'arrête, sa base et ses fichiers partent dans une archive sur la machine, son accès Authentik est retiré et les comptes qui ne servent plus ailleurs sont désactivés.</p>
    <p class="texte-aide visible">L'archive reste ${ARCHIVES?.jours ?? 180} jours dans <b>Clients supprimés</b> (en bas de la page Clients). Jusque-là, tu peux faire revenir ce client. Tu seras prévenu avant qu'elle s'efface.</p>
    <div class="champ"><label for="s-nom">Tape <b>${e(c.nom)}</b> pour confirmer</label><input id="s-nom" type="text" autocapitalize="none" spellcheck="false"></div>
    <p class="erreur" id="s-erreur"></p>
    <div class="pied"><button class="btn danger" id="ok-supprimer" type="button">Supprimer</button></div>`,
  );
  $("#ok-supprimer").addEventListener("click", () => {
    if ($("#s-nom").value.trim() !== c.nom) return ($("#s-erreur").textContent = "Le nom ne correspond pas.");
    executer(`Suppression de ${c.nom}`, () => api("POST", `/clients/${c.nom}/supprimer`, { confirmation: c.nom }));
  });
}

// ------------------------------------------------------------ clients supprimés (archives.mjs)
let ARCHIVES = null; // { archives, jours, durees, preavis }
const joursAvant = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000));
const NOMS_DUREES = { 30: "30 jours", 90: "3 mois", 180: "6 mois" };

function afficherSupprimes() {
  const lien = $("#lien-supprimes");
  const n = ARCHIVES?.archives.length ?? 0;
  lien.hidden = !n;
  lien.innerHTML = `${ic("trash", "s16")}Clients supprimés (${n})`;
  const z = $("#supprimes");
  if (!ARCHIVES) {
    z.innerHTML = `<div class="vide">Indisponible (le moteur ne répond pas).</div>`;
    return;
  }
  const [dAide, dTexte] = aideB("sp-a-duree", `Combien de temps l'archive d'un client supprimé reste sur la machine. Tes conditions de vente promettent que tout est effacé 6 mois après la fin du contrat au plus tard : c'est le maximum ici. Changer la durée compte aussi pour les archives déjà là ; une archive n'est jamais effacée moins de ${ARCHIVES.preavis} jours après la notification.`);
  z.innerHTML = `<div class="barre serree"><label for="sp-duree">Garder chaque archive</label>
      <select id="sp-duree">${ARCHIVES.durees.map((d) => `<option value="${d}"${d === ARCHIVES.jours ? " selected" : ""}>${e(NOMS_DUREES[d] ?? `${d} jours`)}</option>`).join("")}</select>${dAide}<span class="sub" id="sp-dit"></span></div>${dTexte}
    ${
      n
        ? `<div class="membres">${ARCHIVES.archives
            .map((a) => {
              const j = joursAvant(a.effaceLe);
              return `<div class="membre archive"><div><b>${e(a.nom)}</b><small>Supprimé le ${e(dateFr(a.supprimeLe))} · ${e(taille(a.taille))}${a.sauvegardes ? ` · ${a.sauvegardes} sauvegarde${a.sauvegardes > 1 ? "s" : ""}` : ""}</small>
                <small>${a.complete ? "" : `<span class="etiquette ko">incomplète</span> `}S'efface le <b>${e(dateFr(a.effaceLe))}</b>, dans ${j} jour${j > 1 ? "s" : ""}${j <= ARCHIVES.preavis ? ` <span class="etiquette pause">bientôt</span>` : ""}</small></div>
                <div class="actions">${a.complete ? `<button class="btn petit principal" type="button" data-archive="restaurer" data-id="${e(a.id)}">Restaurer</button>` : ""}<button class="btn petit" type="button" data-archive="garder" data-id="${e(a.id)}">Garder 30 jours de plus</button><button class="btn petit danger" type="button" data-archive="effacer" data-id="${e(a.id)}">Effacer</button></div></div>`;
            })
            .join("")}</div>`
        : `<div class="vide">Aucun client supprimé.</div>`
    }`;
  $("#sp-duree").addEventListener("change", async (ev) => {
    const r = await api("POST", "/archives/reglages", { jours: Number(ev.target.value) });
    if (!r.archives) return ($("#sp-dit").textContent = r.message || "Échec.");
    ARCHIVES = r;
    afficherSupprimes();
    $("#sp-dit").textContent = "Enregistré.";
  });
}
$("#supprimes").addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-archive]");
  const a = b && ARCHIVES?.archives.find((x) => x.id === b.dataset.id);
  if (!a) return;
  if (b.dataset.archive === "restaurer") return fenetreRetour(a);
  if (b.dataset.archive === "effacer") return fenetreEffacer(a);
  b.disabled = true;
  const r = await api("POST", `/archives/${a.id}/garder`);
  if (r.archives) ARCHIVES = r;
  afficherSupprimes();
  $("#sp-dit").textContent = r.archives ? `${a.nom} : gardé 30 jours de plus.` : r.message || "Échec.";
});

function fenetreRetour(a) {
  ouvrir(
    `Restaurer ${a.nom} ?`,
    `<p class="sub">Son site revient sur <b>${e(a.nom)}.${e(DOMAINE)}</b> avec ses recettes, ses factures et ses sauvegardes, comme le jour de sa suppression (${e(dateFr(a.supprimeLe))}). Il retrouve aussi ses modules, ses limites et ses lectures IA. Compte 1 à 3 minutes.</p>
    <p class="texte-aide visible">S'il était en essai, il revient sans date de fin. Si quelque chose rate, rien ne change et l'archive reste là.</p>
    <div class="champ"><label class="case"><input id="rt-inviter" type="checkbox"> Inviter son équipe tout de suite ${aide("rt-a-inv", "Chaque compte actif de son site reçoit l'email « Choisis ton mot de passe ». Décoché : personne n'est prévenu, et tu inviteras son équipe plus tard dans l'onglet Équipe. Toi, tu entres dans son site dans tous les cas.")}</div>
    <div class="champ"><label for="rt-nom">Tape <b>${e(a.nom)}</b> pour confirmer</label><input id="rt-nom" type="text" autocapitalize="none" spellcheck="false"></div>
    <p class="erreur" id="rt-erreur"></p>
    <div class="pied"><button class="btn principal" id="ok-retour" type="button">Restaurer</button></div>`,
  );
  $("#ok-retour").addEventListener("click", () => {
    if ($("#rt-nom").value.trim() !== a.nom) return ($("#rt-erreur").textContent = "Le nom ne correspond pas.");
    const inviter = $("#rt-inviter").checked;
    executer(`Retour de ${a.nom}`, () => api("POST", `/archives/${a.id}/restaurer`, { confirmation: a.nom, inviter }));
  });
}

function fenetreEffacer(a) {
  ouvrir(
    `Effacer l'archive de ${a.nom} ?`,
    `<p class="sub">Sa base, ses fichiers et ses sauvegardes sont effacés de la machine <b>pour toujours</b>. Tu ne pourras plus faire revenir ce client. Seules les copies Proxmox de la machine entière en gardent une trace, le temps de leur rotation.</p>
    <div class="champ"><label for="ea-nom">Tape <b>${e(a.nom)}</b> pour confirmer</label><input id="ea-nom" type="text" autocapitalize="none" spellcheck="false"></div>
    <p class="erreur" id="ea-erreur"></p>
    <div class="pied"><button class="btn danger" id="ok-effacer" type="button">Effacer pour toujours</button></div>`,
  );
  $("#ok-effacer").addEventListener("click", () => {
    if ($("#ea-nom").value.trim() !== a.nom) return ($("#ea-erreur").textContent = "Le nom ne correspond pas.");
    executer(`Effacement de l'archive de ${a.nom}`, () => api("POST", `/archives/${a.id}/effacer`, { confirmation: a.nom }));
  });
}

// ------------------------------------------------------------ fiche de droits (droits.mjs)
// Un groupe de cases par famille, dans l'ordre des fiches (fiches.json, fabriqué par l'appli). La
// flèche ▸ d'une ligne ouvre ses réglages. Un module qui a besoin d'un autre est grisé quand l'autre
// est éteint, sans perdre sa case. Les mêmes cases servent dans l'onglet Modules d'un client et dans
// chaque formule.

/** Lectures par IA du mois comprises pour ce client (0 = aucune). */
function lecturesDe(nom) {
  const f = DROITS.clients[nom];
  if (!f) return DROITS.defauts.lectures;
  if (!f.modules.includes("ia") || manque(f.modules, "ia")) return 0;
  return f.limites.lectures ?? DROITS.defauts.lectures;
}

const ficheModule = (cle) => DROITS.fiches.modules.find((m) => m.cle === cle);

/** Ce qui manque à ce module pour marcher, en toutes lettres (« Fournisseurs », « Factures ou Mercuriales ») ; "" = rien. */
function manque(modules, cle) {
  const m = ficheModule(cle);
  const la = (k) => modules.includes(k) && !manque(modules, k);
  const absents = (m.besoins ?? []).filter((k) => !la(k));
  if (absents.length) return absents.map((k) => ficheModule(k).nom).join(" et ");
  return m.unSuffit && !m.unSuffit.some(la) ? m.unSuffit.map((k) => ficheModule(k).nom).join(" ou ") : "";
}

/** Nouveaux modules qui ne sont ni dans une formule, ni chez un client. */
function modulesARanger() {
  if (!DROITS || !VENTE || !CLIENTS.length) return [];
  const ranges = new Set([...VENTE.offres, ...VENTE.options, ...Object.values(DROITS.clients)].flatMap((x) => x.modules));
  return DROITS.fiches.modules.filter((m) => !ranges.has(m.cle));
}

// ------------------------------------------------------------ formule d'un client et ses exceptions
const formuleDe = (id) => VENTE?.offres.find((o) => o.id === id) ?? null;
const optionsFormules = (choisie = null, carte = true) =>
  `${carte ? `<option value=""${choisie === "" ? " selected" : ""}>À la carte (sans formule)</option>` : ""}${VENTE.offres.map((o) => `<option value="${e(o.id)}"${o.id === choisie ? " selected" : ""}>${e(o.nom)}${o.prix == null ? "" : ` (${e(euros(o.prix))})`}</option>`).join("")}`;

const toutesLimites = () => [...DROITS.fiches.site, ...DROITS.fiches.modules.flatMap((m) => m.limites ?? [])];
/** Une limite absente, en toutes lettres : « illimité », « par défaut, 30 ». */
const sansValeur = (l) => (l.defaut ? `par défaut, ${DROITS.defauts[l.cle]}` : l.cle === "mercurialePages" ? "par défaut, 20" : "illimité");
const valeurLimite = (l, v) => (l.type === "case" ? (v ? "oui" : "non") : v === undefined ? sansValeur(l) : v === 0 ? "aucun" : v.toLocaleString("fr-FR"));

/** « plus Commandes, sans Cahiers, comptes au plus : 5 (formule : 3) » ; "" = exactement la formule. */
function texteExceptions(f, { modules, limites }) {
  const noms = (l) => l.map((k) => ficheModule(k)?.nom ?? k).join(", ");
  const plus = modules.filter((k) => !f.modules.includes(k));
  const moins = f.modules.filter((k) => !modules.includes(k));
  const ajustes = toutesLimites().filter((l) => (limites[l.cle] ?? null) !== (f.limites[l.cle] ?? null));
  return [
    plus.length ? `plus ${noms(plus)}` : "",
    moins.length ? `sans ${noms(moins)}` : "",
    ...ajustes.map((l) => `${l.nom[0].toLowerCase()}${l.nom.slice(1)} : ${valeurLimite(l, limites[l.cle])} (formule : ${valeurLimite(l, f.limites[l.cle])})`),
  ].filter(Boolean).join(", ");
}
function exceptionsDe(nom) {
  const fiche = DROITS?.clients[nom];
  const f = fiche?.formule && formuleDe(fiche.formule);
  return f ? texteExceptions(f, sansOptions(fiche)) : "";
}

// ------------------------------------------------------------ options et montant du mois
/** Ce que le client a sans ses options : ce que montrent les cases de l'onglet Modules. */
const sansOptions = (fiche) => fiche.sansOptions ?? { modules: fiche.modules, limites: fiche.limites };
const nomOption = (o) => (o.nb > 1 ? `${o.nb} × ${o.nom}` : o.nom);
/** « avec Claude, 2 × Compte en plus » ; "" = aucune option. */
const enPlusDe = (nom) => {
  const l = DROITS?.clients[nom]?.options ?? [];
  return l.length ? `avec ${l.map(nomOption).join(", ")}` : "";
};
/** « 37 € / mois », en disant ce qui n'a pas de prix. */
function montant(total, manque) {
  if (!manque.length) return euros(total);
  return total ? `${euros(total)}, sans compter ${manque.join(" ni ")} (sans prix)` : "prix à fixer";
}
/** Ce que doit ce client chaque mois ; "" pendant un essai, en pause, en lecture seule ou pour la démo. */
function montantDe(c) {
  const f = DROITS?.clients[c.nom]?.facture;
  return f?.etat === "client" && !c.demo && !c.suspendu ? montant(f.total, f.manque) : "";
}
const unites = (n, unite) => `+ ${n.toLocaleString("fr-FR")} ${n > 1 ? unite : unite.replace(/s$/, "")}`;
/** Ce qu'apporte une option : « ouvre Claude, + 50 lectures ». */
const apporte = (o) =>
  [
    ...(o.modules.length ? [`ouvre ${o.modules.map((k) => ficheModule(k)?.nom ?? k).join(", ")}`] : []),
    ...Object.entries(o.ajoute).map(([k, n]) => unites(n, toutesLimites().find((l) => l.cle === k)?.unite ?? k)),
  ].join(", ");

/** Une ligne par option : une case, ou un nombre pour celles qui s'ajoutent plusieurs fois. */
const lignesOptions = (siennes) =>
  VENTE.options
    .map((o) => {
      const nb = siennes.find((x) => x.id === o.id)?.nb ?? 0;
      const texte = `<span><b>${e(o.nom)}</b><small>${o.prix == null ? "prix à fixer" : e(euros(o.prix))} · ${e(apporte(o))}</small></span>`;
      return Object.keys(o.ajoute).length
        ? `<label class="option-ligne">${texte}<input type="number" min="0" max="99" step="1" value="${nb}" data-option="${e(o.id)}" aria-label="${e(o.nom)}, combien"></label>`
        : `<label class="option-ligne">${texte}<input type="checkbox" data-option="${e(o.id)}" ${nb ? "checked" : ""}></label>`;
    })
    .join("");
const lireOptions = (racine) =>
  [...racine.querySelectorAll("[data-option]")]
    .map((i) => ({ id: i.dataset.option, nb: i.type === "checkbox" ? Number(i.checked) : Math.min(99, Math.max(0, Math.trunc(Number(i.value)) || 0)) }))
    .filter((o) => o.nb);

/** L'historique d'un client, le plus récent en premier. */
function historique(fiche) {
  const l = fiche.historique ?? [];
  const ligne = (h, i) => {
    const [debut, jusque] = [dateFr(h.depuis), l[i + 1] && dateFr(l[i + 1].depuis)];
    const quand = !jusque ? `Depuis le ${debut}` : jusque === debut ? `Le ${debut}` : `Du ${debut} au ${jusque}`;
    const quoi = `${[h.offre ?? "À la carte", ...h.options].join(" + ")}${h.exceptions ? `, ${h.exceptions}` : ""}`;
    const prix = h.etat === "essai" ? "essai gratuit" : `${montant(h.mois, h.manque)}${h.etat === "lecture" ? ", en lecture seule" : ""}`;
    return `<li><b>${e(quand)}</b><span>${e(quoi)}</span><small>${e(prix)}${h.qui ? ` · changé par ${e(h.qui)}` : ""}</small></li>`;
  };
  const lignes = l.map(ligne).reverse();
  return `<ul class="histo">${lignes.slice(0, 6).join("")}</ul>${lignes.length > 6 ? `<details class="histo-suite"><summary>Voir les ${lignes.length - 6} plus anciennes</summary><ul class="histo">${lignes.slice(6).join("")}</ul></details>` : ""}`;
}

/** Ce que comprend une formule, en une ligne. */
function comprend(o) {
  const actifs = DROITS.fiches.modules.filter((m) => o.modules.includes(m.cle) && !manque(o.modules, m.cle));
  const absents = DROITS.fiches.modules.filter((m) => !actifs.includes(m));
  const noms = (l) => l.map((m) => m.nom).join(", ");
  const lectures = o.limites.lectures ?? DROITS.defauts.lectures;
  const a = (k) => actifs.some((m) => m.cle === k);
  return [
    !absents.length ? "tous les modules" : absents.length <= 4 ? `tout sauf ${noms(absents)}` : noms(actifs) || "aucun module",
    !a("utilisateurs") ? "un compte" : o.limites.comptes ? `${o.limites.comptes} compte${o.limites.comptes > 1 ? "s" : ""}` : "comptes illimités",
    ...(a("ia") ? [lectures ? `${lectures} lecture${lectures > 1 ? "s" : ""} par mois` : "aucune lecture"] : []),
    ...(a("recettes") && o.limites.recettes ? [`${o.limites.recettes} recettes au plus`] : []),
  ].join(" · ");
}

/** Les cases et les réglages. etat = { modules: [], limites: {} } ; site = ce que la version du client connaît (ou null). */
function arbreModules(px, etat, site = null) {
  const limite = (l) => {
    const v = etat.limites[l.cle];
    const q = aide(`${px}-l-${l.cle}`, `${e(l.aide)}${l.defaut ? ` « Par défaut » suit le nombre réglé pour tous dans <b>Factures par IA</b>.` : ""}`);
    return l.type === "case"
      ? `<div class="champ"><label class="case"><input type="checkbox" data-limite="${e(l.cle)}" ${v ? "checked" : ""}> ${e(l.nom)} ${q}</div>`
      : `<div class="champ"><label for="${px}-v-${e(l.cle)}">${e(l.nom)} ${q}<div class="choix-nombre"><select id="${px}-v-${e(l.cle)}" data-limite="${e(l.cle)}">
          <option value="">${e(sansValeur(l).replace(/^./, (x) => x.toUpperCase()))}</option>${l.defaut && l.cle !== "facturesPages" ? `<option value="0"${v === 0 ? " selected" : ""}>${l.cle === "lectures" ? "Aucune" : "Aucun"}</option>` : ""}<option value="n"${v ? " selected" : ""}>Un nombre…</option></select>
          <div class="suffixe"${v ? "" : " hidden"}><input type="number" min="1" max="${l.max}" value="${v || ""}" aria-label="${e(l.nom)}"><span>${e(l.unite)}</span></div></div></div>`;
  };
  const ligne = (m) => {
    const reglages = (m.limites ?? []).map(limite).join("");
    const inconnu = site && !site.modules.includes(m.cle);
    return `<div class="module${inconnu ? " inconnu" : ""}" data-ligne="${e(m.cle)}"><div class="module-tete">
        ${reglages ? `<button class="fleche" type="button" data-fleche="${px}-r-${e(m.cle)}" aria-expanded="false" aria-label="Réglages de ${e(m.nom)}">▸</button>` : `<span class="fleche sans"></span>`}
        <div class="champ"><label class="case"><input type="checkbox" data-module="${e(m.cle)}" ${etat.modules.includes(m.cle) ? "checked" : ""}> <b>${e(m.nom)}</b> <small class="module-note"${inconnu ? "" : " hidden"}>${inconnu ? "pas encore dans sa version" : ""}</small> <span class="etiquette petite exception" hidden></span> ${aide(`${px}-a-${m.cle}`, e(m.aide))}</div></div>
      ${reglages ? `<div class="module-reglages" id="${px}-r-${e(m.cle)}" hidden>${reglages}</div>` : ""}</div>`;
  };
  return `<div class="arbre-modules">
    <div class="deux">${DROITS.fiches.site.map(limite).join("")}</div>
    ${DROITS.fiches.groupes.map((g) => [g, DROITS.fiches.modules.filter((m) => m.groupe === g)]).filter(([, l]) => l.length).map(([g, l]) => `<h4>${e(g)}</h4>${l.map(ligne).join("")}`).join("")}
  </div>`;
}

/** Ce que disent les cases. limites : ce qui est illimité, par défaut ou décoché n'y est pas. */
function lireArbre(racine) {
  const limites = {};
  for (const i of racine.querySelectorAll("[data-limite]")) {
    if (i.type === "checkbox") {
      if (i.checked) limites[i.dataset.limite] = true;
    } else if (i.value !== "") limites[i.dataset.limite] = i.value === "0" ? 0 : Number(i.parentElement.querySelector("input").value || NaN);
  }
  return { modules: [...racine.querySelectorAll("[data-module]")].filter((i) => i.checked).map((i) => i.dataset.module), limites };
}
/** « Un nombre… » choisi sans nombre : le nom de la limite, ou "". */
const nombreOublie = ({ limites }) => toutesLimites().find((l) => l.type !== "case" && l.cle in limites && !(Number.isInteger(limites[l.cle]) && limites[l.cle] >= 0 && limites[l.cle] <= l.max && (limites[l.cle] || l.defaut)))?.nom ?? "";

/**
 * Branche les flèches, les nombres et le grisé des modules à qui il manque quelque chose. suite : appelé
 * à chaque changement avec ce que disent les cases ; formule() : pour marquer les exceptions ; enPlus() : les
 * modules donnés par ses options. Rend de quoi tout refaire.
 */
function brancherArbre(racine, suite = null, formule = () => null, enPlus = () => []) {
  const refaire = () => {
    const lu = lireArbre(racine);
    const f = formule();
    const donnes = enPlus();
    const tous = [...lu.modules, ...donnes];
    for (const d of racine.querySelectorAll("[data-ligne]")) {
      const cle = d.dataset.ligne;
      if (!d.classList.contains("inconnu")) {
        const quoi = manque(tous, cle);
        const note = d.querySelector(".module-note");
        d.classList.toggle("eteint", Boolean(quoi));
        note.hidden = !quoi;
        note.textContent = quoi ? `éteint : il a besoin de ${quoi}` : "";
      }
      const x = d.querySelector(".exception");
      const [la, prevu] = [lu.modules.includes(cle), f?.modules.includes(cle)];
      const parOption = !la && donnes.includes(cle);
      x.hidden = !parOption && (!f || la === prevu);
      x.textContent = parOption ? "par une option" : la ? "en plus" : "retiré";
      x.className = `etiquette petite exception ${parOption ? "ok" : la ? "acc" : "pause"}`;
    }
    for (const i of racine.querySelectorAll("select[data-limite]")) i.nextElementSibling.hidden = i.value !== "n";
    suite?.(lu);
  };
  refaire();
  racine.addEventListener("change", (ev) => {
    refaire();
    if (ev.target.matches("select[data-limite]") && ev.target.value === "n") ev.target.nextElementSibling.querySelector("input").focus();
  });
  racine.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-fleche]");
    const r = b && document.getElementById(b.dataset.fleche);
    if (!r) return;
    r.hidden = !r.hidden;
    b.setAttribute("aria-expanded", String(!r.hidden));
    b.textContent = r.hidden ? "▸" : "▾";
  });
  return refaire;
}

/** Remplit les cases avec une formule. */
function remplirArbre(racine, o) {
  for (const i of racine.querySelectorAll("[data-module]")) i.checked = o.modules.includes(i.dataset.module);
  for (const i of racine.querySelectorAll("[data-limite]")) {
    const v = o.limites[i.dataset.limite];
    if (i.type === "checkbox") i.checked = v === true;
    else {
      i.value = v === undefined ? "" : v === 0 ? "0" : "n";
      i.nextElementSibling.querySelector("input").value = v || "";
    }
  }
}

// Ce que le site du client sait faire de sa fiche. Un site à jour annonce sa version et ses modules ;
// un site d'avant ne dit rien (et avant la V2.27, il ignore tout).
const VERSION_MODULES = [2, 27];
function avertirVersion(c) {
  if (DROITS.sites[c.nom]) return "";
  const m = /V?(\d+)\.(\d+)/.exec(c.version ?? "");
  if (!m) return "";
  const [a, b] = [Number(m[1]), Number(m[2])];
  const sourd = a < VERSION_MODULES[0] || (a === VERSION_MODULES[0] && b < VERSION_MODULES[1]);
  const texte = sourd
    ? `Les modules et les limites n'y marchent qu'à partir de la <strong>V${VERSION_MODULES.join(".")}</strong>.`
    : "Les modules d'avant et les limites y marchent déjà. Ceux marqués « pas encore dans sa version », et Claude si tu le rallumes, attendent sa mise à jour.";
  return `<div class="pf-alertes"><b>${ic("alert", "s16")}${sourd ? "Pas encore actif chez" : "À mettre à jour :"} ${e(c.nom)}</b><ul><li>Son site est en <strong>${e(c.version)}</strong> (canal ${e(nomCanal(c.canal))}). ${texte} Tout ce que tu enregistres ici est gardé en attendant.</li></ul></div>`;
}

function ongletModules(c, z) {
  vue();
  const f = DROITS?.clients[c.nom];
  if (!f) {
    z.innerHTML = `<p class="erreur">${DROITS ? "Sa fiche de droits n'est pas encore faite : la connexion (Authentik) ne répond pas. Réessaie dans une minute." : "Modules indisponibles (le moteur ne répond pas)."}</p>`;
    return;
  }
  const site = DROITS.sites[c.nom] ?? (c.version ? { modules: DROITS.anciens } : null);
  if (!VENTE) return void (z.innerHTML = `<p class="erreur">Formules illisibles (le moteur ne répond pas).</p>`);
  z.innerHTML = `${avertirVersion(c)}<form id="f-modules" class="formulaire" novalidate>
      <div class="aide-ligne"><b>Sa formule</b> <button class="aide" type="button" data-aide="mo-a-formule" aria-label="Aide sur sa formule">?</button>
        <select id="mo-formule" aria-label="Sa formule">${optionsFormules(f.formule ?? "")}</select>
        <button class="btn petit" type="button" id="mo-revenir" hidden>Retirer ses exceptions</button></div>
      <p class="texte-aide" id="mo-a-formule">Il reçoit ce que comprend sa formule (composée dans la page <a href="#formules">Formules</a>) : si tu la changes, il suit. Ce que tu coches ou décoches ici en plus est une <b>exception</b>, pour lui seul ; elle reste quand la formule change. Choisir une autre formule remet les cases comme elle. <b>À la carte</b> : il ne suit aucune formule, tu règles tout ici. Rien ne change chez lui avant « Enregistrer ».</p>
      ${VENTE.options.length ? `<div class="aide-ligne"><b>En plus de sa formule</b> <button class="aide" type="button" data-aide="mo-a-options" aria-label="Aide sur les options">?</button></div>
      <p class="texte-aide" id="mo-a-options">Les options se paient en plus, chacune avec son prix (page <a href="#formules">Formules</a>). Leurs lectures et leurs comptes s'ajoutent à ceux de sa formule. Elles restent quand il change de formule.</p>
      <div class="options-client">${lignesOptions(f.options ?? [])}</div>` : ""}
      <div class="champ"><label for="mo-prix">Prix convenu pour sa formule ${aide("mo-a-prix", "Vide : le prix de sa formule. Un nombre : le prix que tu as négocié avec lui, options non comprises. Il ne bouge pas si le prix de la formule change, et s'efface s'il change de formule. Écris 0 pour un site gratuit, comme le tien. Sert au calcul de ce qu'il doit et à son historique.")}
        <div class="suffixe"><input id="mo-prix" type="number" min="0" step="0.01" value="${f.prixConvenu ?? ""}"><span>€ / mois</span></div></div>
      <div class="formule-client" id="mo-resume" aria-live="polite"></div>
      <div class="aide-ligne"><b>Ce que ${e(c.nom)} peut utiliser</b> <button class="aide" type="button" data-aide="mo-a-tout" aria-label="Aide sur les modules">?</button>
        <span class="droite"><button class="btn petit" type="button" data-m-tout="1">Tout activer</button> <button class="btn petit" type="button" data-m-tout="0">Tout couper</button></span></div>
      <p class="texte-aide" id="mo-a-tout">Coché = compris dans son RecipeLog. Un module décoché disparaît de ses menus, une page « Mon offre » lui explique pourquoi s'il suit un vieux lien, et Claude ne s'en sert plus. <b>Ses données ne sont jamais effacées</b> : en le recochant, tout revient. Un module grisé a besoin d'un autre, qui est éteint ; il garde sa case et revient avec lui. La flèche ▸ ouvre les réglages d'une ligne (limites, comptes, lectures…). Tout est enregistré d'un coup et arrive sur son site en une minute environ, sans le redémarrer.</p>
      ${arbreModules("mo", sansOptions(f), site)}
      <p class="erreur" id="m-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Enregistrer</button></div>
    </form>
    <div class="tete-page"><h2>Historique</h2><button class="aide" type="button" data-aide="mo-a-histo" aria-label="Aide sur l'historique">?</button></div>
    <p class="texte-aide" id="mo-a-histo">Une ligne à chaque changement de sa formule, de ses options, de ses exceptions ou de ce qu'il doit, avec les dates. Rien ne s'efface : utile pour facturer, ou s'il n'est pas d'accord.</p>
    ${historique(f)}`;
  const form = $("#f-modules");
  const racine = form.querySelector(".arbre-modules");
  const choisie = () => formuleDe($("#mo-formule").value);
  const noms = (l) => l.map((k) => ficheModule(k)?.nom ?? k).join(", ");
  const optionDe = (id) => VENTE.options.find((o) => o.id === id);
  const donnes = () => lireOptions(form).flatMap((o) => optionDe(o.id).modules);
  const prixConvenu = () => ($("#mo-prix").value === "" ? null : Number($("#mo-prix").value));
  const refaire = brancherArbre(
    racine,
    (lu) => {
      const o = choisie();
      const x = o ? texteExceptions(o, lu) : "";
      const siennes = lireOptions(form).map((s) => ({ ...optionDe(s.id), nb: s.nb }));
      const apres = [...new Set([...lu.modules, ...donnes()])];
      const gagne = apres.filter((k) => !f.modules.includes(k));
      const perd = f.modules.filter((k) => !apres.includes(k));
      const lignes = [{ nom: o?.nom ?? "À la carte", prix: prixConvenu() ?? o?.prix ?? null, nb: 1 }, ...siennes];
      const doit = montant(Math.round(lignes.reduce((s, x) => s + (x.prix ?? 0) * x.nb, 0) * 100) / 100, lignes.filter((x) => x.prix == null).map((x) => x.nom));
      $("#mo-prix").placeholder = o?.prix == null ? "à fixer" : `${o.prix.toLocaleString("fr-FR")}, comme sa formule`;
      $("#mo-revenir").hidden = !x;
      $("#mo-resume").innerHTML = `<p>${o ? `<b>${e(o.nom)}</b>${x ? `, ${e(x)}` : ", sans exception"}` : "<b>À la carte</b> : il ne suit aucune formule"}</p>
        ${siennes.length ? `<p>Avec ${e(siennes.map(nomOption).join(", "))}</p>` : ""}
        <p>${f.facture.etat === "essai" ? "Après son essai, il devra" : "Il doit"} : <b>${e(doit)}</b></p>
        ${gagne.length || perd.length ? `<p class="sub">En enregistrant, ${e(c.nom)}${gagne.length ? ` gagne ${e(noms(gagne))}` : ""}${gagne.length && perd.length ? " et" : ""}${perd.length ? ` perd ${e(noms(perd))} (rien n'est effacé)` : ""}.</p>` : ""}`;
    },
    choisie,
    donnes,
  );
  form.addEventListener("input", (ev) => ev.target.matches("[data-option], #mo-prix") && refaire());
  const suivre = () => {
    if (choisie()) remplirArbre(racine, choisie());
    refaire();
  };
  // Le prix convenu valait pour l'autre formule.
  $("#mo-formule").addEventListener("change", () => ($("#mo-prix").value = $("#mo-formule").value === (f.formule ?? "") ? (f.prixConvenu ?? "") : ""));
  form.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-m-tout]");
    if (!b) return;
    for (const i of racine.querySelectorAll("[data-module]")) i.checked = b.dataset.mTout === "1";
    refaire();
  });
  $("#mo-formule").addEventListener("change", suivre);
  $("#mo-revenir").addEventListener("click", suivre);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const lu = lireArbre(racine);
    const formule = $("#mo-formule").value || null;
    if (nombreOublie(lu)) return ($("#m-erreur").textContent = `${nombreOublie(lu)} : écris un nombre, ou choisis autre chose.`);
    const pareil = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    const options = lireOptions(form);
    const prix = prixConvenu();
    if (prix != null && !(prix >= 0 && prix <= 100000)) return ($("#m-erreur").textContent = "Prix convenu : un nombre d'euros, ou rien.");
    const avant = sansOptions(f);
    const memesOptions = JSON.stringify(options) === JSON.stringify((f.options ?? []).map(({ id, nb }) => ({ id, nb })));
    if (formule === (f.formule ?? null) && lu.modules.join() === avant.modules.join() && pareil(lu.limites, avant.limites) && memesOptions && prix === (f.prixConvenu ?? null)) return ($("#m-erreur").textContent = "Rien n'a changé.");
    await executer(`Modules de ${c.nom}`, async () => {
      const r = await api("POST", "/droits", { client: c.nom, formule, ...lu, options, prixConvenu: prix });
      return r.fiches ? { ok: true, sortie: "Enregistré. Son site suit dans la minute." } : { ok: false, sortie: r.message ?? "Rien n'a été changé." };
    });
  });
}

// Essai (dans le Résumé).
function blocEssai(c) {
  const quand = c.essaiFin ? `${c.essaiFini ? "terminé depuis le" : "jusqu'au"} ${dateFr(c.essaiFin)}` : "pas d'essai : client normal";
  return `<div class="ligne-zs"><div><b>${c.essaiFin ? "En essai" : "Pas en essai"}</b><small>${e(quand)}</small></div>
      <div class="actions"><button class="btn${c.essaiFini ? " principal" : ""}" type="button" id="r-essai">${c.essaiFini ? "Choisir la suite" : c.essaiFin ? "Prolonger ou en faire un client" : "Mettre en essai"}</button></div></div>`;
}
const brancherEssai = (c) => $("#r-essai")?.addEventListener("click", () => fenetreEssai(c));

async function ongletEquipe(c, z) {
  const moi = vue();
  if (!z.firstElementChild) z.innerHTML = `<p class="attente"><span class="rond"></span>Chargement…</p>`;
  const r = await api("GET", `/clients/${c.nom}/equipe`);
  if (moi !== jetonVue) return;
  if (!r.membres) {
    z.innerHTML = `<p class="erreur">${e(r.message ?? "Équipe indisponible.")}</p>`;
    return;
  }
  const lignes = r.membres.length
    ? r.membres
        .map(
          (m) => `<div class="membre" data-email="${e(m.email)}"><div><b>${e(m.nom || m.email)}</b><small>${m.nom && m.nom !== m.email ? `${e(m.email)} · ` : ""}${m.derniereConnexion ? `vu le ${e(dateFr(m.derniereConnexion))}` : "jamais connecté"}${m.actif ? "" : " · désactivé"}</small></div>
          <button class="btn petit" type="button" data-m="renvoyer">Renvoyer</button><button class="btn petit danger" type="button" data-m="retirer">Retirer</button></div>`,
        )
        .join("")
    : `<p class="sub">Personne pour l'instant.</p>`;
  z.innerHTML = `<p class="sub">${r.membres.length} / ${r.max ?? "∞"} places. Le responsable gère aussi son équipe lui-même, dans Réglages → Comptes.</p>
    <div class="membres">${lignes}</div>
    <form id="f-inviter" class="formulaire" novalidate><div class="champ"><label for="i-email">Inviter quelqu'un ${aide("i-a", "Crée son compte et lui envoie l'email « Choisis ton mot de passe ». À sa première connexion, il demande l'accès et le responsable l'accepte dans Réglages → Comptes. Pour lui donner un rôle tout de suite, mieux vaut que le responsable l'invite depuis son RecipeLog.")}
      <div class="suffixe"><input id="i-email" type="email" autocapitalize="none" placeholder="prenom@exemple.fr"><button class="btn principal" type="submit">Inviter</button></div></div>
      <p class="erreur" id="i-erreur"></p></form>`;
  $("#f-inviter").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("#i-email").value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return ($("#i-erreur").textContent = "Adresse invalide.");
    $("#i-erreur").textContent = "Envoi…";
    const x = await api("POST", `/clients/${c.nom}/inviter`, { email });
    if (!x.ok) return ($("#i-erreur").textContent = (x.sortie || x.message || "Échec").replace(/^❌\s*/, ""));
    ongletEquipe(c, z);
  });
  z.querySelectorAll("[data-m]").forEach((b) =>
    b.addEventListener("click", async () => {
      const email = b.closest("[data-email]").dataset.email;
      if (b.dataset.m === "retirer" && b.dataset.confirme !== "1") {
        b.dataset.confirme = "1";
        b.textContent = "Confirmer";
        return;
      }
      b.disabled = true;
      const x = await api("POST", `/clients/${c.nom}/${b.dataset.m}`, { email });
      if (b.dataset.m === "renvoyer") {
        b.textContent = x.ok ? "Envoyé ✓" : "Échec";
      } else {
        ongletEquipe(c, z);
      }
    }),
  );
}

charger();
setInterval(() => {
  if (!voile.classList.contains("ouvert") && !document.hidden) charger({ auto: true });
}, 30000);

// ------------------------------------------------------------ démo
function ongletDemo(c, z) {
  vue();
  z.innerHTML = `<div class="formulaire"><p class="sub">Les visiteurs peuvent tout essayer sur la démo ; chaque nuit vers 4 h 30, elle revient toute seule à son état de référence.</p>
    <div class="champ"><label>Remettre à zéro maintenant ${aide("d-a1", "Recharge l'état de référence tout de suite : tout ce que les visiteurs ont changé depuis disparaît. Le site est coupé une minute.")}</div>
    <div class="pied pied-gauche"><button class="btn" id="d-remettre" type="button">Remettre à zéro</button></div>
    <div class="champ"><label>Garder l'état actuel comme référence ${aide("d-a2", "Prépare d'abord la démo comme tu veux la montrer (recettes, fournisseurs, photos), puis clique ici : c'est cet état qui reviendra chaque nuit.")}</div>
    <div class="pied pied-gauche"><button class="btn principal" id="d-figer" type="button">Figer comme référence</button></div></div>`;
  $("#d-remettre").addEventListener("click", () => executer(`Remise à zéro de ${c.nom}`, () => api("POST", `/clients/${c.nom}/demo-remettre`)));
  $("#d-figer").addEventListener("click", () => executer(`Référence de ${c.nom}`, () => api("POST", `/clients/${c.nom}/demo-figer`)));
}

// ------------------------------------------------------------ vitrine
const TYPES_DEMANDE = { demo: "Démonstration", devis: "Devis", question: "Question" };
// Nom de client proposé à partir de l'établissement (ou du nom) : « Pâtisserie Martin » → patisserie-martin.
const nomPropose = (d) =>
  (d.etab || d.nom || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
let voirTraitees = false;

function afficherVitrine() {
  const zone = $("#vitrine");
  // Pas de réaffichage pendant qu'on écrit le bandeau (le rafraîchissement effaçait la saisie).
  if (document.activeElement?.id === "v-bandeau") return;
  if (!VITRINE) {
    zone.innerHTML = `<div class="vide">Vitrine indisponible.</div>`;
    return;
  }
  const aFaire = VITRINE.demandes.filter((d) => !d.traitee);
  const faites = VITRINE.demandes.filter((d) => d.traitee);
  const liste = (voirTraitees ? VITRINE.demandes : aFaire)
    .map(
      (d) => `<article class="demande${d.traitee ? " traitee" : ""}" data-cle="${e(d.cle)}">
      <div><span class="etiquette ${d.type === "question" ? "acc" : "prog"}">${e(TYPES_DEMANDE[d.type] ?? d.type)}</span> <b>${e(d.nom)}</b>${d.etab ? ` · ${e(d.etab)}` : ""}
        <small>${e(d.date.slice(8, 10))}/${e(d.date.slice(5, 7))} ${e(d.date.slice(11, 16))} · <a href="mailto:${e(d.email)}">${e(d.email)}</a>${d.tel ? ` · ${e(d.tel)}` : ""}</small>
        ${d.msg ? `<p>${e(d.msg.length > 400 ? `${d.msg.slice(0, 400)}…` : d.msg)}</p>` : ""}</div>
      ${d.traitee ? `<span class="etiquette ok">Traitée</span>` : `<div class="actions"><button class="btn petit principal" type="button" data-v="creer">Créer le client</button><button class="btn petit" type="button" data-v="traitee">Traitée</button></div>`}
    </article>`,
    )
    .join("");
  zone.innerHTML = `<div class="carte-vitrine">
      <div class="ligne-vitrine"><div><b>${e(DOMAINE)}</b><small>${VITRINE.version ? `Version ${e(MAJ?.vitrine?.numero ?? (VITRINE.commit ? VITRINE.commit.slice(0, 7) : VITRINE.version))}` : "Pas encore téléchargée"}${MAJ?.vitrine?.enRetard > 0 ? ` <span class="etiquette acc">nouvelle version : ${MAJ.vitrine.enRetard} changement${MAJ.vitrine.enRetard > 1 ? "s" : ""}</span>` : ""}</small></div>
        <a class="btn petit" href="https://${e(DOMAINE)}" target="_blank" rel="noopener">Ouvrir</a>
        <button class="btn petit" type="button" id="v-maj">Mettre à jour la vitrine</button>
        <button class="aide" type="button" data-aide="v-a-maj" aria-label="Aide">?</button></div>
      <p class="texte-aide" id="v-a-maj">Télécharge la dernière version du site vitrine (branche site-vitrine) et la met en ligne en quelques secondes. Tes réglages (adresse de la démo, bandeau) sont gardés.</p>
      <form id="f-bandeau" class="champ" novalidate><label for="v-bandeau">Bandeau en haut du site ${aide("v-a-band", "Une phrase affichée tout en haut de la vitrine, par exemple « Offre de lancement : 1 mois d'essai gratuit ». Laisser vide puis Enregistrer pour l'enlever. 300 caractères au plus.")}
        <div class="suffixe"><input id="v-bandeau" type="text" maxlength="300" value="${e(VITRINE.bandeau)}" placeholder="Aucun bandeau"><button class="btn" type="submit">Enregistrer</button></div>
        <p class="erreur" id="v-erreur"></p></form>
    </div>
    <h3 class="titre-demandes">Demandes reçues <span class="etiquette ${aFaire.length ? "prog" : "ok"}">${aFaire.length} à traiter</span>
      ${faites.length ? `<button class="lien" type="button" id="v-toutes">${voirTraitees ? "Cacher les traitées" : `Voir aussi les ${faites.length} traitées`}</button>` : ""}
      <button class="aide" type="button" data-aide="v-a-dem" aria-label="Aide">?</button></h3>
    <p class="texte-aide" id="v-a-dem">Les messages du formulaire « Nous écrire » de la vitrine (tu es aussi prévenu sur Discord, plus par email). « Créer le client » ouvre la création avec son adresse en responsable et 14 jours d'essai : tu vérifies, puis tu valides. La demande passe alors en « Traitée ».</p>
    <div class="demandes">${liste || `<div class="vide">${VITRINE.demandes.length ? "Toutes les demandes sont traitées." : "Aucune demande pour l'instant."}</div>`}</div>`;
  $("#v-maj").addEventListener("click", () => (MAJ?.vitrine ? fenetreMajVitrine() : majVitrine()));
  $("#v-toutes")?.addEventListener("click", () => {
    voirTraitees = !voirTraitees;
    afficherVitrine();
  });
  $("#f-bandeau").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const texte = $("#v-bandeau").value.trim();
    $("#v-erreur").textContent = "Enregistrement…";
    const r = await api("POST", "/vitrine/bandeau", { texte });
    $("#v-erreur").textContent = r.ok ? "" : (r.message || r.sortie || "Échec").replace(/^❌\s*/, "");
    if (r.ok) {
      $("#v-bandeau").blur();
      charger();
    }
  });
  zone.querySelectorAll("[data-v]").forEach((b) =>
    b.addEventListener("click", async () => {
      const cle = b.closest("[data-cle]").dataset.cle;
      const d = VITRINE.demandes.find((x) => x.cle === cle);
      const traiter = () => api("POST", "/vitrine/traitee", { cle });
      if (b.dataset.v === "traitee") {
        b.disabled = true;
        await traiter();
        charger();
      } else {
        fenetreNouveau({ nom: nomPropose(d), responsable: d.email, essai: VENTE?.essai || 14 }, traiter);
      }
    }),
  );
}

// ------------------------------------------------------------ santé (lot 5)
const pct = (v) => `${v.toFixed(v >= 99.95 || v < 10 ? 1 : 2).replace(".", ",")} %`;
// Disponibilité sur 30 jours (petite ligne sous l'état). Aucune panne notée = 100 %.
function dispo(cible) {
  if (!SANTE) return "";
  const v = SANTE.disponibilite?.[cible] ?? 100;
  return `<small class="dispo${v < 99 ? " bas" : ""}" title="Temps en ligne sur les 30 derniers jours">${e(pct(v))} sur 30 j</small>`;
}
const jauge = (part, texte) => {
  const p = Math.max(0, Math.min(100, Math.round(part)));
  return `<div class="jauge ${p >= 90 ? "ko" : p >= 75 ? "pause" : "ok"}"><span class="j${Math.round(p / 5) * 5}"></span></div><small>${texte}</small>`;
};
const depuisFr = (iso) => {
  if (!iso) return "jamais";
  const j = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return j <= 0 ? "aujourd'hui" : j === 1 ? "hier" : `il y a ${j} j`;
};

function afficherSante() {
  const zone = $("#sante");
  if (!SANTE) {
    zone.innerHTML = `<div class="vide">Mesures indisponibles (le moteur ne répond pas).</div>`;
    return;
  }
  const m = SANTE.machine;
  const memUtil = m.memoire.total - m.memoire.libre;
  const charge = (m.charge[0] / m.coeurs) * 100;
  const services = [
    ["service:connexion", "Connexion"],
    ["service:passerelle", "Passerelle"],
    ["service:vitrine", "Vitrine"],
  ]
    .map(([id, nom]) => {
      const s = SANTE.services[id];
      const ok = !s || s.ok;
      return `<span class="etiquette ${ok ? "ok" : "ko"}" title="${ok ? "Répond" : `Ne répond plus depuis le ${e(heureFr(s.depuis))}`}">${e(nom)}</span>`;
    })
    .join(" ");
  const discordOk = NOTIFS ? Boolean(NOTIFS.reglages.botpanel) : SANTE.alertes?.discord;
  const canaux = `<span class="etiquette ${discordOk ? "ok" : "pause"}">Discord (BotPanel) ${discordOk ? "branché" : "pas branché"}</span> <span class="etiquette ok">Panel (cloche)</span>`;
  const lignes = CLIENTS.map((c) => {
    const s = SANTE.clients[c.nom] ?? {};
    const u = s.usage;
    return `<tr><th scope="row">${e(c.nom)}${dispo(`client:${c.nom}`)}</th>
      <td data-l="Processeur">${s.cpu == null ? "—" : `${e(s.cpu.toFixed(1).replace(".", ","))} %`}</td>
      <td data-l="Mémoire">${s.memoire == null ? "—" : e(taille(s.memoire))}</td>
      <td data-l="Base">${u ? e(taille(u.base)) : "—"}</td>
      <td data-l="Fichiers">${s.fichiers == null ? "—" : e(taille(s.fichiers))}</td>
      <td data-l="Sauvegardes">${s.sauvegardes == null ? "—" : e(taille(s.sauvegardes))}</td>
      <td data-l="Recettes">${u ? `${e(u.recettes)} <small>${e(u.recettes30)} modif. 30 j</small>` : "—"}</td>
      <td data-l="Comptes">${u ? e(u.comptes) : "—"}</td>
      <td data-l="Dernière activité">${u ? e(depuisFr(u.derniereActivite)) : "—"}</td></tr>`;
  }).join("");
  zone.innerHTML = `<div class="cartes-sante">
      <div class="carte-sante"><span class="lbl">Processeur ${aide("sa-cpu", "Charge moyenne sur la dernière minute, rapportée au nombre de cœurs de la VM. Au-dessus de 100 %, des tâches attendent leur tour : la machine est trop petite ou un client tourne en boucle.")}</span>
        ${jauge(charge, `${e(m.charge[0].toFixed(2).replace(".", ","))} pour ${e(m.coeurs)} cœurs`)}</div>
      <div class="carte-sante"><span class="lbl">Mémoire ${aide("sa-mem", "Mémoire vraiment utilisée (le cache que Linux rend tout seul n'est pas compté). Chaque client prend environ 150 à 250 Mo.")}</span>
        ${jauge((memUtil / m.memoire.total) * 100, `${e(taille(memUtil))} sur ${e(taille(m.memoire.total))}`)}</div>
      <div class="carte-sante"><span class="lbl">Disque ${aide("sa-disque", "Place prise sur le disque des données (/srv/recipelog : bases, photos, factures, sauvegardes). Une alerte part à 90 %.")}</span>
        ${m.disque ? jauge(m.disque.pourcent, `${e(taille(m.disque.libre))} libres sur ${e(taille(m.disque.total))}`) : "<small>—</small>"}</div>
      <div class="carte-sante"><span class="lbl">Services ${aide("sa-serv", "Vérifiés chaque minute, comme les sites des clients. Rouge = ne répond plus depuis au moins 2 minutes ; tu as reçu une alerte.")}</span>
        <div class="etiquettes">${services}</div><small>${m.demarre ? `VM démarrée ${e(depuisFr(m.demarre))}` : ""}</small></div>
    </div>
    <div class="carte-vitrine alertes"><div class="ligne-vitrine"><div><b>Alertes</b><small>Chaque minute, chaque site est vérifié. S'il ne répond plus 2 minutes de suite, tu es prévenu, puis encore quand il revient. Aussi : disque presque plein, nouvelle demande de support.</small></div>
      <a class="btn petit" href="#notifications">Notifications</a>
      <button class="btn petit" type="button" id="sa-essai">Tester les alertes</button>
      <button class="aide" type="button" data-aide="sa-a-al" aria-label="Aide">?</button></div>
      <p class="texte-aide" id="sa-a-al">Les alertes partent sur ton Discord par BotPanel et restent dans le panel (Notifications, la cloche). Plus aucun email ne t'est envoyé. L'adresse de BotPanel et ce qui part se règlent dans Notifications → Réglages. « Tester » envoie une notification d'essai.</p>
      <div class="etiquettes">${canaux}</div><p class="erreur" id="sa-erreur"></p></div>
    <div class="tableau-sante"><table><thead><tr><th>Client</th><th>Processeur</th><th>Mémoire</th><th>Base</th><th>Fichiers</th><th>Sauvegardes</th><th>Recettes</th><th>Comptes</th><th>Dernière activité</th></tr></thead>
      <tbody>${lignes || `<tr><td colspan="9">Pas encore de client.</td></tr>`}</tbody></table></div>
    <p class="texte-aide visible discret">Mesuré le ${e(heureFr(SANTE.date))} (rafraîchi chaque minute). Comptes = comptes actifs dans son RecipeLog ; dernière activité = dernière visite d'un de ses comptes.</p>`;
  $("#sa-essai").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    $("#sa-erreur").textContent = "Envoi…";
    const r = await api("POST", "/notifications/essai");
    ev.target.disabled = false;
    // Résultat canal par canal (Discord, panel) : on voit lequel ne marche pas.
    $("#sa-erreur").textContent = r.sortie || r.message || (r.ok ? "" : "Échec.");
    $("#sa-erreur").style.whiteSpace = "pre-line";
    if (r.ok) ev.target.textContent = "Envoyée ✓";
  });
}

// ------------------------------------------------------------ journaux d'un client
function ongletJournaux(c, z) {
  let suivre = true;
  const moi = vue();
  z.innerHTML = `<p class="sub">Les 300 dernières lignes écrites par son RecipeLog (démarrage, erreurs, connexions). Rafraîchi toutes les 3 secondes. ${aide("jx-a", "Utile quand un client signale un problème : cherche les lignes « Error » au moment où il a eu le souci. Les heures sont en UTC (une heure de moins qu'en France l'hiver, deux l'été).")}</p>
    <div class="barre serree"><label class="case"><input type="checkbox" id="jx-suivre" checked> Suivre en direct</label></div>
    <pre class="sortie journaux" id="jx-sortie">Chargement…</pre>`;
  $("#jx-suivre").addEventListener("change", (ev) => (suivre = ev.target.checked));
  const tour = async () => {
    if (jetonVue !== moi) return;
    // Onglet du navigateur en arrière-plan : on ne relit pas les journaux pour rien.
    if (suivre && !document.hidden) {
      const r = await api("GET", `/clients/${c.nom}/journaux`).catch(() => ({ lignes: "Le moteur ne répond pas." }));
      if (jetonVue !== moi) return;
      const pre = $("#jx-sortie");
      if (!pre) return;
      const enBas = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
      pre.textContent = (r.lignes || "(aucune ligne)").replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d+Z /gm, "$1 $2 ");
      if (enBas) pre.scrollTop = pre.scrollHeight;
    }
    setTimeout(tour, 3000);
  };
  tour();
}

// ------------------------------------------------------------ support (lot 5)
const TYPES_TICKET = { bug: ["Problème", "ko"], question: ["Question", "acc"], idee: ["Idée", "prog"], formule: ["Formule", "acc"] };
const STATUTS = { ouvert: ["À répondre", "prog"], repondu: ["Répondu", "ok"], ferme: ["Fermé", "pause"] };
let voirFermes = false;

function afficherSupport() {
  const zone = $("#support");
  if (!SUPPORT) {
    zone.innerHTML = `<div class="vide">Support indisponible.</div>`;
    return;
  }
  const ouverts = SUPPORT.filter((t) => t.statut !== "ferme");
  const aRepondre = SUPPORT.filter((t) => t.statut === "ouvert").length;
  const liste = (voirFermes ? SUPPORT : ouverts)
    .map((t) => {
      const [ty, cl] = TYPES_TICKET[t.type] ?? [t.type, "acc"];
      const [st, sc] = STATUTS[t.statut] ?? [t.statut, "acc"];
      const dernier = t.messages.at(-1);
      return `<article class="demande ticket${t.statut === "ferme" ? " traitee" : ""}${t.luSupport ? "" : " non-lu"}" data-ticket="${e(t.client)}/${e(t.id)}">
        <div><span class="etiquette ${cl}">${e(ty)}</span> <b>${e(t.client)}</b> · ${e(t.email)}
          <small>${e(heureFr(t.maj))} · ${t.messages.length} message${t.messages.length > 1 ? "s" : ""}${t.luSupport ? "" : " · <b>nouveau</b>"}</small>
          <p>${dernier.de === "support" ? "<i>Toi :</i> " : ""}${e(dernier.texte.length > 240 ? `${dernier.texte.slice(0, 240)}…` : dernier.texte)}</p></div>
        <div class="actions"><span class="etiquette ${sc}">${e(st)}</span><button class="btn petit principal" type="button">Ouvrir</button></div>
      </article>`;
    })
    .join("");
  const fermes = SUPPORT.length - ouverts.length;
  zone.innerHTML = `<h3 class="titre-demandes">Demandes des clients <span class="etiquette ${aRepondre ? "prog" : "ok"}">${aRepondre} à répondre</span>
      ${fermes ? `<button class="lien" type="button" id="su-fermes">${voirFermes ? "Cacher les fermées" : `Voir aussi les ${fermes} fermées`}</button>` : ""}
      <button class="aide" type="button" data-aide="su-a" aria-label="Aide">?</button></h3>
    <p class="texte-aide" id="su-a">Envoyées par les équipes de tes clients depuis leur RecipeLog (Réglages → Signaler un problème), avec la page où ils étaient, leur navigateur et leur version. Tu es prévenu à chaque nouvelle demande. Ta réponse part par email et s'affiche dans leur RecipeLog ; ils peuvent y répondre à leur tour.</p>
    <div class="demandes">${liste || `<div class="vide">${SUPPORT.length ? "Aucune demande ouverte." : "Aucune demande pour l'instant."}</div>`}</div>`;
  $("#su-fermes")?.addEventListener("click", () => {
    voirFermes = !voirFermes;
    afficherSupport();
  });
  zone.querySelectorAll("[data-ticket]").forEach((a) =>
    a.querySelector("button").addEventListener("click", () => {
      const [client, id] = a.dataset.ticket.split("/");
      fenetreTicket(client, id);
    }),
  );
}

async function actionSupport(t, act, corps = {}) {
  const r = await api("POST", `/support/${t.client}/${t.id}/${act}`, corps);
  if (r.demande) SUPPORT = SUPPORT.map((x) => (x.id === t.id && x.client === t.client ? r.demande : x));
  return r;
}

async function fenetreTicket(client, id) {
  let t = SUPPORT.find((x) => x.client === client && x.id === id);
  if (!t) return;
  if (!t.luSupport) {
    await actionSupport(t, "lu");
    t = SUPPORT.find((x) => x.client === client && x.id === id);
  }
  const [ty] = TYPES_TICKET[t.type] ?? [t.type];
  const [st, sc] = STATUTS[t.statut] ?? [t.statut, "acc"];
  const ctx = t.contexte ?? {};
  const fils = t.messages
    .map((m) => `<div class="bulle ${m.de === "support" ? "moi" : ""}"><small>${m.de === "support" ? "Toi" : e(m.qui)} · ${e(heureFr(m.date))}</small><p>${e(m.texte)}</p></div>`)
    .join("");
  ouvrir(
    `${ty} de ${t.client}`,
    `<p class="sub"><span class="etiquette ${sc}">${e(st)}</span> ${e(t.email)} · ouverte le ${e(heureFr(t.date))}</p>
    <details class="contexte"><summary>Où et avec quoi ${aide("tk-a-ctx", "Envoyé tout seul avec la demande : la page où était la personne, son navigateur, la taille de son écran, la version de RecipeLog et son rôle. Pratique pour reproduire le problème.")}</summary>
      <dl><dt>Page</dt><dd>${ctx.page ? `<a href="https://${e(t.client)}.${e(DOMAINE)}${e(ctx.page)}" target="_blank" rel="noopener">${e(ctx.page)}</a>` : "—"}</dd><dt>Version</dt><dd>${e(ctx.version || "—")}</dd><dt>Rôle</dt><dd>${e(ctx.role || "—")}</dd><dt>Écran</dt><dd>${e(ctx.ecran || "—")}</dd><dt>Navigateur</dt><dd>${e(ctx.navigateur || "—")}</dd></dl></details>
    <div class="fil">${fils}</div>
    <form id="f-repondre" novalidate>
      <div class="champ"><label for="tk-texte">Ta réponse ${aide("tk-a-rep", "Envoyée par email à la personne et affichée dans son RecipeLog (Réglages → Signaler un problème). Elle peut te répondre de là : tu seras prévenu.")}
        <textarea id="tk-texte" rows="5" maxlength="5000" placeholder="Bonjour, …"></textarea></div>
      <div class="champ"><label class="case"><input type="checkbox" id="tk-fermer"> Fermer la demande après l'envoi ${aide("tk-a-ferm", "À cocher quand le problème est réglé. Si la personne répond quand même, la demande se rouvre toute seule.")}</div>
      <p class="erreur" id="tk-erreur"></p>
      <div class="pied">${t.statut === "ferme" ? `<button class="btn" type="button" id="tk-rouvrir">Rouvrir</button>` : `<button class="btn" type="button" id="tk-clore">Fermer sans répondre</button>`}<button class="btn principal" type="submit">Envoyer la réponse</button></div>
    </form>
    <div class="champ note"><label for="tk-note">Note pour toi ${aide("tk-a-note", "Jamais montrée au client. Par exemple : « corrigé dans la PR 160, à dire quand c'est en ligne ».")}
      <div class="suffixe"><input id="tk-note" type="text" maxlength="2000" value="${e(t.notes ?? "")}" placeholder="Rien"><button class="btn" type="button" id="tk-note-ok">Garder</button></div></div>`,
    afficherSupport,
  );
  $("#f-repondre").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const texte = $("#tk-texte").value.trim();
    if (!texte) return ($("#tk-erreur").textContent = "Écris ta réponse d'abord.");
    $("#tk-erreur").textContent = "Envoi…";
    const r = await actionSupport(t, "repondre", { texte, fermer: $("#tk-fermer").checked });
    if (!r.ok) return ($("#tk-erreur").textContent = r.message || "Échec.");
    fenetreTicket(client, id);
    if (r.email === "echec") $("#tk-erreur").textContent = "Réponse gardée, mais l'email n'est pas parti (réglages SMTP). La personne la verra dans son RecipeLog.";
    else if (r.email === null) $("#tk-erreur").textContent = "Réponse gardée. Emails pas réglés : la personne la verra dans son RecipeLog.";
  });
  $("#tk-clore")?.addEventListener("click", async () => {
    await actionSupport(t, "fermer");
    fenetreTicket(client, id);
  });
  $("#tk-rouvrir")?.addEventListener("click", async () => {
    await actionSupport(t, "rouvrir");
    fenetreTicket(client, id);
  });
  $("#tk-note-ok").addEventListener("click", async (ev) => {
    const r = await actionSupport(t, "note", { texte: $("#tk-note").value });
    ev.target.textContent = r.ok ? "Gardée ✓" : "Échec";
  });
}

// ------------------------------------------------------------ maintenance et messages (lot 6)
const quandFr = (iso) => new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const nomsCibles = (c) => (c.includes("*") ? `Tous les clients${c.includes("vitrine") ? " + vitrine" : ""}` : c.map((x) => (x === "vitrine" ? "vitrine" : x)).join(", "));
const ETATS_MAINT = { "en-cours": ["En cours", "ko"], prevue: ["Prévue", "prog"], finie: ["Finie", "ok"] };

// Choix des cibles : « Tous les clients » ou une liste, plus la vitrine si permise.
function champCibles(id, vitrine) {
  const cases = CLIENTS.map((c) => `<label class="case"><input type="checkbox" name="${id}" value="${e(c.nom)}"> ${e(c.nom)}</label>`).join("");
  return `<div class="champ"><label>Pour qui ${aide(`${id}-a`, vitrine ? "« Tous les clients » vise aussi ceux créés plus tard. Le site vitrine se coche à part (recipelog.cc). Toi (équipe RecipeLog), tu entres toujours, même en maintenance." : "« Tous les clients » vise aussi ceux créés plus tard. L'email part à chaque compte actif de leur équipe, un par un (personne ne voit les autres adresses).")}
    <div class="cibles"><label class="case"><input type="checkbox" name="${id}" value="*" checked> <b>Tous les clients</b></label>${vitrine ? `<label class="case"><input type="checkbox" name="${id}" value="vitrine"> Site vitrine</label>` : ""}${cases}</div></div>`;
}
const lireCibles = (id) => [...document.querySelectorAll(`input[name="${id}"]:checked`)].map((i) => i.value);
// Date de <input type="datetime-local"> (heure de ton navigateur) → ISO ; vide → null.
const isoLocal = (v) => (v ? new Date(v).toISOString() : null);
const pourChamp = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function afficherAnnonces() {
  const zone = $("#annonces");
  if (!ANNONCES) {
    zone.innerHTML = `<div class="vide">Indisponible (le moteur ne répond pas).</div>`;
    return;
  }
  const maint = ANNONCES.maintenances
    .sort((a, b) => a.debut.localeCompare(b.debut))
    .map((m) => {
      const [et, cl] = ETATS_MAINT[m.etat] ?? [m.etat, "acc"];
      return `<article class="demande${m.etat === "finie" ? " traitee" : ""}" data-maint="${e(m.id)}"><div><span class="etiquette ${cl}">${e(et)}</span> <b>${e(nomsCibles(m.cibles))}</b>
        <small>${e(quandFr(m.debut))} → ${m.fin ? e(quandFr(m.fin)) : "jusqu'à « Terminer »"}${m.etat === "prevue" ? ` · préavis ${m.preavisHeures} h avant${m.emailPreavis ? (m.preavisEnvoye ? " · email envoyé" : " · email prévu") : " · sans email"}` : ""}</small><p>${e(m.message)}</p></div>
        ${m.etat === "finie" ? "" : `<div class="actions">${m.etat === "en-cours" ? `<button class="btn petit principal" type="button" data-m="terminer">Terminer</button>` : `<button class="btn petit danger" type="button" data-m="annuler">Annuler</button>`}</div>`}</article>`;
    })
    .join("");
  const band = ANNONCES.bandeaux
    .map(
      (b) => `<article class="demande" data-band="${e(b.id)}"><div><span class="etiquette ${b.niveau === "alerte" ? "ko" : "acc"}">${b.niveau === "alerte" ? "Important" : "Info"}</span> <b>${e(nomsCibles(b.cibles))}</b>
        <small>${b.jusqua ? `jusqu'au ${e(quandFr(b.jusqua))}` : "sans fin"}</small><p>${e(b.texte)}</p></div>
        <div class="actions"><button class="btn petit" type="button" data-b="retirer">Retirer</button></div></article>`,
    )
    .join("");
  const env = ANNONCES.envois
    .slice(0, 8)
    .map(
      (l) => `<div class="ligne"><time>${heureFr(l.date)}</time><span class="qui">${e(l.qui)}</span><span>${l.raison === "preavis" ? "Préavis de maintenance" : `« ${e(l.sujet)} »`} → <b>${e(nomsCibles(l.cibles))}</b> : ${l.envoyes} envoyé${l.envoyes > 1 ? "s" : ""}${l.echecs ? ` <span class="etiquette ko">${l.echecs} échec${l.echecs > 1 ? "s" : ""}</span>` : ""}</span><span></span></div>`,
    )
    .join("");
  zone.innerHTML = `<div class="barre serree">
      <button class="btn principal" type="button" id="an-maint">Programmer une maintenance</button>
      <button class="btn" type="button" id="an-message">Écrire aux clients</button>
      <button class="btn" type="button" id="an-bandeau">Nouveau bandeau</button>
      <button class="aide" type="button" data-aide="an-a" aria-label="Aide">?</button></div>
    <p class="texte-aide" id="an-a"><b>Maintenance</b> : pendant la plage choisie, les RecipeLog visés (ou la vitrine) affichent « Petite pause technique » ; toi, tu entres quand même. Avant, un bandeau prévient dans l'appli et un email part aux équipes (préavis). À la fin, tout se rouvre tout seul. <b>Écrire aux clients</b> : un email à chaque compte des clients choisis, avec des modèles (incident, maintenance), et si tu veux le même texte en bandeau dans l'appli. <b>Bandeau</b> : un message en haut de leur RecipeLog, que chacun peut fermer.</p>
    <h3 class="titre-demandes">Maintenances</h3>
    <div class="demandes">${maint || `<div class="vide">Aucune maintenance prévue.</div>`}</div>
    <h3 class="titre-demandes">Bandeaux dans l'appli</h3>
    <div class="demandes">${band || `<div class="vide">Aucun bandeau.</div>`}</div>
    <h3 class="titre-demandes">Derniers envois d'emails ${ANNONCES.email ? "" : `<span class="etiquette pause">emails pas réglés</span>`}</h3>
    <section class="journal">${env || `<div class="ligne"><span>Aucun envoi pour l'instant.</span></div>`}</section>`;
  $("#an-maint").addEventListener("click", fenetreMaintenance);
  $("#an-message").addEventListener("click", () => fenetreMessage());
  $("#an-bandeau").addEventListener("click", fenetreBandeau);
  zone.querySelectorAll("[data-m]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (b.dataset.m === "annuler" && b.dataset.confirme !== "1") {
        b.dataset.confirme = "1";
        b.textContent = "Confirmer";
        return;
      }
      b.disabled = true;
      await api("POST", `/annonces/${b.dataset.m}/${b.closest("[data-maint]").dataset.maint}`);
      charger();
    }),
  );
  zone.querySelectorAll("[data-b]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      await api("POST", `/annonces/retirer-bandeau/${b.closest("[data-band]").dataset.band}`);
      charger();
    }),
  );
}

function fenetreMaintenance() {
  const demain = new Date(Date.now() + 86400000);
  demain.setHours(22, 0, 0, 0);
  const fin = new Date(demain.getTime() + 3600000);
  ouvrir(
    "Programmer une maintenance",
    `<form id="f-maint" novalidate>
      ${champCibles("mt-c", true)}
      <div class="champ"><label class="case"><input type="checkbox" id="mt-now"> Tout de suite ${aide("mt-a-now", "Bascule maintenant, sans préavis. Pratique pour une intervention urgente : tu cliqueras sur « Terminer » quand c'est fini.")}</div>
      <div class="deux" id="mt-dates">
        <div class="champ"><label for="mt-debut">Début ${aide("mt-a-deb", "Heure de ton navigateur (France). À cette heure, la page d'attente s'affiche toute seule.")}<input id="mt-debut" type="datetime-local" value="${pourChamp(demain)}"></div>
        <div class="champ"><label for="mt-fin">Fin ${aide("mt-a-fin", "À cette heure, les sites se rouvrent tout seuls. Laisser vide : ouvert jusqu'à ce que tu cliques « Terminer ».")}<input id="mt-fin" type="datetime-local" value="${pourChamp(fin)}"></div>
      </div>
      <div class="champ"><label for="mt-msg">Message affiché ${aide("mt-a-msg", "Sur la page d'attente, dans le bandeau de préavis et dans l'email. Phrase simple, sans détail technique.")}
        <textarea id="mt-msg" rows="3" maxlength="1000">Nous installons une mise à jour de RecipeLog. Le site revient très vite, avec toutes tes recettes.</textarea></div>
      <div class="deux" id="mt-pre">
        <div class="champ"><label for="mt-h">Préavis ${aide("mt-a-h", "Combien d'heures avant le début le bandeau apparaît dans l'appli et l'email part. 24 h, c'est bien.")}<div class="suffixe"><input id="mt-h" type="number" min="1" max="168" value="24"><span>heures avant</span></div></div>
        <div class="champ"><label class="case"><input type="checkbox" id="mt-email" checked> Prévenir aussi par email ${aide("mt-a-em", "Un email à chaque compte actif des clients visés, au moment du préavis.")}</div>
      </div>
      <p class="erreur" id="mt-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Programmer</button></div>
    </form>`,
    charger,
  );
  $("#mt-now").addEventListener("change", (ev) => {
    $("#mt-debut").disabled = ev.target.checked;
    $("#mt-pre").classList.toggle("cache", ev.target.checked);
    if (ev.target.checked) $("#mt-fin").value = "";
  });
  $("#f-maint").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const maintenant = $("#mt-now").checked;
    const corps = {
      cibles: lireCibles("mt-c"),
      debut: maintenant ? null : isoLocal($("#mt-debut").value),
      fin: isoLocal($("#mt-fin").value),
      message: $("#mt-msg").value,
      preavisHeures: Number($("#mt-h").value || 24),
      emailPreavis: !maintenant && $("#mt-email").checked,
    };
    if (!corps.cibles.length) return ($("#mt-erreur").textContent = "Choisis au moins une cible.");
    if (!maintenant && !corps.debut) return ($("#mt-erreur").textContent = "Choisis le début, ou coche « Tout de suite ».");
    $("#mt-erreur").textContent = "Enregistrement…";
    const r = await api("POST", "/annonces/maintenance", corps);
    if (!r.ok) return ($("#mt-erreur").textContent = r.message || "Échec.");
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Programmée</p><p class="sub">${maintenant ? "Les sites visés affichent maintenant la page d'attente (dans 30 secondes au plus). Toi, tu entres toujours." : "Le bandeau et l'email de préavis partiront tout seuls, puis la bascule et la réouverture se feront à l'heure dite."}</p>`;
  });
}

const MODELES = {
  incident: ["RecipeLog : incident en cours", "Bonjour,\n\nRecipeLog rencontre en ce moment un problème : certaines pages peuvent être lentes ou ne pas s'ouvrir. Nous sommes dessus et te tenons au courant.\n\nToutes tes recettes et tes données sont en sécurité.", "Incident en cours : RecipeLog peut être lent ou indisponible. Nous sommes dessus.", "alerte"],
  resolu: ["RecipeLog : incident résolu", "Bonjour,\n\nLe problème de tout à l'heure est réglé : RecipeLog marche de nouveau normalement. Merci de ta patience.\n\nSi quelque chose te semble encore bizarre, écris-nous depuis Réglages → Signaler un problème.", "Incident résolu : RecipeLog marche de nouveau normalement.", "info"],
  nouveaute: ["RecipeLog : du nouveau", "Bonjour,\n\nRecipeLog vient d'être mis à jour. Voici ce qui change :\n\n- \n\nTu retrouves le détail dans Réglages → Version et nouveautés.", "Mise à jour de RecipeLog : découvre les nouveautés dans Réglages → Version et nouveautés.", "info"],
  libre: ["", "Bonjour,\n\n", "", "info"],
};
function fenetreMessage(modele = "incident") {
  ouvrir(
    "Écrire aux clients",
    `<form id="f-msg" novalidate>
      ${champCibles("ms-c", false)}
      <div class="champ"><label for="ms-mod">Modèle ${aide("ms-a-mod", "Remplit le sujet et le texte : tu peux tout changer ensuite.")}
        <select id="ms-mod"><option value="incident">Incident en cours</option><option value="resolu">Incident résolu</option><option value="nouveaute">Nouveautés</option><option value="libre">Message libre</option></select></div>
      <div class="champ"><label for="ms-sujet">Sujet</label><input id="ms-sujet" type="text" maxlength="200"></div>
      <div class="champ"><label for="ms-texte">Message ${aide("ms-a-txt", "Texte simple. La signature « L'équipe RecipeLog » et l'adresse du RecipeLog du client sont ajoutées en bas.")}<textarea id="ms-texte" rows="7" maxlength="10000"></textarea></div>
      <div class="champ"><label class="case"><input type="checkbox" id="ms-band"> Aussi en bandeau dans l'appli ${aide("ms-a-band", "Le texte court ci-dessous s'affiche en haut de leur RecipeLog pendant le nombre de jours choisi.")}</div>
      <div class="cache" id="ms-bandeau">
        <div class="champ"><label for="ms-btexte">Texte du bandeau</label><input id="ms-btexte" type="text" maxlength="300"></div>
        <div class="champ"><label for="ms-jours">Pendant</label><div class="suffixe"><input id="ms-jours" type="number" min="1" max="90" value="3"><span>jours</span></div></div>
      </div>
      <p class="erreur" id="ms-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Envoyer</button></div>
    </form>`,
    charger,
  );
  const remplir = (m) => {
    const [s, t, b] = MODELES[m];
    $("#ms-sujet").value = s;
    $("#ms-texte").value = t;
    $("#ms-btexte").value = b;
  };
  $("#ms-mod").value = modele;
  remplir(modele);
  $("#ms-mod").addEventListener("change", (ev) => remplir(ev.target.value));
  $("#ms-band").addEventListener("change", (ev) => $("#ms-bandeau").classList.toggle("cache", !ev.target.checked));
  $("#f-msg").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const corps = {
      cibles: lireCibles("ms-c"),
      sujet: $("#ms-sujet").value,
      texte: $("#ms-texte").value,
      bandeau: $("#ms-band").checked,
      texteBandeau: $("#ms-btexte").value,
      jours: Number($("#ms-jours").value || 3),
      niveau: MODELES[$("#ms-mod").value][3],
    };
    if (!corps.cibles.length) return ($("#ms-erreur").textContent = "Choisis au moins un client.");
    if (corps.sujet.trim().length < 3 || corps.texte.trim().length < 3) return ($("#ms-erreur").textContent = "Écris un sujet et un message.");
    if (corps.bandeau && corps.texteBandeau.trim().length < 3) return ($("#ms-erreur").textContent = "Écris le texte du bandeau.");
    const qui = corps.cibles.includes("*") ? "tous tes clients" : corps.cibles.join(", ");
    const b = ev.submitter;
    if (b.dataset.confirme !== "1") {
      b.dataset.confirme = "1";
      b.textContent = `Confirmer l'envoi à ${qui}`;
      return;
    }
    b.disabled = true;
    const r = await api("POST", "/annonces/message", corps);
    if (!r.ok) {
      b.disabled = false;
      return ($("#ms-erreur").textContent = r.message || "Échec.");
    }
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Envoi lancé</p><p class="sub">${e(r.sortie)}</p>`;
  });
}

function fenetreBandeau() {
  ouvrir(
    "Nouveau bandeau",
    `<form id="f-band" novalidate>
      ${champCibles("bd-c", false)}
      <div class="champ"><label for="bd-texte">Texte ${aide("bd-a-txt", "Une phrase courte, affichée en haut de chaque page de leur RecipeLog. Chacun peut la fermer avec la croix (elle ne revient pas sur cet appareil).")}<input id="bd-texte" type="text" maxlength="300" placeholder="Nouveau : les fiches de vente arrivent la semaine prochaine !"></div>
      <div class="deux">
        <div class="champ"><label for="bd-niveau">Couleur</label><select id="bd-niveau"><option value="info">Information</option><option value="alerte">Important (rouge)</option></select></div>
        <div class="champ"><label for="bd-jours">Pendant ${aide("bd-a-j", "Le bandeau disparaît tout seul après ce nombre de jours. Tu peux aussi le retirer avant.")}<div class="suffixe"><input id="bd-jours" type="number" min="1" max="90" value="7"><span>jours</span></div></div>
      </div>
      <p class="erreur" id="bd-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Afficher</button></div>
    </form>`,
    charger,
  );
  $("#f-band").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const corps = { cibles: lireCibles("bd-c"), texte: $("#bd-texte").value, niveau: $("#bd-niveau").value, jours: Number($("#bd-jours").value || 7) };
    if (!corps.cibles.length) return ($("#bd-erreur").textContent = "Choisis au moins un client.");
    if (corps.texte.trim().length < 3) return ($("#bd-erreur").textContent = "Écris le texte.");
    const r = await api("POST", "/annonces/bandeau", corps);
    if (!r.ok) return ($("#bd-erreur").textContent = r.message || "Échec.");
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Affiché</p><p class="sub">Le bandeau apparaît dans leur RecipeLog d'ici 30 secondes.</p>`;
  });
}

// « Tous les clients » coché : les autres cases ne servent à rien.
document.addEventListener("change", (ev) => {
  const i = ev.target;
  if (!(i instanceof HTMLInputElement) || i.type !== "checkbox" || !i.closest(".cibles")) return;
  const toutes = [...document.querySelectorAll(`input[name="${i.name}"]`)];
  if (i.value === "*" && i.checked) toutes.forEach((x) => x.value !== "*" && x.value !== "vitrine" && (x.checked = false));
  else if (i.value !== "*" && i.value !== "vitrine" && i.checked) toutes.forEach((x) => x.value === "*" && (x.checked = false));
});


// ------------------------------------------------------------ lecture des factures par IA (lot 7)
const nombreFr = (n) => Number(n || 0).toLocaleString("fr-FR");
const dollars = (n) => `${Number(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

function afficherIA() {
  const zone = $("#ia");
  if (!IA || !DROITS) {
    zone.innerHTML = `<div class="vide">Indisponible (le moteur ne répond pas).</div>`;
    return;
  }
  const def = DROITS.defauts;
  // Comment ce client fait lire ses factures et mercuriales, d'après sa fiche.
  const analyse = (nom) => {
    const la = (m) => DROITS.clients[nom]?.modules.includes(m) && !manque(DROITS.clients[nom].modules, m);
    return la("ia") ? (la("mcp") ? "IA et Claude" : "IA") : la("mcp") ? "Claude" : "à la main";
  };
  const noms = [...new Set([...CLIENTS.map((c) => c.nom), ...Object.keys(IA.usage)])].sort();
  let total = { lectures: 0, cout: 0 };
  const lignes = noms
    .map((nom) => {
      const u = IA.usage[nom] ?? { mois: { lectures: 0, entree: 0, sortie: 0, cout: 0 }, precedent: { lectures: 0, cout: 0 } };
      const f = DROITS.clients[nom]?.limites ?? {};
      const limite = lecturesDe(nom);
      const attente = f.facturesAttente ?? def.facturesAttente;
      total = { lectures: total.lectures + u.mois.lectures, cout: total.cout + u.mois.cout };
      const pct = limite > 0 ? Math.min(100, Math.round((u.mois.lectures / limite) * 100)) : 0;
      const plein = limite > 0 && u.mois.lectures >= limite;
      return `<tr><td><b>${e(nom)}</b></td>
        <td>${limite === 0 ? `<span class="etiquette pause">coupée</span>` : `${nombreFr(u.mois.lectures)} / ${nombreFr(limite)} ${plein ? `<span class="etiquette ko">plein</span>` : ""}<div class="jauge"><span class="j${pct > 0 ? Math.max(5, Math.round(pct / 5) * 5) : 0}"></span></div>`}</td>
        <td>${analyse(nom)}</td>
        <td>${attente === 0 ? `<span class="etiquette pause">coupées</span>` : `${nombreFr(attente)} · ${nombreFr(f.facturesPages ?? def.facturesPages)} p.`}</td>
        <td>${nombreFr(u.mois.entree)} / ${nombreFr(u.mois.sortie)}</td>
        <td>${dollars(u.mois.cout)}${u.mois.ratees ? `<small>dont ${nombreFr(u.mois.ratees)} ratée${u.mois.ratees > 1 ? "s" : ""} : ${dollars(u.mois.coutRate)}</small>` : ""}</td>
        <td>${nombreFr(u.precedent.lectures)} · ${dollars(u.precedent.cout)}</td>
        <td>${DROITS.clients[nom] && CLIENTS.some((c) => c.nom === nom) ? `<a class="btn petit" href="#client/${e(nom)}/modules">Régler</a>` : ""}</td></tr>`;
    })
    .join("");
  zone.innerHTML = `<div class="barre serree">
      <span class="etiquette ${IA.cle ? "ok" : "pause"}">${IA.cle ? `IA de la plateforme : ${e(nomModeleIA(IA.cleInfo))}${IA.cleInfo?.fin ? ` (clé ${e(IA.cleInfo.fin)})` : IA.cleInfo?.source === "installation" ? " (clé de l'installation)" : ""}` : "Pas de clé d'IA : les clients doivent mettre la leur"}</span>
      <button class="btn${IA.cle ? "" : " principal"}" type="button" id="ia-cle">${IA.cle ? "Changer l'IA ou la clé" : "Mettre une clé d'IA"}</button>
      <span class="sub">Par défaut : <b>${nombreFr(def.lectures)}</b> lectures par mois, <b>${nombreFr(def.facturesAttente)}</b> documents en attente, <b>${nombreFr(def.facturesPages)}</b> pages par facture</span>
      <button class="btn" type="button" id="ia-defaut">Changer le défaut</button>
      <button class="aide" type="button" data-aide="ia-a" aria-label="Aide">?</button></div>
    <p class="texte-aide" id="ia-a">Dans leur RecipeLog, tes clients prennent une facture en photo ou en PDF et l'IA la recopie en lignes de prix à vérifier. Avec ta clé d'IA (Claude, Gemini ou ChatGPT, bouton « Mettre une clé d'IA » ou « Changer l'IA ou la clé »), chaque lecture compte dans leur quota du mois, remis à zéro le 1er. « Régler » ouvre l'onglet Modules du client : c'est là que se choisissent la lecture par IA, Claude et leurs limites. Le coût est une estimation, au prix du modèle utilisé au moment de chaque lecture (réglé dans « Changer l'IA ou la clé ») ; les lectures d'avant ce réglage sont estimées au prix de Claude Opus 5.5. « Ratée » : l'IA s'est arrêtée avant la fin (document trop long, coupure). Le client n'est pas décompté, mais le fournisseur d'IA te la facture quand même : elle est comprise dans le coût. Colonne « Factures en photo » : avec « Nouvelle facture », le client prend une facture en photo depuis son téléphone et peut la garder « à traiter » pour plus tard ; le premier nombre dit combien peuvent attendre en même temps (0 = fonction coupée), le second combien de pages (photos) par facture. Ces photos prennent de la place sur la machine jusqu'à ce qu'elles soient lues. Colonne « Lues par » : ce que sa fiche comprend. « IA » : l'IA de la plateforme, dans son quota. « Claude » : il garde ses documents « à traiter » et les fait remplir par Claude avec le connecteur RecipeLog. « IA et Claude » : il a les deux et choisit à chaque dépôt.</p>
    <div class="tableau-sante"><table><thead><tr><th>Client</th><th>Lectures ce mois-ci (${e(IA.mois)})</th><th>Lues par</th><th>Factures en photo</th><th>Jetons lus / écrits</th><th>Coût estimé</th><th>Mois dernier</th><th></th></tr></thead>
    <tbody>${lignes || `<tr><td colspan="8">Aucun client.</td></tr>`}</tbody>
    <tfoot><tr><td>Total</td><td>${nombreFr(total.lectures)}</td><td></td><td></td><td></td><td>${dollars(total.cout)}</td><td></td><td></td></tr></tfoot></table></div>`;
  $("#ia-defaut").addEventListener("click", fenetreDefautsIA);
  $("#ia-cle").addEventListener("click", fenetreCleIA);
}

// IA de la plateforme : choix de l'IA (Claude, Gemini, ChatGPT), du modèle et de la clé.
// Le moteur essaie la clé et le modèle chez le fournisseur avant de les garder. La clé ne
// revient jamais dans le navigateur (seulement ses 4 derniers caractères).
function nomModeleIA(info) {
  if (!info?.fournisseur) return "";
  const f = IA.proposees?.[info.fournisseur];
  const m = f?.modeles.find((x) => x.id === info.modele);
  return m ? m.nom : `${f?.nom.split(" ")[0] ?? info.fournisseur} ${info.modele}`;
}
const prixFr = (n) => Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 3 });

function fenetreCleIA() {
  const info = IA.cleInfo ?? { source: null };
  const P = IA.proposees ?? {};
  const depuis = info.depuis ? new Date(info.depuis).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : null;
  const actuelle =
    info.source === "panel"
      ? `<p class="sub">En ce moment : <b>${e(nomModeleIA(info))}</b>, clé <b>${e(info.fin)}</b>${depuis ? `, mise le ${e(depuis)}` : ""}.${info.installationAussi ? " Si tu la retires, la clé Claude mise à l'installation reprend." : ""}</p>`
      : info.source === "installation"
        ? `<p class="sub">En ce moment : la clé Claude mise à l'installation (IA_ANTHROPIC_CLE). Ce que tu règles ici passe avant elle.</p>`
        : `<p class="sub">Aucune clé pour l'instant : aucun client ne peut lire ses factures par IA.</p>`;
  let four = info.fournisseur && P[info.fournisseur] ? info.fournisseur : "anthropic";
  const choixIA = Object.entries(P)
    .map(([id, f]) => `<label class="choix-ia"><input type="radio" name="ia-four" value="${id}" ${id === four ? "checked" : ""}> ${e(f.nom)}</label>`)
    .join("");
  ouvrir(
    "IA de la plateforme",
    `<form id="f-cle" novalidate autocomplete="off">
      ${actuelle}
      <div class="champ"><label>IA ${aide("ia-a-four", "L'IA qui lit les factures de tous tes clients. Les trois marchent avec les photos et les PDF. Les lectures sont payées sur ton compte chez ce fournisseur : mets-y une limite de dépense. Le prix de chaque modèle est écrit à côté de son nom. Une facture d'une page fait de l'ordre de 2 000 à 5 000 jetons lus. Essaie une vraie facture après avoir changé : les modèles les moins chers se trompent plus souvent sur une photo floue.")}
        <div class="choix-ia-liste">${choixIA}</div></div>
      <div class="champ"><label for="ia-modele">Modèle ${aide("ia-a-mod", "Choisis dans la liste, ou écris le nom exact d'un autre modèle du même fournisseur. Le panel vérifie chez le fournisseur qu'il existe avant de le garder.")}
        <select id="ia-modele"></select>
        <input id="ia-modele-autre" type="text" spellcheck="false" autocapitalize="off" placeholder="nom exact du modèle" hidden></div>
      <div class="champ"><label for="ia-cle-champ">Clé <span id="ia-cle-nom"></span> ${aide("ia-a-cle", "La clé d'API du fournisseur choisi. Claude : platform.claude.com → API keys (commence par « sk-ant- »). Gemini : aistudio.google.com → Get API key (commence par « AQ. » ou, pour les anciennes, « AIza »). ChatGPT : platform.openai.com → API keys (commence par « sk- »). Elle est essayée avant d'être gardée, rangée sur le serveur (lisible par la passerelle seule) et ne s'affiche plus jamais en entier. Laisse vide pour garder la clé déjà mise et changer seulement de modèle.")}
        <input id="ia-cle-champ" type="password" spellcheck="false" autocapitalize="off" autocomplete="new-password">
        <p class="sub"><a id="ia-cle-ou" target="_blank" rel="noopener">Où trouver cette clé ↗</a></p></div>
      <div class="champ"><label>Prix (dollars par million de jetons) ${aide("ia-a-prix", "Sert seulement à estimer le coût dans le tableau. Il est rempli avec le prix connu du modèle choisi ; vérifie-le sur la page des prix du fournisseur et corrige-le s'il a changé.")}
        <div class="deux"><div class="suffixe"><input id="ia-prix-e" type="number" min="0" step="0.01"><span>lus</span></div><div class="suffixe"><input id="ia-prix-s" type="number" min="0" step="0.01"><span>écrits</span></div></div></div>
      <div class="champ"><label class="case"><input id="ia-change" type="checkbox"> Le prix change à une date ${aide("ia-a-change", "Quand le fournisseur annonce un nouveau prix (la fin d'un prix de lancement, par exemple), écris la date et les nouveaux prix : le coût les suit tout seul à partir de ce jour-là. Les lectures d'avant gardent l'ancien prix.")}
        <div id="ia-change-zone" hidden><label for="ia-change-des">À partir du</label><input id="ia-change-des" type="date">
          <div class="deux"><div class="suffixe"><input id="ia-change-e" type="number" min="0" step="0.01" aria-label="Nouveau prix des jetons lus"><span>lus</span></div><div class="suffixe"><input id="ia-change-s" type="number" min="0" step="0.01" aria-label="Nouveau prix des jetons écrits"><span>écrits</span></div></div></div></div>
      <p class="erreur" id="ia-cle-erreur"></p>
      <div class="pied">${info.source === "panel" ? `<button class="btn danger" type="button" id="ia-cle-retirer">Retirer la clé</button>` : ""}<button class="btn principal" type="submit" id="ia-cle-ok">Essayer et enregistrer</button></div>
    </form>`,
    charger,
  );
  const sel = $("#ia-modele");
  const autre = $("#ia-modele-autre");
  const remplirPrix = () => {
    const m = P[four]?.modeles.find((x) => x.id === sel.value);
    const garde = info.source === "panel" && four === info.fournisseur && sel.value === info.modele && info.prix ? info.prix : null;
    const p = garde ?? m?.prix ?? null;
    $("#ia-prix-e").value = p ? p.entree : "";
    $("#ia-prix-s").value = p ? p.sortie : "";
    const apres = p?.ensuite ?? null;
    $("#ia-change").checked = Boolean(apres);
    $("#ia-change-zone").hidden = !apres;
    $("#ia-change-des").value = apres?.des ?? "";
    $("#ia-change-e").value = apres?.entree ?? "";
    $("#ia-change-s").value = apres?.sortie ?? "";
  };
  const remplir = () => {
    const f = P[four];
    const actuelMod = info.fournisseur === four ? info.modele : null;
    const connu = f.modeles.some((m) => m.id === actuelMod);
    sel.innerHTML =
      f.modeles.map((m) => `<option value="${e(m.id)}">${e(m.nom)} : ${e(m.note)} (${prixFr(m.prix.entree)} $ / ${prixFr(m.prix.sortie)} $)</option>`).join("") +
      `<option value="">Autre modèle…</option>`;
    sel.value = actuelMod && connu ? actuelMod : actuelMod ? "" : f.modeles[0].id;
    autre.hidden = sel.value !== "";
    autre.value = actuelMod && !connu ? actuelMod : "";
    $("#ia-cle-nom").textContent = f.nom.split(" ")[0];
    $("#ia-cle-ou").href = f.ou;
    const memeIA = info.source === "panel" && info.fournisseur === four;
    $("#ia-cle-champ").value = "";
    $("#ia-cle-champ").placeholder = memeIA ? `vide = garder la clé ${info.fin}` : four === "anthropic" ? "sk-ant-…" : four === "openai" ? "sk-…" : "AQ.… ou AIza…";
    remplirPrix();
  };
  remplir();
  $("#f-cle").querySelectorAll("[name=ia-four]").forEach((r) =>
    r.addEventListener("change", () => {
      four = r.value;
      remplir();
    }),
  );
  $("#ia-change").addEventListener("change", (ev) => ($("#ia-change-zone").hidden = !ev.target.checked));
  sel.addEventListener("change", () => {
    autre.hidden = sel.value !== "";
    remplirPrix();
  });
  const fini = (r, texte) => {
    IA = r;
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">${e(texte)}</p>${r.avertissement ? `<p class="sub">${e(r.avertissement)}</p>` : ""}<p class="sub">Pris en compte tout de suite, sans redémarrer.${r.cleInfo?.fournisseur && r.cleInfo.fournisseur !== "anthropic" ? " Les sites de tes clients doivent être à jour pour lire avec cette IA." : ""}</p>`;
  };
  $("#f-cle").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const cle = $("#ia-cle-champ").value.trim();
    const modele = sel.value || autre.value.trim();
    if (!modele) return ($("#ia-cle-erreur").textContent = "Écris le nom du modèle.");
    const pe = $("#ia-prix-e").value.trim();
    const ps = $("#ia-prix-s").value.trim();
    const prix = pe !== "" && ps !== "" ? { entree: Number(pe), sortie: Number(ps), ensuite: null } : null;
    if (prix && $("#ia-change").checked) {
      const [des, ae, as] = ["#ia-change-des", "#ia-change-e", "#ia-change-s"].map((x) => $(x).value.trim());
      if (!des || ae === "" || as === "") return ($("#ia-cle-erreur").textContent = "Changement de prix : remplis la date et les deux nouveaux prix.");
      prix.ensuite = { des, entree: Number(ae), sortie: Number(as) };
    }
    $("#ia-cle-ok").disabled = true;
    $("#ia-cle-erreur").textContent = "Essai de la clé et du modèle…";
    let r;
    try {
      r = await api("POST", "/ia/cle", { fournisseur: four, modele, cle, prix });
    } catch {
      r = { message: "Le panel ne répond pas. Réessaie." };
    }
    $("#ia-cle-ok").disabled = false;
    if (!r.usage) return ($("#ia-cle-erreur").textContent = r.message || "Échec.");
    fini(r, "Enregistré");
  });
  const retirer = $("#ia-cle-retirer");
  if (retirer)
    retirer.addEventListener("click", async () => {
      if (retirer.dataset.sur !== "1") {
        retirer.dataset.sur = "1";
        retirer.textContent = "Sûr ? Cliquer encore pour retirer";
        return;
      }
      const r = await api("POST", "/ia/cle", { cle: null });
      if (!r.usage) return ($("#ia-cle-erreur").textContent = r.message || "Échec.");
      fini(r, "Clé retirée");
    });
}

/** Nombres donnés aux clients dont la fiche n'en a pas un à elle. */
function fenetreDefautsIA() {
  const champ = (id, nom, texte, unite, valeur, min, max) => `<div class="champ"><label for="${id}">${nom} ${aide(`${id}-a`, texte)}
        <div class="suffixe"><input id="${id}" type="number" min="${min}" max="${max}" step="1" value="${valeur}"><span>${unite}</span></div></div>`;
  const d = DROITS.defauts;
  ouvrir(
    "Factures et IA : par défaut",
    `<form id="f-ia" novalidate>
      <p class="sub">Pour chaque client dont la fiche (onglet Modules) laisse ces cases vides.</p>
      ${champ("ia-limite", "Lectures par mois", "Une lecture = une facture ou une mercuriale lue par l'IA de la plateforme. 0 = aucune.", "par mois", d.lectures, 0, 100000)}
      ${champ("ia-attente", "Documents en attente", "Factures prises en photo (« Nouvelle facture ») et gardées « à traiter » en même temps, en attendant d'être lues par l'IA ou remplies par Claude. Une fois la liste pleine, le client doit en analyser ou en supprimer avant d'en ajouter. 0 = bouton « Nouvelle facture » coupé.", "documents", d.facturesAttente, 0, 10000)}
      ${champ("ia-pages", "Pages par facture", "Nombre de photos qu'on peut prendre pour une seule facture (une par page), de 1 à 20. Elles sont réduites dans le téléphone avant l'envoi (300 à 700 Ko chacune) et réunies en un PDF une fois la facture enregistrée.", "pages", d.facturesPages, 1, 20)}
      <p class="erreur" id="ia-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Enregistrer</button></div>
    </form>`,
    charger,
  );
  $("#f-ia").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const [lectures, attente, pages] = ["#ia-limite", "#ia-attente", "#ia-pages"].map((id) => ($(id).value.trim() === "" ? NaN : Number($(id).value)));
    if (![lectures, attente, pages].every(Number.isInteger)) return ($("#ia-erreur").textContent = "Remplis les trois cases avec des nombres entiers.");
    const r = await api("POST", "/ia/defauts", { lectures, attente, pages });
    if (!r.fiches) return ($("#ia-erreur").textContent = r.message || "Échec.");
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Enregistré</p><p class="sub">Pris en compte tout de suite pour les clients sans nombre à eux.</p>`;
  });
}

// ------------------------------------------------------------ vente (lot 8)
const PAGES_VENTE = { tarifs: "Tarifs", "mentions-legales": "Mentions légales", cgv: "CGV", confidentialite: "Confidentialité", "sous-traitance": "Sous-traitance (RGPD)" };
const euros = (n) => (n == null ? "sur devis" : `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} € / mois`);

// ------------------------------------------------------------ formules (vente.mjs et droits.mjs)
const clientsDeFormule = (id) => CLIENTS.filter((c) => (DROITS.clients[c.nom]?.formule ?? null) === id).map((c) => c.nom);
function afficherFormules() {
  const zone = $("#formules");
  if (!VENTE || !DROITS) {
    zone.innerHTML = `<div class="vide">Indisponible (le moteur ne répond pas).</div>`;
    return;
  }
  const suivie = (noms) => (noms.length ? `${noms.length} client${noms.length > 1 ? "s" : ""} : ${noms.map((n) => `<a href="#client/${e(n)}/modules">${e(n)}</a>`).join(", ")}` : "Aucun client");
  const libres = clientsDeFormule(null);
  zone.innerHTML = `${VENTE.offres
    .map(
      (o, i) => `<article class="formule"><div class="formule-t"><h3>${e(o.nom)}</h3><b class="prix">${o.prix == null && !o.visible ? "sans prix" : e(euros(o.prix))}</b>
      <span class="etiquette ${o.visible ? "ok" : ""}">${o.visible ? "sur la page Tarifs" : "cachée"}</span>${VENTE.essaiFormule === o.id ? ` <span class="etiquette acc">pour les essais</span>` : ""}
      <span class="droite">${i ? `<button class="ib" type="button" data-fo-monter="${e(o.id)}" aria-label="Monter ${e(o.nom)}">${ic("chevu", "s16")}</button>` : ""}<button class="btn petit" type="button" data-fo="${e(o.id)}">Modifier</button></span></div>
      ${o.texte ? `<p>${e(o.texte)}</p>` : ""}<p class="sub">${e(comprend(o).replace(/^./, (x) => x.toUpperCase()))}.</p>
      <p class="sub">${suivie(clientsDeFormule(o.id))}</p></article>`,
    )
    .join("")}${libres.length ? `<p class="sub">À la carte, sans formule : ${libres.map((n) => `<a href="#client/${e(n)}/modules">${e(n)}</a>`).join(", ")}.</p>` : ""}`;
  $("#options").innerHTML =
    VENTE.options
      .map(
        (o) => `<article class="formule"><div class="formule-t"><h3>${e(o.nom)}</h3><b class="prix">${o.prix == null ? "prix à fixer" : e(euros(o.prix))}</b>
      <span class="etiquette ${o.visible ? "ok" : ""}">${o.visible ? "sur la page Tarifs" : "cachée"}</span>
      <span class="droite"><button class="btn petit" type="button" data-op="${e(o.id)}">Modifier</button></span></div>
      ${o.texte ? `<p>${e(o.texte)}</p>` : ""}<p class="sub">${e(apporte(o).replace(/^./, (x) => x.toUpperCase()))}.</p>
      <p class="sub">${suivie(clientsAvecOption(o.id))}</p></article>`,
      )
      .join("") || `<p class="sub">Aucune option.</p>`;
  afficherQuiAQuoi();
}
const clientsAvecOption = (id) => CLIENTS.filter((c) => DROITS.clients[c.nom]?.options?.some((o) => o.id === id)).map((c) => c.nom);

/** Combien de clients par formule et par option, ce que ça fait par mois, puis chaque client. */
function afficherQuiAQuoi() {
  const vrais = CLIENTS.filter((c) => !c.demo && DROITS.clients[c.nom]);
  if (!vrais.length) return void ($("#qui-a-quoi").innerHTML = `<div class="vide">Aucun client pour l'instant.</div>`);
  const fiche = (c) => DROITS.clients[c.nom];
  const paie = (c) => fiche(c).facture.etat === "client" && !c.suspendu;
  const payants = vrais.filter(paie);
  const essais = vrais.filter((c) => fiche(c).facture.etat === "essai" && !c.suspendu);
  const arretes = vrais.filter((c) => !paie(c) && !essais.includes(c));
  const total = Math.round(payants.reduce((s, c) => s + fiche(c).facture.total, 0) * 100) / 100;
  const sansPrix = payants.filter((c) => fiche(c).facture.manque.length);
  const s = (n) => (n > 1 ? "s" : "");
  const parMois = (n) => e(euros(Math.round(n * 100) / 100).replace(" / mois", ""));
  const rang = (nom, clients, prix, sous = "") => {
    const p = clients.filter(paie);
    const somme = p.reduce((t, c) => t + (prix(c) ?? 0), 0);
    return `<tr><th>${e(nom)}${sous}</th><td>${p.length || "–"}</td><td>${clients.filter((c) => essais.includes(c)).length || "–"}</td><td>${p.length ? (p.some((c) => prix(c) == null) && !somme ? "à fixer" : parMois(somme)) : "–"}</td></tr>`;
  };
  const formules = [...VENTE.offres, { id: null, nom: "À la carte", prix: null }]
    .map((o) => [o, vrais.filter((c) => (fiche(c).formule ?? null) === o.id)])
    .filter(([, l]) => l.length)
    .map(([o, l]) => rang(o.nom, l, (c) => fiche(c).prixConvenu ?? o.prix));
  const nbDe = (c, id) => fiche(c).options?.find((x) => x.id === id)?.nb ?? 0;
  const options = VENTE.options
    .map((o) => [o, vrais.filter((c) => nbDe(c, o.id))])
    .filter(([, l]) => l.length)
    .map(([o, l]) => rang(o.nom, l, (c) => (o.prix == null ? null : o.prix * nbDe(c, o.id)), `<small>option</small>`));
  const etat = (c) => (c.suspendu ? "en pause" : fiche(c).facture.etat === "lecture" ? "lecture seule" : fiche(c).facture.etat === "essai" ? `essai jusqu'au ${dateFr(c.essaiFin)}` : "");
  $("#qui-a-quoi").innerHTML = `<div class="kv">
      <div><span class="lbl-mono">Par mois</span><b>${parMois(total)}</b><small>${sansPrix.length ? `sans compter ${e(sansPrix.map((c) => c.nom).join(", "))} : prix à fixer` : `${payants.length} client${s(payants.length)}`}</small></div>
      <div><span class="lbl-mono">Clients</span><b>${payants.length}</b><small>hors essais</small></div>
      <div><span class="lbl-mono">Essais</span><b>${essais.length}</b><small>en cours</small></div>
      <div><span class="lbl-mono">Arrêtés</span><b>${arretes.length}</b><small>pause ou lecture seule, pas comptés</small></div></div>
    <div class="tableau-sante"><table><thead><tr><th>Formule</th><th>Clients</th><th>Essais</th><th>Par mois</th></tr></thead><tbody>${formules.join("")}${options.join("")}</tbody>
      <tfoot><tr><td>Total</td><td>${payants.length}</td><td>${essais.length || "–"}</td><td>${parMois(total)}</td></tr></tfoot></table></div>
    <div class="tableau-sante qui"><table><thead><tr><th>Client</th><th>Ce qu'il a</th><th>Par mois</th></tr></thead><tbody>${vrais
      .map((c) => {
        const f = fiche(c);
        const details = [enPlusDe(c.nom), exceptionsDe(c.nom)].filter(Boolean).join(" · ");
        return `<tr><th><a href="#client/${e(c.nom)}/modules">${e(c.nom)}</a>${etat(c) ? `<small>${e(etat(c))}</small>` : ""}</th><td>${e(f.offre ?? "À la carte")}${details ? `<small>${e(details)}</small>` : ""}</td><td>${montantDe(c) ? (f.facture.total || !f.facture.manque.length ? parMois(f.facture.total) : "à fixer") : "–"}${f.facture.total && f.facture.manque.length && montantDe(c) ? `<small>+ à fixer</small>` : ""}${f.prixConvenu != null ? `<small>prix convenu</small>` : ""}</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
}
$("#option-nouvelle").addEventListener("click", () => VENTE && DROITS && fenetreOption(null));
$("#options").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-op]");
  if (b) fenetreOption(b.dataset.op);
});

/**
 * Enregistre une formule ou une option. Si des clients la suivent, on montre d'abord qui gagne ou perd quoi,
 * et qui paiera un autre prix. zone : là où l'aperçu s'affiche, à la place du formulaire.
 */
async function enregistrerVente(route, corps, { form, zone, dire, fini }) {
  const retour = () => {
    zone.hidden = true;
    form.hidden = false;
  };
  const enregistrer = async () => {
    const r = await api("POST", route, corps);
    if (r.offres) return fini(r, r.touches.length ? `${r.touches.map((t) => t.client).join(", ")} : leur site suit dans la minute.` : "La page Tarifs et la vitrine sont à jour dans la minute.");
    retour();
    dire(r.message || "Échec.");
  };
  const p = await api("POST", `${route}/apercu`, corps);
  if (!p.touches) return dire(p.message || "Échec.");
  dire("");
  if (!p.touches.length && !p.prix.length) return enregistrer();
  const quoi = (d) => [d.offre ? `formule : ${d.offre}` : "", d.ajoutes ? `gagne ${d.ajoutes}` : "", d.retires ? `perd ${d.retires}` : "", d.limites ?? "", d.options ? `options : ${d.options}` : ""].filter(Boolean).join(" ; ");
  const liste = (l) => `<ul class="apercu-formule">${l.map(([nom, t]) => `<li><b>${e(nom)}</b> ${e(t)}</li>`).join("")}</ul>`;
  zone.innerHTML = `${p.touches.length ? `<p>${p.touches.length > 1 ? `${p.touches.length} clients changent` : "Un client change"} tout de suite :</p>${liste(p.touches.map((t) => [t.client, quoi(t.differences)]))}
      <p class="sub">Leurs exceptions ne bougent pas. Rien n'est jamais effacé : un module perdu revient comme avant si tu le remets.</p>` : ""}
    ${p.prix.length ? `<p>${p.prix.length > 1 ? "Leur prix change" : "Son prix change"} :</p>${liste(p.prix.map((x) => [x.client, `${euros(x.avant)}, puis ${euros(x.apres)}`]))}
      <p class="sub">Tes conditions de vente promettent de prévenir par e-mail 30 jours avant. Pour ne rien changer pour un client, ${route === "/options" ? "baisse d'autant son" : "écris d'abord l'ancien prix dans"} « Prix convenu » (sa fiche, onglet Modules).</p>` : ""}
    <div class="pied"><button class="btn" type="button" id="fo-retour">Retour</button><button class="btn principal" type="button" id="fo-ok">Confirmer</button></div>`;
  form.hidden = true;
  zone.hidden = false;
  $("#fo-retour").addEventListener("click", retour);
  $("#fo-ok").addEventListener("click", enregistrer);
}
const venteEnregistree = (r, texte) => {
  VENTE = r;
  $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Enregistré</p><p class="sub">${e(texte)}</p>`;
};

/** Les nombres qu'une option peut ajouter, les plus utiles d'abord. */
const AJOUTS = ["comptes", "lectures", "recettes", "fichiersMo"];
function fenetreOption(id) {
  const o = VENTE.options.find((x) => x.id === id) ?? { nom: "", prix: null, texte: "", visible: false, modules: [], ajoute: {} };
  const prise = id ? clientsAvecOption(id) : [];
  const nombres = toutesLimites().filter((l) => AJOUTS.includes(l.cle) || o.ajoute[l.cle]);
  ouvrir(
    id ? `Option ${o.nom}` : "Nouvelle option",
    `<form id="f-option" novalidate>
      <div class="deux">
        <div class="champ"><label for="op-nom">Nom</label><input id="op-nom" type="text" maxlength="40" value="${e(o.nom)}"></div>
        <div class="champ"><label for="op-prix">Prix par mois ${aide("op-a-prix", "En euros, en plus de la formule. Vide = à fixer : l'option marche, mais elle n'est pas comptée dans ce que doit le client.")}<div class="suffixe"><input id="op-prix" type="number" min="0" step="0.01" value="${o.prix ?? ""}" placeholder="à fixer"><span>€</span></div></div>
      </div>
      <div class="champ"><label for="op-texte">Description</label><input id="op-texte" type="text" maxlength="200" value="${e(o.texte ?? "")}"></div>
      <div class="champ"><label class="case"><input id="op-visible" type="checkbox" ${o.visible ? "checked" : ""}> Montrer sur la page Tarifs et la vitrine ${aide("op-a-visible", "Décoché : tu peux la donner à un client, mais personne ne la voit. Pour la montrer, il lui faut un prix.")}</div>
      <div class="aide-ligne"><b>Ce qu'elle ajoute</b> <button class="aide" type="button" data-aide="op-a-ajoute" aria-label="Aide sur ce qu'elle ajoute">?</button></div>
      <p class="texte-aide" id="op-a-ajoute">Un nombre s'ajoute à celui du client : avec 30 lectures dans sa formule et une option de 50, il en a 80. Une option qui ajoute un nombre peut être prise plusieurs fois. Si le client n'a pas le module qui va avec (la lecture par IA, les utilisateurs), coche-le en dessous.</p>
      <div class="deux">${nombres.map((l) => `<div class="champ"><label for="op-n-${e(l.cle)}">${e(l.nom)}</label><div class="suffixe"><input id="op-n-${e(l.cle)}" type="number" min="0" max="${l.max}" step="1" value="${o.ajoute[l.cle] ?? ""}" placeholder="0" data-ajoute="${e(l.cle)}"><span>${e(l.unite)}</span></div></div>`).join("")}</div>
      <div class="aide-ligne"><b>Les modules qu'elle ouvre</b></div>
      <div class="cases-modules">${DROITS.fiches.modules.map((m) => `<label class="case"><input type="checkbox" data-ouvre="${e(m.cle)}" ${o.modules.includes(m.cle) ? "checked" : ""}> ${e(m.nom)}</label>`).join("")}</div>
      <p class="erreur" id="op-erreur"></p>
      <div class="pied">${id ? `<button class="btn danger" type="button" id="op-retirer"${prise.length ? " disabled" : ""}>Retirer</button>` : ""}<button class="btn principal" type="submit">${prise.length ? "Continuer" : "Enregistrer"}</button></div>
      ${prise.length ? `<p class="sub">Prise par ${e(prise.join(", "))} : pour la retirer, enlève-la d'abord chez eux.</p>` : ""}
    </form><div id="op-apercu" hidden></div>`,
    charger,
  );
  const form = $("#f-option");
  const dire = (t) => ($("#op-erreur").textContent = t);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const corps = {
      ...(id ? { id } : {}),
      nom: $("#op-nom").value.trim(),
      prix: $("#op-prix").value === "" ? null : Number($("#op-prix").value),
      texte: $("#op-texte").value.trim(),
      visible: $("#op-visible").checked,
      modules: [...form.querySelectorAll("[data-ouvre]")].filter((i) => i.checked).map((i) => i.dataset.ouvre),
      ajoute: Object.fromEntries([...form.querySelectorAll("[data-ajoute]")].filter((i) => i.value !== "").map((i) => [i.dataset.ajoute, Number(i.value)])),
    };
    await enregistrerVente("/options", corps, { form, zone: $("#op-apercu"), dire, fini: venteEnregistree });
  });
  $("#op-retirer")?.addEventListener("click", async () => {
    const r = await api("POST", "/options/retirer", { id });
    if (r.offres) venteEnregistree(r, `« ${o.nom} » n'existe plus.`);
    else dire(r.message || "Échec.");
  });
}
$("#formule-nouvelle").addEventListener("click", () => VENTE && DROITS && fenetreFormule(null));
$("#formules").addEventListener("click", async (ev) => {
  const m = ev.target.closest("[data-fo-monter]");
  const b = ev.target.closest("[data-fo]");
  if (b) fenetreFormule(b.dataset.fo);
  if (!m) return;
  const r = await api("POST", "/formules/monter", { id: m.dataset.foMonter });
  if (r.offres) VENTE = r;
  afficherFormules();
});

function fenetreFormule(id) {
  const o = formuleDe(id) ?? { nom: "", prix: null, texte: "", visible: true, modules: [], limites: {} };
  const suivie = id ? clientsDeFormule(id) : [];
  ouvrir(
    id ? `Formule ${o.nom}` : "Nouvelle formule",
    `<form id="f-formule" novalidate>
      <div class="deux">
        <div class="champ"><label for="fo-nom">Nom</label><input id="fo-nom" type="text" maxlength="40" value="${e(o.nom)}"></div>
        <div class="champ"><label for="fo-prix">Prix par mois ${aide("fo-a-prix", "En euros. Vide = « Sur devis ». Écrit sur la page Tarifs et sur la vitrine ; tu le changes ici, il change partout.")}<div class="suffixe"><input id="fo-prix" type="number" min="0" step="0.01" value="${o.prix ?? ""}" placeholder="sur devis"><span>€</span></div></div>
      </div>
      <div class="champ"><label for="fo-texte">Description</label><input id="fo-texte" type="text" maxlength="200" value="${e(o.texte ?? "")}"></div>
      <div class="champ"><label class="case"><input id="fo-visible" type="checkbox" ${o.visible ? "checked" : ""}> Montrer sur la page Tarifs et la vitrine ${aide("fo-a-visible", "Décoché : la formule reste utilisable pour tes clients, mais personne ne la voit. Pratique pour un essai, ou un arrangement avec un client.")}</div>
      <div class="champ"><label class="case"><input id="fo-essai" type="checkbox" ${id && VENTE.essaiFormule === id ? "checked" : ""}> Proposer pour les essais ${aide("fo-a-essai", "C'est la formule choisie d'avance quand tu crées un client à l'essai : ce que tu veux lui montrer, avec peu de lectures par IA. Une seule formule peut l'être.")}</div>
      <div class="aide-ligne"><b>Ce qu'elle comprend</b> <button class="aide" type="button" data-aide="fo-a-tout" aria-label="Aide sur ce qu'elle comprend">?</button></div>
      <p class="texte-aide" id="fo-a-tout">Coche ce qui est compris. Un module grisé a besoin d'un autre, qui est éteint. La flèche ▸ ouvre les limites. Si des clients suivent déjà cette formule, tu verras qui gagne ou perd quoi avant de confirmer.</p>
      ${arbreModules("fo", o)}
      <p class="erreur" id="fo-erreur"></p>
      <div class="pied">${id ? `<button class="btn danger" type="button" id="fo-retirer"${suivie.length ? " disabled" : ""}>Retirer</button>` : ""}<button class="btn principal" type="submit">${suivie.length ? "Continuer" : "Enregistrer"}</button></div>
      ${suivie.length ? `<p class="sub">Suivie par ${e(suivie.join(", "))} : pour la retirer, change d'abord leur formule.</p>` : ""}
    </form><div id="fo-apercu" hidden></div>`,
    charger,
  );
  const form = $("#f-formule");
  const racine = form.querySelector(".arbre-modules");
  brancherArbre(racine);
  const dire = (t) => ($("#fo-erreur").textContent = t);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const lu = lireArbre(racine);
    if (nombreOublie(lu)) return dire(`${nombreOublie(lu)} : écris un nombre, ou choisis autre chose.`);
    const corps = {
      ...(id ? { id } : {}),
      nom: $("#fo-nom").value.trim(),
      prix: $("#fo-prix").value === "" ? null : Number($("#fo-prix").value),
      texte: $("#fo-texte").value.trim(),
      visible: $("#fo-visible").checked,
      essai: $("#fo-essai").checked,
      ...lu,
    };
    await enregistrerVente("/formules", corps, { form, zone: $("#fo-apercu"), dire, fini: venteEnregistree });
  });
  $("#fo-retirer")?.addEventListener("click", async () => {
    const r = await api("POST", "/formules/retirer", { id });
    if (r.offres) venteEnregistree(r, `« ${o.nom} » n'existe plus.`);
    else dire(r.message || "Échec.");
  });
}

function afficherVente() {
  const zone = $("#vente");
  if (!VENTE) {
    zone.innerHTML = `<div class="vide">Indisponible (le moteur ne répond pas).</div>`;
    return;
  }
  const v = VENTE;
  const liens = Object.entries(PAGES_VENTE)
    .map(([k, t]) => `<a href="https://${e(DOMAINE)}/${k}" target="_blank" rel="noopener">${e(t)} ↗</a>`)
    .join("");
  const visibles = v.offres.filter((o) => o.visible).map((o) => `${o.nom} (${euros(o.prix)})`);
  zone.innerHTML = `<div class="carte-vente">
    <div class="barre serree">
      <span class="etiquette ${v.publie ? "ok" : "pause"}">${v.publie ? "Publié" : "Brouillon (pages marquées « brouillon », non indexées)"}</span>
      <button class="btn principal" type="button" id="vente-modifier">Modifier</button>
      <button class="aide" type="button" data-aide="vente-a" aria-label="Aide">?</button></div>
    <p class="texte-aide" id="vente-a">Ces réglages remplissent la page Tarifs et les textes légaux du site vitrine (mentions légales, CGV, confidentialité, sous-traitance). Tout est facultatif : un champ vide s'affiche « à compléter ». Les prix viennent de la page Formules ; ceux de départ sont des exemples. Le dossier juridique (ce que la loi demande, et pourquoi) est dans A-FAIRE.md, étape H. Fais relire les textes avant le premier client payant.</p>
    ${v.manques.length ? `<p class="sub">Il manque encore : ${e(v.manques.join(", "))}.</p>` : `<p class="sub">Toutes les informations obligatoires sont remplies.</p>`}
    <p class="sub">${visibles.length ? `Formules montrées : ${e(visibles.join(", "))}.` : "Aucune formule montrée."} <a href="#formules">Changer les formules et les prix</a></p>
    <p class="liens-vente">${liens}</p></div>`;
  $("#vente-modifier").addEventListener("click", fenetreVente);
}

const CHAMPS_VENTE = [
  ["nom", "Nom ou raison sociale", "Ton nom et prénom (entreprise individuelle) ou le nom de ta société, tel qu'il est inscrit au registre. Ex. : Noé Martin, ou RecipeLog SAS.", "text"],
  ["statut", "Statut", "Ex. : entrepreneur individuel (micro-entreprise), SASU au capital de 1 000 €. Écrit dans les mentions légales.", "text"],
  ["siren", "SIREN", "Les 9 chiffres de ton entreprise (sur l'avis de situation INSEE ou l'extrait du registre). Obligatoire dans les mentions légales.", "text"],
  ["rcs", "RCS ou RNE (facultatif)", "Ex. : RCS Nîmes 123 456 789. Laisse vide si tu n'es pas inscrit au registre du commerce.", "text"],
  ["adresse", "Adresse", "L'adresse du siège. Si tu ne veux pas montrer ton adresse personnelle, une domiciliation d'entreprise marche.", "text"],
  ["email", "E-mail de contact", "Affiché dans les mentions légales et la politique de confidentialité, pour les clients et les demandes sur les données.", "email"],
  ["telephone", "Téléphone", "La loi demande le téléphone de l'hébergeur. Le serveur est chez toi, donc c'est le tien (un numéro pro suffit).", "text"],
  ["directeur", "Directeur de la publication", "La personne responsable du contenu du site. En principe toi. Vide : ton nom ci-dessus.", "text"],
  ["ville", "Ville du tribunal", "En cas de litige avec un client pro, le tribunal de cette ville (en principe celle de ton siège).", "text"],
  ["emailsService", "Service d'envoi d'e-mails", "Le service qui envoie les e-mails (Brevo, Gmail…). Il apparaît dans la liste des sous-traitants.", "text"],
  ["sauvegardesExternes", "Sauvegardes externes (facultatif)", "Si tu copies les sauvegardes hors de chez toi : le nom et l'adresse du service (ex. OVH SAS, 2 rue Kellermann, 59100 Roubaix). Vide = pas de copie externe.", "text"],
];

function fenetreVente() {
  const v = VENTE;
  const champs = CHAMPS_VENTE.map(([k, t, a, type]) => `<div class="champ"><label for="ve-${k}">${e(t)} ${aide(`va-${k}`, e(a))}<input id="ve-${k}" type="${type}" value="${e(v.identite[k])}" autocomplete="off"></div>`).join("");
  ouvrir(
    "Tarifs et textes légaux",
    `<form id="f-vente" novalidate>
      <p class="sub">Tout est facultatif et modifiable plus tard. Un champ vide s'affiche « à compléter » sur les pages.</p>
      <h4>Ton entreprise</h4>${champs}
      <div class="champ"><label for="ve-tva">TVA ${aide("va-tva", "Franchise en base : tu ne factures pas la TVA tant que ton chiffre d'affaires reste sous le seuil (37 500 € par an pour les services en 2026). Les pages affichent alors « TVA non applicable, article 293 B du CGI ».")}
        <select id="ve-tva"><option value="franchise" ${v.tva === "franchise" ? "selected" : ""}>Franchise en base (pas de TVA)</option><option value="assujetti" ${v.tva === "assujetti" ? "selected" : ""}>Je facture la TVA</option></select></div>
      <div class="champ" id="ve-numtva-champ"><label for="ve-numeroTva">Numéro de TVA ${aide("va-ntva", "Ton numéro de TVA intracommunautaire (FR + 11 chiffres).")}<input id="ve-numeroTva" type="text" value="${e(v.identite.numeroTva)}"></div>
      <h4>Essai et paiement à l'année</h4>
      <div class="deux">
        <div class="champ"><label for="ve-essai">Essai gratuit ${aide("va-essai", "Affiché sur la page Tarifs, dans les CGV et sur la vitrine, et proposé quand une demande arrive par la vitrine. 0 = pas d'essai.")}<div class="suffixe"><input id="ve-essai" type="number" min="0" max="365" value="${v.essai}"><span>jours</span></div></div>
        <div class="champ"><label for="ve-annuel">Mois offerts à l'année ${aide("va-annuel", "Ex. 2 : payer à l'année revient à 10 mois. 0 = pas de paiement à l'année affiché.")}<input id="ve-annuel" type="number" min="0" max="6" value="${v.annuel}"></div>
      </div>
      <h4>Publication</h4>
      <div class="champ"><label for="ve-date">En vigueur au ${aide("va-date", "La date écrite en haut des CGV et de la politique de confidentialité. Change-la quand tu modifies les textes.")}<input id="ve-date" type="date" value="${e(v.enVigueur)}"></div>
      <div class="champ"><label class="case"><input id="ve-publie" type="checkbox" ${v.publie ? "checked" : ""}> Publier (retire le bandeau « brouillon ») ${aide("va-pub", "Coche quand tes informations sont complètes et que les textes ont été relus. Avant, les pages restent visibles mais marquées « brouillon » et cachées des moteurs de recherche.")}</div>
      <p class="erreur" id="ve-erreur"></p>
      <div class="pied"><button class="btn principal" type="submit">Enregistrer</button></div>
    </form>`,
    charger,
  );
  const tva = () => ($("#ve-numtva-champ").hidden = $("#ve-tva").value !== "assujetti");
  tva();
  $("#ve-tva").addEventListener("change", tva);
  $("#f-vente").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const corps = {
      identite: Object.fromEntries([...CHAMPS_VENTE.map(([k]) => [k, $(`#ve-${k}`).value.trim()]), ["numeroTva", $("#ve-numeroTva").value.trim()]]),
      tva: $("#ve-tva").value,
      essai: Number($("#ve-essai").value || 0),
      annuel: Number($("#ve-annuel").value || 0),
      enVigueur: $("#ve-date").value,
      publie: $("#ve-publie").checked,
    };
    const r = await api("POST", "/vente", corps);
    if (!r.offres) return ($("#ve-erreur").textContent = r.message || "Échec.");
    VENTE = r;
    $("#fenetre-corps").innerHTML = `<p class="etiquette ok">Enregistré</p><p class="sub">Les pages du site sont à jour (une minute au plus).${r.manques.length ? ` Il manque encore : ${e(r.manques.join(", "))}.` : ""}</p>`;
  });
}

// ------------------------------------------------------------ notifications (pour toi)
// Tout ce que la plateforme a à te dire : sur Discord par BotPanel, et gardé ici (cloche).
// Plus aucun email pour toi : le quota d'emails (Brevo) reste pour tes clients.
const ICONES_NOTIF = { panne: "alert", disque: "layers", sauvegarde: "cloud", support: "chat", vitrine: "compass", essai: "hourglass", maj: "download", maintenance: "wrench", demo: "play", test: "bell" };
let filtreNotifs = "toutes"; // toutes | non-lues | <type>
function nomTypeNotif(id) {
  if (id === "test") return "Essai";
  return NOTIFS?.types.find((t) => t.id === id)?.nom ?? id;
}
function etatDiscord(n) {
  if (n.discord === true) return `<span class="etiquette ok" title="Partie sur Discord">Discord ✓</span>`;
  if (n.discord === null || n.discord === undefined) return `<span class="etiquette pause" title="Discord coupé pour cette sorte de notification, ou BotPanel pas réglé">Pas sur Discord</span>`;
  return `<span class="etiquette ko" title="${e(n.discord)}">Discord ✗</span>`;
}
function afficherNotifications() {
  const zone = $("#notifs");
  if (!NOTIFS) {
    zone.innerHTML = `<div class="vide">Notifications indisponibles (le moteur ne répond pas).</div>`;
    return;
  }
  const r = NOTIFS.reglages;
  const coupes = NOTIFS.types.filter((t) => !r.types[t.id]?.discord).length;
  const etat = r.botpanel
    ? `<span class="etiquette ok">Discord branché</span> <small>par BotPanel (${e(r.botpanel)})${coupes ? ` · ${coupes} sorte${coupes > 1 ? "s" : ""} coupée${coupes > 1 ? "s" : ""} sur Discord` : ""}</small>`
    : `<span class="etiquette pause">Discord pas branché</span> <small>Mets l'adresse de ton BotPanel dans « Réglages » : en attendant, les notifications arrivent seulement ici.</small>`;
  const nonLues = NOTIFS.liste.filter((n) => !n.lu).length;
  const typesVus = [...new Set(NOTIFS.liste.map((n) => n.type))];
  const liste = NOTIFS.liste.filter((n) => (filtreNotifs === "toutes" ? true : filtreNotifs === "non-lues" ? !n.lu : n.type === filtreNotifs));
  const [eAide, eTexte] = aideB(
    "nt-a-etat",
    "Chaque notification part sur ton Discord par BotPanel (« Discord ✓ »). Si BotPanel n'a pas répondu, elle est marquée « Discord ✗ » (passe la souris ou touche-la pour voir pourquoi) mais elle reste ici. Rien ne t'est envoyé par email.",
  );
  zone.innerHTML = `<div class="carte-vitrine nt-etat"><div class="ligne-vitrine"><div>${etat}</div>
      <button class="btn petit" type="button" id="nt-reglages">${ic("gear")}Réglages</button>
      <button class="btn petit" type="button" id="nt-essai">Tester</button>${eAide}</div>${eTexte}
      <p class="erreur" id="nt-erreur"></p></div>
    <div class="puces nt-puces" role="group" aria-label="Filtrer les notifications">
      <button class="puce${filtreNotifs === "toutes" ? " on" : ""}" type="button" data-f="toutes">Toutes</button>
      <button class="puce${filtreNotifs === "non-lues" ? " on" : ""}" type="button" data-f="non-lues">Non lues${nonLues ? ` <span class="n">${nonLues}</span>` : ""}</button>
      ${typesVus.map((t) => `<button class="puce${filtreNotifs === t ? " on" : ""}" type="button" data-f="${e(t)}">${e(nomTypeNotif(t))}</button>`).join("")}
    </div>
    <div class="barre serree">${nonLues ? `<button class="btn petit" type="button" id="nt-tout-lu">${ic("checks")}Tout marquer comme lu</button>` : ""}</div>
    <div class="demandes nt-liste">${
      liste
        .map(
          (n) => `<article class="demande notif${n.lu ? "" : " non-lu"}" data-id="${e(n.id)}">
        <span class="nt-ic t-${e(n.type)}${n.niveau === "ok" ? " ok" : ""}" aria-hidden="true">${ic(n.niveau === "ok" ? "check" : ICONES_NOTIF[n.type] ?? "bell")}</span>
        <div class="nt-corps"><b>${e(n.titre)}</b>
          <small>${e(quandFr(n.date))} · ${e(nomTypeNotif(n.type))}${n.lu ? "" : " · <b>nouvelle</b>"}</small>
          <p>${e(n.texte)}</p></div>
        <div class="actions">${etatDiscord(n)}${n.lu ? "" : `<button class="btn petit" type="button" data-lu>Lu</button>`}</div>
      </article>`,
        )
        .join("") || `<div class="vide">${NOTIFS.liste.length ? "Rien dans ce filtre." : "Aucune notification pour l'instant. Tout va bien."}</div>`
    }</div>
    ${NOTIFS.liste.length ? `<div class="pf-bas"><span class="discret">${NOTIFS.total} notification${NOTIFS.total > 1 ? "s" : ""} gardée${NOTIFS.total > 1 ? "s" : ""} (les 1000 dernières)</span><button class="lien" type="button" id="nt-vider">Vider l'historique</button></div>` : ""}`;
  zone.querySelectorAll("[data-f]").forEach((b) =>
    b.addEventListener("click", () => {
      filtreNotifs = b.dataset.f;
      afficherNotifications();
    }),
  );
  zone.querySelectorAll("[data-lu]").forEach((b) => b.addEventListener("click", () => marquerNotifs({ ids: [b.closest("[data-id]").dataset.id] })));
  $("#nt-tout-lu")?.addEventListener("click", () => marquerNotifs({ tout: true }));
  $("#nt-reglages").addEventListener("click", fenetreReglagesNotifs);
  $("#nt-vider")?.addEventListener("click", fenetreViderNotifs);
  $("#nt-essai").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    $("#nt-erreur").textContent = "Envoi…";
    const r = await api("POST", "/notifications/essai");
    ev.target.disabled = false;
    await chargerNotifs();
    $("#nt-erreur").textContent = r.sortie || r.message || (r.ok ? "" : "Échec.");
    $("#nt-erreur").classList.toggle("ok", Boolean(r.ok));
  });
}
async function chargerNotifs() {
  const r = await api("GET", "/notifications").catch(() => ({}));
  if (r.liste) NOTIFS = r;
  afficherNotifications();
  afficherBadges();
}
async function marquerNotifs(corps) {
  const r = await api("POST", "/notifications/lu", corps).catch(() => ({}));
  if (r.liste) NOTIFS = r;
  afficherNotifications();
  afficherBadges();
}
function fenetreViderNotifs() {
  ouvrir(
    "Vider l'historique ?",
    `<p class="sub">Toutes les notifications gardées dans le panel sont effacées. Celles déjà parties sur Discord y restent.</p>
    <p class="erreur" id="nv-erreur"></p>
    <div class="pied"><button class="btn danger" id="nv-ok" type="button">Vider</button></div>`,
  );
  $("#nv-ok").addEventListener("click", async () => {
    $("#nv-ok").disabled = true;
    const r = await api("POST", "/notifications/vider");
    if (!r.liste) {
      $("#nv-ok").disabled = false;
      return ($("#nv-erreur").textContent = r.message || "Échec.");
    }
    NOTIFS = r;
    afficherNotifications();
    afficherBadges();
    $("#croix").click();
  });
}
function fenetreReglagesNotifs() {
  const r = NOTIFS.reglages;
  const lignes = NOTIFS.types
    .map(
      (t) => `<div class="nt-type" data-type="${e(t.id)}">
      <div class="nt-nom">${ic(ICONES_NOTIF[t.id] ?? "bell")}<b>${e(t.nom)}</b><button class="aide" type="button" data-aide="nt-t-${e(t.id)}" aria-label="Aide : ${e(t.nom)}">?</button></div>
      <p class="texte-aide" id="nt-t-${e(t.id)}">${e(t.aide)}</p>
      <label class="case"><input type="checkbox" data-c="discord"${r.types[t.id]?.discord ? " checked" : ""}> Discord</label>
      <label class="case"><input type="checkbox" data-c="panel"${r.types[t.id]?.panel ? " checked" : ""}> Panel</label>
    </div>`,
    )
    .join("");
  const slugs = NOTIFS.types
    .map(
      (t) => `<div class="champ nt-slug"><label for="nt-s-${e(t.id)}">${e(t.nom)}</label><input id="nt-s-${e(t.id)}" type="text" data-slug="${e(t.id)}" value="${e(r.types[t.id]?.slug ?? t.slug)}" autocapitalize="none" spellcheck="false" maxlength="64"></div>`,
    )
    .join("");
  ouvrir(
    "Réglages des notifications",
    `<div class="champ"><label for="nt-adresse">Adresse de BotPanel ${aide("nt-a-adr", "L'adresse de ton BotPanel vue depuis la machine de la plateforme, avec le port, par exemple <b>http://192.168.0.20:8080</b> (comme pour Home Assistant). Le panel lui envoie chaque notification ; BotPanel la poste sur ton Discord. Vide : rien ne part sur Discord, tout reste ici.")}
      <input id="nt-adresse" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="http://192.168.0.20:8080" value="${e(r.botpanel)}"></div>
    <div class="aide-ligne"><b>Quoi, et où</b> <button class="aide" type="button" data-aide="nt-a-ou" aria-label="Aide : quoi et où">?</button></div>
    <p class="texte-aide" id="nt-a-ou"><b>Discord</b> : la notification part sur ton Discord par BotPanel (avec l'historique de Discord). <b>Panel</b> : elle est gardée ici, sous la cloche, avec lu / non lu. Décoche les deux pour ne plus du tout être prévenu de cette sorte de chose. Aucune de ces notifications ne part par email.</p>
    <div class="nt-types">${lignes}</div>
    <details class="nt-avance"><summary>Noms des notifications dans BotPanel</summary>
      <p class="sub">Chaque sorte de notification correspond à une notification créée dans BotPanel, avec ce nom (le « slug »). Dans BotPanel, utilise dans le titre ou le message <code>{var:titre}</code>, <code>{var:texte}</code> et <code>{var:lien}</code> (adresse du panel). Tu peux donner le même nom à plusieurs sortes pour tout regrouper dans une seule notification.</p>
      ${slugs}
    </details>
    <p class="erreur" id="nt-r-erreur"></p>
    <div class="pied"><button class="btn principal" id="nt-r-ok" type="button">Enregistrer</button></div>`,
  );
  $("#nt-r-ok").addEventListener("click", async () => {
    const types = {};
    document.querySelectorAll(".nt-type").forEach((l) => {
      types[l.dataset.type] = { discord: l.querySelector('[data-c="discord"]').checked, panel: l.querySelector('[data-c="panel"]').checked };
    });
    document.querySelectorAll("[data-slug]").forEach((i) => (types[i.dataset.slug].slug = i.value.trim()));
    $("#nt-r-ok").disabled = true;
    $("#nt-r-erreur").textContent = "";
    const res = await api("POST", "/notifications/reglages", { botpanel: $("#nt-adresse").value.trim(), types });
    $("#nt-r-ok").disabled = false;
    if (!res.ok) return ($("#nt-r-erreur").textContent = res.message || "Échec.");
    NOTIFS.reglages = res.reglages;
    afficherNotifications();
    afficherSante();
    $("#nt-r-ok").textContent = "Enregistré ✓";
    setTimeout(() => {
      const b = $("#nt-r-ok");
      if (b) b.textContent = "Enregistrer";
    }, 2000);
  });
}
