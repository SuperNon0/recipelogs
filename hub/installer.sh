#!/usr/bin/env bash
# ============================================================
# hub/installer.sh : installe la version de RecipeLog qui vient d'arriver (version du hub).
#
# Lancé par l'agent du hub à chaque mise à jour (passerelle.json → « installer »), dans le dossier du
# site, sous le compte du site. L'agent redémarre ensuite le service et lit /sante ; si le site ne
# répond pas, il revient tout seul à l'ancien code et relance ce script.
#
#  0. hub/verifier-base.sh : remet la base si l'agent vient de remettre une sauvegarde ;
#  1. pnpm install (sauté si pnpm-lock.yaml n'a pas changé), prisma generate (sauté si rien n'a changé) ;
#  2. le site construit par GitHub pour ce commit (release « server-builds », workflow
#     .github/workflows/server-build.yml), attendu s'il est en cours ; sinon build ici (lent) ;
#  3. migrations de la base ;
#  4. échange .next-build ↔ .next (l'ancienne version reste dans .next-prev).
#
# Options : --local-build (construit ici, sans le paquet GitHub).
# ============================================================
set -Eeuo pipefail

cd "$(dirname "$0")/.."
APP_DIR="$(pwd)"
LOCAL_BUILD=0
[ "${1:-}" = "--local-build" ] && LOCAL_BUILD=1

PREBUILT_TAG="server-builds"
PREBUILT_WORKFLOW="server-build.yml"
PREBUILT_WAIT=$((12 * 60))
ETAT=".hub-installer"
mkdir -p "${ETAT}" data

now() { date '+%H:%M:%S'; }
dire() { echo "==> [$(now)] $*"; }
fail() { echo "ÉCHEC : $*" >&2; exit 1; }

# Les réglages du site (.env) : base de données, adresse publique, secret de session.
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
export NEXT_TELEMETRY_DISABLED=1 PUPPETEER_SKIP_DOWNLOAD=true
[ -n "${DATABASE_URL:-}" ] || fail "DATABASE_URL manquant dans .env"

HEAD="$(git rev-parse HEAD)"
dire "Installation de ${HEAD:0:7}"

# ------------------------------------------------------------ 0. la base revient-elle d'une sauvegarde ?
bash hub/verifier-base.sh

# ------------------------------------------------------------ 1. dépendances
lock_hash="$(sha256sum pnpm-lock.yaml | cut -d' ' -f1)"
if [ -d node_modules ] && [ "$(cat "${ETAT}/lock" 2>/dev/null)" = "${lock_hash}" ]; then
  dire "Dépendances inchangées."
else
  dire "Installation des dépendances (pnpm install)..."
  pnpm install --frozen-lockfile --prod=false
  echo "${lock_hash}" > "${ETAT}/lock"
fi
prisma_hash="$(cat prisma/schema.prisma pnpm-lock.yaml | sha256sum | cut -d' ' -f1)"
if [ "$(cat "${ETAT}/prisma" 2>/dev/null)" != "${prisma_hash}" ]; then
  pnpm exec prisma generate
  echo "${prisma_hash}" > "${ETAT}/prisma"
fi

# ------------------------------------------------------------ 2. le site construit
github_build_state() {
  local json
  json="$(curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$1/actions/workflows/${PREBUILT_WORKFLOW}/runs?head_sha=${HEAD}&per_page=1" 2>/dev/null)" ||
    { echo unknown; return 0; }
  printf '%s' "${json}" | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const run = JSON.parse(s).workflow_runs?.[0];
        if (!run) console.log("none");
        else if (run.status !== "completed") console.log("running");
        else console.log(run.conclusion === "success" ? "success" : "failure");
      } catch { console.log("unknown"); }
    });' 2>/dev/null || echo unknown
}

