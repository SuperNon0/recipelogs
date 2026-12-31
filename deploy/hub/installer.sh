#!/usr/bin/env bash
# ============================================================
# deploy/hub/installer.sh : installe RecipeLog (version du hub) dans un conteneur LXC à lui.
#
# Lancé par deploy/hub/proxmox.sh (la commande unique, sur l'hôte Proxmox). À la main, en root DANS le
# conteneur (Debian 12 ou 13) :
#   bash installer.sh [--archive /root/noe.tar.gz] [--branche hub] [--commit <sha>] [--adresse https://…]
#   bash installer.sh --rafraichir --accord <n> --archive …   remplace les données par une nouvelle copie
#   bash installer.sh --changements     recettes ajoutées ou changées ici depuis la copie (ne change rien)
#   bash installer.sh --verifier        contrôle le site en place (ne change rien)
#   bash installer.sh --etat            dit où on en est (ne change rien)
#
# L'archive est celle de « recipelog-instance exporter » : base.dump, infos.json, fichiers/.
# Les données entrent d'abord dans une base provisoire, y sont comptées avant et après les migrations, et ne
# prennent la place de la vraie base que si tout est égal. Relançable après n'importe quel échec. Sur un site
# déjà installé, rien n'est remplacé sans --rafraichir, et l'ancienne base est alors renommée, pas effacée.
# ============================================================
set -Eeuo pipefail

# « pct exec » donne un PATH sans /usr/local, où Node et pnpm sont posés : sans cette ligne, « npm: command not found ».
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

DEPOT="${RECIPELOG_DEPOT:-https://github.com/SuperNon0/recipelogs.git}"
APP_DIR="/opt/recipelog"
APP_USER="recipelog"
DB="recipelog"
PROVISOIRE="recipelog_import"
LANGUE="fr_FR.UTF-8"               # langue de la base : accents, majuscules et tri
ETAT="/var/lib/recipelog-hub"
FAIT="${ETAT}/installe"            # écrit tout à la fin : le site est installé et vérifié
COPIE="${ETAT}/copie"              # date et nombres de la copie en place
TABLES="recipes ingredients_base folders categories cookbooks shopping_lists suppliers purchase_orders"
NOMS="recettes ingrédients dossiers catégories cahiers listes_de_courses fournisseurs factures"
# Réglages de la plateforme et anciennes clés, sans objet ici : retirés de la copie, jamais de la source.
REGLAGES_A_RETIRER="'droits','mcpToken','mcpOauth','auth','authSecret','siteUrl','responsablePromu','ia','hubMcpEmails'"
# Au « rafraîchir », ceux-là viennent du site en place (Claude et le robot restent branchés).
REGLAGES_A_GARDER="'mcpToken','mcpOauth','authSecret','hubMcpEmails'"

etape() { echo; echo "==> $*"; }
fail() { echo "❌ $*" >&2; exit 1; }
as_app() { runuser -u "${APP_USER}" -- bash -c "cd ${APP_DIR} && $1"; }
sql() { runuser -u postgres -- psql -XqtA -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }     # sql <base> <requête>
# Le modèle Debian de Proxmox est en LANG=C : sans ces options, la base serait en SQL_ASCII (« é » ne trouve pas « É »).
creer_base() { runuser -u postgres -- createdb -O "${APP_USER}" -T template0 -E UTF8 --locale="${LANGUE}" "$1"; }
accents_ok() { [ "$(sql "$1" "SELECT current_setting('server_encoding') = 'UTF8' AND 'é' ILIKE 'É' AND upper('é') = 'É'")" = t ]; }
base_existe() { [ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname='$1'")" = 1 ]; }

