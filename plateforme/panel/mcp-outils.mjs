// Outils MCP du panel admin : tout ce que le panel sait faire, pour Claude.
//
// Même esprit que les panels des autres sites de Noë : peu d'outils, une « action » chacun.
// Lire ne demande rien. Toute action qui change quelque chose rend d'abord un APERÇU sans rien
// toucher ; Claude le montre à Noë, puis refait la même demande avec confirm="OUI".
// Chaque appel passe par le moteur, exactement comme un clic dans le panel (même contrôles,
// même journal, avec « Claude (adresse de Noë) » comme auteur).

const CONFIRMER = 'Montre cet aperçu à Noë. Après son oui, refais exactement la même demande avec confirm="OUI".';
const ATTENTE_MAX = 25000; // une action longue rend la main après 25 s ; la suite se lit avec l'outil suivre

const action = (liste, aide) => ({ type: "string", enum: liste, description: aide });
const texte = (description) => ({ type: "string", description });
const CONFIRM = { type: "string", description: 'Mettre "OUI" seulement après l\'accord de Noë sur l\'aperçu.' };
const CHAMPS = (description) => ({ type: "object", description, additionalProperties: true });

export const OUTILS = [
  {
    name: "plateforme",
    description:
      "La machine RecipeLog (admin.recipelog.cc). etat = résumé à lire en premier (version de la plateforme, mises à jour en attente, ce qui demande Noë, notifications, support). journal = dernières actions (filtre client possible). sante = processeur, mémoire, disque, chaque client. nouveautes = versions disponibles par canal (instance, beta-instance), vitrine et plateforme ; chercher_maj = redemander à GitHub. mettre_a_jour = met à jour la plateforme elle-même (panel, connexion, scripts ; les sites des clients restent sur leur version) ; console = toute la console de sa dernière mise à jour. alerte_nouveautes (oui) = être prévenu ou non des nouvelles versions. notifications, notifications_lues (ids, ou rien = toutes), vider_notifications, essai_notification (Discord), reglages_notifications (champs : botpanel, types). Ordre conseillé d'une grosse mise à jour : plateforme, puis vitrine, puis les clients.",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["etat", "journal", "sante", "nouveautes", "chercher_maj", "mettre_a_jour", "console", "alerte_nouveautes", "notifications", "notifications_lues", "vider_notifications", "essai_notification", "reglages_notifications"]),
        client: texte("journal : seulement ce client"),
        nombre: { type: "integer", description: "journal : nombre de lignes (30 par défaut, 200 au plus)" },
        oui: { type: "boolean", description: "alerte_nouveautes" },
        ids: { type: "array", items: { type: "string" }, description: "notifications_lues" },
        champs: CHAMPS("reglages_notifications : { botpanel: adresse, types: { <type>: { discord: true/false } } }"),
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "clients",
    description:
      "Les sites des clients (un RecipeLog chacun, <client>.recipelog.cc). Lire : liste, voir (tout sur un client : version, canal, formule, modules, limites, places, sauvegarde, essai, mise à jour dispo), equipe (comptes), journaux (300 dernières lignes du site), sauvegardes. Changer (aperçu puis confirm=\"OUI\") : mettre_a_jour, tout_mettre_a_jour (client après client, arrêt au premier échec), redemarrer, pause, reactiver (jours = prolonger l'essai, formule = devient client), canal (canal : instance = clients, beta-instance = bêta), essai (jours ; 0 = plus d'essai ; formule possible), lecture_seule (oui), sauvegarder, tester_sauvegarde, restaurer (sauvegarde = id lu dans sauvegardes), supprimer (archive gardée), inviter / renvoyer / retirer (email), demo_figer, demo_remettre, creer (champs : nom, responsable, formule, essai, comptes, canal, depart = vide|rangement|exemples), modules (champs : formule, ajouter [modules], retirer [modules], modules [liste complète], limites {cle: valeur}, options [{id, nb}], prixConvenu ; seulement ce qui change). Les noms des modules, limites, formules et options se lisent avec offres action voir.",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["liste", "voir", "equipe", "journaux", "sauvegardes", "creer", "mettre_a_jour", "tout_mettre_a_jour", "redemarrer", "pause", "reactiver", "canal", "essai", "lecture_seule", "sauvegarder", "tester_sauvegarde", "restaurer", "supprimer", "inviter", "renvoyer", "retirer", "demo_figer", "demo_remettre", "modules"]),
        client: texte("Nom du client (ex. noe, maison-chanca)"),
        email: texte("inviter, renvoyer, retirer"),
        canal: texte("canal : instance, beta-instance, plateforme, beta ou stable"),
        jours: { type: "integer", description: "essai, reactiver" },
        formule: texte("essai, reactiver : id de la formule qu'il prend"),
        oui: { type: "boolean", description: "lecture_seule : true = lecture seule, false = rendre l'écriture" },
        sauvegarde: texte("restaurer : id AAAAMMJJ-HHMMSS"),
        champs: CHAMPS("creer, modules : voir la description"),
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "offres",
    description:
      "Ce que Noë vend. voir = formules, options, modules et limites existants (avec leur nom), « qui a quoi » et montant par mois, identité de l'éditeur. formule / option (champs : id pour modifier, sinon création ; nom, prix, texte, visible, modules, limites, essai pour une formule ; seulement ce qui change) : l'aperçu dit quels clients gagnent ou perdent quoi et qui paiera un autre prix. retirer_formule / retirer_option / monter_formule (id). editeur (champs : identite {...}, tva franchise|assujetti, enVigueur AAAA-MM-JJ, publie, etc. ; seulement ce qui change) = textes légaux et page Tarifs. Tout changement : aperçu puis confirm=\"OUI\".",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["voir", "formule", "option", "retirer_formule", "retirer_option", "monter_formule", "editeur"]),
        id: texte("id de la formule ou de l'option"),
        champs: CHAMPS("formule, option, editeur"),
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "messages",
    description:
      "Parler aux clients. voir = maintenances, bandeaux, derniers envois. support = demandes « Signaler un problème » (ouvertes, ou toutes avec tout=true) ; support_voir, support_repondre (texte, fermer), support_fermer, support_rouvrir, support_note (note privée), support_lu : client + id. maintenance (champs : cibles [noms ou \"*\"], debut ISO ou null = tout de suite, fin ISO, message, preavisHeures, emailPreavis), terminer_maintenance / annuler_maintenance (id). bandeau (champs : cibles, texte, niveau info|alerte, jours), retirer_bandeau (id). email (champs : cibles, sujet, texte, bandeau, texteBandeau) = email à toutes les équipes visées. Tout ce qui part chez les clients : aperçu puis confirm=\"OUI\".",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["voir", "support", "support_voir", "support_repondre", "support_fermer", "support_rouvrir", "support_note", "support_lu", "maintenance", "terminer_maintenance", "annuler_maintenance", "bandeau", "retirer_bandeau", "email"]),
        client: texte("support_* : client de la demande"),
        id: texte("support_* : id de la demande ; maintenance ou bandeau : son id"),
        texte: texte("support_repondre, support_note"),
        fermer: { type: "boolean", description: "support_repondre : fermer la demande après la réponse" },
        tout: { type: "boolean", description: "support : aussi les demandes fermées" },
        champs: CHAMPS("maintenance, bandeau, email"),
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "vitrine",
    description: "Le site vitrine (recipelog.cc). etat = version, mise à jour dispo, demandes reçues par le formulaire. mettre_a_jour, bandeau (texte, vide = retirer), demande_traitee (cle d'une demande) : aperçu puis confirm=\"OUI\".",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["etat", "mettre_a_jour", "bandeau", "demande_traitee"]),
        texte: texte("bandeau : une ligne, 300 caractères au plus ; vide = retirer"),
        cle: texte("demande_traitee"),
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "ia",
    description:
      "Lecture des factures par IA. etat = IA choisie, modèle, lectures du mois par client, coût estimé. choisir (champs : fournisseur anthropic|gemini|openai, modele, cle (facultatif : sans clé, garde celle déjà mise), prix) ; retirer_cle ; defauts (champs : lectures, attente, pages) = nombres par défaut de chaque client. Aperçu puis confirm=\"OUI\".",
    inputSchema: {
      type: "object",
      properties: { action: action(["etat", "choisir", "retirer_cle", "defauts"]), champs: CHAMPS("choisir, defauts"), confirm: CONFIRM },
      required: ["action"],
    },
  },
  {
    name: "archives",
    description: "Clients supprimés (archives gardées). liste ; duree (jours de garde : 30, 90 ou 180) ; garder (id : garder plus longtemps) ; restaurer (id, inviter=true pour renvoyer les invitations) ; effacer (id, définitif). Aperçu puis confirm=\"OUI\".",
    inputSchema: {
      type: "object",
      properties: {
        action: action(["liste", "duree", "garder", "restaurer", "effacer"]),
        id: texte("id de l'archive"),
        jours: { type: "integer", description: "duree" },
        inviter: { type: "boolean", description: "restaurer" },
        confirm: CONFIRM,
      },
      required: ["action"],
    },
  },
  {
    name: "suivre",
    description: "Où en est une action longue (mise à jour, sauvegarde, création…) lancée par un autre outil qui a rendu un numéro de tâche. Les dernières lignes de la console et le résultat quand c'est fini. Si le moteur a redémarré, regarder plateforme action journal.",
    inputSchema: { type: "object", properties: { tache: texte("numéro de tâche (16 caractères)") }, required: ["tache"] },
  },
];

