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
pg_restore --clean --if-exists --no-owner --no-privileges --no-comments --single-transaction --exit-on-error -d "${url}" data/base/base.dump
recettes="$(psql -tAq "${url}" -c 'SELECT count(*) FROM recipes' 2>/dev/null || echo "?")"
rm -f data/base/a-remettre .hub-installer/en-cours
echo "Base remise (${recettes} recettes)."
