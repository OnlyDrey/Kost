#!/bin/sh
set -eu

cd /app/apps/api

echo "[kost-api] Applying Prisma SQLite migrations..."
./node_modules/.bin/prisma migrate deploy

echo "[kost-api] Starting Kost API server..."
exec node dist/main.js