// ------------------------------------------------------------ outils communs
class Refus extends Error {}
const exiger = (cond, message) => {
  if (!cond) throw new Refus(message);
};
const NOM_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;
const nomClient = (a) => {
  exiger(typeof a.client === "string" && NOM_RE.test(a.client), "Indique le client (son nom, ex. noe).");
  return a.client;
};
const json = (o) => JSON.stringify(o, null, 1);
const apercu = (quoi, details) => ({ texte: `APERÇU — rien n'a encore changé.\n${quoi}${details ? `\n\n${typeof details === "string" ? details : json(details)}` : ""}\n\n${CONFIRMER}` });
const confirme = (a) => a.confirm === "OUI";
const objet = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** Appel au moteur ; une réponse en erreur devient un refus lisible. */
async function lire(ctx, chemin) {
  const r = await ctx.appel("GET", chemin);
  if (r.statut >= 400) throw new Refus(r.json?.message ?? `Le moteur a répondu ${r.statut}.`);
  return r.json;
}

/** Action qui change : attend la fin d'une tâche longue au plus 25 s. */
async function faire(ctx, chemin, corps = {}) {
  const r = await ctx.appel("POST", chemin, corps);
  if (r.statut === 202 && r.json?.tache) return attendre(ctx, r.json.tache);
  if (r.statut >= 400) return { texte: `Refusé : ${r.json?.message ?? r.json?.sortie ?? `erreur ${r.statut}`}`, erreur: true };
  return { texte: resultat(r.json), erreur: r.json?.ok === false };
}

