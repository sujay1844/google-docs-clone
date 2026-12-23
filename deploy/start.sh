#!/bin/sh
set -e

app="/app/bin/google_docs_clone start"

if [ -z "$BACKUP_BUCKET" ]; then
  echo "BACKUP_BUCKET is not set, so documents are not backed up." >&2
  exec $app
fi

# On a new, empty disk, start from the latest backup.
litestream restore -if-db-not-exists -if-replica-exists "$DATABASE_PATH"
exec litestream replicate -exec "$app"
