#!/bin/bash
# Consistent SQLite backup, gzip-compressed, kept for 7 days.
# Runs inside the backend container when it is up (no root needed);
# otherwise uses the host's sqlite3 (run as root).
set -euo pipefail

DATA_BASE="${ALPHA_DATA:-/var/lib/alpha-cloud}"
NAME="database_$(date +%Y%m%d_%H%M%S).db"

if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx alpha-cloud-backend; then
  docker exec alpha-cloud-backend sh -c "
    mkdir -p /app/data/backups &&
    sqlite3 /app/data/database.db \".backup '/app/data/backups/$NAME'\" &&
    gzip -f /app/data/backups/$NAME &&
    find /app/data/backups -name 'database_*.db.gz' -mtime +7 -delete"
elif command -v sqlite3 >/dev/null && [ -f "$DATA_BASE/database.db" ]; then
  mkdir -p "$DATA_BASE/backups"
  sqlite3 "$DATA_BASE/database.db" ".backup '$DATA_BASE/backups/$NAME'"
  gzip -f "$DATA_BASE/backups/$NAME"
  find "$DATA_BASE/backups" -name 'database_*.db.gz' -mtime +7 -delete
else
  echo "No running backend and no database found; nothing backed up." >&2
  exit 1
fi

echo "Database backed up to: $DATA_BASE/backups/$NAME.gz"
