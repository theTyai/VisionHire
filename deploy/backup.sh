#!/usr/bin/env bash
# Makes a compressed copy of the database and keeps the last 14 days of copies.
# Run it from cron (see docs/deploy.md): every night, and every 5 minutes during an exam.
# Copy the backups folder OFF this server too (for example with rclone), or a dead disk takes them with it.
set -euo pipefail
DB="${DB_NAME:-vision_club}"
DIR="${BACKUP_DIR:-/var/backups/vision-club}"
mkdir -p "$DIR"
STAMP=$(date +%Y-%m-%d_%H%M)
pg_dump --format=custom --no-owner "$DB" > "$DIR/$DB-$STAMP.dump.tmp"
mv "$DIR/$DB-$STAMP.dump.tmp" "$DIR/$DB-$STAMP.dump"   # only complete copies get the real name
find "$DIR" -name "$DB-*.dump" -mtime +14 -delete
echo "Backup written: $DIR/$DB-$STAMP.dump"
# To restore into an empty database:  pg_restore --no-owner -d vision_club FILE.dump