function resultat(j) {
  if (!j || typeof j !== "object") return "Fait.";
  if (typeof j.sortie === "string") return `${j.ok === false ? "Échec" : "Fait"}.\n${j.sortie.trim()}`.trim();
  return `Fait.\n${json(j)}`;
}

async function attendre(ctx, tache) {
  const fin = Date.now() + (ctx.attenteMax ?? ATTENTE_MAX);
  for (;;) {
    await new Promise((ok) => setTimeout(ok, ctx.pas ?? 1500));
    const t = await ctx.appel("GET", `/taches/${tache}`);
    if (t.statut === 404) return { texte: `${t.json?.message ?? "Tâche introuvable."}`, erreur: true };
    if (t.json?.etat === "fini") return { texte: `${t.json.ok ? "Fini, réussi" : "Fini, ÉCHEC"}.\n${String(t.json.sortie ?? "").trim().split("\n").slice(-25).join("\n")}${t.json.clients ? `\n\n${t.json.clients.map((c) => `${c.nom} : ${c.etat}`).join("\n")}` : ""}`, erreur: !t.json.ok };
    if (Date.now() > fin) {
      const j = t.json ?? {};
      return {
        texte: `Toujours en cours (tâche ${tache}${j.attend ? `, attend la fin de : ${j.attend}` : ""}). Étape : ${j.etape || "—"}\nRelance l'outil suivre avec tache="${tache}" dans une minute ; l'action continue de toute façon.${j.clients ? `\n\n${j.clients.map((c) => `${c.nom} : ${c.etat}`).join("\n")}` : ""}`,
      };
    }
  }
}

// ------------------------------------------------------------ plateforme
/** Sans l'historique des PR : long, et déjà dit par le numéro de version. */
const sansHistorique = (v) => {
  if (!v || typeof v !== "object") return v ?? null;
  const { historique: _, ...reste } = v;
  return reste;
};

/** Résumé de la plateforme : la console n'y est que si la dernière mise à jour a raté (sa fin). */
function resumePlateforme(p) {
  if (!p) return null;
  const { journal, avancement, version, ...reste } = p;
  const enCours = p.maj?.etat === "en-cours";
  const ratee = p.maj?.etat === "fini" && p.maj.ok === false;
  return {
    version: sansHistorique(version),
    ...reste,
    ...(enCours && avancement ? { avancement: { etape: avancement.etapes?.[avancement.etape]?.nom ?? null, detail: avancement.detail } } : {}),
    ...(avancement?.alertes?.length ? { alertes: avancement.alertes } : {}),
    ...(ratee ? { finDeLaConsole: String(journal ?? "").trim().split("\n").slice(-25).join("\n") } : {}),
  };
}