# « 12 37 8 … » : un nombre par table de TABLES. Échoue si une seule ne se compte pas.
compter() {
  local t r="" n
  for t in ${TABLES}; do
    n="$(sql "$1" "SELECT count(*) FROM ${t}")" || return 1
    [[ "${n}" =~ ^[0-9]+$ ]] || return 1
    r="${r:+${r} }${n}"
  done
  echo "${r}"
}
en_clair() { # en_clair "12 37 …" → « 12 recettes, 37 ingrédients… »
  local n t="" i=1 nom
  for n in $1; do nom="$(cut -d' ' -f"${i}" <<< "${NOMS}")"; t="${t:+${t}, }${n} ${nom//_/ }"; i=$((i + 1)); done
  echo "${t}"
}

changements() { # recettes ajoutées ou changées ici depuis la copie
  [ -f "${COPIE}" ] || { echo 0; return 0; }
  local depuis; depuis="$(sed -n 's/^date=//p' "${COPIE}")"
  [[ "${depuis}" =~ ^[0-9T:.+\ -]+$ ]] || return 1
  sql "${DB}" "SELECT count(*) FROM recipes WHERE created_at > '${depuis}' OR updated_at > '${depuis}'"
}

# ------------------------------------------------------------ logiciels
logiciels() {
  etape "1/6 Logiciels (quelques minutes)"
  export DEBIAN_FRONTEND=noninteractive
  # APT garde le code d'erreur même quand il se tait : une panne d'Internet arrête ici.
  apt-get -o APT::Update::Error-Mode=any update -qq || fail "Les paquets Debian ne se téléchargent pas (Internet ?)."
  apt-get install -y -qq ca-certificates curl git gnupg xz-utils rsync chromium ffmpeg poppler-utils fonts-dejavu-core locales >/dev/null \
    || fail "Les paquets n'ont pas pu être installés (Internet ? place ?)."
  # Inscrite dans locale.gen : une mise à jour de Debian efface les langues et ne refait que celles-là. Sans elle,
  # PostgreSQL n'ouvrirait plus la base.
  grep -q "^${LANGUE} UTF-8" /etc/locale.gen 2>/dev/null || echo "${LANGUE} UTF-8" >> /etc/locale.gen
  grep -qix 'fr_FR\.utf-\?8' <<< "$(locale -a)" || locale-gen >/dev/null || fail "La langue ${LANGUE} n'a pas pu être préparée."
  # PostgreSQL 16 ou plus : l'ancien site a une base PostgreSQL 16 (Debian 12 n'a que la 15).
  if [ "${VERSION_CODENAME}" = "bookworm" ]; then
    if [ ! -f /etc/apt/sources.list.d/pgdg.list ]; then
      curl -fsSL --max-time 60 https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /tmp/pgdg.asc || fail "Clé du dépôt PostgreSQL introuvable (Internet ?)."
      gpg --batch --yes --dearmor -o /usr/share/keyrings/pgdg.gpg /tmp/pgdg.asc
      echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list
      apt-get -o APT::Update::Error-Mode=any update -qq || fail "Le dépôt PostgreSQL ne répond pas."
    fi
    apt-get install -y -qq postgresql-16 >/dev/null || fail "PostgreSQL n'a pas pu être installé."
  else
    apt-get install -y -qq postgresql >/dev/null || fail "PostgreSQL n'a pas pu être installé."
  fi
  systemctl enable --now postgresql >/dev/null 2>&1 || fail "PostgreSQL ne démarre pas."
  local _
  for _ in $(seq 1 30); do sql postgres "SELECT 1" >/dev/null 2>&1 && break; sleep 1; done
  local v; v="$(sql postgres "SHOW server_version_num")" || fail "PostgreSQL ne répond pas."
  [ "${v}" -ge 160000 ] || fail "PostgreSQL ${v} est trop ancien : il faut la version 16 ou plus."

  # Node 22 (22.18 ou plus : la façade est en TypeScript lancé tel quel).
  if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' 2>/dev/null; then
    curl -fsSL --max-time 60 -o /tmp/node.sums https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt || fail "nodejs.org ne répond pas."
    local paquet; paquet="$(sed -nE 's/^[0-9a-f]+ +(node-v22\.[0-9.]+-linux-x64\.tar\.xz)$/\1/p' /tmp/node.sums)"
    [ -n "${paquet}" ] || fail "Version de Node introuvable sur nodejs.org."
    curl -fsSL --max-time 600 -o "/tmp/${paquet}" "https://nodejs.org/dist/latest-v22.x/${paquet}" || fail "Node n'a pas pu être téléchargé."
    (cd /tmp && grep " ${paquet}\$" node.sums | sha256sum --quiet -c -) || fail "Le téléchargement de Node est abîmé."
    tar -xJf "/tmp/${paquet}" -C /usr/local --strip-components=1 || fail "Node n'a pas pu être installé."
    rm -f "/tmp/${paquet}" /tmp/node.sums
  fi
  local pnpm; pnpm="$(pnpm --version 2>/dev/null || true)"
  [[ "${pnpm}" == 10.* ]] || npm install -g --silent pnpm@10.33.0 >/dev/null || fail "pnpm n'a pas pu être installé."
  echo "Node $(node -v), $(psql --version)"
  if [ ! -x /usr/local/bin/yt-dlp ]; then
    if curl -fsSL --max-time 300 -o /usr/local/bin/yt-dlp.tmp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux; then
      chmod 755 /usr/local/bin/yt-dlp.tmp && mv /usr/local/bin/yt-dlp.tmp /usr/local/bin/yt-dlp
    else
      rm -f /usr/local/bin/yt-dlp.tmp
      echo "⚠ yt-dlp pas installé : Claude ne pourra pas lire les vidéos de recettes. Le reste marche."
    fi
  fi
}

