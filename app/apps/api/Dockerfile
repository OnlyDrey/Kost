# Multi-stage production Dockerfile for Kost v3.0.0 (Integrated Web PWA + NestJS API)
# Target platform: linux/amd64 (non-root execution, persistent SQLite & backup volumes, no Vite dev server)

FROM node:24-trixie-slim AS builder
WORKDIR /workspace
ARG KOST_BUILD_REVISION
ENV KOST_BUILD_REVISION=$KOST_BUILD_REVISION

RUN corepack enable && corepack prepare pnpm@11.25.0 --activate
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Copy workspace manifests from app/ for reproducible frozen-lockfile install
COPY app/package.json app/pnpm-lock.yaml app/pnpm-workspace.yaml app/tsconfig.json ./
COPY app/apps/api/package.json ./apps/api/package.json
COPY app/apps/web/package.json ./apps/web/package.json
COPY app/packages/contracts/package.json ./packages/contracts/package.json
COPY app/packages/domain/package.json ./packages/domain/package.json
COPY app/packages/mock-api/package.json ./packages/mock-api/package.json
COPY app/packages/ui/package.json ./packages/ui/package.json

RUN pnpm install --frozen-lockfile

COPY app/packages ./packages
COPY app/apps/api ./apps/api
COPY app/apps/web ./apps/web

ENV DATABASE_URL="file:/data/kost.db"
ENV VITE_KOST_API_MODE="real"
ENV VITE_KOST_API_BASE_URL="/api/v1"
RUN pnpm --filter @kost/api db:generate && \
    pnpm --filter @kost/api build && \
    pnpm --filter @kost/web build

# ---- Production dependencies ----
# The same lockfile again, with only what the server, its CLI and migrations need.
FROM builder AS production
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules && \
    pnpm install --frozen-lockfile --prod --filter @kost/api && \
    cd apps/api && ./node_modules/.bin/prisma generate

# ---- Runtime stage ----
FROM node:24-trixie-slim AS runner
WORKDIR /app
ARG KOST_BUILD_REVISION
ARG KOST_RELEASE_VERSION=3.0.0-beta.1
LABEL org.opencontainers.image.version=$KOST_RELEASE_VERSION \
      org.opencontainers.image.revision=$KOST_BUILD_REVISION

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 1001 kost && useradd --system --uid 1001 --gid kost kost

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV DATABASE_URL="file:/data/kost.db"
ENV DATA_DIR="/data"
ENV BACKUP_DIR="/backups"
ENV UPLOAD_DIR="/data/uploads"
ENV STATIC_WEB_DIR="/app/public"
ENV KOST_SETUP_MODE="interactive"
ENV SCHEDULER_ENABLED=true

COPY --from=production /workspace/node_modules ./node_modules
COPY --from=production /workspace/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=builder /workspace/apps/api/dist ./apps/api/dist
COPY --from=builder /workspace/apps/api/prisma ./apps/api/prisma
COPY --from=builder /workspace/apps/web/dist ./public
COPY app/apps/api/docker-entrypoint.sh ./docker-entrypoint.sh

# Install deployment-independent `kost` administration CLI executable for non-root use
RUN printf '#!/bin/sh\nset -eu\ncd /app/apps/api\nexec node /app/apps/api/dist/cli/kost.js "$@"\n' > /usr/local/bin/kost && \
    chmod 0755 /usr/local/bin/kost && \
    mkdir -p /data /data/uploads /backups && \
    sed -i 's/\r$//' /app/docker-entrypoint.sh && \
    chmod +x /app/docker-entrypoint.sh && \
    chown -R kost:kost /app /data /backups

# The server never installs packages, mounts, changes accounts or runs Perl; drop those from the final
# image (ADR 0005 and 0006), and leave nothing that can gain rights: no set-user-ID or set-group-ID bit.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* && \
    dpkg --purge mount adduser passwd apt libapt-pkg7.0 sqv debian-archive-keyring && \
    dpkg --purge --force-remove-essential --force-depends perl-base && \
    find / -xdev -type f -perm /6000 -exec chmod a-s {} +

USER kost

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/docker-entrypoint.sh"]
