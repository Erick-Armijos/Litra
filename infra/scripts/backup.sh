#!/usr/bin/env bash
set -euo pipefail

BACKUP_ROOT="${BACKUP_ROOT:-./data/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-infra-mysql-1}"
DB_NAME="${DB_NAME:-litra}"

STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="${BACKUP_ROOT}/${STAMP}"
mkdir -p "${TARGET}"

docker exec "${DB_CONTAINER}" sh -c \
  "mysqldump --single-transaction --routines --triggers -u root -p\"${MYSQL_ROOT_PASSWORD}\" \"${DB_NAME}\"" \
  > "${TARGET}/litra.sql"

[ -d ./data/audio ] && cp -a ./data/audio "${TARGET}/audio"
[ -d ./data/uploads ] && cp -a ./data/uploads "${TARGET}/uploads"

find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

echo "Litra backup completed: ${TARGET}"