# ------------------------------------------------------------ compte et code
code() {
  etape "2/6 Compte « ${APP_USER} » et code"
  id "${APP_USER}" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/${APP_USER}" --shell /bin/bash "${APP_USER}"
  install -d -o "${APP_USER}" -g "${APP_USER}" "${APP_DIR}"
  if [ ! -d "${APP_DIR}/.git" ]; then
    as_app "git init -q -b '${BRANCHE}' . && git remote add origin '${DEPOT}'" || fail "Le dossier du site n'a pas pu être créé."
  fi
  # Toujours la version demandée, même si un essai d'avant en avait posé une autre (rien n'est encore en service).
  as_app "git config pull.ff only && git fetch -q origin '+refs/heads/${BRANCHE}:refs/remotes/origin/${BRANCHE}'" \
    || fail "La branche « ${BRANCHE} » ne se télécharge pas depuis GitHub."
  local voulu="${COMMIT}"
  [ -n "${voulu}" ] || voulu="$(as_app "git rev-parse 'origin/${BRANCHE}'")"
  as_app "git merge-base --is-ancestor '${voulu}' 'origin/${BRANCHE}'" 2>/dev/null || fail "Le commit ${voulu:0:7} n'est pas dans la branche « ${BRANCHE} »."
  as_app "git checkout -q -f -B '${BRANCHE}' '${voulu}' && git branch -q --set-upstream-to='origin/${BRANCHE}'" || fail "Le code n'a pas pu être posé."
  COMMIT="${voulu}"
  echo "Code : ${COMMIT:0:7} (branche ${BRANCHE})"
  as_app "mkdir -p data/uploads data/kit && chmod 700 data" || fail "Le dossier des données n'a pas pu être créé."
}

