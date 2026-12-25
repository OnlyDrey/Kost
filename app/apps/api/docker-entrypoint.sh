#!/bin/sh
set -eu

cd /app/apps/api
umask 077

echo "[kost-api] Checking pre-migration recovery..."
node dist/cli/pre-migrate.js

echo "[kost-api] Applying Prisma SQLite migrations..."
./node_modules/.bin/prisma migrate deploy

echo "[kost-api] Starting Kost API server..."
exec node dist/main.js
