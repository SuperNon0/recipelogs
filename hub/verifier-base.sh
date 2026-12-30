#!/usr/bin/env bash
# ============================================================
# hub/verifier-base.sh : remet la base quand l'agent vient de remettre une sauvegarde.
# Lancé en premier par hub/installer.sh et au démarrage du service (ExecStartPre). Voir sauver-base.sh.
#
#  - pas de data/base/a-remettre        → rien à faire ;
#  - a-remettre = .hub-installer/en-cours → vie normale (sauvegarde suivie d'une installation, ou d'un simple
#    redémarrage) : on efface les deux marques, la base ne bouge pas ;
#  - a-remettre seul, ou d'un autre numéro → l'agent vient de remettre cette sauvegarde : la base est remise
#    depuis data/base/base.dump, en une seule transaction (si ça rate, rien n'a changé).
# ============================================================
set -Eeuo pipefail
cd "$(dirname "$0")/.."
[ -f data/base/a-remettre ] || exit 0
if [ -f .env ]; then set -a; . ./.env; set +a; fi
[ -n "${DATABASE_URL:-}" ] || { echo "DATABASE_URL manquant dans .env" >&2; exit 1; }
mkdir -p .hub-installer
a="$(cat data/base/a-remettre)"
b="$(cat .hub-installer/en-cours 2>/dev/null || true)"
if [ "${a}" = "${b}" ]; then
  rm -f data/base/a-remettre .hub-installer/en-cours
  exit 0
fi
[ -f data/base/base.dump ] || { echo "Sauvegarde remise sans base.dump : base laissée telle quelle." >&2; rm -f data/base/a-remettre; exit 0; }
url="${DATABASE_URL%%\?*}"
echo "Sauvegarde ${a} remise par l'agent : la base revient à cette sauvegarde..."
# Tout le schéma est refait : « pg_restore --clean » n'enlève pas une table ajoutée par la version ratée, et bute dessus.
# Le SQL est écrit en entier dans un fichier avant d'être joué : par un tuyau, une copie coupée serait validée à moitié.
sql="$(mktemp data/base/remise.XXXXXX.sql)"        # 0600
trap 'rm -f "${sql}"' EXIT
echo 'SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;' > "${sql}"
pg_restore --no-owner --no-privileges --no-comments -f - data/base/base.dump >> "${sql}"
psql -q -X -1 -v ON_ERROR_STOP=1 -o /dev/null -f "${sql}" "${url}"
recettes="$(psql -XtAq "${url}" -c 'SELECT count(*) FROM recipes')"
rm -f data/base/a-remettre .hub-installer/en-cours
echo "Base remise (${recettes} recettes)."