# ------------------------------------------------------------ base et réglages
reglages() {
  etape "3/6 Base de données (PostgreSQL n'écoute que sur ce conteneur)"
  if [ ! -f "${APP_DIR}/.env" ]; then
    local mdp secret
    mdp="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
    secret="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    # Le mot de passe passe par l'entrée de psql, jamais dans ses arguments (« ps » les montre).
    local role=CREATE; [ "$(sql postgres "SELECT count(*) FROM pg_roles WHERE rolname='${APP_USER}'")" = 0 ] || role=ALTER
    printf "%s ROLE %s WITH LOGIN PASSWORD '%s';\n" "${role}" "${APP_USER}" "${mdp}" | runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 \
      || fail "Le compte de la base n'a pas pu être créé."
    (umask 077; cat > "${APP_DIR}/.env.tmp" <<EOF
# RecipeLog, version du hub. Jamais dans le dépôt.
RECIPELOG_AUTH_MODE=hub
DATABASE_URL=postgresql://${APP_USER}:${mdp}@127.0.0.1:5432/${DB}?schema=public
RECIPELOG_SESSION_SECRET=${secret}
PASSERELLE_URL_SITE=${ADRESSE}
UPLOAD_DIR=${APP_DIR}/data/uploads
PASSERELLE_DONNEES=${APP_DIR}/data/kit
PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# La clé de la Passerelle vient de l'agent du hub (site.json). PASSERELLE_CLE= ne sert que sans agent.
EOF
    ) || fail "Les réglages n'ont pas pu être écrits."
    chown "${APP_USER}:${APP_USER}" "${APP_DIR}/.env.tmp" && mv "${APP_DIR}/.env.tmp" "${APP_DIR}/.env"
  else
    echo "Réglages (.env) déjà là : gardés."
  fi
  # Les extensions (pg_trgm, unaccent) sont créées par l'import ou les migrations au nom de « recipelog » : c'est lui
  # qui doit les posséder pour pouvoir remettre une sauvegarde (hub/verifier-base.sh).
  base_existe "${DB}" || creer_base "${DB}" || fail "La base n'a pas pu être créée."
}

# ------------------------------------------------------------ le site
site() {
  etape "4/6 RecipeLog (construit par GitHub ; sinon construit ici, 15 min et plus)"
  as_app "bash hub/installer.sh" || fail "RecipeLog n'a pas pu être installé."
  [ "$(cat "${APP_DIR}/.hub-installer/installe" 2>/dev/null)" = "${COMMIT}" ] || fail "La version installée n'est pas celle demandée (${COMMIT:0:7})."
}

