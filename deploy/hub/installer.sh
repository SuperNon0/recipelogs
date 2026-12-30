#!/usr/bin/env bash
# ============================================================
# deploy/hub/installer.sh : installe RecipeLog (version du hub) dans un LXC NEUF.
#
# À lancer UNE fois, en root, DANS le nouveau conteneur (Debian 12 ou 13) :
#   bash installer.sh [--archive /root/noe.tar.gz] [--branche hub] [--adresse https://recipelog.super-nono.cc]
#
# Il installe Node 22, PostgreSQL, Chromium, ffmpeg et yt-dlp ; clone le dépôt dans /opt/recipelog ;
# crée la base et le compte « recipelog » ; écrit le .env ; importe l'archive de l'ancien site si on la
# donne (copie de « recipelog-instance exporter » : base.dump, infos.json, fichiers/) ; installe et
# démarre le service, puis vérifie /sante. Relançable : ce qui est déjà fait est sauté, et une base
# déjà remplie n'est jamais écrasée.
#
# Ensuite : ajouter le site dans le hub (Sites → Ajouter, « avec agent »), et coller la commande de
# l'agent dans ce conteneur. Tant que l'agent n'est pas là, le site refuse tout le monde (normal).
# ============================================================
set -Eeuo pipefail

BRANCHE="hub"
ARCHIVE=""
ADRESSE="https://recipelog.super-nono.cc"
DEPOT="https://github.com/SuperNon0/recipelogs.git"
APP_DIR="/opt/recipelog"
APP_USER="recipelog"
DB="recipelog"

while [ $# -gt 0 ]; do
  case "$1" in
    --archive) ARCHIVE="$2"; shift 2 ;;
    --branche) BRANCHE="$2"; shift 2 ;;
    --adresse) ADRESSE="${2%/}"; shift 2 ;;
    *) echo "Option inconnue : $1" >&2; exit 1 ;;
  esac
done

etape() { echo; echo "==> $*"; }
fail() { echo "❌ $*" >&2; exit 1; }
as_app() { runuser -u "${APP_USER}" -- bash -c "cd ${APP_DIR} && $1"; }

[ "$EUID" -eq 0 ] || fail "Lance ce script en root, dans le nouveau conteneur."
[[ "${ADRESSE}" =~ ^https://[a-z0-9.-]+$ ]] || fail "Adresse invalide : ${ADRESSE}"
if [ -n "${ARCHIVE}" ]; then
  [ -r "${ARCHIVE}" ] || fail "Archive introuvable : ${ARCHIVE}"
  ARCHIVE="$(realpath "${ARCHIVE}")"
fi
. /etc/os-release
case "${VERSION_CODENAME:-}" in bookworm|trixie) ;; *) fail "Prévu pour Debian 12 ou 13 (trouvé : ${PRETTY_NAME:-?})." ;; esac

# ------------------------------------------------------------ 1. logiciels
etape "1/7 Logiciels (quelques minutes)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl git gnupg xz-utils rsync chromium ffmpeg fonts-dejavu-core >/dev/null
# PostgreSQL 16 ou plus : l'ancien site a une base PostgreSQL 16 (Debian 12 n'a que la 15).
if [ "${VERSION_CODENAME}" = "bookworm" ]; then
  if [ ! -f /etc/apt/sources.list.d/pgdg.list ]; then
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg
    echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list
    apt-get update -qq
  fi
  apt-get install -y -qq postgresql-16 >/dev/null
else
  apt-get install -y -qq postgresql >/dev/null
fi
systemctl enable --now postgresql >/dev/null
# Node 22 (22.18 ou plus : la façade est en TypeScript lancé tel quel).
if ! command -v node >/dev/null || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)'; then
  v="$(curl -fsSL https://nodejs.org/dist/index.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).find(r=>r.version.startsWith("v22.")).version))' 2>/dev/null ||
       curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | sed -nE 's/.*node-(v22\.[0-9.]+)-linux-x64\.tar\.xz$/\1/p' | head -1)"
  [ -n "${v}" ] || fail "Version de Node introuvable sur nodejs.org."
  curl -fsSL "https://nodejs.org/dist/${v}/node-${v}-linux-x64.tar.xz" | tar -xJ -C /usr/local --strip-components=1