async function plateforme(a, ctx) {
  switch (a.action) {
    case "etat": {
      const [pf, nv, nt, su, cl] = await Promise.all(["/plateforme", "/nouveautes", "/notifications", "/support", "/clients"].map((c) => ctx.appel("GET", c)));
      const clients = cl.json?.clients ?? [];
      const canaux = Object.fromEntries(Object.entries(nv.json?.canaux ?? {}).map(([k, c]) => [k, { aMettreAJour: c.aMettreAJour, enRetard: c.enRetard, changements: (c.changements ?? []).slice(0, 15) }]));
      return {
        texte: json({
          plateforme: pf.statut < 400 ? resumePlateforme(pf.json) : null,
          nouvellesVersions: { verifieLe: nv.json?.date ?? null, erreur: nv.json?.erreur ?? null, canaux, vitrine: nv.json?.vitrine ? { enRetard: nv.json.vitrine.enRetard, changements: (nv.json.vitrine.changements ?? []).slice(0, 10) } : null, plateforme: nv.json?.plateforme ?? null },
          clients: clients.map((c) => ({ nom: c.nom, version: c.version, canal: c.canal, etat: c.suspendu ? "pause" : c.etat, essaiFin: c.essaiFin || null, offre: c.offre ?? null, lecture: c.lecture ?? null, majDispo: c.maj?.enRetard ? `${c.maj.enRetard} changement(s)` : null })),
          notificationsNonLues: nt.json?.nonLues ?? null,
          supportOuvert: (su.json?.demandes ?? []).filter((d) => d.statut !== "ferme").length,
        }),
      };
    }
    case "journal": {
      const j = (await lire(ctx, "/journal")).journal ?? [];
      const n = Math.min(Math.max(Number.isInteger(a.nombre) ? a.nombre : 30, 1), 200);
      const l = (a.client ? j.filter((x) => String(x.client).split(", ").includes(a.client) || x.client === "tous") : j).slice(0, n);
      return { texte: json(l.map((x) => ({ date: x.date, qui: x.qui, action: x.action, client: x.client, ok: x.ok, details: x.details, sortie: x.ok ? undefined : x.sortie }))) };
    }
    case "sante":
      return { texte: json(await lire(ctx, "/mesures")) };
    case "nouveautes": {
      const n = await lire(ctx, "/nouveautes");
      return { texte: json({ ...n, vitrine: sansHistorique(n.vitrine) }) };
    }
    case "console":
      return { texte: String((await lire(ctx, "/plateforme")).journal ?? "").trim() || "Aucune mise à jour de la plateforme dans la console." };
    case "chercher_maj":
      return faire(ctx, "/nouveautes/verifier");
    case "mettre_a_jour": {
      if (!confirme(a)) {
        const pf = await lire(ctx, "/plateforme");
        return apercu("Mettre à jour la plateforme (panel, moteur, connexion, scripts). Le panel et Claude seront coupés une ou deux minutes ; les sites des clients restent en ligne sur leur version.", resumePlateforme(pf));
      }
      const r = await faire(ctx, "/plateforme/maj");
      return { ...r, texte: `${r.texte}\nLa mise à jour tourne sur la machine. Le panel redémarre : réessaie plateforme action etat dans 2 à 3 minutes.` };
    }
    case "alerte_nouveautes":
      exiger(typeof a.oui === "boolean", "oui : true ou false.");
      return faire(ctx, "/nouveautes/reglages", { alerte: a.oui });
    case "notifications": {
      const n = await lire(ctx, "/notifications");
      return { texte: json({ nonLues: n.nonLues, total: n.total, reglages: n.reglages, types: n.types, dernieres: (n.liste ?? []).slice(0, 30) }) };
    }
    case "notifications_lues":
      return faire(ctx, "/notifications/lu", Array.isArray(a.ids) && a.ids.length ? { ids: a.ids } : { tout: true });
    case "vider_notifications":
      if (!confirme(a)) return apercu("Effacer toutes les notifications du panel (la cloche).");
      return faire(ctx, "/notifications/vider");
    case "essai_notification":
      return faire(ctx, "/notifications/essai");
    case "reglages_notifications": {
      const actuel = (await lire(ctx, "/notifications")).reglages ?? {};
      const voulu = objet(a.champs);
      if (!confirme(a)) return apercu("Changer les réglages des notifications.", { avant: actuel, changements: voulu });
      return faire(ctx, "/notifications/reglages", voulu);
    }
    default:
      throw new Refus("Action inconnue.");
  }
}

// ------------------------------------------------------------ clients
const SIMPLES = {
  mettre_a_jour: ["mettre-a-jour", (n) => `Mettre à jour ${n} vers la dernière version de son canal (sauvegarde avant, retour automatique à l'ancienne version si ça rate).`],
  redemarrer: ["redemarrer", (n) => `Redémarrer le site de ${n} (coupé quelques secondes).`],
  pause: ["suspendre", (n) => `Mettre ${n} en pause : son adresse affichera « site en pause ». Ses données sont gardées.`],
  sauvegarder: ["sauvegarder", (n) => `Faire une sauvegarde de ${n} maintenant.`],
  tester_sauvegarde: ["tester-sauvegarde", (n) => `Tester la dernière sauvegarde de ${n} (restaurée dans une base à part, sans toucher son site).`],
  demo_figer: ["demo-figer", (n) => `Prendre l'état actuel de ${n} comme référence de la démo.`],
  demo_remettre: ["demo-remettre", (n) => `Remettre ${n} (démo) à sa référence : tout ce qui a été fait depuis est effacé.`],
};