# ------------------------------------------------------------ données de l'ancien site
importer() { # importer <archive> : remplit la base provisoire et les fichiers, vérifie tout. Ne touche pas à la vraie base.
  local archive="$1" src attendu trouve avant apres
  etape "5/6 Copie de l'ancien site"
  # Une coupure en plein import a pu laisser sa copie décompressée : on l'enlève.
  find /var/tmp -mindepth 1 -maxdepth 1 -type d -user root -name 'recipelog-import.??????' -exec rm -rf {} +
  T="$(mktemp -d /var/tmp/recipelog-import.XXXXXX)"
  tar -xzf "${archive}" -C "${T}" || fail "L'archive ne s'ouvre pas en entier (abîmée, ou plus de place dans le conteneur) : rien n'a été importé."
  { [ -s "${T}/base.dump" ] && [ -s "${T}/infos.json" ]; } || fail "Il manque base.dump ou infos.json dans l'archive : rien n'a été importé."
  if [ -d "${T}/fichiers/uploads" ]; then src="${T}/fichiers/uploads"
  elif [ -f "${T}/fichiers.tar.gz" ]; then mkdir "${T}/f" && tar -xzf "${T}/fichiers.tar.gz" -C "${T}/f" || fail "Fichiers de l'archive illisibles."; src="${T}/f/uploads"
  else fail "Il manque les photos et les factures dans l'archive : rien n'a été importé."; fi
  [ -d "${src}" ] || fail "Dossier des photos introuvable dans l'archive."
  attendu="$(sed -n 's/.*"nbFichiers":\([0-9]*\).*/\1/p' "${T}/infos.json")"
  trouve="$(find "${src}" -type f | wc -l)"
  [ -n "${attendu}" ] || fail "L'archive ne dit pas combien de fichiers elle contient."
  [ "${attendu}" = "${trouve}" ] || fail "Fichiers : ${trouve} dans l'archive, ${attendu} attendus. Rien n'a été importé."
  chmod 755 "${T}"; chmod 644 "${T}/base.dump"
  runuser -u postgres -- pg_restore --list "${T}/base.dump" >/dev/null || fail "La base de l'archive est illisible : rien n'a été importé."

  # Base provisoire, refaite à chaque essai (c'est la nôtre, personne d'autre ne l'utilise).
  runuser -u postgres -- dropdb --if-exists --force "${PROVISOIRE}" 2>/dev/null || fail "L'ancienne base provisoire ne s'enlève pas."
  creer_base "${PROVISOIRE}" || fail "La base provisoire n'a pas pu être créée."
  accents_ok "${PROVISOIRE}" || fail "La base provisoire gère mal les accents : rien n'a été importé."
  runuser -u postgres -- pg_restore --no-owner --no-privileges --no-comments --role="${APP_USER}" --exit-on-error -d "${PROVISOIRE}" "${T}/base.dump" \
    || fail "La base de l'archive n'a pas pu être importée (place ? archive ?). Seule la base provisoire est touchée."
  avant="$(compter "${PROVISOIRE}")" || fail "Les données de l'archive ne se comptent pas."
  sql "${PROVISOIRE}" "DELETE FROM settings WHERE key IN (${REGLAGES_A_RETIRER})" || fail "Les anciens réglages n'ont pas pu être retirés de la copie."
  # Migrations sur la base provisoire. L'adresse (avec son mot de passe) passe par l'environnement, pas en argument.
  (set -a; . "${APP_DIR}/.env"; DATABASE_URL="${DATABASE_URL/\/${DB}\?/\/${PROVISOIRE}?}"
   [[ "${DATABASE_URL}" == *"/${PROVISOIRE}?"* ]] || exit 1
   as_app "pnpm exec prisma migrate deploy" > "${ETAT}/migrations.log" 2>&1) || { tail -n 15 "${ETAT}/migrations.log"; fail "Les migrations ont raté sur la base provisoire."; }
  apres="$(compter "${PROVISOIRE}")" || fail "Les données importées ne se comptent pas."
  if [ "${avant}" != "${apres}" ]; then
    echo "Dans l'archive    : $(en_clair "${avant}")" >&2
    echo "Après l'import    : $(en_clair "${apres}")" >&2
    fail "Les nombres ne sont pas égaux : la copie n'est pas mise en service."
  fi
  # Fichiers : ajoutés à ceux déjà là, puis comparés un par un par leur contenu.
  rsync -a "${src}/" "${APP_DIR}/data/uploads/" || fail "Les photos et factures n'ont pas pu être copiées (place ?)."
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/data"
  local ecarts; ecarts="$(rsync -rnc --out-format='%n' "${src}/" "${APP_DIR}/data/uploads/" | grep -vc '/$' || true)"
  [ "${ecarts}" = 0 ] || fail "${ecarts} fichier(s) copiés ne sont pas identiques à ceux de l'archive."
  NOMBRES="${apres}"; FICHIERS="${trouve}"
  DATE_COPIE="$(sql postgres "SELECT (now() AT TIME ZONE 'UTC')::timestamp(3)")"
  echo "Copie égale à l'archive : $(en_clair "${NOMBRES}"), ${FICHIERS} fichiers."
  rm -rf "${T:?}"; T=""
}

garder_du_site() { # rafraîchir : l'accès de Claude et les robots reliés à CE site restent
  local d="${ETAT}/garde"; rm -rf "${d:?}"; install -d -m 700 -o postgres -g postgres "${d}"
  local cols="name, model, app_version, key_hash, rights, created_at, last_seen_at, revoked_at"
  sql "${DB}" "COPY (SELECT key, value FROM settings WHERE key IN (${REGLAGES_A_GARDER})) TO '${d}/reglages'" || return 1
  sql "${DB}" "COPY (SELECT ${cols} FROM cooklog_robots) TO '${d}/robots'" || return 1
  sql "${PROVISOIRE}" "BEGIN; CREATE TEMP TABLE r AS SELECT ${cols} FROM cooklog_robots WHERE false; COPY settings (key, value) FROM '${d}/reglages'; COPY r FROM '${d}/robots';
    INSERT INTO cooklog_robots (${cols}) SELECT ${cols} FROM r WHERE NOT EXISTS (SELECT 1 FROM cooklog_robots c WHERE c.key_hash = r.key_hash); COMMIT;" || return 1
  rm -rf "${d:?}"
}

