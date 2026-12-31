#!/usr/bin/env bash
# ============================================================
# deploy/hub/proxmox.sh : installe RecipeLog (version du hub) en une seule commande, sur l'hôte Proxmox.
#
# À coller dans Proxmox → le nœud → Shell :
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/SuperNon0/recipelogs/hub/deploy/hub/proxmox.sh)"
# Avec des options, ajouter à la fin : recipelog --option
#   --etat          dit où on en est, ne change rien
#   --rafraichir    le jour du vrai passage : reprend une copie toute fraîche de l'ancien site
#   --commit <sha>  installe exactement cette version ; --branche <nom> : une autre branche que « hub »
#
# Il pose ses questions au début, puis travaille tout seul, détaché : la fenêtre peut se fermer, relancer la même
# commande rouvre l'affichage. Il crée un conteneur neuf, prend une copie de l'instance « noe » dans la machine de la
# plateforme (il n'y fait QUE sauvegarder et exporter), et lance deploy/hub/installer.sh dans le conteneur.
# L'ancien RecipeLog n'est jamais modifié. Ce script n'efface jamais un conteneur.
# ============================================================

VM_NOM="recipelog-plateforme"
INSTANCE="noe"
DEPOT_NOM="SuperNon0/recipelogs"
DOSSIER="/root/.recipelog-hub"           # 0700 : réglages, script détaché, archive le temps du passage
JOURNAL="/root/recipelog-hub.log"
VERROU="/run/lock/recipelog-hub.lock"
MARQUE="recipelog-hub-"                  # description du conteneur : recipelog-hub-<32 caractères>, écrite par ce script
MARQUE_CT="/etc/recipelog-hub"           # la même, dans le conteneur
CT_NOM="recipelog-hub"
DISQUE=16; MEMOIRE=4096; COEURS=2

etape() { printf '\n==> %s\n' "$*"; }
attention() { printf '⚠ %s\n' "$*"; }
stop() { printf '\n❌ %s\n' "$*" >&2; exit 1; }              # avant le travail : rien n'a été créé
demander() { # demander VAR "question" défaut
  local val=""
  read -r -p "  $2${3:+ [$3]} : " val < /dev/tty || stop "Pas de clavier : lance la commande dans le Shell de Proxmox."
  printf -v "$1" '%s' "${val:-${3:-}}"
}
oui() { # une vraie confirmation : « oui » écrit en entier
  local val=""
  read -r -p "  $1 (oui / non) : " val < /dev/tty || return 1
  val="$(tr '[:upper:]' '[:lower:]' <<< "${val}" | tr -d ' ')"
  [ "${val}" = oui ]
}

# ------------------------------------------------------------ la machine de la plateforme
# champ <nom> : lit un champ de la réponse JSON de « qm guest exec » (Perl est toujours là : Proxmox est écrit avec).
champ() { perl -MJSON::PP -0777 -e 'my $d = eval { decode_json(<STDIN>) } or exit 1; my $v = $d->{$ARGV[0]}; binmode STDOUT, ":utf8"; print defined $v ? (ref $v ? ($$v ? 1 : 0) : $v) : ""' "$1"; }

# vm <délai en s> <commande> : lance dans la VM, écrit la sortie. Échoue si la commande échoue OU si la réponse est
# coupée, et dit pourquoi sur la sortie d'erreur (le journal, pendant le travail).
vm() {
  local json code
  json="$(qm guest exec "${VMID}" --timeout "$1" -- bash -c "$2" 2>/dev/null)" || { echo "  (la machine de la plateforme ne répond pas)" >&2; return 1; }
  [ "$(champ exited <<< "${json}")" = 1 ] || { echo "  (la commande n'a pas fini à temps)" >&2; return 1; }
  code="$(champ exitcode <<< "${json}")" || return 1
  if [ "${code}" != 0 ]; then champ err-data <<< "${json}" | tail -n 3 | sed 's/^/  (plateforme) /' >&2; return 1; fi
  [ -z "$(champ out-truncated <<< "${json}" | tr -d 0)" ] || { echo "  (réponse coupée)" >&2; return 1; }
  champ out-data <<< "${json}"
}

ancien_marche() { [ "$(vm 30 "docker inspect -f '{{.State.Running}}' rl-${INSTANCE}")" = true ]; } 2>/dev/null

