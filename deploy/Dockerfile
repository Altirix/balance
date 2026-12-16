# Balance images. Build context: the repository root.
#   docker compose -f deploy/compose.yaml build
# Targets: api, worker, web. See deploy/README.md.
#
# No Docker daemon was available when this file was written. It was never built. See "Not tested" in
# deploy/README.md.
#
# The base images are pinned by digest (F9). The tag after the name is for people to read, the
# digest is what Docker uses. Update both together, see "Update the pinned images" in
# deploy/README.md.

ARG NODE_IMAGE=node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694
ARG CADDY_IMAGE=caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

# ---- pnpm: Node with the pnpm version that package.json pins ("packageManager") ----
FROM ${NODE_IMAGE} AS pnpm
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
COPY package.json ./
RUN corepack enable && pnpm --version

# ---- manifests: every workspace package.json plus the lockfile ----
# pnpm checks the lockfile against all workspace packages, so all manifests must be here, also
# those of tools and tests. They are small. The sources come later, so this layer is cached
# until a dependency changes.
FROM pnpm AS manifests
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/receipt-reader/package.json packages/receipt-reader/
COPY packages/schema/package.json packages/schema/
COPY tests/e2e/package.json tests/e2e/
COPY tests/eval/package.json tests/eval/
COPY tools/ci/package.json tools/ci/
COPY tools/docs/package.json tools/docs/

# ---- dependencies of each app. NODE_ENV is not set here: tsx is a dev dependency ----
FROM manifests AS deps-api
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@balance/api..."

FROM manifests AS deps-worker
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@balance/worker..."

FROM manifests AS deps-web
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@balance/web..."

# ---- web build: vite build to apps/web/dist ----
FROM deps-web AS build-web
COPY tsconfig.base.json ./
COPY packages/schema packages/schema
COPY packages/core packages/core
COPY packages/receipt-reader packages/receipt-reader
COPY apps/web apps/web
RUN pnpm --filter @balance/web build

# ---- api: no build step, the API runs TypeScript through tsx (see claude/02-architecture.md) ----
FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production
COPY --from=deps-api /app /app
COPY tsconfig.base.json /app/
COPY packages/schema /app/packages/schema
COPY packages/core /app/packages/core
COPY apps/api /app/apps/api
# Code is owned by root and cannot be changed by the app. The app runs as the "node" user.
USER node
WORKDIR /app/apps/api
EXPOSE 8787
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- worker: same approach. It imports the API store entry, so it needs the API source ----
FROM ${NODE_IMAGE} AS worker
ENV NODE_ENV=production
COPY --from=deps-worker /app /app
COPY tsconfig.base.json /app/
COPY packages/schema /app/packages/schema
COPY packages/core /app/packages/core
COPY apps/api /app/apps/api
COPY apps/worker /app/apps/worker
USER node
WORKDIR /app/apps/worker
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- web: Caddy with the built app, config/Caddyfile and the security headers ----
FROM ${CADDY_IMAGE} AS web
RUN addgroup -S -g 10001 balance \
 && adduser -S -u 10001 -G balance -H -s /sbin/nologin balance \
 && mkdir -p /srv/web /data /config \
 && chown balance:balance /data /config
COPY --from=build-web /app/apps/web/dist /srv/web
COPY config/Caddyfile config/security-headers.caddy /etc/caddy/
# Numeric, so a host or orchestrator can tell it is not root without reading /etc/passwd.
USER 10001:10001
EXPOSE 8080 8443 8443/udp
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