async function clients(a, ctx) {
  if (a.action === "liste") {
    const l = await lire(ctx, "/clients");
    return {
      texte: json({
        canalParDefaut: l.canal,
        clients: (l.clients ?? []).map((c) => ({ nom: c.nom, adresse: c.adresse, version: c.version, canal: c.canal, etat: c.suspendu ? "pause" : c.etat, offre: c.offre ?? null, essaiFin: c.essaiFin || null, lecture: c.lecture?.raison ?? null, places: c.places, demo: c.demo || undefined, majDispo: c.maj?.enRetard || 0, occupe: c.occupe || undefined })),
      }),
    };
  }
  if (a.action === "tout_mettre_a_jour") {
    if (!confirme(a)) {
      const l = await lire(ctx, "/clients");
      const aFaire = (l.clients ?? []).filter((c) => !c.suspendu && c.maj?.enRetard).map((c) => `${c.nom} (${c.version ?? "?"}, ${c.maj.enRetard} changement(s))`);
      return apercu(`Mettre à jour tous les clients, l'un après l'autre. Au premier échec (remis tout seul sur sa version d'avant), on s'arrête.\nEn retard : ${aFaire.join(", ") || "aucun d'après la dernière vérification"}.`);
    }
    return faire(ctx, "/tous/mettre-a-jour");
  }
  if (a.action === "creer") {
    const c = objet(a.champs);
    exiger(typeof c.nom === "string" && NOM_RE.test(c.nom), "champs.nom : 2 à 32 caractères, minuscules, chiffres et tirets.");
    if (!confirme(a)) return apercu(`Créer le client ${c.nom} (https://${c.nom}.<domaine>)${c.responsable ? `, invitation envoyée à ${c.responsable}` : ""}.`, c);
    return faire(ctx, "/clients", c);
  }
  const nom = nomClient(a);
  const chemin = (act) => `/clients/${nom}/${act}`;
  if (SIMPLES[a.action]) {
    const [act, dire] = SIMPLES[a.action];
    if (!confirme(a)) return apercu(dire(nom));
    return faire(ctx, chemin(act));
  }
  switch (a.action) {
    case "voir": {
      const [l, d] = await Promise.all([lire(ctx, "/clients"), lire(ctx, "/droits")]);
      const c = (l.clients ?? []).find((x) => x.nom === nom);
      exiger(c, `Client inconnu : ${nom}.`);
      return { texte: json({ ...c, droits: d.clients?.[nom] ?? null, site: d.sites?.[nom] ?? null }) };
    }
    case "equipe":
      return { texte: json(await lire(ctx, chemin("equipe"))) };
    case "journaux": {
      const j = await lire(ctx, chemin("journaux"));
      return { texte: String(j.lignes ?? "").slice(-20000) };
    }
    case "sauvegardes":
      return { texte: json(await lire(ctx, chemin("sauvegardes"))) };
    case "reactiver": {
      const corps = { ...(Number.isInteger(a.jours) && a.jours > 0 ? { essai: a.jours } : {}), ...(a.formule ? { formule: a.formule } : {}) };
      if (!confirme(a)) return apercu(`Réactiver ${nom}${corps.essai ? ` avec ${corps.essai} jours d'essai en plus` : " (s'il était en fin d'essai, il devient un client normal)"}${corps.formule ? `, formule ${corps.formule}` : ""}.`);
      return faire(ctx, chemin("reactiver"), corps);
    }
    case "canal":
      exiger(typeof a.canal === "string", "canal : instance (clients) ou beta-instance (bêta).");
      if (!confirme(a)) return apercu(`Passer ${nom} sur le canal ${a.canal} (sauvegarde avant, puis il prend la dernière version de ce canal).`);
      return faire(ctx, chemin("canal"), { canal: a.canal });
    case "essai": {
      exiger(Number.isInteger(a.jours) && a.jours >= 0, "jours : nombre de jours d'essai (0 = plus d'essai).");
      const corps = { jours: a.jours, ...(a.formule ? { formule: a.formule } : {}) };
      if (!confirme(a)) return apercu(a.jours ? `Essai de ${nom} : ${a.jours} jours à partir d'aujourd'hui.` : `${nom} n'est plus en essai${a.formule ? ` : il prend la formule ${a.formule}` : ""}.`);
      return faire(ctx, chemin("essai"), corps);
    }
    case "lecture_seule":
      exiger(typeof a.oui === "boolean", "oui : true (lecture seule) ou false (peut de nouveau tout modifier).");
      if (!confirme(a)) return apercu(a.oui ? `${nom} en lecture seule : il peut consulter et exporter, plus rien modifier.` : `${nom} peut de nouveau tout modifier.`);
      return faire(ctx, chemin("lecture"), { oui: a.oui });
    case "restaurer":
      exiger(typeof a.sauvegarde === "string", "sauvegarde : son id (lire avec action sauvegardes).");
      if (!confirme(a)) return apercu(`Remettre ${nom} dans l'état de la sauvegarde ${a.sauvegarde}. Ce qui a été fait depuis est perdu (une sauvegarde de l'état actuel est faite avant).`);
      return faire(ctx, chemin("restaurer"), { sauvegarde: a.sauvegarde, confirmation: nom });
    case "supprimer":
      if (!confirme(a)) return apercu(`SUPPRIMER ${nom} : son site s'arrête et ses comptes ne peuvent plus entrer. Ses données partent dans une archive (retour possible pendant la durée de garde).`);
      return faire(ctx, chemin("supprimer"), { confirmation: nom });
    case "inviter":
    case "renvoyer":
    case "retirer": {
      exiger(typeof a.email === "string" && a.email.includes("@"), "email : l'adresse de la personne.");
      const dire = { inviter: `Inviter ${a.email} dans l'équipe de ${nom} (email avec un lien valable 3 jours).`, renvoyer: `Renvoyer l'invitation de ${a.email} (${nom}).`, retirer: `Retirer ${a.email} de l'équipe de ${nom} : il ne peut plus entrer.` }[a.action];
      if (!confirme(a)) return apercu(dire);
      return faire(ctx, chemin(a.action), { email: a.email });
    }
    case "modules":
      return modules(nom, a, ctx);
    default:
      throw new Refus("Action inconnue.");
  }
}

/** Modules d'un client : on part de sa fiche et on ne change que ce qui est demandé. */
async function modules(nom, a, ctx) {
  const c = objet(a.champs);
  const [d, v] = await Promise.all([lire(ctx, "/droits"), lire(ctx, "/vente")]);
  const fiche = d.clients?.[nom];
  exiger(fiche, `${nom} n'a pas encore de fiche de droits.`);
  const base = fiche.sansOptions ?? { modules: fiche.modules, limites: fiche.limites };
  const formule = c.formule === undefined ? (fiche.formule ?? null) : c.formule;
  let mods = [...base.modules];
  let limites = { ...base.limites };
  if (formule !== (fiche.formule ?? null) && formule) {
    const f = (v.offres ?? []).find((x) => x.id === formule);
    exiger(f, `Formule inconnue : ${formule}.`);
    mods = [...f.modules];
    limites = { ...f.limites };
  }
  if (Array.isArray(c.modules)) mods = [...c.modules];
  for (const k of Array.isArray(c.ajouter) ? c.ajouter : []) if (!mods.includes(k)) mods.push(k);
  if (Array.isArray(c.retirer)) mods = mods.filter((k) => !c.retirer.includes(k));
  limites = { ...limites, ...objet(c.limites) };
  const corps = {
    client: nom,
    formule,
    modules: mods,
    limites,
    options: Array.isArray(c.options) ? c.options : (fiche.options ?? []).map(({ id, nb }) => ({ id, nb })),
    prixConvenu: c.prixConvenu === undefined ? (fiche.prixConvenu ?? null) : c.prixConvenu,
  };
  if (!confirme(a)) {
    const gagne = mods.filter((k) => !base.modules.includes(k));
    const perd = base.modules.filter((k) => !mods.includes(k));
    const limitesChangees = Object.fromEntries(Object.keys({ ...base.limites, ...limites }).filter((k) => base.limites[k] !== limites[k]).map((k) => [k, `${base.limites[k] ?? "—"} → ${limites[k] ?? "—"}`]));
    return apercu(`Modules de ${nom}. Son site suit dans la minute.`, {
      formule: formule === (fiche.formule ?? null) ? (fiche.offre ?? "à la carte") : `${fiche.offre ?? "à la carte"} → ${(v.offres ?? []).find((x) => x.id === formule)?.nom ?? "à la carte"}`,
      gagne,
      perd,
      limites: limitesChangees,
      options: corps.options,
      prixConvenu: corps.prixConvenu,
    });
  }
  const r = await ctx.appel("POST", "/droits", corps);
  if (r.statut >= 400) return { texte: `Refusé : ${r.json?.message ?? r.statut}`, erreur: true };
  return { texte: `Enregistré. Le site de ${nom} suit dans la minute.\n${json(r.json?.clients?.[nom] ?? {})}` };
}

// ------------------------------------------------------------ offres
async function offres(a, ctx) {
  const c = objet(a.champs);
  switch (a.action) {
    case "voir": {
      const [v, d] = await Promise.all([lire(ctx, "/vente"), lire(ctx, "/droits")]);
      return {
        texte: json({
          formules: v.offres,
          options: v.options,
          formuleEssai: v.essaiFormule ?? null,
          modulesEtLimites: d.fiches,
          nombresParDefaut: d.defauts,
          quiAQuoi: Object.fromEntries(Object.entries(d.clients ?? {}).map(([n, f]) => [n, { offre: f.offre ?? "à la carte", options: f.options ?? [], prixConvenu: f.prixConvenu ?? null, parMois: f.facture?.total ?? null, aFixer: f.facture?.manque ?? [] }])),
          editeur: { identite: v.identite, tva: v.tva, enVigueur: v.enVigueur, publie: v.publie, manques: v.manques },
        }),
      };
    }
    case "formule":
    case "option": {
      const liste = a.action === "formule" ? "offres" : "options";
      const v = await lire(ctx, "/vente");
      const id = c.id ?? a.id;
      const avant = id ? (v[liste] ?? []).find((x) => x.id === id) : null;
      exiger(!id || avant, `${a.action === "formule" ? "Formule" : "Option"} inconnue : ${id}.`);
      const corps = { ...(avant ?? {}), ...c, ...(id ? { id } : {}) };
      if (a.action === "formule" && corps.essai === undefined && id) corps.essai = v.essaiFormule === id;
      const route = a.action === "formule" ? "/formules" : "/options";
      if (!confirme(a)) {
        const p = await ctx.appel("POST", `${route}/apercu`, corps);
        if (p.statut >= 400) return { texte: `Refusé : ${p.json?.message ?? p.statut}`, erreur: true };
        return apercu(`${id ? "Modifier" : "Créer"} ${a.action === "formule" ? "la formule" : "l'option"} « ${corps.nom} ». La page Tarifs et la vitrine suivent dans la minute.`, { avant: avant ?? null, apres: corps, clientsQuiChangent: p.json?.touches ?? [], prixQuiChangent: p.json?.prix ?? [] });
      }
      const r = await ctx.appel("POST", route, corps);
      if (r.statut >= 400) return { texte: `Refusé : ${r.json?.message ?? r.statut}`, erreur: true };
      return { texte: `Enregistré.${r.json?.touches?.length ? ` Clients qui suivent : ${r.json.touches.map((t) => t.client).join(", ")}.` : ""}` };
    }
    case "retirer_formule":
    case "retirer_option":
    case "monter_formule": {
      const id = a.id ?? c.id;
      exiger(typeof id === "string", "id : celui de la formule ou de l'option.");
      const route = { retirer_formule: "/formules/retirer", retirer_option: "/options/retirer", monter_formule: "/formules/monter" }[a.action];
      if (!confirme(a)) return apercu({ retirer_formule: `Retirer la formule ${id} (refusé si un client la suit encore).`, retirer_option: `Retirer l'option ${id} (refusé si un client l'a encore).`, monter_formule: `Monter la formule ${id} d'un cran sur la page Tarifs.` }[a.action]);
      const r = await ctx.appel("POST", route, { id });
      if (r.statut >= 400) return { texte: `Refusé : ${r.json?.message ?? r.statut}`, erreur: true };
      return { texte: "Fait." };
    }
    case "editeur": {
      const v = await lire(ctx, "/vente");
      const { offres: _o, options: _p, essaiFormule: _e, manques: _m, ia: _i, ...actuel } = v;
      const voulu = { ...actuel, ...c, identite: { ...objet(actuel.identite), ...objet(c.identite) } };
      if (!confirme(a)) return apercu("Changer l'identité de l'éditeur et les réglages des textes légaux et de la page Tarifs.", { changements: c });
      const r = await ctx.appel("POST", "/vente", voulu);
      if (r.statut >= 400) return { texte: `Refusé : ${r.json?.message ?? r.statut}`, erreur: true };
      return { texte: `Enregistré.${r.json?.manques?.length ? ` Encore à remplir : ${json(r.json.manques)}` : ""}` };
    }
    default:
      throw new Refus("Action inconnue.");
  }
}

// ------------------------------------------------------------ messages
async function messages(a, ctx) {
  const c = objet(a.champs);
  if (a.action === "voir") return { texte: json(await lire(ctx, "/annonces")) };
  if (a.action === "support") {
    const l = (await lire(ctx, "/support")).demandes ?? [];
    return { texte: json((a.tout ? l : l.filter((d) => d.statut !== "ferme")).map((d) => ({ client: d.client, id: d.id, statut: d.statut, sujet: d.sujet ?? d.messages?.[0]?.texte?.slice(0, 120), date: d.date ?? d.maj, nonLu: d.luSupport === false || undefined }))) };
  }
  if (a.action.startsWith("support_")) {
    const nom = nomClient(a);
    exiger(typeof a.id === "string", "id : celui de la demande (lu avec action support).");
    if (a.action === "support_voir") {
      const t = ((await lire(ctx, "/support")).demandes ?? []).find((d) => d.client === nom && d.id === a.id);
      exiger(t, "Demande introuvable.");
      return { texte: json(t) };
    }
    const act = a.action.slice("support_".length);
    const corps = act === "repondre" ? { texte: a.texte ?? "", fermer: a.fermer === true } : act === "note" ? { texte: a.texte ?? "" } : {};
    if (act === "repondre" && !confirme(a)) return apercu(`Répondre à la demande ${a.id} de ${nom} : la réponse part par email et s'affiche dans son RecipeLog${corps.fermer ? ", puis la demande est fermée" : ""}.`, corps.texte);
    return faire(ctx, `/support/${nom}/${a.id}/${act}`, corps);
  }
  const route = { maintenance: "maintenance", bandeau: "bandeau", email: "message", terminer_maintenance: "terminer", annuler_maintenance: "annuler", retirer_bandeau: "retirer-bandeau" }[a.action];
  exiger(route, "Action inconnue.");
  const avecId = ["terminer_maintenance", "annuler_maintenance", "retirer_bandeau"].includes(a.action);
  if (avecId) exiger(typeof a.id === "string", "id : celui de la maintenance ou du bandeau (lu avec action voir).");
  if (!confirme(a)) {
    const dire = {
      maintenance: "Programmer une maintenance : les sites visés affichent une page d'attente entre debut et fin (bandeau et email de préavis avant si demandé).",
      bandeau: "Afficher un bandeau en haut du RecipeLog des clients visés.",
      email: "Envoyer cet email à toutes les équipes des clients visés.",
      terminer_maintenance: `Terminer tout de suite la maintenance ${a.id} (les sites rouvrent).`,
      annuler_maintenance: `Annuler la maintenance ${a.id}.`,
      retirer_bandeau: `Retirer le bandeau ${a.id}.`,
    }[a.action];
    return apercu(dire, avecId ? null : c);
  }
  return faire(ctx, `/annonces/${route}${avecId ? `/${a.id}` : ""}`, avecId ? {} : c);
}

// ------------------------------------------------------------ vitrine, IA, archives
async function vitrine(a, ctx) {
  switch (a.action) {
    case "etat": {
      const [v, n] = await Promise.all([lire(ctx, "/vitrine"), ctx.appel("GET", "/nouveautes")]);
      return { texte: json({ ...v, nouvelleVersion: sansHistorique(n.json?.vitrine) }) };
    }
    case "mettre_a_jour":
      if (!confirme(a)) return apercu("Mettre à jour le site vitrine (recipelog.cc) vers la dernière version de la branche site-vitrine.");
      return faire(ctx, "/vitrine/maj");
    case "bandeau": {
      const t = typeof a.texte === "string" ? a.texte : "";
      if (!confirme(a)) return apercu(t.trim() ? `Bandeau de la vitrine : « ${t.trim()} »` : "Retirer le bandeau de la vitrine.");
      return faire(ctx, "/vitrine/bandeau", { texte: t });
    }
    case "demande_traitee":
      exiger(typeof a.cle === "string", "cle : celle de la demande (lue avec action etat).");
      if (!confirme(a)) return apercu(`Marquer la demande ${a.cle} comme traitée.`);
      return faire(ctx, "/vitrine/traitee", { cle: a.cle });
    default:
      throw new Refus("Action inconnue.");
  }
}

async function ia(a, ctx) {
  const c = objet(a.champs);
  switch (a.action) {
    case "etat":
      return { texte: json(await lire(ctx, "/ia")) };
    case "choisir": {
      const { cle, ...reste } = c;
      const corps = { ...reste, ...(typeof cle === "string" && cle.trim() ? { cle } : {}) };
      if (!confirme(a)) return apercu("Changer l'IA qui lit les factures de tous les clients.", { ...reste, cle: corps.cle ? `…${corps.cle.trim().slice(-4)}` : "inchangée" });
      return faire(ctx, "/ia/cle", corps);
    }
    case "retirer_cle":
      if (!confirme(a)) return apercu("Retirer la clé de l'IA : plus aucune lecture de facture par IA tant qu'une autre clé n'est pas mise.");
      return faire(ctx, "/ia/cle", { cle: null });
    case "defauts":
      if (!confirme(a)) return apercu("Changer les nombres par défaut de la lecture par IA (les clients sans réglage propre suivent).", c);
      return faire(ctx, "/ia/defauts", c);
    default:
      throw new Refus("Action inconnue.");
  }
}

async function archives(a, ctx) {
  if (a.action === "liste") return { texte: json(await lire(ctx, "/archives")) };
  if (a.action === "duree") {
    exiger(Number.isInteger(a.jours), "jours : durée de garde des archives.");
    if (!confirme(a)) return apercu(`Garder les archives des clients supprimés ${a.jours} jours.`);
    return faire(ctx, "/archives/reglages", { jours: a.jours });
  }
  exiger(typeof a.id === "string" && /^[a-z0-9-]+$/.test(a.id), "id : celui de l'archive (lu avec action liste).");
  const l = (await lire(ctx, "/archives")).archives ?? [];
  const arch = l.find((x) => x.id === a.id);
  exiger(arch, "Archive introuvable.");
  if (a.action === "garder") return faire(ctx, `/archives/${a.id}/garder`);
  if (a.action === "restaurer") {
    if (!confirme(a)) return apercu(`Faire revenir ${arch.nom} depuis son archive${a.inviter ? ", et renvoyer les invitations à son équipe" : ""}.`);
    return faire(ctx, `/archives/${a.id}/restaurer`, { confirmation: arch.nom, inviter: a.inviter === true });
  }
  if (a.action === "effacer") {
    if (!confirme(a)) return apercu(`EFFACER pour toujours l'archive de ${arch.nom}. Impossible de revenir en arrière.`);
    return faire(ctx, `/archives/${a.id}/effacer`, { confirmation: arch.nom });
  }
  throw new Refus("Action inconnue.");
}

async function suivre(a, ctx) {
  exiger(typeof a.tache === "string" && /^[0-9a-f]{16}$/.test(a.tache), "tache : le numéro rendu par l'action (16 caractères).");
  return attendre({ ...ctx, attenteMax: 0, pas: 1 }, a.tache);
}

const PAR_NOM = { plateforme, clients, offres, messages, vitrine, ia, archives, suivre };

/**
 * Lance un outil. ctx.appel(methode, chemin, corps) → { statut, json } (le moteur).
 * Rend { texte, erreur } ; une demande impossible donne erreur=true avec la raison.
 */
export async function executer(nom, args, ctx) {
  const f = Object.hasOwn(PAR_NOM, nom) ? PAR_NOM[nom] : null;
  if (!f) return { texte: `Outil inconnu : ${nom}.`, erreur: true };
  const a = objet(args);
  if (nom !== "suivre" && typeof a.action !== "string") return { texte: "action manquante.", erreur: true };
  try {
    return await f(a, ctx);
  } catch (e) {
    if (e instanceof Refus) return { texte: e.message, erreur: true };
    throw e;
  }
}