# ------------------------------------------------------------ notre conteneur
description() { pct config "$1" 2>/dev/null | sed -nE "s/^description: .*(${MARQUE}[0-9a-f]{32}).*/\1/p" | head -n 1; }
# Le nôtre : la marque est dans sa description, et la même dans son fichier (s'il a déjà pu être écrit).
trouver_ct() {
  local id m d liste trouve=""
  liste="$(pct list | awk 'NR>1 {print $1}')" || return 1
  for id in ${liste}; do
    m="$(description "${id}")"
    [ -n "${m}" ] || continue
    if pct status "${id}" | grep -q running; then
      d="$(pct exec "${id}" -- cat "${MARQUE_CT}" 2>/dev/null || true)"
      [ -z "${d}" ] || [ "${d}" = "${m}" ] || continue
    fi
    [ -z "${trouve}" ] || stop "Deux conteneurs viennent de ce script (${trouve} et ${id}) : efface d'abord celui qui ne sert pas."
    trouve="${id}"
  done
  echo "${trouve}"
}
installe() { pct exec "$1" -- test -f /var/lib/recipelog-hub/installe 2>/dev/null; }
allumer() { # allumer <ct> : démarre et attend le réseau
  pct status "$1" | grep -q running || pct start "$1" || return 1
  local _
  for _ in $(seq 1 45); do pct exec "$1" -- getent hosts github.com >/dev/null 2>&1 && return 0; sleep 2; done
  return 1
}

# ------------------------------------------------------------ l'affichage du travail détaché
travaille() { ! flock -n "${VERROU}" true; }
suivre() {
  echo "Tu peux fermer cette fenêtre : le travail continue. Relance la même commande pour revoir où il en est."
  local vide=0 suivi
  tail -n +1 -f "${JOURNAL}" & suivi=$!
  trap 'kill ${suivi} 2>/dev/null; echo; echo "Affichage fermé, le travail continue."; exit 0' INT
  while [ ! -f "${DOSSIER}/resultat" ]; do
    sleep 1
    if travaille; then vide=0; else vide=$((vide + 1)); fi
    [ "${vide}" -lt 15 ] || break
  done
  sleep 1; kill "${suivi}" 2>/dev/null; wait "${suivi}" 2>/dev/null
  if [ ! -f "${DOSSIER}/resultat" ]; then
    printf '\n❌ Le travail s'\''est arrêté d'\''un coup (serveur éteint ?). Relance la même commande : elle reprend dans le même conteneur.\n' >&2
    return 1
  fi
  return "$(cat "${DOSSIER}/resultat")"
}
detacher() { # lance « travail » à part, avec les fonctions de ce script et ses réglages
  local v
  mkdir -p "${DOSSIER}" && chmod 700 "${DOSSIER}" || stop "Impossible d'écrire dans ${DOSSIER}."
  {
    echo '#!/usr/bin/env bash'
    for v in VM_NOM INSTANCE DEPOT_NOM DOSSIER JOURNAL VERROU MARQUE MARQUE_CT CT_NOM DISQUE MEMOIRE COEURS VMID CTID IP PASSERELLE_IP PONT STOCK BRANCHE COMMIT ADRESSE NOUVEAU ID_MARQUE MODE ACCORD; do
      printf '%s=%q\n' "${v}" "${!v}"
    done
    declare -f
    echo travail
  } > "${DOSSIER}/travail.sh" || stop "Impossible d'écrire dans ${DOSSIER} (disque plein ?). Rien n'a été créé."
  chmod 600 "${DOSSIER}/travail.sh"
  rm -f "${DOSSIER}/resultat"
  (umask 077; : > "${JOURNAL}") && chmod 600 "${JOURNAL}"
  exec 9>&-                                       # le travail prend le verrou à son tour
  if command -v systemd-run >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1 || [ -d /run/systemd/system ]; then
    systemctl reset-failed recipelog-hub >/dev/null 2>&1
    systemd-run --quiet --unit=recipelog-hub --collect --setenv=HOME=/root --setenv=PATH="${PATH}" \
      bash "${DOSSIER}/travail.sh" || stop "Le travail n'a pas pu démarrer. Rien n'a été créé."
  else
    setsid bash "${DOSSIER}/travail.sh" < /dev/null > /dev/null 2>&1 &
  fi
}

