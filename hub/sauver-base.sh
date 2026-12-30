#!/usr/bin/env bash
# ============================================================
# hub/sauver-base.sh : copie de la base PostgreSQL, juste avant chaque sauvegarde de l'agent
# (passerelle.json → sauvegarde.avant). L'archive de l'agent emporte ainsi la base avec les photos.
#
# L'agent ne connaît que des fichiers : quand il remet une sauvegarde (mise à jour ratée, ou
# « Restaurer »), il faut aussi remettre la base, et JAMAIS dans les autres cas. D'où deux marques
# avec le même numéro :
#   data/base/a-remettre      part dans l'archive ;
#   .hub-installer/en-cours   n'y part pas (hors de data/).
# hub/verifier-base.sh, lancé en premier par l'installation et au démarrage du service, les compare.
# ============================================================
set -Eeuo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
[ -n "${DATABASE_URL:-}" ] || { echo "DATABASE_URL manquant dans .env" >&2; exit 1; }
mkdir -p data/base .hub-installer
url="${DATABASE_URL%%\?*}"          # Prisma ajoute ?schema=public, que pg_dump ne connaît pas
pg_dump -Fc --no-owner --no-privileges -f data/base/base.dump.tmp "${url}"
pg_restore --list data/base/base.dump.tmp > /dev/null       # la copie se relit
mv data/base/base.dump.tmp data/base/base.dump
numero="$(date -u +%Y%m%d%H%M%S)-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ')"
echo "${numero}" > .hub-installer/en-cours
echo "${numero}" > data/base/a-remettre
echo "Base copiée ($(du -h data/base/base.dump | cut -f1)), numéro ${numero}."