fi
corepack enable >/dev/null 2>&1 || npm install -g pnpm@10 >/dev/null
NODE="$(command -v node)"
echo "Node $(node -v), $(psql --version)"
if [ ! -x /usr/local/bin/yt-dlp ]; then
  curl -fsSL -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux && chmod 755 /usr/local/bin/yt-dlp \
    || echo "⚠ yt-dlp pas installé (lire_video ne lira pas les vidéos)"
fi

# ------------------------------------------------------------ 2. compte et code
etape "2/7 Compte « ${APP_USER} » et code (branche ${BRANCHE})"
id "${APP_USER}" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/${APP_USER}" --shell /bin/bash "${APP_USER}"
if [ ! -d "${APP_DIR}/.git" ]; then
  install -d -o "${APP_USER}" -g "${APP_USER}" "${APP_DIR}"
  runuser -u "${APP_USER}" -- git clone --branch "${BRANCHE}" "${DEPOT}" "${APP_DIR}"
fi
as_app "git config pull.ff only && mkdir -p data/uploads data/kit && chmod 700 data"

# ------------------------------------------------------------ 3. base de données
etape "3/7 Base de données (PostgreSQL n'écoute que sur ce conteneur)"
if [ ! -f "${APP_DIR}/.env" ]; then
  MDP="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)"
  if runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${APP_USER}'" | grep -q 1; then
    runuser -u postgres -- psql -q -c "ALTER ROLE ${APP_USER} WITH LOGIN PASSWORD '${MDP}'"
  else
    runuser -u postgres -- psql -q -c "CREATE ROLE ${APP_USER} WITH LOGIN PASSWORD '${MDP}'"
  fi
  runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DB}'" | grep -q 1 \
    || runuser -u postgres -- createdb -O "${APP_USER}" "${DB}"
  # Les extensions (pg_trgm, unaccent) sont créées par l'import ou les migrations, au nom de « recipelog » :
  # c'est lui qui doit les posséder pour pouvoir remettre une sauvegarde (hub/verifier-base.sh).
  SECRET="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)"
  umask 077
  cat > "${APP_DIR}/.env" <<EOF
# RecipeLog, version du hub. Jamais dans le dépôt.
RECIPELOG_AUTH_MODE=hub
DATABASE_URL=postgresql://${APP_USER}:${MDP}@127.0.0.1:5432/${DB}?schema=public
RECIPELOG_SESSION_SECRET=${SECRET}
PASSERELLE_URL_SITE=${ADRESSE}
UPLOAD_DIR=${APP_DIR}/data/uploads
PASSERELLE_DONNEES=${APP_DIR}/data/kit
PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# La clé de la Passerelle vient de l'agent (site.json). PASSERELLE_CLE= ne sert que sans agent.
EOF
  umask 022
  chown "${APP_USER}:${APP_USER}" "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
else
  echo ".env déjà là : gardé."
fi
set -a; . "${APP_DIR}/.env"; set +a
URL="${DATABASE_URL%%\?*}"