# ------------------------------------------------------------ le travail (détaché)
rate() { # rate <ce qui a raté> : dit l'état vrai, puis quoi faire
  printf '\n❌ %s\n' "$1"
  trap - EXIT INT TERM HUP
  menage
  if ancien_marche; then echo "Ton RecipeLog actuel marche toujours, rien n'y a changé."
  else echo "Ce script n'a rien changé à ton RecipeLog actuel, mais je n'ai pas pu vérifier qu'il répond en ce moment."; fi
  if [ "${CREE:-0}" = 1 ]; then
    if pct stop "${CTID}" >/dev/null 2>&1; then echo "Le nouveau conteneur ${CTID} est arrêté et gardé."; else echo "Le nouveau conteneur ${CTID} est gardé."; fi
    echo "Pour l'effacer, si tu préfères repartir de zéro : pct stop ${CTID} ; pct destroy ${CTID}"
  elif [ "${MODE}" = rafraichir ]; then echo "Le message au-dessus dit quelles données sont en place dans le nouveau site."
  elif [ "${NOUVEAU}" = 1 ]; then echo "Aucun conteneur n'a été créé."; fi
  echo "Quoi faire : relance la même commande, elle reprend où il faut. Le détail est dans ${JOURNAL}."
  finir 1
}
finir() {
  trap - EXIT INT TERM HUP
  menage
  echo "$1" > "${DOSSIER}/resultat"
  exit "$1"
}
menage() { # les copies ne restent nulle part
  rm -f "${DOSSIER}/copie.tar.gz" "${DOSSIER}/copie.tar.gz.partiel" "${DOSSIER}/installer.sh"
  [ -z "${FICHIER_VM:-}" ] || vm 60 "rm -f '${FICHIER_VM}'" >/dev/null || attention "La copie provisoire ${FICHIER_VM} est restée dans la machine de la plateforme."
  FICHIER_VM=""
  if [ -n "${POUSSE:-}" ]; then pct exec "${CTID}" -- rm -f /root/recipelog-copie.tar.gz /root/recipelog-installer.sh >/dev/null 2>&1; fi
  POUSSE=""
}

