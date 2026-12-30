# À lire avec « . hub/base-env.sh » : règle les outils PostgreSQL (pg_dump, psql…) depuis DATABASE_URL, par les
# variables PG*. L'adresse contient le mot de passe : donnée en argument, « ps » la montrerait à tout le monde.
[ -n "${DATABASE_URL:-}" ] || { echo "DATABASE_URL manquant dans .env" >&2; exit 1; }
_dec() { local s="${1//\\/\\\\}"; printf '%b' "${s//%/\\x}"; }
if [[ "${DATABASE_URL%%\?*}" =~ ^postgres(ql)?://([^:/@]+)(:([^@/]*))?@([^:/]+)(:([0-9]+))?/([^/]+)$ ]]; then
  PGUSER="$(_dec "${BASH_REMATCH[2]}")"; PGPASSWORD="$(_dec "${BASH_REMATCH[4]}")"
  PGHOST="${BASH_REMATCH[5]}"; PGPORT="${BASH_REMATCH[7]:-5432}"; PGDATABASE="$(_dec "${BASH_REMATCH[8]}")"
  export PGUSER PGPASSWORD PGHOST PGPORT PGDATABASE
else
  echo "DATABASE_URL illisible dans .env" >&2; exit 1
fi
