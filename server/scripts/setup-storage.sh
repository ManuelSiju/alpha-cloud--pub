#!/usr/bin/env bash
# Creates the Alpha Cloud storage folders and gives them to the app user (1001).
# Override with STORAGE_HOT / STORAGE_COLD / ALPHA_DATA (make install sets these).
# With one storage path, leave STORAGE_COLD empty or equal to STORAGE_HOT.
set -euo pipefail

echo "Setting up Alpha Cloud storage directories..."

HOT="${STORAGE_HOT:-/srv/alpha-cloud/hot}"
COLD="${STORAGE_COLD:-$HOT}"
DATA_BASE="${ALPHA_DATA:-/var/lib/alpha-cloud}"

mkdir -p \
  "$HOT/uploads/photos" \
  "$HOT/uploads/videos" \
  "$HOT/uploads/documents" \
  "$HOT/uploads/temp" \
  "$HOT/thumbnails" \
  "$HOT/cache/face-models" \
  "$HOT/cache/video-previews" \
  "$HOT/torrents/downloading" \
  "$COLD/archive/photos" \
  "$COLD/archive/videos" \
  "$COLD/archive/documents" \
  "$COLD/media/movies" \
  "$COLD/media/tv" \
  "$COLD/media/music" \
  "$DATA_BASE/logs" \
  "$DATA_BASE/backups" \
  "$DATA_BASE/face-models"

chown -R 1001:1001 "$HOT" "$COLD" "$DATA_BASE" 2>/dev/null || true
chmod -R 755 "$HOT" "$COLD" "$DATA_BASE"

echo "Storage directories created successfully."
echo ""
echo "Hot storage:  $HOT"
if [ "$COLD" = "$HOT" ]; then echo "Cold storage: (same path, tiering off)"; else echo "Cold storage: $COLD"; fi
echo "Data:         $DATA_BASE"