prendre_copie() { # une sauvegarde toute fraîche de l'instance, sortie de la VM par morceaux et contrôlée
  local id infos taille empreinte morceau=$((1024 * 1024)) pos=0 lu essais=0 f="${DOSSIER}/copie.tar.gz" libre attendu nb
  etape "Copie de ton RecipeLog actuel (il continue de marcher)"
  # Des restes d'un passage coupé net (serveur éteint) : seulement les fichiers à ce nom, les nôtres.
  vm 60 "rm -f /var/tmp/recipelog-hub-copie.*" >/dev/null || return 1
  id="$(vm 1800 "recipelog-instance sauvegarder ${INSTANCE} --etiquette hub" | grep -oE '[0-9]{8}-[0-9]{6}' | tail -n 1)"
  [[ "${id}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || { echo "La sauvegarde de « ${INSTANCE} » n'a pas pu être faite."; return 1; }
  echo "Sauvegarde ${id} faite."
  FICHIER_VM="$(vm 60 "umask 077; mktemp /var/tmp/recipelog-hub-copie.XXXXXXXX" | tr -d '\n')"
  [[ "${FICHIER_VM}" =~ ^/var/tmp/recipelog-hub-copie\.[A-Za-z0-9]+$ ]] || { FICHIER_VM=""; echo "Pas de fichier provisoire dans la VM (disque plein ?)."; return 1; }
  vm 1800 "set -o pipefail; recipelog-instance exporter ${INSTANCE} ${id} > '${FICHIER_VM}' && sync" >/dev/null \
    || { echo "L'export a raté dans la VM (disque plein ?)."; return 1; }
  infos="$(vm 300 "stat -c %s '${FICHIER_VM}' && sha256sum < '${FICHIER_VM}' | cut -d' ' -f1")" || { echo "L'export ne se relit pas."; return 1; }
  taille="$(sed -n 1p <<< "${infos}")"; empreinte="$(sed -n 2p <<< "${infos}")"
  [[ "${taille}" =~ ^[1-9][0-9]*$ ]] && [[ "${empreinte}" =~ ^[0-9a-f]{64}$ ]] || { echo "L'export de la VM est vide ou illisible."; return 1; }
  libre="$(df -PB1 "${DOSSIER}" | awk 'NR==2 {print $4}')"
  [ "${libre:-0}" -gt $((taille + 500000000)) ] || { echo "Pas assez de place sur le serveur Proxmox pour la copie ($((taille / 1048576)) Mo)."; return 1; }

  # L'agent de la VM limite la taille d'une réponse : morceaux en base64, plus petits si l'un est coupé.
  (umask 077; : > "${f}.partiel") || return 1
  while [ "${pos}" -lt "${taille}" ]; do
    if vm 120 "tail -c +$((pos + 1)) '${FICHIER_VM}' | head -c ${morceau} | base64 -w0" 2>/dev/null | base64 -d > "${f}.bout" 2>/dev/null \
      && [ "${PIPESTATUS[0]}" = 0 ] && lu="$(stat -c %s "${f}.bout")" \
      && [ "${lu}" = $((taille - pos < morceau ? taille - pos : morceau)) ]; then
      cat "${f}.bout" >> "${f}.partiel" || { rm -f "${f}.bout"; echo "Plus de place sur le serveur Proxmox."; return 1; }
      pos=$((pos + lu)); essais=0
    else
      essais=$((essais + 1)); [ "${essais}" -lt 8 ] || { rm -f "${f}.bout"; echo "La copie n'arrive pas jusqu'ici (arrêtée à $((pos / 1024)) Ko sur $((taille / 1024)))."; return 1; }
      [ "${morceau}" -le 65536 ] || morceau=$((morceau / 2))
      sleep 1
    fi
  done
  rm -f "${f}.bout"
  [ "$(stat -c %s "${f}.partiel")" = "${taille}" ] && [ "$(sha256sum < "${f}.partiel" | cut -d' ' -f1)" = "${empreinte}" ] \
    || { echo "La copie reçue n'est pas identique à celle de la VM : elle est jetée."; return 1; }
  mv "${f}.partiel" "${f}" || return 1

  # Contrôle de l'archive avant qu'elle serve (la base elle-même est relue dans le conteneur).
  local liste; liste="$(tar -tzf "${f}" 2>/dev/null)" || { echo "L'archive est abîmée."; return 1; }
  grep -qx 'base.dump' <<< "${liste}" && grep -qx 'infos.json' <<< "${liste}" && grep -qE '^fichiers(/|\.tar\.gz$)' <<< "${liste}" \
    || { echo "Il manque des parties dans l'archive."; return 1; }
  attendu="$(tar -xzOf "${f}" infos.json | sed -n 's/.*"nbFichiers":\([0-9]*\).*/\1/p')"
  if grep -q '^fichiers/uploads/' <<< "${liste}"; then
    nb="$(grep '^fichiers/uploads/' <<< "${liste}" | grep -vc '/$')"
    [ "${nb}" = "${attendu}" ] || { echo "Photos et factures : ${nb} dans l'archive, ${attendu} attendues."; return 1; }
  fi
  echo "Copie contrôlée : $((taille / 1024)) Ko, ${attendu:-?} photos et factures."
}

creer_ct() {
  local stock_modeles modele
  etape "Création du conteneur ${CTID}"
  stock_modeles="$(pvesm status -content vztmpl | awk 'NR>1 && $3=="active" {print $1; exit}')"
  [ -n "${stock_modeles}" ] || { echo "Aucun stockage n'accepte les modèles de conteneurs."; return 1; }
  pveam update >/dev/null 2>&1 || attention "Liste des modèles pas rafraîchie."
  modele="$(pveam list "${stock_modeles}" | grep -oE 'debian-13-standard_[^ ]+' | sort -V | tail -n 1)"
  if [ -z "${modele}" ]; then
    modele="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-13-standard' | sort -V | tail -n 1)"
    [ -n "${modele}" ] || modele="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-12-standard' | sort -V | tail -n 1)"
    [ -n "${modele}" ] || { echo "Aucun modèle Debian trouvé."; return 1; }
    pveam download "${stock_modeles}" "${modele}" >/dev/null 2>&1 || { echo "Le modèle Debian ne se télécharge pas (Internet ?)."; return 1; }
  fi
  # Pas de mot de passe root : on entre avec « pct enter ». La marque dit que ce conteneur vient d'ici.
  pct create "${CTID}" "${stock_modeles}:vztmpl/${modele}" --hostname "${CT_NOM}" --description "${ID_MARQUE}" \
    --cores "${COEURS}" --memory "${MEMOIRE}" --swap 1024 --rootfs "${STOCK}:${DISQUE}" \
    --net0 "name=eth0,bridge=${PONT},ip=${IP},gw=${PASSERELLE_IP}" --unprivileged 1 --features nesting=1 --onboot 1 --ostype debian >/dev/null \
    || { [ "$(description "${CTID}")" != "${ID_MARQUE}" ] || CREE=1; echo "Proxmox n'a pas pu créer le conteneur."; return 1; }
  CREE=1
  echo "${modele}, ${COEURS} cœurs, ${MEMOIRE} Mo, ${DISQUE} Go, ${IP}"
}

travail() {
  set -uo pipefail
  exec > "${JOURNAL}" 2>&1 < /dev/null
  exec 9> "${VERROU}"
  flock -w 20 9 || { echo "❌ Un autre passage est déjà en cours."; echo 1 > "${DOSSIER}/resultat"; exit 1; }
  CREE=0; FICHIER_VM=""; POUSSE="";
  trap 'rate "Le travail a été interrompu."' EXIT INT TERM HUP
  echo "RecipeLog, version du hub : $(date '+%d/%m/%Y %H:%M'), version ${COMMIT:0:7}"

  curl -fsSL --max-time 60 -o "${DOSSIER}/installer.sh" "https://raw.githubusercontent.com/${DEPOT_NOM}/${COMMIT}/deploy/hub/installer.sh" \
    && tail -n 1 "${DOSSIER}/installer.sh" | grep -qx 'principal "$@"' && bash -n "${DOSSIER}/installer.sh" \
    || rate "Le script d'installation ne se télécharge pas depuis GitHub."
  prendre_copie || rate "La copie de ton RecipeLog actuel n'a pas pu être prise."

  [ "${NOUVEAU}" = 0 ] || creer_ct || rate "Le conteneur n'a pas pu être créé."
  allumer "${CTID}" || rate "Le conteneur ${CTID} ne démarre pas, ou n'a pas Internet (adresse IP, box)."
  POUSSE=1
  printf '%s\n' "${ID_MARQUE}" > "${DOSSIER}/marque" && pct push "${CTID}" "${DOSSIER}/marque" "${MARQUE_CT}" --perms 644 \
    && pct push "${CTID}" "${DOSSIER}/installer.sh" /root/recipelog-installer.sh --perms 700 \
    && pct push "${CTID}" "${DOSSIER}/copie.tar.gz" /root/recipelog-copie.tar.gz --perms 600 \
    || rate "Les fichiers n'ont pas pu être mis dans le conteneur (place ?)."

  local options=(--archive /root/recipelog-copie.tar.gz --branche "${BRANCHE}" --adresse "${ADRESSE}")
  if [ "${MODE}" = rafraichir ]; then options+=(--rafraichir --accord "${ACCORD}"); else options+=(--commit "${COMMIT}"); fi
  pct exec "${CTID}" -- bash /root/recipelog-installer.sh "${options[@]}" || rate "L'installation dans le conteneur s'est arrêtée (raison juste au-dessus)."

  etape "Redémarrage du conteneur, pour vérifier que tout revient seul"
  pct reboot "${CTID}" --timeout 120 || rate "Le conteneur ne redémarre pas."
  allumer "${CTID}" || rate "Le conteneur ne revient pas après un redémarrage."
  pct exec "${CTID}" -- bash /root/recipelog-installer.sh --verifier || rate "RecipeLog ne revient pas après un redémarrage du conteneur."
  ancien_marche && echo "Ton RecipeLog actuel (noe) marche toujours." || attention "Je n'ai pas pu vérifier que ton RecipeLog actuel répond (ce script n'y a rien changé)."

  local ip; ip="$(pct exec "${CTID}" -- hostname -I | awk '{print $1}')"
  if [ "${MODE}" = rafraichir ]; then
    printf '\n✅ Copie fraîche en place dans le conteneur %s. L'\''ancienne base du nouveau site est gardée à côté.\n' "${CTID}"
  else
    printf '\n✅ RecipeLog est installé : conteneur %s, adresse %s:3000\n' "${CTID}" "${ip}"
    echo "Tant qu'il n'est pas branché au hub, il refuse tout le monde : c'est normal."
    echo "Il reste, dans le hub :"
    echo "  1. Sites → Ajouter : RecipeLog, ${ADRESSE#https://}, cible ${ip}:3000, avec agent, Node, code existant, dossier /opt/recipelog,"
    echo "     service et compte « recipelog », branche ${BRANCHE}, « Moi seul »."
    echo "  2. Coller la commande de l'agent dans ce conteneur : pct enter ${CTID}"
    echo "  3. Ouvrir ${ADRESSE}"
  fi
  finir 0
}

# ------------------------------------------------------------ avant de toucher à quoi que ce soit
# Les adresses fixes déjà données aux conteneurs et aux machines de Proxmox, même éteints (un ping ne les voit pas).
adresses_donnees() {
  find "${PVE:-/etc/pve}/nodes" -name '*.conf' \( -path '*/lxc/*' -o -path '*/qemu-server/*' \) -exec cat {} + 2>/dev/null \
    | grep -E '^(net|ipconfig)[0-9]+:' | grep -oE '\bip=([0-9]{1,3}\.){3}[0-9]{1,3}' | cut -d= -f2 | sort -u
}
ip_libre() { # personne ne répond, et aucune machine de Proxmox ne l'a dans ses réglages (relevés dans PRISES)
  ! grep -qxF -- "$1" <<< "${PRISES}" && ! ping -c1 -W1 "$1" >/dev/null 2>&1
}

controles() {
  local c
  [ "$(id -u)" = 0 ] || stop "À lancer en root dans le Shell du nœud Proxmox."
  for c in pct qm pvesh pvesm pveam perl curl flock base64 sha256sum; do command -v "${c}" >/dev/null 2>&1 || stop "« ${c} » est introuvable : lance la commande dans le Shell du nœud Proxmox, pas dans un conteneur."; done
  perl -MJSON::PP -e 1 2>/dev/null || stop "Il manque un module à Perl (JSON::PP) sur ce serveur."
}
version() { # la version demandée existe-t-elle sur GitHub ?
  local r
  r="$(curl -fsSL --max-time 20 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/${DEPOT_NOM}/commits/${COMMIT:-${BRANCHE//\//%2F}}")" \
    || stop "GitHub ne répond pas, ou la version « ${COMMIT:-${BRANCHE}} » n'existe pas. Rien n'a été créé."
  [[ "${r}" =~ ^[0-9a-f]{40}$ ]] || stop "GitHub a donné une réponse illisible. Rien n'a été créé."
  COMMIT="${r}"
}
plateforme() {
  VMID="$(qm list | awk -v n="${VM_NOM}" 'NR>1 && $2==n {print $1}')"
  [[ "${VMID}" =~ ^[0-9]+$ ]] || demander VMID "Numéro de la machine de la plateforme RecipeLog (« ${VM_NOM} » introuvable)" ""
  [[ "${VMID}" =~ ^[0-9]+$ ]] || stop "Il faut le numéro de la machine de la plateforme. Rien n'a été créé."
  qm status "${VMID}" 2>/dev/null | grep -q running || stop "La machine de la plateforme (${VMID}) n'est pas allumée. Rien n'a été créé."
  qm guest cmd "${VMID}" ping >/dev/null 2>&1 || stop "L'agent de la machine ${VMID} ne répond pas (qemu-guest-agent). Rien n'a été créé."
  vm 30 "command -v recipelog-instance" >/dev/null 2>&1 || stop "La machine ${VMID} n'est pas celle de la plateforme RecipeLog. Rien n'a été créé."
  vm 30 "test -d \"\${DONNEES:-/srv/recipelog}/instances/${INSTANCE}\"" >/dev/null 2>&1 || stop "L'instance « ${INSTANCE} » n'existe pas sur la plateforme. Rien n'a été créé."
}
questions() {
  local pont ip_node base n proposee="" stocks defaut libre PRISES
  PRISES="$(adresses_donnees)" || true
  pont="$(ip -o link show | awk -F': ' '$2 ~ /^vmbr[0-9]+$/ {print $2; exit}')"; PONT="${pont:-vmbr0}"
  echo; echo "Entrée = garder la valeur proposée."
  demander CTID "Numéro du nouveau conteneur" "$(pvesh get /cluster/nextid)"
  [[ "${CTID}" =~ ^[1-9][0-9]{2,8}$ ]] || stop "Numéro invalide. Rien n'a été créé."
  if pct status "${CTID}" >/dev/null 2>&1 || qm status "${CTID}" >/dev/null 2>&1; then stop "Le numéro ${CTID} est déjà pris par une autre machine. Rien n'a été touché."; fi
  ip_node="$(ip -4 -o addr show dev "${PONT}" | awk '{print $4; exit}')"
  if [ -n "${ip_node}" ]; then
    base="${ip_node%/*}"; base="${base%.*}"
    for n in $(seq 60 90); do if ip_libre "${base}.${n}"; then proposee="${base}.${n}/${ip_node#*/}"; break; fi; done
  fi
  while :; do
    demander IP "Son adresse IP fixe, libre" "${proposee}"
    [[ "${IP}" == */* ]] || IP="${IP}/${ip_node#*/}"
    [[ "${IP}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || { echo "  Exemple : 192.168.0.60"; continue; }
    ip_libre "${IP%/*}" || { echo "  Cette adresse est déjà prise (une machine répond, ou Proxmox l'a déjà donnée)."; continue; }
    break
  done
  demander PASSERELLE_IP "Adresse de ta box" "$(ip route | awk '/^default/ {print $3; exit}')"
  [[ "${PASSERELLE_IP}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || stop "Adresse de la box invalide. Rien n'a été créé."
  stocks="$(pvesm status -content rootdir | awk 'NR>1 && $3=="active" {print $1}')"
  [ -n "${stocks}" ] || stop "Aucun stockage n'accepte de conteneur. Rien n'a été créé."
  defaut="$(grep -x local-lvm <<< "${stocks}" || head -n 1 <<< "${stocks}")"
  if [ "$(wc -l <<< "${stocks}")" = 1 ]; then STOCK="${stocks}"; else demander STOCK "Stockage ($(paste -sd' ' <<< "${stocks}"))" "${defaut}"; fi
  grep -qx -- "${STOCK}" <<< "${stocks}" || stop "Stockage inconnu. Rien n'a été créé."
  libre="$(pvesm status -content rootdir | awk -v s="${STOCK}" '$1==s {print $6}')"
  [ "${libre:-0}" -ge $(((DISQUE + 4) * 1048576)) ] || stop "Pas assez de place sur ${STOCK} : il faut $((DISQUE + 4)) Go libres. Rien n'a été créé."
  libre="$(awk '/^MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)"
  [ "${libre:-0}" -ge 2048 ] || stop "Il ne reste que ${libre:-?} Mo de mémoire libre sur le serveur : il en faut 2048. Rien n'a été créé."
  libre="$(df -Pm /root | awk 'NR==2 {print $4}')"
  [ "${libre:-0}" -ge 1024 ] || stop "Il reste moins de 1 Go sur le disque du serveur Proxmox. Rien n'a été créé."
}

principal() {
  set -uo pipefail
  local ct
  MODE=installer; BRANCHE=hub; COMMIT=""; ADRESSE="https://recipelog.super-nono.cc"; ACCORD=""; NOUVEAU=1; CTID=""; VMID=""
  IP=""; PASSERELLE_IP=""; PONT=""; STOCK=""; ID_MARQUE="";
  while [ $# -gt 0 ]; do
    case "$1" in
      --etat) MODE=etat; shift ;;
      --rafraichir) MODE=rafraichir; shift ;;
      --branche) BRANCHE="${2:-}"; shift 2 || stop "Il manque le nom de la branche." ;;
      --commit) COMMIT="${2:-}"; shift 2 || stop "Il manque le numéro de version." ;;
      *) stop "Option inconnue : $1" ;;
    esac
  done
  [[ "${BRANCHE}" =~ ^[A-Za-z0-9._/-]+$ ]] || stop "Branche invalide."
  [[ "${COMMIT}" =~ ^([0-9a-f]{40})?$ ]] || stop "Version invalide : il faut les 40 caractères du commit."
  controles
  printf '\nRecipeLog dans ton hub\n'

  exec 9> "${VERROU}" || stop "Impossible de poser le verrou."
  if ! flock -n 9; then
    exec 9>&-
    if [ -f "${DOSSIER}/travail.sh" ] && [ -f "${JOURNAL}" ]; then echo "Un passage est déjà en cours, le voici."; suivre; return; fi
    stop "Cette commande est déjà ouverte dans une autre fenêtre."
  fi

  ct="$(trouver_ct)" || stop "La liste des conteneurs ne se lit pas (raison juste au-dessus, sinon : pct list). Rien n'a été touché."
  if [ "${MODE}" = etat ]; then
    if [ -z "${ct}" ]; then echo "Rien n'est installé par ce script sur ce serveur."; return 0; fi
    echo "Conteneur ${ct} : $(pct status "${ct}")"
    pct status "${ct}" | grep -q running || return 0
    installateur "${ct}" --etat
    return
  fi

  if [ -n "${ct}" ]; then
    NOUVEAU=0; CTID="${ct}"; ID_MARQUE="$(description "${ct}")"
    allumer "${ct}" || stop "Le conteneur ${ct} existe déjà mais ne démarre pas, ou n'a pas Internet. Rien n'a été changé."
    if installe "${ct}" && [ "${MODE}" = installer ]; then
      installateur "${ct}" --verifier || stop "RecipeLog est installé dans le conteneur ${ct}, mais quelque chose ne va pas. Ses données n'ont pas été touchées."
      echo "✅ RecipeLog est déjà installé dans le conteneur ${ct} : rien n'a été remplacé."
      echo "   Pour reprendre une copie fraîche de l'ancien site, le jour du passage : la même commande avec « recipelog --rafraichir » à la fin."
      return 0
    fi
    installe "${ct}" || [ "${MODE}" = installer ] || stop "RecipeLog n'est pas encore installé : lance d'abord la commande sans --rafraichir."
  elif [ "${MODE}" = rafraichir ]; then
    stop "RecipeLog n'est pas encore installé : lance d'abord la commande sans --rafraichir."
  elif ct="$(pct list | awk -v n="${CT_NOM}" 'NR>1 && $NF==n {print $1; exit}')" && [ -n "${ct}" ]; then
    stop "Le conteneur ${ct} s'appelle déjà « ${CT_NOM} » mais ne vient pas de ce script. Rien n'a été touché : renomme-le, puis relance."
  fi

  version
  plateforme
  if [ "${NOUVEAU}" = 1 ]; then
    questions
    ID_MARQUE="${MARQUE}$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
    printf '\nRésumé\n  Nouveau conteneur %s, adresse %s, sur %s (%s Go, %s Mo de mémoire)\n' "${CTID}" "${IP%/*}" "${STOCK}" "${DISQUE}" "${MEMOIRE}"
  elif [ "${MODE}" = rafraichir ]; then
    ACCORD="$(installateur "${CTID}" --changements)"
    [[ "${ACCORD}" =~ ^[0-9]+$ ]] || stop "Les recettes changées sur le nouveau site ne se comptent pas. Rien n'a été changé."
    printf '\nRésumé\n  Conteneur %s : ses données seront remplacées par une copie toute fraîche de « %s ».\n' "${CTID}" "${INSTANCE}"
    if [ "${ACCORD}" = 0 ]; then echo "  Aucune recette n'a été ajoutée ni changée sur le nouveau site depuis la dernière copie."
    else echo "  ⚠ ${ACCORD} recette(s) ajoutée(s) ou changée(s) sur le nouveau site depuis la dernière copie seront remplacées."; fi
    echo "  L'ancienne base du nouveau site est gardée à côté. Claude et le robot déjà reliés le restent."
  else
    printf '\nRésumé\n  Reprise de l'\''installation dans le conteneur %s, créé par un passage d'\''avant\n' "${CTID}"
  fi
  printf '  Copie de « %s » (machine %s) : seulement lue, elle continue de marcher\n  Version %s, durée : 10 à 30 minutes\n\n' "${INSTANCE}" "${VMID}" "${COMMIT:0:7}"
  oui "On y va ?" || { echo "D'accord : rien n'a été fait."; return 0; }
  detacher
  suivre
}
installateur() { # installateur <ct> <option> : lance l'installateur de la version en place, sans rien écrire
  pct exec "$1" -- bash /opt/recipelog/deploy/hub/installer.sh "$2"
}

principal "$@"