echanger() { # la base provisoire, vérifiée, prend la place de la vraie ; l'ancienne est renommée
  local ancienne
  ancienne="${DB}_avant_$(date -u +%Y%m%d_%H%M%S)"
  systemctl stop recipelog >/dev/null 2>&1 || true
  if [ "${RAFRAICHIR}" = 1 ]; then
    # Site arrêté : le nombre ne bouge plus. Il doit être celui que la personne a accepté.
    local c; c="$(changements)" || { systemctl start recipelog; fail "Les changements faits ici ne se comptent pas : rien n'a été remplacé."; }
    [ "${c}" = "${ACCORD}" ] || { systemctl start recipelog; fail "${c} recette(s) ont changé ici, et non ${ACCORD} : rien n'a été remplacé. Relance la commande."; }
    garder_du_site || { systemctl start recipelog; fail "L'accès de Claude et des robots n'a pas pu être repris : rien n'a été remplacé."; }
  fi
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${DB}','${PROVISOIRE}')" >/dev/null
  sql postgres "BEGIN; ALTER DATABASE ${DB} RENAME TO ${ancienne}; ALTER DATABASE ${PROVISOIRE} RENAME TO ${DB}; COMMIT;" \
    || { [ "${RAFRAICHIR}" = 0 ] || systemctl start recipelog; fail "Les bases n'ont pas pu être échangées : l'ancienne est toujours en place."; }
  ANCIENNE="${ancienne}"
  # Une reprise n'est notée qu'une fois le site vérifié : si l'ancienne base revient, l'ancienne date reste vraie.
  [ "${RAFRAICHIR}" = 1 ] || noter_copie
}

noter_copie() {
  printf 'date=%s\nnombres=%s\nfichiers=%s\n' "${DATE_COPIE}" "${NOMBRES}" "${FICHIERS}" > "${COPIE}.tmp" && mv "${COPIE}.tmp" "${COPIE}"
}

# ------------------------------------------------------------ service et contrôle
service() {
  etape "6/6 Service et contrôle"
  local node; node="$(command -v node)"
  sed "s#/usr/bin/node #${node} #" "${APP_DIR}/deploy/hub/recipelog.service" > /etc/systemd/system/recipelog.service || return 1
  systemctl daemon-reload || return 1
  systemctl enable recipelog >/dev/null 2>&1 || return 1
  systemctl restart recipelog || return 1
}

# Tout ce qui doit être vrai pour dire « installé ». Ne change rien.
verifier() {
  local commit entetes code nombres _
  commit="$(as_app "git rev-parse HEAD")" || { echo "Le code n'est pas en place." >&2; return 1; }
  [ "$(cat "${APP_DIR}/.hub-installer/installe" 2>/dev/null)" = "${commit}" ] || { echo "La version installée n'est pas celle du code." >&2; return 1; }
  [ -z "${COMMIT}" ] || [ "${COMMIT}" = "${commit}" ] || { echo "Version en place : ${commit:0:7}, demandée : ${COMMIT:0:7}." >&2; return 1; }
  entetes=""
  for _ in $(seq 1 60); do
    entetes="$(curl -fsS -D - -o /dev/null --max-time 5 http://127.0.0.1:3000/sante 2>/dev/null | tr -d '\r')" && break
    entetes=""; sleep 2
  done
  [ -n "${entetes}" ] || { echo "RecipeLog ne répond pas (journalctl -u recipelog -n 80)." >&2; return 1; }
  grep -qi "^x-recipelog-commit: ${commit}\$" <<< "${entetes}" || { echo "Le site répond, mais pas avec la version ${commit:0:7}." >&2; return 1; }
  systemctl is-active --quiet recipelog || { echo "Le service recipelog n'est pas actif." >&2; return 1; }
  # Quelqu'un qui se fait passer pour la Passerelle doit être refusé.
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H 'X-Authentik-Email: intrus@exemple.fr' -H 'X-Passerelle-Cle: fausse-cle-0123456789' http://127.0.0.1:3000/)"
  [ "${code}" = 401 ] || { echo "Un visiteur sans clé n'est pas refusé (réponse ${code} au lieu de 401)." >&2; return 1; }
  accents_ok "${DB}" || { echo "La base gère mal les accents (langue du conteneur)." >&2; return 1; }
  nombres="$(compter "${DB}")" || { echo "La base ne se lit pas." >&2; return 1; }
  if [ -n "${NOMBRES}" ] && [ "${NOMBRES}" != "${nombres}" ]; then        # une copie vient d'être mise en service
    echo "Le site contient $(en_clair "${nombres}"), au lieu de $(en_clair "${NOMBRES}")." >&2; return 1
  fi
  echo "Version ${commit:0:7}, service actif, visiteur sans clé refusé."
  echo "Contenu : $(en_clair "${nombres}")."
}

