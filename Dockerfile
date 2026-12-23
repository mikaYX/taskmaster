# syntax=docker/dockerfile:1.7
# Image fullstack : backend NestJS + SPA React servis par le même conteneur.
# Build reproductible avec package-lock.json, sans installation réseau au démarrage.

# -----------------------------------------------------------------------------
# Base commune
# -----------------------------------------------------------------------------
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-alpine AS base

WORKDIR /app

ENV NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_PREFER_OFFLINE=true \
    NPM_CONFIG_FETCH_RETRIES=5 \
    NPM_CONFIG_FETCH_RETRY_FACTOR=2 \
    NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000 \
    NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000 \
    NPM_CONFIG_FETCH_TIMEOUT=300000

# -----------------------------------------------------------------------------
# Stage: dépendances runtime
# -----------------------------------------------------------------------------
FROM base AS prod-deps

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
COPY backend/prisma ./backend/prisma/
COPY backend/prisma.config.cjs ./backend/prisma.config.cjs
COPY backend/scripts/prisma-generate.js ./backend/scripts/prisma-generate.js

RUN --mount=type=cache,target=/root/.npm,id=npm-cache,sharing=locked \
    --mount=type=secret,id=ca_cert,target=/tmp/ca.pem,required=0 \
    sh -c 'if [ -f /tmp/ca.pem ]; then export NODE_EXTRA_CA_CERTS=/tmp/ca.pem; fi; \
    npm ci --omit=dev --workspace backend --ignore-scripts'

# npm may hoist everything to /app/node_modules; keep the directory so the runtime COPY below never fails.
RUN mkdir -p /app/backend/node_modules

# -----------------------------------------------------------------------------
# Stage: dépendances de build
# -----------------------------------------------------------------------------
FROM prod-deps AS build-deps

RUN --mount=type=cache,target=/root/.npm,id=npm-cache,sharing=locked \
    --mount=type=secret,id=ca_cert,target=/tmp/ca.pem,required=0 \
    sh -c 'if [ -f /tmp/ca.pem ]; then export NODE_EXTRA_CA_CERTS=/tmp/ca.pem; fi; \
    npm install --workspace backend --include=dev --ignore-scripts && \
        npm install --workspace frontend --include=dev --ignore-scripts && \
        arch="$(apk --print-arch)" && \
        case "$arch" in \
            aarch64) rollup_native="@rollup/rollup-linux-arm64-musl" ;; \
            x86_64) rollup_native="@rollup/rollup-linux-x64-musl" ;; \
            *) rollup_native="" ;; \
        esac && \
        if [ -n "$rollup_native" ]; then \
            rollup_native_version="$(ROLLUP_NATIVE_PACKAGE="$rollup_native" node -e "const pkg=require(\"./node_modules/rollup/package.json\"); const name=process.env.ROLLUP_NATIVE_PACKAGE; process.stdout.write((pkg.optionalDependencies && pkg.optionalDependencies[name]) || \"\")")" && \
            if [ -n "$rollup_native_version" ]; then \
                npm install --no-save --ignore-scripts "$rollup_native@$rollup_native_version"; \
            fi; \
        fi'

# -----------------------------------------------------------------------------
# Stage: build backend + frontend
# -----------------------------------------------------------------------------
FROM build-deps AS builder

COPY backend ./backend
COPY frontend ./frontend

# prisma generate charge la config (prisma.config.*) qui exige DATABASE_URL ; valeur factice suffit (pas de connexion).
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"

RUN --mount=type=secret,id=ca_cert,target=/tmp/ca.pem,required=0 \
    sh -c 'if [ -f /tmp/ca.pem ]; then export NODE_EXTRA_CA_CERTS=/tmp/ca.pem; fi; \
    npm -w backend run db:generate && \
    node node_modules/@prisma/engines/scripts/postinstall.js && \
    npm -w backend run build && \
    npm -w frontend run build && \
    npm cache clean --force'

# -----------------------------------------------------------------------------
# Stage: production (backend + client statique)
# -----------------------------------------------------------------------------
FROM base AS production

ARG APP_VERSION=unknown
ARG VCS_REF=unknown

LABEL org.opencontainers.image.title="Taskmaster" \
      org.opencontainers.image.description="Taskmaster fullstack NestJS + React image" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.source="https://github.com/mikaYX/taskmaster" \
      org.opencontainers.image.url="https://github.com/mikaYX/taskmaster/releases"

WORKDIR /app

ENV NODE_ENV=production

# Dépendances système minimales : certificats, init PID 1 et client PostgreSQL.
# L'export PDF est généré en JavaScript (pdfkit) : aucun navigateur dans l'image.
# Les sauvegardes/restaurations appellent pg_dump/pg_restore : le client doit être
# de la même version majeure que le Postgres du docker-compose (18).
# La CI reconstruit ce stage sans cache pour rechercher les mises à jour apk.
RUN apk upgrade --no-cache && \
    apk add --no-cache \
    ca-certificates \
    postgresql18-client \
    tini && \
    rm -rf /var/cache/apk/*

# npm workspaces hoists what it can to /app/node_modules; backend-only versions
# (notably @opentelemetry/*, import-in-the-middle, require-in-the-middle) stay
# in /app/backend/node_modules. Both must land in the runtime image, otherwise
# `node dist/src/main` fails with "Cannot find module '@opentelemetry/sdk-node'".
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=prod-deps /app/backend/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/node_modules/.prisma ./node_modules/.prisma
# Moteur de `prisma migrate deploy` : installé avec --ignore-scripts, le paquet n'a pas
# son binaire et l'entrypoint le téléchargerait à chaque création de conteneur.
COPY --chown=node:node --from=builder /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --chown=node:node backend/package.json ./
COPY --chown=node:node backend/prisma ./prisma/
COPY --chown=node:node backend/prisma.config.cjs ./
COPY --chown=node:node --from=builder /app/backend/dist ./dist
COPY --chown=node:node --from=builder /app/frontend/dist ./client

# Le runtime n'utilise pas npm/npx ; les retirer évite d'embarquer un gestionnaire
# de paquets inutile et supprime une grande partie des CVE remontées via npm.
RUN rm -rf /usr/local/lib/node_modules/npm && \
    rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/bin/npm /usr/bin/npx

RUN install -d -o node -g node \
    /app/backups \
    /app/public/uploads \
    /app/storage/procedures \
    /app/storage/evidence \
    /app/storage/todo-attachments \
    /app/exports

COPY --chown=node:node docker-entrypoint.sh /app/docker-entrypoint.sh
# Supprimer les CRLF (Windows) pour éviter "no such file or directory" sous Linux
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh

VOLUME ["/app/backups", "/app/public/uploads", "/app/storage/procedures", "/app/storage/evidence", "/app/storage/todo-attachments", "/app/exports"]

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["tini", "--", "/app/docker-entrypoint.sh"]