fetch_prebuilt() {
  local repo name url state="" seen_success=0 said=0 start=${SECONDS} next_check=${SECONDS}
  repo="$(git remote get-url origin | sed -nE 's#^(https://github\.com/|git@github\.com:)([^/]+/[^/]+)$#\2#p')"
  repo="${repo%.git}"
  [ -n "${repo}" ] || { dire "Dépôt hors de GitHub : pas de paquet à télécharger."; return 1; }
  name="recipelog-${HEAD}.tar.gz"
  url="https://github.com/${repo}/releases/download/${PREBUILT_TAG}/${name}"
  dire "Téléchargement de la version construite par GitHub..."
  rm -rf .next-download && mkdir .next-download
  until curl -fsSL --connect-timeout 15 --max-time 600 -o ".next-download/${name}" "${url}" 2>/dev/null &&
        curl -fsSL --connect-timeout 15 --max-time 60 -o ".next-download/${name}.sha256" "${url}.sha256" 2>/dev/null; do
    if [ "${SECONDS}" -ge "${next_check}" ]; then
      state="$(github_build_state "${repo}")"
      next_check=$((SECONDS + 60))
    fi
    case "${state}" in
      failure) dire "⚠ Le build sur GitHub a échoué."; return 1 ;;
      none) [ $((SECONDS - start)) -lt 120 ] || { dire "⚠ GitHub n'a pas construit ce commit."; return 1; } ;;
      success)
        [ "${seen_success}" = 0 ] || { dire "⚠ Paquet introuvable sur GitHub."; return 1; }
        seen_success=1 ;;
    esac
    [ $((SECONDS - start)) -lt "${PREBUILT_WAIT}" ] || { dire "⚠ GitHub n'a pas fini à temps."; return 1; }
    if [ "${said}" = 0 ]; then dire "GitHub construit encore cette version (2 à 4 min en général) : attente..."; said=1; fi
    sleep 15
  done
  (cd .next-download && sha256sum --quiet -c "${name}.sha256") || { dire "⚠ Paquet GitHub abîmé."; return 1; }
  rm -rf .next-build && mkdir .next-build
  tar -xzf ".next-download/${name}" -C .next-build || { dire "⚠ Paquet GitHub illisible."; return 1; }
  rm -rf .next-download
  [ "$(cat .next-build/BUILD_COMMIT 2>/dev/null)" = "${HEAD}" ] || { dire "⚠ Le paquet ne correspond pas à ce commit."; return 1; }
  dire "Version de GitHub prête."
}

build_locally() {
  dire "Build sur le serveur (plusieurs minutes, le site reste en ligne pendant ce temps)..."
  rm -rf .next-download .next-build && mkdir -p .next-build
  NEXT_DIST_DIR=.next-build pnpm build
}

# Déjà construite et en place (installation relancée) : rien à refaire que les migrations.
if [ "${LOCAL_BUILD}" = 0 ] && [ -f .next/standalone/server.js ] && [ "$(cat .next/BUILD_COMMIT 2>/dev/null)" = "${HEAD}" ]; then
  dire "Version déjà construite."
  pnpm exec prisma migrate deploy
  echo "${HEAD}" > "${ETAT}/installe"
  exit 0
fi

if [ "${LOCAL_BUILD}" = 1 ] || ! fetch_prebuilt; then
  build_locally
fi
# Mode standalone : static/ et public/ à côté du serveur.
cp -r .next-build/static .next-build/standalone/.next-build/static
[ -d public ] && cp -r public .next-build/standalone/public
echo "${HEAD}" > .next-build/BUILD_COMMIT        # /sante le montre : on sait quelle version tourne vraiment
[ -f .next-build/standalone/server.js ] || fail "la nouvelle version n'a pas de server.js"

# ------------------------------------------------------------ 3. base de données
dire "Migrations de la base..."
pnpm exec prisma migrate deploy

# ------------------------------------------------------------ 4. bascule (l'agent redémarre ensuite)
rm -rf .next-prev
[ ! -d .next ] || mv .next .next-prev
mv .next-build .next
echo "${HEAD}" > "${ETAT}/installe"
dire "Version ${HEAD:0:7} prête : redémarrage par l'agent."