etat() {
  if [ -f "${FAIT}" ]; then echo "RecipeLog est installé ($(sed -n 's/^date=//p' "${FAIT}"))."; else echo "L'installation n'est pas terminée."; fi
  [ ! -f "${COPIE}" ] || echo "Copie de l'ancien site : $(sed -n 's/^date=//p' "${COPIE}") UTC, $(en_clair "$(sed -n 's/^nombres=//p' "${COPIE}")")."
  if curl -fsS -o /dev/null --max-time 8 http://127.0.0.1:3000/sante 2>/dev/null; then
    echo "Le site répond. Contenu : $(en_clair "$(compter "${DB}")")."
    echo "Recettes ajoutées ou changées ici depuis la copie : $(changements)."
  else
    echo "Le site ne répond pas."
  fi
}

principal() {
  local archive="" action=installer
  BRANCHE="hub"; COMMIT=""; ADRESSE="https://recipelog.super-nono.cc"; RAFRAICHIR=0; ACCORD=""; T=""; ANCIENNE=""; NOMBRES=""; FICHIERS=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --archive) archive="${2:-}"; shift 2 ;;
      --branche) BRANCHE="${2:-}"; shift 2 ;;
      --commit) COMMIT="${2:-}"; shift 2 ;;
      --adresse) ADRESSE="${2:-}"; ADRESSE="${ADRESSE%/}"; shift 2 ;;
      --accord) ACCORD="${2:-}"; shift 2 ;;
      --rafraichir) RAFRAICHIR=1; shift ;;
      --changements|--verifier|--etat) action="${1#--}"; shift ;;
      *) fail "Option inconnue : $1" ;;
    esac
  done
  [ "${EUID}" -eq 0 ] || fail "Lance ce script en root, dans le conteneur de RecipeLog."
  [[ "${ADRESSE}" =~ ^https://[a-z0-9.-]+$ ]] || fail "Adresse invalide : ${ADRESSE}"
  [[ "${BRANCHE}" =~ ^[A-Za-z0-9._/-]+$ ]] || fail "Branche invalide."
  [[ "${COMMIT}" =~ ^([0-9a-f]{40})?$ ]] || fail "Commit invalide : il faut ses 40 caractères."
  case "${action}" in
    changements) changements; return ;;
    verifier) verifier; return ;;
    etat) etat; return ;;
  esac

  # shellcheck disable=SC1091
  . /etc/os-release
  case "${VERSION_CODENAME:-}" in bookworm|trixie) ;; *) fail "Prévu pour Debian 12 ou 13 (trouvé : ${PRETTY_NAME:-?})." ;; esac
  if [ -n "${archive}" ]; then
    [ -r "${archive}" ] || fail "Archive introuvable : ${archive}"
    archive="$(realpath "${archive}")"
  fi
  mkdir -p "${ETAT}"; chmod 755 "${ETAT}"
  exec 8> "${ETAT}/verrou"; flock -n 8 || fail "Une installation est déjà en cours dans ce conteneur."
  trap '[ -z "${T}" ] || rm -rf "${T:?}"' EXIT

  if [ -f "${FAIT}" ] && [ "${RAFRAICHIR}" = 0 ]; then
    COMMIT=""      # la version se change depuis le hub, plus par ce script
    systemctl is-active --quiet recipelog || systemctl start recipelog || true
    verifier || fail "RecipeLog est installé mais quelque chose ne va pas. Ses données n'ont pas été touchées."
    echo "✅ RecipeLog est déjà installé : rien n'a été remplacé."
    return
  fi

  if [ "${RAFRAICHIR}" = 1 ]; then
    [ -f "${FAIT}" ] || fail "RecipeLog n'est pas encore installé : lance la commande sans --rafraichir."
    [ -n "${archive}" ] || fail "--rafraichir demande --archive."
    [[ "${ACCORD}" =~ ^[0-9]+$ ]] || fail "--rafraichir demande --accord <nombre de recettes changées ici>."
    COMMIT=""
    importer "${archive}"
    echanger
    if ! { service && verifier; }; then
      systemctl stop recipelog || true
      sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${DB}'" >/dev/null
      sql postgres "BEGIN; ALTER DATABASE ${DB} RENAME TO ${DB}_rate_$(date -u +%Y%m%d_%H%M%S); ALTER DATABASE ${ANCIENNE} RENAME TO ${DB}; COMMIT;" \
        || fail "Le site ne marche pas avec la nouvelle copie, et l'ancienne base (${ANCIENNE}) n'a pas pu être remise."
      systemctl start recipelog || true
      fail "Le site ne marche pas avec la nouvelle copie : l'ancienne base a été remise."
    fi
    noter_copie || fail "Le site marche avec la nouvelle copie, mais sa date n'a pas pu être notée."
    echo "L'ancienne base est gardée sous le nom ${ANCIENNE}."
    return
  fi

  logiciels
  code
  reglages
  site
  if [ -f "${COPIE}" ]; then
    # Un essai d'avant a déjà mis la copie en service, puis s'est arrêté plus loin. Des recettes ont pu être ajoutées.
    etape "5/6 Copie de l'ancien site déjà en place : gardée"
  elif [ -n "${archive}" ]; then
    # Si l'échange avait eu lieu juste avant une coupure, la vraie base est déjà remplie : ne jamais l'écraser.
    local ici remplie
    ici="$(compter "${DB}")" || fail "La base en place ne se lit pas."
    remplie="$(sql "${DB}" "SELECT (SELECT count(*) FROM recipes) + (SELECT count(*) FROM suppliers) + (SELECT count(*) FROM purchase_orders)")" || fail "La base en place ne se lit pas."
    if [ "${remplie}" != 0 ]; then
      echo "La base contient déjà $(en_clair "${ici}")."
      importer "${archive}"
      [ "${ici}" = "${NOMBRES}" ] || fail "Ces données ne sont pas celles de l'archive ($(en_clair "${NOMBRES}")) : rien n'a été remplacé."
      printf 'date=%s\nnombres=%s\nfichiers=%s\n' "${DATE_COPIE}" "${NOMBRES}" "${FICHIERS}" > "${COPIE}"
    else
      importer "${archive}"
      echanger
      # La base remplacée était neuve et vide (comptée juste au-dessus) : rien à garder.
      runuser -u postgres -- dropdb "${ANCIENNE}" || true
    fi
  else
    etape "5/6 Pas d'archive : site vide"
  fi
  service || fail "Le service recipelog ne démarre pas (journalctl -u recipelog -n 80)."
  verifier || fail "RecipeLog est posé mais ne passe pas les contrôles."
  { echo "date=$(date '+%d/%m/%Y %H:%M')"; echo "commit=${COMMIT}"; } > "${FAIT}.tmp" && mv "${FAIT}.tmp" "${FAIT}"
  echo "✅ RecipeLog tourne dans ce conteneur (port 3000)."
}

principal "$@"