# ------------------------------------------------------------ 4. données de l'ancien site
compter() { # recettes ingrédients dossiers cahiers
  runuser -u postgres -- psql -tA -d "${DB}" -c "SELECT (SELECT count(*) FROM recipes)||' '||(SELECT count(*) FROM ingredients_base)||' '||(SELECT count(*) FROM folders)||' '||(SELECT count(*) FROM cookbooks)" 2>/dev/null || echo "? ? ? ?"
}
deja="$(runuser -u postgres -- psql -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" -d "${DB}")"
if [ -n "${ARCHIVE}" ]; then
  etape "4/7 Copie de l'ancien site (${ARCHIVE##*/})"
  [ "${deja}" = "0" ] || fail "La base n'est pas vide (${deja} tables) : rien n'a été importé. Pour recommencer : supprime le conteneur et repars d'un neuf."
  T="$(mktemp -d)"; trap 'rm -rf "${T}"' EXIT
  tar -xzf "${ARCHIVE}" -C "${T}" || fail "Archive illisible ou coupée : rien n'a été importé."
  [ -s "${T}/base.dump" ] && [ -s "${T}/infos.json" ] || fail "Il manque base.dump ou infos.json dans l'archive."
  if [ -d "${T}/fichiers/uploads" ]; then SRC="${T}/fichiers/uploads"
  elif [ -f "${T}/fichiers.tar.gz" ]; then mkdir "${T}/f" && tar -xzf "${T}/fichiers.tar.gz" -C "${T}/f" && SRC="${T}/f/uploads"
  else fail "Il manque les fichiers (photos, factures) dans l'archive."; fi
  [ -d "${SRC}" ] || fail "Dossier uploads introuvable dans l'archive."
  attendu="$(sed -n 's/.*"nbFichiers":\([0-9]*\).*/\1/p' "${T}/infos.json")"
  trouve="$(find "${SRC}" -type f | wc -l)"
  [ -z "${attendu}" ] || [ "${attendu}" = "${trouve}" ] || fail "Fichiers : ${trouve} dans l'archive, ${attendu} attendus. Archive incomplète : rien n'a été importé."
  chmod 644 "${T}/base.dump"; chmod 755 "${T}"
  runuser -u postgres -- pg_restore --list "${T}/base.dump" >/dev/null || fail "base.dump illisible."
  runuser -u postgres -- pg_restore --no-owner --no-privileges --no-comments --role="${APP_USER}" --single-transaction --exit-on-error -d "${DB}" "${T}/base.dump" \
    || fail "La base n'a pas pu être importée (rien n'a été gardé)."
  runuser -u postgres -- psql -q -d "${DB}" -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO ${APP_USER}; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${APP_USER};"
  # Réglages de la plateforme, sans objet ici (formule, ancienne clé de Claude, connexions OAuth, comptes Cloudflare).
  runuser -u postgres -- psql -q -d "${DB}" -c "DELETE FROM settings WHERE key IN ('droits','mcpToken','mcpOauth','auth','siteUrl','responsablePromu')"
  rsync -a "${SRC}/" "${APP_DIR}/data/uploads/"
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/data"
  copie="$(find "${APP_DIR}/data/uploads" -type f | wc -l)"
  [ "${copie}" -ge "${trouve}" ] || fail "Fichiers : ${copie} copiés sur ${trouve}."
  read -r r i d c <<< "$(compter)"
  echo "Copié : ${r} recettes, ${i} ingrédients, ${d} dossiers, ${c} cahiers, ${copie} fichiers."
  trap - EXIT; rm -rf "${T}"
else
  etape "4/7 Pas d'archive : site vide (on pourra copier l'ancien site plus tard, sur un conteneur neuf)"
fi

# ------------------------------------------------------------ 5. RecipeLog
etape "5/7 Installation de RecipeLog (site construit par GitHub, sinon construit ici : 15 min et plus)"
as_app "bash hub/installer.sh"
read -r r i d c <<< "$(compter)"
echo "Après installation : ${r} recettes, ${i} ingrédients, ${d} dossiers, ${c} cahiers."

# ------------------------------------------------------------ 6. service
etape "6/7 Service recipelog"
sed "s#/usr/bin/node #${NODE} #" "${APP_DIR}/deploy/hub/recipelog.service" > /etc/systemd/system/recipelog.service
systemctl daemon-reload
systemctl enable recipelog >/dev/null
systemctl restart recipelog

# ------------------------------------------------------------ 7. vérification
etape "7/7 Vérification"
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:3000/sante; then
    IP="$(hostname -I | awk '{print $1}')"
    echo
    echo "✅ RecipeLog répond sur http://${IP}:3000 (version $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "${APP_DIR}/nouveautes.json" | head -1))."
    echo "   Prochaine étape : dans le hub, Sites → Ajouter : nom RecipeLog, adresse ${ADRESSE#https://}, cible ${IP}:3000,"
    echo "   « avec agent », Node, code existant, dossier ${APP_DIR}, service et compte ${APP_USER}, branche ${BRANCHE}, « Moi seul »."
    echo "   Puis colle ici la commande de l'agent que le hub te donne."
    exit 0
  fi
  sleep 2
done
fail "RecipeLog ne répond pas : journalctl -u recipelog -n 80"
